use super::*;
use redis::AsyncCommands;

impl Engine {
    // 周期已处理后，检查同组订阅是否仍停在上一个窗口。正常轮次只读订阅，不扫描流水。
    pub(super) async fn missing(&self, a: &Account, start: i64) -> Result<Vec<V>> {
        db::rows(&self.users.get().await?,
            "SELECT id,group_id FROM public.user_subscriptions WHERE group_id=ANY($1::bigint[])
             AND deleted_at IS NULL AND status='active' AND expires_at>now()
             AND (weekly_window_start IS NULL OR weekly_window_start<to_timestamp($2::bigint)-interval '2 seconds')
             ORDER BY id", &[json!(a.target_group_ids),json!(start)]).await
    }

    pub(super) async fn reconcile_week(
        &self,
        account: i64,
        group: i64,
        subscription: i64,
        start: i64,
    ) -> Result<V> {
        let rows = db::rows(
            &self.weekly.get().await?,
            "SELECT * FROM sub2api_ops.reconcile_week($1::bigint,$2::bigint,$3::bigint,$4::bigint)",
            &[
                json!(account),
                json!(group),
                json!(subscription),
                json!(start),
            ],
        )
        .await
        .map_err(|e| {
            let reason = e
                .downcast_ref::<tokio_postgres::Error>()
                .and_then(|e| e.as_db_error())
                .map(|e| e.message());
            let hint = match reason {
                Some("weekly ledger mismatch") => "流水与周累计不符",
                Some("account weekly boundary mismatch") => "账号七日快照与确认窗口不符",
                Some("weekly subscription changed") => "有并发消费或订阅变化",
                _ => "请核对订阅归属、周期与对账函数授权",
            };
            fail(
                503,
                format!("订阅 {subscription} 对账暂停，{hint}，稍后自动复核"),
            )
        })?;
        let row = rows.into_iter().next().context("订阅对账无结果")?;
        let uid = int(&row["member_id"]);
        ensure!(uid > 0, "订阅成员无效");
        // 与 Sub2API 的订阅缓存失效协议一致。数据库已提交，即便断线也能按原窗口安全重试。
        let refresh = async {
            let client = redis::Client::open(required("OPS_BILLING_REDIS_URL")?)?;
            let mut cache = client.get_multiplexed_async_connection().await?;
            let key = format!("sub:{uid}:{group}");
            let _: usize = cache.del(format!("billing:{key}")).await?;
            let _: usize = cache.publish("subscription:cache:invalidate", key).await?;
            Ok::<(), anyhow::Error>(())
        };
        if !matches!(
            tokio::time::timeout(Duration::from_secs(3), refresh).await,
            Ok(Ok(()))
        ) {
            return Err(fail(
                503,
                format!("订阅 {subscription} 周账已核对，缓存刷新失败，下轮重试"),
            ));
        }
        Ok(row)
    }
}
