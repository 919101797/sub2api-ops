import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PromptAuditListResponse } from '@shared/contracts'
import { api } from '@/lib/api'
import { InputHealthPage } from './InputHealthPage'

vi.mock('@/lib/api', () => ({
  api: {
    prompts: vi.fn(),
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
  beforeEach(() => {
    vi.mocked(api.prompts).mockResolvedValue(response)
    vi.mocked(api.promptFilterOptions).mockResolvedValue({ users: [], groups: [{ id: 14, name: '审核分组' }] })
  })

  it('场景-006-07/008-80：修改筛选草稿后只在点击查询时请求', async () => {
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
      expect(control.closest('.ops-select__control')?.querySelector('.lg-glass')).toHaveAttribute('aria-hidden', 'true')
    }
    const range = screen.getByRole('button', { name: '选择日期时间范围' })
    expect(range.querySelector('.lg-glass')).toHaveAttribute('aria-hidden', 'true')
    fireEvent.click(range)
    const popover = screen.getByRole('dialog', { name: '选择日期时间范围' })
    expect(popover.querySelector(':scope > .lg-glass')).toHaveAttribute('aria-hidden', 'true')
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
