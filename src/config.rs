use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub version: u8,
    pub fixed_group_ids: Vec<i64>,
    pub reset_sync: Reset,
    pub capacity_sync: Capacity,
    pub prompt_audit: Audit,
    pub user_concurrency_schedule: Schedule,
    pub accounts: Vec<Account>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Reset {
    pub interval_seconds: u64,
    pub request_timeout_seconds: u64,
    pub reset_at_tolerance_seconds: i64,
    pub usage_drop_tolerance_percent: f64,
    #[serde(default = "enabled")]
    pub auto_use_reset_credit: bool,
    #[serde(default = "lead")]
    pub reset_credit_lead_minutes: i64,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Capacity {
    pub interval_seconds: u64,
    pub minimum_used_percent: f64,
    pub minimum_change_usd: f64,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Audit {
    #[serde(rename = "maxRequestBodyMiB")]
    pub max_request_body_mib: usize,
    pub normal_retention_days: i32,
    pub risk_retention_days: i32,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Schedule {
    pub enabled: bool,
    pub timezone: String,
    pub peak_windows: Vec<Window>,
    pub peak_concurrency: i64,
    pub idle_concurrency: i64,
    pub peak_rpm: i64,
    pub idle_rpm: i64,
    pub exempt_user_ids: Vec<i64>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub start: String,
    pub end: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub key: String,
    pub email: String,
    pub label: String,
    pub share_count: i64,
    #[serde(default)]
    pub redistribution_enabled: bool,
    pub reserve_mode: String,
    pub reserve_value: f64,
    pub target_group_ids: Vec<i64>,
    pub enabled: bool,
}
fn enabled() -> bool {
    true
}
fn lead() -> i64 {
    30
}
// 配置文件使用下划线，网页契约保持驼峰，二者共用一组字段和校验。
fn convert(v: Value, file: bool) -> Value {
    match v {
        Value::Array(a) => Value::Array(a.into_iter().map(|x| convert(x, file)).collect()),
        Value::Object(o) => Value::Object(
            o.into_iter()
                .map(|(k, v)| {
                    let key = if file {
                        k.chars()
                            .flat_map(|c| {
                                if c.is_ascii_uppercase() {
                                    vec!['_', c.to_ascii_lowercase()]
                                } else {
                                    vec![c]
                                }
                            })
                            .collect::<String>()
                            .replace("_mi_b", "_mib")
                    } else {
                        let mut up = false;
                        k.chars()
                            .filter_map(|c| {
                                if c == '_' {
                                    up = true;
                                    None
                                } else if up {
                                    up = false;
                                    Some(c.to_ascii_uppercase())
                                } else {
                                    Some(c)
                                }
                            })
                            .collect::<String>()
                            .replace("Mib", "MiB")
                    };
                    (key, convert(v, file))
                })
                .collect(),
        ),
        x => x,
    }
}
impl Config {
    pub fn from_file(s: &str) -> Result<Self> {
        Self::parse(convert(serde_json::from_str(s)?, false))
    }
    pub fn to_file(&self) -> Result<String> {
        Ok(serde_json::to_string_pretty(&convert(serde_json::to_value(self)?, true))? + "\n")
    }
    pub fn parse(raw: Value) -> Result<Self> {
        let mut x: Self =
            serde_json::from_value(raw).map_err(|_| anyhow::anyhow!("配置字段缺失或类型错误"))?;
        let r = &x.reset_sync;
        let c = &x.capacity_sync;
        let a = &x.prompt_audit;
        ensure!(
            x.version == 11 && !x.accounts.is_empty() && x.fixed_group_ids.iter().all(|v| *v > 0),
            "配置版本或账号无效"
        );
        ensure!(
            (30..=86400).contains(&r.interval_seconds)
                && (1..=120).contains(&r.request_timeout_seconds)
                && (0..=3600).contains(&r.reset_at_tolerance_seconds)
                && (0.0..=100.).contains(&r.usage_drop_tolerance_percent)
                && (1..=i64::MAX / 60000).contains(&r.reset_credit_lead_minutes),
            "重置参数无效"
        );
        ensure!(
            (60..=86400).contains(&c.interval_seconds)
                && (0.1..=100.).contains(&c.minimum_used_percent)
                && (0.0..=10000.).contains(&c.minimum_change_usd),
            "容量同步参数无效"
        );
        ensure!(
            (1..=16).contains(&a.max_request_body_mib)
                && (1..=365).contains(&a.normal_retention_days)
                && (a.normal_retention_days..=3650).contains(&a.risk_retention_days),
            "审计保留时间或大小无效"
        );
        let s = &mut x.user_concurrency_schedule;
        s.timezone = s.timezone.trim().to_owned();
        ensure!(
            s.timezone.parse::<chrono_tz::Tz>().is_ok() && (1..=4).contains(&s.peak_windows.len()),
            "时区或时段无效"
        );
        ensure!(
            s.peak_concurrency >= 1
                && s.peak_concurrency <= s.idle_concurrency
                && s.idle_concurrency <= 100
                && s.peak_rpm >= 1
                && s.peak_rpm <= s.idle_rpm
                && s.idle_rpm <= 10000,
            "高峰限制应小于等于闲时限制"
        );
        let mut ids = HashSet::new();
        ensure!(
            s.exempt_user_ids.len() <= 10000
                && s.exempt_user_ids.iter().all(|i| *i > 0 && ids.insert(i)),
            "豁免用户名单无效"
        );
        let time = regex::Regex::new(r"^([01][0-9]|2[0-3]):[0-5][0-9]$")?;
        for (i, w) in s.peak_windows.iter().enumerate() {
            ensure!(
                time.is_match(&w.start)
                    && time.is_match(&w.end)
                    && w.start < w.end
                    && !s.peak_windows[..i]
                        .iter()
                        .any(|b| w.start < b.end && b.start < w.end),
                "高峰时段无效或重叠"
            );
        }
        let mut keys = HashSet::new();
        let mut emails = HashSet::new();
        let mut groups: HashSet<i64> = x.fixed_group_ids.iter().copied().collect();
        let email = regex::Regex::new(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")?;
        for a in &mut x.accounts {
            a.key = a.key.trim().to_string();
            a.label = a.label.trim().to_string();
            a.email = a.email.to_lowercase();
            ensure!(
                (2..=80).contains(&a.key.len())
                    && a.key
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                    && keys.insert(a.key.clone())
                    && emails.insert(a.email.clone())
                    && email.is_match(&a.email)
                    && (1..=120).contains(&a.label.chars().count()),
                "账号标识或邮箱无效或重复"
            );
            ensure!(
                (1..=100).contains(&a.share_count)
                    && matches!(a.reserve_mode.as_str(), "percent" | "usd")
                    && (0.0..=if a.reserve_mode == "usd" {
                        1000000.
                    } else {
                        100.
                    })
                        .contains(&a.reserve_value),
                "份数或预留无效"
            );
            ensure!(
                !a.target_group_ids.is_empty()
                    && a.target_group_ids
                        .iter()
                        .all(|id| *id > 0 && groups.insert(*id)),
                "目标分组无效、重复或已固定"
            );
        }
        Ok(x)
    }
}
