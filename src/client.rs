use crate::*;
use std::{
    collections::HashMap,
    sync::atomic::{AtomicU64, Ordering},
};
pub struct Api {
    pub base: String,
    key: String,
    resolving: cache::Cache,
    timeout: AtomicU64,
    client: reqwest::Client,
}
fn email(a: &V) -> &str {
    [
        string(&a["credentials"]["email"]),
        string(&a["extra"]["email"]),
        string(&a["name"]),
    ]
    .into_iter()
    .find(|x| x.contains('@'))
    .unwrap_or(string(&a["name"]))
}
fn endpoint(p: &V) -> String {
    let host = string(&p["host"]);
    let parts = host.split('.').collect::<Vec<_>>();
    let masked = if parts.len() == 4 {
        format!("{}.{}.•.{}", parts[0], parts[1], parts[3])
    } else if host.chars().count() <= 8 {
        host.into()
    } else {
        format!(
            "{}…{}",
            host.chars().take(4).collect::<String>(),
            host.chars()
                .skip(host.chars().count() - 4)
                .collect::<String>()
        )
    };
    format!("{masked}:{}", int(&p["port"]))
}
impl Api {
    pub fn new(seconds: u64) -> Result<Self> {
        let base = env("SUB2API_BASE_URL", "http://sub2api:8080/api/v1")
            .trim_end_matches('/')
            .to_owned();
        ensure!(
            matches!(url::Url::parse(&base)?.scheme(), "http" | "https"),
            "管理地址无效"
        );
        Ok(Self {
            base,
            key: required("SUB2API_ADMIN_API_KEY")?,
            resolving: Default::default(),
            timeout: AtomicU64::new(seconds),
            client: http().retry(reqwest::retry::never()).build()?,
        })
    }
    pub fn set_timeout(&self, seconds: u64) {
        self.timeout.store(seconds, Ordering::Relaxed)
    }
    pub async fn request(&self, method: &str, path: &str, body: V, token: &str) -> Result<V> {
        let mut req = self
            .client
            .request(method.parse()?, format!("{}{path}", self.base))
            .header("accept", "application/json")
            .timeout(Duration::from_secs(self.timeout.load(Ordering::Relaxed)));
        if path.starts_with("/admin/") {
            req = req.header("x-api-key", &self.key)
        }
        if !token.is_empty() {
            req = req.bearer_auth(token)
        }
        if !body.is_null() {
            req = req.json(&body)
        }
        let r = req
            .send()
            .await
            .map_err(|_| fail(502, "无法连接 Sub2API"))?;
        let code = r.status().as_u16();
        let mut v = r.json::<V>().await.unwrap_or(V::Null);
        if !(200..300).contains(&code) || v["code"] != 0 {
            let msg =
                if path.starts_with("/auth/") && code < 500 && !string(&v["message"]).is_empty() {
                    string(&v["message"]).chars().take(200).collect()
                } else {
                    format!("Sub2API 请求失败 HTTP {code}")
                };
            return Err(fail(if code >= 400 { code } else { 502 }, msg));
        }
        Ok(v["data"].take())
    }
    pub async fn get(&self, path: &str) -> Result<V> {
        self.request("GET", path, V::Null, "").await
    }
    pub async fn post(&self, path: &str, b: V) -> Result<V> {
        self.request("POST", path, b, "").await
    }
    async fn pages(&self, path: &str, query: &str) -> Result<Vec<V>> {
        let mut out = vec![];
        for page in 1..=10000 {
            let mut response = self
                .get(&format!("/admin/{path}?page={page}&page_size=100{query}"))
                .await?;
            if let V::Array(mut rows) = response["items"].take() {
                out.append(&mut rows)
            } else {
                anyhow::bail!("上游分页数据无效")
            }
            if int(&response["pages"]) <= page {
                return Ok(out);
            }
        }
        anyhow::bail!("上游分页异常")
    }
    // 只合并同一修订、账号与邮箱正在执行的查找。用卡时必须再次核对实际绑定。
    pub async fn resolve(&self, account: &config::Account, revision: &str) -> Result<i64> {
        let key = format!("{revision}/{}/{}", account.key, account.email);
        let v = self
            .resolving
            .get(key, 0, async {
                Ok(json!(self.lookup(&account.email).await?))
            })
            .await?;
        Ok(int(&v))
    }
    async fn lookup(&self, address: &str) -> Result<i64> {
        let query = url::form_urlencoded::Serializer::new(String::from("&platform=openai"))
            .append_pair("search", address)
            .finish();
        let rows = self.pages("accounts", &query).await?;
        let mut matches = rows
            .iter()
            .filter(|v| email(v).eq_ignore_ascii_case(address));
        let id = int(&matches
            .next()
            .ok_or_else(|| fail(404, "未找到 OpenAI 账号"))?["id"]);
        if id <= 0 || matches.next().is_some() {
            return Err(fail(409, "OpenAI 账号邮箱不唯一或标识无效"));
        }
        Ok(id)
    }
    pub async fn subscriptions(&self) -> Result<Vec<V>> {
        self.pages("subscriptions", "&status=active").await
    }
    pub async fn group(&self, id: i64) -> Result<V> {
        let g = self.get(&format!("/admin/groups/{id}")).await?;
        ensure!(int(&g["id"]) == id, "分组标识不匹配");
        Ok(g)
    }
    pub async fn limit(&self, g: &V, weekly: f64) -> Result<()> {
        let id = int(&g["id"]);
        ensure!(id > 0 && weekly.is_finite() && weekly >= 0., "分组限额无效");
        self.request("PUT",&format!("/admin/groups/{id}"),json!({"daily_limit_usd":g["daily_limit_usd"].as_f64().unwrap_or(-1.),"weekly_limit_usd":weekly,"monthly_limit_usd":g["monthly_limit_usd"].as_f64().unwrap_or(-1.)}),"").await?;
        Ok(())
    }
    pub async fn options(&self, prompt: bool) -> Result<V> {
        let (mut users, mut groups, accounts) =
            tokio::try_join!(self.pages("users", ""), self.pages("groups", ""), async {
                if prompt {
                    Ok(vec![])
                } else {
                    self.pages("accounts", "&platform=openai").await
                }
            })?;
        users.sort_by(|a, b| string(&a["email"]).cmp(string(&b["email"])));
        if prompt {
            groups.sort_by(|a, b| string(&a["name"]).cmp(string(&b["name"])))
        }
        let mut v = json!({"users":users.iter().map(|u|if prompt{json!({"id":u["id"],"email":u["email"]})}else{json!({"id":u["id"],"email":u["email"],"username":u["username"],"status":u["status"],"concurrency":u["concurrency"],"rpmLimit":u["rpm_limit"]})}).collect::<Vec<_>>(),"groups":groups.iter().map(|g|if prompt{json!({"id":g["id"],"name":g["name"]})}else{json!({"id":g["id"],"name":g["name"],"weeklyLimitUsd":g["weekly_limit_usd"]})}).collect::<Vec<_>>()});
        if !prompt {
            v["accounts"]=json!(accounts.iter().map(|a|json!({"id":a["id"],"name":a["name"],"status":a["status"],"email":email(a)})).collect::<Vec<_>>())
        }
        Ok(v)
    }
    pub async fn infrastructure(&self, cfg: &config::Config) -> Result<V> {
        let rows = self.pages("accounts", "&platform=openai").await?;
        let mut index = HashMap::new();
        for row in &rows {
            index
                .entry(email(row).to_lowercase())
                .and_modify(|v| *v = None)
                .or_insert(Some(row));
        }
        Ok(V::Array(cfg.accounts.iter().map(|a|{
 let mut v=json!({"accountKey":a.key,"email":a.email,"proxy":null});
 match index.get(&a.email){
 None=>v["error"]=json!("未找到 sub2api OpenAI 账号"),
 Some(None)=>v["error"]=json!("OpenAI 账号邮箱不唯一"),
 Some(Some(row))=>{v["accountId"]=row["id"].clone();let p=&row["proxy"];
 if p.is_object(){v["proxy"]=compact(json!({"name":p["name"],"id":p["id"],"protocol":p["protocol"],"status":p["status"],"endpoint":endpoint(p),"expiresAt":p["expires_at"]}))}}
 }v
 }).collect()))
    }
}
