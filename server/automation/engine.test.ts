// @vitest-environment node

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ServiceConfig } from '../../shared/contracts.js'
import { StateStore } from '../store.js'
import { loadConfig, saveConfig } from '../config.js'
import { Sub2ApiClient, Sub2ApiError, type UpstreamUser } from '../sub2api-client.js'
import { AutomationEngine } from './engine.js'

const temporaryDirectories: string[] = []
const readUsers = vi.fn<() => Promise<UpstreamUser[]>>()
const persistConfig = vi.fn<(config: ServiceConfig) => Promise<void>>().mockResolvedValue(undefined)
beforeEach(() => { readUsers.mockReset().mockResolvedValue([]); persistConfig.mockClear() })

const config: ServiceConfig = {
  version: 11,
  fixedGroupIds: [10, 11],
  resetSync: {
    intervalSeconds: 180,
    requestTimeoutSeconds: 25,
    resetAtToleranceSeconds: 300,
    usageDropTolerancePercent: 0.5,
    autoUseResetCredit: true,
    resetCreditLeadMinutes: 30,
  },
  capacitySync: {
    intervalSeconds: 600,
    minimumUsedPercent: 5,
    minimumChangeUsd: 1,
  },
  promptAudit: { maxRequestBodyMiB: 10, normalRetentionDays: 7, riskRetentionDays: 60 },
  userConcurrencySchedule: {
    enabled: false,
    timezone: 'Asia/Singapore',
    peakWindows: [{ start: '11:00', end: '12:00' }, { start: '14:00', end: '17:00' }],
    peakConcurrency: 3,
    idleConcurrency: 5,
    peakRpm: 30,
    idleRpm: 40,
    exemptUserIds: [],
  },
  accounts: [{
    key: '163',
    email: 'one@example.com',
    label: '163.com 主账号',
    shareCount: 3,
    redistributionEnabled: false,
    reserveMode: 'usd',
    reserveValue: 120,
    targetGroupIds: [5, 13],
    enabled: true,
  }],
}

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('AutomationEngine capacity synchronization', () => {
  it('场景-003-14：基础周限只写入差额达到最小变动的分组', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'quota-sync-threshold-'))
    temporaryDirectories.push(directory)
    const store = new StateStore(join(directory, 'state.json'))
    await store.initialize()
    const client = new Sub2ApiClient('http://example.test', 'test-key', 1000)
    const settings = structuredClone(config)
    settings.accounts[0]!.reserveValue = 100
    const engine = new AutomationEngine(settings, client, store, readUsers, persistConfig)
    await engine.initialize()
    await store.updateAccount('163', account => { account.accountId = 5 })
    vi.spyOn(client, 'openAIQuota').mockResolvedValue({
      rate_limit: { primary_window: { reset_at: 2_000_000_000, used_percent: 40 } }, fetched_at: 1_999_900_000,
    })
    vi.spyOn(client, 'accountUsage').mockResolvedValue({
      seven_day: { utilization: 0.4, resets_at: null, window_stats: { standard_cost: 400 } },
    })
    vi.spyOn(client, 'activeSubscriptions').mockResolvedValue([])
    vi.spyOn(client, 'group').mockImplementation(async id => ({
      id, name: String(id), rate_multiplier: 1, daily_limit_usd: null, monthly_limit_usd: null,
      weekly_limit_usd: id === 5 ? 299.01 : 299,
    }))
    const update = vi.spyOn(client, 'updateGroupWeeklyLimit').mockImplementation(async (group, limit) => ({
      ...group, weekly_limit_usd: limit,
    }))
    await engine.run('capacity')
    expect(update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 13 }), 300)
    expect(store.snapshot().jobs.capacity.failures).toBe(0)
  })

  it('backfills an initial estimate while usage remains in an already sampled eligible bucket', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'quota-sync-engine-'))
    temporaryDirectories.push(directory)
    const store = new StateStore(join(directory, 'state.json'))
    await store.initialize()
    const client = new Sub2ApiClient('http://example.test', 'test-key', 1_000)
    const engine = new AutomationEngine(config, client, store, readUsers, persistConfig)
    await engine.initialize()

    await store.updateAccount('163', (account) => {
      account.accountId = 5
      account.capacity = {
        observedAt: '2026-08-24T06:52:44.976Z',
        resetAt: 1_787_801_340,
        usedPercent: 6,
        localStandardCostUsd: 176.28,
        reserveUsd: 120,
        shareCount: 3,
        activeSubscriptions: 0,
        status: 'insufficient-sample',
        message: '使用率仍在 6% 桶内，仅采样，未更新分组',
        groups: [],
        estimationSamples: [
          { observedAt: '2026-08-24T04:20:22.682Z', usedPercent: 5, percentBucket: 5, standardCostUsd: 120 },
          { observedAt: '2026-08-24T06:52:44.976Z', usedPercent: 6, percentBucket: 6, standardCostUsd: 150 },
        ],
      }
    })

    vi.spyOn(client, 'openAIQuota').mockResolvedValue({
      rate_limit: { primary_window: { reset_at: 1_787_801_352, used_percent: 6.4 } },
      fetched_at: 1_777_000_000,
    })
    vi.spyOn(client, 'accountUsage').mockResolvedValue({
      seven_day: { utilization: 0.064, resets_at: null, window_stats: { standard_cost: 160 } },
    })
    vi.spyOn(client, 'activeSubscriptions').mockResolvedValue([])
    vi.spyOn(client, 'group').mockImplementation(async (groupId) => ({
      id: groupId,
      name: `Group ${groupId}`,
      rate_multiplier: 1,
      daily_limit_usd: null,
      weekly_limit_usd: null,
      monthly_limit_usd: null,
    }))
    const updateSpy = vi.spyOn(client, 'updateGroupWeeklyLimit').mockImplementation(async (group, weeklyLimitUsd) => ({
      ...group,
      weekly_limit_usd: weeklyLimitUsd,
    }))

    await engine.run('capacity')

    expect(store.snapshot().accounts['163']?.capacity).toMatchObject({
      status: 'updated',
      message: '已更新 2 个分组',
      estimatedCycleCapacityUsd: 2_450,
      allocatableCapacityUsd: 2_330,
      perShareCapacityUsd: 776.67,
    })
    expect(updateSpy).toHaveBeenCalledTimes(2)
    expect(updateSpy).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: 5 }), 776.67)
    expect(updateSpy).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 13 }), 776.67)
  })

  it('keeps the last stable estimate when reset_at jitters after samples were lost', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'quota-sync-engine-'))
    temporaryDirectories.push(directory)
    const store = new StateStore(join(directory, 'state.json'))
    await store.initialize()
    const client = new Sub2ApiClient('http://example.test', 'test-key', 1_000)
    const engine = new AutomationEngine(config, client, store, readUsers, persistConfig)
    await engine.initialize()

    await store.updateAccount('163', (account) => {
      account.accountId = 5
      account.reset.cycles = [{
        resetAt: 1_787_801_340,
        startAt: 1_787_196_540,
        status: 'current',
        observedAt: '2026-08-20T03:06:00.000Z',
        usedPercent: 12,
        usageUsd: 283.46,
        estimatedCycleCapacityUsd: 2_362.18,
        reserveUsd: 120,
        allocatableCapacityUsd: 2_242.18,
        perShareCapacityUsd: 747.39,
      }]
      account.capacity = {
        observedAt: '2026-08-21T03:20:00.000Z',
        resetAt: 1_787_801_349,
        usedPercent: 15,
        localStandardCostUsd: 352.07,
        reserveUsd: 120,
        shareCount: 3,
        activeSubscriptions: 0,
        status: 'insufficient-sample',
        message: '已采集 1/3 个不同使用率样本',
        groups: [],
        estimationSamples: [{
          observedAt: '2026-08-21T03:20:00.000Z',
          usedPercent: 15,
          percentBucket: 15,
          standardCostUsd: 352.07,
        }],
      }
    })

    vi.spyOn(client, 'openAIQuota').mockResolvedValue({
      rate_limit: { primary_window: { reset_at: 1_787_801_352, used_percent: 15.4 } },
      fetched_at: 1_777_000_000,
    })
    vi.spyOn(client, 'accountUsage').mockResolvedValue({
      seven_day: { utilization: 0.154, resets_at: null, window_stats: { standard_cost: 354.02 } },
    })
    vi.spyOn(client, 'activeSubscriptions').mockResolvedValue([])
    const groupSpy = vi.spyOn(client, 'group')
    const updateSpy = vi.spyOn(client, 'updateGroupWeeklyLimit')

    await engine.run('capacity')

    const account = store.snapshot().accounts['163']!
    expect(account.capacity).toMatchObject({
      resetAt: 1_787_801_340,
      status: 'unchanged',
      estimatedCycleCapacityUsd: 2_362.18,
      reserveUsd: 120,
      allocatableCapacityUsd: 2_242.18,
      perShareCapacityUsd: 747.39,
    })
    expect(account.capacity?.estimationSamples?.map((sample) => sample.percentBucket)).toEqual([15])
    expect(account.reset.cycles).toHaveLength(1)
    expect(account.reset.cycles?.[0]).toMatchObject({
      resetAt: 1_787_801_340,
      estimatedCycleCapacityUsd: 2_362.18,
      perShareCapacityUsd: 747.39,
    })
    expect(groupSpy).not.toHaveBeenCalled()
    expect(updateSpy).not.toHaveBeenCalled()
  })

  it('场景-003-06：切换为百分比预留后在同一使用率桶内重算', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'quota-sync-engine-'))
    temporaryDirectories.push(directory)
    const store = new StateStore(join(directory, 'state.json'))
    await store.initialize()
    const client = new Sub2ApiClient('http://example.test', 'test-key', 1_000)
    const changedConfig: ServiceConfig = {
      ...config,
      accounts: [{ ...config.accounts[0]!, reserveMode: 'percent', reserveValue: 12 }],
    }
    const engine = new AutomationEngine(changedConfig, client, store, readUsers, persistConfig)
    await engine.initialize()

    await store.updateAccount('163', (account) => {
      account.accountId = 5
      account.capacity = {
        observedAt: '2026-08-24T06:52:44.976Z',
        resetAt: 1_787_801_340,
        usedPercent: 6,
        localStandardCostUsd: 150,
        estimatedCycleCapacityUsd: 2_500,
        reserveUsd: 120,
        allocatableCapacityUsd: 2_380,
        perShareCapacityUsd: 793.33,
        shareCount: 3,
        activeSubscriptions: 0,
        status: 'unchanged',
        message: '分组周限已是最新值',
        groups: [],
        estimationSamples: [
          { observedAt: '2026-08-24T06:52:44.976Z', usedPercent: 6, percentBucket: 6, standardCostUsd: 150 },
        ],
      }
    })

    vi.spyOn(client, 'openAIQuota').mockResolvedValue({
      rate_limit: { primary_window: { reset_at: 1_787_801_352, used_percent: 6.4 } },
      fetched_at: 1_777_000_000,
    })
    vi.spyOn(client, 'accountUsage').mockResolvedValue({
      seven_day: { utilization: 0.064, resets_at: null, window_stats: { standard_cost: 160 } },
    })
    vi.spyOn(client, 'activeSubscriptions').mockResolvedValue([])
    vi.spyOn(client, 'group').mockImplementation(async (groupId) => ({
      id: groupId,
      name: `Group ${groupId}`,
      rate_multiplier: 1,
      daily_limit_usd: null,
      weekly_limit_usd: null,
      monthly_limit_usd: null,
    }))
    vi.spyOn(client, 'updateGroupWeeklyLimit').mockImplementation(async (group, weeklyLimitUsd) => ({
      ...group,
      weekly_limit_usd: weeklyLimitUsd,
    }))

    await engine.run('capacity')

    expect(store.snapshot().accounts['163']?.capacity).toMatchObject({
      reserveUsd: 300,
      estimatedCycleCapacityUsd: 2_500,
      allocatableCapacityUsd: 2_200,
      perShareCapacityUsd: 733.33,
    })
  })
})

