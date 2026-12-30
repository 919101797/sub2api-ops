use crate::{
    client::Api,
    config::{Account, Config, Schedule},
    store::{Store, job, remove, uuid},
    *,
};
use chrono::Datelike;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicI64, Ordering},
    },
};
use tokio::sync::{Mutex, Notify, RwLock, watch};
mod capacity;
mod reset;
mod weekly;
pub use capacity::estimate;
pub struct Engine {
    pub api: Api,
    pub store: Store,
    config: RwLock<(Config, String)>,
    file: PathBuf,
    users: deadpool_postgres::Pool,
    weekly: deadpool_postgres::Pool,
    changes: watch::Sender<u64>,
    credit: AtomicI64,
    early: Notify,
    writing: Mutex<()>,
    locks: std::sync::Mutex<HashMap<String, Arc<Mutex<()>>>>,
    jobs: [Arc<Mutex<()>>; 3],
}
pub fn period(s: &Schedule, t: DateTime<Utc>) -> &'static str {
    let local = t.with_timezone(&s.timezone.parse::<chrono_tz::Tz>().expect("配置已校验"));
    let time = local.format("%H:%M").to_string();
    if local.weekday().number_from_monday() > 5 {
        "weekend"
    } else if include_str!("holidays.txt").contains(&local.date_naive().to_string()) {
        "holiday"
    } else if s
        .peak_windows
        .iter()
        .any(|w| w.start <= time && time < w.end)
    {
        "peak"
    } else {
        "idle"
    }
}
fn millis() -> i64 {
    Utc::now().timestamp_millis()
}
fn interval(cfg: &Config, kind: &str) -> i64 {
    1000 * match kind {
        "reset" => cfg.reset_sync.interval_seconds as i64,
        "capacity" => cfg.capacity_sync.interval_seconds as i64,
        _ => 60,
    }
}
fn clear(state: &mut V, kind: &str) {
    if state["lastErrorJob"] == kind {
        for key in ["lastError", "lastErrorAt", "lastErrorJob"] {
            remove(state, key)
        }
    }
}
fn safe(e: &anyhow::Error) -> String {
    if let Some(f) = e.downcast_ref::<Failure>() {
        f.1.clone()
    } else if e.chain().count() == 1 && e.to_string().chars().next().is_some_and(|c| !c.is_ascii())
    {
        e.to_string()
    } else {
        "依赖服务或本地存储不可用".into()
    }
}
fn same(a: &V, b: &V, tol: i64) -> bool {
    a["resetAt"].is_number()
        && b["resetAt"].is_number()
        && int(&a["resetAt"]).abs_diff(int(&b["resetAt"])) <= tol as u64
}
fn observation(q: &V) -> Result<V> {
    let w = &q["rate_limit"]["primary_window"];
    ensure!(
        w["used_percent"]
            .as_f64()
            .is_some_and(|p| (0.0..=100.0).contains(&p))
            && int(&w["limit_window_seconds"]) == 604800
            && int(&q["fetched_at"]) > 0
            && int(&w["reset_at"]) > int(&q["fetched_at"])
            && int(&w["reset_at"]) - int(&q["fetched_at"]) <= 604802,
        "上游未返回可用的周限窗口"
    );
    Ok(
        json!({"resetAt":w["reset_at"],"usedPercent":w["used_percent"],"fetchedAt":q["fetched_at"],"observedAt":now()}),
    )
}
impl Engine {
    pub async fn open() -> Result<Arc<Self>> {
        let file = PathBuf::from(env("CONFIG_PATH", "./runtime-config/config.json"));
        let cfg = Config::from_file(&tokio::fs::read_to_string(&file).await?)?;
        let store = Store::open(env("STATE_PATH", "./data/state.json").into()).await?;
        store.configure(&cfg).await?;
        Ok(Arc::new(Self {
            api: Api::new(cfg.reset_sync.request_timeout_seconds)?,
            store,
            config: RwLock::new((cfg, uuid())),
            file,
            weekly: db::pool("PROMPT_AUDIT", "ops-weekly", 1, 5000, false)?,
            users: db::pool("SUB2API", "ops-users", 1, 3000, true)?,
            changes: watch::channel(0).0,
            credit: AtomicI64::new(i64::MAX),
            early: Notify::new(),
            writing: Mutex::new(()),
            locks: Default::default(),
            jobs: Default::default(),
        }))
    }
    pub async fn settings(&self) -> (Config, String) {
        self.config.read().await.clone()
    }
    fn lock(&self, k: &str) -> Arc<Mutex<()>> {
        let mut locks = self.locks.lock().unwrap();
        // 只有表内引用的旧锁没有持有者或等待者，已移除账号和无效编号不必常驻。
        locks.retain(|key, lock| key == k || Arc::strong_count(lock) > 1);
        locks.entry(k.to_owned()).or_default().clone()
    }
    async fn persist(&self, c: Config) -> Result<String> {
        atomic(&self.file, c.to_file()?.into_bytes()).await?;
        let rev = uuid();
        self.api.set_timeout(c.reset_sync.request_timeout_seconds);
        *self.config.write().await = (c, rev.clone());
        Ok(rev)
    }
    pub async fn replace(
        &self,
        c: Config,
        expected: &str,
    ) -> Result<(String, bool, Option<String>)> {
        let _writer = self.writing.lock().await;
        let (prev, rev) = self.settings().await;
        if expected != rev {
            return Err(fail(409, "配置已变化，请重新加载并核对草稿"));
        }
        let mut held = vec![];
        for a in &prev.accounts {
            let next = c.accounts.iter().find(|x| x.key == a.key);
            let target_changed = next.is_none_or(|x| {
                a.email != x.email
                    || a.enabled != x.enabled
                    || a.target_group_ids.len() != x.target_group_ids.len()
                    || a.target_group_ids
                        .iter()
                        .any(|i| !x.target_group_ids.contains(i))
            });
            let opening =
                next.is_some_and(|x| x.redistribution_enabled && !a.redistribution_enabled);
            if target_changed || opening {
                held.push(
                    self.lock(&a.key)
                        .try_lock_owned()
                        .map_err(|_| fail(409, "账号任务正在执行，请稍后调整"))?,
                );
                let state = self.store.account(&a.key).await;
                if !state["reset"]["pendingEvent"].is_null()
                    || (target_changed && !state["redistribution"]["pending"].is_null())
                {
                    return Err(fail(
                        409,
                        "仍有未完成任务，暂不能调整账号、分组或开启再均分",
                    ));
                }
            }
        }
        let _schedule = self.jobs[2].lock().await;
        let restore =
            prev.user_concurrency_schedule.enabled && !c.user_concurrency_schedule.enabled;
        if restore {
            self.store
                .update(|d| d["restoreIdle"] = true.into())
                .await?
        }
        let rev = match self.persist(c.clone()).await {
            Ok(v) => v,
            Err(e) => {
                if restore {
                    self.store.update(|d| remove(d, "restoreIdle")).await?
                }
                return Err(e);
            }
        };
        self.store.configure(&c).await?;
        let warning = if restore && self.execute("concurrency", false).await.is_err() {
            Some("配置已保存，闲时限制恢复未完成，将自动重试".into())
        } else {
            None
        };
        self.changes.send_modify(|v| *v += 1);
        Ok((rev, prev.prompt_audit != c.prompt_audit, warning))
    }
    pub async fn jobs(&self) -> Vec<V> {
        let cfg = self.settings().await.0;
        self.store
            .read(|d| {
                d["jobs"]
                    .as_object()
                    .unwrap()
                    .values()
                    .filter_map(|j| {
                        let k = string(&j["kind"]);
                        let mut v = j.clone();
                        if k == "concurrency"
                            && !cfg.user_concurrency_schedule.enabled
                            && d["restoreIdle"] != true
                        {
                            return None;
                        }
                        let running = j["running"] == true;
                        let due = date(string(
                            &j[if running {
                                "lastStartedAt"
                            } else {
                                "nextRunAt"
                            }],
                        ));
                        if due.is_some_and(|x| millis() - x.timestamp_millis() > interval(&cfg, k))
                        {
                            v["health"] = json!("degraded");
                            v["message"] = json!(if running {
                                "运行超时，等待任务结束"
                            } else {
                                "已逾期，等待任务执行"
                            })
                        } else if int(&j["failures"]) > 0
                            || (k == "concurrency" && d["restoreIdle"] == true)
                        {
                            v["health"] = json!("degraded")
                        }
                        Some(v)
                    })
                    .collect()
            })
            .await
    }
    pub fn start(self: &Arc<Self>) {
        for (idx, kind) in ["reset", "capacity", "concurrency"].into_iter().enumerate() {
            let s = self.clone();
            let mut changes = self.changes.subscribe();
            tokio::spawn(async move {
                let initial = idx as i64 * 1500;
                let mut due = millis() + initial;
                loop {
                    let c = s.settings().await.0;
                    if idx == 2
                        && !c.user_concurrency_schedule.enabled
                        && !s.store.read(|d| d["restoreIdle"] == true).await
                    {
                        if changes.changed().await.is_err() {
                            return;
                        }
                        due = millis() + initial;
                        continue;
                    }
                    if idx == 0 {
                        due = due.min(s.credit.load(Ordering::Relaxed))
                    }
                    let stamp = DateTime::from_timestamp_millis(due).map(iso);
                    let _ = s
                        .store
                        .update(|d| {
                            let j = &mut d["jobs"][kind];
                            if j.is_null() {
                                *j = job(kind)
                            }
                            j["nextRunAt"] = json!(stamp)
                        })
                        .await;
                    tokio::select! {
                    _=changes.changed()=>{due=millis()+initial;continue}
                    _=s.early.notified(),if idx==0=>continue,
                    _=tokio::time::sleep(Duration::from_millis((due-millis()).max(0)as u64))=>{}
                    }
                    if let Ok(_guard) = s.jobs[idx].try_lock() {
                        let _ = s.execute(kind, false).await;
                    }
                    due = millis() + interval(&c, kind);
                }
            });
        }
    }
    pub fn manual(self: &Arc<Self>, kind: &str) -> Result<()> {
        let (idx, k) = match kind {
            "reset" => (0, "reset"),
            "capacity" => (1, "capacity"),
            _ => return Err(fail(400, "任务类型无效")),
        };
        let guard = self.jobs[idx]
            .clone()
            .try_lock_owned()
            .map_err(|_| fail(409, "任务正在执行"))?;
        let s = self.clone();
        tokio::spawn(async move {
            let _guard = guard;
            let _ = s.execute(k, true).await;
            if idx == 0 {
                s.early.notify_one()
            }
        });
        Ok(())
    }
    async fn execute(&self, k: &str, manual: bool) -> Result<()> {
        let start = Utc::now();
        if k == "reset" {
            self.credit.store(i64::MAX, Ordering::Relaxed)
        }
        self.store.update(|d|{let j=&mut d["jobs"][k];if j.is_null(){*j=job(k)}*j=merge(j.take(),json!({"health":"running","running":true,"lastStartedAt":iso(start),"message":if manual{"正在手动执行"}else{"正在按计划执行"}}))}).await?;
        let cfg = self.settings().await.0;
        let (mut ok, mut failed) = (0, 0);
        let mut subs = None;
        let msg = if k == "concurrency" {
            match self.reconcile(&cfg.user_concurrency_schedule).await {
                Ok(()) => "用户限制已校准".to_string(),
                Err(e) => {
                    failed = 1;
                    let msg = safe(&e);
                    self.store
                        .event(
                            k,
                            "error",
                            None,
                            format!("用户峰谷限制校准失败，{msg}"),
                            V::Null,
                        )
                        .await?;
                    msg
                }
            }
        } else {
            for a in cfg.accounts.iter().filter(|a| a.enabled) {
                let _account = self.lock(&a.key).lock_owned().await;
                let (current, _) = self.settings().await;
                let Some(a) = current
                    .accounts
                    .iter()
                    .find(|v| v.key == a.key && v.enabled)
                else {
                    continue;
                };
                let r = async {
                    let id = self.resolve(a).await?;
                    if k == "reset" {
                        self.reset(a, id, &current).await
                    } else {
                        if subs.is_none() {
                            subs = Some(self.api.subscriptions().await?)
                        }
                        self.capacity(a, id, &current, subs.as_deref().unwrap())
                            .await
                    }
                }
                .await;
                if let Err(e) = r {
                    failed += 1;
                    let msg = safe(&e);
                    self.store
                        .change(&a.key, |v| {
                            v["lastError"] = json!(msg);
                            v["lastErrorAt"] = json!(now());
                            v["lastErrorJob"] = json!(k)
                        })
                        .await?;
                    self.store
                        .event(
                            k,
                            "error",
                            Some(&a.key),
                            format!("{}，{msg}", a.label),
                            V::Null,
                        )
                        .await?;
                } else {
                    ok += 1
                }
            }
            if failed == 0 {
                format!("已检查 {ok} 个账号")
            } else {
                format!("完成 {ok} 个账号，{failed} 个失败")
            }
        };
        self.store.update(|d|{let j=&mut d["jobs"][k];*j=merge(j.take(),json!({"health":if failed>0{"degraded"}else{"healthy"},"running":false,"failures":failed,"lastCompletedAt":now(),"lastDurationMs":(Utc::now()-start).num_milliseconds().max(0),"message":msg}));if failed==0{j["lastSuccessAt"]=json!(now())}}).await?;
        ensure!(failed == 0, "部分任务失败");
        Ok(())
    }
    pub async fn resolve(&self, a: &Account) -> Result<i64> {
        let state = self.store.account(&a.key).await;
        ensure!(state["email"] == a.email, "账号状态与配置不一致，暂停任务");
        let id = int(&state["accountId"]);
        if id > 0 {
            return Ok(id);
        }
        let id = self.api.resolve(a, &self.settings().await.1).await?;
        self.store
            .change(&a.key, |v| {
                v["accountId"] = json!(id);
                v["resolvedAt"] = json!(now())
            })
            .await?;
        Ok(id)
    }
    async fn reconcile(&self, s: &Schedule) -> Result<()> {
        let restore = !s.enabled && self.store.read(|d| d["restoreIdle"] == true).await;
        if !s.enabled && !restore {
            return Ok(());
        }
        let period = if restore {
            "idle"
        } else {
            period(s, Utc::now())
        };
        let mut buckets = [
            (s.peak_concurrency, s.peak_rpm, vec![]),
            (s.idle_concurrency, s.idle_rpm, vec![]),
            (s.idle_concurrency, 0, vec![]),
        ];
        let rows=db::rows(&self.users.get().await?,"SELECT id,status,concurrency,rpm_limit FROM users WHERE deleted_at IS NULL ORDER BY id",&[]).await?;
        for row in rows.iter().filter(|v| v["status"] == "active") {
            let id = int(&row["id"]);
            let idx = if s.exempt_user_ids.contains(&id) {
                2
            } else if period == "peak" {
                0
            } else {
                1
            };
            let (c, r, ids) = &mut buckets[idx];
            if row["concurrency"] != *c || row["rpm_limit"] != *r {
                ids.push(id)
            }
        }
        for (c, r, ids) in &buckets {
            for part in ids.chunks(500) {
                let v = self
                    .api
                    .post(
                        "/admin/users/batch-limits",
                        json!({"user_ids":part,"all":false,"concurrency":c,"rpm_limit":r}),
                    )
                    .await?;
                ensure!(
                    int(&v["affected"]) == part.len() as i64,
                    "用户限制写入数量不符，等待重新核对"
                )
            }
        }
        if restore {
            self.store.update(|d| remove(d, "restoreIdle")).await?
        }
        let [peak, idle, exempt] = buckets.map(|v| v.2.len());
        if peak + idle + exempt > 0 {
            self.store.event("concurrency","success",None,format!("用户峰谷限制已校准，高峰 {peak} 人，闲时 {idle} 人，豁免 {exempt} 人"),json!({"period":period,"peakUsers":peak,"defaultUsers":idle,"exemptUsers":exempt,"peakConcurrency":s.peak_concurrency,"idleConcurrency":s.idle_concurrency,"peakRpm":s.peak_rpm,"idleRpm":s.idle_rpm,"configuredExemptUsers":s.exempt_user_ids.len(),"forcedDefault":restore})).await?
        }
        Ok(())
    }
}
