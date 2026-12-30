import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BrowserRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { AccountsPage } from './AccountsPage'
import { analyticsFixture, dashboardFixture } from '@/test/fixtures'
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
it('场景-005-13：保留用户摘要，只挂载展开的用户模型表格', async () => {
  const users = Array.from({ length: 20 }, (_, i) => ({
    ...analyticsFixture, userId: i + 1, email: `user${i}@example.test`, username: '示例',
    models: [{ ...analyticsFixture, model: `model-${i}` }],
  }))
  const request = vi.spyOn(api, 'accountAnalytics').mockResolvedValue({ ...analyticsFixture, users })
  const { container } = render(<QueryClientProvider client={new QueryClient()}><BrowserRouter>
    <AccountsPage dashboard={dashboardFixture()} />
  </BrowserRouter></QueryClientProvider>)
  fireEvent.click(screen.getByRole('tab', { name: '用量分析' }))
  await screen.findByText('model-0')
  expect(container.querySelectorAll('.user-analytics summary')).toHaveLength(20)
  expect(container.querySelectorAll('.model-analytics-table')).toHaveLength(1)
  const second = screen.getByText('user1@example.test')
  fireEvent.click(second)
  expect(await screen.findByText('model-1')).toBeVisible()
  fireEvent.click(second)
  await waitFor(() => expect(screen.queryByText('model-1')).toBeNull())
  expect(request).toHaveBeenCalledOnce()
})
it('场景-003-08/10：显示各账号的再均分开关、已追加轮数和剩余估值', () => {
  const dashboard = dashboardFixture()
  dashboard.config.accounts[0]!.redistributionEnabled = true
  dashboard.accounts[0]!.redistribution = {
    resetAt: 2000000000,
    rounds: 2,
    totalAddedPerShareUsd: 250,
    remainingUsd: 300,
    status: 'updated',
    message: '第 2 轮已完成，每份追加 $100.00',
    limits: [],
    unallocatedUsd: 0.02,
  }
  render(
    <BrowserRouter>
      <AccountsPage dashboard={dashboard} />
    </BrowserRouter>,
  )
  expect(screen.getByText('第 2 轮已完成，每份追加 $100.00')).toBeInTheDocument()
  expect(screen.getByText('2 轮')).toBeInTheDocument()
  expect(screen.getByText('待追加估算额度').nextElementSibling).toHaveTextContent('$0.02')
  expect(screen.getByText('再均分已开启')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /备用账号/ }))
  expect(screen.queryByText('待追加估算额度')).toBeNull()
  expect(screen.getByText('再均分已关闭')).toBeInTheDocument()
})

it('场景-008-59：未返回、家宽查询失败和已确认未绑定可区分，失败纳入需要关注', () => {
  const dashboard = dashboardFixture()
  const [first, second] = dashboard.accounts
  dashboard.infrastructure = [{ accountKey: first!.key, email: first!.email, proxy: null, error: '读取家宽超时' }]
  const view = () => (
    <BrowserRouter>
      <AccountsPage dashboard={dashboard} />
    </BrowserRouter>
  )
  const { rerender } = render(view())
  expect(screen.getByText('等待家宽信息')).toBeInTheDocument()
  expect(screen.getByText('读取家宽超时')).toBeInTheDocument()
  expect(screen.queryByText('未绑定家宽')).toBeNull()
  dashboard.infrastructure.push({ accountKey: second!.key, email: second!.email, proxy: null })
  rerender(view())
  expect(screen.getByText('未绑定家宽')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '需要关注' }))
  expect(screen.getByText('读取家宽超时')).toBeInTheDocument()
})

it('场景-008-77：账号行区分超限与尚无样本', () => {
  const dashboard = dashboardFixture()
  const [first, second] = dashboard.accounts
  first!.capacity!.usedPercent = 105
  delete second!.capacity
  const { container } = render(<BrowserRouter><AccountsPage dashboard={dashboard} /></BrowserRouter>)
  const meters = container.querySelectorAll('[role="meter"]')
  expect(meters).toHaveLength(1)
  expect(meters[0]).toHaveAttribute('aria-valuenow', '100')
  expect(meters[0]!.getAttribute('aria-valuetext')).toContain('105')
})

it('场景-008-83/85：选中同名账号后按键跟随刷新，筛选会切到匹配的账号', () => {
  const dashboard = dashboardFixture()
  const [first, second] = dashboard.accounts
  second!.label = first!.label
  const view = () => <BrowserRouter><AccountsPage dashboard={dashboard} /></BrowserRouter>
  const { rerender } = render(view())
  expect(screen.getByText('核心开发分组')).toBeInTheDocument()
  expect(screen.queryByText('团队开发分组')).toBeNull()
  const pick = screen.getByRole('button', { name: /ops-2@example.com/ })
  fireEvent.click(pick)
  dashboard.accounts.reverse()
  rerender(view())
  expect(pick).toHaveAttribute('aria-pressed', 'true')
  expect(pick.querySelector('canvas[aria-hidden="true"]')).toHaveAttribute('aria-hidden', 'true')
  expect(screen.queryByText('核心开发分组')).toBeNull()
  expect(screen.getByText('团队开发分组')).toBeInTheDocument()
  const search = screen.getByLabelText('搜索受管账号')
  expect(search.parentElement?.querySelector('canvas[aria-hidden="true"]')).toHaveAttribute('aria-hidden', 'true')
  fireEvent.change(search, { target: { value: first!.email } })
  expect(screen.getByText('核心开发分组')).toBeInTheDocument()
  expect(screen.queryByText('团队开发分组')).toBeNull()
  fireEvent.change(search, { target: { value: 'no-matches' } })
  expect(screen.queryByRole('tabpanel')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '清空筛选' }))
  expect(search).toHaveValue('')
})