describe('AutomationEngine user concurrency schedule', () => {
  it('场景-009-09：只读查询失败时不写入任何限制并记录错误', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'quota-sync-user-limits-'))
    temporaryDirectories.push(directory)
    const store = new StateStore(join(directory, 'state.json'))
    await store.initialize()
    const client = new Sub2ApiClient('http://example.test', 'test-key', 1_000)
    const engine = new AutomationEngine({ ...config, userConcurrencySchedule: { ...config.userConcurrencySchedule, enabled: true } }, client, store, readUsers, persistConfig)
    await engine.initialize()
    readUsers.mockRejectedValueOnce(new Error('read-only database unavailable'))
    const write = vi.spyOn(client, 'batchSetUserLimits')
    await expect(engine.runUserConcurrency()).rejects.toThrow('read-only database unavailable')
    expect(write).not.toHaveBeenCalled()
    expect(store.snapshot().events[0]).toMatchObject({ severity: 'error', category: 'concurrency' })
  })

  it('场景-009-08：独立读取当前限制并保留高峰、豁免和禁用规则', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'quota-sync-engine-'))
    temporaryDirectories.push(directory)
    const store = new StateStore(join(directory, 'state.json'))
    await store.initialize()
    const client = new Sub2ApiClient('http://example.test', 'test-key', 1_000)
    const enabledConfig: ServiceConfig = {
      ...config,
      userConcurrencySchedule: { ...config.userConcurrencySchedule, enabled: true, peakConcurrency: 2, idleConcurrency: 7, peakRpm: 30, idleRpm: 40, exemptUserIds: [2] },
    }
    const engine = new AutomationEngine(enabledConfig, client, store, readUsers, persistConfig)
    await engine.initialize()

    readUsers.mockResolvedValue([
      { id: 1, email: 'one@example.com', username: 'one', role: 'user', status: 'active', concurrency: 5, rpm_limit: 30 },
      { id: 2, email: 'two@example.com', username: 'two', role: 'user', status: 'active', concurrency: 3, rpm_limit: 30 },
      { id: 3, email: 'three@example.com', username: 'three', role: 'user', status: 'disabled', concurrency: 5, rpm_limit: 0 },
      { id: 4, email: 'four@example.com', username: 'four', role: 'user', status: 'active', concurrency: 2, rpm_limit: 0 },
    ])
    const update = vi.spyOn(client, 'batchSetUserLimits').mockImplementation(async ids => ids.length)

    await engine.runUserConcurrency(new Date('2026-08-26T14:30:00+08:00'))

    expect(update).toHaveBeenCalledTimes(2)
    expect(update).toHaveBeenNthCalledWith(1, [1, 4], { concurrency: 2, rpmLimit: 30 })
    expect(update).toHaveBeenNthCalledWith(2, [2], { concurrency: 7, rpmLimit: 0 })
    expect(store.snapshot().events[0]).toMatchObject({
      category: 'concurrency',
      severity: 'success',
      details: { peakUsers: 2, defaultUsers: 0, exemptUsers: 1, peakConcurrency: 2, idleConcurrency: 7, peakRpm: 30, idleRpm: 40, period: 'peak' },
    })
  })

  it('场景-009-07：豁免用户在闲时也保持闲时并发且 RPM 不限', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'quota-sync-engine-'))
    temporaryDirectories.push(directory)
    const store = new StateStore(join(directory, 'state.json'))
    await store.initialize()
    const client = new Sub2ApiClient('http://example.test', 'test-key', 1_000)
    const enabledConfig: ServiceConfig = {
      ...config,
      userConcurrencySchedule: { ...config.userConcurrencySchedule, enabled: true, idleConcurrency: 7, idleRpm: 40, exemptUserIds: [2] },
    }
    const engine = new AutomationEngine(enabledConfig, client, store, readUsers, persistConfig)
    await engine.initialize()

    readUsers.mockResolvedValue([
      { id: 2, email: 'two@example.com', username: 'two', role: 'user', status: 'active', concurrency: 7, rpm_limit: 40 },
    ])
    const update = vi.spyOn(client, 'batchSetUserLimits').mockResolvedValue(1)

    await engine.runUserConcurrency(new Date('2026-08-26T12:30:00+08:00'))

    expect(update).toHaveBeenCalledOnce()
    expect(update).toHaveBeenCalledWith([2], { concurrency: 7, rpmLimit: 0 })
  })

  it('restores active users to the editable idle limit when an enabled schedule is disabled', async () => {
    vi.useFakeTimers()
    const directory = await mkdtemp(join(tmpdir(), 'quota-sync-engine-'))
    temporaryDirectories.push(directory)
    const store = new StateStore(join(directory, 'state.json'))
    await store.initialize()
    const client = new Sub2ApiClient('http://example.test', 'test-key', 1_000)
    const enabledConfig: ServiceConfig = {
      ...config,
      userConcurrencySchedule: { ...config.userConcurrencySchedule, enabled: true, peakConcurrency: 2, idleConcurrency: 7, peakRpm: 30, idleRpm: 40, exemptUserIds: [] },
    }
    const engine = new AutomationEngine(enabledConfig, client, store, readUsers, persistConfig)
    await engine.initialize()

    readUsers.mockResolvedValue([
      { id: 1, email: 'one@example.com', username: 'one', role: 'user', status: 'active', concurrency: 2, rpm_limit: 30 },
      { id: 2, email: 'two@example.com', username: 'two', role: 'user', status: 'active', concurrency: 7, rpm_limit: 40 },
    ])
    const update = vi.spyOn(client, 'batchSetUserLimits').mockResolvedValue(1)

    await engine.replaceConfig({
      ...enabledConfig,
      userConcurrencySchedule: { ...config.userConcurrencySchedule, enabled: false, peakConcurrency: 2, idleConcurrency: 7, peakRpm: 30, idleRpm: 40, exemptUserIds: [] },
    })
    engine.stop()
    await store.update(() => undefined)
    vi.useRealTimers()

    expect(update).toHaveBeenCalledOnce()
    expect(update).toHaveBeenCalledWith([1], { concurrency: 7, rpmLimit: 40 })
  })
})

