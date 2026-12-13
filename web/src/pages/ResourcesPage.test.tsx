import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { ResourcesPage } from './ResourcesPage'
import { api } from '@/lib/api'
vi.mock('@/components/RuntimeSettingsPanel', () => ({
  RuntimeSettingsPanel: () => <input aria-label="运行参数草稿" />,
}))
vi.mock('@/lib/api', () => ({ api: { resources: vi.fn() } }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
it('场景-011-04/05、场景-008-74：区分采样中断和资源零值，保留历史查询入口', async () => {
  vi.mocked(api.resources).mockResolvedValue({
    generatedAt: new Date().toISOString(),
    firstRecordedAt: null,
    sampleIntervalSeconds: 15,
    retentionDays: 7,
    bucketSeconds: 15,
    sampleCount: 0,
    stale: true,
    latest: null,
    points: [],
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ResourcesPage />
    </QueryClientProvider>,
  )
  expect(await screen.findByRole('alert')).toHaveTextContent('采样中断')
  expect(screen.getByText('此时段暂无采样记录')).toBeInTheDocument()
  expect(screen.getByLabelText('开始时间')).toBeInTheDocument()
  const toggle = screen.getByRole('button', { name: '运行参数' })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(toggle)
  fireEvent.change(screen.getByLabelText('运行参数草稿'), { target: { value: '16' } })
  fireEvent.click(toggle)
  fireEvent.click(toggle)
  expect(screen.getByLabelText('运行参数草稿')).toHaveValue('16')
  fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: '查询历史' }))
  expect(screen.getByText(/请选择不超过七天/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '7 天' }))
  expect(screen.queryByText(/请选择不超过七天/)).toBeNull()
  const controls = within(screen.getByRole('group', { name: '资源时间范围' }))
  expect(controls.getByRole('button', { pressed: true })).toHaveTextContent('7 天')
  fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '2026-08-20T10:00' } })
  fireEvent.change(screen.getByLabelText('结束时间'), { target: { value: '2026-08-20T11:00' } })
  fireEvent.click(screen.getByRole('button', { name: '查询历史' }))
  expect(controls.queryByRole('button', { pressed: true })).toBeNull()
  fireEvent.click(controls.getByRole('button', { name: '6 小时' }))
  expect(controls.getByRole('button', { pressed: true })).toHaveTextContent('6 小时')
  expect(await screen.findByText('15 秒采样 · 保留 7 天')).toBeInTheDocument()
})
it('场景-011-04：首个磁盘速率未知时不显示零，并提供容器总内存', async () => {
  vi.mocked(api.resources).mockResolvedValue({
    generatedAt: new Date().toISOString(),
    firstRecordedAt: null,
    sampleIntervalSeconds: 15,
    retentionDays: 7,
    bucketSeconds: 15,
    sampleCount: 1,
    stale: false,
    points: [],
    latest: {
      at: new Date().toISOString(),
      bootId: 'boot',
      containers: [],
      host: {
        totalBytes: 2000,
        availableBytes: 1000,
        swapTotalBytes: 4000,
        swapUsedBytes: 0,
        swapInBytesPerSecond: null,
        swapOutBytesPerSecond: null,
      },
      disks: [{ device: 'vda', readAwaitMs: null, writeAwaitMs: null, busyPercent: null }],
    },
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ResourcesPage />
    </QueryClientProvider>,
  )
  await screen.findByText('独立采样运行中')
  const metrics = within(screen.getByLabelText('当前宿主机资源'))
  expect(metrics.queryByText('0.0 ms')).not.toBeInTheDocument()
  expect(screen.getByRole('columnheader', { name: '当前总内存' })).toBeInTheDocument()
})

it('场景-011-11：逐点查看曲线，断档不连线，分清缺值与零', async () => {
  const points = [7, null, 0].map((diskAwaitMs, i) => {
    const at = new Date(1800000000000 + i * 60000).toISOString()
    return {
      at,
      lastAt: at,
      gap: i === 2,
      diskAwaitMs,
      availableBytes: 1048576,
      swapUsedBytes: 0,
      swapInBytesPerSecond: null,
      swapOutBytesPerSecond: null,
      containers: {},
    }
  })
  vi.mocked(api.resources).mockResolvedValue({
    generatedAt: new Date().toISOString(),
    firstRecordedAt: null,
    sampleIntervalSeconds: 15,
    retentionDays: 7,
    bucketSeconds: 15,
    sampleCount: 3,
    stale: true,
    latest: null,
    points,
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ResourcesPage />
    </QueryClientProvider>,
  )
  const chart = await screen.findByRole('slider', { name: '磁盘读写平均延迟' })
  expect(chart.getAttribute('aria-valuetext')).toContain('0.0 ms')
  fireEvent.keyDown(chart, { key: 'ArrowLeft' })
  expect(chart.getAttribute('aria-valuetext')).toContain('无数据')
  fireEvent.keyDown(chart, { key: 'Home' })
  expect(chart.getAttribute('aria-valuetext')).toContain('7.0 ms')
  fireEvent.keyDown(chart, { key: 'End' })
  expect(chart.getAttribute('aria-valuetext')).toContain('0.0 ms')
  const memory = screen.getByRole('slider', { name: '可用内存' })
  expect(memory.getAttribute('aria-valuetext')).toContain('1.0 MiB')
  expect(memory.querySelector('.resource-chart__line')?.getAttribute('d')?.match(/M/g)).toHaveLength(2)
  // 场景-008-78：末尾的孤立点与前两次采样之间有中断，填色不跨过间隔。
  expect(memory.querySelector('.resource-chart__area')?.getAttribute('d')?.match(/Z/g)).toHaveLength(1)
  expect(memory.querySelectorAll('.resource-chart__point')).toHaveLength(1)
  expect(api.resources).toHaveBeenCalledOnce()
})

it('场景-011-11a：修改查询草稿、打开参数不重新扫描历史，切换容器只更新该曲线', async () => {
  const readDisk = vi.fn(() => 5)
  const readContainer = vi.fn(() => 1048576)
  const points = Array.from({ length: 480 }, (_, i) => {
    const at = new Date(1800000000000 + i * 60000).toISOString()
    return {
      at, lastAt: at, gap: false, availableBytes: 1, swapUsedBytes: 0, swapInBytesPerSecond: 0,
      swapOutBytesPerSecond: 0, get diskAwaitMs() { return readDisk() },
      containers: { sub2api: 0, get database() { return readContainer() } },
    }
  })
  vi.mocked(api.resources).mockResolvedValue({
    generatedAt: new Date().toISOString(), firstRecordedAt: null, sampleIntervalSeconds: 15,
    retentionDays: 7, bucketSeconds: 60, sampleCount: points.length, stale: false, latest: null, points,
  })
  render(<QueryClientProvider client={new QueryClient()}><ResourcesPage /></QueryClientProvider>)
  await screen.findByRole('slider', { name: 'sub2api' })
  readDisk.mockClear()
  readContainer.mockClear()
  fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: '运行参数' }))
  expect(readContainer).not.toHaveBeenCalled()
  expect(readDisk).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByRole('combobox', { name: '查看容器曲线' }), { key: 'ArrowDown' })
  fireEvent.click(screen.getByRole('option', { name: 'database' }))
  expect(screen.getByRole('slider', { name: 'database' })).toHaveAttribute('aria-valuetext', expect.stringContaining('1.0 MiB'))
  expect(readContainer).toHaveBeenCalledTimes(points.length)
  expect(readDisk).not.toHaveBeenCalled()
  expect(api.resources).toHaveBeenCalledOnce()
})
