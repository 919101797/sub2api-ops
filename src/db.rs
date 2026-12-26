use crate::*;
use bytes::BytesMut;
use deadpool_postgres::{Manager, Pool, Runtime};
use tokio_postgres::{
    NoTls,
    types::{Format, IsNull, ToSql, Type},
};
pub fn pool(prefix: &str, name: &str, max: usize, timeout: u64, read_only: bool) -> Result<Pool> {
    let mut cfg = tokio_postgres::Config::new();
    cfg.host(&required("SUB2API_DB_HOST")?)
        .port(env("SUB2API_DB_PORT", "5432").parse()?)
        .dbname(&required("SUB2API_DB_NAME")?)
        .user(&required(&format!("{prefix}_DB_USER"))?)
        .password(required(&format!("{prefix}_DB_PASSWORD"))?)
        .application_name(name)
        .connect_timeout(Duration::from_millis(timeout.min(5000)))
        .options(format!(
            "-c statement_timeout={timeout} -c timezone=UTC {}",
            if read_only {
                "-c default_transaction_read_only=on"
            } else {
                ""
            }
        ));
    let limit = Some(Duration::from_millis(timeout.min(5000)));
    Ok(Pool::builder(Manager::new(cfg, NoTls))
        .runtime(Runtime::Tokio1)
        .max_size(max)
        .wait_timeout(limit)
        .create_timeout(limit)
        .recycle_timeout(limit)
        .build()?)
}
// 沿用 SQL 的显式 PostgreSQL 类型转换。参数只走扩展查询协议，不拼接到语句。
#[derive(Debug)]
pub struct Param<'a>(pub &'a V);
impl ToSql for Param<'_> {
    fn accepts(_: &Type) -> bool {
        true
    }
    fn encode_format(&self, _: &Type) -> Format {
        Format::Text
    }
    fn to_sql(
        &self,
        t: &Type,
        out: &mut BytesMut,
    ) -> std::result::Result<IsNull, Box<dyn std::error::Error + Sync + Send>> {
        let s = match self.0 {
            V::Null => return Ok(IsNull::Yes),
            V::String(s) => {
                out.extend_from_slice(s.as_bytes());
                return Ok(IsNull::No);
            }
            V::Array(a) if matches!(t.kind(), tokio_postgres::types::Kind::Array(_)) => format!(
                "{{{}}}",
                a.iter()
                    .map(|x| serde_json::to_string(&match x {
                        V::String(s) => s.clone(),
                        _ => x.to_string(),
                    })
                    .unwrap())
                    .collect::<Vec<_>>()
                    .join(",")
            ),
            v => v.to_string(),
        };
        out.extend_from_slice(s.as_bytes());
        Ok(IsNull::No)
    }
    tokio_postgres::types::to_sql_checked!();
}
pub async fn rows(
    c: &impl deadpool_postgres::GenericClient,
    sql: &str,
    args: &[V],
) -> Result<Vec<V>> {
    let params: Vec<_> = args.iter().map(Param).collect();
    let bound: Vec<_> = params.iter().map(|x| x as &(dyn ToSql + Sync)).collect();
    let query = format!(
        "SELECT to_jsonb(ops_row) FROM ({}) ops_row",
        sql.trim().trim_end_matches(';')
    );
    let data = c.query(&query, &bound).await?;
    Ok(data.into_iter().map(|row| row.get::<_, V>(0)).collect())
}
pub async fn exec(c: &impl deadpool_postgres::GenericClient, sql: &str, args: &[V]) -> Result<u64> {
    let p: Vec<_> = args.iter().map(Param).collect();
    Ok(c.execute(
        sql,
        &p.iter()
            .map(|x| x as &(dyn ToSql + Sync))
            .collect::<Vec<_>>(),
    )
    .await?)
}

pub async fn direct(
    c: &impl deadpool_postgres::GenericClient,
    sql: &str,
    args: &[V],
) -> Result<Vec<tokio_postgres::Row>> {
    let p: Vec<_> = args.iter().map(Param).collect();
    Ok(c.query(
        sql,
        &p.iter()
            .map(|x| x as &(dyn ToSql + Sync))
            .collect::<Vec<_>>(),
    )
    .await?)
}
