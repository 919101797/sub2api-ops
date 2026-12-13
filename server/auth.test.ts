// @vitest-environment node

import Fastify, { type FastifyRequest } from 'fastify'
import secureSession from '@fastify/secure-session'
import { describe, expect, it, vi } from 'vitest'

import { AuthService, sessionOptions } from './auth.js'
import { Sub2ApiClient, Sub2ApiError, type UpstreamUser } from './sub2api-client.js'
import { StateStore } from './store.js'

function requestWithSession() {
  const set = vi.fn()
  return {
    request: { session: { set, options: vi.fn() } } as unknown as FastifyRequest,
    set,
  }
}

function serviceFor(user: UpstreamUser) {
  const currentUser = vi.fn(async () => user)
  const addEvent = vi.fn(async () => undefined)
  const client = { currentUser } as unknown as Sub2ApiClient
  const store = { addEvent } as unknown as StateStore
  return { service: new AuthService(client, store), currentUser, addEvent }
}

const tokenInput = {
  provider: 'github' as const,
  accessToken: 'access-token-with-enough-length',
  refreshToken: 'refresh-token-with-enough-length',
  expiresIn: 3_600,
}

describe('管理员二次验证与凭据轮换', () => {
  const admin: UpstreamUser = {
    id: 7, email: 'admin@example.test', username: 'admin', role: 'admin', status: 'active', concurrency: 5, rpm_limit: 0,
  }

  function fixture() {
    const client = new Sub2ApiClient('http://example.test', 'test-key', 1000)
    const addEvent = vi.fn()
    const service = new AuthService(client, { addEvent } as unknown as StateStore)
    return { client, addEvent, service }
  }

  it('场景-001-06：完成二次验证前不创建会话或记录登录成功', async () => {
    const { request, set } = requestWithSession()
    const { client, addEvent, service } = fixture()
    vi.spyOn(client, 'login').mockResolvedValue({ requires_2fa: true, temp_token: 'challenge', user_email_masked: 'a***@example.test' })
    const verify = vi.spyOn(client, 'login2fa').mockResolvedValue({ user: admin, token_type: 'Bearer', access_token: 'issued' })
    await expect(service.login(request, { email: admin.email, password: 'test-password' })).resolves.toEqual({
      status: 'two-factor-required', tempToken: 'challenge', maskedEmail: 'a***@example.test',
    })
    expect(set).not.toHaveBeenCalled()
    expect(addEvent).not.toHaveBeenCalled()
    await expect(service.login2fa(request, { tempToken: 'challenge', totpCode: '123456' })).resolves.toMatchObject({
      status: 'authenticated', user: { id: admin.id },
    })
    expect(verify).toHaveBeenCalledWith({ temp_token: 'challenge', totp_code: '123456' })
    expect(set).toHaveBeenCalledWith('auth', expect.objectContaining({ accessToken: 'issued' }))
    expect(addEvent).toHaveBeenCalledOnce()
  })

  it('场景-001-07：剩余两分钟时先刷新再使用新凭据核对身份', async () => {
    const { client, service } = fixture()
    const refresh = vi.spyOn(client, 'refresh').mockResolvedValue({
      token_type: 'Bearer', access_token: 'next', refresh_token: 'rotated', expires_in: 3600,
    })
    const check = vi.spyOn(client, 'currentUser').mockResolvedValue(admin)
    const session = { get: () => ({ accessToken: 'old', refreshToken: 'refresh', accessExpiresAt: Date.now() + 120_000 }), set: vi.fn(), options: vi.fn() }
    await expect(service.accessToken({ session } as never)).resolves.toBe('next')
    expect(refresh).toHaveBeenCalledWith('refresh')
    expect(check).toHaveBeenCalledExactlyOnceWith('next')
    expect(session.set).toHaveBeenLastCalledWith('auth', expect.objectContaining({
      accessToken: 'next', refreshToken: 'rotated', user: expect.objectContaining({ id: admin.id, role: 'admin' }),
    }))
  })

  it('场景-001-14、16：按凭据设置 Cookie 期限，普通响应不覆盖凭据，换发重算 30 天', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const app = Fastify()
    const { service, client } = fixture()
    const day = 86_400
    const start = Date.now()
    const options = sessionOptions({ SESSION_KEY_BASE64: Buffer.alloc(32, 3).toString('base64'), COOKIE_PATH: '/ops', COOKIE_SECURE: true })
    const refresh = vi.spyOn(client, 'refresh').mockResolvedValue({
      access_token: 'new', refresh_token: 'new-refresh', expires_in: day, token_type: 'Bearer',
    })
    vi.spyOn(client, 'currentUser').mockResolvedValue(admin)
    try {
      await app.register(secureSession, options)
      app.post('/ops/login', request => service.loginOAuth(request, { ...tokenInput, expiresIn: day }))
      app.post('/ops/short', request => service.loginOAuth(request, {
        provider: 'github', accessToken: tokenInput.accessToken, expiresIn: 300,
      }))
      app.post('/ops/unknown', request => service.loginOAuth(request, {
        provider: 'github', accessToken: tokenInput.accessToken,
      }))
      app.get('/ops/me', { preHandler: service.requireAdmin.bind(service) }, async request => service.sessionUser(request))
      const short = await app.inject({ method: 'POST', url: '/ops/short' })
      expect(short.headers['set-cookie']).toContain('Max-Age=300;')
      const unknown = await app.inject({ method: 'POST', url: '/ops/unknown' })
      expect(unknown.headers['set-cookie']).toContain('HttpOnly')
      expect(unknown.headers['set-cookie']).not.toContain('Max-Age')
      const login = await app.inject({ method: 'POST', url: '/ops/login' })
      const header = String(login.headers['set-cookie'])
      for (const part of ['Max-Age=2592000', 'Path=/ops', 'HttpOnly', 'Secure', 'SameSite=Strict']) expect(header).toContain(part)
      expect(header).not.toContain(tokenInput.refreshToken)
      const me = (cookie: string) => app.inject({ url: '/ops/me', headers: { cookie: cookie.split(';')[0]! } })
      vi.setSystemTime(start + 13 * 3600_000)
      const normal = await me(header)
      expect(normal.statusCode).toBe(200)
      expect(normal.headers['set-cookie']).toBeUndefined()
      expect(refresh).not.toHaveBeenCalled()
      vi.setSystemTime(start + 29 * day * 1000)
      const rotated = await me(header)
      expect(rotated.statusCode).toBe(200)
      const renewed = String(rotated.headers['set-cookie'])
      expect(renewed).toContain('Max-Age=2592000')
      expect(refresh).toHaveBeenCalledExactlyOnceWith(tokenInput.refreshToken)
      vi.setSystemTime(start + 31 * day * 1000)
      expect((await me(header)).statusCode).toBe(401)
      expect((await me(renewed)).statusCode).toBe(200)
      expect(refresh).toHaveBeenLastCalledWith('new-refresh')
    } finally {
      vi.useRealTimers()
      await app.close()
    }
  })

  it('场景-001-15：即使第二个 401 返回得晚，同一批请求也只轮换一次', async () => {
    const { client, service } = fixture()
    const refresh = vi.spyOn(client, 'refresh').mockResolvedValue({
      access_token: 'new', refresh_token: 'new-refresh', expires_in: 3600, token_type: 'Bearer',
    })
    const unauthorized = new Sub2ApiError('过期', 401)
    const late = Promise.withResolvers<UpstreamUser>()
    const me = vi.spyOn(client, 'currentUser').mockRejectedValueOnce(unauthorized).mockReturnValueOnce(late.promise).mockResolvedValue(admin)
    const requests = [1, 2].map(() => ({
      session: { get: () => ({ accessToken: 'old', refreshToken: 'same', user: admin }), set: vi.fn(), options: vi.fn() },
    }))
    const [first, second] = requests.map(request => service.accessToken(request as never))
    await expect(first).resolves.toBe('new')
    late.reject(unauthorized)
    await expect(second).resolves.toBe('new')
    expect(refresh).toHaveBeenCalledExactlyOnceWith('same')
    expect(me.mock.calls.flat()).toEqual(['old', 'old', 'new', 'new'])
    for (const request of requests) expect(request.session.set).toHaveBeenCalledWith('auth', expect.objectContaining({ refreshToken: 'new-refresh' }))
  })

  it('场景-001-15：不同会话分别轮换，临时失败可重试，新令牌仍被拒时停止', async () => {
    const { client, service } = fixture()
    const refresh = vi.spyOn(client, 'refresh').mockRejectedValueOnce(new Sub2ApiError('不可用', 503))
      .mockImplementation(async key => ({ access_token: 'access-' + key, refresh_token: 'next-' + key, expires_in: 3600, token_type: 'Bearer' }))
    const me = vi.spyOn(client, 'currentUser').mockResolvedValue(admin)
    const request = (key: string) => ({ session: { get: () => ({ user: admin, accessToken: 'old', refreshToken: key, accessExpiresAt: Date.now() }), set: vi.fn(), options: vi.fn(), delete: vi.fn() } })
    const run = (key: string) => service.accessToken(request(key) as never)
    await expect(run('a')).rejects.toMatchObject({ status: 503 })
    await expect(Promise.all([run('a'), run('a'), run('b')])).resolves.toEqual(['access-a', 'access-a', 'access-b'])
    expect(refresh.mock.calls.flat()).toEqual(['a', 'a', 'b'])
    me.mockRejectedValue(new Sub2ApiError('拒绝', 401))
    const stale = request('expired')
    const reply = { code: vi.fn().mockReturnThis(), send: vi.fn() }
    await service.requireAdmin(stale as never, reply as never)
    expect(reply.code).toHaveBeenCalledWith(401)
    expect(stale.session.delete).toHaveBeenCalledOnce()
    expect(refresh).toHaveBeenCalledTimes(4)
  })

  it('场景-001-05：成功换发后复核暂时失败，恢复时使用新凭据', async () => {
    const { client, service } = fixture()
    const refresh = vi.spyOn(client, 'refresh').mockResolvedValue({
      access_token: 'new', refresh_token: 'next', expires_in: 3600, token_type: 'Bearer',
    })
    const current = vi.spyOn(client, 'currentUser')
      .mockRejectedValueOnce(new Sub2ApiError('暂时不可用', 503))
      .mockResolvedValue(admin)
    let auth = { accessToken: 'old', refreshToken: 'used', accessExpiresAt: Date.now(), user: admin }
    const session = {
      get: () => auth,
      set: (_key: string, value: typeof auth) => { auth = value },
      options: vi.fn(),
      delete: vi.fn(),
    }
    const reply = { code: vi.fn().mockReturnThis(), send: vi.fn() }
    await service.requireAdmin({ session } as never, reply as never)
    expect(reply.code).toHaveBeenCalledWith(503)
    expect(session.delete).not.toHaveBeenCalled()
    expect(auth.refreshToken).toBe('next')
    await expect(service.accessToken({ session } as never)).resolves.toBe('new')
    expect(refresh).toHaveBeenCalledExactlyOnceWith('used')
    expect(current.mock.calls.flat()).toEqual(['new', 'new'])
  })

  it('场景-001-16：无刷新令牌时不提前注销', async () => {
    const { client, service } = fixture()
    vi.spyOn(client, 'currentUser').mockResolvedValue(admin)
    const refresh = vi.spyOn(client, 'refresh')
    const auth = { user: admin, accessToken: 'only-access', accessExpiresAt: Date.now() + 30_000 }
    const request = { session: { get: () => auth, set: vi.fn() } }
    await expect(service.accessToken(request as never)).resolves.toBe('only-access')
    auth.accessExpiresAt = Date.now() - 1
    await expect(service.accessToken(request as never)).rejects.toMatchObject({ status: 401 })
    expect(refresh).not.toHaveBeenCalled()
  })

  it('场景-001-08：上游注销失败仍然清除本地会话', async () => {
    const { client, service } = fixture()
    const logout = vi.spyOn(client, 'logout').mockRejectedValue(new Error('offline'))
    const session = { get: () => ({ refreshToken: 'refresh' }), delete: vi.fn() }
    await service.logout({ session } as never)
    expect(logout).toHaveBeenCalledWith('refresh')
    expect(session.delete).toHaveBeenCalledOnce()
  })
})

