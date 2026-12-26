use crate::{audit::Audit, auth::Auth, engine::Engine, policy::Policy, store::remove, *};
use axum::{
    body::to_bytes,
    extract::{ConnectInfo, Request, State},
    middleware::{self, Next},
};
use std::{net::SocketAddr, path::PathBuf, sync::Arc};
use tokio::sync::Mutex;
use tower::ServiceExt;
use tower_http::services::{ServeDir, ServeFile};
const VERSION: &str = env!("CARGO_PKG_VERSION");
struct App {
    engine: Arc<Engine>,
    audit: Arc<Audit>,
    auth: Auth,
    analytics: analytics::Analytics,
    resources: resources::Resources,
    policy: PathBuf,
    writes: Mutex<()>,
    infra: Mutex<(String, V, i64)>,
    start: String,
    web: PathBuf,
}
fn redirect(path: &str) -> Result<Response> {
    Ok(Response::builder()
        .status(302)
        .header("location", path)
        .body(axum::body::Body::empty())?)
}
fn number(v: &str) -> Result<i64> {
    v.parse()
        .ok()
        .filter(|n| *n > 0)
        .ok_or_else(|| fail(400, "编号无效"))
}
fn query(input: &str) -> V {
    V::Object(
        url::form_urlencoded::parse(input.as_bytes())
            .map(|(k, v)| (k.to_string(), json!(v)))
            .collect(),
    )
}
async fn secure(req: Request, next: Next) -> Response {
    let mut r = next.run(req).await;
    for (k, v) in [
        (
            "content-security-policy",
            "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; worker-src 'self'; img-src 'self' data: blob:; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com",
        ),
        ("x-frame-options", "SAMEORIGIN"),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        ("cross-origin-resource-policy", "same-origin"),
        ("cross-origin-opener-policy", "same-origin"),
        (
            "strict-transport-security",
            "max-age=31536000; includeSubDomains",
        ),
        ("x-dns-prefetch-control", "off"),
        ("x-permitted-cross-domain-policies", "none"),
        ("x-xss-protection", "0"),
    ] {
        r.headers_mut().insert(k, v.parse().unwrap());
    }
    r
}
async fn dispatch(
    State(s): State<Arc<App>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    req: Request,
) -> Response {
    // 保存配置可能同时更新文件、内存和调度。请求发出后关闭页面不能在原子替换期间丢掉写锁。
    let write = req.method() == "PUT"
        || (req.method() == "POST"
            && (req.uri().path().ends_with("/reset/confirm")
                || req.uri().path().ends_with("/prompts/purge")
                || req.uri().path().ends_with("/unban")));
    let task = async move {
        let mut cookie = None;
        let response = s.route(peer, req, &mut cookie).await.unwrap_or_else(error);
        (response, cookie)
    };
    let (mut reply, cookie) = if write {
        match tokio::spawn(task).await {
            Ok(v) => v,
            Err(e) => return error(e.into()),
        }
    } else {
        task.await
    };
    if !reply.headers().contains_key("cache-control") {
        reply
            .headers_mut()
            .insert("cache-control", "no-store".parse().unwrap());
    }
    if let Some(v) = cookie
        && let Ok(value) = v.parse()
    {
        reply.headers_mut().append("set-cookie", value);
    }
    reply
}
impl App {
    async fn health(&self) -> V {
        let mut jobs = self.engine.jobs().await;
        for j in &mut jobs {
            remove(j, "message")
        }
        let failed = self.engine.store.failed();
        let ok = !failed && !jobs.iter().any(|j| j["health"] == "degraded");
        json!({"status":if ok{"healthy"}else{"degraded"},"version":VERSION,"reachable":true,"storageError":failed,"jobs":jobs,"audit":self.audit.health()})
    }
    async fn dashboard(self: &Arc<Self>) -> V {
        let e = &self.engine;
        let (cfg, rev) = e.settings().await;
        let jobs = e.jobs().await;
        let healthy = !e.store.failed() && !jobs.iter().any(|j| j["health"] == "degraded");
        let mut cached = self.infra.lock().await;
        let key = hash(serde_json::to_vec(&cfg.accounts).unwrap());
        if cached.0 != key {
            *cached = (key.clone(), json!([]), 0)
        }
        if cached.2 <= Utc::now().timestamp() {
            cached.2 = Utc::now().timestamp() + 60;
            let app = self.clone();
            let c = cfg.clone();
            tokio::spawn(async move {
                let rows=app.engine.api.infrastructure(&c).await.unwrap_or_else(|_|V::Array(c.accounts.iter().map(|a|json!({"accountKey":a.key,"email":a.email,"proxy":null,"error":"暂时无法读取代理信息"})).collect()));
                let mut cache = app.infra.lock().await;
                if cache.0 == key {
                    cache.1 = rows
                }
            });
        }
        let infra = cached.1.clone();
        drop(cached);
        let accounts = e
            .store
            .read(|d| {
                d["accounts"]
                    .as_object()
                    .unwrap()
                    .values()
                    .cloned()
                    .collect::<Vec<_>>()
            })
            .await;
        json!({"generatedAt":now(),"service":{"version":VERSION,"startedAt":self.start,"health":if healthy{"healthy"}else{"degraded"}},"config":cfg,"configRevision":rev,"accounts":accounts,"infrastructure":infra,"jobs":jobs,"events":*e.store.events.lock().await})
    }
    async fn route(
        self: &Arc<Self>,
        peer: SocketAddr,
        mut req: Request,
        cookie: &mut Option<String>,
    ) -> Result<Response> {
        let path = req.uri().path().to_owned();
        let method = req.method().clone();
        match (method.as_str(), path.as_str()) {
            ("GET", "/health") => {
                let v = self.health().await;
                return Ok(status(if v["status"] == "healthy" { 200 } else { 503 }, v));
            }
            ("POST", "/internal/prompts/capture" | "/internal/prompts/capture/ws") => {
                return self.audit.capture(req, path.ends_with("/ws")).await;
            }
            ("GET", "/auth/oauth/callback") => {
                *cookie = Some(self.auth.marker(""));
                return redirect(&format!("{}/auth/callback", self.auth.path));
            }
            _ => {}
        }
        let Some(relative) = path.strip_prefix(&self.auth.path) else {
            return Ok(StatusCode::NOT_FOUND.into_response());
        };
        if relative.is_empty() {
            return redirect(&format!("{}/", self.auth.path));
        }
        let Some(api_path) = relative.strip_prefix("/api/") else {
            if !relative.starts_with('/')
                || relative == "/api"
                || !matches!(method.as_str(), "GET" | "HEAD")
            {
                return Err(fail(404, "接口不存在"));
            }
            *req.uri_mut() = relative.parse()?;
            return Ok(ServeDir::new(&self.web)
                .fallback(ServeFile::new(self.web.join("index.html")))
                .oneshot(req)
                .await?
                .into_response());
        };
        let (p, body) = req.into_parts();
        let h = &p.headers;
        if method != "GET" && self.auth.production && header(h, "origin") != self.auth.origin {
            return Err(fail(403, "请求来源无效"));
        }
        let api_path = percent_encoding::percent_decode_str(api_path)
            .decode_utf8()
            .map_err(|_| fail(400, "路径无效"))?;
        let route = api_path.split('/').collect::<Vec<_>>();
        let q = query(p.uri.query().unwrap_or(""));
        let bytes = to_bytes(body, 256 * 1024)
            .await
            .map_err(|_| fail(413, "请求过大"))?;
        let b = if bytes.is_empty() {
            json!({})
        } else {
            serde_json::from_slice::<V>(&bytes).map_err(|_| fail(400, "请求格式无效"))?
        };
        let e = &self.engine;
        let api = &e.api;
        let store = &e.store;
        match (method.as_str(), route.as_slice()) {
            ("GET", ["auth", "config"]) => {
                let v = api.get("/settings/public").await?;
                return Ok(status(
                    200,
                    json!({"siteName":v["site_name"],"turnstileEnabled":v["turnstile_enabled"],"turnstileSiteKey":v["turnstile_site_key"],"githubOAuthEnabled":v["github_oauth_enabled"],"googleOAuthEnabled":v["google_oauth_enabled"]}),
                ));
            }
            ("GET", ["auth", "oauth", provider, "start"]) => {
                if !matches!(*provider, "github" | "google") {
                    return Err(fail(400, "登录方式无效"));
                }
                let settings = api.get("/settings/public").await?;
                if settings[format!("{provider}_oauth_enabled")] != true {
                    return Err(fail(404, "该登录方式尚未启用"));
                }
                *cookie = Some(self.auth.marker(provider));
                return redirect(&format!(
                    "{}/auth/oauth/{provider}/start?redirect=%2Fdashboard",
                    url::Url::parse(&api.base)?.path().trim_end_matches('/')
                ));
            }
            ("POST", ["auth", kind @ ("login" | "2fa" | "oauth")]) => {
                // 只有本机反向代理的连接使用由 Nginx 覆写的地址。
                let ip = peer.ip();
                let local =
                    ip.is_loopback() || matches!(ip,std::net::IpAddr::V4(v) if v.is_private());
                let ip = if local && self.auth.production {
                    header(h, "x-real-ip").parse().unwrap_or(ip)
                } else {
                    ip
                };
                self.auth.rate(ip, kind)?;
                let v = self.auth.login(api, kind, &b, cookie).await?;
                if v["status"] == "authenticated" {
                    store
                        .event(
                            "auth",
                            "info",
                            None,
                            format!("管理员 {} 已登录", string(&v["user"]["email"])),
                            json!({"method":kind}),
                        )
                        .await?
                }
                return Ok(status(200, v));
            }
            _ => {}
        }
        let auth = match self.auth.validate(api, h, cookie).await {
            Ok(v) => v,
            Err(err) if matches!(error_code(&err), 401 | 403) => {
                *cookie = Some(self.auth.expire());
                return Ok(status(
                    error_code(&err),
                    json!({"code":"session_revoked","error":if error_code(&err)==403{"管理员权限已失效"}else{"登录已失效，请重新登录"}}),
                ));
            }
            Err(_) => return Err(fail(503, "暂时无法验证登录状态，请稍后重试")),
        };
        let actor = string(&auth["user"]["email"]);
        let v = match (method.as_str(), route.as_slice()) {
            ("POST", ["auth", "logout"]) => {
                *cookie = Some(self.auth.expire());
                let _ = api
                    .post(
                        "/auth/logout",
                        compact(json!({"refresh_token":auth["refreshToken"]})),
                    )
                    .await;
                json!({"ok":true})
            }
            ("GET", ["bootstrap"]) => {
                json!({"user":auth["user"],"dashboard":self.dashboard().await})
            }
            ("GET", ["dashboard"]) => self.dashboard().await,
            ("GET", ["settings", "options"]) => api.options(false).await?,
            ("GET", ["accounts", key, "analytics"]) => self.analytics.account(e, key, &q).await?,
            ("GET", ["resources"]) => self.resources.read(&q).await?,
            ("GET" | "PUT", ["resources", "runtime"]) => {
                let v = self.resources.runtime(method == "PUT", &b, actor).await?;
                if method == "PUT" {
                    let _ = store
                        .event(
                            "configuration",
                            "info",
                            None,
                            format!(
                                "管理员 {actor} 提交运行参数，连接池 {}，内存 {} MiB",
                                b["dbMaxOpenConnections"], b["memoryMiB"]
                            ),
                            json!({"operation":v["lastApply"]["id"]}),
                        )
                        .await;
                    return Ok(status(202, v));
                }
                v
            }
            ("GET", ["request-limits"]) => Policy::read(&self.policy).await?.1,
            ("PUT", ["request-limits"]) => {
                let _guard = self.writes.lock().await;
                let v = Policy::save(&self.policy, &b, actor).await?;
                if v["revision"] != b["revision"] {
                    let _ = store
                        .event(
                            "configuration",
                            "info",
                            None,
                            format!(
                                "管理员 {actor} 更新请求大小，默认 {} MiB，{} 个用户例外",
                                b["defaultMaxMiB"],
                                items(&b["userOverrides"]).len()
                            ),
                            v["policy"].clone(),
                        )
                        .await;
                }
                v
            }
            ("POST", ["reset", "confirm"]) => {
                e.confirm(&b, actor).await?;
                json!({"ok":true})
            }
            ("POST", ["run"]) => {
                e.manual(string(&b["kind"]))?;
                json!({"accepted":true,"kind":b["kind"]})
            }
            ("PUT", ["config"]) => {
                let _guard = self.writes.lock().await;
                let cfg = config::Config::parse(b).map_err(|e| fail(400, e.to_string()))?;
                let (revision, changed, mut warning) =
                    e.replace(cfg.clone(), header(h, "if-match")).await?;
                if changed
                    && self
                        .audit
                        .configure(cfg.prompt_audit.clone())
                        .await
                        .is_err()
                {
                    warning = Some(format!(
                        "{}配置已保存，审计留存清理未完成，将自动重试",
                        warning.unwrap_or_default()
                    ))
                }
                store.event("configuration",if warning.is_some(){"warning"}else{"success"},None,warning.as_deref().unwrap_or("运维自动化配置已更新"),json!({"accounts":cfg.accounts.iter().map(|x|&x.email).collect::<Vec<_>>(),"promptAuditRetention":cfg.prompt_audit,"userConcurrencySchedule":cfg.user_concurrency_schedule})).await?;
                compact(json!({"config":cfg,"revision":revision,"warning":warning}))
            }
            ("POST", ["prompts", "query"]) => self.audit.list(&b).await?,
            ("GET", ["prompts", "filter-options"]) => api.options(true).await?,
            ("GET", ["prompts", "storage"]) => self.audit.storage().await?,
            ("GET", ["prompts", "sessions", finger]) => {
                self.audit.session(finger, q["cursor"].as_str()).await?
            }
            ("GET", ["prompts", "media", id]) => return self.audit.media(number(id)?).await,
            ("GET", ["prompts", id]) => self.audit.detail(id).await?,
            ("POST", ["prompts", "purge"]) => {
                let at = match string(&b["scope"]) {
                    "all" => Some(Utc::now()),
                    "before" => date(string(&b["before"])).filter(|d| *d <= Utc::now()),
                    _ => None,
                }
                .ok_or_else(|| fail(400, "清理范围无效"))?;
                let v = self.audit.purge(Some(iso(at))).await?;
                store
                    .event(
                        "prompt_audit",
                        "warning",
                        None,
                        format!("管理员 {actor} 已清理提示词审计数据"),
                        merge(v.clone(), json!({"scope":b["scope"]})),
                    )
                    .await?;
                v
            }
            ("POST", ["prompts", "users", id, "unban"]) => {
                let id = number(id)?;
                let r = api
                    .post(&format!("/admin/risk-control/users/{id}/unban"), V::Null)
                    .await;
                let ok = r.is_ok();
                store
                    .event(
                        "prompt_audit",
                        if ok { "success" } else { "error" },
                        None,
                        format!("{actor} 解封用户 {id} {}", if ok { "成功" } else { "失败" }),
                        json!({"actor":actor,"userId":id,"success":ok}),
                    )
                    .await?;
                r?;
                self.audit.reads.clear();
                json!({"ok":true,"userId":id})
            }
            _ => return Err(fail(404, "接口不存在")),
        };
        Ok(status(200, v))
    }
}
pub async fn serve() -> Result<()> {
    let auth = Auth::new()?;
    let engine = Engine::open().await?;
    let policy = engine
        .store
        .path
        .parent()
        .context("状态路径无效")?
        .join("request-limits/policy.json");
    Policy::init(&policy).await?;
    let audit = Audit::open(engine.settings().await.0.prompt_audit).await?;
    let s = Arc::new(App {
        engine: engine.clone(),
        auth,
        audit: audit.clone(),
        policy,
        resources: resources::Resources::new()?,
        analytics: analytics::Analytics::new()?,
        start: now(),
        infra: Default::default(),
        writes: Default::default(),
        web: env("WEB_ROOT", "dist/web").into(),
    });
    engine.start();
    let app = axum::Router::new()
        .fallback(dispatch)
        .layer(middleware::from_fn(secure))
        .with_state(s);
    let result = listen(&env("HOST", "127.0.0.1"), env("PORT", "8080").parse()?, app).await;
    audit.drain().await;
    result
}
