import { randomUUID } from 'node:crypto'

import type {
  AccountConfig,
  CapacityEstimateSample,
  CapacityRuntime,
  JobKind,
  PendingResetEvent,
  QuotaObservation,
  ResetCycleSummary,
  ServiceConfig,
} from '../../shared/contracts.js'
import { freshRedistribution, QuotaRedistributor } from './redistribution.js'
import { planResetCredit, useResetCredit } from './reset-credit.js'
import type { AdminGroup, OpenAIQuota, UserSubscription } from '../sub2api-client.js'
import { Sub2ApiClient, Sub2ApiError } from '../sub2api-client.js'
import { StateStore } from '../store.js'
import type { UserLimitState } from '../user-limits.js'
import {
  appendDistinctCapacitySample,
  CAPACITY_ESTIMATE_WINDOW,
  estimateCapacityFromSamples,
  isNewResetWindow,
  isSameResetWindow,
  resolveReserveUsd,
} from './estimation.js'
import { concurrencyScheduleTarget } from './user-concurrency-schedule.js'

function nowIso(): string {
  return new Date().toISOString()
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const SEVEN_DAYS_SECONDS = 7 * 24 * 60 * 60
const MAX_CYCLE_HISTORY = 8
const USER_CONCURRENCY_INTERVAL_MS = 60_000

interface StableCapacityEstimate {
  estimatedCycleCapacityUsd: number
  reserveUsd: number
  allocatableCapacityUsd: number
  perShareCapacityUsd: number
}

function stableCapacityEstimate(source: Partial<StableCapacityEstimate> | undefined): StableCapacityEstimate | undefined {
  if (
    typeof source?.estimatedCycleCapacityUsd !== 'number'
    || typeof source.reserveUsd !== 'number'
    || typeof source.allocatableCapacityUsd !== 'number'
    || typeof source.perShareCapacityUsd !== 'number'
  ) return undefined
  return {
    estimatedCycleCapacityUsd: source.estimatedCycleCapacityUsd,
    reserveUsd: source.reserveUsd,
    allocatableCapacityUsd: source.allocatableCapacityUsd,
    perShareCapacityUsd: source.perShareCapacityUsd,
  }
}

export class AutomationEngine {
  revision: string = randomUUID()
  private generation = 0
  private resetCreditCheckAt = Infinity
  private config: ServiceConfig
  private timers: Partial<Record<JobKind, NodeJS.Timeout>> = {}
  private running: Record<JobKind, boolean> = { reset: false, capacity: false }
  private accountQueues = new Map<string, Promise<void>>()
  private userConcurrencyTimer: NodeJS.Timeout | undefined
  private userConcurrencyQueue: Promise<void> = Promise.resolve()
  private configWrites: Promise<void> = Promise.resolve()

  constructor(
    config: ServiceConfig,
    private readonly client: Sub2ApiClient,
    private readonly store: StateStore,
    private readonly readUserLimits: () => Promise<UserLimitState[]>,
    private readonly persistConfig: (config: ServiceConfig) => Promise<void>,
  ) {
    this.config = config
  }

  getConfig(): ServiceConfig {
    return structuredClone(this.config)
  }

  async initialize(): Promise<void> {
    await this.store.ensureAccounts(this.config.accounts)
    // 进程可能在登记恢复意图后、保存关闭配置前中断，以已落盘的开关为准。
    if (this.config.userConcurrencySchedule.enabled && this.store.restoreIdle) {
      await this.store.update(draft => { delete draft.restoreIdle })
    }
  }

  jobs(now = Date.now()) {
    const jobs = this.store.jobs()
    if (!this.config.userConcurrencySchedule.enabled && !this.store.restoreIdle) delete jobs.concurrency
    return Object.values(jobs).map(job => {
      const interval = job.kind === 'concurrency' ? USER_CONCURRENCY_INTERVAL_MS
        : (job.kind === 'reset' ? this.config.resetSync : this.config.capacitySync).intervalSeconds * 1000
      const due = job.running ? job.lastStartedAt : job.nextRunAt
      if (due && now > Date.parse(due) + interval) {
        job.health = 'degraded'
        job.message = job.running ? '运行超时，等待任务结束' : '已逾期，等待任务执行'
      } else if (job.failures || (job.kind === 'concurrency' && this.store.restoreIdle)) job.health = 'degraded'
      return job
    })
  }

  start(): void {
    this.stop()
    this.schedule('reset', 0)
    this.schedule('capacity', 1_500)
    if (this.config.userConcurrencySchedule.enabled || this.store.restoreIdle) this.scheduleUserConcurrency(3_000)
  }

  stop(): void {
    this.generation++
    for (const timer of Object.values(this.timers)) clearTimeout(timer)
    this.timers = {}
    if (this.userConcurrencyTimer) clearTimeout(this.userConcurrencyTimer)
    this.userConcurrencyTimer = undefined
  }

  async replaceConfig(config: ServiceConfig, expectedRevision = this.revision,
    afterSave?: (previous: ServiceConfig) => Promise<void>): Promise<string | undefined> {
    const warnings: string[] = []
    await this.writeConfig(async () => {
      if (expectedRevision !== this.revision) throw new Sub2ApiError('配置已变化，请重新加载并核对草稿', 409)
      const next = structuredClone(config)
      const previous = this.config
      for (const current of previous.accounts) {
        const target = next.accounts.find(account => account.key === current.key)
        const state = this.store.account(current.key)
        const changed = !target || current.email !== target.email || current.enabled !== target.enabled
          || current.targetGroupIds.length !== target.targetGroupIds.length
          || current.targetGroupIds.some(id => !target.targetGroupIds.includes(id))
        if (changed && (state?.reset.pendingEvent || state?.redistribution?.pending || this.accountQueues.has(current.key))) {
          throw new Sub2ApiError(current.label + ' 仍有未完成任务，暂不能变更账号或目标组', 409)
        }
        if (state?.reset.pendingEvent && target?.redistributionEnabled && !current.redistributionEnabled) {
          throw new Sub2ApiError('重置未完成，暂不能开启再均分', 409)
        }
      }
      const restoreDefault = previous.userConcurrencySchedule.enabled && !next.userConcurrencySchedule.enabled
      if (restoreDefault) {
        await this.userConcurrencyQueue
        await this.store.update(draft => { draft.restoreIdle = true })
      }
      try {
        await this.persistConfig(next)
      } catch (error) {
        if (restoreDefault) await this.store.update(draft => { delete draft.restoreIdle })
        throw error
      }
      this.stop()
      this.config = next
      this.revision = randomUUID()
      this.client.setTimeoutSeconds(next.resetSync.requestTimeoutSeconds)
      try {
        await this.store.ensureAccounts(next.accounts)
        if (next.userConcurrencySchedule.enabled && this.store.restoreIdle) {
          await this.store.update(draft => { delete draft.restoreIdle })
        }
        if (restoreDefault) {
          try { await this.runUserConcurrency(new Date(), true) }
          catch { warnings.push('配置已保存，闲时限制恢复未完成，将自动重试') }
        }
        try { await afterSave?.(previous) }
        catch { warnings.push('配置已保存，审计留存清理未完成，将自动重试') }
      } finally { this.start() }
    })
    return warnings.join('。') || undefined
  }

  private writeConfig(task: () => Promise<void>): Promise<void> {
    const pending = this.configWrites.then(task)
    this.configWrites = pending.catch(() => undefined)
    return pending
  }

  private async disableRedistributionForReset(key: string): Promise<void> {
    await this.writeConfig(async () => {
      const current = this.config.accounts.find(account => account.key === key)
      if (!current?.redistributionEnabled) return
      const next = structuredClone(this.config)
      next.accounts.find(account => account.key === key)!.redistributionEnabled = false
      await this.persistConfig(next)
      this.config = next
      this.revision = randomUUID()
      await this.store.addEvent({ category: 'configuration', severity: 'info', accountKey: key,
        summary: `${current.label}：进入新周期，已自动关闭余量再均分` })
    })
  }

  async runUserConcurrency(at = new Date(), forceDefault = false): Promise<void> {
    const task = this.userConcurrencyQueue.then(async () => {
      const restore = forceDefault || (!this.config.userConcurrencySchedule.enabled && this.store.restoreIdle)
      if (!restore && !this.config.userConcurrencySchedule.enabled) return
      const started = await this.store.startJob('concurrency', false)
      try {
        await this.reconcileUserConcurrency(at, restore)
        if (this.store.restoreIdle && restore) {
          await this.store.update(draft => { delete draft.restoreIdle })
        }
        await this.store.finishJob('concurrency', started, 0, '用户限制已校准')
      } catch (error) {
        await this.store.finishJob('concurrency', started, 1, errorMessage(error))
        throw error
      }
    })
    this.userConcurrencyQueue = task.catch(() => undefined)
    return task
  }

  tryRun(kind: JobKind, onError: (error: unknown) => void): boolean {
    if (this.running[kind]) return false
    void this.run(kind, true).catch(onError)
    return true
  }

  async run(kind: JobKind, manual = false): Promise<void> {
    if (this.running[kind]) throw new Error(`${kind === 'reset' ? '重置' : '容量'}任务正在执行`)
    this.running[kind] = true
    if (kind === 'reset') this.resetCreditCheckAt = Infinity
    let subscriptions: Promise<UserSubscription[]> | undefined
    const readSubscriptions = () => subscriptions ??= this.client.activeSubscriptions(
      this.config.accounts.filter(account => account.enabled).flatMap(account => account.targetGroupIds),
    )
    let failures = 0
    let processed = 0
    try {
      const startedAt = await this.store.startJob(kind, manual)
      for (const account of this.config.accounts.filter((item) => item.enabled)) {
        try {
          await this.syncAccount(account.key, kind, readSubscriptions)
          processed += 1
        } catch (error) {
          failures += 1
          const message = errorMessage(error)
          await this.store.updateAccount(account.key, (state) => {
            state.lastError = message
            state.lastErrorAt = nowIso()
            state.lastErrorJob = kind
          })
          await this.store.addEvent({
            severity: 'error',
            category: kind,
            summary: `${account.label}：${message}`,
            accountKey: account.key,
          })
        }
      }
      const message = failures > 0
        ? `完成 ${processed} 个账号，${failures} 个失败`
        : `已检查 ${processed} 个账号`
      await this.store.finishJob(kind, startedAt, failures, message)
      if (manual && kind === 'reset' && this.timers.reset && Number.isFinite(this.resetCreditCheckAt)) {
        const nextRun = this.store.jobs().reset.nextRunAt
        if (nextRun && this.resetCreditCheckAt < Date.parse(nextRun)) {
          clearTimeout(this.timers.reset)
          this.schedule('reset', this.config.resetSync.intervalSeconds * 1_000)
        }
      }
    } finally { this.running[kind] = false }
  }

  private async syncAccount(key: string, kind: JobKind, readSubscriptions: () => Promise<UserSubscription[]>): Promise<void> {
    await this.configWrites
    const previous = this.accountQueues.get(key) ?? Promise.resolve()
    const task = previous.catch(() => undefined).then(async () => {
      const account = this.config.accounts.find(item => item.key === key)
      if (!account?.enabled) return
      if (kind === 'reset') await this.syncReset(account)
      else await this.syncCapacity(account, readSubscriptions)
    })
    this.accountQueues.set(key, task)
    try { await task }
    finally { if (this.accountQueues.get(key) === task) this.accountQueues.delete(key) }
  }

  private schedule(kind: JobKind, delayMs: number): void {
    const intervalSeconds = kind === 'reset'
      ? this.config.resetSync.intervalSeconds
      : this.config.capacitySync.intervalSeconds
    const now = Date.now()
    if (kind === 'reset') delayMs = Math.min(delayMs, Math.max(0, this.resetCreditCheckAt - now))
    const nextRunAt = new Date(now + delayMs).toISOString()
    const generation = this.generation
    void this.store.setNextRun(kind, nextRunAt).catch(() => console.error("无法保存计划时间"))
    this.timers[kind] = setTimeout(() => {
      void this.run(kind).catch((error) => {
        console.error(`[${kind}]`, error)
      }).finally(() => { if (generation === this.generation) this.schedule(kind, intervalSeconds * 1_000) })
    }, delayMs)
  }

  private scheduleUserConcurrency(delayMs: number): void {
    if (!this.config.userConcurrencySchedule.enabled && !this.store.restoreIdle) return
    const generation = this.generation
    void this.store.setNextRun('concurrency', new Date(Date.now() + delayMs).toISOString())
      .catch(() => console.error('无法保存峰谷计划时间'))
    this.userConcurrencyTimer = setTimeout(() => {
      void this.runUserConcurrency().catch((error) => {
        console.error('[concurrency]', error)
      }).finally(() => {
        if (generation === this.generation) {
          this.scheduleUserConcurrency(USER_CONCURRENCY_INTERVAL_MS)
        }
      })
    }, delayMs)
  }

  private async reconcileUserConcurrency(at: Date, forceDefault: boolean): Promise<void> {
    const schedule = structuredClone(this.config.userConcurrencySchedule)
    if (!schedule.enabled && !forceDefault) return

    const target = forceDefault
      ? { concurrency: schedule.idleConcurrency, rpmLimit: schedule.idleRpm, period: 'idle' as const }
      : concurrencyScheduleTarget(at, schedule)
    const exempt = new Set(schedule.exemptUserIds)
    try {
      const users = (await this.readUserLimits()).filter((user) => user.status === 'active')
      const peakUserIds: number[] = []
      const defaultUserIds: number[] = []
      const exemptUserIds: number[] = []
      for (const user of users) {
        const isExempt = exempt.has(user.id)
        const usesPeakLimit = target.period === 'peak' && !isExempt
        const wantedConcurrency = usesPeakLimit ? schedule.peakConcurrency : schedule.idleConcurrency
        const wantedRpm = isExempt ? 0 : usesPeakLimit ? schedule.peakRpm : schedule.idleRpm
        if (user.concurrency === wantedConcurrency && user.rpm_limit === wantedRpm) continue
        if (isExempt) exemptUserIds.push(user.id)
        else if (usesPeakLimit) peakUserIds.push(user.id)
        else defaultUserIds.push(user.id)
      }
      if (peakUserIds.length === 0 && defaultUserIds.length === 0 && exemptUserIds.length === 0) return

      const applyLimits = async (ids: number[], concurrency: number, rpmLimit: number) => {
        if (!ids.length) return
        const affected = await this.client.batchSetUserLimits(ids, { concurrency, rpmLimit })
        if (affected !== ids.length) throw new Error('计划更新 ' + ids.length + ' 人，实际 ' + affected + ' 人，等待重新核对')
      }
      await applyLimits(peakUserIds, schedule.peakConcurrency, schedule.peakRpm)
      await applyLimits(defaultUserIds, schedule.idleConcurrency, schedule.idleRpm)
      await applyLimits(exemptUserIds, schedule.idleConcurrency, 0)
      await this.store.addEvent({
        severity: 'success',
        category: 'concurrency',
        summary: `用户峰谷限制已校准：高峰 ${schedule.peakConcurrency} 并发 / ${schedule.peakRpm} RPM 写入 ${peakUserIds.length} 人，闲时 ${schedule.idleConcurrency} 并发 / ${schedule.idleRpm} RPM 写入 ${defaultUserIds.length} 人，豁免 ${schedule.idleConcurrency} 并发 / RPM 不限写入 ${exemptUserIds.length} 人`,
        details: {
          period: target.period,
          peakUsers: peakUserIds.length,
          defaultUsers: defaultUserIds.length,
          exemptUsers: exemptUserIds.length,
          peakConcurrency: schedule.peakConcurrency,
          idleConcurrency: schedule.idleConcurrency,
          peakRpm: schedule.peakRpm,
          idleRpm: schedule.idleRpm,
          configuredExemptUsers: schedule.exemptUserIds.length,
          forcedDefault: forceDefault,
        },
      })
    } catch (error) {
      await this.store.addEvent({
        severity: 'error',
        category: 'concurrency',
        summary: `用户峰谷限制校准失败：${errorMessage(error)}`,
        details: { period: target.period, forcedDefault: forceDefault },
      })
      throw error
    }
  }

  private async resolveAccount(config: AccountConfig): Promise<number> {
    const state = this.store.account(config.key)
    if (state?.email !== config.email) throw new Error('账号状态与配置不一致，暂停任务')
    if (state.accountId) return state.accountId
    const account = await this.client.resolveOpenAIAccount(config.email, this.revision + ':' + config.key)
    await this.store.updateAccount(config.key, (draft) => {
      draft.accountId = account.id
      draft.resolvedAt = nowIso()
    })
    return account.id
  }

  private quotaObservation(quota: OpenAIQuota): QuotaObservation {
    const window = quota.rate_limit?.primary_window
    if (!window || !Number.isFinite(window.used_percent) || !Number.isFinite(window.reset_at)) {
      throw new Error('上游未返回可用的周限窗口')
    }
    return {
      resetAt: window.reset_at,
      usedPercent: window.used_percent,
      fetchedAt: quota.fetched_at,
      observedAt: nowIso(),
    }
  }

  private async syncReset(config: AccountConfig): Promise<void> {
    const accountId = await this.resolveAccount(config)
    const currentState = this.store.account(config.key)
    if (currentState?.reset.pendingEvent) {
      const event = currentState.reset.pendingEvent
      if (event.inFlight !== undefined) throw new Error('请核对订阅 ' + event.inFlight + ' 的上游重置结果')
      const remaining = event.targetSubscriptionIds.filter(id => !event.completedSubscriptionIds.includes(id))
      if (remaining.length) {
        const active = await this.client.activeSubscriptions(config.targetGroupIds)
        if (remaining.some(id => !active.some(item => item.id === id && config.targetGroupIds.includes(item.group_id)))) {
          throw new Error('重置目标已变化，请核对订阅归属')
        }
      }
      await this.completeReset(config, event)
    }

    const quota = await this.client.openAIQuota(accountId)
    await this.syncResetWindow(config, this.quotaObservation(quota))

    const plan = planResetCredit(quota.rate_limit_reset_credits, this.config.resetSync, accountId, this.store)
    if (!plan) return
    this.resetCreditCheckAt = Math.min(this.resetCreditCheckAt, plan.nextCheckAt)
    const { expiresAt } = plan
    if (expiresAt === undefined) return
    // 消耗性操作前重新核对邮箱，不能只依赖上次解析缓存的账号 ID。
    const target = await this.client.resolveOpenAIAccount(config.email, this.revision + ':' + config.key)
    if (target.id !== accountId) throw new Error('OpenAI 账号绑定已变化，未使用重置卡')
    await this.writeConfig(async () => {
      const settings = this.config.resetSync
      if (!settings.autoUseResetCredit || expiresAt - Date.now() > settings.resetCreditLeadMinutes * 60_000) return
      await useResetCredit(config, accountId, expiresAt, this.client, this.store)
    })
  }

  private async syncResetWindow(config: AccountConfig, observation: QuotaObservation): Promise<void> {
    const resetState = this.store.account(config.key)?.reset
    const previous = resetState?.observation
    if (!previous) {
      await this.store.updateAccount(config.key, (draft) => {
        draft.reset.observation = observation
        draft.reset.baselineCreatedAt = nowIso()
        this.clearError(draft, 'reset')
      })
      await this.store.addEvent({
        severity: 'info',
        category: 'reset',
        summary: `${config.label}：已建立周限基线，未执行重置`,
        accountKey: config.key,
        details: { resetAt: observation.resetAt, usedPercent: observation.usedPercent },
      })
      return
    }

    if (!isNewResetWindow(
      previous,
      observation,
      this.config.resetSync.resetAtToleranceSeconds,
      this.config.resetSync.usageDropTolerancePercent,
    )) {
      if (!isSameResetWindow(previous.resetAt, observation.resetAt, this.config.resetSync.resetAtToleranceSeconds)) return
      await this.store.updateAccount(config.key, (draft) => {
        draft.reset.observation = observation
        this.clearError(draft, 'reset')
      })
      return
    }

    if (resetState?.lastHandledResetAt && observation.resetAt <= resetState.lastHandledResetAt) {
      await this.store.updateAccount(config.key, (draft) => {
        draft.reset.observation = observation
      })
      return
    }

    await this.finalizeCycle(config.key, previous, config.shareCount)

    const subscriptions = await this.client.activeSubscriptions(config.targetGroupIds)
    const redistribution = this.store.account(config.key)?.redistribution
    const event: PendingResetEvent = {
      id: randomUUID(),
      detectedAt: nowIso(),
      previousObservation: previous,
      observation,
      targetSubscriptionIds: subscriptions.map((item) => item.id),
      completedSubscriptionIds: [],
      ...(redistribution?.baseLimitUsd !== undefined && (redistribution.limits.length || redistribution.pending)
        ? { restoreRedistributionLimits: { limitUsd: redistribution.baseLimitUsd, groupIds: [...config.targetGroupIds] } } : {}),
    }
    await this.store.updateAccount(config.key, (draft) => {
      draft.reset.pendingEvent = event
    })
    await this.store.addEvent({
      severity: 'warning',
      category: 'reset',
      summary: `${config.label}：检测到新周期，准备重置 ${subscriptions.length} 个订阅`,
      accountKey: config.key,
      details: { previousResetAt: previous.resetAt, resetAt: observation.resetAt },
    })
    await this.completeReset(config, event)
  }

  async confirmReset(key: string, eventId: string, subscriptionId: number, decision: 'completed' | 'retry', actor: string) {
    if (!this.config.accounts.some(item => item.key === key)) throw new Sub2ApiError('账号不存在', 404)
    if (this.accountQueues.has(key)) throw new Sub2ApiError('账号任务正在运行，请稍后核对', 409)
    await this.store.updateAccount(key, account => {
      const event = account.reset.pendingEvent
      if (event?.id !== eventId || event.inFlight !== subscriptionId) throw new Sub2ApiError('待核对记录已变化', 409)
      if (decision === 'completed') event.completedSubscriptionIds.push(subscriptionId)
      delete event.inFlight
    })
    await this.store.addEvent({ severity: 'warning', category: 'reset', accountKey: key,
      summary: actor + ' 已核对订阅 ' + subscriptionId + (decision === 'completed' ? ' 已重置' : ' 未执行，允许下轮重试'),
      details: { eventId, subscriptionId, decision } })
  }

  private async completeReset(config: AccountConfig, event: PendingResetEvent): Promise<void> {
    await this.disableRedistributionForReset(config.key)
    if (event.restoreRedistributionLimits) {
      for (const id of event.restoreRedistributionLimits.groupIds) {
        const current = this.config.accounts.find(item => item.key === config.key)
        if (!current?.targetGroupIds.includes(id)) continue
        const group = await this.client.group(id)
        if (group.weekly_limit_usd !== event.restoreRedistributionLimits.limitUsd) {
          await this.client.updateGroupWeeklyLimit(group, event.restoreRedistributionLimits.limitUsd)
        }
      }
    }
    const completed = new Set(event.completedSubscriptionIds)
    for (const subscriptionId of event.targetSubscriptionIds) {
      if (completed.has(subscriptionId)) continue
      await this.store.updateAccount(config.key, draft => {
        const pending = draft.reset.pendingEvent
        if (pending?.id !== event.id || pending.inFlight !== undefined) throw new Error('重置进度已变化')
        pending.inFlight = subscriptionId
      })
      try { await this.client.resetSubscriptionWeekly(subscriptionId) }
      catch (error) {
        if (error instanceof Sub2ApiError && [400, 401, 403, 404, 422].includes(error.status)) {
          await this.store.updateAccount(config.key, draft => {
            if (draft.reset.pendingEvent?.id === event.id) delete draft.reset.pendingEvent.inFlight
          })
          throw error
        }
        throw new Error('重置回执不明，请核对订阅 ' + subscriptionId)
      }
      completed.add(subscriptionId)
      await this.store.updateAccount(config.key, (draft) => {
        if (draft.reset.pendingEvent?.id === event.id) {
          delete draft.reset.pendingEvent.inFlight
          draft.reset.pendingEvent.completedSubscriptionIds = [...completed]
        }
      })
    }
    await this.store.updateAccount(config.key, (draft) => {
      if (draft.redistribution) draft.redistribution = {
        ...freshRedistribution(event.observation.resetAt), status: 'disabled', message: '新周期已关闭再均分，按需重新开启',
      }
      draft.reset.observation = event.observation
      draft.reset.lastHandledResetAt = event.observation.resetAt
      draft.reset.lastCompletedEventAt = nowIso()
      draft.reset.pendingEvent = null
      this.clearError(draft, 'reset')
    })
    await this.store.addEvent({
      severity: 'success',
      category: 'reset',
      summary: `${config.label}：已重置 ${event.targetSubscriptionIds.length} 个订阅的周用量`,
      accountKey: config.key,
      details: { eventId: event.id, subscriptionIds: event.targetSubscriptionIds },
    })
  }

  private async recordCycleObservation(
    config: AccountConfig,
    observation: QuotaObservation,
    usageUsd: number,
    resetAtToleranceSeconds: number,
    estimate?: { cycleCapacityUsd: number; reserveUsd: number; allocatableCapacityUsd: number; perShareCapacityUsd: number },
  ): Promise<void> {
    await this.store.updateAccount(config.key, (draft) => {
      const existing = draft.reset.cycles ?? []
      const previous = existing.find((cycle) => isSameResetWindow(cycle.resetAt, observation.resetAt, resetAtToleranceSeconds))
      const cycleResetAt = previous?.resetAt ?? observation.resetAt
      const cycle: ResetCycleSummary = {
        ...(previous ?? {}),
        resetAt: cycleResetAt,
        startAt: previous?.startAt ?? cycleResetAt - SEVEN_DAYS_SECONDS,
        status: 'current',
        observedAt: observation.observedAt,
        usedPercent: observation.usedPercent,
        usageUsd,
        perShareUsageUsd: Math.round((usageUsd / config.shareCount + Number.EPSILON) * 100) / 100,
        ...(estimate ? {
          estimatedCycleCapacityUsd: estimate.cycleCapacityUsd,
          reserveUsd: estimate.reserveUsd,
          allocatableCapacityUsd: estimate.allocatableCapacityUsd,
          perShareCapacityUsd: estimate.perShareCapacityUsd,
        } : {}),
      }
      draft.reset.cycles = [
        cycle,
        ...existing
          .filter((item) => item.resetAt !== cycleResetAt)
          .map((item) => item.status === 'current' ? { ...item, status: 'completed' as const } : item),
      ].sort((left, right) => right.resetAt - left.resetAt).slice(0, MAX_CYCLE_HISTORY)
    })
  }

  private async finalizeCycle(accountKey: string, observation: QuotaObservation, shareCount: number): Promise<void> {
    await this.store.updateAccount(accountKey, (draft) => {
      const existing = draft.reset.cycles ?? []
      const toleranceSeconds = this.config.resetSync.resetAtToleranceSeconds
      const current = existing.find((cycle) => isSameResetWindow(cycle.resetAt, observation.resetAt, toleranceSeconds))
      const capacity = draft.capacity && isSameResetWindow(draft.capacity.resetAt, observation.resetAt, toleranceSeconds)
        ? draft.capacity
        : undefined
      const cycleResetAt = current?.resetAt ?? capacity?.resetAt ?? observation.resetAt
      const usageUsd = current?.usageUsd ?? capacity?.localStandardCostUsd
      const estimatedCycleCapacityUsd = current?.estimatedCycleCapacityUsd ?? capacity?.estimatedCycleCapacityUsd
      const reserveUsd = current?.reserveUsd ?? capacity?.reserveUsd
      const allocatableCapacityUsd = current?.allocatableCapacityUsd ?? capacity?.allocatableCapacityUsd
      const perShareCapacityUsd = current?.perShareCapacityUsd ?? capacity?.perShareCapacityUsd
      const cycle: ResetCycleSummary = {
        ...(current ?? {}),
        resetAt: cycleResetAt,
        startAt: current?.startAt ?? cycleResetAt - SEVEN_DAYS_SECONDS,
        status: 'completed',
        observedAt: current?.observedAt ?? observation.observedAt,
        usedPercent: current?.usedPercent ?? observation.usedPercent,
        ...(usageUsd === undefined ? {} : {
          usageUsd,
          perShareUsageUsd: current?.perShareUsageUsd
            ?? Math.round((usageUsd / shareCount + Number.EPSILON) * 100) / 100,
        }),
        ...(estimatedCycleCapacityUsd === undefined ? {} : { estimatedCycleCapacityUsd }),
        ...(reserveUsd === undefined ? {} : { reserveUsd }),
        ...(allocatableCapacityUsd === undefined ? {} : { allocatableCapacityUsd }),
        ...(perShareCapacityUsd === undefined ? {} : { perShareCapacityUsd }),
      }
      draft.reset.cycles = [
        cycle,
        ...existing.filter((item) => !isSameResetWindow(item.resetAt, observation.resetAt, toleranceSeconds)),
      ].sort((left, right) => right.resetAt - left.resetAt).slice(0, MAX_CYCLE_HISTORY)
    })
  }

  private async syncCapacity(config: AccountConfig, readSubscriptions: () => Promise<UserSubscription[]>): Promise<void> {
    const accountId = await this.resolveAccount(config)
    const [observation, usage, subscriptions] = await Promise.all([
      this.client.openAIQuota(accountId).then(quota => this.quotaObservation(quota)),
      this.client.accountUsage(accountId),
      readSubscriptions().then(items => items.filter(item => config.targetGroupIds.includes(item.group_id))),
    ])
    const end = usage.seven_day?.resets_at
    if (end != null && !isSameResetWindow(observation.resetAt, Date.parse(end) / 1000, this.config.resetSync.resetAtToleranceSeconds)) {
      throw new Error('七日成本与上游额度窗口不一致')
    }
    const standardCostUsd = usage.seven_day?.window_stats?.standard_cost
    if (typeof standardCostUsd !== 'number' || !Number.isFinite(standardCostUsd)) {
      throw new Error('本周 standard_cost 尚不可用')
    }

    const accountState = this.store.account(config.key)
    const previousCapacity = accountState?.capacity
    const toleranceSeconds = this.config.resetSync.resetAtToleranceSeconds
    const sameCapacityWindow = previousCapacity !== undefined
      && isSameResetWindow(previousCapacity.resetAt, observation.resetAt, toleranceSeconds)
    const matchingCycle = accountState?.reset.cycles?.find((cycle) => (
      isSameResetWindow(cycle.resetAt, observation.resetAt, toleranceSeconds)
    ))
    const canonicalResetAt = matchingCycle?.resetAt
      ?? (sameCapacityWindow ? previousCapacity.resetAt : observation.resetAt)
    const previousSamples = sameCapacityWindow
      ? previousCapacity.estimationSamples ?? []
      : []
    const estimationSamples = appendDistinctCapacitySample(
      previousSamples,
      standardCostUsd,
      observation.usedPercent,
      observation.observedAt,
    )
    const currentBucket = Math.floor(observation.usedPercent)
    const samePercentBucket = sameCapacityWindow
      && Math.floor(previousCapacity.usedPercent) === currentBucket
    const percentBucketAdvanced = !sameCapacityWindow
      || currentBucket > Math.floor(previousCapacity.usedPercent)
    const eligibleSamples = estimationSamples
      .filter((sample) => sample.usedPercent >= this.config.capacitySync.minimumUsedPercent)
      .slice(-CAPACITY_ESTIMATE_WINDOW)
    const previousEstimate = stableCapacityEstimate(sameCapacityWindow ? previousCapacity : undefined)
      ?? stableCapacityEstimate(matchingCycle)
    const configuredReserveUsd = previousEstimate === undefined
      ? undefined
      : resolveReserveUsd(previousEstimate.estimatedCycleCapacityUsd, {
        mode: config.reserveMode,
        value: config.reserveValue,
      })
    const allocationInputsChanged = sameCapacityWindow
      && previousEstimate !== undefined
      && (previousEstimate.reserveUsd !== configuredReserveUsd || previousCapacity.shareCount !== config.shareCount)
    const shouldEstimate = eligibleSamples.length > 0
      && (percentBucketAdvanced || previousEstimate === undefined || allocationInputsChanged)
    const reconcile = sameCapacityWindow && (previousCapacity.status === 'failed'
      || previousCapacity.groups.some(group => group.status === 'failed' || !config.targetGroupIds.includes(group.groupId))
      || (previousCapacity.groups.length > 0 && config.targetGroupIds.some(id => !previousCapacity.groups.some(group => group.groupId === id))))
    const estimate = shouldEstimate
      ? estimateCapacityFromSamples(
        eligibleSamples,
        config.shareCount,
        { mode: config.reserveMode, value: config.reserveValue },
      )
      : reconcile && previousEstimate ? { ...previousEstimate, cycleCapacityUsd: previousEstimate.estimatedCycleCapacityUsd } : undefined
    await this.recordCycleObservation(
      config,
      observation,
      standardCostUsd,
      this.config.resetSync.resetAtToleranceSeconds,
      estimate,
    )

    if (!estimate) {
      const belowMinimum = observation.usedPercent < this.config.capacitySync.minimumUsedPercent
      const message = belowMinimum
        ? `使用率低于 ${this.config.capacitySync.minimumUsedPercent}%，仅采样，未更新分组`
        : samePercentBucket
          ? `使用率仍在 ${currentBucket}% 桶内，沿用上一估值`
          : !percentBucketAdvanced
            ? `使用率桶未前进，仅采样，未更新分组`
            : '当前样本尚不可用，未更新分组'
      const capacity: CapacityRuntime = {
        observedAt: observation.observedAt,
        resetAt: canonicalResetAt,
        usedPercent: observation.usedPercent,
        localStandardCostUsd: standardCostUsd,
        shareCount: config.shareCount,
        activeSubscriptions: subscriptions.length,
        status: previousEstimate?.estimatedCycleCapacityUsd === undefined ? 'insufficient-sample' : 'unchanged',
        message,
        groups: sameCapacityWindow ? previousCapacity.groups : [],
        estimationSamples,
        ...(previousEstimate?.estimatedCycleCapacityUsd === undefined ? {} : {
          estimatedCycleCapacityUsd: previousEstimate.estimatedCycleCapacityUsd,
          reserveUsd: previousEstimate.reserveUsd,
          allocatableCapacityUsd: previousEstimate.allocatableCapacityUsd,
          perShareCapacityUsd: previousEstimate.perShareCapacityUsd,
        }),
      }
      await this.saveCapacity(config, capacity)
      await this.redistribute(config, observation, standardCostUsd, previousEstimate, subscriptions)
      return
    }

    const groups = await Promise.all(config.targetGroupIds.map((groupId) => this.client.group(groupId)))
    const redistribution = accountState?.redistribution
    const currentRedistribution = redistribution && isSameResetWindow(redistribution.resetAt, observation.resetAt, toleranceSeconds)
      ? redistribution : undefined
    const allocations = []
    let failed = false
    let updated = 0
    for (const group of groups) {
      const current = group.weekly_limit_usd
      const floor = currentRedistribution?.limits.find(item => item.groupId === group.id)?.limitUsd ?? 0
      // 本周期开始追加后，由再分配账本维护周限，避免容量增长同时抬高基础周限和追加额度。
      const targetLimit = floor > 0 ? floor : estimate.perShareCapacityUsd
      const shouldUpdate = !currentRedistribution?.pending && (current === null
        || current !== targetLimit && Math.abs(current - targetLimit) >= this.config.capacitySync.minimumChangeUsd)
      if (!shouldUpdate) {
        allocations.push(this.allocation(group, targetLimit, false, 'unchanged'))
        continue
      }
      try {
        await this.client.updateGroupWeeklyLimit(group, targetLimit)
        allocations.push(this.allocation(group, targetLimit, true, 'updated'))
        group.weekly_limit_usd = targetLimit
        updated += 1
      } catch (error) {
        failed = true
        allocations.push({
          ...this.allocation(group, targetLimit, false, 'failed'),
          error: errorMessage(error),
        })
      }
    }

    const capacity: CapacityRuntime = {
      observedAt: observation.observedAt,
      resetAt: canonicalResetAt,
      usedPercent: observation.usedPercent,
      localStandardCostUsd: standardCostUsd,
      estimatedCycleCapacityUsd: estimate.cycleCapacityUsd,
      reserveUsd: estimate.reserveUsd,
      allocatableCapacityUsd: estimate.allocatableCapacityUsd,
      perShareCapacityUsd: estimate.perShareCapacityUsd,
      shareCount: config.shareCount,
      activeSubscriptions: subscriptions.length,
      status: failed ? 'failed' : updated > 0 ? 'updated' : 'unchanged',
      message: failed
        ? '部分分组更新失败'
        : updated > 0 ? `已更新 ${updated} 个分组` : '分组周限已是最新值',
      groups: allocations,
      estimationSamples,
    }
    await this.saveCapacity(config, capacity)
    if (failed) throw new Error('部分目标分组周限更新失败')
    if (updated > 0) {
      const reserveDescription = config.reserveMode === 'percent'
        ? `${config.reserveValue}%（$${estimate.reserveUsd.toFixed(2)}）`
        : `$${estimate.reserveUsd.toFixed(2)}`
      await this.store.addEvent({
        severity: 'success',
        category: 'capacity',
        summary: `${config.label}：预留 ${reserveDescription} 后，每份周限已更新为 $${estimate.perShareCapacityUsd.toFixed(2)}`,
        accountKey: config.key,
        details: {
          usedPercent: observation.usedPercent,
          standardCostUsd,
          estimatedCycleCapacityUsd: estimate.cycleCapacityUsd,
          reserveMode: config.reserveMode,
          reserveValue: config.reserveValue,
          reserveUsd: estimate.reserveUsd,
          allocatableCapacityUsd: estimate.allocatableCapacityUsd,
          shareCount: config.shareCount,
          targetGroupIds: config.targetGroupIds,
          sampleCount: eligibleSamples.length,
          sampleUsedPercents: eligibleSamples.map((sample: CapacityEstimateSample) => sample.usedPercent),
        },
      })
    }
    await this.redistribute(config, observation, standardCostUsd, {
      estimatedCycleCapacityUsd: estimate.cycleCapacityUsd,
      reserveUsd: estimate.reserveUsd,
      allocatableCapacityUsd: estimate.allocatableCapacityUsd,
      perShareCapacityUsd: estimate.perShareCapacityUsd,
    }, subscriptions, groups)
  }

  private async redistribute(config: AccountConfig, observation: QuotaObservation, standardCostUsd: number,
    estimate: StableCapacityEstimate | undefined, subscriptions: UserSubscription[], groups?: AdminGroup[]): Promise<void> {
    const account = this.store.account(config.key)
    if (!config.redistributionEnabled && !account?.redistribution) return
    const reset = account?.reset
    const resetReady = Boolean(reset?.observation && !reset.pendingEvent && isSameResetWindow(
      reset.observation.resetAt, observation.resetAt, this.config.resetSync.resetAtToleranceSeconds))
    const service = new QuotaRedistributor(this.client, this.store,
      key => this.config.accounts.find(item => item.key === key), this.config.resetSync.resetAtToleranceSeconds)
    await service.run(config, {
      resetAt: observation.resetAt, usedPercent: observation.usedPercent, standardCostUsd,
      estimatedCycleCapacityUsd: estimate?.estimatedCycleCapacityUsd, reserveUsd: estimate?.reserveUsd, resetReady,
      groups: groups ?? await Promise.all(config.targetGroupIds.map(id => this.client.group(id))), subscriptions,
    })
  }

  private allocation(
    group: AdminGroup,
    targetLimitUsd: number,
    updated: boolean,
    status: 'updated' | 'unchanged' | 'failed',
  ) {
    return {
      groupId: group.id,
      name: group.name,
      currentLimitUsd: group.weekly_limit_usd,
      targetLimitUsd,
      rateMultiplier: group.rate_multiplier,
      updated,
      status,
    } as const
  }

  private async saveCapacity(config: AccountConfig, capacity: CapacityRuntime): Promise<void> {
    await this.store.updateAccount(config.key, (draft) => {
      draft.capacity = capacity
      this.clearError(draft, 'capacity')
    })
  }

  private clearError(account: import('../../shared/contracts.js').AccountRuntime, kind: JobKind): void {
    if (account.lastErrorJob !== kind) return
    delete account.lastError
    delete account.lastErrorAt
    delete account.lastErrorJob
  }
}
