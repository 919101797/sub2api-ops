use crate::{client::Api, *};
use base64::{Engine, engine::general_purpose::STANDARD};
use crypto_secretbox::{
    KeyInit, XSalsa20Poly1305,
    aead::{Aead, AeadCore, OsRng},
};
use percent_encoding::{NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};
use std::{
    collections::HashMap,
    net::IpAddr,
    sync::{Arc, Mutex, Weak},
};
const TTL: i64 = 2592000;
const NAME: &str = "sub2api_ops_session";
type Rotation = tokio::sync::OnceCell<Result<V, Failure>>;
pub struct Auth {
    cipher: XSalsa20Poly1305,
    pub path: String,
    pub origin: String,
    pub production: bool,
    secure: bool,
    attempts: Mutex<HashMap<(IpAddr, String), (i64, u32)>>,
    refresh: Mutex<HashMap<String, Weak<Rotation>>>,
}
fn admin(user: &V) -> Result<V> {
    if user["role"] != "admin"
        || user["status"] != "active"
        || int(&user["id"]) <= 0
        || string(&user["email"]).is_empty()
    {
        return Err(fail(403, "仅允许启用中的管理员登录"));
    }
    Ok(json!({"id":user["id"],"email":user["email"],"username":user["username"],"role":"admin"}))
}
fn revoked() -> anyhow::Error {
    fail(401, "登录已失效，请重新登录")
}
fn session(v: &V, user: V) -> Result<V> {
    ensure!(!string(&v["access_token"]).is_empty(), "上游登录响应无效");
    let ttl = int(&v["expires_in"]);
    Ok(compact(
        json!({"accessToken":v["access_token"],"refreshToken":v["refresh_token"],"user":user,"accessExpiresAt":(ttl>0).then(||Utc::now().timestamp_millis()+ttl.min(315360000)*1000)}),
    ))
}
impl Auth {
    pub fn new() -> Result<Self> {
        let cipher =
            XSalsa20Poly1305::new_from_slice(&STANDARD.decode(required("SESSION_KEY_BASE64")?)?)
                .map_err(|_| anyhow::anyhow!("会话密钥长度无效"))?;
        let path = env("COOKIE_PATH", "/ops").trim_end_matches('/').to_string();
        let origin = required("PUBLIC_ORIGIN")?;
        ensure!(
            url::Url::parse(&origin)?.host().is_some()
                && path.starts_with('/')
                && path
                    .bytes()
                    .all(|x| x.is_ascii_alphanumeric() || b"/-_".contains(&x)),
            "会话配置无效"
        );
        Ok(Self {
            cipher,
            path,
            origin,
            production: env("NODE_ENV", "development") == "production",
            secure: matches!(
                env("COOKIE_SECURE", "false").to_lowercase().as_str(),
                "1" | "true" | "on" | "yes"
            ),
            attempts: Default::default(),
            refresh: Default::default(),
        })
    }
    fn decode(&self, h: &HeaderMap) -> Option<V> {
        let raw = header(h, "cookie")
            .split(';')
            .find_map(|s| s.trim().split_once('=').filter(|x| x.0 == NAME))?
            .1;
        let plain = percent_decode_str(raw).decode_utf8().ok()?;
        let (ct, nonce) = plain.split_once(';')?;
        let nonce: [u8; 24] = STANDARD.decode(nonce).ok()?.try_into().ok()?;
        let bytes = self
            .cipher
            .decrypt((&nonce).into(), STANDARD.decode(ct).ok()?.as_slice())
            .ok()?;
        let mut v: V = serde_json::from_slice(&bytes).ok()?;
        if int(&v["__ts"]) + TTL <= Utc::now().timestamp()
            || string(&v["auth"]["accessToken"]).is_empty()
        {
            return None;
        }
        Some(v["auth"].take())
    }
    fn secure(&self) -> &str {
        if self.secure { "; Secure" } else { "" }
    }
    pub fn marker(&self, provider: &str) -> String {
        format!(
            "sub2api_ops_oauth={provider}; Path=/auth/oauth/callback; Max-Age={}; HttpOnly; SameSite=Lax{}",
            if provider.is_empty() { 0 } else { 600 },
            self.secure()
        )
    }
    pub fn expire(&self) -> String {
        format!(
            "{NAME}=; Path={}; Max-Age=0; HttpOnly; SameSite=Strict{}",
            self.path,
            self.secure()
        )
    }
    fn encode(&self, auth: &V) -> Result<String> {
        let nonce = XSalsa20Poly1305::generate_nonce(&mut OsRng);
        let data = serde_json::to_vec(&json!({"__ts":Utc::now().timestamp(),"auth":auth}))?;
        let ct = self
            .cipher
            .encrypt(&nonce, data.as_slice())
            .map_err(|_| anyhow::anyhow!("会话写入失败"))?;
        let value = format!("{};{}", STANDARD.encode(ct), STANDARD.encode(nonce));
        let age = if !string(&auth["refreshToken"]).is_empty() {
            Some(TTL)
        } else {
            auth["accessExpiresAt"]
                .as_i64()
                .map(|x| ((x - Utc::now().timestamp_millis() + 999) / 1000).clamp(0, TTL))
        };
        Ok(format!(
            "{NAME}={}; Path={}; HttpOnly; SameSite=Strict{}{}",
            utf8_percent_encode(&value, NON_ALPHANUMERIC),
            self.path,
            self.secure(),
            age.map(|n| format!("; Max-Age={n}")).unwrap_or_default()
        ))
    }
    pub fn rate(&self, ip: IpAddr, route: &str) -> Result<()> {
        let ts = Utc::now().timestamp();
        let mut attempts = self.attempts.lock().unwrap();
        attempts.retain(|_, x| x.0 > ts);
        let entry = attempts
            .entry((ip, route.to_owned()))
            .or_insert((ts + 900, 0));
        if entry.1 >= 8 {
            return Err(fail(429, "登录尝试过于频繁，请稍后重试"));
        }
        entry.1 += 1;
        Ok(())
    }
    async fn me(&self, api: &Api, access: &str) -> Result<V> {
        admin(&api.request("GET", "/auth/me", V::Null, access).await?)
    }
    pub async fn validate(
        &self,
        api: &Api,
        h: &HeaderMap,
        cookie: &mut Option<String>,
    ) -> Result<V> {
        let mut auth = self.decode(h).ok_or_else(revoked)?;
        let key = string(&auth["refreshToken"]).to_owned();
        let remaining =
            auth["accessExpiresAt"].as_i64().unwrap_or(i64::MAX) - Utc::now().timestamp_millis();
        if key.is_empty() && remaining <= 0 {
            return Err(revoked());
        }
        // 并发请求从身份复核开始共享同一次换发，包括先收到 401 的请求。
        let cell = if !key.is_empty() {
            let mut map = self.refresh.lock().unwrap();
            map.retain(|_, x| x.strong_count() > 0);
            let entry = map.entry(hash(&key)).or_default();
            Some(entry.upgrade().unwrap_or_else(|| {
                let c = Arc::new(Rotation::new());
                *entry = Arc::downgrade(&c);
                c
            }))
        } else {
            None
        };
        if remaining > 120000 || key.is_empty() {
            match self.me(api, string(&auth["accessToken"])).await {
                Ok(user) => {
                    auth["user"] = user;
                    return Ok(auth);
                }
                Err(e) if error_code(&e) == 401 && !key.is_empty() => {}
                Err(e) => return Err(e),
            }
        }
        let cell = cell.ok_or_else(revoked)?;
        let tokens = cell
            .get_or_init(|| async {
                api.post("/auth/refresh", json!({"refresh_token":key}))
                    .await
                    .map_err(|e| Failure(error_code(&e), "会话换发失败".into()))
            })
            .await
            .as_ref()
            .map_err(Clone::clone)?;
        let mut renewed = session(tokens, auth["user"].take())?;
        *cookie = Some(self.encode(&renewed)?);
        renewed["user"] = self.me(api, string(&renewed["accessToken"])).await?;
        Ok(renewed)
    }
    pub async fn login(
        &self,
        api: &Api,
        kind: &str,
        b: &V,
        cookie: &mut Option<String>,
    ) -> Result<V> {
        let invalid = || fail(400, "登录参数无效");
        let result = match kind {
            "login" => {
                let email = string(&b["email"]);
                if !email.contains('@')
                    || email.contains(char::is_whitespace)
                    || string(&b["password"]).is_empty()
                    || b.get("turnstileToken")
                        .is_some_and(|v| string(v).is_empty())
                {
                    return Err(invalid());
                }
                api.post("/auth/login",compact(json!({"email":email,"password":b["password"],"turnstile_token":b["turnstileToken"]}))).await?
            }
            "2fa" => {
                let code = string(&b["totpCode"]);
                if code.len() != 6
                    || !code.bytes().all(|x| x.is_ascii_digit())
                    || string(&b["tempToken"]).is_empty()
                {
                    return Err(invalid());
                }
                api.post(
                    "/auth/login/2fa",
                    json!({"temp_token":b["tempToken"],"totp_code":code}),
                )
                .await?
            }
            "oauth" => {
                let token = string(&b["accessToken"]);
                if !matches!(string(&b["provider"]), "github" | "google")
                    || !(20..=8192).contains(&token.len())
                    || b.get("refreshToken")
                        .is_some_and(|x| !(20..=8192).contains(&string(x).len()))
                    || b.get("expiresIn")
                        .is_some_and(|v| !(1..=2678400).contains(&int(v)))
                {
                    return Err(invalid());
                }
                let user = api.request("GET", "/auth/me", V::Null, token).await?;
                json!({"user":user,"access_token":token,"refresh_token":b["refreshToken"],"expires_in":b["expiresIn"]})
            }
            _ => return Err(invalid()),
        };
        if result["requires_2fa"] == true {
            return Ok(
                json!({"status":"two-factor-required","tempToken":result["temp_token"],"maskedEmail":result["user_email_masked"]}),
            );
        }
        let user = admin(&result["user"])?;
        let state = session(&result, user.clone())?;
        *cookie = Some(self.encode(&state)?);
        Ok(json!({"status":"authenticated","user":user}))
    }
}
