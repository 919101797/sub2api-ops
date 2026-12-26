use super::*;
const UNCERTAIN: &str = "重置卡使用结果不明，请核对上游记录，本次临期不再自动用卡";
impl Engine {
    pub async fn confirm(&self, b: &V, actor: &str) -> Result<()> {
        let k = string(&b["key"]);
        let id = int(&b["subscriptionId"]);
        if uuid::Uuid::parse_str(string(&b["eventId"])).is_err()
            || id <= 0
            || !matches!(string(&b["decision"]), "completed" | "retry")
        {
            return Err(fail(400, "核对参数无效"));
        }
        let _guard = self
            .lock(k)
            .try_lock_owned()
            .map_err(|_| fail(409, "账号任务正在运行，请稍后核对"))?;
        let a = self.store.account(k).await;
        if a.is_null() {
            return Err(fail(404, "账号不存在"));
        }
        let event = &a["reset"]["pendingEvent"];
        if event["id"] != b["eventId"] || event["inFlight"] != id {
            return Err(fail(409, "待核对记录已变化"));
        }
        self.store
            .change(k, |v| {
                let ev = &mut v["reset"]["pendingEvent"];
                if b["decision"] == "completed" {
                    ev["completedSubscriptionIds"]
                        .as_array_mut()
                        .unwrap()
                        .push(json!(id))
                }
                remove(ev, "inFlight")
            })
            .await?;
        self.store
            .event(
                "reset",
                "warning",
                Some(k),
                format!(
                    "{actor} 已核对订阅 {id}，{}",
                    if b["decision"] == "completed" {
                        "已重置"
                    } else {
                        "允许下轮重试"
                    }
                ),
                json!({"eventId":b["eventId"],"subscriptionId":id,"decision":b["decision"]}),
            )
            .await
    }
    pub(super) async fn reset(&self, a: &Account, id: i64, c: &Config) -> Result<()> {
        let k = &a.key;
        let r = &c.reset_sync;
        let state = self.store.account(k).await;
        let pending = &state["reset"]["pendingEvent"];
        if pending.is_object() {
            ensure!(
                pending["inFlight"].is_null(),
                "请核对订阅 {} 的上游重置结果",
                pending["inFlight"]
            );
            let left: Vec<_> = items(&pending["targetSubscriptionIds"])
                .iter()
                .filter(|v| !items(&pending["completedSubscriptionIds"]).contains(v))
                .collect();
            if !left.is_empty() {
                let active = self.api.subscriptions().await?;
                ensure!(
                    left.iter()
                        .all(|id| active.iter().any(|v| v["id"] == **id
                            && a.target_group_ids.contains(&int(&v["group_id"])))),
                    "重置目标已变化，请核对订阅归属"
                )
            }
            self.complete_reset(a, pending).await?;
        }
        let q = self
            .api
            .get(&format!("/admin/openai/accounts/{id}/quota"))
            .await?;
        let obs = observation(&q)?;
        let state = self.store.account(k).await;
        let prev = &state["reset"]["observation"];
        let t = int(&obs["resetAt"]);
        let new_window = t > int(&prev["resetAt"]) + r.reset_at_tolerance_seconds
            && (num(&obs["usedPercent"]) + r.usage_drop_tolerance_percent
                < num(&prev["usedPercent"])
                || int(&obs["fetchedAt"]) >= int(&prev["resetAt"]));
        if prev.is_null()
            || same(prev, &obs, r.reset_at_tolerance_seconds)
            || (new_window && t <= int(&state["reset"]["lastHandledResetAt"]))
        {
            self.store
                .change(k, |v| {
                    v["reset"]["observation"] = obs.clone();
                    if prev.is_null() {
                        v["reset"]["baselineCreatedAt"] = json!(now())
                    }
                    clear(v, "reset")
                })
                .await?;
            if prev.is_null() {
                self.store
                    .event(
                        "reset",
                        "info",
                        Some(k),
                        format!("{} 已建立周限基线，未执行重置", a.label),
                        obs.clone(),
                    )
                    .await?
            }
        } else if new_window {
            self.store
                .change(k, |v| {
                    capacity::record_cycle(v, a, prev, None, r.reset_at_tolerance_seconds)
                })
                .await?;
            let ids = self
                .api
                .subscriptions()
                .await?
                .iter()
                .filter(|v| a.target_group_ids.contains(&int(&v["group_id"])))
                .map(|v| int(&v["id"]))
                .collect::<std::collections::BTreeSet<_>>();
            ensure!(ids.iter().all(|id| *id > 0), "无效订阅编号");
            let mut ev = json!({"id":uuid(),"detectedAt":now(),"previousObservation":prev,"observation":obs,"targetSubscriptionIds":ids,"completedSubscriptionIds":[]});
            let d = &state["redistribution"];
            if d["baseLimitUsd"].is_number()
                && (!items(&d["limits"]).is_empty() || d["pending"].is_object())
            {
                ev["restoreRedistributionLimits"] =
                    json!({"limitUsd":d["baseLimitUsd"],"groupIds":a.target_group_ids})
            }
            self.store
                .change(k, |v| v["reset"]["pendingEvent"] = ev.clone())
                .await?;
            self.store
                .event(
                    "reset",
                    "warning",
                    Some(k),
                    format!("{} 检测到新周期，准备重置 {} 个订阅", a.label, ids.len()),
                    json!({"previousResetAt":prev["resetAt"],"resetAt":t}),
                )
                .await?;
            self.complete_reset(a, &ev).await?;
        }
        if !r.auto_use_reset_credit {
            return Ok(());
        }
        let key = id.to_string();
        let last = self
            .store
            .read(|v| v["resetCreditUses"][&key].clone())
            .await;
        let previous = int(&last["expiresAt"]);
        let ts = millis();
        ensure!(
            last["outcome"] != "pending" || previous <= ts,
            "{UNCERTAIN}"
        );
        let credits = &q["rate_limit_reset_credits"];
        if int(&credits["available_count"]) <= 0 {
            return Ok(());
        }
        let mut next = None;
        for d in items(&credits["credits"])
            .iter()
            .filter_map(|v| date(string(&v["expires_at"])))
            .map(|d| d.timestamp_millis())
            .filter(|d| *d > ts.max(previous))
        {
            let at = d - r.reset_credit_lead_minutes * 60000;
            if at > ts {
                self.credit.fetch_min(at, Ordering::Relaxed);
            } else {
                next = Some(d.min(next.unwrap_or(d)))
            }
        }
        let Some(expires) = next else { return Ok(()) };
        ensure!(
            self.api.resolve(a, &self.settings().await.1).await? == id,
            "账号绑定已变化，未使用重置卡"
        );
        let _write = self.writing.lock().await;
        let r = self.settings().await.0.reset_sync;
        if !r.auto_use_reset_credit
            || expires <= millis()
            || expires - millis() > r.reset_credit_lead_minutes * 60000
        {
            return Ok(());
        }
        self.store
            .update(|v| {
                let uses = &mut v["resetCreditUses"];
                if let Some(m) = uses.as_object_mut() {
                    m.retain(|_, v| int(&v["expiresAt"]) > ts)
                }
                uses[&key] = json!({"expiresAt":expires,"outcome":"pending"})
            })
            .await?;
        if expires <= millis() {
            return Ok(());
        }
        let result = self
            .api
            .post(&format!("/admin/openai/accounts/{id}/reset-quota"), V::Null)
            .await
            .map_err(|_| fail(502, UNCERTAIN))?;
        let (outcome, level, msg) = if result["code"] == "no_credit" {
            ("unavailable", "warning", "上游已无可用重置卡")
        } else if matches!(string(&result["code"]), "ok" | "success")
            || result["credit"]["status"] == "redeemed"
            || int(&result["windows_reset"]) > 0
        {
            ("redeemed", "success", "检测到临期卡，已自动使用一张重置卡")
        } else {
            return Err(fail(502, UNCERTAIN));
        };
        self.store
            .update(|v| v["resetCreditUses"][key]["outcome"] = json!(outcome))
            .await?;
        self.store
            .event(
                "reset",
                level,
                Some(k),
                format!("{} {msg}", a.label),
                json!({"expiresAt":DateTime::from_timestamp_millis(expires).map(iso)}),
            )
            .await
    }
    async fn complete_reset(&self, a: &Account, ev: &V) -> Result<()> {
        let k = &a.key;
        {
            let _writer = self.writing.lock().await;
            let (mut c, _) = self.settings().await;
            if let Some(x) = c
                .accounts
                .iter_mut()
                .find(|x| x.key == *k && x.redistribution_enabled)
            {
                x.redistribution_enabled = false;
                self.persist(c).await?;
                self.store
                    .event(
                        "configuration",
                        "info",
                        Some(k),
                        format!("{} 进入新周期，已自动关闭余量再均分", a.label),
                        V::Null,
                    )
                    .await?;
            }
        }
        let restore = &ev["restoreRedistributionLimits"];
        for id in items(&restore["groupIds"])
            .iter()
            .map(int)
            .filter(|id| a.target_group_ids.contains(id))
        {
            let g = self.api.group(id).await?;
            let limit = restore["limitUsd"].as_f64().context("恢复周限无效")?;
            if g["weekly_limit_usd"].as_f64() != Some(limit) {
                self.api.limit(&g, limit).await?
            }
        }
        let mut done = items(&ev["completedSubscriptionIds"]).to_vec();
        for value in items(&ev["targetSubscriptionIds"]) {
            if done.contains(value) {
                continue;
            }
            let id = int(value);
            ensure!(id > 0, "重置目标无效");
            self.store
                .change(k, |s| s["reset"]["pendingEvent"]["inFlight"] = json!(id))
                .await?;
            let result = self
                .api
                .post(
                    &format!("/admin/subscriptions/{id}/reset-quota"),
                    json!({"daily":false,"weekly":true,"monthly":false}),
                )
                .await;
            if let Err(e) = result {
                if matches!(error_code(&e), 400 | 401 | 403 | 404 | 422) {
                    self.store
                        .change(k, |s| remove(&mut s["reset"]["pendingEvent"], "inFlight"))
                        .await?;
                    return Err(e);
                }
                anyhow::bail!("重置回执不明，请核对订阅 {id}")
            }
            done.push(value.clone());
            self.store
                .change(k, |s| {
                    let p = &mut s["reset"]["pendingEvent"];
                    remove(p, "inFlight");
                    p["completedSubscriptionIds"] = json!(done)
                })
                .await?;
        }
        self.store.change(k,|s|{
 let obs=&ev["observation"];
 if s["redistribution"].is_object(){s["redistribution"]=merge(capacity::fresh(&obs["resetAt"]),json!({"status":"disabled","message":"新周期已关闭再均分，按需重新开启"}))}
 s["reset"]=merge(s["reset"].take(),json!({"observation":obs,"lastHandledResetAt":obs["resetAt"],"lastCompletedEventAt":now(),"pendingEvent":null}));clear(s,"reset")
 }).await?;
        self.store
            .event(
                "reset",
                "success",
                Some(k),
                format!("{} 已重置 {} 个订阅的周用量", a.label, done.len()),
                json!({"eventId":ev["id"],"subscriptionIds":done}),
            )
            .await
    }
}
