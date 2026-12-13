import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OverviewPage } from './OverviewPage'
import { dashboardFixture } from '@/test/fixtures'
import { api } from '@/lib/api'
vi.mock('@/lib/api', () => ({ api: { run: vi.fn(), dashboard: vi.fn(), confirmReset: vi.fn(), accountAnalytics: vi.fn() } }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
function mount(dashboard = dashboardFixture()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const layout = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <OverviewPage dashboard={dashboard} />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(layout())
  return () => view.rerender(layout())
}
describe('OverviewPage', () => {
  it('场景-008-51：按真实周限降序，未知排最后，切换容量视图保留顺序', () => {
    const dashboard = dashboardFixture()
    const missing = { ...dashboard.accounts[0]!, key: 'empty', label: '待同步' }
    delete missing.capacity
    dashboard.accounts.unshift(missing)
    mount(dashboard)
    const usage = screen.getByRole('region', { name: '周限压力' })
    expect(usage).toHaveTextContent('81%')
    const board = within(screen.getByRole('region', { name: '账号额度' }))
    const labels = () => board.getAllByRole('link').map((link) => link.textContent)
    expect(labels()).toEqual(['备用账号', '主力账号', '待同步'])
    expect(board.getAllByRole('meter')).toHaveLength(2)
    fireEvent.click(board.getByRole('button', { name: '容量分配' }))
    expect(labels()).toEqual(['备用账号', '主力账号', '待同步'])
    expect(board.getByText(/US\$622.75/)).toBeInTheDocument()
    expect(board.getByText(/US\$207.59/)).toBeInTheDocument()
  })
  it('场景-008-62：默认跟随最高周限，也能锁定单个账号，移除后恢复最高', () => {
    const dashboard = dashboardFixture()
    const a = dashboard.accounts[0]!
    const b = dashboard.accounts[1]!
    a.capacity!.usedPercent = 42.7
    const update = mount(dashboard)
    const usage = screen.getByRole('region', { name: '周限压力' })
    const selector = within(usage).getByRole('combobox', { name: '查看账号周限' })
    expect(usage).toHaveTextContent('81%')
    const select = (value: string) => {
      fireEvent.keyDown(selector, { key: 'ArrowDown' })
      fireEvent.click(screen.getByRole('option', { name: value ? new RegExp(a.email) : '自动跟随最高用量' }))
    }
    select(a.key)
    expect(usage).toHaveTextContent('42.7%')
    expect(usage).toHaveTextContent('剩余 57.3%')
    a.capacity!.usedPercent = 0
    b.capacity!.usedPercent = 105
    update()
    expect(usage).toHaveTextContent('剩余 100%')
    expect(usage).toHaveTextContent('0%')
    select('')
    expect(usage).toHaveTextContent('105%')
    expect(usage).toHaveTextContent('已达周限')
    select(a.key)
    delete a.capacity
    update()
    expect(usage).toHaveTextContent('等待样本')
    dashboard.accounts = [b]
    update()
    expect(within(usage).getByText(b.label)).toBeVisible()
    expect(usage).toHaveTextContent('105%')
  })

  it('场景-008-63：只展示选中内容，保留额度视图，键盘切换时降级状态可见', () => {
    const dashboard = dashboardFixture()
    dashboard.service.health = 'degraded'
    mount(dashboard)
    const first = screen.getByRole('tab', { name: '账号额度' })
    expect(first).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('button', { name: '立即执行' })).toBeNull()
    expect(screen.getByRole('button', { name: '周限用量', pressed: true })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '容量分配' }))
    fireEvent.keyDown(first, { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: '同步任务' })).toHaveFocus()
    expect(screen.getAllByRole('button', { name: '立即执行' })).toHaveLength(2)
    fireEvent.keyDown(document.activeElement!, { key: 'End' })
    expect(screen.getByRole('tab', { name: '家宽链路' })).toHaveFocus()
    expect(screen.getByText('自动化降级')).toBeVisible()
    expect(screen.getByRole('tabpanel', { name: '家宽链路' })).toBeVisible()
    fireEvent.keyDown(document.activeElement!, { key: 'Home' })
    expect(first).toHaveFocus()
    expect(screen.getByRole('button', { name: '容量分配', pressed: true })).toBeVisible()
    expect(within(screen.getByRole('tabpanel', { name: '账号额度' })).getByText('US$622.75')).toBeVisible()
  })

  it('场景-008-66：刻度使用实际周限，未知时不绘制，超限时保留读数并限制图形', () => {
    const dashboard = dashboardFixture()
    const account = dashboard.accounts[0]!
    dashboard.accounts = [account]
    account.capacity!.usedPercent = 42.7
    const update = mount(dashboard)
    const focus = screen.getByRole('region', { name: '周限压力' })
    const meter = () => within(focus).queryByRole('meter')
    expect(meter()).toHaveAttribute('aria-valuenow', '42.7')
    expect(meter()?.querySelector('.quota-scale__ticks i')).toHaveStyle({ transform: `scaleX(${42.7 / 100})` })
    expect(meter()?.querySelector('svg')).toBeNull()
    expect(focus).not.toHaveTextContent('接近周限')
    account.capacity!.usedPercent = 85
    update()
    expect(focus).toHaveTextContent('接近周限')
    expect(focus).toHaveTextContent('剩余 15%')
    account.capacity!.usedPercent = 101.5
    update()
    expect(meter()).toHaveAttribute('aria-valuenow', '100')
    expect(meter()).toHaveAttribute('aria-valuetext', '101.5%')
    expect(focus).toHaveTextContent('已达周限')
    delete account.capacity
    update()
    expect(meter()).toBeNull()
    expect(focus).toHaveTextContent('等待样本')
  })
  it('场景-008-63：按需加载家宽详情，返回时保留展开状态', async () => {
    vi.mocked(api.accountAnalytics).mockImplementationOnce(() => new Promise(() => {}))
    mount()
    const links = screen.getByRole('tab', { name: '家宽链路' })
    fireEvent.click(links)
    expect(api.accountAnalytics).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '展开 主力账号 的周期与用量' }))
    await waitFor(() => expect(api.accountAnalytics).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('tab', { name: '账号额度' }))
    fireEvent.click(links)
    expect(screen.getByRole('button', { name: '收起 主力账号 的周期与用量' })).toHaveAttribute('aria-expanded', 'true')
    expect(api.accountAnalytics).toHaveBeenCalledTimes(1)
  })
  it('场景-008-61：汇总大额时改用宽版并保留到美分', () => {
    const dashboard = dashboardFixture()
    dashboard.accounts[0]!.capacity!.estimatedCycleCapacityUsd = 100_000_000_000.09
    delete dashboard.accounts[1]!.capacity
    mount(dashboard)
    const metrics = screen.getByRole('region', { name: '资源指标' })
    expect(metrics).toHaveClass('capacity-totals--wide')
    expect(metrics).toHaveTextContent('US$100,000,000,000.09')
  })
  it('场景-008-53：待核对提示排在汇总之前，取消二次确认不执行任务', () => {
    const dashboard = dashboardFixture()
    const reset = dashboard.accounts[0]!.reset
    reset.pendingEvent = {
      id: 'r1',
      detectedAt: dashboard.generatedAt,
      previousObservation: reset.observation!,
      observation: reset.observation!,
      targetSubscriptionIds: [24],
      completedSubscriptionIds: [],
      inFlight: 24,
    }
    mount(dashboard)
    const alert = screen.getByRole('alert')
    expect(
      alert.compareDocumentPosition(screen.getByRole('region', { name: '资源指标' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.click(within(alert).getByRole('button', { name: '未执行' }))
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(api.run).not.toHaveBeenCalled()
    expect(api.confirmReset).not.toHaveBeenCalled()
  })
  it('场景-008-16：未知容量明确显示为未统计，不伪装成零', () => {
    const dashboard = dashboardFixture()
    dashboard.accounts.forEach((account) => {
      delete account.capacity
    })
    mount(dashboard)
    const metrics = screen.getByRole('region', { name: '资源指标' })
    expect(within(metrics).getAllByText('—')).toHaveLength(2)
    expect(metrics).not.toHaveTextContent('US$0.00')
    expect(screen.getByRole('region', { name: '周限压力' })).toHaveTextContent('等待样本')
  })
  it('场景-008-16：部分容量汇总明确标注覆盖范围', () => {
    const dashboard = dashboardFixture()
    delete dashboard.accounts[1]!.capacity
    mount(dashboard)
    const metrics = screen.getByRole('region', { name: '资源指标' })
    expect(metrics).toHaveTextContent('1 / 2 个账号已统计')
    expect(metrics).toHaveTextContent('US$2,075.85')
  })
  it('场景-008-02：手动执行等待期间禁止重复提交，完成后显示接受状态', async () => {
    let complete!: (value: { accepted: boolean }) => void
    vi.mocked(api.run).mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve
        }),
    )
    mount()
    fireEvent.click(screen.getByRole('tab', { name: '同步任务' }))
    const buttons = screen.getAllByRole('button', { name: '立即执行' })
    fireEvent.click(buttons[0]!)
    await waitFor(() => expect(buttons[0]).toBeDisabled())
    fireEvent.click(buttons[0]!)
    expect(api.run).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('tab', { name: '最近动态' }))
    complete({ accepted: true })
    expect(await screen.findByRole('status')).toHaveTextContent('任务已接受')
  })
})
