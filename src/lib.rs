use anyhow::{Context, Result, ensure};
use axum::{
    Json,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use chrono::{DateTime, SecondsFormat, Utc};
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
use std::{path::Path, time::Duration};
pub mod config;
pub mod db;
pub mod policy;
pub const MIB: usize = 1024 * 1024;
pub fn env(key: &str, fallback: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| fallback.into())
}
pub fn required(key: &str) -> Result<String> {
    let v = std::env::var(key).with_context(|| format!("未设置 {key}"))?;
    ensure!(!v.is_empty(), "{key} 不能为空");
    Ok(v)
}
pub fn secret() -> Result<String> {
    let s = required("PROMPT_CAPTURE_SECRET")?;
    ensure!(s.len() >= 32, "采集凭据长度不足");
    Ok(s)
}
pub fn iso(t: DateTime<Utc>) -> String {
    t.to_rfc3339_opts(SecondsFormat::Millis, true)
}
pub fn now() -> String {
    iso(Utc::now())
}
pub fn date(s: &str) -> Option<DateTime<Utc>> {
    s.parse().ok()
}
pub fn hash(b: impl AsRef<[u8]>) -> String {
    hex::encode(Sha256::digest(b))
}
pub fn header<'a>(h: &'a HeaderMap, k: &str) -> &'a str {
    h.get(k).and_then(|s| s.to_str().ok()).unwrap_or("").trim()
}
pub fn string(v: &V) -> &str {
    v.as_str().unwrap_or("")
}
pub fn int(v: &V) -> i64 {
    v.as_i64().or_else(|| string(v).parse().ok()).unwrap_or(0)
}
pub fn num(v: &V) -> f64 {
    v.as_f64().or_else(|| string(v).parse().ok()).unwrap_or(0.)
}
pub fn items(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
pub fn merge(mut v: V, patch: V) -> V {
    if !v.is_object() {
        v = json!({})
    }
    if let V::Object(m) = patch {
        v.as_object_mut().unwrap().extend(m)
    }
    v
}
pub fn compact(mut v: V) -> V {
    if let Some(m) = v.as_object_mut() {
        m.retain(|_, x| !x.is_null())
    }
    v
}
pub async fn atomic(path: &Path, data: Vec<u8>) -> Result<()> {
    let path = path.to_owned();
    tokio::task::spawn_blocking(move || -> Result<()> {
        use std::io::Write;
        let root = path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or(Path::new("."));
        std::fs::create_dir_all(root)?;
        let mut tmp = tempfile::NamedTempFile::new_in(root)?;
        tmp.write_all(&data)?;
        tmp.as_file().sync_all()?;
        tmp.persist(&path)?;
        std::fs::File::open(root)?.sync_all()?;
        Ok(())
    })
    .await?
}
pub fn status(code: u16, v: V) -> Response {
    (
        StatusCode::from_u16(code).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
        Json(v),
    )
        .into_response()
}
#[derive(Debug, Clone)]
pub struct Failure(pub u16, pub String);
impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&self.1)
    }
}
impl std::error::Error for Failure {}
pub fn fail(code: u16, s: impl Into<String>) -> anyhow::Error {
    Failure(code, s.into()).into()
}
pub fn error_code(e: &anyhow::Error) -> u16 {
    e.downcast_ref::<Failure>().map(|f| f.0).unwrap_or(503)
}
fn public_failure(e: anyhow::Error) -> Failure {
    if let Some(f) = e.downcast_ref::<Failure>() {
        return f.clone();
    }
    if e.downcast_ref::<tokio_postgres::Error>()
        .and_then(|e| e.code())
        == Some(&tokio_postgres::error::SqlState::QUERY_CANCELED)
    {
        return Failure(504, "查询超时，请缩短时间范围后重试".into());
    }
    eprintln!("请求处理失败，内部依赖或存储暂不可用");
    Failure(503, "服务暂时不可用，请稍后重试".into())
}
pub fn error(e: anyhow::Error) -> Response {
    let Failure(code, message) = public_failure(e);
    status(code, json!({"error":message}))
}
pub async fn listen(host: &str, port: u16, app: axum::Router) -> Result<()> {
    let tcp = tokio::net::TcpListener::bind((host, port)).await?;
    println!("监听 {}", tcp.local_addr()?);
    axum::serve(
        tcp,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(async {
        let mut term =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).unwrap();
        tokio::select! {_=term.recv()=>{},_=tokio::signal::ctrl_c()=>{}}
    })
    .await?;
    Ok(())
}
pub fn http() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .no_proxy()
        .pool_idle_timeout(Duration::from_secs(30))
}

pub mod analytics;
pub mod audit;
pub mod auth;
pub mod cache;
pub mod client;
pub mod console;
pub mod engine;
pub mod gateway;
pub mod resources;
pub mod store;

// 只借用单个元素。原始 JSON 已由 RawValue 校验，超长输出原样写入，避免反转义后再复制。
fn visit_array<'a>(mut array: &'a str, mut visit: impl FnMut(&'a str) -> Result<()>) -> Result<()> {
    array = &array[1..array.len() - 1];
    loop {
        array = array.trim_start_matches(|c: char| c.is_ascii_whitespace() || c == ',');
        if array.is_empty() {
            break;
        }
        let mut stream =
            serde_json::Deserializer::from_str(array).into_iter::<&serde_json::value::RawValue>();
        let value = stream.next().context("无效元素")??;
        visit(value.get())?;
        array = &array[stream.byte_offset()..];
    }
    Ok(())
}