it('场景-002-08：重启后只补原清单中未确认成功的订阅，不重建清单', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'quota-sync-resume-'))
  temporaryDirectories.push(directory)
  const client = new Sub2ApiClient('http://example.test', 'test-key', 1000)
  const start = async () => {
    const store = new StateStore(join(directory, 'state.json'))
    await store.initialize()
    const engine = new AutomationEngine(config, client, store, readUsers, persistConfig)
    await engine.initialize()
    return { store, engine }
  }
  const first = await start()
  await first.store.updateAccount('163', account => { account.accountId = 5 })
  const boundary = 2_000_000_000
  const next = boundary + 7 * 86400
  vi.spyOn(client, 'openAIQuota')
    .mockResolvedValueOnce({ rate_limit: { primary_window: { reset_at: boundary, used_percent: 95 } }, fetched_at: boundary - 60 })
    .mockResolvedValue({ rate_limit: { primary_window: { reset_at: next, used_percent: 2 } }, fetched_at: boundary + 60 })
  const subscription = (id: number) => ({ id, user_id: id, group_id: 5, status: 'active' as const, weekly_usage_usd: 10 })
  const list = vi.spyOn(client, 'activeSubscriptions')
    .mockResolvedValueOnce([subscription(1), subscription(2)])
    .mockResolvedValue([subscription(2), subscription(3)])
  const reset = vi.spyOn(client, 'resetSubscriptionWeekly')
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Sub2ApiError('订阅 2 未执行', 400))
    .mockResolvedValue(undefined)

  await first.engine.run('reset')
  await first.engine.run('reset')
  expect(first.store.snapshot().accounts['163']!.reset.pendingEvent?.completedSubscriptionIds).toEqual([1])
  const resumed = await start()
  await resumed.engine.run('reset')
  await resumed.engine.run('reset')
  expect(list).toHaveBeenCalledTimes(2)
  expect(reset.mock.calls).toEqual([[1], [2], [2]])
  const state = resumed.store.snapshot().accounts['163']!.reset
  expect(state.lastHandledResetAt).toBe(next)
  expect(state.pendingEvent).toBeNull()
})

