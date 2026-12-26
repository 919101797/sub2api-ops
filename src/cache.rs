use crate::*;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Instant,
};
use tokio::sync::OnceCell;
type Cell = Arc<OnceCell<Result<(V, Instant), Failure>>>;
#[derive(Default)]
pub struct Cache(Mutex<HashMap<String, Cell>>);
impl Cache {
    pub fn clear(&self) {
        self.0.lock().unwrap().clear()
    }
    pub async fn get(
        &self,
        key: String,
        ttl: u64,
        f: impl Future<Output = Result<V>>,
    ) -> Result<V> {
        self.get_bounded(key, ttl, 32, f).await
    }
    pub async fn get_bounded(
        &self,
        key: String,
        ttl: u64,
        capacity: usize,
        f: impl Future<Output = Result<V>>,
    ) -> Result<V> {
        let cell = {
            let mut cache = self.0.lock().unwrap();
            let now = Instant::now();
            cache.retain(|_, c| match c.get() {
                None => Arc::strong_count(c) > 1,
                Some(Ok((_, expiry))) => *expiry > now,
                Some(Err(_)) => false,
            });
            if cache.len() >= 32 && !cache.contains_key(&key) {
                // 只淘汰最早过期的已完成项，避免一次清空使所有热点查询同时失效。
                let oldest = cache
                    .iter()
                    .filter_map(|(key, c)| c.get()?.as_ref().ok().map(|(_, expiry)| (key, expiry)))
                    .min_by_key(|(_, expiry)| *expiry)
                    .map(|(k, _)| k.clone());
                let Some(k) = oldest else {
                    return Err(fail(503, "查询繁忙，请稍后重试"));
                };
                cache.remove(&k);
            }
            cache.entry(key).or_default().clone()
        };
        // 同批等待者复用失败，下一次新请求重新执行。若发起者取消，OnceCell 允许等待者接手。
        let mut initialized = false;
        let outcome = cell
            .get_or_init(|| async {
                initialized = true;
                f.await
                    .map(|value| (value, Instant::now() + Duration::from_secs(ttl)))
                    .map_err(public_failure)
            })
            .await;
        if initialized && (outcome.is_err() || ttl == 0 || capacity == 1) {
            let mut cache = self.0.lock().unwrap();
            if outcome.is_err() || ttl == 0 {
                cache.retain(|_, c| !Arc::ptr_eq(c, &cell));
            } else if cache.values().any(|c| Arc::ptr_eq(c, &cell)) {
                // 只由本次有效的初始化者更新单项缓存，晚返回的等待者不能驱逐新结果。
                let expiry = outcome.as_ref().unwrap().1;
                cache.retain(|_, c| match c.get() {
                    Some(Ok((_, t))) => *t > expiry || Arc::ptr_eq(c, &cell),
                    _ => true,
                });
            }
        }
        if ttl == 0 {
            let result = match Arc::try_unwrap(cell) {
                Ok(owned) => owned.into_inner().unwrap(),
                Err(shared) => shared.get().unwrap().clone(),
            };
            return Ok(result.map(|(value, _)| value)?);
        }
        Ok(outcome.as_ref().map_err(Clone::clone)?.0.clone())
    }
}
