use ops::{config::Config, policy::Policy};
#[test]
fn existing_configuration_roundtrips() {
    let input = include_str!("../config.example.json");
    let settings = Config::from_file(input).unwrap();
    let web = serde_json::to_value(&settings).unwrap();
    assert_eq!(web["version"], 11);
    assert!(web["promptAudit"]["maxRequestBodyMiB"].is_number());
    assert_eq!(
        Config::from_file(&settings.to_file().unwrap()).unwrap(),
        settings
    );
}
#[test]
fn limits_cannot_exceed_infrastructure() {
    let p = Policy {
        default_max_mi_b: 101,
        ..Default::default()
    };
    assert!(p.validate().is_err());
}

#[test]
fn config_rejects_conflicting_groups_and_unsafe_settings() {
    use serde_json::json;
    let base =
        serde_json::to_value(Config::from_file(include_str!("../config.example.json")).unwrap())
            .unwrap();
    let mut input = base.clone();
    input["fixedGroupIds"] = base["accounts"][0]["targetGroupIds"].clone();
    assert!(Config::parse(input).is_err());
    let mut input = base.clone();
    let mut account = base["accounts"][0].clone();
    account["key"] = json!("other-account");
    account["email"] = json!("other@example.test");
    input["accounts"].as_array_mut().unwrap().push(account);
    assert!(Config::parse(input).is_err());
    for (key, value) in [
        (
            "peakWindows",
            json!([{"start":"09:00","end":"10:00"},{"start":"09:59","end":"11:00"}]),
        ),
        ("exemptUserIds", json!([3, 3])),
        ("peakRpm", json!(0)),
        ("idleConcurrency", json!(101)),
        ("timezone", json!("Not/AZone")),
    ] {
        let mut input = base.clone();
        input["userConcurrencySchedule"][key] = value;
        assert!(Config::parse(input).is_err(), "{key}");
    }
    let mut input = base.clone();
    input["promptAudit"]["normalRetentionDays"] = json!(3);
    input["promptAudit"]["riskRetentionDays"] = json!(2);
    assert!(Config::parse(input).is_err());
    let mut input = base;
    input["resetSync"]
        .as_object_mut()
        .unwrap()
        .remove("autoUseResetCredit");
    input["resetSync"]
        .as_object_mut()
        .unwrap()
        .remove("resetCreditLeadMinutes");
    let cfg = Config::parse(input).unwrap();
    assert!(cfg.reset_sync.auto_use_reset_credit);
    assert_eq!(cfg.reset_sync.reset_credit_lead_minutes, 30);
}

#[tokio::test]
async fn policy_revision_reorder_and_conflict() {
    use serde_json::json;
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("request-limits/policy.json");
    Policy::init(&path).await.unwrap();
    let (_, old) = Policy::read(&path).await.unwrap();
    let mut patch = json!({"revision":old["revision"],"defaultMaxMiB":40,"largeThresholdMiB":40,"maxLargeConcurrent":5,"userOverrides":[{"userId":7,"maxMiB":70},{"userId":3,"maxMiB":100}]});
    let updated = Policy::save(&path, &patch, "a").await.unwrap();
    assert_ne!(old["revision"], updated["revision"]);
    let conflict = Policy::save(&path, &patch, "b").await.unwrap_err();
    assert_eq!(ops::error_code(&conflict), 409);
    patch["revision"] = updated["revision"].clone();
    patch["userOverrides"].as_array_mut().unwrap().reverse();
    assert_eq!(Policy::save(&path, &patch, "b").await.unwrap(), updated);
    patch["userOverrides"][0]["userId"] = patch["userOverrides"][1]["userId"].clone();
    assert_eq!(
        ops::error_code(&Policy::save(&path, &patch, "c").await.unwrap_err()),
        400
    );
    let (p, last) = Policy::read(&path).await.unwrap();
    assert_eq!(last, updated);
    assert_eq!(p.limit(7), 70 * ops::MIB);
    assert_eq!(p.limit(3), 100 * ops::MIB);
    assert!(!p.large(p.limit(5)));
    assert!(p.large(40 * ops::MIB + 1));
}

