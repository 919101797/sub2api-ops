use super::*;
fn usd(n: f64) -> f64 {
    ((n + f64::EPSILON) * 100.).round() / 100.
}
fn down(n: f64) -> f64 {
    ((n.max(0.) + 1e-9) * 100.).floor() / 100.
}
fn reserve(a: &Account, total: f64) -> f64 {
    usd(if a.reserve_mode == "percent" {
        total * a.reserve_value / 100.
    } else {
        a.reserve_value
    })
}
pub fn estimate(a: &Account, mut values: Vec<f64>) -> V {
    if values.is_empty() {
        return V::Null;
    }
    values.sort_by(f64::total_cmp);
    let total = usd((values[values.len() / 2] + values[(values.len() - 1) / 2]) / 2.);
    let reserved = reserve(a, total);
    let left = usd((total - reserved).max(0.));
    json!({"estimatedCycleCapacityUsd":total,"reserveUsd":reserved,"allocatableCapacityUsd":left,"perShareCapacityUsd":usd(left/a.share_count as f64)})
}
const FIELDS: [&str; 4] = [
    "estimatedCycleCapacityUsd",
    "reserveUsd",
    "allocatableCapacityUsd",
    "perShareCapacityUsd",
];
fn stable(v: &V) -> Option<V> {
    FIELDS.iter().all(|k| v[*k].is_number()).then(|| {
        V::Object(
            FIELDS
                .iter()
                .map(|k| ((*k).to_owned(), v[*k].clone()))
                .collect(),
        )
    })
}
pub(super) fn record_cycle(v: &mut V, a: &Account, obs: &V, current: Option<&V>, tol: i64) {
    let mut cycles = items(&v["reset"]["cycles"]).to_vec();
    let prev = cycles
        .iter()
        .find(|c| same(c, obs, tol))
        .cloned()
        .unwrap_or_default();
    let cap = current.unwrap_or(&v["capacity"]);
    let mut cycle = merge(
        json!({"resetAt":obs["resetAt"],"observedAt":obs["observedAt"],"usedPercent":obs["usedPercent"]}),
        prev.clone(),
    );
    if same(cap, obs, tol) {
        if prev.is_null() {
            cycle["resetAt"] = cap["resetAt"].clone()
        }
        if (current.is_some() || cycle["usageUsd"].is_null())
            && let Some(u) = cap["localStandardCostUsd"].as_f64()
        {
            cycle["usageUsd"] = json!(u);
            cycle["perShareUsageUsd"] = json!(usd(u / a.share_count as f64))
        }
        for k in FIELDS {
            if (current.is_some() || cycle[k].is_null()) && cap[k].is_number() {
                cycle[k] = cap[k].clone()
            }
        }
    }
    if cycle["startAt"].is_null() {
        cycle["startAt"] = json!(int(&cycle["resetAt"]) - 604800)
    }
    cycles.retain(|v| !same(v, obs, tol));
    if current.is_some() {
        for c in &mut cycles {
            if c["status"] == "current" {
                c["status"] = json!("completed")
            }
        }
        cycle["observedAt"] = obs["observedAt"].clone();
        cycle["usedPercent"] = obs["usedPercent"].clone();
        cycle["status"] = json!("current")
    } else {
        cycle["status"] = json!("completed")
    }
    cycles.push(cycle);
    cycles.sort_by_key(|v| std::cmp::Reverse(int(&v["resetAt"])));
    cycles.truncate(8);
    v["reset"]["cycles"] = V::Array(cycles)
}
pub(super) fn fresh(t: &V) -> V {
    json!({"resetAt":t,"rounds":0,"totalAddedPerShareUsd":0,"remainingUsd":null,"unallocatedUsd":null,"status":"waiting","message":"等待检查可分配余量","limits":[]})
}
impl Engine {
    pub(super) async fn capacity(&self, a: &Account, id: i64, c: &Config, all: &[V]) -> Result<()> {
        let k = &a.key;
        let tol = c.reset_sync.reset_at_tolerance_seconds;
        let qpath = format!("/admin/openai/accounts/{id}/quota");
        let upath = format!("/admin/accounts/{id}/usage");
        let (q, u) = tokio::try_join!(self.api.get(&qpath), self.api.get(&upath))?;
        let obs = observation(&q)?;
        let used = num(&obs["usedPercent"]);
        let u = &u["seven_day"];
        if !u["resets_at"].is_null() {
            ensure!(
                date(string(&u["resets_at"]))
                    .is_some_and(|x| x.timestamp().abs_diff(int(&obs["resetAt"])) <= tol as u64),
                "七日成本与上游额度窗口不一致"
            )
        }
        let cost = u["window_stats"]["standard_cost"]
            .as_f64()
            .filter(|v| *v >= 0.)
            .context("本周 standard_cost 尚不可用")?;
        let subs = all
            .iter()
            .filter(|v| a.target_group_ids.contains(&int(&v["group_id"])))
            .collect::<Vec<_>>();
        let state = self.store.account(k).await;
        if !state["reset"]["pendingEvent"].is_null()
            || !same(&state["reset"]["observation"], &obs, tol)
        {
            if state["capacity"].is_object() {
                self.store
                    .change(k, |v| {
                        v["capacity"]["message"] = json!("等待订阅周期对齐，已暂停周限写入");
                    })
                    .await?;
            }
            return Ok(());
        }
        let prev = if same(&state["capacity"], &obs, tol) {
            &state["capacity"]
        } else {
            &V::Null
        };
        let cycle = items(&state["reset"]["cycles"])
            .iter()
            .find(|v| same(v, &obs, tol))
            .unwrap_or(&V::Null);
        let reset = [cycle, prev, &obs]
            .iter()
            .find_map(|v| v["resetAt"].as_i64());
        let mut samples = items(&prev["estimationSamples"]).to_vec();
        let bucket = used.floor() as i64;
        if used > 0. && !samples.iter().any(|s| s["percentBucket"] == bucket) {
            samples.push(json!({"observedAt":obs["observedAt"],"usedPercent":used,"percentBucket":bucket,"standardCostUsd":cost}));
            if samples.len() > 8 {
                samples.remove(0);
            }
        }
        let minimum = c.capacity_sync.minimum_used_percent;
        let recent = samples
            .iter()
            .rev()
            .filter(|s| num(&s["usedPercent"]) >= minimum)
            .take(5)
            .collect::<Vec<_>>();
        let old = stable(prev).or_else(|| stable(cycle)).unwrap_or_default();
        let changed = !prev.is_null()
            && !old.is_null()
            && (reserve(a, num(&old["estimatedCycleCapacityUsd"])) != num(&old["reserveUsd"])
                || prev["shareCount"] != a.share_count);
        let advance = prev.is_null() || used.floor() > num(&prev["usedPercent"]).floor();
        let recalc = !recent.is_empty() && (advance || changed || old.is_null());
        let mut alloc = items(&prev["groups"]).to_vec();
        let retry = !old.is_null()
            && (prev["status"] == "failed"
                || alloc.iter().any(|v| {
                    v["status"] == "failed" || !a.target_group_ids.contains(&int(&v["groupId"]))
                })
                || !alloc.is_empty()
                    && a.target_group_ids
                        .iter()
                        .any(|id| !alloc.iter().any(|v| v["groupId"] == *id)));
        let calc = if recalc {
            estimate(
                a,
                recent
                    .iter()
                    .map(|s| num(&s["standardCostUsd"]) / (num(&s["usedPercent"]) / 100.))
                    .collect(),
            )
        } else {
            old
        };
        let mut groups = vec![];
        let mut failed = false;
        let mut updated = 0;
        let d = &state["redistribution"];
        if recalc || retry || a.redistribution_enabled {
            for id in &a.target_group_ids {
                groups.push(self.api.group(*id).await?)
            }
        }
        if recalc || retry {
            alloc.clear();
            for g in &mut groups {
                let same_round = same(d, &obs, tol);
                let floor = items(&d["limits"])
                    .iter()
                    .find(|v| v["groupId"] == g["id"])
                    .map(|v| num(&v["limitUsd"]))
                    .unwrap_or(0.);
                let target = if same_round && floor > 0. {
                    floor
                } else {
                    calc["perShareCapacityUsd"]
                        .as_f64()
                        .context("每份限额无效")?
                };
                let mut row = json!({"groupId":g["id"],"name":g["name"],"currentLimitUsd":g["weekly_limit_usd"],"targetLimitUsd":target,"rateMultiplier":g["rate_multiplier"],"updated":false,"status":"unchanged"});
                if (!same_round || d["pending"].is_null())
                    && g["weekly_limit_usd"].as_f64().is_none_or(|x| {
                        x != target && (x - target).abs() >= c.capacity_sync.minimum_change_usd
                    })
                {
                    match self.api.limit(g, target).await {
                        Ok(()) => {
                            updated += 1;
                            row["status"] = json!("updated");
                            row["updated"] = json!(true);
                            g["weekly_limit_usd"] = json!(target)
                        }
                        Err(e) => {
                            failed = true;
                            row["status"] = json!("failed");
                            row["error"] = json!(safe(&e))
                        }
                    }
                }
                alloc.push(row)
            }
        }
        let (status, msg) = if failed {
            ("failed", "部分分组更新失败".into())
        } else if updated > 0 {
            ("updated", format!("已更新 {updated} 个分组"))
        } else if calc.is_null() {
            (
                "insufficient-sample",
                format!("使用率低于 {minimum}%，仅采样"),
            )
        } else if recalc || retry {
            ("unchanged", "分组周限已是最新值".into())
        } else {
            ("unchanged", "使用率桶未前进，沿用上一估值".into())
        };
        let cap = merge(
            json!({"observedAt":obs["observedAt"],"resetAt":reset,"usedPercent":used,"localStandardCostUsd":cost,"shareCount":a.share_count,"activeSubscriptions":subs.len(),"status":status,"message":msg,"groups":alloc,"estimationSamples":samples}),
            calc.clone(),
        );
        self.store
            .change(k, |v| {
                record_cycle(v, a, &obs, Some(&cap), tol);
                v["capacity"] = cap.clone();
                clear(v, "capacity")
            })
            .await?;
        ensure!(!failed, "部分目标分组周限更新失败");
        if updated > 0 {
            self.store.event("capacity","success",Some(k),format!("{} 每份周限已更新为 {:.2} 美元",a.label,num(&calc["perShareCapacityUsd"])),merge(calc.clone(),json!({"reserveMode":a.reserve_mode,"reserveValue":a.reserve_value,"shareCount":a.share_count,"usedPercent":used,"standardCostUsd":cost,"targetGroupIds":a.target_group_ids,"sampleCount":recent.len(),"sampleUsedPercents":recent.iter().rev().map(|v|&v["usedPercent"]).collect::<Vec<_>>()}))).await?
        }
        if a.redistribution_enabled || d.is_object() {
            self.redistribute(a, &state, &cap, &subs, &groups, tol)
                .await?
        }
        Ok(())
    }

