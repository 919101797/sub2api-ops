use super::*;
impl Audit {
    pub(super) async fn apply(&self) -> Result<()> {
        let _guard = self.maintenance.lock().await;
        let p = self.policy.read().await;
        db::exec(
            &self.pool.get().await?,
            sql!("applyConfiguredRetention"),
            &[json!(p.normal_retention_days), json!(p.risk_retention_days)],
        )
        .await?;
        self.reads.clear();
        Ok(())
    }
    pub async fn configure(&self, c: config::Audit) -> Result<()> {
        let mut p = self.policy.write().await;
        let changed = p.normal_retention_days != c.normal_retention_days
            || p.risk_retention_days != c.risk_retention_days;
        *p = c;
        drop(p);
        if changed {
            self.pending.store(true, Ordering::Relaxed);
            self.apply().await?;
            self.purge(None).await?;
            ensure!(!self.pending.load(Ordering::Relaxed), "图片清理未完成")
        }
        Ok(())
    }
    pub(super) async fn enrich(&self) -> Result<()> {
        let p = self.policy.read().await;
        if db::exec(
            &self.pool.get().await?,
            sql!("enrich"),
            &[
                json!(500),
                json!(p.risk_retention_days),
                json!(p.normal_retention_days),
            ],
        )
        .await?
            > 0
        {
            self.reads.clear()
        }
        Ok(())
    }
    pub(super) fn resolve(&self, name: &str) -> Result<PathBuf> {
        let path = Path::new(name);
        ensure!(
            path.components()
                .all(|c| matches!(c, std::path::Component::Normal(_)))
                && !name.is_empty(),
            "媒体路径无效"
        );
        let p = self.root.join(path);
        ensure!(
            p.parent()
                .context("媒体路径无效")?
                .canonicalize()?
                .starts_with(&self.root),
            "媒体路径越界"
        );
        Ok(p)
    }
    async fn drain_files(&self, c: &deadpool_postgres::Client) -> Result<bool> {
        let mut after = String::new();
        let mut failed = false;
        loop {
            let rows=db::rows(c,"SELECT relative_path FROM sub2api_ops.pending_media_deletes WHERE relative_path>$1 ORDER BY relative_path LIMIT 64",&[json!(after)]).await?;
            if rows.is_empty() {
                break;
            }
            let mut gone = vec![];
            for row in rows {
                after = string(&row["relative_path"]).to_owned();
                let removed = match self.resolve(&after) {
                    Ok(path) => match tokio::fs::remove_file(path).await {
                        Ok(()) => true,
                        Err(e) => e.kind() == std::io::ErrorKind::NotFound,
                    },
                    Err(e) => e
                        .downcast_ref::<std::io::Error>()
                        .is_some_and(|e| e.kind() == std::io::ErrorKind::NotFound),
                };
                if removed {
                    gone.push(after.clone())
                } else {
                    failed = true
                }
            }
            if !gone.is_empty() {
                db::exec(c,"DELETE FROM sub2api_ops.pending_media_deletes WHERE relative_path=ANY($1::text[])",&[json!(gone)]).await?;
            }
        }
        Ok(failed)
    }
    pub async fn purge(&self, before: Option<String>) -> Result<V> {
        let _guard = self.maintenance.lock().await;
        let mut c = self.pool.get().await?;
        let tx = c.transaction().await?;
        tx.query_one(
            "SELECT 1 FROM sub2api_ops.prompt_audit_control WHERE singleton FOR UPDATE",
            &[],
        )
        .await?;
        let batch = store::uuid();
        let cond = "CASE WHEN $1::timestamptz IS NULL THEN r.expires_at < NOW() ELSE r.captured_at < $1::timestamptz END";
        let sql=format!("WITH queued AS (INSERT INTO sub2api_ops.pending_media_deletes(relative_path,byte_size,batch_id)
 SELECT m.relative_path,m.byte_size,$2::uuid FROM sub2api_ops.prompt_media m JOIN sub2api_ops.prompt_records r ON m.prompt_record_id=r.id WHERE {cond} FOR UPDATE OF r,m RETURNING byte_size)
 SELECT count(*)::bigint,coalesce(sum(byte_size),0)::bigint FROM queued");
        let rows = db::direct(&tx, &sql, &[json!(before), json!(batch)]).await?;
        let images = rows[0].get::<_, i64>(0);
        let bytes = rows[0].get::<_, i64>(1);
        let count = db::exec(
            &tx,
            &format!("DELETE FROM sub2api_ops.prompt_records r WHERE {cond}"),
            &[json!(before)],
        )
        .await?;
        if before.is_some() {
            db::exec(&tx,"UPDATE sub2api_ops.prompt_audit_control SET purge_before=greatest(purge_before,$1::timestamptz),updated_at=NOW() WHERE singleton",&[json!(before)]).await?;
        }
        tx.commit().await?;
        self.reads.clear();
        self.pending.store(true, Ordering::Relaxed);
        let failed = self.drain_files(&c).await?;
        self.pending.store(failed, Ordering::Relaxed);
        let pending=db::rows(&c,"SELECT count(*) AS count,coalesce(sum(byte_size),0) AS bytes FROM sub2api_ops.pending_media_deletes WHERE batch_id=$1",&[json!(batch)]).await?;
        Ok(
            json!({"before":before,"deletedRecords":count,"pendingImages":pending[0]["count"],"deletedImages":images-int(&pending[0]["count"]),"freedImageBytes":bytes-int(&pending[0]["bytes"])}),
        )
    }
}
