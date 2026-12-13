# 功能索引

长期规格按能力维护，变更原规格；Git 保存历史。开发只读本索引和一份相关规格。

| 编号 | 规格 | 实现范围 | 最小测试 |
| --- | --- | --- | --- |
| 001 | [管理员鉴权](./001-管理员鉴权.md) | `auth.ts`、`routes.ts`、`oauth.ts`、`ws-relay/config.ts`、Compose | `npx vitest run server/auth.test.ts server/ws-relay/config.test.ts web/src/lib/revocation.test.ts web/src/lib/oauth.test.ts web/src/App.test.tsx` |
| 002 | [周期重置](./002-周期重置同步.md) | `automation/engine.ts`、`automation/reset-credit.ts`、`store.ts`、`sub2api-client.ts` | `npx vitest run server/automation/estimation.test.ts server/automation/engine.test.ts server/sub2api-client.test.ts` |
| 003 | [容量同步](./003-动态容量同步.md) | `automation/` | `npx vitest run server/automation` |
| 004 | [配置管理](./004-配置管理.md) | `config.ts`、`atomic-json.ts`、`store.ts`、`SettingsPage.tsx`、`runtime-control/`、`RuntimeSettingsPanel.tsx` | `npx vitest run server/config.test.ts server/store.test.ts server/routes.test.ts web/src/pages/SettingsPage.test.tsx server/runtime-control web/src/components/RuntimeSettingsPanel.test.tsx && npm run test:runtime` |
| 005 | [用量分析](./005-账号用量分析.md) | `analytics.ts`、`sub2api-client.ts`、`AccountAnalyticsPanel.tsx` | `npx vitest run server/analytics.test.ts server/sub2api-client.test.ts` |
| 006 | [提示词审计](./006-提示词审计.md) | `prompt-audit/`、`InputHealthPage.tsx` | `npx vitest run server/prompt-audit server/routes.test.ts web/src/pages/InputHealthPage.test.tsx` |
| 007 | [WebSocket 中继](./007-WebSocket审计中继.md) | `ws-relay/` | `npx vitest run server/ws-relay` |
| 008 | [控制台交互](./008-控制台交互与信息层级.md) | `server/security-headers.ts`、`web/src/components/`、`pages/`、`styles/`、`lib/accountSearch.ts` | `npx vitest run server/routes.test.ts server/automation/engine.test.ts web/src/App.test.tsx web/src/components/AppShell.test.tsx web/src/components/LiquidGlass.test.tsx web/src/components/SelectionRail.test.tsx web/src/components/Appearance.test.ts web/src/components/VisualHero.test.tsx web/src/components/SceneLifecycle.test.tsx web/src/components/scenes/legendStory.test.ts web/src/components/scenes/moonFrame.test.ts web/src/components/scenes/mythStory.test.ts web/src/components/scenes/cosmicTextures.test.ts web/src/components/scenes/sceneInteraction.test.ts web/src/components/scenes/cosmicTravel.test.ts web/src/uiCommentary.test.ts web/src/pages/OverviewPage.test.tsx web/src/pages/AccountsPage.test.tsx web/src/pages/InputHealthPage.test.tsx web/src/pages/ActivityPage.test.tsx web/src/pages/SettingsPage.test.tsx web/src/pages/ResourcesPage.test.tsx` |
| 009 | [用户峰谷限流策略](./009-用户并发时段策略.md) | `automation/engine.ts`、`sub2api-client.ts`、`SettingsPage.tsx` | `npx vitest run server/automation server/config.test.ts server/sub2api-client.test.ts` |
| 010 | [SSE 出口压缩](./010-SSE出口压缩.md) | `deploy/codex-compression-proxy.mjs`、Nginx | `npm run test:compression && npx vitest run server/prompt-audit/routes.test.ts` |
| 011 | [独立资源监控](./011-独立资源监控.md) | `deploy/resource-monitor/`、`server/resource-monitor/`、`ResourcesPage.tsx`、`ResourceTrend.tsx` | `python3 -m unittest discover -s deploy/resource-monitor && npx vitest run server/resource-monitor web/src/pages/ResourcesPage.test.tsx` |
| 012 | [用户请求大小限制](./012-用户请求大小限制.md) | `request-limits/`、`ws-relay/`、`RequestLimitsPanel.tsx` | `npx vitest run server/request-limits server/ws-relay web/src/components/RequestLimitsPanel.test.tsx` |

## 如何验收

按编号核对“假如、当、那么”，源码和测试对应关系见各篇“映射”。代理上传与大额 WS 的内存控制保持原策略，分别见 010-09 和 012-20。

| 关注点 | 优先核对的场景 |
| --- | --- |
| 防止凭据和审计内容外泄 | [会话、仓库和服务凭据隔离](./001-管理员鉴权.md#场景)、[地址脱敏、清理与解封记录](./006-提示词审计.md#场景)、[原文积压](./007-WebSocket审计中继.md#场景) |
| 防止误删、错绑与重复重置 | [留存与配置持久化](./004-配置管理.md#场景)、[回执丢失和延迟观测](./002-周期重置同步.md#场景)、[额度补写](./003-动态容量同步.md#场景) |
| 防止任务停跑或误报成功 | [峰谷关闭失败](./009-用户并发时段策略.md#场景)、[任务受理、排程和健康](./008-控制台交互与信息层级.md#场景) |
| 控制高峰资源占用 | [账号解析](./005-账号用量分析.md#场景)、[网关内存与磁盘](./012-用户请求大小限制.md#场景)、[本机上传与审计](./010-SSE出口压缩.md#场景)、[历史聚合与缓存](./011-独立资源监控.md#场景) |

新独立能力复制 [_template.md](./_template.md)。不创建固定的清单、计划、任务、`.feature` 或验证报告；复杂工作仅在规格中临时列切片，完成后删除任务列表。
