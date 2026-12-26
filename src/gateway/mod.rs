use crate::*;
use axum::{
    body::Body,
    extract::{Request, State},
};
use bytes::Bytes;
use futures_util::{StreamExt, TryStreamExt};
use policy::Policy;
use std::{
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};
use tokio::{
    fs::File,
    io::{AsyncReadExt, AsyncSeekExt},
    time::timeout,
};
use tokio_util::io::{ReaderStream, StreamReader};
mod context;
mod ingress;
mod outbox;
mod ws;
pub use context::normalize;
#[derive(Default, Clone)]
struct Counter(Arc<AtomicUsize>);
struct Permit(Counter, usize);
impl Drop for Permit {
    fn drop(&mut self) {
        self.0.0.fetch_sub(self.1, Ordering::SeqCst);
    }
}
impl Counter {
    fn get(&self) -> usize {
        self.0.load(Ordering::SeqCst)
    }
    fn take(&self, n: usize, max: usize) -> Result<Permit> {
        self.0
            .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |v| {
                v.checked_add(n).filter(|x| *x <= max)
            })
            .map_err(|_| fail(429, "大请求通道繁忙，请稍后重试"))?;
        Ok(Permit(self.clone(), n))
    }
}
struct Server {
    origin: String,
    policy: PathBuf,
    db: deadpool_postgres::Pool,
    client: reqwest::Client,
    outbox: Arc<outbox::Queue>,
    active: Counter,
    large: Counter,
    pending: Counter,
    ingress: ingress::Budget,
    small: Counter,
    disk: Counter,
    spool: PathBuf,
}
struct Identity {
    policy: Policy,
    id: i64,
    limit: usize,
}
impl Server {
    async fn identify(&self, h: &HeaderMap, query: &str) -> Result<Identity> {
        let auth = header(h, "authorization");
        let key = if auth
            .get(..7)
            .is_some_and(|s| s.eq_ignore_ascii_case("bearer "))
        {
            auth[7..].trim()
        } else {
            auth
        };
        let token = [key, header(h, "x-api-key"), header(h, "x-goog-api-key")]
            .into_iter()
            .find(|s| !s.is_empty())
            .map(str::to_owned)
            .or_else(|| {
                url::form_urlencoded::parse(query.as_bytes())
                    .find(|(k, _)| k == "key")
                    .map(|(_, v)| v.into_owned())
            })
            .unwrap_or_default();
        if token.is_empty() || token.len() > 256 {
            return Err(fail(401, "API Key 无效"));
        }
        let ((policy, _), id) = tokio::try_join!(Policy::read(&self.policy), async {
            let c = self.db.get().await?;
            Ok::<_, anyhow::Error>(
                c.query_opt(
                    "SELECT user_id::bigint FROM sub2api_ops.resolve_gateway_user($1)",
                    &[&token],
                )
                .await?
                .and_then(|r| r.get::<_, Option<i64>>(0)),
            )
        })
        .map_err(|_| fail(503, "请求限制或用户身份服务暂时不可用"))?;
        let id = id.ok_or_else(|| fail(401, "API Key 无效或用户已停用"))?;
        Ok(Identity {
            limit: policy.limit(id),
            policy,
            id,
        })
    }
    fn reserve(&self, n: usize) -> Result<Permit> {
        let p = self.disk.take(n, usize::MAX)?;
        if fs2::available_space(&self.spool)? < self.disk.get().saturating_add(128 * MIB) as u64 {
            return Err(fail(507, "临时磁盘空间不足，请稍后重试"));
        }
        Ok(p)
    }
}
pub fn gateway_path(path: &str) -> bool {
    static PATH: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"^/(?:v1(?:beta)?|backend-api/codex|antigravity/(?:v1(?:beta)?|models)|(?:api/v3|v3)/contents|contents|responses|alpha/search|models|messages|chat/completions|embeddings|images|videos|tts|stt|custom-voices|realtime|web_search|x_search)(?:/|$)").unwrap()
    });
    PATH.is_match(path)
        && !percent_encoding::percent_decode_str(path)
            .decode_utf8_lossy()
            .split(['/', '\\'])
            .any(|s| s == "..")
}
fn responses(s: &str) -> bool {
    matches!(
        s.strip_suffix('/').unwrap_or(s),
        "/responses" | "/v1/responses" | "/backend-api/codex/responses"
    )
}
pub fn accepts_events(s: &str) -> bool {
    s.split(',').any(|part| {
        let mut fields = part.split(';').map(str::trim);
        fields
            .next()
            .is_some_and(|s| s.eq_ignore_ascii_case("text/event-stream"))
            && !fields.any(|v| {
                v.split_once('=').is_some_and(|(k, v)| {
                    k.trim().eq_ignore_ascii_case("q") && v.trim().parse::<f32>() == Ok(0.)
                })
            })
    })
}
fn clean(h: &mut HeaderMap) {
    let connection = h.remove("connection");
    if let Some(value) = connection.and_then(|v| v.to_str().ok().map(str::to_owned)) {
        for k in value.split(',') {
            h.remove(k.trim());
        }
    }
    for k in [
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "proxy-connection",
        "te",
        "trailer",
        "transfer-encoding",
        "upgrade",
        "host",
    ] {
        h.remove(k);
    }
}
fn gateway_error(e: anyhow::Error) -> Response {
    if let Some(err) = e.downcast_ref::<std::io::Error>()
        && matches!(
            err.raw_os_error(),
            Some(libc::ENOSPC | libc::EACCES | libc::EIO | libc::EROFS)
        )
    {
        return gateway_error(fail(503, "请求临时存储不可用"));
    }
    let (code, msg) = e
        .downcast_ref::<Failure>()
        .map(|f| (f.0, f.1.as_str()))
        .unwrap_or((502, "请求网关暂时不可用"));
    let kind = match code {
        401 => "invalid_api_key",
        413 => "request_too_large",
        429 => "large_request_busy",
        503 => "request_policy_unavailable",
        507 => "request_storage_full",
        502 => "gateway_error",
        _ => "request_limit_error",
    };
    let mut r = status(code, json!({"error":{"message":msg,"type":kind}}));
    if code == 429 {
        r.headers_mut().insert("retry-after", "5".parse().unwrap());
    }
    r
}
// 日志只收录白名单字段。响应流被客户端取消时也会触发 Drop。
struct Metrics {
    start: std::time::Instant,
    request_id: String,
    user: Option<i64>,
    bytes: usize,
    auth: u128,
    upload: Option<u128>,
    forwarded: Option<u128>,
    headers: Option<u128>,
    upstream: Option<u16>,
    status: u16,
    keepalive: bool,
    complete: bool,
}
impl Metrics {
    fn new(h: &HeaderMap) -> Self {
        let id = header(h, "x-request-id");
        let request_id = if id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit()) {
            id.to_string()
        } else {
            crate::store::uuid()
        };
        Self {
            start: std::time::Instant::now(),
            request_id,
            user: None,
            bytes: 0,
            auth: 0,
            upload: None,
            forwarded: None,
            headers: None,
            upstream: None,
            status: 499,
            keepalive: false,
            complete: false,
        }
    }
    fn finish(&mut self) {
        self.complete = true
    }
    fn ms(&self) -> u128 {
        self.start.elapsed().as_millis()
    }
    fn received(&mut self, code: u16) {
        self.headers = Some(self.ms());
        self.upstream = Some(code)
    }
}
impl Drop for Metrics {
    fn drop(&mut self) {
        let total = self.ms();
        println!(
            "{}",
            json!({"event":"http.complete","requestId":self.request_id,"userId":self.user,"bodyBytes":self.bytes,"authMs":self.auth,"uploadMs":self.upload,"upstreamHeadersMs":self.forwarded.map(|t|self.headers.unwrap_or(total).saturating_sub(t)),"responseMs":self.headers.map(|t|total.saturating_sub(t)),"totalMs":total,"upstreamStatus":self.upstream,"status":self.status,"keepalive":self.keepalive,"clientDisconnected":!self.complete})
        );
    }
}
async fn gateway(State(s): State<Arc<Server>>, req: Request) -> Response {
    if req.method() == "GET" && req.uri() == "/health" {
        let (out, delivery) = s.outbox.stats().await;
        return Json(json!({"status":if out["warning"]==true||delivery["retrying"]==true{"degraded"}else{"ok"},"outbox":out,"delivery":delivery,"activeConnections":s.active.get(),"pendingBytes":s.pending.get(),"activeLargeRequests":s.large.get()})).into_response();
    }
    if !gateway_path(req.uri().path()) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let socket = header(req.headers(), "upgrade").eq_ignore_ascii_case("websocket");
    let mut metrics = (!socket).then(|| Metrics::new(req.headers()));
    let result = async {
        let id = s
            .identify(req.headers(), req.uri().query().unwrap_or(""))
            .await?;
        let Some(m) = metrics.as_mut() else {
            return ws::upgrade(s, req, id).await;
        };
        m.user = Some(id.id);
        m.auth = m.ms();
        forward(s, req, id, &mut metrics).await
    }
    .await;
    result.unwrap_or_else(|e| {
        let response = gateway_error(e);
        if let Some(m) = &mut metrics {
            m.status = response.status().as_u16();
            m.complete = true
        }
        response
    })
}
async fn forward(
    s: Arc<Server>,
    req: Request,
    id: Identity,
    metrics: &mut Option<Metrics>,
) -> Result<Response> {
    use async_compression::tokio::bufread::*;
    let m = metrics.as_mut().expect("HTTP 计时已初始化");
    let (mut p, b) = req.into_parts();
    let enc = header(&p.headers, "content-encoding").to_ascii_lowercase();
    let too_big = || fail(413, format!("请求超过该用户 {} MiB 上限", id.limit / MIB));
    if matches!(enc.as_str(), "" | "identity")
        && header(&p.headers, "content-length")
            .parse::<usize>()
            .unwrap_or(0)
            > id.limit
    {
        return Err(too_big());
    }
    let stream = StreamReader::new(b.into_data_stream().map_err(std::io::Error::other));
    let mut reader: Box<dyn tokio::io::AsyncRead + Send + Unpin> = match enc.as_str() {
        "" | "identity" => Box::new(stream),
        "gzip" => {
            let mut dec = GzipDecoder::new(stream);
            dec.multiple_members(true);
            Box::new(dec)
        }
        "br" => Box::new(BrotliDecoder::new(stream)),
        "zstd" => {
            let mut dec = ZstdDecoder::new(stream);
            dec.multiple_members(true);
            Box::new(dec)
        }
        _ => return Err(fail(415, "不支持的请求压缩格式")),
    };
    let spool = s.spool.clone();
    let mut file = tokio::task::spawn_blocking(move || tempfile::tempfile_in(spool)).await??;
    let mut size = 0;
    let mut chunk = vec![0; 128 * 1024];
    let mut filled = 0;
    loop {
        let n = reader
            .read(&mut chunk[filled..])
            .await
            .map_err(|_| fail(400, "请求正文或压缩内容无效"))?;
        size += n;
        m.bytes = size;
        if size > id.limit {
            return Err(too_big());
        }
        filled += n;
        if n > 0 && filled < chunk.len() {
            continue;
        }
        if filled > 0 {
            // 合并网络小块，磁盘空间检查与实际写入在同一阻塞任务内完成。
            let srv = s.clone();
            (file, chunk) = tokio::task::spawn_blocking(move || -> Result<_> {
                use std::io::Write;
                let _space = srv.reserve(filled)?;
                file.write_all(&chunk[..filled])
                    .map_err(|_| fail(503, "请求临时存储不可用"))?;
                Ok((file, chunk))
            })
            .await??;
            filled = 0;
        }
        if n == 0 {
            break;
        }
    }
    drop(reader);
    drop(chunk);
    m.upload = Some(m.ms() - m.auth);
    let mut permit = if id.policy.large(size) {
        Some(s.large.take(1, id.policy.max_large_concurrent)?)
    } else {
        None
    };
    let post = p.method == "POST" && responses(p.uri.path());
    if post
        && size > 0
        && header(&p.headers, "content-type")
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .eq_ignore_ascii_case("application/json")
    {
        let srv = s.clone();
        (file, size, permit) = tokio::task::spawn_blocking(move || -> Result<_> {
            use std::io::Write;
            // SAFETY: 匿名临时文件由当前任务独占，写入已经结束，不再截断或修改。
            // 只读映射在文件交给上游前释放。请求取消时由本任务持有大请求通道直至退出。
            let map = unsafe { memmap2::Mmap::map(&file)? };
            if !context::may_have_reference(&map) {
                return Ok((file, size, permit));
            }
            let mut dst = std::io::BufWriter::new(tempfile::tempfile_in(&srv.spool)?);
            let _space = srv.reserve(size)?;
            if normalize(&map, &mut dst)? {
                dst.flush()?;
                let file = dst.into_inner()?;
                let n = file.metadata()?.len() as usize;
                Ok((file, n, permit))
            } else {
                Ok((file, size, permit))
            }
        })
        .await??;
    }
    let mut file = File::from_std(file);
    file.rewind().await?;
    let events = post && accepts_events(header(&p.headers, "accept"));
    clean(&mut p.headers);
    p.headers.remove("content-encoding");
    p.headers.remove("expect");
    p.headers.insert("accept-encoding", "identity".parse()?);
    p.headers.insert("content-length", size.into());
    let url = format!(
        "{}{}",
        s.origin,
        p.uri.path_and_query().context("路径无效")?
    );
    let init = s
        .client
        .request(p.method, url)
        .headers(p.headers)
        .body(reqwest::Body::wrap_stream(ReaderStream::with_capacity(
            file,
            128 * 1024,
        )));
    m.upload = Some(m.ms() - m.auth);
    m.forwarded = Some(m.ms());
    let mut send = Box::pin(init.send());
    let ready = if events {
        timeout(Duration::from_secs(10), &mut send).await.ok()
    } else {
        Some(send.as_mut().await)
    };
    let mut response = Response::new(Body::empty());
    let mut upstream = match ready {
        Some(v) => {
            let r = v?;
            m.received(r.status().as_u16());
            *response.status_mut() = r.status();
            *response.headers_mut() = r.headers().clone();
            clean(response.headers_mut());
            Some(r)
        }
        None => {
            let h = response.headers_mut();
            h.insert("content-type", "text/event-stream".parse()?);
            h.insert("cache-control", "no-cache".parse()?);
            h.insert("x-accel-buffering", "no".parse()?);
            None
        }
    };
    m.status = response.status().as_u16();
    let mut metrics = metrics.take().unwrap();
    let stream = async_stream::stream! {
        let _permit = permit;
        if upstream.is_none() {
            loop {
                metrics.keepalive = true;
                yield Ok::<Bytes, reqwest::Error>(Bytes::from_static(
                    b": keepalive\n\n",
                ));
                if let Ok(reply) = timeout(Duration::from_secs(10), &mut send).await {
                    if let Ok(r) = &reply {
                        metrics.received(r.status().as_u16())
                    }
                    match reply {
                        Ok(r)
                            if r.status().is_success()
                                && header(r.headers(), "content-type")
                                    .to_ascii_lowercase()
                                    .starts_with("text/event-stream") =>
                        {
                            upstream = Some(r);
                            break;
                        }
                        other => {
                            let code = other.map(|r| r.status().as_u16()).unwrap_or(502);
                            let msg = json!({"type":"error","sequence_number":0,"code":"gateway_upstream_error","message":format!("Sub2API 返回 HTTP {code}，本次响应未完成"),"param":null});
                            metrics.finish();
                            yield Ok(Bytes::from(format!("event: error\ndata: {msg}\n\n")));
                            return;
                        }
                    }
                }
            }
        }
        if let Some(r) = upstream {
            let mut remaining = r.content_length();
            let mut stream = r.bytes_stream();
            while let Some(x) = stream.next().await {
                match &x {
                    Ok(bytes) => {
                        if let Some(n) = &mut remaining {
                            *n = n.saturating_sub(bytes.len() as u64);
                            if *n == 0 {
                                metrics.finish()
                            }
                        }
                    }
                    Err(_) => metrics.finish(),
                }
                yield x;
            }
            metrics.finish();
        }
    };
    *response.body_mut() = Body::from_stream(stream);
    Ok(response)
}
pub async fn serve() -> Result<()> {
    let policy = PathBuf::from(env("REQUEST_LIMITS_PATH", "/request-limits/policy.json"));
    Policy::read(&policy).await?;
    let url = url::Url::parse(&required("WS_RELAY_UPSTREAM_ORIGIN")?)?;
    ensure!(
        matches!(url.scheme(), "ws" | "wss")
            && url.path() == "/"
            && url.query().is_none()
            && url.fragment().is_none()
            && url.username().is_empty()
            && url.password().is_none(),
        "上游地址无效"
    );
    let origin = url.as_str().trim_end_matches('/').replacen("ws", "http", 1);
    let client = http()
        .read_timeout(Duration::from_secs(3600))
        .http1_only()
        .retry(reqwest::retry::never())
        .build()?;
    let outbox = outbox::Queue::open().await?;
    let spool = outbox.root.join("http-requests");
    tokio::fs::create_dir_all(&spool).await?;
    let s = Arc::new(Server {
        origin,
        policy,
        db: db::pool("WS_RELAY", "ops-relay", 2, 1500, true)?,
        client,
        outbox,
        spool,
        active: Counter::default(),
        large: Counter::default(),
        pending: Counter::default(),
        ingress: ingress::Budget::detect(),
        small: Counter::default(),
        disk: Counter::default(),
    });
    listen(
        &env("WS_RELAY_HOST", "0.0.0.0"),
        env("WS_RELAY_PORT", "8090").parse()?,
        axum::Router::new().fallback(gateway).with_state(s),
    )
    .await
}
