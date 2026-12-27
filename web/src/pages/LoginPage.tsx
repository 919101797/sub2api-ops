import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Turnstile, type TurnstileInstance } from '@marsidev/react-turnstile'
import { SiGithub, SiGoogle } from '@icons-pack/react-simple-icons'
import { GlassLayer } from '@ops/liquid-glass-ui'
import { LoaderCircle } from 'lucide-react'

import type { LoginResponse, OAuthTokenInput, SessionUser } from '@shared/contracts'
import { api } from '@/lib/api'
import { beginOAuth, consumeOAuthCallback } from '@/lib/oauth'
import { AppearanceControl, SceneBackdrop, useAppearance } from '@/components/Appearance'
import { BrandMark } from '@/components/BrandMark'
import { useMediaQuery } from '@/components/useMediaQuery'
import { Button, GlassInput } from '@/components/ui'

export function LoginPage({ onAuthenticated }: { onAuthenticated: (user: SessionUser) => void }) {
  const { resolvedTheme } = useAppearance()
  // 验证框最小宽度 300px，卡片两侧的边距、边框与内边距共 68px。
  const compactChallenge = useMediaQuery('(width < 368px)')
  const config = useQuery({ queryKey: ['auth-config'], queryFn: api.authConfig, staleTime: 300_000 })
  const [challenge, setChallenge] = useState<{ tempToken: string; maskedEmail: string } | null>(null)
  const [turnstileToken, setTurnstileToken] = useState('')
  const [error, setError] = useState('')
  const [oauthCallbackActive, setOAuthCallbackActive] = useState(() =>
    window.location.pathname.endsWith('/auth/callback'),
  )
  const turnstile = useRef<TurnstileInstance>(null)
  const oauthHandled = useRef(false)

  useEffect(() => {
    setTurnstileToken('')
  }, [compactChallenge, resolvedTheme])

  const settle = (result: LoginResponse) => {
    if (result.status === 'authenticated') onAuthenticated(result.user)
    else setChallenge({ tempToken: result.tempToken, maskedEmail: result.maskedEmail })
  }
  const login = useMutation({
    mutationFn: api.login,
    onSuccess: settle,
    onError: (value: Error) => {
      setError(value.message)
      setTurnstileToken('')
      turnstile.current?.reset()
    },
  })
  const verify = useMutation({
    mutationFn: api.login2fa,
    onSuccess: settle,
    onError: (value: Error) => setError(value.message),
  })
  const oauthLogin = useMutation({
    mutationFn: api.loginOAuth,
    onSuccess: settle,
    onError: (value: Error) => {
      setError(value.message)
      setOAuthCallbackActive(false)
    },
  })

  useEffect(() => {
    document.title = '登录控制台 · Sub2API'
    if (oauthHandled.current) return
    oauthHandled.current = true
    const callback = consumeOAuthCallback()
    if (callback.kind === 'tokens') oauthLogin.mutate(callback.input)
    if (callback.kind === 'error') {
      setError(callback.message)
      setOAuthCallbackActive(false)
    }
  }, [oauthLogin])

  const startOAuth = (provider: OAuthTokenInput['provider']) => {
    setError('')
    beginOAuth(provider)
    window.location.assign(api.oauthStartUrl(provider))
  }

  const submitLogin = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (config.data?.turnstileEnabled && !turnstileToken) return
    setError('')
    const form = new FormData(event.currentTarget)
    login.mutate({
      email: String(form.get('email')),
      password: String(form.get('password')),
      ...(turnstileToken ? { turnstileToken } : {}),
    })
  }
  const submitTwoFactor = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    verify.mutate({ tempToken: challenge!.tempToken, totpCode: String(form.get('totp')) })
  }

  return (
    <main className="login-layout">
      <SceneBackdrop />
      <header className="login-masthead">
        <div className="brand-lockup">
          <BrandMark />
          <strong>
            Sub2API <span className="brand-suffix">Ops</span>
          </strong>
        </div>
        <div className="login-tools" data-glass-host="">
          <GlassLayer swell={false} />
          <AppearanceControl />
        </div>
      </header>
      <section className="login-panel">
        <div className="login-card">
          {oauthCallbackActive ? (
            <>
              <div className="login-card__heading">
                <h1>正在确认管理员身份</h1>
              </div>
              <div className="oauth-progress" role="status">
                <LoaderCircle className="spin" size={20} aria-hidden="true" />
                <span>正在登录</span>
              </div>
            </>
          ) : !challenge ? (
            <>
              <div className="login-card__heading">
                <h1>登录控制台</h1>
              </div>
              {(config.data?.githubOAuthEnabled || config.data?.googleOAuthEnabled) && (
                <div className="oauth-section">
                  <div className="oauth-actions">
                    {config.data.githubOAuthEnabled && (
                      <Button variant="secondary" type="button" onClick={() => startOAuth('github')}>
                        <SiGithub
                          className="oauth-brand-icon oauth-brand-icon--github"
                          size={18}
                          title=""
                          aria-hidden="true"
                        />
                        GitHub 登录
                      </Button>
                    )}
                    {config.data.googleOAuthEnabled && (
                      <Button variant="secondary" type="button" onClick={() => startOAuth('google')}>
                        <SiGoogle
                          className="oauth-brand-icon oauth-brand-icon--google"
                          size={18}
                          title=""
                          aria-hidden="true"
                        />
                        Google 登录
                      </Button>
                    )}
                  </div>
                  <div className="auth-divider">
                    <span>或使用邮箱和密码</span>
                  </div>
                </div>
              )}
              <form onSubmit={submitLogin} className="auth-form">
                <label>
                  <span>管理员邮箱</span>
                  <GlassInput
                    name="email"
                    type="email"
                    autoComplete="username"
                    placeholder="admin@example.com"
                    required
                    autoFocus
                  />
                </label>
                <label>
                  <span>密码</span>
                  <GlassInput
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="输入管理员密码"
                    required
                  />
                </label>
                {config.data?.turnstileEnabled && config.data.turnstileSiteKey && (
                  <Turnstile
                    ref={turnstile}
                    siteKey={config.data.turnstileSiteKey}
                    onSuccess={setTurnstileToken}
                    onExpire={() => setTurnstileToken('')}
                    className={compactChallenge ? 'auth-challenge--compact' : undefined}
                    options={{ theme: resolvedTheme, size: compactChallenge ? 'compact' : 'flexible' }}
                  />
                )}
                {error && (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                )}
                <Button
                  busy={login.isPending}
                  disabled={config.data?.turnstileEnabled && !turnstileToken}
                  type="submit"
                >
                  继续登录
                </Button>
              </form>
            </>
          ) : (
            <>
              <div className="login-card__heading">
                <h1>两步验证</h1>
                <p>请输入 {challenge.maskedEmail} 对应验证器生成的 6 位代码。</p>
              </div>
              <form onSubmit={submitTwoFactor} className="auth-form">
                <label>
                  <span>验证代码</span>
                  <GlassInput
                    className="totp-input"
                    name="totp"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    placeholder="000000"
                    required
                    autoFocus
                  />
                </label>
                {error && (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                )}
                <Button busy={verify.isPending} type="submit">
                  完成验证
                </Button>
                <Button
                  variant="quiet"
                  type="button"
                  onClick={() => {
                    setChallenge(null)
                    setError('')
                  }}
                >
                  返回账号登录
                </Button>
              </form>
            </>
          )}
        </div>
      </section>
    </main>
  )
}