it('场景-002-01/03/06：首次基线和窗口抖动保持再均分开启', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'quota-sync-baseline-')); temporaryDirectories.push(directory)
  const store = new StateStore(join(directory, 'state.json')); await store.initialize()
  const client = new Sub2ApiClient('http://example.test', 'test-key', 1000)
  const enabled = { ...structuredClone(config), accounts: [{ ...config.accounts[0]!, redistributionEnabled: true }] }
  const engine = new AutomationEngine(enabled, client, store, readUsers, persistConfig); await engine.initialize()
  await store.updateAccount('163', account => { account.accountId = 5 })
  let resetAt = 2_000_000_000
  vi.spyOn(client, 'openAIQuota').mockImplementation(async () => ({ rate_limit: { primary_window: { reset_at: resetAt, used_percent: 40 } }, fetched_at: resetAt - 100000 }))
  await engine.run('reset')
  resetAt += 10
  await engine.run('reset')
  expect(engine.getConfig().accounts[0]!.redistributionEnabled).toBe(true)
  expect(persistConfig).not.toHaveBeenCalled()
})

it('场景-002-06/003-09/10/13：主动追加不重复，新周期持久关闭，保存及重置失败可恢复', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'quota-sync-engine-')); temporaryDirectories.push(directory)
  const store = new StateStore(join(directory, 'state.json')); await store.initialize()
  const client = new Sub2ApiClient('http://example.test', 'test-key', 1000)
  const enabled: ServiceConfig = { ...structuredClone(config), accounts: [{ ...config.accounts[0]!, reserveValue: 100, redistributionEnabled: true }] }
  enabled.accounts.push({ ...enabled.accounts[0]!, key: 'two', email: 'two@example.com', targetGroupIds: [14], enabled: false })
  const configPath = join(directory, 'config.json')
  const persist = vi.fn((next: ServiceConfig) => saveConfig(configPath, next))
  await saveConfig(configPath, enabled)
  const engine = new AutomationEngine(enabled, client, store, readUsers, persist); await engine.initialize()
  let resetAt = 2_000_000_000, usedPercent = 40, cost = 400, memberUsage = 300
  await store.updateAccount('163', account => { account.accountId = 5; account.reset.observation = { resetAt, usedPercent, fetchedAt: resetAt - 100000, observedAt: new Date().toISOString() } })
  vi.spyOn(client, 'openAIQuota').mockImplementation(async () => ({ rate_limit: { primary_window: { reset_at: resetAt, used_percent: usedPercent } }, fetched_at: resetAt - 100000 }))
  vi.spyOn(client, 'accountUsage').mockImplementation(async () => ({ seven_day: { utilization: usedPercent / 100, resets_at: null, window_stats: { standard_cost: cost } } }))
  vi.spyOn(client, 'activeSubscriptions').mockImplementation(async () => [{ id: 1, user_id: 1, group_id: 5, status: 'active', weekly_usage_usd: memberUsage }])
  const groups = [5,13].map(id => ({ id, name: `Group ${id}`, rate_multiplier: 1, daily_limit_usd: null, weekly_limit_usd: 300, monthly_limit_usd: null }))
  vi.spyOn(client, 'group').mockImplementation(async id => ({ ...groups.find(g => g.id === id)! }))
  const update = vi.spyOn(client, 'updateGroupWeeklyLimit').mockImplementation(async (group, limit) => { groups.find(g => g.id === group.id)!.weekly_limit_usd = limit; return { ...group, weekly_limit_usd: limit } })
  await engine.run('capacity')
  expect(groups.map(g => g.weekly_limit_usd)).toEqual([466.66,466.66])
  expect(store.snapshot().accounts['163']!.capacity!.perShareCapacityUsd).toBe(300)
  await engine.run('capacity')
  expect(update).toHaveBeenCalledTimes(2)
  memberUsage = 466.66; usedPercent = 40.5; cost = 450
  await engine.run('capacity')
  expect(groups.map(g => g.weekly_limit_usd)).toEqual([466.66,466.66])
  memberUsage = 466.66; usedPercent = 50; cost = 1000
  await engine.run('capacity')
  expect(groups.map(g => g.weekly_limit_usd)).toEqual([599.99,599.99])
  memberUsage = 500; usedPercent = 60; cost = 1200
  await engine.run('capacity')
  expect(groups.map(g => g.weekly_limit_usd)).toEqual([766.66,766.66])
  enabled.accounts[0]!.redistributionEnabled = false
  memberUsage = 600
  await engine.run('capacity')
  expect(groups.map(g => g.weekly_limit_usd)).toEqual([766.66,766.66])
  expect(store.snapshot().accounts['163']!.redistribution!.status).toBe('disabled')
  resetAt += 604800; usedPercent = 1; cost = 10
  enabled.accounts[0]!.redistributionEnabled = true
  const resetSubscriptions = vi.spyOn(client, 'resetSubscriptionWeekly').mockImplementation(async () => { memberUsage = 0 })
  await engine.run('capacity')
  expect(store.snapshot().accounts['163']!.redistribution!.message).toContain('重置')
  persist.mockRejectedValueOnce(new Error('configuration storage unavailable'))
  await engine.run('reset')
  expect(resetSubscriptions).not.toHaveBeenCalled()
  expect(engine.getConfig().accounts[0]!.redistributionEnabled).toBe(true)
  expect((await loadConfig(configPath)).accounts[0]!.redistributionEnabled).toBe(true)
  update.mockRejectedValueOnce(new Error('temporary group reset failure'))
  await engine.run('reset')
  expect(resetSubscriptions).not.toHaveBeenCalled()
  expect(engine.getConfig().accounts.map(a => a.redistributionEnabled)).toEqual([false,true])
  expect((await loadConfig(configPath)).accounts.map(a => a.redistributionEnabled)).toEqual([false,true])
  expect(store.snapshot().accounts['163']!.reset.pendingEvent?.restoreRedistributionLimits?.limitUsd).toBe(633.33)
  await engine.run('reset')
  await engine.run('capacity')
  expect(groups.map(g => g.weekly_limit_usd)).toEqual([633.33,633.33])
  expect(store.snapshot().accounts['163']!.redistribution!.rounds).toBe(0)
  expect(store.snapshot().accounts['163']!.redistribution!.status).toBe('disabled')
  const restarted = new AutomationEngine(await loadConfig(configPath), client, store, readUsers, persist)
  await restarted.initialize()
  expect(restarted.getConfig().accounts[0]!.redistributionEnabled).toBe(false)
})

