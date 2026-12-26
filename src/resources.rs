use crate::*;
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use serde::Deserialize;
use std::{borrow::Cow, sync::Arc};
use tokio::sync::{Mutex, Semaphore};
pub struct Resources {
    query: cache::Cache,
    limit: Arc<Semaphore>,
    worker: Arc<Mutex<()>>,
    runtime: reqwest::Client,
}
fn ts(t: i64) -> V {
    json!(DateTime::from_timestamp(t, 0).map(iso))
}
fn sample(row: &rusqlite::Row) -> rusqlite::Result<V> {
    let decode = |idx: usize| -> rusqlite::Result<V> {
        serde_json::from_str(&row.get::<_, String>(idx)?).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(idx, rusqlite::types::Type::Text, Box::new(e))
        })
    };
    Ok(
        json!({"at":ts(row.get(0)?),"bootId":row.get::<_,String>(1)?,"host":decode(2)?,"containers":decode(3)?,"disks":decode(4)?}),
    )
}
// 历史曲线只需要这些指标。最新快照仍保留采样器写入的全部字段。
#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Host {
    available_bytes: V,
    swap_used_bytes: V,
    swap_in_bytes_per_second: V,
    swap_out_bytes_per_second: V,
}
#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Container<'a> {
    #[serde(borrow)]
    name: Cow<'a, str>,
    working_set_bytes: V,
}
#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Disk {
    read_await_ms: V,
    write_await_ms: V,
}
fn max(target: &mut V, value: &V) {
    if value.is_number() && (!target.is_number() || num(target) < num(value)) {
        *target = value.clone()
    }
}
pub fn query(path: &Path, start: i64, end: i64, now: i64) -> Result<V> {
    if !path.exists() {
        return Err(fail(503, "独立采样器尚未安装，暂无资源记录"));
    }
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.busy_timeout(Duration::from_millis(500))?;
    // 同一次查询内的最新采样、首条记录和曲线共享 SQLite 读快照。
    let conn = conn.unchecked_transaction()?;
    let last = conn
        .query_row(
            "SELECT at,boot,host,containers,disks FROM samples ORDER BY at DESC LIMIT 1",
            [],
            sample,
        )
        .optional()?
        .unwrap_or_default();
    let first = conn
        .query_row("SELECT at FROM samples ORDER BY at LIMIT 1", [], |r| {
            r.get::<_, i64>(0)
        })
        .optional()?;
    let bucket = ((end - start + 480) / 480).max(15);
    let mut stmt = conn.prepare(
        "SELECT at,boot,host,containers,disks FROM samples WHERE at>=? AND at<=? ORDER BY at",
    )?;
    let mut rows = stmt.query([start, end])?;
    let mut points: Vec<V> = vec![];
    let mut count = 0;
    let mut key = -1;
    let mut prev: Option<i64> = None;
    let mut previous_boot = String::new();
    while let Some(row) = rows.next()? {
        let t = row.get::<_, i64>(0)?;
        let boot = row.get_ref(1)?.as_str()?;
        let h: Host = serde_json::from_str(row.get_ref(2)?.as_str()?)?;
        let containers: Vec<Container<'_>> = serde_json::from_str(row.get_ref(3)?.as_str()?)?;
        let disks: Vec<Disk> = serde_json::from_str(row.get_ref(4)?.as_str()?)?;
        let next = (t - start) / bucket;
        let gap = prev.is_some_and(|old| t.abs_diff(old) > 45 || previous_boot != boot);
        if key != next {
            key = next;
            points.push(json!({"at":ts(t),"gap":false,"availableBytes":h.available_bytes,"swapUsedBytes":h.swap_used_bytes,"swapInBytesPerSecond":null,"swapOutBytesPerSecond":null,"diskAwaitMs":null,"containers":{}}))
        }
        let p = points.last_mut().unwrap();
        p["lastAt"] = ts(t);
        if gap {
            p["gap"] = true.into()
        }
        p["availableBytes"] = json!(int(&p["availableBytes"]).min(int(&h.available_bytes)));
        max(&mut p["swapUsedBytes"], &h.swap_used_bytes);
        max(&mut p["swapInBytesPerSecond"], &h.swap_in_bytes_per_second);
        max(
            &mut p["swapOutBytesPerSecond"],
            &h.swap_out_bytes_per_second,
        );
        for d in disks {
            max(&mut p["diskAwaitMs"], &d.read_await_ms);
            max(&mut p["diskAwaitMs"], &d.write_await_ms);
        }
        let peaks = &mut p["containers"];
        for c in containers {
            max(&mut peaks[c.name.as_ref()], &c.working_set_bytes)
        }
        if boot != previous_boot {
            boot.clone_into(&mut previous_boot);
        }
        prev = Some(t);
        count += 1;
    }
    Ok(
        json!({"generatedAt":ts(now),"firstRecordedAt":first.map(ts),"sampleIntervalSeconds":15,"retentionDays":7,"bucketSeconds":bucket,"sampleCount":count,"stale":date(string(&last["at"])).is_none_or(|d|now-d.timestamp()>45),"latest":last,"points":points}),
    )
}
impl Resources {
    pub fn new() -> Result<Self> {
        Ok(Self {
            query: Default::default(),
            worker: Default::default(),
            limit: Arc::new(Semaphore::new(16)),
            runtime: http()
                .unix_socket(env("RUNTIME_SOCKET", "/runtime-control/control.sock"))
                .timeout(Duration::from_secs(6))
                .build()?,
        })
    }
    pub async fn read(&self, q: &V) -> Result<V> {
        let now = Utc::now().timestamp();
        let parse = |k: &str, default: i64| {
            q.get(k).map_or(Ok(default), |x| {
                date(string(x))
                    .map(|d| d.timestamp())
                    .ok_or_else(|| fail(400, "查询时间无效"))
            })
        };
        let end = parse("endAt", now)?;
        let start = parse("startAt", end - 3600)?;
        if end <= start || end - start > 604800 || end > now + 60 {
            return Err(fail(400, "查询时间须在七天以内，结束时间不能晚于现在"));
        }
        self.query
            .get_bounded(format!("{start}:{end}"), 15, 1, async {
                let permit = self
                    .limit
                    .clone()
                    .try_acquire_owned()
                    .map_err(|_| fail(503, "资源查询繁忙，请稍后重试"))?;
                let guard = self.worker.clone().lock_owned().await;
                tokio::task::spawn_blocking(move || {
                    // 请求取消不会终止已开始的阻塞任务，运行结束前不能让下一次查询进入。
                    let _running = (permit, guard);
                    query(
                        Path::new(&env(
                            "RESOURCE_DB_PATH",
                            "/resource-monitor/metrics.sqlite3",
                        )),
                        start,
                        end,
                        now,
                    )
                })
                .await?
            })
            .await
    }
    pub async fn runtime(&self, put: bool, b: &V, actor: &str) -> Result<V> {
        let url = "http://localhost/settings";
        let call = if put {
            let rev = string(&b["revision"]);
            if rev.len() != 64
                || !rev
                    .bytes()
                    .all(|x| x.is_ascii_hexdigit() && !x.is_ascii_uppercase())
                || b.as_object().map(|m| m.len()) != Some(3)
                || !b["memoryMiB"]
                    .as_i64()
                    .is_some_and(|x| (256..=768).contains(&x))
                || !b["dbMaxOpenConnections"]
                    .as_i64()
                    .is_some_and(|x| (1..=50).contains(&x))
            {
                return Err(fail(400, "请填写有效的连接数和内存上限"));
            }
            self.runtime
                .post(url)
                .json(&merge(b.clone(), json!({"actor":actor})))
        } else {
            self.runtime.get(url)
        };
        let mut r = call.send().await?;
        let code = r.status().as_u16();
        let mut bytes = vec![];
        while let Some(chunk) = r.chunk().await? {
            ensure!(bytes.len() + chunk.len() <= 65536, "响应过长");
            bytes.extend(chunk)
        }
        let v: V = serde_json::from_slice(&bytes)?;
        match code {
            200 | 202 => Ok(v),
            400 | 409 | 422 => Err(fail(code, string(&v["error"]))),
            _ => Err(fail(503, "运行参数控制服务暂时不可用")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancellation_keeps_the_worker_until_the_sqlite_job_exits() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .max_blocking_threads(1)
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            let s = Resources::new().unwrap();
            let (release, wait) = std::sync::mpsc::channel();
            let busy =
                tokio::task::spawn_blocking(move || wait.recv_timeout(Duration::from_secs(5)));
            {
                let mut task = Box::pin(s.read(&V::Null));
                assert!(futures_util::poll!(&mut task).is_pending());
            }
            assert!(s.worker.try_lock().is_err());
            assert_eq!(s.limit.available_permits(), 15);
            release.send(()).unwrap();
            busy.await.unwrap().unwrap();
            tokio::task::spawn_blocking(|| {}).await.unwrap();
            assert!(s.worker.try_lock().is_ok());
            assert_eq!(s.limit.available_permits(), 16);
        });
    }
}
