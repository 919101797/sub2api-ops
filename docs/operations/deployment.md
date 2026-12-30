# 部署

配合[配置参考](configuration.md)、[集成契约](../system/integration.md)和[故障排查](troubleshooting.md)使用。以下示例用于 Linux 主机上的 Docker Compose + 主机 Nginx；Sub2API、PostgreSQL 和 TLS 证书需提前准备。Linux amd64 可选用发布附件中的镜像或在开发机构建。

边界：Sub2API 只用官方镜像；生产机不运行 Node.js、npm 或 Docker 构建；不得覆盖 `.env`、`config.json`、`data/`。

## 4.1.3 场景与滚动

从 4.1.2 升级时校验并加载 4.1.3 的 Linux amd64 镜像，保留环境、运行配置和数据挂载。确认没有执行中的重置，先更新控制台，待审计队列和发件箱清空后再更新中继。长连接可能需要重连。更早版本先核对下方的周账要求。

刷新页面，打开审计趋势并让日蚀来回变化，检查导航、曲线和表格文字持续可见。打开外观和账号列表，检查内容放得下时没有多余滚动条，再在短屏上滚到最后一项并用键盘关闭面板。

## 4.1.2 订阅周账

先按原安装流程准备 Ops 数据库角色和 schema，再由数据库管理员在 Sub2API 数据库执行 `psql -X -v ON_ERROR_STOP=1 -f deploy/weekly-window.sql`。该文件只在 `sub2api_ops` 创建函数，只有控制台写角色获得执行权。函数核对唯一账号分组、七日快照、有效订阅与逐笔实扣，不授予业务表直接写权限。调用可更新订阅的周起点、周累计和更新时间。安装脚本本身不改订阅。

在控制台设置 `OPS_BILLING_REDIS_URL`，主机、认证及逻辑库须与 Sub2API 相同。默认 `redis://redis:6379/0` 仅适用于同网络、无认证、零号库。受限用户需允许选择该库、使 `billing:sub:*` 失效和向 `subscription:cache:invalidate` 发布通知。不要把连接凭据放进源码或中继。接口和账单字段已按 Sub2API 0.2.33 核对。

在开发机构建或下载并校验 4.1.2 镜像。保留原有挂载与数据，更新编排版本后先切换控制台，检查任务、活动和订阅周起点。待发件箱与审计队列清空后再切换中继，长连接可能需要重连。使用 `docker compose up -d --no-build --no-deps --pull never --wait` 加对应服务名。回滚只切回服务镜像和编排，保留已经对账的订阅和进度。回退之前应停用旧版无法识别的待处理事件所涉及的自动化任务，避免旧版清零。

## 4.1.1 界面与组件库

从 4.0.0 或 4.1.0 升级只修改现有编排中的两处镜像引用为 `sub2api-operations-console:4.1.1`。在构建机准备镜像，在目标机校验归档并加载。保留端口、环境变量、数据、挂载与宿主机服务。等待任务空闲、审计写入与发件箱清空、隔离区无积压后，按下方命令依次更新控制台与中继。确认健康检查、登录页、静态资源和审计状态。中继切换期间现有 WebSocket 可能重连。

## 4.0.0 控制台和中继切换至 Rust

适用于已完成 3.11 数据库授权和配置目录准备的实例。先检查配置版本 11、状态版本 2、请求策略版本 1，确认自动任务空闲、HTTP 审计写入队列、旧中继发件箱与隔离区均为空。旧版待投递记录须先在原服务完成投递。保留现有 `.env`、`runtime-config/config.json`、`data/`、代理和宿主机服务。

在本地构建或下载发布镜像，核对校验值后在目标机加载。按本版 `compose.yml` 更新两个镜像引用、中继命令与健康探针，移除旧的 Node 堆参数。保留目标机网络、卷、端口、权限与资源限制。切换中继时现有 WebSocket 会短暂断开，请安排客户端重连。

```bash
docker compose config --quiet
docker compose up -d --no-build --no-deps --pull never --wait operations-console
docker compose exec -T operations-console probe console
# 确认控制台健康、任务和审计正常，再检查旧中继发件箱与隔离区。
docker compose up -d --no-build --no-deps --pull never --wait ws-audit-relay
docker compose exec -T ws-audit-relay probe relay
```