it('场景-003-11：同一账号的周期重置和额度追加串行执行', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'quota-sync-serial-')); temporaryDirectories.push(directory)
  const store = new StateStore(join(directory, 'state.json')); await store.initialize()
  const client = new Sub2ApiClient('http://example.test', 'test-key', 1000)
  const engine = new AutomationEngine(config, client, store, readUsers, persistConfig); await engine.initialize()
  await store.updateAccount('163', account => { account.accountId = 5 })
  let release!: () => void, entered!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { entered = resolve })
  const quota = vi.spyOn(client, 'openAIQuota').mockImplementation(async () => { entered(); await gate; return { rate_limit: { primary_window: { reset_at: 2000000000, used_percent: 1 } }, fetched_at: 1999999999 } })
  vi.spyOn(client, 'accountUsage').mockResolvedValue({ seven_day: { utilization: .01, resets_at: null, window_stats: { standard_cost: 10 } } })
  vi.spyOn(client, 'activeSubscriptions').mockResolvedValue([])
  const reset = engine.run('reset'); await started
  const capacity = engine.run('capacity')
  await new Promise(resolve => setImmediate(resolve))
  expect(quota).toHaveBeenCalledTimes(1)
  release(); await Promise.all([reset, capacity])
  expect(quota).toHaveBeenCalledTimes(2)
})

async function setupEngine() {
  const dir = await mkdtemp(join(tmpdir(), 'ops-check-'))
  temporaryDirectories.push(dir)
  const path = join(dir, 'state.json')
  const client = new Sub2ApiClient('http://example.test', 'test', 1000)
  const settings = structuredClone(config)
  const start = async (source = settings) => {
    const store = new StateStore(path)
    await store.initialize()
    const engine = new AutomationEngine(source, client, store, readUsers, persistConfig)
    await engine.initialize()
    return { store, engine }
  }
  const quota = vi.spyOn(client, 'openAIQuota').mockResolvedValue({
    rate_limit: { primary_window: { reset_at: 2000000000, used_percent: 40 } }, fetched_at: 1999900000,
  })
  const subscriptions = vi.spyOn(client, 'activeSubscriptions').mockResolvedValue([{id: 42, user_id: 4, status: 'active', group_id: 5, weekly_usage_usd: 5}])
  const original = await start()
  await original.store.updateAccount('163', account => { account.accountId = 5 })
  return { ...original, start, client, quota, subscriptions, settings, path }
}