#[test]
fn resources_aggregate_boundaries_and_gaps() {
    use ops::resources::query;
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("metrics.sqlite3");
    assert!(query(&path, 0, 7200, 7200).is_err());
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute_batch("CREATE TABLE samples(at INTEGER PRIMARY KEY,boot TEXT,host TEXT,containers TEXT,disks TEXT);
 INSERT INTO samples VALUES (0,'boot1','{\"availableBytes\":200,\"swapUsedBytes\":1}','[{\"name\":\"app\",\"workingSetBytes\":80}]','[]'),
 (15,'boot1','{\"availableBytes\":100,\"swapUsedBytes\":3}','[{\"name\":\"app\",\"workingSetBytes\":50}]','[{\"readAwaitMs\":2,\"writeAwaitMs\":4}]'),
 (75,'boot1','{}','[]','[]'),(90,'boot2','{}','[]','[]');").unwrap();
    let result = query(&path, 0, 14400, 14400).unwrap();
    let p = &result["points"][0];
    assert_eq!(result["sampleCount"], 4);
    assert_eq!(p["availableBytes"], 100);
    assert_eq!(p["containers"]["app"], 80);
    assert_eq!(p["diskAwaitMs"], 4);
    assert_eq!(p["swapUsedBytes"], 3);
    assert_eq!(result["points"][1]["gap"], true);
    assert_eq!(result["stale"], true);
    let recent = query(&path, 75, 90, 90).unwrap();
    assert_eq!(recent["points"][1]["gap"], true);
    assert_eq!(recent["stale"], false);

    conn.execute_batch(
        r#"INSERT INTO samples VALUES
      (105,'boot2','{"availableBytes":0,"swapUsedBytes":null,"extra":77}',
       '[{"name":"\u670d\u52a1","workingSetBytes":0,"detail":true}]',
       '[{"readAwaitMs":null,"writeAwaitMs":0.25}]');"#,
    )
    .unwrap();
    let next = query(&path, 105, 120, 120).unwrap();
    let p = &next["points"][0];
    assert_eq!(p["containers"]["服务"], 0);
    assert_eq!(p["diskAwaitMs"], 0.25);
    assert_eq!(p["availableBytes"], 0);
    assert!(p["swapUsedBytes"].is_null());
    assert_eq!(next["latest"]["host"]["extra"], 77);
    assert_eq!(next["latest"]["containers"][0]["detail"], true);
}

#[tokio::test]
async fn concurrent_reads_are_shared_and_failures_expire() {
    use ops::cache::Cache;
    use std::sync::atomic::{AtomicUsize, Ordering};
    let count = AtomicUsize::new(0);
    let c = Cache::default();
    let fetch = || {
        c.get("fixture".into(), 0, async {
            count.fetch_add(1, Ordering::Relaxed);
            tokio::task::yield_now().await;
            Ok(serde_json::json!([1, 2, 3]))
        })
    };
    let (a, b, d, e) = tokio::join!(fetch(), fetch(), fetch(), fetch());
    assert_eq!(a.unwrap(), b.unwrap());
    assert_eq!(d.unwrap(), e.unwrap());
    assert_eq!(count.load(Ordering::Relaxed), 1);
    assert!(
        c.get("fixture".into(), 30, async {
            Err(ops::fail(503, "offline"))
        })
        .await
        .is_err()
    );
    fetch().await.unwrap();
    assert_eq!(count.load(Ordering::Relaxed), 2);
}

#[tokio::test]
async fn concurrent_waiters_share_failure_and_next_read_retries() {
    use ops::cache::Cache;
    use std::sync::atomic::{AtomicUsize, Ordering};
    for ttl in [0, 30] {
        let c = Cache::default();
        let calls = AtomicUsize::new(0);
        let fetch = || {
            c.get("same".into(), ttl, async {
                calls.fetch_add(1, Ordering::Relaxed);
                tokio::task::yield_now().await;
                Err(ops::fail(409, "stale"))
            })
        };
        let (a, b, d, e) = tokio::join!(fetch(), fetch(), fetch(), fetch());
        for r in [a, b, d, e] {
            let err = r.unwrap_err();
            assert_eq!(ops::error_code(&err), 409);
            assert_eq!(err.to_string(), "stale");
        }
        assert_eq!(calls.load(Ordering::Relaxed), 1);
        assert_eq!(
            c.get("same".into(), ttl, async { Ok(7.into()) })
                .await
                .unwrap(),
            7
        );
    }
}

#[tokio::test]
async fn invalidated_read_cannot_evict_fresher_resource_result() {
    use ops::cache::Cache;
    use tokio::sync::oneshot;
    let cache = Cache::default();
    let (tx, rx) = oneshot::channel();
    let old = cache.get_bounded("first".into(), 15, 1, async {
        rx.await?;
        Ok(1.into())
    });
    tokio::pin!(old);
    assert!(futures_util::poll!(&mut old).is_pending());
    cache.clear();
    cache
        .get_bounded("second".into(), 15, 1, async { Ok(2.into()) })
        .await
        .unwrap();
    tx.send(()).unwrap();
    assert_eq!(old.await.unwrap(), 1);
    let new = cache
        .get_bounded("second".into(), 15, 1, async { Ok(3.into()) })
        .await
        .unwrap();
    assert_eq!(new, 2);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn cancelled_reader_passes_initialization_to_one_waiter() {
    use ops::cache::Cache;
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };
    use tokio::sync::Barrier;
    let cache = Arc::new(Cache::default());
    let calls = Arc::new(AtomicUsize::new(0));
    for generation in 1..=8 {
        cache.clear();
        let mut first = Box::pin(cache.get("hot".into(), 30, std::future::pending()));
        assert!(futures_util::poll!(&mut first).is_pending());
        let start = Arc::new(Barrier::new(65));
        let mut readers = tokio::task::JoinSet::new();
        for _ in 0..64 {
            let (cache, calls, start) = (cache.clone(), calls.clone(), start.clone());
            readers.spawn(async move {
                let mut read = Box::pin(cache.get("hot".into(), 30, async {
                    calls.fetch_add(1, Ordering::Relaxed);
                    tokio::task::yield_now().await;
                    Ok(generation.into())
                }));
                let waiting = futures_util::poll!(&mut read).is_pending();
                start.wait().await;
                assert!(waiting);
                read.await.unwrap()
            });
        }
        tokio::time::timeout(std::time::Duration::from_secs(10), async {
            start.wait().await;
            drop(first);
            while let Some(result) = readers.join_next().await {
                assert_eq!(result.unwrap(), generation);
            }
        })
        .await
        .unwrap();
        assert_eq!(calls.load(Ordering::Relaxed), generation);
    }
}
