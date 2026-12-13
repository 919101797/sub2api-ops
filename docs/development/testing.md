# TDD、BDD 与测试

## 最小闭环

```text
规格场景 -> 失败测试 -> 最小实现 -> 重构 -> 相关回归
```

- BDD 只写外部可观察实例，保存在一份长期功能规格中。
- TDD 测试放源码附近，不保存红灯/绿灯过程报告。
- 功能编号 `功能-001`；场景编号 `场景-001-01`；新增或修改的验收测试名带场景编号。
- 单元测试只在直接证明业务场景时带编号。
- 不维护不可执行的 `.feature`；当前使用 Vitest、Testing Library 和 `jsdom`。

## 玻璃控件

在控制台目录先运行 `npm --prefix liquid-glass-react ci` 和 `npm ci`。首次直接调用 Vitest 前执行 `npm run glass:build`。常规类型检查、全量测试和网页构建会自动编译库。独立测试使用 `npm --prefix liquid-glass-react test`，完整矩阵见[组件库验收规格](../../liquid-glass-react/SPEC.md)。开发和独立回归可在组件库目录使用 [Storybook 镜像](../../liquid-glass-react/README.md#storybook-快速开始)。`npm run test:stories` 复用示例中的交互断言。光学变化另在实际浏览器核对，控制台的构建与运行不依赖 Storybook 服务。

在桌面和窄屏滚动账号、审计页面，观察导航与筛选菜单的可读性。拖动导航和正文分别验证取消、反向和松手只跳转一次。复核设置开关、日期面板、外观和嵌套对话框的键盘行为。浏览器调试仅使用测试数据。

## 审计查询

在控制台目录运行 `OPS_TEST_POSTGRES=1 npx vitest run server/prompt-audit/repository.postgres.test.ts`。测试用 Docker 启动独立的 PostgreSQL 15，只绑定本机随机端口，结束后移除容器。它使用真实的 Ops 表结构、模拟的上游表和合成数据，覆盖时间窗边界、逐轮和连接编号冲突、筛选、详情、跨会话冲突、越界分页、后台补录，以及 6.7 万条采集和 9 千条审核的列表与趋势查询。普通单元测试无需启动数据库。

验证审计性能时同时记录 SQL 次数和结果。并发提交四次完全相同的请求，在查询执行期间应只有一次列表和一次汇总。只改用户条件应分别读取列表并共享一次汇总。检查留存变更和失败后的重试，确保读取新数据。浏览器中连续输入搜索词不触发查询，按回车后查询一次，关闭再打开长会话只请求第一页。

## Python 测试环境

运行参数控制器使用 PyYAML；`npm test` 同时运行宿主机控制器测试。请使用已安装 PyYAML 的 Python 3 环境，或在本地创建独立环境：

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install PyYAML
```

生产安装使用服务器已有的系统 Python 与 PyYAML，不在生产机创建构建环境。

## 执行层级

| 范围 | 命令 |
| --- | --- |
| 文件 | `npx vitest run server/automation/engine.test.ts` |
| 场景 | `npx vitest run server/automation/engine.test.ts -t 场景-002-08` |
| 功能 | `npx vitest run server/prompt-audit` |
| 改动相关 | `npx vitest run --changed` |
| 指定源码相关 | `npx vitest related --run server/automation/engine.ts` |
| 全量 | `npm run typecheck && npm test && python3 -m unittest discover -s deploy/resource-monitor && npm run build` |

`npm test` 依次执行 Vitest、压缩代理和运行参数控制器测试。指定文件或场景时直接调用 Vitest，避免参数传给末尾的控制器测试。独立资源采样器的 Python 测试需单独运行。构建前会清空 `dist/`，保留已有产物时在隔离目录构建。

`related` 只识别静态依赖；动态加载、Nginx、数据库和部署配置不能依赖它。

UI 的 jsdom 测试最多并行 4 个 worker，避免布局查询在资源竞争下超过业务断言的等待时间。状态测试使用 Motion 的 `skipAnimations` 直接检查落稳状态；弹簧轨迹、连续转向与视觉效果另在浏览器验收。

## 全量触发条件

- `shared/contracts.ts`，鉴权、Cookie、安全头或路由保护。
- 配置、状态、数据库结构、查询、留存或清理。
- 应用启动、错误处理、健康检查、依赖或构建配置。
- Dockerfile、Compose、Nginx、安装或发布脚本。
- 无法可靠判断影响范围、合并主干、构建镜像或生产发布。

## 回溯

当前行为看规格与测试；实现入口看[规格索引](../specs/README.md)；长期原因看 `docs/decisions/`；修改原因看 Git；发布结果看持续集成或发布日志。只有生产、安全、数据库或不可逆操作保存额外验证证据。
