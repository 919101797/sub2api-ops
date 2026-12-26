use crate::*;
use axum::{body::to_bytes, extract::Request};
use parser::Prompt;
use std::{
    os::unix::fs::PermissionsExt,
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};
use subtle::ConstantTimeEq;
use tokio::sync::{Mutex, RwLock, Semaphore, mpsc};
mod parser;
mod records;
mod retention;
macro_rules! sql {
    ($name:literal) => {
        include_str!(concat!("../sql/", $name, ".sql"))
    };
}
use sql;
type Entry = (Prompt, tokio::sync::OwnedSemaphorePermit);
pub struct Audit {
    pool: deadpool_postgres::Pool,
    root: PathBuf,
    secret: String,
    policy: RwLock<config::Audit>,
    tx: mpsc::Sender<Entry>,
    budget: Arc<Semaphore>,
    parsing: Arc<Semaphore>,
    stats: std::sync::Mutex<V>,
    pending: AtomicBool,
    maintenance: Mutex<()>,
    pub reads: crate::cache::Cache,
}
impl Audit {
    pub async fn open(config: config::Audit) -> Result<Arc<Self>> {
        let (tx, rx) = mpsc::channel(1000);
        let root = PathBuf::from(env("PROMPT_MEDIA_PATH", "/data/prompt-media"));
        tokio::fs::create_dir_all(&root).await?;
        tokio::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700)).await?;
        let s = Arc::new(Self {
            pool: db::pool("PROMPT_AUDIT", "ops-prompt-audit", 4, 15000, false)?,
            root: root.canonicalize()?,
            secret: secret()?,
            policy: RwLock::new(config),
            tx,
            budget: Arc::new(Semaphore::new(64 * MIB)),
            parsing: Arc::new(Semaphore::new(2)),
            stats: std::sync::Mutex::new(
                json!({"accepted":0,"stored":0,"dropped":0,"failed":0,"queued":0,"writing":0,"skipped":{"size":0,"compressed":0,"invalid":0,"expired":0}}),
            ),
            pending: true.into(),
            maintenance: Mutex::new(()),
            reads: Default::default(),
        });
        let c = s.pool.get().await?;
        c.batch_execute("SELECT relative_path,byte_size,batch_id FROM sub2api_ops.pending_media_deletes LIMIT 0").await?;
        c.batch_execute(sql!("verifySchema")).await?;
        drop(c);
        s.apply().await?;
        s.enrich().await?;
        s.purge(None).await?;
        let rx = Arc::new(Mutex::new(rx));
        for _ in 0..2 {
            let rx = rx.clone();
            let weak = Arc::downgrade(&s);
            tokio::spawn(async move {
                loop {
                    let Some((p, _permit)) = rx.lock().await.recv().await else {
                        break;
                    };
                    let Some(s) = weak.upgrade() else { break };
                    s.bump("queued", -1);
                    s.bump("writing", 1);
                    let key = match s.insert(p).await {
                        Ok(true) => "stored",
                        Ok(false) => "expired",
                        Err(_) => "failed",
                    };
                    s.bump(key, 1);
                    s.bump("writing", -1)
                }
            });
        }
        let service = s.clone();
        tokio::spawn(async move {
            let mut last = std::time::Instant::now();
            loop {
                tokio::time::sleep(Duration::from_secs(10)).await;
                if (service.pending.load(Ordering::Relaxed) || last.elapsed().as_secs() >= 86400)
                    && service.apply().await.is_ok()
                    && service.purge(None).await.is_ok()
                {
                    last = std::time::Instant::now()
                }
                if service.enrich().await.is_err() {
                    eprintln!("提示词审计关联失败")
                }
            }
        });
        Ok(s)
    }
    fn bump(&self, key: &str, n: i64) {
        let mut stats = self.stats.lock().unwrap();
        let target = if stats.get(key).is_some() {
            &mut stats[key]
        } else {
            &mut stats["skipped"][key]
        };
        *target = json!(int(target) + n)
    }
    pub fn health(&self) -> V {
        json!({"http":self.stats.lock().unwrap().clone(),"retentionPending":self.pending.load(Ordering::Relaxed)})
    }
    pub async fn drain(&self) {
        let _ = tokio::time::timeout(
            Duration::from_secs(5),
            self.budget.acquire_many((64 * MIB) as u32),
        )
        .await;
    }
    pub async fn capture(self: &Arc<Self>, req: Request, ws: bool) -> Result<Response> {
        let (parts, body) = req.into_parts();
        let h = parts.headers;
        if !bool::from(
            header(&h, "x-ops-capture-secret")
                .as_bytes()
                .ct_eq(self.secret.as_bytes()),
        ) {
            return Ok(StatusCode::NOT_FOUND.into_response());
        }
        let skip = || Ok(StatusCode::NO_CONTENT.into_response());
        if !matches!(
            header(&h, "x-original-content-encoding")
                .to_lowercase()
                .as_str(),
            "" | "identity"
        ) {
            self.bump("compressed", 1);
            return skip();
        }
        let limit = self.policy.read().await.max_request_body_mib * MIB;
        if header(&h, "content-length")
            .parse::<usize>()
            .ok()
            .is_none_or(|n| n > limit)
        {
            if !ws {
                self.bump("size", 1)
            }
            return skip();
        }
        let id = header(&h, "x-request-id");
        let valid = |s: &str| {
            (1..=128).contains(&s.len())
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
        };
        let connection = header(&h, "x-ws-connection-id");
        let seq = header(&h, "x-ws-message-sequence")
            .parse::<u64>()
            .unwrap_or(0);
        if ws
            && (!valid(id)
                || !valid(connection)
                || seq == 0
                || id != format!("{connection}.ws.{seq}"))
        {
            return Ok(status(400, json!({"stored":false})));
        }
        let permit = self.parsing.clone().acquire_owned().await?;
        let raw = to_bytes(body, limit)
            .await
            .map_err(|_| fail(413, "审计正文超限"))?;
        let at = if ws {
            header(&h, "x-captured-at").to_owned()
        } else {
            now()
        };
        let stamp = at.clone();
        let (prompt, permit) = tokio::task::spawn_blocking(move || {
            let prompt = if valid(header(&h, "x-request-id")) {
                parser::parse(&raw, &h, ws, &stamp)
            } else {
                None
            };
            (prompt, permit)
        })
        .await?;
        let Some(p) = prompt else {
            if ws {
                return skip();
            }
            self.bump("invalid", 1);
            return Ok(status(202, json!({"accepted":false})));
        };
        if ws {
            if date(&at).is_none_or(|d| d > Utc::now() + chrono::Duration::minutes(5)) {
                return Ok(status(400, json!({"stored":false})));
            }
            // 投递方超时断开后仍完成图片及事务处理，重投继续按原请求编号去重。
            let audit = self.clone();
            let stored = tokio::spawn(async move {
                let _permit = permit;
                audit.insert(p).await
            })
            .await??;
            if !stored {
                return skip();
            }
            return Ok(status(201, json!({"stored":true})));
        }
        self.bump("queued", 1);
        let accepted = self
            .budget
            .clone()
            .try_acquire_many_owned(p.size.max(1) as u32)
            .is_ok_and(|permit| self.tx.try_send((p, permit)).is_ok());
        if !accepted {
            self.bump("queued", -1)
        }
        self.bump(if accepted { "accepted" } else { "dropped" }, 1);
        Ok(status(202, json!({"accepted":accepted})))
    }
    async fn insert(&self, mut p: Prompt) -> Result<bool> {
        let days = self.policy.read().await.normal_retention_days;
        let mut c = self.pool.get().await?;
        let tx = c.transaction().await?;
        let at = p.fields[12].clone();
        let fence=db::direct(&tx,"SELECT $1::timestamptz>=purge_before AND $1::timestamptz + make_interval(days=>$2::int)>NOW() FROM sub2api_ops.prompt_audit_control WHERE singleton FOR SHARE",&[at.clone(),json!(days)]).await?;
        if !fence.first().context("缺少清理边界")?.get::<_, bool>(0) {
            return Ok(false);
        }
        p.fields.push(json!(days));
        let inserted = db::direct(&tx, sql!("insert"), &p.fields).await?;
        let mut files = vec![];
        if let Some(record) = inserted.first().filter(|_| !p.media.is_empty()) {
            let id = record.get::<_, i64>(0);
            let day = date(string(&at))
                .context("采集时间无效")?
                .format("%Y/%m/%d")
                .to_string();
            let dir = self.root.join(&day);
            tokio::fs::create_dir_all(&dir).await?;
            ensure!(dir.canonicalize()?.starts_with(&self.root), "图片路径无效");
            for (idx, item) in p.media.into_iter().enumerate() {
                use tokio::io::AsyncWriteExt;
                let relative = format!("{day}/{id}-{}-{}.{}", idx + 1, &item.sha[..16], item.ext);
                let path = self.root.join(&relative);
                let saved=async{
 let mut file=tokio::fs::OpenOptions::new().create_new(true).write(true).mode(0o600).open(&path).await?;
 files.push(path);file.write_all(&item.data).await?;file.sync_all().await?;
 db::exec(&tx,"INSERT INTO sub2api_ops.prompt_media(prompt_record_id,mime_type,byte_size,sha256,relative_path) VALUES ($1,$2,$3,$4,$5)",&[json!(id),json!(item.mime),json!(item.data.len()),json!(item.sha),json!(relative)]).await
 }.await;
                if let Err(e) = saved {
                    for f in files {
                        let _ = tokio::fs::remove_file(f).await;
                    }
                    return Err(e);
                }
            }
        }
        tx.commit().await?;
        if !inserted.is_empty() {
            self.reads.clear()
        }
        Ok(true)
    }
}