describe('AuthService OAuth login', () => {
  it('为启用中的 sub2api 管理员建立加密会话', async () => {
    const { request, set } = requestWithSession()
    const { service, addEvent } = serviceFor({
      id: 7,
      email: 'admin@example.com',
      username: 'admin',
      role: 'admin',
      status: 'active',
      concurrency: 5,
      rpm_limit: 0,
    })

    await expect(service.loginOAuth(request, tokenInput)).resolves.toEqual({
      status: 'authenticated',
      user: { id: 7, email: 'admin@example.com', username: 'admin', role: 'admin' },
    })
    expect(set).toHaveBeenCalledWith('auth', expect.objectContaining({
      accessToken: tokenInput.accessToken,
      refreshToken: tokenInput.refreshToken,
      user: expect.objectContaining({ role: 'admin' }),
    }))
    expect(addEvent).toHaveBeenCalledWith(expect.objectContaining({ category: 'auth' }))
  })

  it.each([
    { role: 'user' as const, status: 'active' as const },
    { role: 'admin' as const, status: 'disabled' as const },
  ])('拒绝非管理员或已停用管理员: $role/$status', async ({ role, status }) => {
    const { request, set } = requestWithSession()
    const { service } = serviceFor({ id: 9, email: 'blocked@example.com', username: 'blocked', role, status, concurrency: 5, rpm_limit: 0 })

    await expect(service.loginOAuth(request, tokenInput)).rejects.toEqual(
      expect.objectContaining<Partial<Sub2ApiError>>({ status: 403 }),
    )
    expect(set).not.toHaveBeenCalled()
  })
})