it('场景-002-09/10/11：延迟佐证触发，回执不明时重启暂停并保留原归属', async () => {
  const { engine, quota, client, start, settings } = await setupEngine()
  await engine.run('reset')
  const window = { reset_at: 2000604800, used_percent: 40 }
  quota.mockResolvedValueOnce({ rate_limit: { primary_window: window }, fetched_at: 1999999999 })
    .mockResolvedValue({ rate_limit: { primary_window: { ...window, used_percent: 1 } }, fetched_at: 2000000001 })
  const reset = vi.spyOn(client, 'resetSubscriptionWeekly').mockRejectedValue(new Error('回执丢失'))
  await engine.run('reset')
  expect(reset).not.toHaveBeenCalled()
  await engine.run('reset')
  const restarted = await start()
  await restarted.engine.run('reset')
  expect(reset).toHaveBeenCalledOnce()
  const pending = restarted.store.snapshot().accounts['163']!.reset.pendingEvent!
  expect(pending.inFlight).toBe(42)
  const changed = structuredClone(settings)
  changed.accounts[0]!.targetGroupIds = [13]
  await expect(restarted.engine.replaceConfig(changed)).rejects.toThrow(/未完成/)
  await restarted.engine.confirmReset('163', pending.id, 42, 'completed', 'admin')
  await restarted.engine.run('reset')
  expect(reset).toHaveBeenCalledOnce()
  expect(restarted.store.snapshot().accounts['163']!.reset.pendingEvent).toBeNull()
})

it('场景-004-14/16/17：换绑不继承旧账号且拒绝旧修订', async () => {
  const { engine, store, settings, quota, client } = await setupEngine()
  const revision = engine.revision
  await engine.run('reset')
  const next = structuredClone(settings)
  next.accounts[0]!.email = 'next@example.test'
  next.resetSync.requestTimeoutSeconds = 9
  vi.spyOn(client, 'resolveOpenAIAccount').mockResolvedValue({id: 11, name: next.accounts[0]!.email, status:'active'})
  await engine.replaceConfig(next, revision)
  engine.stop()
  expect(store.snapshot().accounts['163']!.reset.observation).toBeUndefined()
  await engine.run('reset')
  expect(quota.mock.calls).toEqual([[5],[11]])
  await expect(engine.replaceConfig(settings, revision)).rejects.toMatchObject({status:409})
  expect(engine.getConfig().accounts[0]!.email).toBe(next.accounts[0]!.email)
})

it('场景-004-15/008-45：开始任务落盘失败后可重试，重复执行不受理', async () => {
  const { engine, store } = await setupEngine()
  vi.spyOn(store, 'startJob').mockRejectedValueOnce(new Error('disk'))
  await expect(engine.run('reset')).rejects.toThrow('disk')
  const run = engine.run('reset')
  expect(engine.tryRun('reset', vi.fn())).toBe(false)
  await run
  expect(store.snapshot().jobs.reset.health).toBe('healthy')
})

it('场景-003-17/18/19/20：每轮共享订阅，重试失败组并核对新增目标及成本时间', async () => {
  const { engine, store, settings, subscriptions, client } = await setupEngine()
  const next = structuredClone(settings)
  next.accounts.push({ ...next.accounts[0]!, key:'two', email:'two@example.test', targetGroupIds:[15] })
  await engine.replaceConfig(next)
  engine.stop()
  await store.updateAccount('two', account => { account.accountId=6 })
  const usage = vi.spyOn(client,'accountUsage').mockResolvedValue({seven_day:{utilization:0.4,resets_at:null,window_stats:{standard_cost:400}}})
  const limits = new Map<number, number>()
  vi.spyOn(client,'group').mockImplementation(async id => ({id,name:'g',weekly_limit_usd:limits.get(id)??null,daily_limit_usd:null,monthly_limit_usd:null,rate_multiplier:1}))
  const update = vi.spyOn(client,'updateGroupWeeklyLimit').mockRejectedValueOnce(new Error('busy')).mockImplementation(async (g,limit) => {
    limits.set(g.id,limit)
    return {...g,weekly_limit_usd:limit}
  })
  await engine.run('capacity')
  expect(store.snapshot().jobs.capacity.health).toBe('degraded')
  expect(subscriptions).toHaveBeenCalledOnce()
  update.mockClear()
  await engine.run('capacity')
  expect(update.mock.calls.map(([g])=>g.id)).toEqual([5])
  next.accounts[0]!.targetGroupIds = [5, 17]
  await engine.replaceConfig(next)
  engine.stop()
  update.mockClear()
  await engine.run('capacity')
  expect(update.mock.calls.map(([g])=>g.id)).toEqual([17])
  usage.mockResolvedValue({seven_day:{utilization:0.4,resets_at:'2020-01-01T00:00:00Z',window_stats:{standard_cost:400}}})
  await engine.run('capacity')
  expect(store.snapshot().jobs.capacity.failures).toEqual(2)
})

it('场景-009-12/13：关闭峰谷时未全部更新，恢复任务持久化且其他计划仍在', async () => {
  const { engine, store, settings, client, start } = await setupEngine()
  settings.userConcurrencySchedule.enabled = true
  readUsers.mockResolvedValue([{id:7,role:'user',status:'active',username:'user',email:'u@example.test',concurrency:1,rpm_limit:1}])
  vi.spyOn(client,'batchSetUserLimits').mockResolvedValueOnce(0).mockResolvedValue(1)
  const next = structuredClone(settings)
  next.userConcurrencySchedule.enabled = false
  vi.useFakeTimers()
  const warning = await engine.replaceConfig(next)
  expect(warning).toContain('恢复')
  expect(vi.getTimerCount()).toBeGreaterThanOrEqual(3)
  engine.stop()
  await store.update(()=>undefined)
  expect(store.snapshot().restoreIdle).toBe(true)
  const restarted = await start(next)
  await restarted.engine.runUserConcurrency()
  expect(restarted.store.snapshot().restoreIdle).toBeFalsy()
})