it('场景-008-84：按需打开当前账号的周期或分析，切换账号回到订阅分配', () => {
  const dashboard = dashboardFixture()
  const request = vi.spyOn(api, 'accountAnalytics').mockImplementation(() => new Promise(() => {}))
  render(<QueryClientProvider client={new QueryClient()}><BrowserRouter>
    <AccountsPage dashboard={dashboard} />
  </BrowserRouter></QueryClientProvider>)
  fireEvent.click(screen.getByRole('button', { name: /备用账号/ }))
  for (const tab of screen.getAllByRole('tab')) {
    const panel = document.getElementById(tab.getAttribute('aria-controls')!)
    expect(panel).toHaveAttribute('aria-labelledby', tab.id)
  }
  fireEvent.click(screen.getByRole('tab', { name: '重置周期' }))
  expect(screen.getByLabelText('重置周期统计')).toBeInTheDocument()
  expect(screen.queryByText('团队开发分组')).toBeNull()
  expect(request).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('tab', { name: '用量分析' }))
  expect(screen.queryByLabelText('重置周期统计')).toBeNull()
  expect(screen.getByLabelText('用户与模型用量')).toBeInTheDocument()
  expect(request.mock.calls.map(([key]) => key)).toEqual([dashboard.accounts[1]!.key])
  fireEvent.click(screen.getByRole('button', { name: /主力账号/ }))
  expect(screen.queryByLabelText('用户与模型用量')).toBeNull()
  expect(screen.getByRole('tabpanel', { name: '订阅分配' })).toHaveTextContent('核心开发分组')
})

it('场景-008-84：窄屏在名单和详情间进退，回到原筛选和焦点', () => {
  const original = window.matchMedia
  vi.stubGlobal('matchMedia', (query: string) => ({ ...original(query), matches: query.includes('max-width: 820px') }))
  render(<BrowserRouter><AccountsPage dashboard={dashboardFixture()} /></BrowserRouter>)
  fireEvent.change(screen.getByLabelText('搜索受管账号'), { target: { value: '备用' } })
  expect(screen.queryByRole('tabpanel')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /备用账号/ }))
  expect(screen.queryByLabelText('受管账号列表')).toBeNull()
  expect(screen.getByText('团队开发分组')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '返回账号列表' }))
  expect(screen.getByRole('button', { name: /备用账号/ })).toHaveFocus()
  expect(screen.getByLabelText('搜索受管账号')).toHaveValue('备用')
})

it('场景-008-86：定位长名单末尾的账号，保留大额数值和完整的写入失败原因', () => {
  const dashboard = dashboardFixture()
  const last = dashboard.accounts[1]!
  const template = dashboard.accounts[0]!
  const middle = Array.from({ length: 22 }, (_, i) => ({ ...template, key: 'item-' + i, label: '账号' + i }))
  dashboard.accounts = [template, ...middle, last]
  last.capacity!.estimatedCycleCapacityUsd = 99_999_999_999.99
  Object.assign(last.capacity!.groups[0]!, { status: 'failed', updated: false, error: '未收到分组写入结果' })
  render(<BrowserRouter><AccountsPage dashboard={dashboard} /></BrowserRouter>)
  fireEvent.click(screen.getByRole('button', { name: /备用账号/ }))
  expect(screen.getByRole('heading', { name: '备用账号' })).toBeInTheDocument()
  expect(screen.getByText('周期估算容量').nextElementSibling).toHaveTextContent('99,999,999,999.99')
  expect(screen.getByText('写入失败')).toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('未收到分组写入结果')
  expect(screen.getByLabelText('搜索受管账号')).toBeInTheDocument()
})

it('场景-008-100：切换账号后画布仍限制在选项内，名单保留纵向滚动', () => {
  const sheet = document.createElement('style')
  sheet.textContent = ['accounts', 'glass'].map(name => readFileSync(`web/src/styles/${name}.css`, 'utf8')).join('\n')
  document.head.append(sheet)
  try {
    render(<BrowserRouter><AccountsPage dashboard={dashboardFixture()} /></BrowserRouter>)
    const other = screen.getByRole('button', { name: /备用账号/ })
    fireEvent.click(other)
    expect(other).toHaveAttribute('aria-pressed', 'true')
    expect(other.querySelector(':scope > canvas')).toHaveAttribute('aria-hidden', 'true')
    expect(getComputedStyle(other).overflow).toBe('clip')
    const list = getComputedStyle(other.parentElement!)
    expect(list.overflowX).toBe('hidden')
    expect(list.overflowY).toBe('auto')
  } finally {
    sheet.remove()
  }
})
