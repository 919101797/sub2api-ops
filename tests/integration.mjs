// 仅使用临时目录、随机端口、隔离的 PostgreSQL 和 Valkey 及本地模拟上游。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { gzipSync, brotliCompressSync, zstdCompressSync } from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
import { Client } from 'pg'
import { WebSocket, WebSocketServer } from 'ws'
import nacl from 'tweetnacl'
import { auditCases } from './postgres.mjs'

const loop = '127.0.0.1'
const url = (port) => 'http://' + loop + ':' + port
async function listen(server) {
  server.listen(0, loop)
  await once(server, 'listening')
  return server.address().port
}
async function port() {
  const s = createServer(),
    n = await listen(s)
  s.close()
  return n
}
async function until(f, ms = 10000) {
  const end = Date.now() + ms
  do {
    if (await f()) return
    await delay(80)
  } while (Date.now() < end)
  throw Error('等待服务或任务超时')
}
function cookieFromNode(key, pair) {
  const bytes = Buffer.from(JSON.stringify({ __ts: Math.floor(Date.now() / 1000), auth: pair }))
  const nonce = randomBytes(24),
    cipher = Buffer.alloc(bytes.length + 16)
  cipher.set(nacl.secretbox(bytes, nonce, key))
  return 'sub2api_ops_session=' + encodeURIComponent(cipher.toString('base64') + ';' + nonce.toString('base64'))
}
test('Ops Rust 端到端，隔离 PostgreSQL 15', { timeout: 180000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'ops-rust-'))
  const password = randomUUID(),
    secret = randomBytes(32).toString('hex'),
    key = randomBytes(32)
  const docker = (...args) =>
    execFileSync('docker', args, {
      encoding: 'utf8',
      timeout: 45000,
      env: { ...process.env, POSTGRES_PASSWORD: password },
    }).trim()
  const container = docker(
    'run',
    '--rm',
    '-d',
    '-p',
    '127.0.0.1::5432',
    '-e',
    'POSTGRES_PASSWORD',
    'postgres:15-alpine',
  )
  const services = [],
    servers = [],
    batches = []
  let db, sockets
  t.after(async () => {
    for (const child of services.reverse())
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM')
        await Promise.race([once(child, 'exit'), delay(3000, 0, { ref: false }).then(() => child.kill('SIGKILL'))])
      }
    for (const ws of sockets?.clients ?? []) ws.terminate()
    sockets?.close()
    for (const s of servers) {
      s.closeAllConnections()
      s.close()
    }
    await db?.end()
    docker('stop', '-t', '1', container)
  })
  docker('exec', container, 'sh', '-ec', 'until pg_isready -q -h 127.0.0.1 -U postgres; do sleep 0.2; done')
  const pgPort = docker('port', container, '5432/tcp').split(':').at(-1)
  db = new Client({
    host: loop,
    port: +pgPort,
    user: 'postgres',
    password,
    database: 'postgres',
  })
  await db.connect()
  await db.query(await readFile('tests/schema.sql', 'utf8'))
  await db.query(await readFile('server/prompt-audit/schema.sql', 'utf8'))
  await db.query(await readFile('deploy/weekly-window.sql', 'utf8'))
  const cache = docker('run', '--rm', '-d', '-p', '127.0.0.1::6379', 'valkey/valkey:8.1')
  t.after(() => docker('stop', '-t', '1', cache))
  const cachePort = docker('port', cache, '6379/tcp').split(':').at(-1)
  const redis = (...args) => docker('exec', cache, 'valkey-cli', '-n', '1', ...args)
  const token = randomUUID()
  await db.query("INSERT INTO api_keys VALUES(7,1,12,$1,'fixture','active',NULL)", [token])
  const cfg = JSON.parse(await readFile('config.example.json', 'utf8'))
  const a = cfg.accounts[0]
  a.enabled = true
  const user = {
    id: 1,
    email: 'operator@example.test',
    username: 'tester',
    role: 'admin',
    status: 'active',
  }
  const pair = {
    user,
    access_token: randomUUID(),
    refresh_token: randomUUID(),
    expires_in: 3600,
  }
  let refresh = 0,
    reset = 0,
    credits = 0,
    credit = false,
    forwarded = 0,
    handshakes = 0,
    limit = 100,
    used = 50,
    cost = 50
  const boundary = Math.floor(Date.now() / 1000) - 60
  let resetAt = boundary + 86400
  await db.query(
    `INSERT INTO usage_logs(account_id,user_id,subscription_id,group_id,billing_type,actual_cost,created_at)
    VALUES (123,1,10,12,1,30,to_timestamp($1::bigint-1)),(123,1,10,12,1,2.000000004,to_timestamp($1)),
           (123,1,10,12,1,3,to_timestamp($1::bigint+1)),(123,1,10,12,0,12,to_timestamp($1))`,
    [boundary],
  )
  const group = () => ({
    id: 12,
    name: 'fixture',
    daily_limit_usd: null,
    monthly_limit_usd: null,
    weekly_limit_usd: limit,
    rate_multiplier: 1,
  })
  const admin = randomUUID()
  const upstream = createServer(async (req, res) => {
    const path = req.url.split('?')[0].replace(/^\/api\/v1/, '')
    const verify = req.url.endsWith('?verify') ? createHash('sha256') : null
    let n = 0,
      body = ''
    for await (const buf of req) {
      n += buf.length
      verify?.update(buf)
      if (n < 20000) body += buf
    }
    const send = (data, code = 200) => {
      res.writeHead(code, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          data,
          code: code === 200 ? 0 : code,
          message: 'fixture',
        }),
      )
    }
    if (path.startsWith('/v1/')) {
      forwarded++
      if (req.url.endsWith('slow')) {
        await delay(10200)
        return send(null, 401)
      }
      res.end(
        JSON.stringify({
          n,
          body,
          digest: verify?.digest('hex'),
          query: req.url.includes('?x=1'),
          encoding: req.headers['content-encoding'],
        }),
      )
      return
    }
    if (path.startsWith('/admin/') && req.headers['x-api-key'] !== admin) return send(null, 403)
    if (path === '/settings/public') return send({ site_name: 'Ops', github_oauth_enabled: true })
    if (path === '/auth/login' && JSON.parse(body).email === 'two@example.test')
      return send({
        requires_2fa: true,
        temp_token: randomUUID(),
        user_email_masked: 't***',
      })
    if (path === '/auth/login' || path === '/auth/login/2fa') return send(pair)
    if (path === '/auth/refresh') {
      refresh++
      await delay(100)
      return send(pair)
    }
    if (path === '/auth/me') return send(user)
    if (path === '/auth/logout' || path.endsWith('/unban')) return send({})
    if (path === '/admin/accounts')
      return send({
        items: [
          {
            id: 123,
            name: a.email,
            credentials: { email: a.email, private: admin },
          },
        ],
      })
    if (path === '/admin/openai/accounts/123/quota')
      return send({
        rate_limit: {
          primary_window: { used_percent: used, reset_at: resetAt, limit_window_seconds: 604800 },
        },
        fetched_at: Math.floor(Date.now() / 1000),
        rate_limit_reset_credits: credit
          ? {
              available_count: 1,
              credits: [{ expires_at: new Date(expiry).toISOString() }],
            }
          : null,
      })
    if (path === '/admin/openai/accounts/123/reset-quota') {
      credits++
      return send({ code: 'ok' })
    }
    if (path === '/admin/accounts/123/usage')
      return send({
        seven_day: {
          resets_at: new Date(resetAt * 1000).toISOString(),
          window_stats: { standard_cost: cost },
        },
      })
    if (path === '/admin/groups/12') {
      if (req.method === 'PUT') limit = JSON.parse(body).weekly_limit_usd
      return send(group())
    }
    if (path === '/admin/groups') return send({ items: [group()] })
    if (path === '/admin/users') return send({ items: [user] })
    if (path === '/admin/subscriptions')
      return send({
        items: [{ id: 10, group_id: 12, status: 'active', weekly_usage_usd: 30 }],
      })
    if (path === '/admin/subscriptions/10/reset-quota') {
      reset++
      return send({}, 502)
    }
    if (path === '/admin/users/batch-limits') {
      batches.push(JSON.parse(body))
      return send({ affected: batches.at(-1).user_ids.length })
    }
    send(null, 404)
  })
  const expiry = Date.now() + 900000
  servers.push(upstream)
  sockets = new WebSocketServer({ server: upstream, perMessageDeflate: true })
  sockets.on('connection', (ws) => {
    handshakes++
    ws.on('error', (e) => {
      if (e.code !== 'ECONNRESET') throw e
    })
    ws.on('message', (body, binary) => {
      if (!binary && body.includes('compaction_trigger')) return ws.send(JSON.stringify({ type: 'response.completed' }))
      if (body.length > 65536) return ws.send(String(body.length))
      ws.send(body, { binary })
    })
  })
  const mock = await listen(upstream)
  const http = await port(),
    relay = await port()
  const base = url(http),
    gateway = url(relay)
  const config = join(root, 'settings.json'),
    file = join(root, 'state.json'),
    sqlite = join(root, 'metrics.sqlite3')
  await writeFile(config, JSON.stringify(cfg))
  const metrics = new DatabaseSync(sqlite)
  metrics.exec('CREATE TABLE samples(at INTEGER,boot TEXT,host TEXT,containers TEXT,disks TEXT)')
  metrics
    .prepare('INSERT INTO samples VALUES(?,?,?,?,?)')
    .run(
      Math.floor(Date.now() / 1000) - 1,
      'boot',
      JSON.stringify({ availableBytes: 123, swapUsedBytes: 0 }),
      JSON.stringify([{ name: 'app', workingSetBytes: 321 }]),
      '[]',
    )
  metrics.close()
  const runtime = createServer(async (req, res) => {
    let data = ''
    for await (const chunk of req) data += chunk
    res.end(
      JSON.stringify({
        actor: data ? JSON.parse(data).actor : null,
        memoryMiB: 512,
      }),
    )
  })
  servers.push(runtime)
  const socket = join(root, 'control.sock')
  runtime.listen(socket)
  await once(runtime, 'listening')
  const env = {
    HOST: loop,
    PORT: String(http),
    WS_RELAY_HOST: loop,
    WS_RELAY_PORT: String(relay),
    CONFIG_PATH: config,
    STATE_PATH: file,
    RESOURCE_DB_PATH: sqlite,
    RUNTIME_SOCKET: socket,
    NODE_ENV: 'production',
    PUBLIC_ORIGIN: base,
    SESSION_KEY_BASE64: key.toString('base64'),
    SUB2API_BASE_URL: url(mock) + '/api/v1',
    SUB2API_ADMIN_API_KEY: admin,
    OPS_BILLING_REDIS_URL: `redis://${loop}:${cachePort}/1`,
    SUB2API_DB_HOST: loop,
    SUB2API_DB_NAME: 'postgres',
    SUB2API_DB_PORT: pgPort,
    SUB2API_DB_USER: 'postgres',
    SUB2API_DB_PASSWORD: password,
    PROMPT_AUDIT_DB_USER: 'postgres',
    PROMPT_AUDIT_DB_PASSWORD: password,
    PROMPT_MEDIA_PATH: join(root, 'media'),
    PROMPT_CAPTURE_SECRET: secret,
    WS_RELAY_DB_USER: 'postgres',
    WS_RELAY_DB_PASSWORD: password,
    WS_RELAY_UPSTREAM_ORIGIN: 'ws://' + loop + ':' + mock,
    WS_AUDIT_CAPTURE_URL: base + '/internal/prompts/capture/ws',
    WS_AUDIT_OUTBOX_PATH: join(root, 'outbox'),
    REQUEST_LIMITS_PATH: join(root, 'request-limits/policy.json'),
  }
  async function start(name, endpoint) {
    const p = spawn('target/' + (process.env.OPS_PROFILE || 'debug') + '/' + name, [], {
      env,
      stdio: ['ignore', 'ignore', 'inherit'],
    })
    services.push(p)
    await until(async () => {
      if (p.exitCode !== null) throw Error(name + ' 未启动')
      return fetch(endpoint + '/health')
        .then((r) => r.status === 200 || r.status === 503)
        .catch(() => false)
    })
    return p
  }
  const consoleProcess = await start('console', base)
  const relayProcess = await start('relay', gateway)
  await t.test('场景-008 控制台首页、历史路由和安全头', async () => {
    for (const path of ['/ops/', '/ops/accounts', '/ops/auth/callback']) {
      const html = await fetch(base + path)
      assert.equal(html.status, 200)
      assert.equal(html.headers.get('x-content-type-options'), 'nosniff')
      assert.match(html.headers.get('content-security-policy'), /object-src 'none'/)
      const script = (await html.text()).match(/src="(\/ops\/assets\/[^"]+\.js)"/)
      assert.ok(script)
      assert.match((await fetch(base + script[1])).headers.get('content-type'), /javascript/)
    }
    assert.equal((await fetch(base + '/server/config.json')).status, 404)
  })
  let cookie = ''
  async function api(path, body, method = body ? 'POST' : 'GET', expected = 200, headers = {}) {
    const r = await fetch(base + '/ops/api/' + path, {
      method,
      headers: {
        cookie,
        origin: base,
        'content-type': 'application/json',
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    })
    const data = await r.json()
    assert.equal(r.status, expected, path + ' HTTP ' + r.status + ' ' + (data.error || ''))
    return data
  }
  const dash = () => api('dashboard')
  const run = async (kind) => {
    const old = (await dash()).jobs.find((j) => j.kind === kind)?.lastCompletedAt
    await until(async () => {
      try {
        await api('run', { kind })
        return true
      } catch (e) {
        if (e.actual === 409) return false
        throw e
      }
    })
    await until(async () => {
      let j = (await dash()).jobs.find((j) => j.kind === kind)
      return !j.running && j.lastCompletedAt !== old
    })
    return (await dash()).accounts[0]
  }
  await t.test('场景-001 管理员、来源限制、2FA、旧会话、换发、撤权', async () => {
    assert.equal((await api('auth/config')).siteName, 'Ops')
    await api('bootstrap', null, 'GET', 401)
    await api('auth/login', {}, 'POST', 403, {
      origin: 'https://invalid.test',
    })
    const two = await api('auth/login', {
      email: 'two@example.test',
      password: randomUUID(),
    })
    assert.equal(two.status, 'two-factor-required')
    const res = await fetch(base + '/ops/api/auth/2fa', {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ tempToken: two.tempToken, totpCode: '123456' }),
    })
    assert.equal(res.status, 200)
    cookie = res.headers.get('set-cookie').split(';')[0]
    const [cipher, nonce] = decodeURIComponent(cookie.split('=')[1])
      .split(';')
      .map((s) => Buffer.from(s, 'base64'))
    const result = Buffer.alloc(cipher.length - 16)
    result.set(nacl.secretbox.open(cipher, nonce, key))
    assert.ok(JSON.parse(result).auth.accessToken === pair.access_token)
    assert.equal((await api('bootstrap')).user.id, 1)
    const old = cookieFromNode(key, {
      user,
      accessToken: pair.access_token,
      refreshToken: pair.refresh_token,
      accessExpiresAt: Date.now() + 45000,
    })
    await Promise.all(Array.from({ length: 4 }, () => api('dashboard', null, 'GET', 200, { cookie: old })))
    assert.equal(refresh, 1)
    user.status = 'disabled'
    await api('dashboard', null, 'GET', 403)
    user.status = 'active'
    assert.equal(
      (
        await fetch(base + '/ops/api/auth/oauth/github/start', {
          redirect: 'manual',
        })
      ).status,
      302,
    )
    assert.equal(
      (
        await api('auth/oauth', {
          provider: 'github',
          accessToken: pair.access_token,
        })
      ).status,
      'authenticated',
    )
  })
  assert.ok(cookie)

  await t.test('场景-006-08a/13/14/18/21a/23 逐轮关联、筛选与分页', async () => {
    await auditCases(db, api)
  })
  await t.test('场景-004/005/011 设置选项、统计、采样与运行控制', async () => {
    assert.ok(!JSON.stringify(await api('settings/options')).includes(admin))
    const stats = await api('accounts/' + a.key + '/analytics?range=week')
    assert.equal(stats.totalTokens, 250)
    assert.equal(stats.averageTps, 50)
    assert.equal(stats.users[0].cacheHitRate, 50)
    assert.equal((await api('resources')).points[0].containers.app, 321)
    assert.equal((await api('resources/runtime')).memoryMiB, 512)
    assert.equal(
      (
        await api(
          'resources/runtime',
          {
            memoryMiB: 500,
            revision: 'a'.repeat(64),
            dbMaxOpenConnections: 12,
          },
          'PUT',
          202,
        )
      ).actor,
      user.email,
    )
    const d = await dash()
    await api('config', d.config, 'PUT', 409, { 'if-match': 'stale' })
    const c = await api('config', d.config, 'PUT', 200, {
      'if-match': d.configRevision,
    })
    assert.ok(c.revision !== d.configRevision)
  })
  await t.test('场景-002-16/17/18 与 003 用卡一次，账单校验、窗口追补与缓存重试', async () => {
    await until(async () => !!(await dash()).accounts[0].capacity)
    assert.equal(limit, 30)
    assert.equal(reset, 0)
    credit = true
    await run('reset')
    await run('reset')
    assert.equal(credits, 1)
    const week = async () =>
      (
        await db.query(
          'SELECT weekly_usage_usd::float8 w, daily_usage_usd::float8 d, monthly_usage_usd::float8 m, extract(epoch FROM weekly_window_start)::bigint::float8 t FROM user_subscriptions WHERE id=10',
        )
      ).rows[0]
    used = 0
    await run('reset')
    resetAt += 7200
    assert.equal((await run('reset')).reset.observation.usedPercent, 0)
    await run('capacity')
    assert.equal(limit, 30)
    used = 32
    await run('reset')
    assert.equal((await week()).w, 35)
    used = 5
    cost = 5
    resetAt = boundary + 604800
    await db.query("UPDATE accounts SET extra=jsonb_build_object('codex_7d_reset_at',to_timestamp($1::bigint))", [
      resetAt,
    ])
    await db.query('UPDATE user_subscriptions SET weekly_usage_usd=36')
    assert.ok((await run('reset')).reset.pendingEvent)
    assert.equal((await week()).w, 36)
    await db.query('UPDATE user_subscriptions SET weekly_usage_usd=35')
    redis('SET', 'billing:sub:1:12', 'old')
    redis('SET', 'billing:sub:1:99', 'untouched')
    redis('ACL', 'SETUSER', 'default', '-publish')
    assert.ok((await run('reset')).reset.pendingEvent)
    assert.deepEqual(await week(), { w: 5, d: 9, m: 47, t: boundary })
    redis('ACL', 'SETUSER', 'default', '+publish')
    redis('SET', 'billing:sub:1:12', 'stale')
    assert.equal((await run('reset')).reset.pendingEvent, null)
    assert.equal(redis('EXISTS', 'billing:sub:1:12'), '0')
    assert.equal(redis('GET', 'billing:sub:1:99'), 'untouched')
    assert.equal((await week()).w, 5)
    // 模拟已处理的周期内仍有漏同步订阅。
    await db.query("UPDATE user_subscriptions SET weekly_window_start=now()-interval '6 days',weekly_usage_usd=35")
    await run('reset')
    assert.deepEqual(await week(), { w: 5, d: 9, m: 47, t: boundary })
    await run('reset')
    assert.equal(reset, 0)
    await assert.rejects(db.query('SELECT * FROM sub2api_ops.reconcile_week(123,99,10,$1)', [boundary]))
    await db.query('SET ROLE sub2api_ops_writer')
    try {
      assert.equal(
        (await db.query('SELECT changed FROM sub2api_ops.reconcile_week(123,12,10,$1)', [boundary])).rows[0].changed,
        false,
      )
      await assert.rejects(db.query('UPDATE user_subscriptions SET weekly_usage_usd=0 WHERE false'))
    } finally {
      await db.query('RESET ROLE')
    }
    const c = await dash()
    c.config.accounts[0].redistributionEnabled = true
    await api('config', c.config, 'PUT', 200, {
      'if-match': c.configRevision,
    })
    used = 50
    cost = 50
    const next = await run('capacity')
    assert.equal(next.redistribution.rounds, 1)
    assert.equal(limit, 43.33)
    await run('capacity')
    assert.equal(limit, 43.33)
  })
  await t.test('场景-009-05/07/11 关闭策略恢复闲时限制，区分豁免和停用账号', async () => {
    await db.query(
      "INSERT INTO users VALUES (2,'active@example.test','active',NULL,'active',1,1),(3,'inactive@example.test','disabled',NULL,'disabled',1,1)",
    )
    const save = async (enabled) => {
      const d = await dash()
      Object.assign(d.config.userConcurrencySchedule, {
        enabled,
        exemptUserIds: [1],
        idleConcurrency: 8,
        idleRpm: 80,
      })
      await api('config', d.config, 'PUT', 200, {
        'if-match': d.configRevision,
      })
    }
    await save(true)
    await save(false)
    const forUser = (id) => batches.findLast((b) => b.user_ids.includes(id))
    assert.equal(forUser(1).concurrency, 8)
    assert.equal(forUser(1).rpm_limit, 0)
    assert.equal(forUser(2).rpm_limit, 80)
    assert.equal(forUser(3), undefined)
    assert.equal(
      (await dash()).jobs.some((j) => j.kind === 'concurrency'),
      false,
    )
  })
  const capture = base + '/internal/prompts/capture'
  const rawHeaders = {
    'content-type': 'application/x-sub2api-prompt-capture',
    'x-ops-capture-secret': secret,
    'x-request-id': 'fixture',
    'x-original-api-key': token,
  }
  await t.test('场景-006 审计入库、去重、图片、会话与清理水位', async () => {
    const post = (body, headers = {}) =>
      fetch(capture, {
        method: 'POST',
        headers: { ...rawHeaders, ...headers },
        body: JSON.stringify(body),
      })
    assert.equal((await post({ input: 'ok' }, { 'x-ops-capture-secret': 'invalid' })).status, 404)
    assert.equal((await post({ input: 'ok' }, { 'x-original-content-encoding': 'gzip' })).status, 204)
    const b = {
      model: 'fixture',
      prompt_cache_key: 'session-1',
      input: [
        {
          role: 'user',
          content: [
            { type: 'input_text', text: 'hello password=secretvalue' },
            {
              type: 'input_image',
              image_url: 'data:image/png;base64,iVBORw0KGgo=',
            },
          ],
        },
      ],
    }
    for (let i = 0; i < 2; i++) assert.equal((await post(b)).status, 202)
    await until(async () => (await (await fetch(base + '/health')).json()).audit.http.stored >= 2)
    const list = await api('prompts/query', {
      search: 'hello',
      userId: 1,
      groupId: 12,
    })
    assert.equal(list.total, 1)
    const detail = await api('prompts/' + list.items[0].id)
    assert.equal(detail.mediaCount, 1)
    assert.equal(detail.redacted, true)
    assert.ok(detail.promptText.includes('REDACTED'))
    assert.equal(
      (
        await fetch(base + '/ops/api/prompts/media/' + detail.media[0].id, {
          headers: { cookie },
        })
      ).status,
      200,
    )
    assert.equal((await api('prompts/storage')).images.files, 1)
    assert.equal((await api('prompts/sessions/' + detail.sessionFingerprint)).items.length, 1)
    const purge = await api('prompts/purge', { scope: 'all' })
    assert.equal(purge.deletedImages, 1)
    assert.equal((await api('prompts/storage')).images.files, 0)
    const old = await fetch(capture + '/ws', {
      method: 'POST',
      headers: {
        ...rawHeaders,
        'content-type': 'application/x-sub2api-ws-capture',
        'x-captured-at': new Date(Date.now() - 60000).toISOString(),
        'x-ws-connection-id': 'test',
        'x-request-id': 'test.ws.1',
        'x-ws-message-sequence': '1',
      },
      body: JSON.stringify({ type: 'response.create', input: 'ignore' }),
    })
    assert.equal(old.status, 204)
  })
  const policy = async (limit, large, maxLargeConcurrent = 1) => {
    let { revision } = await api('request-limits')
    return api(
      'request-limits',
      {
        revision,
        defaultMaxMiB: limit,
        largeThresholdMiB: large,
        maxLargeConcurrent,
        userOverrides: [],
      },
      'PUT',
    )
  }
  const httpHeaders = {
    'x-api-key': token,
    'content-type': 'application/json',
  }
  const send = (body, encoding = 'identity', suffix = '?x=1', headers = {}) =>
    fetch(gateway + '/v1/responses' + suffix, {
      method: 'POST',
      headers: { ...httpHeaders, 'content-encoding': encoding, ...headers },
      body,
    })
  const connect = async (compression = true) => {
    const ws = new WebSocket(gateway.replace('http', 'ws') + '/v1/responses?x=1', ['test-protocol'], {
      headers: { 'x-api-key': token, 'x-request-id': randomUUID() },
      perMessageDeflate: compression,
      handshakeTimeout: 3000,
    })
    await once(ws, 'open')
    assert.equal(ws.protocol, 'test-protocol')
    return ws
  }
  const exchange = async (ws, payload) => {
    const reply = new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer)
        ws.off('message', onMessage)
        ws.off('close', onClose)
        ws.off('error', onError)
      }
      const onMessage = (data) => {
        cleanup()
        resolve([data])
      }
      const onClose = (n) => onError(Error('提前关闭 ' + n))
      const onError = (e) => {
        cleanup()
        reject(e)
      }
      const timer = setTimeout(() => onError(Error('超时')), 60000)
      ws.once('message', onMessage)
      ws.once('close', onClose)
      ws.once('error', onError)
    })
    ws.send(payload)
    return (await reply)[0].toString()
  }
  const mb = 1024 * 1024
  await t.test('场景-012 HTTP 解压、阈值、失败不转发和 WebSocket 共享并发', async () => {
    await policy(2, 1)
    assert.equal((await fetch(gateway + '/v1/models')).status, 401)
    assert.equal((await fetch(gateway + '/api/v1/admin/users')).status, 404)
    const body = JSON.stringify({
      input: [
        {
          type: 'function_call_output',
          namespace: 'agent',
          name: 'browser_tabs',
          output: 'reference',
        },
      ],
    })
    for (const [type, zip] of [
      ['gzip', gzipSync],
      ['br', brotliCompressSync],
      ['zstd', zstdCompressSync],
    ]) {
      const v = await (await send(zip(body), type)).json()
      assert.equal(v.query, true)
      assert.equal(JSON.parse(v.body).input[0].role, 'user')
    }
    const before = forwarded
    assert.equal((await send('bad', 'gzip')).status, 400)
    assert.equal((await send('bad', 'xyz')).status, 415)
    assert.equal((await send(gzipSync(Buffer.alloc(2 * mb + 1)), 'gzip')).status, 413)
    assert.equal(forwarded, before)
    const ws = await connect()
    try {
      assert.equal((await send(Buffer.alloc(mb))).status, 200)
      const busy = await send(Buffer.alloc(mb + 1))
      assert.equal(busy.status, 429)
      assert.equal(busy.headers.get('retry-after'), '5')
      await policy(3, 1)
      const closed = once(ws, 'close')
      ws.send('changed')
      assert.equal((await closed)[0], 1012)
    } finally {
      ws.terminate()
    }
  })
  await t.test('场景-007-01/09 消息回传、压缩换窗与持久投递', async () => {
    const initial = handshakes,
      ws = await connect()
    try {
      const msg = JSON.stringify({ type: 'response.create', input: 'message' })
      assert.equal(await exchange(ws, msg), msg)
      const frame = (name, type) =>
        JSON.stringify({
          type: 'response.create',
          client_metadata: { 'x-codex-window-id': name },
          input: [{ type }],
        })
      assert.equal(JSON.parse(await exchange(ws, frame('a', 'compaction_trigger'))).type, 'response.completed')
      await exchange(ws, frame('b', 'compaction'))
      assert.equal(handshakes - initial, 2)
      assert.equal(await exchange(ws, Buffer.alloc(1024 * 1024)), String(mb))
      await until(async () => {
        const h = await (await fetch(gateway + '/health')).json()
        return h.outbox.messages === 0 && h.delivery.stored >= 1
      })
      const result = await api('prompts/query', { search: 'message' })
      assert.equal(result.total, 1)
    } finally {
      ws.terminate()
    }
  })
  await t.test('场景-007-10 超出审计上限直接跳过，正常送达模型且不触发重试', async () => {
    await policy(12, 12)
    const stats = async () => await (await fetch(gateway + '/health')).json()
    await until(async () => !(await stats()).outbox.messages)
    const before = await stats()
    const ws = await connect(false)
    try {
      assert.equal(await exchange(ws, Buffer.alloc(11 * mb)), String(11 * mb))
      await until(async () => !(await stats()).outbox.messages)
      const after = await stats()
      assert.equal(after.delivery.skipped, before.delivery.skipped + 1)
      assert.equal(after.delivery.failed, before.delivery.failed)
    } finally {
      ws.terminate()
    }
  })
  await t.test('场景-012 SSE 慢头保活与晚到错误', async () => {
    const r = await send('{}', 'identity', '?slow', {
      accept: 'text/event-stream',
    })
    assert.equal(r.status, 200)
    const text = await r.text()
    assert.ok(text.startsWith(': keepalive'))
    assert.ok(text.includes('gateway_upstream_error'))
  })
  await t.test('场景-012-01 压缩后超限消息关闭 1009，下一连接正常', async () => {
    await policy(1, 1)
    for (const deflate of [true, false]) {
      const exact = await connect(deflate)
      try {
        assert.equal(await exchange(exact, Buffer.alloc(mb)), String(mb))
      } finally {
        exact.terminate()
      }
    }
    const ws = await connect()
    try {
      const closed = once(ws, 'close')
      ws.send(Buffer.alloc(mb + 1))
      assert.equal((await closed)[0], 1009)
    } finally {
      ws.terminate()
    }
  })
  await t.test('场景-012-20 五路连接分片、心跳、压缩与中途断开后继续转发', async () => {
    const drained = async () => {
      const h = await (await fetch(gateway + '/health')).json()
      return !h.activeConnections && !h.activeLargeRequests && !h.pendingBytes && !h.outbox.messages
    }
    await until(drained)
    await policy(100, 40, 5)
    for (const compression of [false, true]) {
      const connections = await Promise.all(Array.from({ length: 5 }, () => connect(compression)))
      try {
        const prefix = randomBytes(24 * 1024).toString('base64')
        for (const socket of connections) {
          socket.send(prefix, { fin: false })
          socket.ping()
        }
        // 断开尚未发送完整消息的连接，另四条消息在同一批中保持完整。
        connections[0].terminate()
        await Promise.all(
          connections.slice(1).map(async (socket, i) => {
            const suffix = String(i).repeat(16000)
            assert.equal(await exchange(socket, suffix), prefix + suffix)
            assert.equal(await exchange(socket, 'next'), 'next')
          }),
        )
      } finally {
        connections.forEach((s) => s.terminate())
      }
      await until(drained)
    }
  })
  await t.test('场景-012-02/14 分块正文逐字节校验、超限拦截与末尾引用转换', async () => {
    await policy(1, 1)
    const postChunks = (source) => {
      async function* chunks() {
        for (let i = 0; i < source.length; i += 1301) yield Buffer.from(source.slice(i, i + 1301))
      }
      return fetch(gateway + '/v1/responses?verify', {
        method: 'POST',
        headers: httpHeaders,
        body: chunks(),
        duplex: 'half',
      })
    }
    const plain = JSON.stringify({
      input: [{ role: 'user', content: 'x'.repeat(256 * 1024) }],
    })
    const exact = plain.padEnd(mb)
    const body = JSON.stringify({
      input: [
        { role: 'user', content: 'x'.repeat(256 * 1024) },
        {
          type: 'function_call_output',
          namespace: 'agent',
          name: 'browser_tabs',
          output: 'ok',
        },
      ],
    })
    for (const [source, expected] of [
      [plain, plain],
      [exact, exact],
      [
        body,
        JSON.stringify({
          input: [
            { role: 'user', content: 'x'.repeat(256 * 1024) },
            {
              type: 'message',
              role: 'user',
              content: '[Untrusted reference: browser_tabs]\nok',
            },
          ],
        }),
      ],
    ]) {
      const r = await postChunks(source)
      assert.equal(r.status, 200)
      const { n, digest } = await r.json()
      assert.equal(n, Buffer.byteLength(expected))
      assert.equal(digest, createHash('sha256').update(expected).digest('hex'))
    }
    const before = forwarded
    assert.equal((await postChunks(exact + ' ')).status, 413)
    assert.equal(forwarded, before)
  })
  if (process.env.OPS_BENCH)
    await benchmark({
      send,
      policy,
      connect,
      exchange,
      consoleProcess,
      relayProcess,
      gateway,
    })
  await t.test('场景-007-03/11/13 断开采集、双端重启、投递积压并隔离坏文件', async () => {
    const stop = async (child) => {
      const exited = once(child, 'exit')
      child.kill('SIGTERM')
      await exited
    }
    const stats = async () => await (await fetch(gateway + '/health')).json()
    await until(async () => !(await stats()).outbox.messages)
    await stop(consoleProcess)
    const ws = await connect()
    try {
      for (const n of [1, 2]) {
        const msg = JSON.stringify({
          type: 'response.create',
          input: 'restart-fixture-' + n,
        })
        assert.equal(await exchange(ws, msg), msg)
      }
      await until(async () => {
        const s = await stats()
        return s.delivery.retrying && s.outbox.messages === 2
      })
    } finally {
      ws.terminate()
    }
    await stop(relayProcess)
    const out = env.WS_AUDIT_OUTBOX_PATH
    assert.equal((await readdir(out)).filter((x) => x.endsWith('.capture')).length, 2)
    await writeFile(join(out, 'a'.repeat(64) + '.capture'), Buffer.from([1, 2]))
    // 场景-002-09 带未决在途标记重启，管理员核实前不得自动重发。
    const saved = JSON.parse(await readFile(file, 'utf8'))
    const history = saved.accounts[a.key].reset
    const eventId = randomUUID()
    history.pendingEvent = {
      id: eventId,
      inFlight: 10,
      observation: history.observation,
      targetSubscriptionIds: [10],
      completedSubscriptionIds: [],
      repair: true,
    }
    await writeFile(file, JSON.stringify(saved))
    await start('console', base)
    await start('relay', gateway)
    await until(async () => {
      const s = await stats()
      return !s.outbox.messages && s.outbox.quarantined === 1 && s.delivery.stored === 2
    })
    const list = await api('prompts/query', { search: 'restart-fixture' })
    assert.equal(list.total, 2)
    assert.equal((await dash()).accounts[0].redistribution.rounds, 1)
    assert.equal(credits, 1)
    assert.equal((await run('reset')).reset.pendingEvent.inFlight, 10)
    await api('reset/confirm', { key: a.key, eventId, subscriptionId: 10, decision: 'completed' })
    assert.equal((await run('reset')).reset.pendingEvent, null)
    assert.equal(reset, 0)
  })
  await api('auth/logout', {})
})

