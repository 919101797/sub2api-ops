// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { StateStore } from '../store.js'
import { Sub2ApiClient } from '../sub2api-client.js'
import { QuotaRedistributor } from './redistribution.js'
import type { AccountConfig } from '../../shared/contracts.js'

const directories: string[] = []
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(directories.splice(0).map(p => rm(p, { recursive: true, force: true }))) })
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'quota-redistribution-')); directories.push(dir)
  const path = join(dir, 'state.json'), store = new StateStore(path); await store.initialize()
  const config: AccountConfig = { key: 'one', email: 'one@example.com', label: '账号一', enabled: true, shareCount: 3,
    reserveMode: 'usd', reserveValue: 100, targetGroupIds: [5, 13], redistributionEnabled: true }
  await store.ensureAccounts([config])
  const client = new Sub2ApiClient('http://example.test', 'secret', 1000)
  const groups = [5, 13].map(id => ({ id, name: `Group ${id}`, rate_multiplier: 1, daily_limit_usd: null, weekly_limit_usd: 300, monthly_limit_usd: null }))
  const update = vi.spyOn(client, 'updateGroupWeeklyLimit').mockImplementation(async (group, limit) => { groups.find(g => g.id === group.id)!.weekly_limit_usd = limit; return { ...group, weekly_limit_usd: limit } })
  const input = { resetAt: 2000000000, usedPercent: 40, standardCostUsd: 400, estimatedCycleCapacityUsd: 1000, reserveUsd: 100, resetReady: true,
    groups, subscriptions: [ { id: 1, user_id: 1, group_id: 5, status: 'active' as const, weekly_usage_usd: 300 }, { id: 2, user_id: 2, group_id: 13, status: 'active' as const, weekly_usage_usd: 300 } ] }
  const service = new QuotaRedistributor(client, store, () => config)
  return { config, input, groups, store, client, update, service, path }
}
it('场景-003-09/10：未用授权为零时等额追加，只追加新增容量，消耗已发额度不重复', async () => {
  const f = await fixture()
  await f.service.run(f.config, f.input)
  expect(f.update.mock.calls.map(c => [c[0].id, c[1]])).toEqual([[5,466.66],[13,466.66]])
  expect(f.store.snapshot().accounts.one!.redistribution).toMatchObject({ rounds: 1, totalAddedPerShareUsd: 166.66 })
  await f.service.run(f.config, f.input)
  expect(f.update).toHaveBeenCalledTimes(2)
  await f.service.run(f.config, { ...f.input, standardCostUsd: 500, usedPercent: 50 })
  expect(f.update).toHaveBeenCalledTimes(2)
  await f.service.run(f.config, { ...f.input, subscriptions: f.input.subscriptions.map(s=>({...s,weekly_usage_usd:400})), estimatedCycleCapacityUsd: 1200, standardCostUsd: 600, usedPercent: 50 })
  expect(f.groups.map(g => g.weekly_limit_usd)).toEqual([533.33,533.33])
  expect(f.store.snapshot().accounts.one!.redistribution!.rounds).toBe(2)
  expect(f.store.snapshot().accounts.one!.redistribution).toMatchObject({ committedCapacityUsd: 1099.99, unallocatedUsd: 0.01 })
})
it('场景-003-12：部分失败后重启只继续同一轮，不重复增加已完成组', async () => {
  const f = await fixture()
  f.update.mockImplementationOnce(async group => ({ ...group, weekly_limit_usd: (f.groups[0]!.weekly_limit_usd = 466.66) }))
    .mockRejectedValueOnce(new Error('temporary upstream error'))
  await expect(f.service.run(f.config, f.input)).rejects.toThrow()
  expect(f.store.snapshot().accounts.one!.redistribution!.pending!.completedGroupIds).toEqual([5])
  const store = new StateStore(f.path); await store.initialize(); await store.ensureAccounts([f.config])
  await new QuotaRedistributor(f.client, store, () => f.config).run(f.config, f.input)
  expect(f.update.mock.calls.filter(c => c[0].id === 5)).toHaveLength(1)
  expect(store.snapshot().accounts.one!.redistribution).toMatchObject({ rounds: 1, totalAddedPerShareUsd: 166.66 })
})
it('场景-003-11/13：关闭、不足一美分、上游已满或重置未完成不追加，新周期不继承旧下限', async () => {
  const f = await fixture()
  for (const input of [{ ...f.input, resetReady: false }, { ...f.input, usedPercent: 100 }, { ...f.input, standardCostUsd: 899.99 }]) await f.service.run(f.config, input)
  expect(f.update).not.toHaveBeenCalled()
  f.config.redistributionEnabled = false
  await f.service.run(f.config, f.input)
  expect(f.update).not.toHaveBeenCalled()
  f.config.redistributionEnabled = true
  await f.service.run(f.config, f.input)
  await f.service.run(f.config, { ...f.input, resetAt: f.input.resetAt + 604800, resetReady: false })
  expect(f.store.snapshot().accounts.one!.redistribution!.message).toContain('重置')
  for (const group of f.groups) group.weekly_limit_usd = 300
  await f.service.run(f.config, { ...f.input, resetAt: f.input.resetAt + 604800, standardCostUsd: 700, usedPercent: 70,
    subscriptions: f.input.subscriptions.map(s => ({ ...s, weekly_usage_usd: 300 })) })
  expect(f.store.snapshot().accounts.one!.redistribution).toMatchObject({ rounds: 1, totalAddedPerShareUsd: 66.66 })
  expect(f.groups.map(g => g.weekly_limit_usd)).toEqual([366.66,366.66])
})
it('场景-003-08：个人用量未知时暂停追加', async () => {
  const f = await fixture()
  await f.service.run(f.config, { ...f.input, subscriptions: [{ ...f.input.subscriptions[0]!, weekly_usage_usd: Number.NaN }] })
  expect(f.update).not.toHaveBeenCalled()
})