it('场景-004-13/008-46：写入失败不触发清理，保存后失败返回警告，逾期可见',async()=>{
  const {engine,settings,store}=await setupEngine()
  const cleanup=vi.fn().mockRejectedValue(new Error('db'))
  persistConfig.mockRejectedValueOnce(new Error('save failed'))
  await expect(engine.replaceConfig(settings,engine.revision,cleanup)).rejects.toThrow('save failed')
  expect(cleanup).not.toHaveBeenCalled()
  const warning=await engine.replaceConfig(settings,engine.revision,cleanup)
  engine.stop()
  expect(warning).toContain('留存')
  await store.setNextRun('reset',new Date(Date.now()-3600_000).toISOString())
  expect(engine.jobs().find(j=>j.kind==='reset')?.health).toBe('degraded')
})

it('场景-008-47：已停机时在途任务完成不会重新排程', async () => {
  const {engine, quota, store}=await setupEngine()
  const stop = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  const finished = Promise.withResolvers<void>()
  quota.mockImplementationOnce(async()=>{
    entered.resolve()
    await stop.promise
    return {rate_limit:{primary_window:{reset_at:2000000000,used_percent:40}},fetched_at:1999900000}
  })
  const save=store.finishJob.bind(store)
  vi.spyOn(store,'finishJob').mockImplementation(async (...args)=>{await save(...args);finished.resolve()})
  vi.useFakeTimers()
  try {
    engine.start()
    await vi.advanceTimersByTimeAsync(1)
    await entered.promise
    engine.stop()
    stop.resolve()
    await finished.promise
    await vi.advanceTimersByTimeAsync(200000)
    expect(quota).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  } finally {engine.stop();vi.useRealTimers()}
})

it('场景-009-12：关闭配置未保存时不遗留闲时恢复任务，重启以已保存的开关为准', async () => {
  const { engine, settings, store, start } = await setupEngine()
  settings.userConcurrencySchedule.enabled = true
  const next = structuredClone(settings)
  next.userConcurrencySchedule.enabled = false
  persistConfig.mockRejectedValueOnce(new Error('write failed'))
  await expect(engine.replaceConfig(next)).rejects.toThrow('write failed')
  expect(store.restoreIdle).toBe(false)
  await store.update(draft => { draft.restoreIdle = true })
  const restarted = await start(settings)
  expect(restarted.store.restoreIdle).toBe(false)
})

it('场景-002-09/11：未执行只允许下一轮补发，旧确认失效，移出的订阅暂停', async () => {
  const { engine, store, quota, client, subscriptions } = await setupEngine()
  await engine.run('reset')
  quota.mockResolvedValue({rate_limit:{primary_window:{reset_at:2000604800, used_percent:1}}, fetched_at:2000000001})
  const reset = vi.spyOn(client, 'resetSubscriptionWeekly').mockRejectedValueOnce(new Error('unknown')).mockResolvedValue(undefined)
  await engine.run('reset')
  const event = store.account('163')!.reset.pendingEvent!
  await expect(engine.confirmReset('163', event.id, 43, 'retry', 'admin')).rejects.toMatchObject({status:409})
  await engine.confirmReset('163', event.id, 42, 'retry', 'admin')
  await expect(engine.confirmReset('163', event.id, 42, 'retry', 'admin')).rejects.toMatchObject({status:409})
  subscriptions.mockResolvedValueOnce([])
  await engine.run('reset')
  expect(reset).toHaveBeenCalledOnce()
  expect(store.account('163')!.lastError).toContain('订阅归属')
  await engine.run('reset')
  expect(reset).toHaveBeenCalledTimes(2)
  expect(store.account('163')!.reset.pendingEvent).toBeNull()
})

