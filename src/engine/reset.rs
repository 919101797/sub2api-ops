use super::*;
const UNCERTAIN: &str = "重置卡使用结果不明，请核对上游记录，本次临期不再自动用卡";
const WEEK: i64 = 604800;
#[derive(Debug, PartialEq)]
enum Decision {
    Baseline,
    Same,
    Stale,
    Wait,
    Advance,
}

fn decide(reset: &V, obs: &V, r: &config::Reset) -> Decision {
    let prev = &reset["observation"];
    if prev.is_null() {
        return Decision::Baseline;
    }
    let latest = &reset["latestObservation"];
    let tol = r.reset_at_tolerance_seconds;
    let t = int(&obs["resetAt"]);
    let fetched = int(&obs["fetchedAt"]);
    let confirmed = int(&prev["resetAt"]).max(int(&reset["lastHandledResetAt"]));
    if fetched < int(&prev["fetchedAt"]).max(int(&latest["fetchedAt"]))
        || t.saturating_add(tol) < confirmed
        || t.saturating_add(tol) < int(&latest["resetAt"])
    {
        return Decision::Stale;
    }
    if t <= confirmed.saturating_add(tol) {
        return Decision::Same;
    }
    // 旧版可能仅在容量历史里保留了上一轮真实用量。只使用当前边界之前最近的那次采样。
    let history = items(&reset["cycles"])
        .iter()
        .filter(|v| {
            let boundary = int(&v["resetAt"]);
            boundary > confirmed.saturating_add(tol)
                && boundary.saturating_add(tol) < t
                && date(string(&v["observedAt"])).is_some_and(|d| {
                    d.timestamp() >= int(&prev["fetchedAt"]) && d.timestamp() <= fetched
                })
        })
        .max_by_key(|v| int(&v["resetAt"]));
    let recent = if latest.is_object() {
        latest
    } else {
        history.unwrap_or(prev)
    };
    let threshold = num(&obs["usedPercent"]) + r.usage_drop_tolerance_percent;
    if fetched >= confirmed
        || threshold < num(&prev["usedPercent"])
        || threshold < num(&recent["usedPercent"])
    {
        Decision::Advance
    } else {
        Decision::Wait
    }
}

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
        let q = self
            .api
            .get(&format!("/admin/openai/accounts/{id}/quota"))
            .await?;
        let mut obs = observation(&q)?;
        let reset = &state["reset"];
        let prev = &reset["observation"];
        let tol = r.reset_at_tolerance_seconds;
        let t = int(&obs["resetAt"]);
        let decision = decide(reset, &obs, r);
        ensure!(
            decision != Decision::Stale,
            "收到过期或倒退的周限观测，未改变订阅"
        );
        if pending.is_object() {
            ensure!(
                pending["inFlight"].is_null(),
                "请核对订阅 {} 的上游重置结果",
                pending["inFlight"]
            );
            let old = &pending["observation"];
            if same(old, &obs, tol) {
                let active = self.api.subscriptions().await?;
                self.complete_reset(a, id, pending, &active).await?;
            } else {
                // 幂等周账尚未完成又进入下一周期。只有下一周期也有独立佐证才允许替换计划。
                ensure!(
                    pending["ledger"] == true
                        && decide(&json!({"observation":old}), &obs, r) == Decision::Advance,
                    "待处理周账与上游窗口不一致，已暂停写入"
                );
                self.plan(a, id, &state, &obs, c, None).await?;
            }
        } else {
            match decision {
                Decision::Stale => unreachable!(),
                Decision::Baseline | Decision::Same => {
                    let initial = decision == Decision::Baseline;
                    if !initial {
                        obs["resetAt"] = prev["resetAt"].clone();
                    }
                    self.store
                        .change(k, |s| {
                            s["reset"]["observation"] = obs.clone();
                            s["reset"]["latestObservation"] = obs.clone();
                            if initial {
                                s["reset"]["baselineCreatedAt"] = json!(now())
                            }
                            remove(&mut s["reset"], "warningAt");
                            clear(s, "reset");
                        })
                        .await?;
                    if initial {
                        self.store
                            .event(
                                "reset",
                                "info",
                                Some(k),
                                format!("{} 已建立周限基线，未执行重置", a.label),
                                obs.clone(),
                            )
                            .await?;
                    } else if let Some(handled) = reset["lastHandledResetAt"].as_i64()
                        && handled.abs_diff(t) <= tol as u64
                    {
                        obs["resetAt"] = json!(handled);
                        let missed = self.missing(a, handled - WEEK).await?;
                        if !missed.is_empty() {
                            self.plan(a, id, &state, &obs, c, Some(missed)).await?;
                        }
                    }
                }
                Decision::Wait => {
                    let warn = int(&reset["warningAt"]).abs_diff(t) > tol as u64;
                    self.store
                        .change(k, |s| {
                            s["reset"]["latestObservation"] = obs.clone();
                            if warn {
                                s["reset"]["warningAt"] = json!(t);
                            }
                            s["lastError"] =
                                json!("上游周限时间变化，等待用量下降或旧窗口到期，已暂停同步周限");
                            s["lastErrorJob"] = json!("reset");
                            s["lastErrorAt"] = json!(now());
                        })
                        .await?;
                    if warn {
                        self.store
                            .event(
                                "reset",
                                "warning",
                                Some(k),
                                format!("{} 上游与订阅周期不一致，继续跟踪用量", a.label),
                                json!({"previousResetAt":prev["resetAt"],"resetAt":t}),
                            )
                            .await?;
                    }
                }
                Decision::Advance => {
                    // 上游秒级取整会来回浮动，复用容量任务已观测到的同一秒级边界。
                    if let Some(boundary) = state["capacity"]["resetAt"]
                        .as_i64()
                        .filter(|n| n.abs_diff(t) <= 2)
                    {
                        obs["resetAt"] = json!(boundary);
                    }
                    self.plan(a, id, &state, &obs, c, None).await?;
                }
            }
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
    async fn plan(
        &self,
        a: &Account,
        account: i64,
        state: &V,
        obs: &V,
        c: &Config,
        missing: Option<Vec<V>>,
    ) -> Result<()> {
        let k = &a.key;
        let repair = missing.is_some();
        let prev = &state["reset"]["observation"];
        let active = if let Some(rows) = missing {
            rows
        } else {
            self.api.subscriptions().await?
        };
        let ids = active
            .iter()
            .filter(|s| a.target_group_ids.contains(&int(&s["group_id"])))
            .map(|s| int(&s["id"]))
            .collect::<std::collections::BTreeSet<_>>();
        ensure!(ids.iter().all(|id| *id > 0), "无效订阅编号");
        let mut ev = json!({"id":uuid(),"detectedAt":now(),"previousObservation":prev,"observation":obs,
            "targetSubscriptionIds":ids,"completedSubscriptionIds":[],"ledger":true,"repair":repair,"accountId":account});
        let d = &state["redistribution"];
        if !repair
            && d["baseLimitUsd"].is_number()
            && (!items(&d["limits"]).is_empty() || d["pending"].is_object())
        {
            ev["restoreRedistributionLimits"] =
                json!({"limitUsd":d["baseLimitUsd"],"groupIds":a.target_group_ids});
        }
        self.store
            .change(k, |s| {
                if !repair {
                    capacity::record_cycle(
                        s,
                        a,
                        prev,
                        None,
                        c.reset_sync.reset_at_tolerance_seconds,
                    )
                }
                s["reset"]["pendingEvent"] = ev.clone();
            })
            .await?;
        let reason = if repair {
            "发现订阅周起点落后"
        } else {
            "检测到新周期"
        };
        self.store
            .event(
                "reset",
                "warning",
                Some(k),
                format!("{} {reason}，核对 {} 个订阅", a.label, ids.len()),
                json!({"previousResetAt":prev["resetAt"],"resetAt":obs["resetAt"]}),
            )
            .await?;
        self.complete_reset(a, account, &ev, &active).await
    }

    async fn complete_reset(&self, a: &Account, account: i64, ev: &V, active: &[V]) -> Result<()> {
        let k = &a.key;
        let repair = ev["repair"] == true;
        let start = int(&ev["observation"]["resetAt"]) - WEEK;
        ensure!(
            start > 0 && (ev["accountId"].is_null() || ev["accountId"] == account),
            "重置账号或周起点异常"
        );
        let mut done = items(&ev["completedSubscriptionIds"]).to_vec();
        let mut remaining = vec![];
        for value in items(&ev["targetSubscriptionIds"]) {
            if done.contains(value) {
                continue;
            }
            let sub = active
                .iter()
                .find(|s| s["id"] == *value && a.target_group_ids.contains(&int(&s["group_id"])))
                .context("重置目标已变化，请核对订阅归属")?;
            remaining.push((int(value), int(&sub["group_id"])));
        }
        if !repair {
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
        for (id, group) in remaining {
            let receipt = self.reconcile_week(account, group, id, start).await?;
            done.push(json!(id));
            self.store
                .change(k, |s| {
                    s["reset"]["pendingEvent"]["completedSubscriptionIds"] = json!(done)
                })
                .await?;
            if receipt["changed"] == true {
                self.store
                    .event(
                        "reset",
                        "info",
                        Some(k),
                        format!("订阅 {id} 已按账单校正周用量"),
                        json!({"eventId":ev["id"],"subscriptionId":id,"startAt":start,
                      "before":receipt["previous_usage"],"after":receipt["current_usage"]}),
                    )
                    .await?;
            }
        }
        self.store.change(k,|s|{
            let obs=&ev["observation"];
            if !repair && s["redistribution"].is_object(){
                s["redistribution"]=merge(capacity::fresh(&obs["resetAt"]),json!({"status":"disabled","message":"新周期已关闭再均分，按需重新开启"}))
            }
            let r=&mut s["reset"];
            remove(r,"warningAt");
            *r=merge(r.take(),json!({"observation":obs,"latestObservation":obs,"lastHandledResetAt":obs["resetAt"],"lastCompletedEventAt":now(),"pendingEvent":null}));
            clear(s,"reset")
        }).await?;
        self.store
            .event(
                "reset",
                "success",
                Some(k),
                format!("{} 已核对 {} 个订阅的周用量", a.label, done.len()),
                json!({"eventId":ev["id"],"subscriptionIds":done,"startAt":start,"repair":repair}),
            )
            .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Reset;
    fn settings() -> Reset {
        Reset {
            interval_seconds: 180,
            request_timeout_seconds: 15,
            reset_at_tolerance_seconds: 300,
            usage_drop_tolerance_percent: 0.5,
            auto_use_reset_credit: false,
            reset_credit_lead_minutes: 30,
        }
    }
    fn sample(t: i64, u: f64, f: i64) -> V {
        json!({"resetAt":t,"usedPercent":u,"fetchedAt":f})
    }
    #[test]
    fn scenario_002_16_zero_baseline_and_delayed_drop() {
        let r = settings();
        let mut s = json!({"observation":sample(1000,0.,100)});
        for v in [
            sample(1841, 0., 110),
            sample(1842, 8., 130),
            sample(3020, 32., 150),
        ] {
            assert_eq!(decide(&s, &v, &r), Decision::Wait);
            s["latestObservation"] = v;
        }
        assert_eq!(decide(&s, &sample(5020, 5., 190), &r), Decision::Advance);
        assert_eq!(decide(&s, &sample(3021, 5., 190), &r), Decision::Advance);
        let past = json!({"observation":s["observation"],"cycles":[
            {"resetAt":5020,"usedPercent":5,"observedAt":"1970-01-01T00:03:00Z"},
            {"resetAt":3020,"usedPercent":32,"observedAt":"1970-01-01T00:02:30Z"}]});
        assert_eq!(decide(&past, &sample(5020, 5., 190), &r), Decision::Advance);
        assert_eq!(
            decide(
                &json!({"observation":sample(5020,5.,190),"cycles":past["cycles"]}),
                &sample(6000, 6., 200),
                &r
            ),
            Decision::Wait
        );
    }
    #[test]
    fn scenario_002_07_10_19_tolerance_expiry_and_stale_observations() {
        let r = settings();
        let s = json!({"observation":sample(1000,10.,500)});
        assert_eq!(decide(&s, &sample(1300, 1., 999), &r), Decision::Same);
        assert_eq!(decide(&s, &sample(1301, 9.5, 999), &r), Decision::Wait);
        assert_eq!(decide(&s, &sample(1301, 9.5, 1000), &r), Decision::Advance);
        assert_eq!(decide(&s, &sample(1301, 0., 499), &r), Decision::Stale);
        assert_eq!(decide(&s, &sample(400, 0., 999), &r), Decision::Stale);
        let s = json!({"observation":s["observation"],"latestObservation":sample(1301,10.,999)});
        assert_eq!(decide(&s, &sample(1301, 9., 999), &r), Decision::Advance);
    }
}
