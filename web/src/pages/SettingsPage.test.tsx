import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsPage } from './SettingsPage'
import { dashboardFixture, settingsFixture } from '@/test/fixtures'
import { api } from '@/lib/api'
vi.mock('@/lib/api', () => ({
  api: { requestLimits: vi.fn().mockResolvedValue({
    revision: 'a'.repeat(64), policy: { defaultMaxMiB: 30, largeThresholdMiB: 30, maxLargeConcurrent: 2, userOverrides: [] },
  }), settingsOptions: vi.fn(), promptStorage: vi.fn(), saveConfig: vi.fn(), purgePrompts: vi.fn() },
}))
beforeEach(() => {
  vi.mocked(api.settingsOptions).mockResolvedValue(settingsFixture)
  vi.mocked(api.promptStorage).mockResolvedValue({
    generatedAt: '',
    purgeBefore: '',
    logs: { records: 5, databaseBytes: 0 },
    images: { files: 0, bytes: 0 },
    totalBytes: 0,
  })
  vi.mocked(api.saveConfig).mockImplementation(async (config, revision) => ({config, revision}))
  vi.mocked(api.purgePrompts).mockResolvedValue({
    before: '2026-09-06',
    deletedRecords: 5,
    deletedImages: 0,
    freedImageBytes: 0,
    pendingImages: 0,
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <SettingsPage dashboard={dashboardFixture()} />
    </QueryClientProvider>,
  )
}
describe('SettingsPage', () => {
  it('场景-004-03a：修改预留值时复用分组选项，固定与其他账号已占用的分组不可选', async () => {
    const name = vi.fn(() => '空闲分组')
    vi.mocked(api.settingsOptions).mockResolvedValueOnce({
      ...settingsFixture, groups: [...settingsFixture.groups, { id: 15, get name() { return name() }, weeklyLimitUsd: null }],
    })
    mount()
    await screen.findByText(/核心开发分组/)
    name.mockClear()
    fireEvent.change(screen.getByRole('spinbutton', { name: '账号 1 的预留值' }), { target: { value: '7' } })
    expect(name).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByRole('combobox', { name: '账号 1 的目标分组' }), { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: /固定分组/ })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('option', { name: /团队开发分组/ })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('option', { name: /空闲分组/ })).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('场景-004-22：重置卡默认开启，校验提前分钟，关掉保留有效时间', async () => {
    mount()
    fireEvent.click(screen.getByRole('tab', { name: '同步参数' }))
    const toggle = screen.getByRole('switch', { name: '临期自动使用重置卡' })
    const minutes = screen.getByRole('spinbutton', { name: '提前使用（分钟）' })
    expect(toggle).toBeChecked()
    expect(minutes).toHaveValue(30)
    fireEvent.change(minutes, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }))
    expect(api.saveConfig).not.toHaveBeenCalled()
    fireEvent.change(minutes, { target: { value: '15' } })
    fireEvent.click(toggle)
    expect(minutes).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }))
    await waitFor(() => expect(api.saveConfig).toHaveBeenCalledOnce())
    expect(vi.mocked(api.saveConfig).mock.calls[0]![0].resetSync).toMatchObject({
      autoUseResetCredit: false, resetCreditLeadMinutes: 15,
    })
    await waitFor(() => expect(screen.getByRole('button', { name: '保存配置' })).toBeDisabled())
    fireEvent.click(toggle)
    expect(minutes).toHaveValue(15)
    expect(minutes).toBeEnabled()
  })

  it('场景-008-79：点击预留单位不会被数值输入框抢焦点', async () => {
    mount()
    const unit = screen.getByRole('combobox', { name: '账号 1 的预留单位' })
    const amount = screen.getByRole('spinbutton', { name: '账号 1 的预留值' })
    expect(unit.closest('label')?.control).not.toBe(amount)
    const current = screen.getAllByText('百分比')[0]!
    unit.focus()
    fireEvent.mouseDown(current)
    fireEvent.click(current)
    const list = await screen.findByRole('listbox')
    expect(unit).toHaveAttribute('aria-expanded', 'true')
    expect(unit === document.activeElement || list.contains(document.activeElement)).toBe(true)
    expect(amount).not.toHaveFocus()
    fireEvent.click(screen.getByRole('option', { name: 'USD' }))
    expect(amount).toHaveValue(10)
    expect(screen.getByRole('button', { name: '保存配置' })).toBeEnabled()
  })

  it('场景-008-85：输入框与下拉选择共用独立玻璃层，数字仍有原生校验', () => {
    mount()
    const field = screen.getAllByLabelText('稳定标识')[0]!
    const amount = screen.getByRole('spinbutton', { name: '账号 1 的预留值' })
    for (const input of [field, amount]) {
      expect(input.parentElement?.querySelector('canvas[aria-hidden="true"]')).toHaveAttribute('aria-hidden', 'true')
    }
    fireEvent.change(amount, { target: { value: '-1' } })
    expect(amount).toBeInvalid()
  })

  it('场景-008-60：编辑稳定标识时输入框保留焦点', () => {
    mount()
    const field = screen.getAllByLabelText('稳定标识')[0]!
    field.focus()
    fireEvent.change(field, { target: { value: 'ops-new' } })
    expect(field).toHaveFocus()
  })
  it('场景-008-12：切换设置面板保留草稿，并保存完整配置', async () => {
    mount()
    expect(api.promptStorage).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '保存配置' })).toBeDisabled()
    fireEvent.change(screen.getAllByRole('textbox', { name: '显示名称' })[0]!, { target: { value: '重新命名的账号' } })
    fireEvent.click(screen.getByRole('tab', { name: '同步参数' }))
    expect(screen.getByText('有未保存的更改')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: '请求限制' }))
    expect(screen.queryByRole('button', { name: '保存配置' })).toBeNull()
    expect(screen.queryByRole('button', { name: '撤销更改' })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: '账号与分组' }))
    expect(screen.getAllByRole('textbox', { name: '显示名称' })[0]).toHaveValue('重新命名的账号')
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }))
    await waitFor(() => expect(api.saveConfig).toHaveBeenCalledOnce())
    expect(vi.mocked(api.saveConfig).mock.calls[0]![0].accounts[0]!.label).toBe('重新命名的账号')
    await waitFor(() => expect(screen.getByRole('button', { name: '保存配置' })).toBeDisabled())
    expect(screen.getByText(/配置已生效/)).toBeVisible()
    fireEvent.change(screen.getAllByRole('textbox', { name: '显示名称' })[0]!, { target: { value: '继续编辑' } })
    expect(screen.queryByText(/配置已生效/)).toBeNull()
  })
  it('场景-008-12：隐藏面板有无效值时定位错误面板，不发送配置', async () => {
    mount()
    fireEvent.change(screen.getAllByRole('textbox', { name: '显示名称' })[0]!, { target: { value: '' } })
    fireEvent.click(screen.getByRole('tab', { name: '同步参数' }))
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }))
    expect(api.saveConfig).not.toHaveBeenCalled()
    expect(screen.getByRole('tab', { name: '账号与分组' })).toHaveAttribute('aria-selected', 'true')
  })
  it('场景-008-13：危险操作取消不请求，输入确认后才清空', async () => {
    mount()
    fireEvent.click(screen.getByRole('tab', { name: '内容与存储' }))
    fireEvent.click(screen.getByRole('button', { name: '清空全部' }))
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(api.purgePrompts).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '清空全部' }))
    const dialog = screen.getByRole('dialog', { name: '清空全部审计数据' })
    fireEvent.change(within(dialog).getByLabelText('确认文本'), { target: { value: '清空全部' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(api.purgePrompts).toHaveBeenCalledWith({ scope: 'all' }, expect.anything()))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText(/已删除 5 条审计记录/)).toBeInTheDocument()
  })
})

it('场景-003-08/场景-008-75：按账号独立设置余量再均分，保存完整配置', async () => {
  mount()
  const first = screen.getByRole('switch', { name: '账号 1 的余量自动再均分' })
  const second = screen.getByRole('switch', { name: '账号 2 的余量自动再均分' })
  expect(first).not.toBeChecked(); expect(second).not.toBeChecked()
  fireEvent.click(first)
  fireEvent.keyDown(screen.getByRole('tab', { name: '账号与分组' }), { key: 'ArrowRight' })
  fireEvent.click(screen.getByRole('tab', { name: '账号与分组' }))
  expect(first).toBeChecked()
  expect(second).not.toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: '保存配置' }))
  await waitFor(() => expect(api.saveConfig).toHaveBeenCalledOnce())
  expect(vi.mocked(api.saveConfig).mock.calls[0]![0].accounts.map(a => a.redistributionEnabled)).toEqual([true,false])
})
