use super::*;
fn stamp(v: &V) -> V {
    date(string(v))
        .map(iso)
        .map(V::String)
        .unwrap_or_else(|| v.clone())
}
fn summary(r: &V) -> V {
    let mut v = json!({});
    for name in [
        "id",
        "request_id",
        "user_id",
        "user_email",
        "api_key_id",
        "api_key_name",
        "group_id",
        "group_name",
        "model",
        "preview",
        "prompt_hash",
        "char_count",
        "redacted",
        "truncated",
        "risk_status",
        "risk_category",
        "risk_score",
        "moderation_action",
        "matched_keyword",
        "auto_banned",
        "full_content_available",
        "review_required",
        "capture_kind",
        "session_fingerprint",
        "session_source",
        "media_count",
        "occurrence_count",
        "user_status",
        "captured_at",
        "expires_at",
    ] {
        let field = r
            .get(format!("hydrated_{name}"))
            .filter(|v| !v.is_null())
            .unwrap_or(&r[name]);
        let mut parts = name.split('_');
        let mut key = parts.next().unwrap().to_owned();
        for p in parts {
            key.push_str(&p[0..1].to_uppercase());
            key.push_str(&p[1..])
        }
        v[key] = if name.ends_with("_at") {
            stamp(field)
        } else {
            field.clone()
        }
    }
    v
}
fn counts(r: &V) -> V {
    json!({"pending":int(&r["pending"]),"flagged":int(&r["flagged"]),"clear":int(&r["clear"]),"error":int(&r["error"]),"notRequired":int(&r["not_required"])})
}
fn bad() -> anyhow::Error {
    fail(400, "审计筛选参数无效")
}
fn missing() -> anyhow::Error {
    fail(404, "审计记录不存在或已过期")
}
impl Audit {
    async fn query(&self, sql: &str, params: &[V]) -> Result<Vec<V>> {
        let policy = self.policy.read().await.clone();
        let sql = sql
            .replace("/*risk*/", &policy.risk_retention_days.to_string())
            .replace("/*normal*/", &policy.normal_retention_days.to_string())
            .replace("/*dedup*/", sql!("dedup"));
        db::rows(&self.pool.get().await?, &sql, params).await
    }
    pub async fn list(&self, b: &V) -> Result<V> {
        if !b.is_object()
            || ["range", "search"]
                .iter()
                .any(|k| b.get(*k).is_some_and(|v| !v.is_string()))
        {
            return Err(bad());
        }
        let range = b.get("range").and_then(V::as_str).unwrap_or("day");
        let days = match range {
            "day" => 1,
            "week" => 7,
            "month" => 30,
            _ => return Err(bad()),
        };
        let page = b.get("page").map(int).unwrap_or(1);
        let size = b.get("pageSize").map(int).unwrap_or(30);
        let search = string(&b["search"]).trim();
        if page <= 0
            || !(10..=100).contains(&size)
            || search.chars().count() > 200
            || ["userId", "groupId"]
                .iter()
                .any(|k| b.get(*k).is_some_and(|x| int(x) <= 0))
        {
            return Err(bad());
        }
        let statuses = string(
            b.get("statuses")
                .unwrap_or(&json!("pending,flagged,not_required,clear,error")),
        )
        .split(',')
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect::<std::collections::BTreeSet<_>>();
        if statuses.iter().any(|s| {
            !matches!(
                s.as_str(),
                "pending" | "clear" | "flagged" | "error" | "not_required"
            )
        }) || b.get("statuses").is_some_and(|v| !v.is_string())
        {
            return Err(bad());
        }
        let parse = |k: &str| {
            b.get(k)
                .map(|v| date(string(v)).ok_or_else(bad))
                .transpose()
        };
        let (start, end) = (parse("startAt")?, parse("endAt")?);
        if matches!((start,end),(Some(x),Some(y))if x>y) {
            return Err(bad());
        }
        let hourly = match (start, end) {
            (Some(x), Some(y)) => y - x <= chrono::Duration::hours(48),
            _ => days == 1,
        };
        let lo = if let Some(x) = start {
            iso(x)
        } else if end.is_none() {
            iso(Utc::now() - chrono::Duration::days(days))
        } else {
            "-infinity".into()
        };
        let hi = end.map(iso).unwrap_or_else(|| "infinity".into());
        let offset = (page - 1).saturating_mul(size);
        let args = [
            json!(lo),
            json!(hi),
            json!(statuses),
            b["userId"].clone(),
            b["groupId"].clone(),
            if search.is_empty() {
                V::Null
            } else {
                json!(format!("%{search}%"))
            },
            json!(size),
            json!(offset),
        ];
        let agg = [
            json!(lo),
            json!(hi),
            json!(if hourly { "hour" } else { "day" }),
        ];
        let results = self.reads.get(hash(b.to_string()), 0, async {
            Ok(V::Array(self.query(sql!("list"), &args).await?))
        });
        let totals = self
            .reads
            .get(format!("totals/{range}/{:?}/{:?}", start, end), 0, async {
                Ok(V::Array(self.query(sql!("totals"), &agg).await?))
            });
        let (r, totals) = tokio::try_join!(results, totals)?;
        let total = int(&r[0]["total_count"]);
        let t = items(&totals)
            .iter()
            .find(|v| v["aggregate_level"] == 1)
            .unwrap_or(&V::Null);
        let sums = merge(
            counts(t),
            json!({"records":int(&t["records"]),"reviewed":int(&t["reviewed"]),"users":int(&t["users"])}),
        );
        let timeline = items(&totals)
            .iter()
            .filter(|v| v["aggregate_level"] == 0)
            .map(|r| merge(counts(r), json!({"bucket":stamp(&r["bucket"])})))
            .collect::<Vec<_>>();
        Ok(
            json!({"generatedAt":now(),"range":range,"page":if offset<total{page}else{1},"pageSize":size,"total":total,"totals":sums,"timeline":timeline,"items":items(&r).iter().map(summary).collect::<Vec<_>>() }),
        )
    }
    pub async fn detail(&self, id: &str) -> Result<V> {
        let (kind, n) = id.split_once(':').ok_or_else(bad)?;
        let n = n.parse::<i64>().ok().filter(|n| *n > 0).ok_or_else(bad)?;
        let sql = match kind {
            "captured" => sql!("detail").into(),
            "reviewed" => sql!("detail").replace(
                "SELECT captured_at FROM sub2api_ops.prompt_records WHERE id = $1",
                "SELECT created_at FROM public.content_moderation_logs WHERE id = $1",
            ),
            _ => return Err(bad()),
        };
        let row = self
            .query(&sql, &[json!(n), json!(id)])
            .await?
            .into_iter()
            .next()
            .ok_or_else(missing)?;
        let mut media = vec![];
        if row["prompt_record_id"].is_number() {
            for v in self.query("SELECT id,mime_type,byte_size,sha256,relative_path FROM sub2api_ops.prompt_media WHERE prompt_record_id=$1 ORDER BY id",&[row["prompt_record_id"].clone()]).await?{
 media.push(json!({"id":v["id"],"mimeType":v["mime_type"],"byteSize":v["byte_size"],"sha256":v["sha256"],"fileName":string(&v["relative_path"]).rsplit('/').next()}))
 }
        }
        Ok(merge(
            summary(&row),
            json!({"promptText":string(&row["prompt_text"]),"media":media}),
        ))
    }
    pub async fn session(&self, f: &str, cursor: Option<&str>) -> Result<V> {
        if f.len() != 64
            || !f
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        {
            return Err(bad());
        }
        let mut args = vec![json!(f)];
        if let Some(c) = cursor {
            for t in c.split('.') {
                args.push(json!(
                    t.parse::<i64>().ok().filter(|n| *n >= 0).ok_or_else(bad)?
                ))
            }
            if args.len() != 4 {
                return Err(bad());
            }
        } else {
            args.resize(4, V::Null)
        }
        let rows = self.query(sql!("session"), &args).await?;
        let first = rows.first().ok_or_else(missing)?;
        let start = date(string(&first["first_at"])).context("时间无效")?;
        let end = date(string(&first["last_at"])).context("时间无效")?;
        let cursor = (rows.len() > 50).then(|| {
            format!(
                "{}.{}.{}",
                rows[49]["tick"], rows[49]["prompt_record_id"], first["ceiling"]
            )
        });
        Ok(
            json!({"fingerprint":f,"startedAt":iso(start),"endedAt":iso(end),"durationMs":(end-start).num_milliseconds(),"totals":first["totals"],"models":first["models"],"items":rows.iter().take(50).map(summary).collect::<Vec<_>>(),"nextCursor":cursor}),
        )
    }
    pub async fn media(&self, id: i64) -> Result<Response> {
        let row = self
            .query(sql!("mediaFile"), &[json!(id)])
            .await?
            .into_iter()
            .next()
            .ok_or_else(missing)?;
        let p = self
            .resolve(string(&row["relative_path"]))
            .map_err(|_| missing())?;
        let file = tokio::fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&p)
            .await
            .map_err(|_| missing())?;
        let mime = string(&row["mime_type"]);
        ensure!(
            matches!(
                mime,
                "image/png" | "image/jpeg" | "image/webp" | "image/gif"
            ) && file.metadata().await?.is_file(),
            "图片格式错误"
        );
        let name = p.file_name().unwrap().to_string_lossy();
        Ok(Response::builder()
            .header("content-type", mime)
            .header("content-length", file.metadata().await?.len())
            .header("cache-control", "private, max-age=300")
            .header(
                "content-disposition",
                format!("inline; filename=\"{name}\""),
            )
            .body(axum::body::Body::from_stream(
                tokio_util::io::ReaderStream::new(file),
            ))?)
    }
    pub async fn storage(&self) -> Result<V> {
        fn usage(dir: &Path) -> Result<(u64, u64)> {
            let (mut files, mut bytes) = (0, 0);
            for f in std::fs::read_dir(dir)? {
                let f = f?;
                let typ = f.file_type()?;
                if typ.is_dir() {
                    let (n, b) = usage(&f.path())?;
                    files += n;
                    bytes += b
                } else if typ.is_file() {
                    files += 1;
                    bytes += f.metadata()?.len()
                }
            }
            Ok((files, bytes))
        }
        let root = self.root.clone();
        let (files, bytes) = tokio::task::spawn_blocking(move || usage(&root)).await??;
        let row = &self.query(sql!("storage"), &[]).await?[0];
        let db = int(&row["database_bytes"]);
        Ok(
            json!({"generatedAt":now(),"purgeBefore":stamp(&row["purge_before"]),"logs":{"records":row["records"],"databaseBytes":db},"images":{"files":files,"bytes":bytes},"totalBytes":db+bytes as i64}),
        )
    }
}
