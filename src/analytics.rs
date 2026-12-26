use crate::*;
use std::collections::BTreeMap;
pub struct Analytics {
    pool: deadpool_postgres::Pool,
    cache: cache::Cache,
}
fn ratio(x: f64, y: f64) -> Option<f64> {
    (y > 0.).then(|| x / y)
}
fn metrics(r: &V) -> V {
    let n = |k: &str| int(&r[k]);
    let (input, output, read, create) = (
        n("input_tokens"),
        n("output_tokens"),
        n("cache_read_tokens"),
        n("cache_creation_tokens"),
    );
    let (ws, stream, sync, live) = (
        n("websocket_requests"),
        n("stream_requests"),
        n("sync_requests"),
        n("live_requests"),
    );
    json!({"requests":n("requests"),"inputTokens":input,"outputTokens":output,"cacheReadTokens":read,"cacheCreationTokens":create,"totalTokens":input+read+output+create,"costUsd":num(&r["cost_usd"]),
 "cacheHitRate":ratio(read as f64*100.,(input+read)as f64),"averageTps":ratio(num(&r["tps_output_tokens"])*1000.,num(&r["generation_duration_ms"])),"averageFirstTokenMs":ratio(num(&r["first_token_sum_ms"]),num(&r["first_token_samples"])),"averageDurationMs":ratio(num(&r["duration_sum_ms"]),num(&r["duration_samples"])),
 "requestTypes":{"websocket":ws,"stream":stream,"sync":sync,"live":live,"other":(n("requests")-ws-stream-sync-live).max(0)}})
}
fn add(t: &mut V, r: &V) {
    for (k, v) in r.as_object().unwrap() {
        if k == "user_id" || !v.is_number() {
            continue;
        }
        t[k] = if k == "cost_usd" {
            json!(num(&t[k]) + num(v))
        } else {
            json!(int(&t[k]) + int(v))
        }
    }
}
fn cycle(s: &V, t: i64) -> Option<(i64, i64)> {
    if t <= 0 {
        return None;
    }
    for c in items(&s["reset"]["cycles"]) {
        let at = int(&c["resetAt"]);
        if at.abs_diff(t) <= 3600 {
            return Some((c["startAt"].as_i64().unwrap_or(at - 604800), at));
        }
    }
    let at = [
        &s["reset"]["pendingEvent"]["observation"],
        &s["reset"]["observation"],
        &s["capacity"],
    ]
    .iter()
    .find_map(|v| v["resetAt"].as_i64())?;
    for i in 0..=3 {
        if (at - i * 604800).abs_diff(t) <= 3600 {
            let end = if i == 0 { at } else { t };
            return Some((end - 604800, end));
        }
    }
    None
}
impl Analytics {
    pub fn new() -> Result<Self> {
        Ok(Self {
            pool: db::pool("SUB2API", "ops-analytics", 1, 15000, true)?,
            cache: Default::default(),
        })
    }
    pub async fn account(&self, e: &engine::Engine, key: &str, q: &V) -> Result<V> {
        let (cfg, rev) = e.settings().await;
        let a = cfg
            .accounts
            .iter()
            .find(|a| a.key == key)
            .ok_or_else(|| fail(404, "该账号不在当前运维配置中"))?;
        let range = q.get("range").and_then(V::as_str).unwrap_or("week");
        let mut end = Utc::now();
        let mut reset = None;
        let bad = || fail(400, "时间范围无效或未采集到所选周期");
        let start = match range {
            "day" | "week" | "month" => {
                end - chrono::Duration::days(match range {
                    "day" => 1,
                    "week" => 7,
                    _ => 30,
                })
            }
            "cycle" => {
                let (lo, hi) =
                    cycle(&e.store.account(key).await, int(&q["cycleResetAt"])).ok_or_else(bad)?;
                reset = Some(hi);
                end = end.min(DateTime::from_timestamp(hi, 0).ok_or_else(bad)?);
                DateTime::from_timestamp(lo, 0)
                    .filter(|t| *t < end)
                    .ok_or_else(bad)?
            }
            _ => return Err(bad()),
        };
        let resolved = e.api.resolve(a, &rev).await;
        if e.settings().await.1 != rev {
            return Err(fail(409, "账号配置已变化，请刷新"));
        }
        let id = resolved?;
        let cache_key = format!("{key}/{rev}/{id}/{range}/{reset:?}");
        let load = async {
            let c = self.pool.get().await?;
            let rows = db::rows(
                &c,
                include_str!("sql/usage.sql"),
                &[json!(id), json!(iso(start)), json!(iso(end))],
            )
            .await?;
            let eligible = db::rows(
                &c,
                include_str!("sql/eligible.sql"),
                &[json!(a.target_group_ids)],
            )
            .await?;
            let mut map = BTreeMap::new();
            let mut total = json!({});
            for r in rows.iter().chain(eligible.iter()) {
                let user = int(&r["user_id"]);
                let (mut_t,m)=map.entry(user).or_insert_with(||(json!({}),json!({"userId":user,"email":r["email"],"username":string(&r["username"]),"models":[]})));
                if r.get("requests").is_none() {
                    continue;
                }
                add(mut_t, r);
                add(&mut total, r);
                let model = string(&r["model"]).trim();
                m["models"].as_array_mut().unwrap().push(merge(
                    metrics(r),
                    json!({"model":if model.is_empty(){"未知模型"}else{model}}),
                ))
            }
            let mut users = map
                .into_values()
                .map(|(t, u)| merge(u, metrics(&t)))
                .collect::<Vec<_>>();
            users.sort_by(|a, b| {
                num(&b["costUsd"])
                    .total_cmp(&num(&a["costUsd"]))
                    .then(int(&b["requests"]).cmp(&int(&a["requests"])))
            });
            Ok(merge(
                metrics(&total),
                compact(
                    json!({"accountKey":key,"accountId":id,"range":range,"cycleResetAt":reset,"startAt":iso(start),"endAt":iso(end),"usersWithUsage":users.iter().filter(|v|int(&v["requests"])>0).count(),"users":users}),
                ),
            ))
        };
        self.cache.get(cache_key, 30, load).await
    }
}