检查两个服务的 `/health`、容器重启和内存状态、Docker DNS、登录与静态资源。确认资源采样继续增长，审计投递成功且没有积压。更早版本请先按相应章节准备。

## 3.11.2 活动页与玻璃控件

从 3.11.1 升级只需更新控制台，数据库、配置和中继无需变更。确认自动任务空闲、审计发件箱和隔离区为空，核验镜像后仅替换控制台镜像引用。执行 `docker compose up -d --no-build --no-deps --pull never operations-console`。检查健康状态、静态资源、活动翻页和导航点按。需要回滚时将控制台镜像切回 3.11.1 并执行同一命令，保留现有配置和数据。

## 3.11.1 审计查询与移动端操作

从 3.11.0 升级无需修改数据库结构或配置。先备份编排并确认审计发件箱与隔离区为空，加载并核对新镜像。仅修改控制台镜像版本，执行 `docker compose up -d --no-build --no-deps --pull never operations-console`，保留中继及现有连接。核对健康状态、自动任务、审计筛选与移动导航。回滚时恢复原编排并用同一命令重建控制台。更早版本请先按下方相应版本完成升级准备。

## 3.11.0 液态玻璃与额度自动化

从 3.10.10 正式版升级，先完成[准备](#准备)中的数据库、配置目录和 Nginx 检查。备份编排，确认发件箱与隔离区均为空。先切换控制台，核对健康、自动任务和静态资源。中继运行代码及配置与当前版本一致时保留现有连接，其余情况再单独切换中继。回滚只恢复旧镜像与配套编排，不覆盖配置、数据或已执行的额度变更。

## 临期自动使用重置卡

在「设置 → 同步参数 → 周期重置」管理所有启用的受管账号。配置缺少 `reset_sync.auto_use_reset_credit` 和 `reset_sync.reset_credit_lead_minutes` 时，服务启动即按开启、提前 30 分钟执行。提前时间使用正整数分钟。若要停用，可以在启动前将开关设为 `false`，或在控制台关闭后保存。关闭保留提前分钟数。

周期重置任务复用配额读取，发现任一卡进入临期范围时，向 [Sub2API](https://github.com/Wei-Shaw/sub2api/blob/v0.2.18/backend/internal/handler/admin/openai_oauth_handler.go) 的 `POST /api/v1/admin/openai/accounts/:id/reset-quota` 申请使用一张。上游决定扣哪张，可能扣除更晚到期的卡。手动执行周期检查也会触发此规则。Sub2API 本身按用量阈值自动用卡的开关独立生效，部署前请核对两处设置。

在「活动 → 周期重置」查看记录。已知的临期边界会提前触发检查。服务停机、配额读取失败或上游没有提供有效到期时间时，无法保证及时用卡。同一账号同一触发时间只申请一次，结果不明时请核对上游用卡记录，避免重复手动消费。不要用真实扣卡来验证部署。

## 按账号余量自动再均分

系统设置 → 账号与分组，每个账号单独设置「余量自动再均分」，保存配置后生效，默认关闭。沿用容量同步周期，可在同步参数调整为更短周期；运维总览手动执行容量同步也会检查再均分。

开启后按[严格预算](../specs/003-动态容量同步.md#场景)检查。先扣预留、标准成本和各有效订阅未用周限，已分配金额更大时按已分配金额扣除。剩余部分按配置份数和有效订阅数中的较大值均分，向下取整至美分。未知用量或未完成轮次不再满足最新预算时暂停追加。保留已发额度。账号页区分估算余量和可追加金额。

新周期先停用再均分并保存，再恢复基础周限和重置原订阅的周用量。若总览提示待核对，先查上游该订阅的实际执行记录。确定已重置时选「已执行」，确定未重置时选「未执行」，下一轮才会补发。证据不足时保留待核对，切勿凭当前用量重试。

## 3.10.10 Codex WebSocket 压缩续跑

Codex 显式压缩完成后，中继用新的上游 WebSocket 发送新窗口的第一条完整请求，避免旧连接保留压缩触发状态。目标、工具结果、客户端连接和审计序号继续沿用。

从 3.10.9 升级时仅需更新 `ws-audit-relay`。升级期间现有 WebSocket 会短暂重连。上线后验证中继健康、启用目标后的长上下文压缩续跑和审计投递。回滚时恢复中继的原镜像引用，并仅重新创建中继。

## 3.10.9 Codex HTTP 续跑修复

HTTP Responses 转发前修正 Codex 桌面端会话压缩后留下的独立页面和标签页快照，保留真实工具调用及结果。现有部署将 ws-audit-relay 更新至 3.10.9 即可启用修复。更新中继期间现有 WebSocket 连接会短暂重连。保留控制台、Sub2API、数据库和现有配置。

上线后验证中继健康、含独立快照的 HTTP 会话续跑以及 WebSocket 双轮回复。回滚时恢复中继原镜像引用并单独重建中继。

## 3.10.8 主动余量再均分

按账号开启并保存后立即检查，扣除账号已用标准成本与预留，将估算余量按份数等额追加，无需等待成员用完。后续只追加新增且尚未分配的额度；本周期水位与绝对目标持久保存，重复检查、消费已发额度、关闭再开启和重启不重复发放。开始追加后，普通容量同步只更新估值，周限由分配记录维护，避免同一笔增长重复发放。

确认新周期时自动关闭并保存该账号开关；保存失败保留重置计划，重启续跑保持关闭，其他账号不受影响。

升级前已有本周期追加记录时，须根据实际已发轮次核对已分配容量水位；已发轮次或在途计划缺失有效水位时，新版会停止追加并报告原因。保留既有已发额度和轮次，不清空状态来触发重发。

仅需更新 `operations-console` 至 `3.10.8`，保留现有 `ws-audit-relay`，不重建 Sub2API 或数据库。保留 `.env`、`config.json`、`data/` 和请求策略；已开启账号会在启动后的容量检查主动追加。验收逐组周限、追加轮数及水位，重复执行容量检查确认无重复，并检查未开启账号不变。回滚只恢复编排和旧镜像，不回滚已发额度或覆盖运行状态；需要停止后续追加时关闭对应账号开关。

## 3.10.6 WebSocket 保活与设置修复

中继每 25 秒向客户端发送 WebSocket Ping；75 秒没有 Pong、输入字节进展且没有落盘暂停时，终止失联连接及对应上游并释放通道。控制帧不变成模型输入或审计正文。连接日志补充两端关闭码、用户 ID、轮数及持续时间，不记录 Key、正文或关闭原因原文。上游模型本身的长等待和断开后的内部计费排空行为仍由官方 Sub2API 控制。

请求限制相同值重复保存保留原修订、时间和操作人；只改其他用户或并发数不会打断已有会话。当前用户有效大小上限或大请求通道归属变化时，下一条输入仍以 1012 要求重连，以重新建立正确的接收与通道限制。

两项服务镜像更新至 `3.10.6`；保留用户策略和受保护配置，先更新控制台确认健康，再单独更新中继。中继重建有一次短暂重连，Sub2API 与数据库不重建。验收包含跨越两分钟空闲后原会话续跑、Ping/Pong、异常关闭释放、重复保存与其他用户修改不重连，以及原策略、发件箱和暂存目录清理。回滚只恢复编排及旧镜像。

## 3.10.5 移除固定上传名额

HTTP 网关删除固定 8 个上传计数与对应 429，不另增上传排队或隐藏名额。8 个普通请求仍在接收正文时，第 9 个可继续上传，完成后按原大小校验转发。每请求仍流式解压与背压落盘，保留磁盘空间检查、取消清理、SSE 保活和耗时日志；用户大小上限及 Ops 配置的大请求通道保留，账号限流与服务器资源上限仍然有效。

两项服务镜像同步至 `3.10.5`。升级保持 `.env`、`config.json`、`data/` 及用户请求策略，不重建 Sub2API 或数据库。先单独更新控制台并确认健康，再单独更新中继，缩短中继重连窗口。回滚只恢复编排与旧镜像，不覆盖配置或运行数据。

## 3.10.4 长请求连接修复

本次同时更新控制台与中继至 `3.10.4`，不改 Sub2API 官方镜像、账号、数据库、请求策略或容器内存。HTTP 上传计数在完整落盘校验后立即释放；模型生成与响应不会继续占上传名额。明确声明 `Accept: text/event-stream` 的 Responses 请求，在等 Sub2API 响应头时每 10 秒发送 SSE 注释，防止边缘空闲超时导致重复提交；JSON 与 compact 保留原 HTTP 状态。保活一旦提交 HTTP 200，晚到的上游 HTTP 错误会用终止 SSE `error` 事件返回，客户端必须按流事件判断是否完成。

中继每个 HTTP 请求记录 `requestId/userId/bodyBytes/authMs/uploadMs/upstreamHeadersMs/responseMs/totalMs/upstreamStatus/status/keepalive/clientDisconnected`。耗时从请求进入网关开始，不含客户端到 Nginx 的上传；不记录 Key、查询参数、正文或上游错误详情。`upstreamHeadersMs` 包含 Sub2API 向代理与模型发起请求的等待，不能直接当成模型服务商耗时。

升级前保存编排、受保护文件与策略哈希，确认发件箱没有旧格式未确认消息。仅替换两项镜像并执行 `docker compose up -d --no-build --no-deps operations-console ws-audit-relay`；中继重建会使现有连接短暂重连。验收真实 Responses HTTP/WS 完成、保活、普通错误状态、日志阶段耗时、策略原值、发件箱与暂存清理及独立采样。回滚只恢复编排和旧镜像，保留 `.env`、`config.json`、策略及业务数据。

## 资源与请求大小设置

先在宿主机按需安装 `deploy/resource-monitor/install.sh`；采样器要求 Docker cgroup v1 的 `/sys/fs/cgroup/memory/docker` 布局，每 15 秒采样并保留 7 天。Compose 将采样目录只读挂载到控制台，未安装时页面显示不可用。

运行参数控制器要求 Python 3 和 PyYAML，固定管理 `/opt/sub2api/compose.yml`；先核对实际编排目录后安装 `deploy/runtime-control/install.sh`。控制台只连接 Unix socket，不挂载 Docker socket；更改固定目录时同步审查控制器、安装脚本和 systemd ReadWritePaths，不通过 API 接受任意路径或命令。

Ops「系统设置 → 请求限制」可维护默认/用户上限（1–100 MiB）、大请求阈值和任意正整数并发，策略首次由控制台创建，后续升级保留 `data/request-limits/policy.json`。Sub2API 的 `SERVER_MAX_REQUEST_BODY_SIZE`、`GATEWAY_MAX_BODY_SIZE`、`GATEWAY_TEXT_MAX_BODY_SIZE`、`GATEWAY_OPENAI_WS_CLIENT_READ_LIMIT_BYTES` 必须设为 `104857600`，并保留正在运行的官方程序版本；它的重建会中断在途请求。中继只读挂载策略目录，先启动控制台初始化策略。审计正文阈值独立，不随用户上限改变。

首次应用 `schema.sql` 还会创建受限的 `resolve_api_key` 函数并授权审计写入角色，用于网关确认真实用户，不向网关开放全部 API Key 表。升级前须由数据库管理员检查并应用当前脚本。`data/` 归 UID/GID 1000，策略目录 0700、策略文件 0600。

## 准备

1. 复制项目目录，首次使用 `cp -n .env.example .env` 和 `mkdir -p runtime-config && cp -n config.example.json runtime-config/config.json` 创建本地配置，设置权限为 `600`；填写全部占位符。
2. `SUB2API_DOCKER_NETWORK` 指向 Sub2API 网络；`WS_RELAY_UPSTREAM_ORIGIN` 使用容器内源站，禁止公网环路。
3. 按下节准备数据库角色并应用 `server/prompt-audit/schema.sql`；运行账号不负责建库授权。
4. 按下节定义 Nginx upstream 和升级连接 map，再安装 OAuth 与审计片段，先执行 `nginx -t`。
5. 设置持久目录权限：

```bash
mkdir -p data/prompt-media data/ws-audit-outbox data/request-limits
chown -R 1000:1000 data
chown 1000:1000 runtime-config runtime-config/config.json
chmod 700 runtime-config
chmod 600 runtime-config/config.json
```

既有环境保留原 `.env`、`data/`、请求策略和有效配置。首次升级时核对后将原配置用 `cp -n config.json runtime-config/config.json` 放入新目录，避免单文件挂载阻止原子替换。为中继增加独立的 WS_RELAY_DB_USER、WS_RELAY_DB_PASSWORD，先应用新审计结构，更新两份 Nginx 片段并核对日志脱敏。新配置必须通过权限和数据库检查再切换服务。

## 数据库准备

先让 Sub2API 完成自己的数据库初始化（需要 `users`、`api_keys`、`groups`、`user_subscriptions`、`usage_logs`、`content_moderation_logs`）。使用数据库管理员通过交互式 `psql` 创建以下角色；`\password` 交互设置密码，避免将密码写入脚本。以下 SQL 仅用于首次安装，数据库名称假设为 `sub2api`：

```sql
CREATE ROLE sub2api_ops_reader LOGIN;
CREATE ROLE sub2api_ops_writer LOGIN;
CREATE ROLE sub2api_ops_relay LOGIN;
\password sub2api_ops_relay
\password sub2api_ops_reader
\password sub2api_ops_writer
GRANT CONNECT ON DATABASE sub2api TO sub2api_ops_reader, sub2api_ops_writer, sub2api_ops_relay;
GRANT USAGE ON SCHEMA public TO sub2api_ops_reader, sub2api_ops_writer;
GRANT SELECT ON public.usage_logs, public.users, public.user_subscriptions TO sub2api_ops_reader;
\i server/prompt-audit/schema.sql
```

中继角色仅能执行 `sub2api_ops.resolve_gateway_user(text)`，不授予审计表读写或 `resolve_api_key(text)` 执行权限。

从项目根目录运行 psql，以具备建 schema、函数及授权权限的管理员执行。`schema.sql` 中的审计角色固定为 `sub2api_ops_writer`，与 `.env.example` 一致；`.env` 的 `SUB2API_DB_USER` 填 `sub2api_ops_reader`。数据库地址必须能被运行 Ops 的主机或容器访问。安装审计 schema 后执行 [4.1.2 周账初始化](#412-订阅周账)，并核对 Redis 逻辑库。

## Nginx 接入

Nginx 在主机运行，控制台与 Relay 端口仅绑定回环地址。以下内容放入 Nginx 的 `http` 配置上下文，Sub2API 本地端口按实际情况调整：

```nginx
map $http_upgrade $connection_upgrade_ops {
    default upgrade;
    '' close;
}
upstream sub2api_backend { server 127.0.0.1:8081; }
upstream sub2api_ops_backend { server 127.0.0.1:3002; }
```

在已配置 TLS 的 Sub2API `server` 块中添加以下内容，`PUBLIC_ORIGIN` 填该站点 HTTPS origin。现有相同 location 需合并，不能重复声明：

```nginx
location = /ops { return 302 /ops/; }
location /ops/ {
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_pass http://sub2api_ops_backend;
}
include /etc/nginx/snippets/sub2api-oauth.conf;
include /etc/nginx/snippets/sub2api-prompt-audit.conf;
```

复制 `deploy/nginx-sub2api-oauth.conf` 到对应 snippets 路径。安装脚本将审计模板的 `__CAPTURE_SECRET__` 和 `__WS_RELAY_HOST_PORT__` 替换后写入审计片段；生成片段含秘密，仅保留在目标服务器。首次部署时先将代码和配置放至 `/opt/sub2api-ops`，复制 OAuth 片段，并设置 server / upstream。审计 include 可先写入尚未 reload 的配置；随后安装脚本会生成审计片段，执行 `nginx -t` 后再 reload。不要在片段不存在时提前 reload。默认 Ops 端口为 `3002`，更改后需同步修改 upstream。

Compose 加入现有外部 Docker 网络，`.env` 中的 `SUB2API_DOCKER_NETWORK` 必须指向 Sub2API 实际网络，且其 DNS 名称 `sub2api` 可解析；示例 `sub2api_default` 不是自动创建的网络。

## 本地构建

```bash
npm --prefix liquid-glass-react ci
npm ci
npm run typecheck
npm test
npm run build
npm run test:integration
docker buildx build --platform linux/amd64 -t sub2api-operations-console:4.0.0 --load .
docker save sub2api-operations-console:4.0.0 | gzip > sub2api-operations-console-4.0.0-amd64.tar.gz
scp sub2api-operations-console-4.0.0-amd64.tar.gz root@目标服务器:/tmp/
```

## 服务器启动

```bash
gzip -dc /tmp/sub2api-operations-console-4.0.0-amd64.tar.gz | docker load
cd /opt/sub2api-ops
sudo ./deploy/install-operations-console.sh --no-build
```

禁止 `docker build`、`docker compose build`、`docker compose up --build`。

仅升级控制台界面时，确认新旧后端文件一致，备份生产 `compose.yml`、配置与状态，加载新镜像后只更新 `operations-console` 的镜像引用，并执行：

```bash
docker compose up -d --no-build --no-deps operations-console
```

此流程保留 WebSocket 中继容器及其活跃连接。验证控制台版本、静态资源、鉴权入口、两类自动化任务、中继与 Docker DNS；`.env` 和 `config.json` 的哈希应与发布前一致。失败时恢复备份的 `compose.yml`，以同一命令切回旧镜像。

部署成功并通过控制台与 WS Relay 健康检查后，安装脚本逐个删除未被容器引用的旧 `sub2api-operations-console` 镜像，只保留版本号最高的 3 个版本；每次删除之间保留稳定间隔，并重新检查两个服务及容器内的 `sub2api` Docker DNS，任一检查失败立即停止清理。不得使用 `docker system prune` 或跨仓库清理。

## 验证

```bash
docker compose ps
curl --fail http://127.0.0.1:${OPS_HOST_PORT:-3002}/health
curl --fail http://127.0.0.1:${WS_RELAY_HOST_PORT:-3003}/health
docker compose logs --since 10m operations-console ws-audit-relay
```

再验证管理员登录、两类任务、持久化、HTTP 审计和双轮 WebSocket 审计；后者使用 `deploy/verify-ws-audit.mjs`，结束后发件箱应为空。脚本不得输出密钥。

## SSE 出口压缩与本机 Codex

`nginx-sub2api-prompt-audit.conf` 的 HTTP Responses 出口启用协商式 gzip（等级 3），保留 `proxy_buffering off`。无需修改 Sub2API 镜像；更新片段前备份现有文件，只在 `nginx -t` 成功后平滑重载。未声明 gzip 的客户端仍收到原始正文，WebSocket 仍进入现有 Relay。

不自动解压 HTTP 响应的 Codex 客户端通过本机代理接入。macOS 使用现有 Node.js 24+：

```bash
npm run test:compression
python3 deploy/install-codex-compression-proxy.py https://sub2api.example.com
curl --fail http://127.0.0.1:18086/health
```

验收后，将所选供应商的 `base_url` 改为 `http://127.0.0.1:18086/v1`，保留认证、模型及 `supports_websockets` 设置。如果配置由 CC Switch 管理，同时更新其对应供应商，避免切换时还原地址。新任务或重启客户端后读取新配置，不中断现有任务。

代理在 `~/Library/Application Support/Sub2API Compression/`，LaunchAgent 为 `com.example.sub2api.codex-compression`。只监听回环地址，上游使用经过证书校验的 HTTPS；日志只记录状态、字节数、请求编号，不记录请求正文、响应正文或凭据。SSE 响应流式解压，WS 帧保持透明；上传 zstd/gzip 在本机解压并重算长度，以便现有 HTTP 审计采集。这项部署只减少响应出口流量，不减少请求上传流量。

排查时读取 `transport.log` 与 `error.log`；`client_closed` 包括客户端主动取消和模型完成后主动断连，不能据此触发重试。压缩流完整性不代替模型完成事件检查。恢复直连时先把供应商地址改回 HTTPS 上游，再执行 `launchctl bootout gui/$(id -u)/com.example.sub2api.codex-compression`。

迁移保留 `.env`、`config.json`、`data/`，数据库随 PostgreSQL 备份。回滚先恢复 Nginx `.previous` 并重载，再停止中继；发件箱非空时不得删除。
