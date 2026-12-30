import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Profiler } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PromptAuditListResponse } from '@shared/contracts'
import { api } from '@/lib/api'
import { promptFixture, promptsFixture, sessionFixture } from '@/test/fixtures'
import { InputHealthPage } from './InputHealthPage'

vi.mock('@/lib/api', () => ({
  api: {
    prompts: vi.fn(),
    promptDetail: vi.fn(),
    promptSession: vi.fn(),
    promptFilterOptions: vi.fn(),
    unbanPromptUser: vi.fn(),
  },
}))

const response: PromptAuditListResponse = {
  generatedAt: '2026-08-31T00:00:00.000Z',
  range: 'day',
  page: 1,
  pageSize: 30,
  total: 0,
  totals: { records: 0, reviewed: 0, notRequired: 0, pending: 0, clear: 0, flagged: 0, error: 0, users: 0 },
  timeline: [],
  items: [],
}

describe('InputHealthPage filters', () => {
  afterEach(cleanup)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.prompts).mockResolvedValue(response)
    vi.mocked(api.promptFilterOptions).mockResolvedValue({ users: [], groups: [{ id: 14, name: '审核分组' }] })
  })

  it('场景-006-07a/23：输入关键词不重绘记录，回到有效页后不补发列表查询', async () => {
    const client = new QueryClient()
    const commits = vi.fn()
    vi.mocked(api.prompts).mockResolvedValueOnce({ ...promptsFixture, total: 45 }).mockResolvedValue(promptsFixture)
    render(<QueryClientProvider client={client}><Profiler id="audit" onRender={commits}>
      <InputHealthPage retention={{ maxRequestBodyMiB: 10, normalRetentionDays: 5, riskRetentionDays: 30 }} />
    </Profiler></QueryClientProvider>)
    await screen.findByText(/筛选后共 45 条/)
    commits.mockClear()
    const search = screen.getByPlaceholderText('搜索审计记录')
    for (const value of ['会', '会议', '会议纪要 ']) fireEvent.change(search, { target: { value } })
    expect(commits).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    await screen.findByText(/筛选后共 3 条 · 第 1/)
    expect(screen.getByRole('button', { name: '上一页' })).toBeDisabled()
    expect(api.prompts).toHaveBeenCalledTimes(2)
    expect(search).toHaveValue('会议纪要 ')
    fireEvent.click(screen.getByRole('button', { name: '查询审计记录' }))
    await waitFor(() => expect(api.prompts).toHaveBeenCalledTimes(3))
    expect(api.prompts).toHaveBeenLastCalledWith(expect.objectContaining({ search: '会议纪要', page: 1 }))
    await waitFor(() => expect(client.getQueryCache().findAll({ queryKey: ['prompts'] })).toHaveLength(1))
  })

  it('场景-006-21b：查看多页会话后关闭，释放正文和会话，再次打开只读第一页', async () => {
    const client = new QueryClient()
    vi.mocked(api.prompts).mockResolvedValue({ ...promptsFixture, items: [promptFixture] })
    vi.mocked(api.promptDetail).mockResolvedValue({ ...promptFixture, promptText: '详情样例', media: [] })
    vi.mocked(api.promptSession).mockResolvedValueOnce({ ...sessionFixture, nextCursor: 'more' })
      .mockResolvedValueOnce({ ...sessionFixture, items: [{ ...promptFixture, id: 'extra' }] }).mockResolvedValue(sessionFixture)
    render(<QueryClientProvider client={client}><InputHealthPage retention={{ maxRequestBodyMiB: 10, normalRetentionDays: 5, riskRetentionDays: 30 }} /></QueryClientProvider>)
    fireEvent.click(await screen.findByRole('button', { name: /的内容详情/ }))
    await screen.findByText('详情样例')
    fireEvent.click(screen.getByRole('button', { name: '关闭内容详情' }))
    await waitFor(() => expect(client.getQueryCache().find({ queryKey: ['prompt-detail', promptFixture.id] })).toBeUndefined())
    const open = screen.getByRole('button', { name: /查看会话/ })
    fireEvent.click(open)
    fireEvent.click(await screen.findByRole('button', { name: '加载更多记录' }))
    await screen.findByText(/已加载 4 /)
    fireEvent.click(screen.getByRole('button', { name: '关闭会话统计' }))
    await waitFor(() => expect(client.getQueryCache().findAll({ queryKey: ['prompt-session'] })).toHaveLength(0))
    fireEvent.click(open)
    await screen.findByText(/已加载 3 /)
    expect(api.promptSession).toHaveBeenCalledTimes(3)
  })

  it('场景-006-08b：加载不误报为空，超时不自动重发，保留筛选和手动重试', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 0 } } })
    let fail!: (reason: Error) => void
    vi.mocked(api.prompts).mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject }))
    render(<QueryClientProvider client={client}><InputHealthPage retention={{ maxRequestBodyMiB: 10, normalRetentionDays: 5, riskRetentionDays: 30 }} /></QueryClientProvider>)
    expect(screen.getByText('正在查询审计记录')).toBeVisible()
    expect(screen.queryByText('当前时间范围还没有内容记录')).toBeNull()
    expect(screen.queryByText(/筛选后共/)).toBeNull()
    fail(new Error('审计查询超时'))
    expect(await screen.findByRole('alert')).toHaveTextContent('审计查询超时')
    expect(api.prompts).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('combobox', { name: '按审核状态过滤' })).toBeEnabled()
    expect(screen.queryByText('没有匹配的审计记录')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('没有匹配的审计记录')).toBeVisible()
    expect(screen.getByText(/筛选后共 0 条/)).toBeVisible()
    expect(api.prompts).toHaveBeenCalledTimes(2)

    let finish!: (data: PromptAuditListResponse) => void
    vi.mocked(api.prompts).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    fireEvent.change(screen.getByPlaceholderText('搜索审计记录'), { target: { value: '会议纪要' } })
    fireEvent.click(screen.getByRole('button', { name: '查询审计记录' }))
    expect(await screen.findByText('正在查询审计记录')).toBeVisible()
    expect(screen.queryByText(/筛选后共/)).toBeNull()
    finish(response)
    expect(await screen.findByText(/筛选后共 0 条/)).toBeVisible()
  })

  it('场景-006-07/008-80/100：修改筛选草稿后只在点击查询时请求', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}><InputHealthPage retention={{ maxRequestBodyMiB: 10, normalRetentionDays: 5, riskRetentionDays: 30 }} /></QueryClientProvider>)
    await waitFor(() => expect(api.prompts).toHaveBeenCalledTimes(1))

    const collapse = await screen.findByRole('button', { name: '收起趋势' })
    await screen.findByText('当前时间范围还没有内容记录')
    expect(document.querySelector('.prompt-risk-readout strong')).toHaveTextContent('—')
    expect(document.querySelector('.risk-scale')).toBeNull()
    fireEvent.click(collapse)
    expect(screen.queryByRole('img', { name: '输入记录趋势' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '展开趋势' }))
    expect(screen.getByRole('img', { name: '输入记录趋势' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '检索' })).toBeNull()
    const status = screen.getByRole('combobox', { name: '按审核状态过滤' })
    for (const control of screen.getAllByRole('combobox')) {
      expect(control.closest('.ops-select__control')?.querySelector('canvas[aria-hidden="true"]')).toHaveAttribute('aria-hidden', 'true')
    }
    const range = screen.getByRole('button', { name: '选择日期时间范围' })
    expect(range.querySelector('canvas[aria-hidden="true"]')).toHaveAttribute('aria-hidden', 'true')
    fireEvent.click(range)
    const popover = screen.getByRole('dialog', { name: '选择日期时间范围' })
    expect(popover.querySelector(':scope > .glass-scroll')).toContainElement(screen.getByRole('button', { name: '确认时间' }))
    expect(popover.querySelector(':scope > canvas[aria-hidden="true"]')).toHaveAttribute('aria-hidden', 'true')
    fireEvent.click(range)
    fireEvent.mouseDown(status)
    expect(screen.getAllByRole('option', { selected: true })).toHaveLength(5)
    fireEvent.click(screen.getByRole('option', { name: '风险' }))
    expect(screen.getAllByRole('option', { selected: true })).toHaveLength(4)
    fireEvent.keyDown(status, { key: 'Escape' })
    fireEvent.mouseDown(screen.getByLabelText('按分组过滤'))
    fireEvent.click(await screen.findByText('#14 · 审核分组'))
    await Promise.resolve()
    expect(api.prompts).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '查询审计记录' }))
    await waitFor(() => expect(api.prompts).toHaveBeenCalledTimes(2))
    expect(api.prompts).toHaveBeenLastCalledWith(expect.objectContaining({
      groupId: 14, statuses: ['pending', 'clear', 'not_required', 'error'],
    }))
  })
})
