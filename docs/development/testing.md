# TDD、BDD 与测试

## 最小闭环

```text
规格场景 -> 失败测试 -> 最小实现 -> 重构 -> 相关回归
```

- BDD 只写外部可观察实例，保存在一份长期功能规格中。
- TDD 测试放源码附近，不保存红灯/绿灯过程报告。
- 功能编号 `功能-001`；场景编号 `场景-001-01`；新增或修改的验收测试名带场景编号。
- 单元测试只在直接证明业务场景时带编号。
- 不维护不可执行的 `.feature`；服务端使用 Rust 测试和独立进程集成验证，界面使用 Vitest、Testing Library 和 `jsdom`。

## 玻璃控件

在控制台目录先运行 `npm --prefix liquid-glass-react ci` 和 `npm ci`。首次直接调用 Vitest 前执行 `npm run glass:build`。常规类型检查、全量测试和网页构建会自动编译库。独立测试使用 `npm --prefix liquid-glass-react test`，完整矩阵见[组件库验收规格](../../liquid-glass-react/SPEC.md)。开发和独立回归可在组件库目录使用 [Storybook 镜像](../../liquid-glass-react/README.md#storybook-快速开始)。`npm run test:stories` 复用示例中的交互断言。光学变化另在实际浏览器核对，控制台的构建与运行不依赖 Storybook 服务。

在桌面和窄屏滚动账号、审计页面，观察导航与筛选菜单的可读性。拖动导航和正文分别验证取消、反向和松手只跳转一次。复核设置开关、日期面板、外观和嵌套对话框的键盘行为。浏览器调试仅使用测试数据。

## 审计查询

在控制台目录运行 `npm run test:integration`。测试用 Docker 启动独立的 PostgreSQL 15，只绑定本机随机端口，结束后移除容器。它使用真实的 Ops 表结构、模拟的上游表和合成数据，覆盖时间窗边界、逐轮和连接编号冲突、筛选、详情、跨会话冲突、越界分页、后台补录，以及 6.7 万条采集和 9 千条审核的列表与趋势查询。普通单元测试无需启动数据库。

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
| Rust 配置、持久化与资源 | `cargo test --locked --test contracts --test engine` |
| 网关和输入解析 | `cargo test --locked --lib --test gateway` |
| 前端单文件 | `npx vitest run web/src/App.test.tsx` |
| 编译与静态检查 | `cargo fmt --all --check && cargo clippy --locked --all-targets -- -D warnings` |
| 本地全量 | `npm run typecheck && npm test && npm run build` |
| 真实服务进程和隔离 PostgreSQL | `npm run test:integration` |

`npm test` 包含 Rust、网页、独立压缩代理、宿主机运行参数控制器和独立采样器。`npm run build` 重新生成 `dist/web/` 并编译 `target/release/{console,relay,probe}`。集成回归使用临时目录和独立端口，覆盖旧格式 Cookie、鉴权撤销、配置冲突、重置回执不明、额度补写、采集重启、用户限额和流式转发。管理接口与模型上游由本地测试服务提供。请勿给测试注入生产配置。

### 测量性能和内存

完成本地全量构建后，在控制台目录运行 `OPS_PROFILE=release OPS_BENCH=1 node --test tests/integration.mjs`。记录七次解压后约 16 MiB 的 gzip 请求往返耗时，再记录两路同时 70 MiB、单路 100 MiB、单路压缩 70 MiB 和五路同时 100 MiB 的 WebSocket 耗时与中继进程 RSS。测试会核对上游收到的实际长度，并等待活动连接、大请求通道、待处理字节和发件箱全部归零。

本机 RSS 抽样包含共享页，可能漏掉短峰。容器验证固定 CPU 配额、内存与交换空间上限，对照 `memory.stat`、`memory.current`、`memory.events` 和 `/proc/1/status` 中的 `VmHWM`。分别检查触限次数、OOM、峰值、空闲回落与延迟。审计超限跳过、投递失败和模型收到的消息数分开核对。线上七天工作集、合成请求和模型等待时间分开统计。

UI 的 jsdom 测试最多并行 4 个 worker，避免布局查询在资源竞争下超过业务断言的等待时间。状态测试使用 Motion 的 `skipAnimations` 直接检查落稳状态；弹簧轨迹、连续转向与视觉效果另在浏览器验收。

### 内存与线程检查

在 Apple Silicon 上可使用已安装 `rust-src` 的 Rust nightly 分别运行 AddressSanitizer 和 ThreadSanitizer。先准备好网页产物和 Docker，再让集成测试启动对应版本的控制台与中继。线程检测需要用相同选项重编标准库。

```bash
RUSTFLAGS="-Zsanitizer=address" cargo +nightly test --locked --tests --target aarch64-apple-darwin --target-dir target/asan
OPS_PROFILE=asan/aarch64-apple-darwin/debug node --test tests/integration.mjs
RUSTFLAGS="-Zsanitizer=thread" cargo +nightly test -Zbuild-std --locked --tests --target aarch64-apple-darwin --target-dir target/tsan
OPS_PROFILE=tsan/aarch64-apple-darwin/debug node --test tests/integration.mjs
```

同时查看测试结果和进程标准错误。检测器只覆盖本次执行到的路径。取消后重复执行、数据丢失和锁等待还需用回归测试核对，性能对比使用普通 release 构建。

## 全量触发条件

- `shared/contracts.ts`，鉴权、Cookie、安全头或路由保护。
- 配置、状态、数据库结构、查询、留存或清理。
- 应用启动、错误处理、健康检查、依赖或构建配置。
- Dockerfile、Compose、Nginx、安装或发布脚本。
- 无法可靠判断影响范围、合并主干、构建镜像或生产发布。

## 回溯

当前行为看规格与测试；实现入口看[规格索引](../specs/README.md)；长期原因看 `docs/decisions/`；修改原因看 Git；发布结果看持续集成或发布日志。只有生产、安全、数据库或不可逆操作保存额外验证证据。
