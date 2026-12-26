use super::*;
use hyper_rustls::{HttpsConnector, HttpsConnectorBuilder};
use hyper_util::client::legacy::{Client, connect::HttpConnector};
use std::{collections::BTreeMap, os::unix::fs::PermissionsExt, time::SystemTime};
use tokio::sync::{Mutex, Notify};
#[derive(Default)]
struct Index {
    files: BTreeMap<(SystemTime, u64, PathBuf), usize>,
    bytes: usize,
    quarantined: usize,
    stored: usize,
    failed: usize,
    skipped: usize,
    retrying: bool,
}
pub(super) struct Queue {
    pub root: PathBuf,
    cap: usize,
    secret: String,
    url: String,
    http: Client<HttpsConnector<HttpConnector>, Body>,
    index: Mutex<Index>,
    writer: Arc<Mutex<()>>,
    wake: Notify,
}
// 重启只读固定长度字段和有界元数据。坏条目交给投递器隔离。
fn order(path: &Path) -> Option<(SystemTime, u64)> {
    use std::io::Read;
    let mut f = std::fs::File::open(path).ok()?;
    let mut len = [0; 4];
    f.read_exact(&mut len).ok()?;
    let mut buf = [0; 4096];
    let bytes = buf.get_mut(..u32::from_be_bytes(len) as usize)?;
    f.read_exact(bytes).ok()?;
    let v: V = serde_json::from_slice(bytes).ok()?;
    Some((
        date(string(&v["capturedAt"]))?.into(),
        v["sequence"].as_u64()?,
    ))
}
impl Queue {
    fn client() -> Result<Client<HttpsConnector<HttpConnector>, Body>> {
        // 与 reqwest 的 rustls-tls 和 yawc 共用已有的 ring 后端。
        #[expect(deprecated, reason = "当前两条出站链路共用 rustls 0.23 的 ring 提供者")]
        let provider = rustls::crypto::ring::default_provider();
        let connector = HttpsConnectorBuilder::new()
            .with_provider_and_webpki_roots(provider)?
            .https_or_http()
            .enable_http1()
            .build();
        let http = Client::builder(hyper_util::rt::TokioExecutor::new())
            .retry_canceled_requests(false)
            .build(connector);
        Ok(http)
    }
    pub async fn open() -> Result<Arc<Self>> {
        let http = Self::client()?;
        let root = PathBuf::from(env("WS_AUDIT_OUTBOX_PATH", "/data/outbox"));
        let cap = env("WS_AUDIT_OUTBOX_MAX_BYTES", "536870912").parse()?;
        let url = required("WS_AUDIT_CAPTURE_URL")?;
        ensure!(
            (16 * MIB..=16384 * MIB).contains(&cap)
                && matches!(url::Url::parse(&url)?.scheme(), "http" | "https"),
            "采集配置无效"
        );
        std::fs::create_dir_all(&root)?;
        std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700))?;
        let mut index = Index::default();
        for entry in std::fs::read_dir(&root)? {
            let path = entry?.path();
            if !path
                .file_stem()
                .and_then(|s| s.to_str())
                .is_some_and(|s| s.len() == 64 && s.bytes().all(|x| x.is_ascii_hexdigit()))
            {
                continue;
            }
            let m = path.symlink_metadata()?;
            ensure!(m.is_file(), "发件箱文件异常");
            match path.extension().and_then(|s| s.to_str()) {
                Some("json") => anyhow::bail!("发件箱中存在未投递的旧版文件"),
                Some("capture") => {
                    let (at, seq) = order(&path).unwrap_or((m.modified()?, 0));
                    index.files.insert((at, seq, path), m.len() as usize);
                }
                Some("invalid") => index.quarantined += 1,
                _ => continue,
            }
            index.bytes += m.len() as usize
        }
        let q = Arc::new(Self {
            root,
            cap,
            secret: secret()?,
            url,
            http,
            index: Mutex::new(index),
            writer: Default::default(),
            wake: Notify::new(),
        });
        tokio::spawn(q.clone().run());
        Ok(q)
    }
    pub async fn stats(&self) -> (V, V) {
        let i = self.index.lock().await;
        let age = i
            .files
            .keys()
            .next()
            .and_then(|v| v.0.elapsed().ok())
            .unwrap_or_default()
            .as_secs();
        (
            json!({"messages":i.files.len(),"bytes":i.bytes,"maximumBytes":self.cap,"oldestAgeSeconds":age,"quarantined":i.quarantined,"warning":i.bytes*5>=self.cap*4||age>=300||i.quarantined>0}),
            json!({"stored":i.stored,"skipped":i.skipped,"failed":i.failed,"retrying":i.retrying}),
        )
    }
    pub async fn save(
        self: &Arc<Self>,
        connection: &str,
        sequence: u64,
        payload: Bytes,
    ) -> Result<()> {
        let id = format!("{connection}.ws.{sequence}");
        let at = Utc::now();
        let header = serde_json::to_vec(
            &json!({"id":id,"connectionId":connection,"sequence":sequence,"capturedAt":iso(at),"endpoint":"/v1/responses#websocket","payloadBytes":payload.len()}),
        )?;
        let size = 4 + header.len() + payload.len();
        // 只有入队会增加占用。写入期间允许健康检查、投递及确认继续读取或减少占用。
        let writer = self.writer.clone().lock_owned().await;
        ensure!(
            self.index.lock().await.bytes + size <= self.cap,
            "发件箱已满"
        );
        let q = self.clone();
        tokio::task::spawn_blocking(move || -> Result<()> {
            use std::io::Write;
            // 发布文件和登记索引在同一个工作线程完成，等待者断开不会将两步拆散。
            let _writer = writer;
            let path = q.root.join(format!("{}.capture", hash(id)));
            let mut tmp = tempfile::NamedTempFile::new_in(&q.root)?;
            tmp.write_all(&(header.len() as u32).to_be_bytes())?;
            tmp.write_all(&header)?;
            tmp.write_all(&payload)?;
            tmp.as_file().sync_all()?;
            let dir = std::fs::File::open(&q.root)?;
            tmp.persist_noclobber(&path)?;
            let sync_result = dir.sync_all();
            let mut index = q.index.blocking_lock();
            index.bytes += size;
            index.files.insert((at.into(), sequence, path), size);
            drop(index);
            q.wake.notify_one();
            sync_result?;
            Ok(())
        })
        .await?
    }
    async fn deliver(&self, path: &Path, size: usize) -> Result<u16> {
        let mut f = File::open(path).await?;
        if size < 4 {
            return Ok(400);
        }
        let n = f.read_u32().await? as usize;
        if n > 4096 || 4 + n > size {
            return Ok(400);
        }
        let mut buf = vec![0; n];
        f.read_exact(&mut buf).await?;
        let Ok(m) = serde_json::from_slice::<V>(&buf) else {
            return Ok(400);
        };
        let id = string(&m["id"]);
        let connection = string(&m["connectionId"]);
        let sequence = int(&m["sequence"]);
        if !ws::valid_id(connection)
            || format!("{connection}.ws.{sequence}") != id
            || sequence <= 0
            || date(string(&m["capturedAt"])).is_none()
            || int(&m["payloadBytes"]) != (size - n - 4) as i64
            || path.file_stem().unwrap() != hash(id).as_str()
        {
            return Ok(400);
        }
        // 控制台只需长度就能跳过超限采集。等 100 后才读取正文，避免已收到 204 却因写入断管而重试。
        let size = size - n - 4;
        let wait = size > MIB;
        let ready = Arc::new(Notify::new());
        let resume = ready.clone();
        let stream = futures_util::stream::once(async move {
            if wait {
                let _ = timeout(Duration::from_secs(1), ready.notified()).await;
            }
            ReaderStream::with_capacity(f, 65536)
        })
        .flatten();
        let mut request = hyper::Request::post(&self.url)
            .header("content-type", "application/x-sub2api-ws-capture")
            .header("content-length", size)
            .header("x-ops-capture-secret", &self.secret)
            .header("x-request-id", id)
            .header("x-ws-connection-id", connection)
            .header("x-ws-message-sequence", sequence)
            .header("x-captured-at", string(&m["capturedAt"]))
            .body(Body::from_stream(stream))?;
        if wait {
            request
                .headers_mut()
                .insert("expect", "100-continue".parse()?);
            hyper::ext::on_informational(&mut request, move |r| {
                if r.status() == 100 {
                    resume.notify_one()
                }
            });
        }
        let reply = timeout(Duration::from_secs(5), self.http.request(request)).await??;
        Ok(reply.status().as_u16())
    }
    async fn run(self: Arc<Self>) {
        let mut delay = 500;
        loop {
            let entry = self
                .index
                .lock()
                .await
                .files
                .first_key_value()
                .map(|(k, n)| (k.clone(), *n));
            let Some((key, n)) = entry else {
                self.wake.notified().await;
                continue;
            };
            let code = self.deliver(&key.2, n).await.unwrap_or(0);
            let ack = matches!(code, 201 | 204);
            let ok = if ack {
                tokio::fs::remove_file(&key.2).await.is_ok()
            } else if matches!(code, 400 | 413 | 422) {
                tokio::fs::rename(&key.2, key.2.with_extension("invalid"))
                    .await
                    .is_ok()
            } else {
                false
            };
            let mut i = self.index.lock().await;
            i.retrying = !ok;
            if ok {
                i.files.remove(&key);
                if ack {
                    i.bytes -= n;
                    if code == 201 {
                        i.stored += 1
                    } else {
                        i.skipped += 1
                    }
                } else {
                    i.quarantined += 1;
                    i.failed += 1
                }
                delay = 500;
            } else {
                i.failed += 1;
                drop(i);
                tokio::time::sleep(Duration::from_millis(delay)).await;
                delay = (delay * 2).min(30000)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn save_does_not_block_health_or_lose_index_on_cancellation() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .max_blocking_threads(1)
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            let dir = tempfile::tempdir().unwrap();
            let q = Arc::new(Queue {
                root: dir.path().to_owned(),
                cap: 4096,
                secret: String::new(),
                url: String::new(),
                http: Queue::client().unwrap(),
                index: Default::default(),
                writer: Default::default(),
                wake: Notify::new(),
            });
            // 让唯一的磁盘工作线程暂时不可用，准确控制写入与请求取消的先后。
            let (release, wait) = std::sync::mpsc::channel();
            let busy =
                tokio::task::spawn_blocking(move || wait.recv_timeout(Duration::from_secs(5)));
            {
                let mut write = Box::pin(q.save("test", 1, Bytes::from_static(b"test")));
                assert!(futures_util::poll!(&mut write).is_pending());
                assert!(futures_util::poll!(std::pin::pin!(q.stats())).is_ready());
            }
            release.send(()).unwrap();
            busy.await.unwrap().unwrap();
            tokio::task::spawn_blocking(|| {}).await.unwrap();
            let (out, _) = q.stats().await;
            assert_eq!(out["messages"], 1);
            let path = dir.path().join(format!("{}.capture", hash("test.ws.1")));
            assert_eq!(out["bytes"], path.metadata().unwrap().len());
            assert!(q.save("test", 1, Bytes::new()).await.is_err());
            assert_eq!(q.stats().await.0["bytes"], out["bytes"]);
        });
    }
}
