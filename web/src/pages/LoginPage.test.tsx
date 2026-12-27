import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { AppearanceProvider } from '@/components/Appearance'
import { api } from '@/lib/api'
import { LoginPage } from './LoginPage'

vi.mock('@marsidev/react-turnstile', () => ({
  Turnstile: ({ options, onSuccess }: { options: { size: string }, onSuccess: (token: string) => void }) => (
    <button type="button" onClick={() => onSuccess('verified')}>{options.size}</button>
  ),
}))

it('场景-008-98：窄屏用紧凑验证框，切换尺寸后须重新验证并保留邮箱', async () => {
  const media = window.matchMedia('(width < 368px)')
  const events = new EventTarget()
  let narrow = true
  const original = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation(query => query === media.media ? {
    ...media, get matches() { return narrow },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  } : original(query))
  vi.spyOn(api, 'authConfig').mockResolvedValue({
    siteName: 'Ops', turnstileEnabled: true, turnstileSiteKey: 'fixture',
    googleOAuthEnabled: true, githubOAuthEnabled: true,
  })
  const client = new QueryClient()
  try {
    render(
      <QueryClientProvider client={client}>
        <AppearanceProvider initialPreference={{ theme: 'dark', style: 'plain' }}>
          <LoginPage onAuthenticated={vi.fn()} />
        </AppearanceProvider>
      </QueryClientProvider>,
    )
    const compact = await screen.findByRole('button', { name: 'compact' })
    const submit = screen.getByRole('button', { name: '继续登录' })
    const email = screen.getByLabelText('管理员邮箱')
    fireEvent.change(email, { target: { value: 'ops@example.com' } })
    expect(submit).toBeDisabled()
    fireEvent.click(compact)
    expect(submit).toBeEnabled()
    act(() => {
      narrow = false
      events.dispatchEvent(new Event('change'))
    })
    expect(screen.getByRole('button', { name: 'flexible' })).toBeVisible()
    expect(submit).toBeDisabled()
    expect(email).toHaveValue('ops@example.com')
  } finally {
    client.clear()
    vi.restoreAllMocks()
  }
})
