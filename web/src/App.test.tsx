import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { AppearanceProvider } from './components/Appearance'
import { ApiError, api } from './lib/api'
import { dashboardFixture } from './test/fixtures'
vi.mock('./lib/api', async (original) => ({
  ...(await original<typeof import('./lib/api')>()),
  api: { bootstrap: vi.fn(), dashboard: vi.fn(), logout: vi.fn() },
}))
vi.mock('./pages/OverviewPage', () => ({ OverviewPage: () => <h1>运维总览</h1> }))
vi.mock('./pages/LoginPage', () => ({ LoginPage: () => <h1>登录控制台</h1> }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
function mount(path = import.meta.env.BASE_URL) {
  window.history.replaceState(null, '', path)
  const dashboard = dashboardFixture()
  vi.mocked(api.bootstrap).mockResolvedValue({
    user: { id: 1, email: 'admin@example.com', username: 'Admin', role: 'admin' },
    dashboard,
  })
  vi.mocked(api.dashboard).mockResolvedValue(dashboard)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  client.setQueryData(['prompts', 'private'], { items: ['private-record'] })
  render(
    <AppearanceProvider initialPreference={{ theme: 'light', style: 'orbital' }}>
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>
    </AppearanceProvider>,
  )
  return client
}
describe('App session UI', () => {
  it.each([new ApiError('上游暂不可用', 503), new TypeError('连接中断'), new ApiError('来源拒绝', 403)])(
    '场景-001-05：启动校验失败时保留登录，重试成功后恢复页面 %s', async failure => {
      vi.mocked(api.bootstrap).mockRejectedValueOnce(failure)
      const client = mount()
      expect(await screen.findByRole('alert')).toHaveTextContent(failure.message)
      expect(screen.queryByText('登录控制台')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: '重试' }))
      expect(await screen.findByRole('heading', { name: '运维总览' })).toBeInTheDocument()
      expect(client.getQueryData(['prompts', 'private'])).toBeDefined()
    },
  )

  it.each([new ApiError('未登录', 401), new ApiError('无管理员权限', 403, 'session_revoked')])(
    '场景-001-11：启动校验确认凭据无效时进入登录页 %s', async failure => {
      vi.mocked(api.bootstrap).mockRejectedValueOnce(failure)
      mount()
      expect(await screen.findByRole('heading', { name: '登录控制台' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument()
    },
  )

  it('场景-001-03：直接进入 OAuth 回调，不等待控制台会话校验', async () => {
    mount(import.meta.env.BASE_URL + 'auth/callback')
    expect(await screen.findByRole('heading', { name: '登录控制台' })).toBeInTheDocument()
    expect(api.bootstrap).not.toHaveBeenCalled()
  })

  it('退出成功立即回到登录页并清空私有查询缓存', async () => {
    vi.mocked(api.logout).mockResolvedValue({ ok: true })
    const client = mount()
    await screen.findByRole('heading', { name: '运维总览' })
    fireEvent.click(screen.getByRole('button', { name: '账户菜单' }))
    fireEvent.click(screen.getByRole('button', { name: '退出当前账号' }))
    expect(await screen.findByRole('heading', { name: '登录控制台' })).toBeInTheDocument()
    expect(client.getQueryData(['prompts', 'private'])).toBeUndefined()
    expect(client.getQueryData(['bootstrap'])).toBeNull()
  })
  it('退出请求失败时显示错误，不宣称已经退出', async () => {
    vi.mocked(api.logout).mockRejectedValue(new Error('连接失败'))
    mount()
    await screen.findByRole('heading', { name: '运维总览' })
    fireEvent.click(screen.getByRole('button', { name: '账户菜单' }))
    fireEvent.click(screen.getByRole('button', { name: '退出当前账号' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('退出失败'))
    expect(await screen.findByRole('heading', { name: '运维总览' })).toBeInTheDocument()
  })
})
