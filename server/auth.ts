import type { FastifyReply, FastifyRequest } from 'fastify'

import type { SecureSessionPluginOptions } from '@fastify/secure-session'
import type { RuntimeEnv } from './config.js'
import type { LoginInput, LoginResponse, OAuthTokenInput, SessionUser, TwoFactorInput } from '../shared/contracts.js'
import { Sub2ApiClient, Sub2ApiError, type RefreshPair, type TokenPair, type UpstreamUser } from './sub2api-client.js'
import { StateStore } from './store.js'

const SESSION_SECONDS = 30 * 86_400
const REFRESH_BEFORE_MS = 120_000

export function sessionOptions(
  env: Pick<RuntimeEnv, 'SESSION_KEY_BASE64' | 'COOKIE_PATH' | 'COOKIE_SECURE'>,
): SecureSessionPluginOptions {
  return {
    key: Buffer.from(env.SESSION_KEY_BASE64, 'base64'),
    cookieName: 'sub2api_ops_session',
    expiry: SESSION_SECONDS,
    cookie: { path: env.COOKIE_PATH, httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'strict' },
  }
}

interface ValidationBatch {
  readers: number
  rotation?: Promise<RefreshPair>
}

interface AuthSessionData {
  accessToken: string
  refreshToken?: string
  accessExpiresAt?: number
  user: SessionUser
}

declare module '@fastify/secure-session' {
  interface SessionData {
    auth?: AuthSessionData
  }
}

function toAdminUser(user: UpstreamUser): SessionUser {
  if (user.role !== 'admin' || user.status !== 'active') {
    throw new Sub2ApiError('仅 sub2api 管理员可登录运维控制台', 403)
  }
  return { id: user.id, email: user.email, username: user.username, role: 'admin' }
}

function saveSession(
  request: FastifyRequest,
  tokens: Pick<TokenPair, 'access_token' | 'refresh_token' | 'expires_in'>,
  user: SessionUser,
): AuthSessionData {
  const auth: AuthSessionData = {
    accessToken: tokens.access_token,
    ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
    ...(tokens.expires_in ? { accessExpiresAt: Date.now() + tokens.expires_in * 1_000 } : {}),
    user,
  }
  const lifetime = tokens.refresh_token ? SESSION_SECONDS : tokens.expires_in
  if (lifetime) request.session.options({ maxAge: Math.min(lifetime, SESSION_SECONDS) })
  request.session.set('auth', auth)
  return auth
}

export class AuthService {
  // 上游换发后旧刷新令牌立即失效。共享结果只保留到这批并发校验全部结束。
  private readonly validating = new Map<string, ValidationBatch>()

  constructor(
    private readonly client: Sub2ApiClient,
    private readonly store: StateStore,
  ) {}

  async login(request: FastifyRequest, input: LoginInput): Promise<LoginResponse> {
    const result = await this.client.login({
      email: input.email,
      password: input.password,
      ...(input.turnstileToken ? { turnstile_token: input.turnstileToken } : {}),
    })
    if ('requires_2fa' in result) {
      return {
        status: 'two-factor-required',
        tempToken: result.temp_token,
        maskedEmail: result.user_email_masked,
      }
    }
    const auth = saveSession(request, result, toAdminUser(result.user))
    await this.store.addEvent({
      severity: 'info',
      category: 'auth',
      summary: `管理员 ${auth.user.email} 已登录`,
    })
    return { status: 'authenticated', user: auth.user }
  }

  async login2fa(request: FastifyRequest, input: TwoFactorInput): Promise<LoginResponse> {
    const result = await this.client.login2fa({ temp_token: input.tempToken, totp_code: input.totpCode })
    const auth = saveSession(request, result, toAdminUser(result.user))
    await this.store.addEvent({
      severity: 'info',
      category: 'auth',
      summary: `管理员 ${auth.user.email} 已通过二次验证登录`,
    })
    return { status: 'authenticated', user: auth.user }
  }

  async loginOAuth(request: FastifyRequest, input: OAuthTokenInput): Promise<LoginResponse> {
    const user = await this.client.currentUser(input.accessToken)
    const auth = saveSession(request, {
      access_token: input.accessToken,
      ...(input.refreshToken ? { refresh_token: input.refreshToken } : {}),
      ...(input.expiresIn ? { expires_in: input.expiresIn } : {}),
    }, toAdminUser(user))
    await this.store.addEvent({
      severity: 'info',
      category: 'auth',
      summary: `管理员 ${auth.user.email} 已通过 ${input.provider === 'github' ? 'GitHub' : 'Google'} 登录`,
    })
    return { status: 'authenticated', user: auth.user }
  }

  async requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    try {
      await this.validate(request)
    } catch (error) {
      if (!(error instanceof Sub2ApiError) || (error.status !== 401 && error.status !== 403)) {
        await reply.code(503).send({ error: 'Sub2API 暂时不可用，恢复后会自动重试' })
        return
      }
      request.session.delete()
      const forbidden = error.status === 403
      const status = forbidden ? 403 : 401
      await reply.code(status).send({ code: 'session_revoked', error: forbidden ? error.message : '登录已失效，请重新登录' })
    }
  }

  sessionUser(request: FastifyRequest): SessionUser {
    const auth = request.session.get('auth')
    if (!auth) throw new Sub2ApiError('未登录', 401)
    return auth.user
  }

  async accessToken(request: FastifyRequest): Promise<string> {
    return (await this.validate(request)).accessToken
  }

  async logout(request: FastifyRequest): Promise<void> {
    const auth = request.session.get('auth')
    request.session.delete()
    if (auth?.refreshToken) {
      await this.client.logout(auth.refreshToken).catch(() => undefined)
    }
  }

  private async validate(request: FastifyRequest): Promise<AuthSessionData> {
    const auth = request.session.get('auth')
    if (!auth) throw new Sub2ApiError('未登录', 401)
    const key = auth.refreshToken
    const remaining = auth.accessExpiresAt === undefined ? Infinity : auth.accessExpiresAt - Date.now()
    if (!key && remaining <= 0) throw new Sub2ApiError('会话已过期', 401)

    const batch: ValidationBatch = (key && this.validating.get(key)) || { readers: 0 }
    if (key) {
      batch.readers++
      this.validating.set(key, batch)
    }
    try {
      if (remaining > REFRESH_BEFORE_MS || !key) {
        try {
          // 只更新当前请求看到的管理员资料。普通响应不回写 Cookie，以免覆盖并发换发的凭据。
          auth.user = toAdminUser(await this.client.currentUser(auth.accessToken))
          return auth
        } catch (error) {
          if (!key || !(error instanceof Sub2ApiError) || error.status !== 401) throw error
        }
      }
      batch.rotation ??= this.client.refresh(key)
      const pair = await batch.rotation
      // 换发后立即保存。即使身份复核暂时不可用，也能用新凭据继续复核。
      const renewed = saveSession(request, pair, auth.user)
      renewed.user = toAdminUser(await this.client.currentUser(renewed.accessToken))
      return renewed
    } finally {
      if (key && --batch.readers === 0) this.validating.delete(key)
    }
  }
}
