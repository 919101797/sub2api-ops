# 开发指南

## 运行环境

使用 Linux、macOS 或 Windows 的 WSL2。准备 Rust 1.96（含 rustfmt、Clippy）、Node.js 24.15+、npm 和 Python 3（安装 PyYAML）。集成测试用 Docker 临时启动 PostgreSQL 15，并使用本地模拟上游。构建和测试不需要生产凭据。

运行完整应用需要可访问的 Sub2API 和 PostgreSQL，先完成[数据库准备](../operations/deployment.md#数据库准备)。

## 首次启动

从仓库根目录执行：

```bash
npm --prefix liquid-glass-react ci
npm ci
cp -n .env.development.example .env
mkdir -p runtime-config
cp -n config.example.json runtime-config/config.json
chmod 600 .env runtime-config/config.json
```

`cp -n` 保留已存在的配置。填写 `.env` 中所有 `replace-with-...` 值，使用[配置参考](../operations/configuration.md)生成密钥并核对数据库权限。示例配置关闭全部受管账号和峰谷策略；先保留关闭状态完成登录与数据读取验证，再配置自己的账号及分组。

在根目录运行下列命令，加载本地变量后同时启动 Rust 控制台和 Vite。

```bash
node --env-file=.env --run dev
```

前端在 <http://localhost:5173/ops/>，后端健康检查在 <http://127.0.0.1:8080/health>。Vite 将 API 请求代理到后端。不要把服务端凭据放进 `VITE_*`。开发时只使用隔离的测试数据和测试账号。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `cargo test --locked` | Rust 单元测试与契约检查 |
| `npm run typecheck` | Rust 与前端类型检查 |
| `npm test` | Rust、Vitest、压缩代理和宿主机服务测试 |
| `npm run build` | 构建网页与三个 Rust 发布程序 |
| `npm run test:integration` | 在独立端口启动控制台、中继、模拟上游和临时数据库 |
| `node --env-file=.env --run start` | 启动构建后的控制台 |
| `node --env-file=.env --run start:relay` | 启动构建后的中继 |

目录和运行角色见[系统架构](../system/architecture.md)。数据库、会话、HTTP 和 WebSocket 边界由 `tests/` 的独立进程测试验证。

## 修改与调试

先在[规格索引](../specs/README.md)找到对应能力；行为变化更新现有场景，再实现与测试。前端样式和动画参考[设计系统](../product/design-system.md)，检查窄屏、键盘操作和 `prefers-reduced-motion`。

后端日志输出到当前终端，浏览器错误查看开发者工具。调试不能记录 API Key、密码、Cookie、完整提示词或媒体；可使用请求编号关联问题。故障定位见[排障文档](../operations/troubleshooting.md)。

GitHub Actions 执行类型检查、全量测试和构建。CI 通过证明代码检查与模拟测试通过，不表示已验证你的 Sub2API、数据库、Nginx 或 OAuth 配置。
