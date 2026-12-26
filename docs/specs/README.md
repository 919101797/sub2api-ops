# 功能索引

长期规格按能力维护，变更原规格；Git 保存历史。开发只读本索引和一份相关规格。

| 编号 | 规格 | 实现范围 | 最小测试 |
| --- | --- | --- | --- |
| 001 | [管理员鉴权](./001-管理员鉴权.md) | `src/auth.rs`、`src/console.rs`、`compose.yml` | `npm run test:integration && npx vitest run web/src/lib/revocation.test.ts web/src/lib/oauth.test.ts` |
| 002 | [周期重置](./002-周期重置同步.md) | `src/engine/reset.rs`、`src/store.rs`、`src/client.rs` | `cargo test --locked --test engine && npm run test:integration` |
| 003 | [容量同步](./003-动态容量同步.md) | `src/engine/capacity.rs`、`src/client.rs` | `cargo test --locked --test engine && npm run test:integration` |
| 004 | [配置管理](./004-配置管理.md) | `src/config.rs`、`src/store.rs`、`src/resources.rs`、`deploy/runtime-control/`、`SettingsPage.tsx` | `cargo test --locked --test contracts && npm run test:runtime && npx vitest run web/src/pages/SettingsPage.test.tsx` |
| 005 | [用量分析](./005-账号用量分析.md) | `src/analytics.rs`、`src/client.rs`、`src/sql/`、`AccountAnalyticsPanel.tsx` | `npm run test:integration` |
| 006 | [提示词审计](./006-提示词审计.md) | `src/audit/`、`src/sql/`、`server/prompt-audit/schema.sql`、`InputHealthPage.tsx` | `cargo test --locked --lib && npm run test:integration` |
| 007 | [WebSocket 中继](./007-WebSocket审计中继.md) | `src/gateway/ws.rs`、`src/gateway/outbox.rs` | `npm run test:integration` |
| 008 | [控制台交互](./008-控制台交互与信息层级.md) | `src/console.rs`、`src/engine/`、`web/src/` | `npx vitest run && npm run test:integration` |
| 009 | [用户峰谷限流策略](./009-用户并发时段策略.md) | `src/engine/mod.rs`、`src/engine/holidays.txt`、`src/client.rs`、`SettingsPage.tsx` | `cargo test --locked --test engine && npm run test:integration` |
| 010 | [SSE 出口压缩](./010-SSE出口压缩.md) | `deploy/codex-compression-proxy.mjs`、`src/audit/`、`deploy/nginx-sub2api-prompt-audit.conf` | `npm run test:compression && npm run test:integration` |
| 011 | [独立资源监控](./011-独立资源监控.md) | `deploy/resource-monitor/`、`src/resources.rs`、`ResourcesPage.tsx`、`ResourceTrend.tsx` | `npm run test:monitor && cargo test --locked --test contracts && npx vitest run web/src/pages/ResourcesPage.test.tsx` |
| 012 | [用户请求大小限制](./012-用户请求大小限制.md) | `src/policy.rs`、`src/gateway/`、`RequestLimitsPanel.tsx` | `cargo test --locked --test contracts --test gateway && npm run test:integration` |

## 如何验收

按编号核对“假如、当、那么”，源码和测试对应关系见各篇“映射”。代理上传与大额 WS 的内存控制保持原策略，分别见 010-09 和 012-20。

| 关注点 | 优先核对的场景 |
| --- | --- |
| 防止凭据和审计内容外泄 | [会话、仓库和服务凭据隔离](./001-管理员鉴权.md#场景)、[地址脱敏、清理与解封记录](./006-提示词审计.md#场景)、[原文积压](./007-WebSocket审计中继.md#场景) |
| 防止误删、错绑与重复重置 | [留存与配置持久化](./004-配置管理.md#场景)、[回执丢失和延迟观测](./002-周期重置同步.md#场景)、[额度补写](./003-动态容量同步.md#场景) |
| 防止任务停跑或误报成功 | [峰谷关闭失败](./009-用户并发时段策略.md#场景)、[任务受理、排程和健康](./008-控制台交互与信息层级.md#场景) |
| 控制高峰资源占用 | [账号解析](./005-账号用量分析.md#场景)、[网关内存与磁盘](./012-用户请求大小限制.md#场景)、[本机上传与审计](./010-SSE出口压缩.md#场景)、[历史聚合与缓存](./011-独立资源监控.md#场景) |

新独立能力复制 [_template.md](./_template.md)。不创建固定的清单、计划、任务、`.feature` 或验证报告；复杂工作仅在规格中临时列切片，完成后删除任务列表。
