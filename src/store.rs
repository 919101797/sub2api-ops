use crate::*;
use std::{
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
};
use tokio::sync::Mutex;
pub fn uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}
pub fn remove(v: &mut V, key: &str) {
    if let Some(m) = v.as_object_mut() {
        m.remove(key);
    }
}
pub fn job(kind: &str) -> V {
    json!({"kind":kind,"health":"idle","running":false,"failures":0,"message":"等待首次运行"})
}
pub struct Store {
    pub path: PathBuf,
    events_path: PathBuf,
    data: Mutex<V>,
    pub events: Mutex<Vec<V>>,
    bad: AtomicBool,
    event_bad: AtomicBool,
}
impl Store {
    pub async fn open(path: PathBuf) -> Result<Self> {
        let events_path = PathBuf::from(format!("{}.events", path.display()));
        let mut data = if tokio::fs::try_exists(&path).await? {
            serde_json::from_slice(&tokio::fs::read(&path).await?)?
        } else {
            json!({"version":2,"accounts":{},"jobs":{"reset":job("reset"),"capacity":job("capacity")}})
        };
        ensure!(
            data["version"] == 2 && data["accounts"].is_object() && data["jobs"].is_object(),
            "不支持的状态文件"
        );
        for j in data["jobs"].as_object_mut().unwrap().values_mut() {
            if j["running"] == true {
                *j = merge(
                    j.take(),
                    json!({"running":false,"health":"degraded","message":"上次执行中断，等待重新检查"}),
                )
            }
        }
        let events = if tokio::fs::try_exists(&events_path).await? {
            serde_json::from_slice(&tokio::fs::read(&events_path).await?)?
        } else {
            let events = items(&data["events"]).to_vec();
            atomic(&events_path, serde_json::to_vec(&events)?).await?;
            events
        };
        remove(&mut data, "events");
        Ok(Self {
            path,
            events_path,
            data: Mutex::new(data),
            events: Mutex::new(events),
            bad: false.into(),
            event_bad: false.into(),
        })
    }
    pub fn failed(&self) -> bool {
        self.bad.load(Ordering::Relaxed) || self.event_bad.load(Ordering::Relaxed)
    }
    pub async fn read<T>(&self, f: impl FnOnce(&V) -> T) -> T {
        let d = self.data.lock().await;
        f(&d)
    }
    pub async fn account(&self, k: &str) -> V {
        self.read(|s| s["accounts"][k].clone()).await
    }
    pub async fn update(&self, f: impl FnOnce(&mut V)) -> Result<()> {
        let mut data = self.data.lock().await;
        let mut draft = data.clone();
        f(&mut draft);
        draft["updatedAt"] = json!(now());
        let r = atomic(&self.path, serde_json::to_vec(&draft)?).await;
        self.bad.store(r.is_err(), Ordering::Relaxed);
        r?;
        *data = draft;
        Ok(())
    }
    pub async fn change(&self, k: &str, f: impl FnOnce(&mut V)) -> Result<()> {
        self.update(|d| f(&mut d["accounts"][k])).await
    }
    pub async fn configure(&self, c: &config::Config) -> Result<()> {
        self.update(|d| {
            if c.user_concurrency_schedule.enabled {
                remove(d, "restoreIdle")
            }
            let mut accounts = json!({});
            for a in &c.accounts {
                let old = &d["accounts"][&a.key];
                let v = if old["email"] == a.email {
                    old.clone()
                } else {
                    json!({"reset":{}})
                };
                accounts[&a.key] = merge(v, json!({"email":a.email,"key":a.key,"label":a.label}));
            }
            d["accounts"] = accounts;
        })
        .await
    }
    pub async fn event(
        &self,
        category: &str,
        level: &str,
        account: Option<&str>,
        summary: impl Into<String>,
        details: V,
    ) -> Result<()> {
        let e = compact(
            json!({"id":uuid(),"createdAt":now(),"severity":level,"category":category,"accountKey":account,"summary":summary.into(),"details":details}),
        );
        let mut list = self.events.lock().await;
        let new = std::iter::once(e)
            .chain(list.iter().take(499).cloned())
            .collect::<Vec<_>>();
        let r = atomic(&self.events_path, serde_json::to_vec(&new)?).await;
        self.event_bad.store(r.is_err(), Ordering::Relaxed);
        r?;
        *list = new;
        Ok(())
    }
}