describe('临期重置卡', () => {
  const now = Date.parse('2026-12-12T12:00:00Z')
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString()
  const snapshot = (...dates: string[]) => ({
    fetched_at: Math.floor(Date.now() / 1000),
    rate_limit: { primary_window: { reset_at: 2_000_000_000, used_percent: 37 } },
    rate_limit_reset_credits: { available_count: dates.length, credits: dates.map(expires_at => ({ expires_at })) },
  })
  async function setup() {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(now)
    const ctx = await setupEngine()
    const resolve = vi.spyOn(ctx.client, 'resolveOpenAIAccount').mockResolvedValue({ id: 5, name: 'one@example.com', status: 'active' })
    const use = vi.spyOn(ctx.client, 'useResetCredit').mockResolvedValue('redeemed')
    const reset = vi.spyOn(ctx.client, 'resetSubscriptionWeekly').mockResolvedValue(undefined)
    return { ...ctx, resolve, use, reset }
  }

  it('场景-002-12：一张临期即可使用，扣了远期卡后重启也不重发，不直接重置订阅', async () => {
    const { engine, start, store, quota, use, reset } = await setup()
    quota.mockResolvedValueOnce(snapshot(at(3 * 1440), '2026-12-12T20:30:00+08:00')).mockResolvedValue(snapshot(at(30)))
    await engine.run('reset')
    expect(use).toHaveBeenCalledExactlyOnceWith(5)
    expect(store.snapshot().events).toContainEqual(expect.objectContaining({
      category: 'reset', severity: 'success', summary: expect.stringContaining('重置卡'),
      details: expect.objectContaining({ expiresAt: at(30) }),
    }))
    const restarted = await start()
    await restarted.engine.run('reset')
    expect(use).toHaveBeenCalledOnce()
    expect(reset).not.toHaveBeenCalled()
    expect(restarted.store.account('163')?.reset.observation?.usedPercent).toBe(37)
  })

  it('场景-002-13：跳过不可用或未到时间的卡，关闭只影响用卡，停用账号不再检查', async () => {
    const { engine, settings, quota, use, store } = await setup()
    for (const data of [snapshot(), snapshot('bad', '2026-12-12', at(0), at(-2), at(31)),
      { ...snapshot(), rate_limit_reset_credits: { available_count: 1 } },
      { ...snapshot(), rate_limit_reset_credits: { ...snapshot(at(2)).rate_limit_reset_credits, available_count: 0 } },
    ]) {
      quota.mockResolvedValueOnce(data)
      await engine.run('reset')
    }
    quota.mockResolvedValue(snapshot(at(10)))
    settings.resetSync.autoUseResetCredit = false
    await engine.run('reset')
    expect(store.account('163')?.reset.observation?.usedPercent).toBe(37)
    settings.resetSync.autoUseResetCredit = true
    settings.resetSync.resetCreditLeadMinutes = 9
    await engine.run('reset')
    expect(use).not.toHaveBeenCalled()
    settings.resetSync.resetCreditLeadMinutes = 10
    await engine.run('reset')
    expect(use).toHaveBeenCalledOnce()
    settings.accounts[0]!.enabled = false
    quota.mockClear()
    await engine.run('reset')
    expect(quota).not.toHaveBeenCalled()
  })

  it('场景-002-14：未知回执重启后不重复扣卡，活动不保存敏感回执', async () => {
    const { engine, start, quota, use, store } = await setup()
    quota.mockResolvedValue(snapshot(at(15)))
    use.mockRejectedValue(new Error('private-response'))
    await engine.run('reset')
    expect(store.jobs().reset.health).toBe('degraded')
    expect(store.snapshot().events[0]?.summary).toMatch(/重置卡.*核对/)
    expect(JSON.stringify(store.snapshot())).not.toContain('private-response')
    const restarted = await start()
    await restarted.engine.run('reset')
    expect(use).toHaveBeenCalledOnce()
    expect(restarted.store.jobs().reset.health).toBe('degraded')
  })

  it.each(['pending', 'redeemed'])('场景-002-14：用卡状态 %s 写入失败时不重复消费', async outcome => {
    const { engine, quota, use, store, start } = await setup()
    const update = store.update.bind(store)
    vi.spyOn(store, 'update').mockImplementation(mutator => update(async draft => {
      await mutator(draft)
      if (draft.resetCreditUses?.[5]?.outcome === outcome) throw new Error('写入失败')
    }))
    quota.mockResolvedValue(snapshot(at(5)))
    await engine.run('reset')
    expect(store.jobs().reset.health).toBe('degraded')
    expect(use).toHaveBeenCalledTimes(outcome === 'pending' ? 0 : 1)
    const restarted = await start()
    await restarted.engine.run('reset')
    expect(use).toHaveBeenCalledOnce()
    expect(restarted.store.jobs().reset.health).toBe(outcome === 'pending' ? 'healthy' : 'degraded')
  })

  it('场景-002-14：绑定不符或用卡前关闭开关时不消费', async () => {
    const { engine, settings, quota, use, resolve, store } = await setup()
    quota.mockResolvedValue(snapshot(at(5)))
    resolve.mockResolvedValueOnce({ id: 6, name: 'one@example.com', status: 'active' })
    await engine.run('reset')
    expect(store.jobs().reset.health).toBe('degraded')
    resolve.mockImplementationOnce(async () => {
      const next = structuredClone(settings)
      next.resetSync.autoUseResetCredit = false
      await engine.replaceConfig(next)
      engine.stop()
      return { id: 5, name: 'one@example.com', status: 'active' }
    })
    await engine.run('reset')
    expect(use).not.toHaveBeenCalled()
  })

  it.each([false, true])('场景-002-15：一张已临期，下一张进入临期范围时重新核对是否还在（%s）', async available => {
    const { engine, settings, quota, use, store, client } = await setup()
    settings.resetSync.resetCreditLeadMinutes = 1
    quota.mockResolvedValueOnce(snapshot(at(0.5), at(2))).mockImplementation(async () =>
      available ? snapshot(at(2)) : snapshot(),
    )
    vi.spyOn(client, 'accountUsage').mockResolvedValue({ seven_day: { utilization: 0, resets_at: null } })
    engine.start()
    try {
      await vi.advanceTimersByTimeAsync(0)
      await vi.waitFor(() => expect(store.jobs().reset.nextRunAt).toBe(at(1)))
      expect(use).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(60_000)
      await vi.waitFor(() => expect(Date.parse(store.jobs().reset.nextRunAt!)).toBeGreaterThan(Date.parse(at(1))))
      expect(use).toHaveBeenCalledTimes(available ? 2 : 1)
    } finally {
      engine.stop()
      await store.update(() => undefined)
    }
  })

  it.each([false, true])('场景-002-15：手动发现=%s 时提前在用卡边界重新读取配额，停机清空定时器', async manual => {
    const { engine, settings, quota, use, store, client } = await setup()
    settings.resetSync.resetCreditLeadMinutes = 1
    if (manual) quota.mockResolvedValueOnce(snapshot())
    quota.mockImplementation(async () => snapshot(at(2)))
    vi.spyOn(client, 'accountUsage').mockResolvedValue({ seven_day: { utilization: 0, resets_at: null } })
    const schedule = vi.spyOn(store, 'setNextRun')
    engine.start()
    try {
      await vi.advanceTimersByTimeAsync(0)
      if (manual) {
        await vi.waitFor(() => expect(Date.parse(store.jobs().reset.nextRunAt!)).toBeGreaterThanOrEqual(Date.parse(at(3))))
        await engine.run('reset', true)
      }
      await vi.waitFor(() => expect(schedule).toHaveBeenCalledWith('reset', at(1)))
      expect(use).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(60_000)
      await vi.waitFor(() => expect(use).toHaveBeenCalledOnce())
      await vi.waitFor(() => expect(store.jobs().reset.running).toBe(false))
      expect(quota.mock.calls.length).toBeGreaterThanOrEqual(2)
    } finally {
      engine.stop()
      await store.update(() => undefined)
    }
    expect(vi.getTimerCount()).toBe(0)
  })
})