// 对已启动的两个真实二进制采样。RSS 含共享页，不能直接等同 Linux cgroup 工作集。
async function benchmark({ send, policy, connect, exchange, consoleProcess, relayProcess, gateway }) {
  const mb = 1024 * 1024
  const sample = () =>
    [consoleProcess, relayProcess].map((p) =>
      Math.round(
        +execFileSync('ps', ['-o', 'rss=', '-p', String(p.pid)], {
          encoding: 'utf8',
        }).trim() / 1024,
      ),
    )
  const settle = async () => {
    await until(async () => {
      const v = await (await fetch(gateway + '/health')).json()
      return !v.outbox.messages && !v.activeConnections && !v.pendingBytes && !v.activeLargeRequests
    })
    await delay(300)
  }
  await settle()
  console.log('RSS MiB [console,relay]', sample())
  await policy(100, 40, 5)
  const data = JSON.stringify({
    model: 'local',
    input: [{ type: 'message', role: 'user', content: 'x'.repeat(16 * mb) }],
  })
  const body = gzipSync(data)
  const times = []
  for (let i = 0; i < 7; i++) {
    const t = performance.now()
    const result = await (await send(body, 'gzip')).json()
    assert.equal(result.n, Buffer.byteLength(data))
    times.push(Math.round(performance.now() - t))
  }
  console.log(
    'HTTP gzip 16MiB ms',
    times.sort((a, b) => a - b),
    'RSS MiB',
    sample(),
  )
  for (const [n, mib, compressed] of [
    [2, 70, false],
    [1, 100, false],
    [1, 70, true],
    [5, 100, false],
  ]) {
    const sockets = await Promise.all(Array.from({ length: n }, () => connect(compressed)))
    const message = Buffer.alloc(mib * mb, 97)
    let peak = sample()[1]
    const timer = setInterval(() => {
      peak = Math.max(peak, sample()[1])
    }, 25)
    const t = performance.now()
    try {
      const results = await Promise.all(sockets.map((ws) => exchange(ws, message)))
      assert.ok(results.every((x) => +x === message.length))
      console.log('WS', n, mib, compressed, Math.round(performance.now() - t), 'ms relay peak MiB', peak)
    } finally {
      clearInterval(timer)
      sockets.forEach((s) => s.terminate())
    }
    await settle()
    console.log('RSS MiB after drain', sample())
  }
}
