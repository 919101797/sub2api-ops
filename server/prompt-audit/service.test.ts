// @vitest-environment node
import { expect, it, vi } from 'vitest'
import type { CapturedPrompt, PromptAuditRepository } from './repository.js'
import { PromptAuditService } from './service.js'

const logger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() })

it('场景-006-19：待删图片重试失败不阻断审核关联', async () => {
  const repo = {
    verifySchema: vi.fn(), applyConfiguredRetention: vi.fn(), cleanup: vi.fn(),
    retentionPending: true, retryRetention: vi.fn().mockRejectedValue(new Error('busy')),
    enrich: vi.fn().mockResolvedValue(1), close: vi.fn(),
  }
  const service = new PromptAuditService(repo as unknown as PromptAuditRepository, logger())
  await service.initialize()
  expect(repo.retryRetention).toHaveBeenCalledOnce()
  expect(repo.enrich).toHaveBeenCalledOnce()
  expect(service.stats().retentionPending).toBe(true)
  await service.close()
})

it('场景-006-11：实际队列满载与写入失败、过期、已存分别计数', async () => {
  const gate = Promise.withResolvers<boolean>()
  const insert = vi.fn().mockImplementationOnce(() => gate.promise).mockImplementationOnce(() => gate.promise)
    .mockRejectedValueOnce(new Error('db')).mockResolvedValueOnce(false).mockResolvedValue(true)
  const service = new PromptAuditService({ insert, close: vi.fn() } as unknown as PromptAuditRepository, logger())
  const message = { requestId: 'example', promptText: '测试', media: [] } as unknown as CapturedPrompt
  for (let i = 0; i < 1002; i++) expect(service.enqueue(message)).toBe(true)
  expect(service.enqueue(message)).toBe(false)
  expect(service.stats().http).toMatchObject({queued:1000, writing:2, dropped:1, stored:0, accepted:1002})
  gate.resolve(true)
  await service.close()
  expect(service.stats().http).toMatchObject({queued:0, writing:0, stored:1000, failed:1, dropped:1, skipped:{expired:1}})
})

it('场景-006-08d：跳过重叠的关联周期，失败后在下一周期恢复', async () => {
  vi.useFakeTimers()
  const slow = Promise.withResolvers<number>()
  const enrich = vi.fn().mockReturnValueOnce(slow.promise).mockResolvedValue(0)
  const service = new PromptAuditService({ enrich, close: vi.fn() } as unknown as PromptAuditRepository, logger())
  try {
    service.start()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(enrich).toHaveBeenCalledOnce()
    slow.reject(new Error('timeout'))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(enrich).toHaveBeenCalledTimes(2)
  } finally {
    slow.resolve(0)
    await service.close()
    vi.useRealTimers()
  }
})
