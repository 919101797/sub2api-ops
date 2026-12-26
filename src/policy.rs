use crate::*;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Ord, PartialOrd)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Override {
    pub user_id: i64,
    pub max_mi_b: usize,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Policy {
    pub default_max_mi_b: usize,
    pub large_threshold_mi_b: usize,
    pub max_large_concurrent: usize,
    pub user_overrides: Vec<Override>,
}
impl Default for Policy {
    fn default() -> Self {
        Self {
            default_max_mi_b: 30,
            large_threshold_mi_b: 30,
            max_large_concurrent: 1,
            user_overrides: vec![],
        }
    }
}
impl Policy {
    pub fn validate(&self) -> Result<()> {
        let mut ids = HashSet::new();
        ensure!(
            (1..=100).contains(&self.default_max_mi_b)
                && (1..=100).contains(&self.large_threshold_mi_b)
                && self.max_large_concurrent > 0
                && self.user_overrides.len() <= 500
                && self.user_overrides.iter().all(|o| o.user_id > 0
                    && ids.insert(o.user_id)
                    && (1..=100).contains(&o.max_mi_b)),
            "请求大小策略无效"
        );
        Ok(())
    }
    pub fn limit(&self, id: i64) -> usize {
        self.user_overrides
            .iter()
            .find(|x| x.user_id == id)
            .map(|x| x.max_mi_b)
            .unwrap_or(self.default_max_mi_b)
            * MIB
    }
    pub fn large(&self, bytes: usize) -> bool {
        bytes > self.large_threshold_mi_b * MIB
    }
    pub async fn read(path: &Path) -> Result<(Self, V)> {
        let bytes = tokio::fs::read(path).await?;
        ensure!(bytes.len() <= 65536, "策略过大");
        let v: V = serde_json::from_slice(&bytes)?;
        ensure!(
            v["version"] == 1
                && v.as_object().is_some_and(|o| o.len() == 7)
                && date(string(&v["updatedAt"])).is_some()
                && !string(&v["updatedBy"]).is_empty(),
            "请求策略格式错误"
        );
        let p: Self = serde_json::from_value(v.clone())?;
        p.validate()?;
        Ok((p, json!({"revision":hash(bytes),"policy":v})))
    }
    async fn write(&self, path: &Path, actor: &str) -> Result<()> {
        let v = merge(
            serde_json::to_value(self)?,
            json!({"version":1,"updatedAt":now(),"updatedBy":actor}),
        );
        atomic(path, serde_json::to_vec(&v)?).await
    }
    pub async fn init(path: &Path) -> Result<()> {
        if !tokio::fs::try_exists(path).await? {
            Self::default().write(path, "system").await?
        }
        Self::read(path).await?;
        Ok(())
    }
    // 调用方持有唯一配置写锁。
    pub async fn save(path: &Path, input: &V, actor: &str) -> Result<V> {
        let mut p: Self =
            serde_json::from_value(input.clone()).map_err(|_| fail(400, "请求大小策略无效"))?;
        if input.as_object().map(|o| o.len()) != Some(5) || p.validate().is_err() {
            return Err(fail(400, "请求大小策略无效"));
        }
        let (mut old, status) = Self::read(path).await?;
        if input["revision"] != status["revision"] {
            return Err(fail(409, "策略已变化，请重新载入后保存"));
        }
        old.user_overrides.sort();
        p.user_overrides.sort();
        if p == old {
            return Ok(status);
        }
        p.write(path, actor).await?;
        Ok(Self::read(path).await?.1)
    }
}
