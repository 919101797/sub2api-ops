use ops::{config::Config, engine::*, store::Store};
#[test]
fn schedule_and_estimation() {
    let mut c = Config::from_file(include_str!("../config.example.json")).unwrap();
    let s = &mut c.user_concurrency_schedule;
    s.timezone = "Asia/Shanghai".into();
    assert_eq!(
        period(s, "2026-01-01T03:00:00Z".parse().unwrap()),
        "holiday"
    );
    assert_eq!(
        period(s, "2026-01-04T03:00:00Z".parse().unwrap()),
        "weekend"
    );
    let a = &mut c.accounts[0];
    a.share_count = 2;
    a.reserve_mode = "percent".into();
    a.reserve_value = 10.;
    assert_eq!(
        estimate(a, vec![5000., 100., 120.])["perShareCapacityUsd"],
        54.
    );
}
#[tokio::test]
async fn state_survives_interruption() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("state.json");
    let s = Store::open(path.clone()).await.unwrap();
    s.update(|d| {
        d["jobs"]["reset"]["running"] = true.into();
        d["accounts"]["a"]["reset"]["pendingEvent"]["inFlight"] = 3.into()
    })
    .await
    .unwrap();
    let s = Store::open(path).await.unwrap();
    assert_eq!(s.account("a").await["reset"]["pendingEvent"]["inFlight"], 3);
    assert_eq!(
        s.read(|d| d["jobs"]["reset"]["health"].clone()).await,
        "degraded"
    );
}