describe('Sub2ApiClient OAuth start path', () => {
  it('使用当前 sub2api API 路径且只生成同源地址', () => {
    const client = new Sub2ApiClient('http://sub2api:8080/api/v1', 'admin-key', 5_000)
    expect(client.oauthStartPath('google')).toBe('/api/v1/auth/oauth/google/start?redirect=%2Fdashboard')
  })
})

describe('场景-001-05：管理员会话在 Sub2API 短暂重启期间保留', () => {
  it.each([new Sub2ApiError('upstream unavailable', 503), new Error('connection refused')])('临时故障返回 503，恢复后无需重新登录', async (failure) => {
    const { service, currentUser } = serviceFor({ id: 7, email: 'admin@example.com', username: 'admin', role: 'admin', status: 'active', concurrency: 5, rpm_limit: 0 })
    currentUser.mockRejectedValueOnce(failure)
    const session = { get: vi.fn(() => ({ accessToken: 'token', user: { role: 'admin' } })), set: vi.fn(), delete: vi.fn() }
    const request = { session } as unknown as FastifyRequest
    const reply = { code: vi.fn().mockReturnThis(), send: vi.fn() }
    await service.requireAdmin(request, reply as never)
    expect(reply.code).toHaveBeenCalledWith(503)
    expect(session.delete).not.toHaveBeenCalled()
    await service.requireAdmin(request, reply as never)
    expect(currentUser).toHaveBeenCalledTimes(2)
    expect(session.set).not.toHaveBeenCalled()
  })
  it('真正失效的凭据仍清除会话', async () => {
    const { service, currentUser } = serviceFor({} as UpstreamUser)
    currentUser.mockRejectedValueOnce(new Sub2ApiError('expired', 401))
    const session = { get: () => ({ accessToken: 'token' }), delete: vi.fn() }
    const reply = { code: vi.fn().mockReturnThis(), send: vi.fn() }
    await service.requireAdmin({ session } as never, reply as never)
    expect(reply.code).toHaveBeenCalledWith(401)
    expect(session.delete).toHaveBeenCalled()
  })
})
