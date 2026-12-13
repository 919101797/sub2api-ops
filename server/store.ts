import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { writeAtomicJson } from './atomic-json.js'

import type {
  AccountConfig,
  AccountRuntime,
  AuditEvent,
  EventSeverity,
  JobRuntime,
  PersistedState,
} from '../shared/contracts.js'

const MAX_EVENTS = 500

function nowIso(): string {
  return new Date().toISOString()
}

function initialJob(kind: JobRuntime['kind']): JobRuntime {
  return {
    kind,
    health: 'idle',
    running: false,
    failures: 0,
    message: '等待首次运行',
  }
}

function initialState(): PersistedState {
  return {
    version: 2,
    updatedAt: nowIso(),
    accounts: {},
    jobs: {
      reset: initialJob('reset'),
      capacity: initialJob('capacity'),
    },
    events: [],
  }
}

function clone<T>(value: T): T {
  return structuredClone(value)
}

export class StateStore {
  private state: PersistedState = initialState()
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly path: string) {}

  async initialize(): Promise<void> {
    try {
      const parsed = JSON.parse(await readFile(this.path, 'utf8')) as PersistedState
      if (parsed.version !== 2) {
        throw new Error(`Unsupported state version: ${String(parsed.version)}`)
      }
      this.state = parsed
      for (const job of Object.values(parsed.jobs)) {
        if (job.running) {
          job.running = false
          job.health = 'degraded'
          job.message = '上次执行中断，等待重新检查'
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error
      }
      await this.persist(this.state)
    }
    const history = this.path + '.events'
    try {
      this.state.events = JSON.parse(await readFile(history, 'utf8')) as AuditEvent[]
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      await writeAtomicJson(history, this.state.events)
    }
  }

  snapshot(): PersistedState {
    return clone(this.state)
  }

  account(key: string) {
    return clone(this.state.accounts[key])
  }

  resetCreditUse(accountId: number) {
    return clone(this.state.resetCreditUses?.[accountId])
  }

  jobs() { return clone(this.state.jobs) }
  get restoreIdle() { return this.state.restoreIdle === true }
  get storageError() { return this.failed || this.eventsFailed }
  private eventsFailed = false
  private failed = false

  private enqueue(task: () => Promise<void>) {
    const pending = this.queue.then(task)
    this.queue = pending.catch(() => undefined)
    return pending
  }

  async update(mutator: (draft: Omit<PersistedState, 'events'>) => void | Promise<void>): Promise<void> {
    return this.enqueue(async () => {
      const {events, ...state} = this.state
      const draft = clone(state)
      await mutator(draft)
      draft.updatedAt = nowIso()
      try {
        await this.persist(draft)
        this.state = {...draft, events}
        this.failed = false
      } catch (error) {
        this.failed = true
        throw error
      }
    })
  }

  async ensureAccounts(accounts: AccountConfig[]): Promise<void> {
    await this.update((draft) => {
      const configured = new Set(accounts.map((account) => account.key))
      for (const key of Object.keys(draft.accounts)) {
        if (!configured.has(key)) {
          delete draft.accounts[key]
        }
      }
      for (const account of accounts) {
        const previous = draft.accounts[account.key]
        const current = previous?.email === account.email ? previous : undefined
        draft.accounts[account.key] = {
          key: account.key,
          email: account.email,
          label: account.label,
          reset: current?.reset ?? {},
          ...(current?.accountId ? { accountId: current.accountId } : {}),
          ...(current?.resolvedAt ? { resolvedAt: current.resolvedAt } : {}),
          ...(current?.capacity ? { capacity: current.capacity } : {}),
          ...(current?.redistribution ? { redistribution: current.redistribution } : {}),
          ...(current?.lastError ? { lastError: current.lastError } : {}),
          ...(current?.lastErrorAt ? { lastErrorAt: current.lastErrorAt } : {}),
          ...(current?.lastErrorJob ? { lastErrorJob: current.lastErrorJob } : {}),
        }
      }
    })
  }

  async addEvent(input: {
    severity: EventSeverity
    category: AuditEvent['category']
    summary: string
    accountKey?: string
    details?: Record<string, unknown>
  }): Promise<AuditEvent> {
    const event: AuditEvent = {
      id: randomUUID(),
      createdAt: nowIso(),
      severity: input.severity,
      category: input.category,
      summary: input.summary,
      ...(input.accountKey ? { accountKey: input.accountKey } : {}),
      ...(input.details ? { details: input.details } : {}),
    }
    await this.enqueue(async () => {
      const events = [event, ...this.state.events].slice(0, MAX_EVENTS)
      try {
        await writeAtomicJson(this.path + '.events', events)
        this.state.events = events
        this.eventsFailed = false
      } catch (error) {
        this.eventsFailed = true
        throw error
      }
    })
    return event
  }

  async updateAccount(key: string, mutator: (account: AccountRuntime) => void): Promise<void> {
    await this.update((draft) => {
      const account = draft.accounts[key]
      if (!account) {
        throw new Error(`Account state not initialized: ${key}`)
      }
      mutator(account)
    })
  }

  async startJob(kind: JobRuntime['kind'], manual: boolean): Promise<string> {
    const startedAt = nowIso()
    await this.update((draft) => {
      draft.jobs[kind] = {
        ...(draft.jobs[kind] ?? initialJob(kind)),
        kind,
        health: 'running',
        running: true,
        lastStartedAt: startedAt,
        message: manual ? '正在手动执行' : '正在按计划执行',
      }
    })
    return startedAt
  }

  async finishJob(kind: JobRuntime['kind'], startedAt: string, failures: number, message: string): Promise<void> {
    const completedAt = nowIso()
    const duration = Math.max(0, Date.parse(completedAt) - Date.parse(startedAt))
    await this.update((draft) => {
      draft.jobs[kind] = {
        ...(draft.jobs[kind] ?? initialJob(kind)),
        kind,
        health: failures > 0 ? 'degraded' : 'healthy',
        running: false,
        lastCompletedAt: completedAt,
        ...(failures ? {} : {lastSuccessAt: completedAt}),
        lastDurationMs: duration,
        failures,
        message,
      }
    })
  }

  async setNextRun(kind: JobRuntime['kind'], nextRunAt: string): Promise<void> {
    await this.update((draft) => {
      (draft.jobs[kind] ??= initialJob(kind)).nextRunAt = nextRunAt
    })
  }

  private async persist(value: Omit<PersistedState, 'events'>): Promise<void> {
    await writeAtomicJson(this.path, value)
  }
}