    async fn save_round(&self, k: &str, d: &V, status: &str, msg: &str) -> Result<()> {
        self.store
            .change(k, |v| {
                v["redistribution"] = merge(d.clone(), json!({"status":status,"message":msg}))
            })
            .await
    }
    async fn redistribute(
        &self,
        a: &Account,
        state: &V,
        cap: &V,
        subs: &[&V],
        groups: &[V],
        tol: i64,
    ) -> Result<()> {
        let k = &a.key;
        let ready = same(&state["reset"]["observation"], cap, tol)
            && state["reset"]["pendingEvent"].is_null();
        let mut d = state["redistribution"].clone();
        if d.is_null() || ready && !same(&d, cap, tol) {
            d = fresh(&cap["resetAt"])
        }
        macro_rules! wait {
            ($msg:expr) => {
                return self.save_round(k, &d, "waiting", $msg).await
            };
        }
        if !a.redistribution_enabled {
            return self
                .save_round(k, &d, "disabled", "已关闭，保留本周期已追加额度")
                .await;
        }
        if !ready {
            wait!("等待本周期订阅重置完成")
        }
        let Some(total) = cap["estimatedCycleCapacityUsd"].as_f64() else {
            wait!("等待有效的周期容量估值")
        };
        let available = total - num(&cap["reserveUsd"]);
        let cost = num(&cap["localStandardCostUsd"]);
        let used = num(&cap["usedPercent"]);
        let valid = |v: &V| v.as_f64().is_some_and(|n| n >= 0.);
        let pending = d["pending"].is_object();
        ensure!(
            used >= 0.
                && (int(&d["rounds"]) <= 0 || valid(&d["committedCapacityUsd"]))
                && (!pending || valid(&d["pending"]["committedCapacityUsd"])),
            "再均分记录缺少有效容量水位，请核对本周期分配"
        );
        let left = down(available - cost);
        d["baseLimitUsd"] = json!(usd(available.max(0.) / a.share_count as f64));
        d["remainingUsd"] = json!(left);
        d["unallocatedUsd"] = V::Null;
        if !pending && (used >= 100. || left < a.share_count as f64 * 0.01) {
            return self
                .save_round(k, &d, "exhausted", "扣除预留后已无可均分余额")
                .await;
        }
        let members = subs
            .iter()
            .filter(|s| s["status"] == "active")
            .filter(|s| {
                s["expires_at"].is_null()
                    || date(string(&s["expires_at"])).is_some_and(|t| t > Utc::now())
            })
            .collect::<Vec<_>>();
        if members.is_empty() {
            wait!("没有有效成员，暂不追加")
        }
        if groups.iter().any(|g| num(&g["weekly_limit_usd"]) <= 0.) {
            wait!("目标分组须有有效的有限周限")
        }
        if members.iter().any(|s| !valid(&s["weekly_usage_usd"])) {
            wait!("成员周用量未知，无法确认未用授权")
        }
        let limit = |id: &V| {
            groups
                .iter()
                .find(|g| g["id"] == *id)
                .map(|g| num(&g["weekly_limit_usd"]))
                .unwrap_or(0.)
        };
        let unused = members
            .iter()
            .map(|s| (limit(&s["group_id"]) - num(&s["weekly_usage_usd"])).max(0.))
            .sum::<f64>();
        let shares = (a.share_count as usize).max(members.len()) as f64;
        let base = num(&d["committedCapacityUsd"]).max(cost + unused);
        let free = |amount: f64| down(available - amount.max(base));
        d["unallocatedUsd"] = json!(free(num(&d["pending"]["committedCapacityUsd"])));
        if pending {
            let increase = members
                .iter()
                .map(|s| {
                    let to = items(&d["pending"]["targets"])
                        .iter()
                        .find(|t| t["groupId"] == s["group_id"])
                        .map(|t| num(&t["limitUsd"]))
                        .unwrap_or(0.);
                    (to - limit(&s["group_id"])).max(0.)
                })
                .sum::<f64>();
            if increase > 0. && (used >= 100. || unused + increase > left + 1e-8) {
                wait!("未完成轮次超过最新余额，暂停追加")
            }
        } else {
            let per = ((free(base) * 100. + 1e-7) / shares).floor() / 100.;
            if per < 0.01 {
                wait!("当前余量已分配，等待新增可分配额度")
            }
            let committed = base + usd(per * shares);
            d["pending"] = json!({"id":uuid(),"startedAt":now(),"perShareUsd":per,"committedCapacityUsd":committed,"completedGroupIds":[],"targets":groups.iter().map(|g|json!({"groupId":g["id"],"limitUsd":usd(num(&g["weekly_limit_usd"])+per)})).collect::<Vec<_>>()});
            d["unallocatedUsd"] = json!(free(committed));
            self.save_round(k, &d, "waiting", "正在均等追加本轮额度")
                .await?;
        }
        let plan = d["pending"].clone();
        for t in items(&plan["targets"]) {
            let id = &t["groupId"];
            if items(&d["pending"]["completedGroupIds"]).contains(id) {
                continue;
            }
            if !self
                .settings()
                .await
                .0
                .accounts
                .iter()
                .any(|x| x.key == *k && x.enabled && x.redistribution_enabled)
            {
                return self
                    .save_round(k, &d, "disabled", "已关闭，未完成轮次保留")
                    .await;
            }
            let g = groups
                .iter()
                .find(|g| g["id"] == *id)
                .context("再均分目标组缺失")?;
            let target = num(&t["limitUsd"]).max(limit(id));
            if limit(id) < target - 1e-8
                && let Err(e) = self.api.limit(g, target).await
            {
                self.save_round(k, &d, "failed", "部分分组尚未完成，下次继续原目标")
                    .await?;
                return Err(e);
            }
            let limits = d["limits"].as_array_mut().context("再均分记录无效")?;
            limits.retain(|x| x["groupId"] != *id);
            limits.push(json!({"groupId":id,"limitUsd":target}));
            d["pending"]["completedGroupIds"]
                .as_array_mut()
                .context("再均分记录无效")?
                .push(id.clone());
            self.store
                .change(k, |v| {
                    v["redistribution"] = d.clone();
                    if let Some(g) = v["capacity"]["groups"]
                        .as_array_mut()
                        .and_then(|a| a.iter_mut().find(|g| g["groupId"] == *id))
                    {
                        g["targetLimitUsd"] = json!(target);
                        g["updated"] = true.into();
                        g["status"] = json!("updated")
                    }
                })
                .await?;
        }
        let rounds = int(&d["rounds"]) + 1;
        let per = num(&plan["perShareUsd"]);
        d["rounds"] = json!(rounds);
        d["totalAddedPerShareUsd"] = json!(usd(num(&d["totalAddedPerShareUsd"]) + per));
        d["committedCapacityUsd"] = plan["committedCapacityUsd"].clone();
        d["lastAppliedAt"] = json!(now());
        remove(&mut d, "pending");
        let msg = format!("第 {rounds} 轮已完成，每份追加 {per:.2} 美元");
        self.save_round(k, &d, "updated", &msg).await?;
        self.store.event("capacity","success",Some(k),format!("{} {msg}",a.label),json!({"roundId":plan["id"],"resetAt":d["resetAt"],"perShareUsd":per,"remainingUsd":left,"unallocatedUsd":d["unallocatedUsd"],"committedCapacityUsd":d["committedCapacityUsd"],"reserveUsd":cap["reserveUsd"],"shareCount":a.share_count,"targets":plan["targets"]})).await
    }
}
