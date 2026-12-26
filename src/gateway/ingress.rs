use crate::MIB;
use std::{
    io,
    pin::Pin,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicUsize, Ordering::Relaxed},
    },
    task::{Context, Poll},
};
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    sync::{OwnedSemaphorePermit, Semaphore},
};
use tokio_util::sync::PollSemaphore;

const PREFIX: usize = 16 * 1024;

pub(super) struct Budget {
    pool: Arc<Semaphore>,
    capacity: u32,
}
impl Budget {
    pub fn detect() -> Self {
        let bytes = [
            "/sys/fs/cgroup/memory.max",
            "/sys/fs/cgroup/memory/memory.limit_in_bytes",
        ]
        .into_iter()
        .find_map(|path| {
            std::fs::read_to_string(path)
                .ok()?
                .trim()
                .parse::<usize>()
                .ok()
        })
        .filter(|v| *v > 0 && *v < (1usize << 60))
        .unwrap_or(384 * MIB);
        Self::new(bytes)
    }
    fn new(bytes: usize) -> Self {
        let capacity = ((bytes / MIB) * 2 / 3).clamp(1, u32::MAX as usize) as u32;
        Self {
            pool: Arc::new(Semaphore::new(capacity as usize)),
            capacity,
        }
    }
    pub fn reader<S>(
        &self,
        io: S,
        max: usize,
        compressed: bool,
        progress: Arc<Progress>,
    ) -> Reader<S> {
        // 解压时输入缓冲与输出可能同时存在。额度按 MiB 计，避免把空闲连接计入。
        let cost = max.div_ceil(MIB) as u32 * if compressed { 2 } else { 1 };
        Reader {
            io,
            progress,
            pool: PollSemaphore::new(self.pool.clone()),
            cost: cost.min(self.capacity),
            permit: None,
        }
    }
}

#[derive(Default)]
pub(super) struct Progress {
    total: AtomicUsize,
    pending: AtomicUsize,
    waiting: AtomicBool,
}
impl Progress {
    pub fn bytes(&self) -> usize {
        self.total.load(Relaxed)
    }
    pub fn waiting(&self) -> bool {
        self.waiting.load(Relaxed)
    }
    pub fn complete(&self) {
        self.pending.store(0, Relaxed);
    }
    pub fn control(&self, len: usize) {
        // 客户端控制帧的 2 字节头和 4 字节掩码不计入分段业务帧。不能因 Pong 释放半条消息。
        let _ = self
            .pending
            .fetch_update(Relaxed, Relaxed, |n| Some(n.saturating_sub(len + 6)));
    }
}

// 每个连接只有 bridge 负责轮询。把等待队列和额度留在字节流中，select! 切到
// 上游或心跳分支时不会丢掉排队位置，也不会在整帧分配后才开始限流。
pub(super) struct Reader<S> {
    io: S,
    progress: Arc<Progress>,
    pool: PollSemaphore,
    cost: u32,
    permit: Option<OwnedSemaphorePermit>,
}
impl<S: AsyncRead + Unpin> AsyncRead for Reader<S> {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let this = self.get_mut();
        let n = this.progress.pending.load(Relaxed);
        if n == 0 {
            this.permit = None;
        }
        if buf.remaining() == 0 {
            return Poll::Ready(Ok(()));
        }
        if n >= PREFIX && this.permit.is_none() {
            match this.pool.poll_acquire_many(cx, this.cost) {
                Poll::Pending => {
                    this.progress.waiting.store(true, Relaxed);
                    return Poll::Pending;
                }
                Poll::Ready(Some(p)) => {
                    this.progress.waiting.store(false, Relaxed);
                    this.permit = Some(p);
                }
                Poll::Ready(None) => return Poll::Ready(Err(io::Error::other("中继已停止"))),
            }
        }
        let start = buf.filled().len();
        if n < PREFIX && buf.remaining() > PREFIX - n {
            let mut part = ReadBuf::new(buf.initialize_unfilled_to(PREFIX - n));
            std::task::ready!(Pin::new(&mut this.io).poll_read(cx, &mut part))?;
            let read = part.filled().len();
            buf.advance(read);
        } else {
            std::task::ready!(Pin::new(&mut this.io).poll_read(cx, buf))?;
        }
        let read = buf.filled().len() - start;
        this.progress.pending.fetch_add(read, Relaxed);
        this.progress.total.fetch_add(read, Relaxed);
        Poll::Ready(Ok(()))
    }
}
impl<S: AsyncWrite + Unpin> AsyncWrite for Reader<S> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.io).poll_write(cx, buf)
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.io).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.io).poll_shutdown(cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[tokio::test]
    async fn decoding_backpressure_starts_only_after_data_and_releases_on_drop() {
        let budget = Budget::new(384 * MIB);
        let mut connections = vec![];
        for _ in 0..5 {
            let (mut tx, stream) = tokio::io::duplex(PREFIX + 1);
            let progress = Arc::new(Progress::default());
            let mut reader = budget.reader(stream, 100 * MIB, false, progress.clone());
            tx.write_all(&vec![1; PREFIX + 1]).await.unwrap();
            reader.read_exact(&mut vec![0; PREFIX]).await.unwrap();
            connections.push((reader, progress, tx));
        }
        assert_eq!(budget.pool.available_permits(), 256);
        for connection in &mut connections[..2] {
            assert_eq!(connection.0.read_u8().await.unwrap(), 1);
        }
        assert!(futures_util::poll!(std::pin::pin!(connections[2].0.read_u8())).is_pending());
        assert!(connections[2].1.waiting());
        // 已完成的业务消息释放预算，长连接可以保持空闲。
        connections[0].1.complete();
        assert!(futures_util::poll!(std::pin::pin!(connections[0].0.read_u8())).is_pending());
        assert_eq!(connections[2].0.read_u8().await.unwrap(), 1);
        assert!(!connections[2].1.waiting());
        drop(connections);
        assert_eq!(budget.pool.available_permits(), 256);
    }
    #[tokio::test]
    async fn compressed_data_and_interleaved_control_keep_their_budget() {
        let budget = Budget::new(384 * MIB);
        let (mut tx, stream) = tokio::io::duplex(PREFIX + 2);
        let progress = Arc::new(Progress::default());
        let mut reader = budget.reader(stream, 100 * MIB, true, progress.clone());
        tx.write_all(&vec![1; PREFIX + 2]).await.unwrap();
        reader.read_exact(&mut vec![0; PREFIX]).await.unwrap();
        reader.read_u8().await.unwrap();
        progress.control(0);
        reader.read_u8().await.unwrap();
        assert_eq!(budget.pool.available_permits(), 56);
        drop(reader);
        assert_eq!(budget.pool.available_permits(), 256);
    }
}