it('场景-003-09/10：关闭重开、进程重启与估值回落后恢复不重复分配', async () => {
  const f = await fixture()
  await f.service.run(f.config, f.input)
  f.config.redistributionEnabled = false
  await f.service.run(f.config, f.input)
  f.config.redistributionEnabled = true
  const store = new StateStore(f.path); await store.initialize()
  const service = new QuotaRedistributor(f.client, store, () => f.config)
  for (const estimatedCycleCapacityUsd of [1000,800,1000]) await service.run(f.config, { ...f.input, estimatedCycleCapacityUsd })
  expect(f.update).toHaveBeenCalledTimes(2)
  expect(store.snapshot().accounts.one!.redistribution!.rounds).toBe(1)
})

it('场景-003-10：新增容量已被消耗时只发当前余额，不在下一轮重复发放', async () => {
  const f = await fixture()
  await f.service.run(f.config, f.input)
  const next = { ...f.input, subscriptions:f.input.subscriptions.map(s=>({...s,weekly_usage_usd:466.66})), estimatedCycleCapacityUsd: 1200, standardCostUsd: 1000, usedPercent: 85 }
  await f.service.run(f.config, next)
  await f.service.run(f.config, next)
  expect(f.groups.map(g => g.weekly_limit_usd)).toEqual([499.99,499.99])
  expect(f.update).toHaveBeenCalledTimes(4)
  expect(f.store.snapshot().accounts.one!.redistribution).toMatchObject({ committedCapacityUsd: 1099.99, rounds: 2 })
})

it('场景-003-12：上游已写入但响应丢失时，重读绝对目标避免重复追加', async () => {
  const f = await fixture()
  f.update.mockImplementationOnce(async () => { f.groups[0]!.weekly_limit_usd = 466.66; throw new Error('response lost') })
  await expect(f.service.run(f.config, f.input)).rejects.toThrow('response lost')
  await f.service.run(f.config, f.input)
  expect(f.update.mock.calls.filter(c => c[0].id === 5)).toHaveLength(1)
  expect(f.groups.map(g => g.weekly_limit_usd)).toEqual([466.66,466.66])
  expect(f.store.snapshot().accounts.one!.redistribution!.rounds).toBe(1)
})

it('场景-003-12：已发轮次或在途计划缺少容量水位时停止，不重复发放', async () => {
  const f = await fixture()
  await f.service.run(f.config, f.input)
  const calls = f.update.mock.calls.length
  await f.store.updateAccount('one', account => { delete account.redistribution!.committedCapacityUsd })
  await expect(f.service.run(f.config, f.input)).rejects.toThrow('容量水位')
  expect(f.update).toHaveBeenCalledTimes(calls)
  await f.store.updateAccount('one', account => {
    account.redistribution!.rounds = 0
    account.redistribution!.pending = { id: 'incomplete', startedAt: new Date().toISOString(), perShareUsd: 1,
      targets: [{ groupId: 5, limitUsd: 500 }], completedGroupIds: [], committedCapacityUsd: Number.NaN }
  })
  await expect(f.service.run(f.config, f.input)).rejects.toThrow('容量水位')
  expect(f.update).toHaveBeenCalledTimes(calls)
})

it('场景-003-15：三人原授权已占满预算，不能再追加', async () => {
  const f = await fixture()
  f.input.subscriptions[0]!.weekly_usage_usd = 100
  f.input.subscriptions[1]!.weekly_usage_usd = 50
  f.input.subscriptions.push({ ...f.input.subscriptions[0]!, id: 3, weekly_usage_usd: 250 })
  await f.service.run(f.config, f.input)
  expect(f.update).not.toHaveBeenCalled()
  expect(f.store.account('one')!.redistribution!.unallocatedUsd).toBe(0)
})
it('成员增加且预算不足时暂停未完成轮次', async () => {
  const f = await fixture()
  f.update.mockRejectedValueOnce(new Error('busy'))
  await expect(f.service.run(f.config, f.input)).rejects.toThrow()
  f.input.subscriptions.push({ ...f.input.subscriptions[0]!, id: 3, weekly_usage_usd: 0 })
  await f.service.run(f.config, f.input)
  expect(f.update).toHaveBeenCalledOnce()
})

it('场景-003-08：两人均未用完时仅追加扣除未用授权后的 50 美元，三份各 16.66', async () => {
  const { input, config, service, groups, update } = await fixture()
  input.subscriptions[0]!.weekly_usage_usd = 100
  input.subscriptions[1]!.weekly_usage_usd = 50
  await service.run(config, input)
  expect(groups.map(group => group.weekly_limit_usd)).toEqual([316.66, 316.66])
  await service.run(config, input)
  expect(update).toHaveBeenCalledTimes(2)
})
