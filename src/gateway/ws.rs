use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use futures_util::SinkExt;
use yawc::{Frame, HttpWebSocket, OpCode, Options, WebSocket};
type Up = WebSocket<reqwest::Upgraded>;
pub(super) fn valid_id(id: &str) -> bool {
    (1..=96).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
}
fn options(cap: usize) -> Options {
    // yawc 0.5 以 >= 拒绝，策略的上限包含边界值。另在解压及拼帧后复核实际大小。
    Options::default()
        .with_low_latency_compression()
        .with_limits(cap + 1, cap + 1)
        .with_read_buffer_capacity(16384)
        .with_max_fragment_size(256 * 1024)
        .with_utf8()
        .with_no_delay()
}
struct Handshake {
    url: String,
    headers: HeaderMap,
}
impl Handshake {
    async fn connect(&mut self, s: &Server) -> Result<Up> {
        let key = STANDARD.encode(uuid::Uuid::new_v4().as_bytes());
        let expected = STANDARD.encode(sha1::Sha1::digest(format!(
            "{key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        )));
        let r = s
            .client
            .get(&self.url)
            .headers(self.headers.clone())
            .header("connection", "Upgrade")
            .header("upgrade", "websocket")
            .header("sec-websocket-key", key)
            .header("sec-websocket-version", "13")
            .header(
                "sec-websocket-extensions",
                "permessage-deflate; client_max_window_bits",
            )
            .timeout(Duration::from_secs(15))
            .send()
            .await?;
        if r.status() != 101 {
            return Err(fail(
                if r.status().as_u16() >= 400 {
                    r.status().as_u16()
                } else {
                    502
                },
                "上游 WebSocket 握手失败",
            ));
        }
        ensure!(
            header(r.headers(), "sec-websocket-accept") == expected,
            "上游握手不匹配"
        );
        if let Some(p) = r.headers().get("sec-websocket-protocol") {
            ensure!(
                header(&self.headers, "sec-websocket-protocol")
                    .split(',')
                    .any(|v| v.trim() == p),
                "子协议无效"
            );
            self.headers.insert("sec-websocket-protocol", p.clone());
        } else {
            self.headers.remove("sec-websocket-protocol");
        }
        let ext = r
            .headers()
            .get("sec-websocket-extensions")
            .map(|v| v.to_str())
            .transpose()?
            .map(str::to_owned);
        Ok(WebSocket::from_stream_with_extensions(
            r.upgrade().await?,
            yawc::Role::Client,
            ext.as_deref(),
            options(100 * MIB),
        )?)
    }
}
pub async fn upgrade(s: Arc<Server>, mut req: Request, id: Identity) -> Result<Response> {
    let connection = header(req.headers(), "x-request-id").to_owned();
    if !valid_id(&connection) {
        return Err(fail(400, "Missing X-Request-ID"));
    }
    let permit = if id.policy.large(id.limit) {
        Some(s.large.take(1, id.policy.max_large_concurrent)?)
    } else {
        None
    };
    let mut headers = req.headers().clone();
    clean(&mut headers);
    for key in [
        "content-length",
        "sec-websocket-key",
        "sec-websocket-version",
        "sec-websocket-extensions",
        "sec-websocket-accept",
    ] {
        headers.remove(key);
    }
    let mut handshake = Handshake {
        url: format!(
            "{}{}",
            s.origin,
            req.uri().path_and_query().context("地址无效")?
        ),
        headers,
    };
    // 用库协商扩展，底层字节流单独统计进展，防止慢速大帧被误判为空闲。
    let upgrade = hyper::upgrade::on(&mut req);
    let settings = || {
        options(id.limit)
            .server_no_context_takeover()
            .client_no_context_takeover()
    };
    let (mut reply, _) =
        HttpWebSocket::upgrade_with_options(req, settings()).map_err(|_| fail(400, "无效握手"))?;
    let extensions = reply
        .headers()
        .get("sec-websocket-extensions")
        .map(|v| v.to_str())
        .transpose()?
        .map(str::to_owned);
    let settings = settings();
    let mut up = handshake.connect(&s).await?;
    if let Some(p) = handshake.headers.get("sec-websocket-protocol") {
        reply
            .headers_mut()
            .insert("sec-websocket-protocol", p.clone());
    }
    tokio::spawn(async move {
        let _permit = permit;
        let Ok(socket) = upgrade.await else { return };
        let start = std::time::Instant::now();
        let progress = Arc::new(ingress::Progress::default());
        let stream = s.ingress.reader(
            hyper_util::rt::TokioIo::new(socket),
            id.limit,
            extensions.is_some(),
            progress.clone(),
        );
        let Ok(mut client) = WebSocket::from_stream_with_extensions(
            stream,
            yawc::Role::Server,
            extensions.as_deref(),
            settings,
        ) else {
            return;
        };
        let mut monitor = Monitor {
            direction: "relay",
            progress,
        };
        let _active = s.active.take(1, usize::MAX);
        let frame = bridge(
            &s,
            &mut client,
            &mut up,
            &mut handshake,
            &connection,
            &id,
            &mut monitor,
        )
        .await
        .unwrap_or_else(|_| Frame::close(1011.into(), "relay failure"));
        println!(
            "{}",
            json!({"event":"ws.close","connectionId":connection,"userId":id.id,"direction":monitor.direction,"code":frame.close_code().map(u16::from),"durationMs":start.elapsed().as_millis()})
        );
        let _ = timeout(Duration::from_secs(2), async {
            tokio::join!(client.send(frame.clone()), up.send(frame))
        })
        .await;
    });
    Ok(reply.map(|_| Body::empty()))
}
struct Monitor {
    direction: &'static str,
    progress: Arc<ingress::Progress>,
}
async fn bridge<S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Send + Unpin>(
    s: &Server,
    client: &mut WebSocket<S>,
    up: &mut Up,
    h: &mut Handshake,
    connection: &str,
    id: &Identity,
    monitor: &mut Monitor,
) -> Result<Frame> {
    let mut received = 0;
    let mut seq = 0;
    let mut compact: Option<(String, bool)> = None;
    let mut ping = tokio::time::interval(Duration::from_secs(25));
    ping.tick().await;
    let mut last = tokio::time::Instant::now();
    loop {
        tokio::select! {
            _ = ping.tick() => {
                let n = monitor.progress.bytes();
                if n != received {
                    received = n;
                    last = tokio::time::Instant::now();
                }
                if last.elapsed() >= Duration::from_secs(75) {
                    if monitor.progress.waiting() {
                        return Ok(Frame::close(1013.into(), "relay busy"));
                    }
                    return Ok(Frame::close(1001.into(), "heartbeat timeout"));
                }
                timeout(Duration::from_secs(75), client.send(Frame::ping(Bytes::new()))).await??;
            }
            msg = client.next_frame() => {
                monitor.direction = "client";
                received = monitor.progress.bytes();
                last = tokio::time::Instant::now();
                let frame = match msg {
                    Err(yawc::WebSocketError::FrameTooLarge) => {
                        return Ok(Frame::close(1009.into(), "message too large"));
                    }
                    msg => msg?,
                };
                if frame.opcode() == OpCode::Close {
                    return Ok(frame);
                }
                if frame.opcode().is_control() {
                    monitor.progress.control(frame.payload().len());
                    continue;
                }
                let n = frame.payload().len();
                if n > id.limit {
                    return Ok(Frame::close(1009.into(), "message too large"));
                }
                monitor.direction = "relay";
                let _pending = s.pending.take(n, usize::MAX)?;
                let _small = if !id.policy.large(id.limit) {
                    match s.small.take(n, 104 * MIB) {
                        Ok(p) => Some(p),
                        Err(_) => return Ok(Frame::close(1013.into(), "relay busy")),
                    }
                } else {
                    None
                };
                let (policy, _) = Policy::read(&s.policy).await?;
                if policy.limit(id.id) != id.limit || policy.large(id.limit) != id.policy.large(id.limit) {
                    return Ok(Frame::close(
                        1012.into(),
                        "request policy changed; reconnect",
                    ));
                }
                seq += 1;
                s.outbox
                    .save(connection, seq, frame.payload().clone())
                    .await?;
                let next = if frame.opcode() == OpCode::Text {
                    context::window(frame.payload())
                } else {
                    None
                };
                if matches!((&compact,&next),(Some((old,true)),Some((new,false))) if old!=new) {
                    let _ = timeout(Duration::from_secs(2),up.send(Frame::close(1000.into(), "context window changed"))).await;
                    *up = h.connect(s).await?;
                }
                compact = next.filter(|x| x.1).map(|x| (x.0, false));
                timeout(Duration::from_secs(75), up.send(frame)).await??;
                monitor.progress.complete();
                last = tokio::time::Instant::now();
            }
            msg = up.next_frame() => {
                monitor.direction = "upstream";
                let f = msg?;
                if f.opcode() == OpCode::Close {
                    return Ok(f);
                }
                if f.opcode().is_control() {
                    continue;
                }
                if f.opcode() == OpCode::Text
                    && let Some((_, done)) = &mut compact
                    && !*done
                {
                    *done = context::completed(f.payload())
                }
                timeout(Duration::from_secs(75), client.send(f)).await??;
            }
        }
    }
}
