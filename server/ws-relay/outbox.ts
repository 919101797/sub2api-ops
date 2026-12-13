import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { PROMPT_WS_CAPTURE_CONTENT_TYPE } from '../prompt-audit/routes.js'

export interface WsAuditEnvelope {
  id: string
  connectionId: string
  sequence: number
  capturedAt: string
  endpoint: string
  payload: string | Buffer
}

export interface WsAuditLogger {
  error(values: Record<string, unknown>, message: string): void
  info(values: Record<string, unknown>, message: string): void
  warn(values: Record<string, unknown>, message: string): void
}

function envelopeFileName(id: string): string {
  return `${createHash('sha256').update(id).digest('hex')}.capture`
}

function validateEnvelope(value: unknown): WsAuditEnvelope {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid WS audit envelope')
  const candidate = value as Record<string, unknown>
  if (typeof candidate.id !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(candidate.id)) throw new Error('Invalid WS audit id')
  if (typeof candidate.connectionId !== 'string' || !/^[A-Za-z0-9._:-]{1,96}$/.test(candidate.connectionId)) throw new Error('Invalid WS connection id')
  if (!Number.isSafeInteger(candidate.sequence) || Number(candidate.sequence) < 1) throw new Error('Invalid WS message sequence')
  if (typeof candidate.capturedAt !== 'string' || !Number.isFinite(Date.parse(candidate.capturedAt))) throw new Error('Invalid WS capture time')
  if (typeof candidate.endpoint !== 'string' || candidate.endpoint.length < 1 || candidate.endpoint.length > 128) throw new Error('Invalid WS endpoint')
  if (typeof candidate.payload !== 'string' && !Buffer.isBuffer(candidate.payload)) throw new Error('Invalid WS payload')
  return candidate as unknown as WsAuditEnvelope
}

interface StoredEnvelope extends Omit<WsAuditEnvelope, 'payload'> { payloadBytes: number; path: string; offset: number }

export class WsAuditOutbox {
  private bytes = 0
  private readonly times = new Map<string, number>()
  private quarantined = 0
  private operation = Promise.resolve()

  constructor(
    private readonly directory: string,
    private readonly maximumBytes = 512 * 1024 * 1024,
  ) {}

  async initialize(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    await chmod(this.directory, 0o700)
    const all = await readdir(this.directory)
    if (all.some(name => /^[a-f0-9]{64}\.json$/.test(name))) throw new Error('发件箱包含旧格式消息，请先用旧版本完成投递')
    for (const name of all) {
      if (!/^[a-f0-9]{64}\.(capture|invalid)$/.test(name)) continue
      const file = await stat(join(this.directory, name))
      this.bytes += file.size
      if (name.endsWith('.invalid')) this.quarantined++
      else this.times.set(name, file.mtimeMs)
    }
  }

  async persist(envelope: WsAuditEnvelope): Promise<void> {
    return this.serialized(async () => {
      validateEnvelope(envelope)
      const { payload, ...metadata } = envelope
      const raw = Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
      const header = Buffer.from(JSON.stringify({ ...metadata, payloadBytes: raw.length }))
      const prefix = Buffer.alloc(4); prefix.writeUInt32BE(header.length)
      const contentBytes = 4 + header.length + raw.length
      if (this.bytes + contentBytes > this.maximumBytes) throw new Error('WS audit outbox storage limit exceeded')
      const destination = join(this.directory, envelopeFileName(envelope.id))
      const temporary = join(this.directory, `.${envelopeFileName(envelope.id)}.${randomUUID()}.tmp`)
      try {
        const file = await open(temporary, 'wx', 0o600)
        try { await file.writeFile(prefix); await file.writeFile(header); await file.writeFile(raw); await file.sync() }
        finally { await file.close() }
        await rename(temporary, destination)
        const directory = await open(this.directory, 'r')
        await directory.sync().finally(() => directory.close())
        this.bytes += contentBytes
        this.times.set(envelopeFileName(envelope.id), Date.parse(envelope.capturedAt))
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => undefined)
        throw error
      }
    })
  }

  async entries(): Promise<StoredEnvelope[]> {
    const entries: StoredEnvelope[] = []
    for (const name of [...this.times.keys()]) {
      try {
        const entry = await this.readEntry(name)
        this.times.set(name, Date.parse(entry.capturedAt))
        entries.push(entry)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code) throw error
        await this.quarantine(name)
      }
    }
    return entries.sort((left, right) => left.capturedAt.localeCompare(right.capturedAt) || left.sequence - right.sequence)
  }

  async quarantine(name: string) {
    if (!/^[a-f0-9]{64}\.capture$/.test(name)) throw new Error('无效文件名')
    await this.serialized(async () => {
      await rename(join(this.directory, name), join(this.directory, name.replace('.capture', '.invalid')))
      this.times.delete(name)
      this.quarantined++
    })
  }

  private async readEntry(name: string): Promise<StoredEnvelope> {
      const path = join(this.directory, name)
      const file = await open(path, 'r')
      try {
        const prefix = Buffer.alloc(4)
        if ((await file.read(prefix, 0, 4, 0)).bytesRead !== 4) throw new Error('Invalid WS capture header')
        const length = prefix.readUInt32BE()
        if (length > 4096 || length < 1) throw new Error('Invalid WS capture header length')
        const header = Buffer.alloc(length)
        if ((await file.read(header, 0, length, 4)).bytesRead !== length) throw new Error('Incomplete WS capture header')
        const metadata = JSON.parse(header.toString()) as Omit<StoredEnvelope, 'path' | 'offset'>
        validateEnvelope({ ...metadata, payload: '' })
        if (name !== envelopeFileName(metadata.id)) throw new Error('WS message ID mismatch')
        if (!Number.isSafeInteger(metadata.payloadBytes) || metadata.payloadBytes < 0 || (await file.stat()).size !== 4 + length + metadata.payloadBytes) throw new Error('Invalid WS capture length')
        return { ...metadata, path, offset: 4 + length }
      } finally { await file.close() }
  }

  async remove(id: string): Promise<void> {
    return this.serialized(async () => {
      const path = join(this.directory, envelopeFileName(id))
      const size = await stat(path).then((value) => value.size).catch(() => 0)
      await rm(path, { force: true })
      this.times.delete(envelopeFileName(id))
      this.bytes = Math.max(0, this.bytes - size)
    })
  }

  async pendingCount(): Promise<number> {
    return this.times.size
  }

  async usage() {
    const now = Date.now()
    let oldest = now
    for (const time of this.times.values()) oldest = Math.min(oldest, time)
    const oldestAgeSeconds = Math.floor((now - oldest) / 1000)
    return { messages: this.times.size, bytes: this.bytes, maximumBytes: this.maximumBytes,
      oldestAgeSeconds, quarantined: this.quarantined,
      warning: this.quarantined > 0 || oldestAgeSeconds >= 300 || this.bytes >= this.maximumBytes * 0.8 }
  }

  private serialized<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operation.then(operation, operation)
    this.operation = result.then(() => undefined, () => undefined)
    return result
  }
}

export class WsAuditDelivery {
  private timer: NodeJS.Timeout | undefined
  private draining: Promise<void> | undefined
  private stopped = false
  private wakeRequested = false
  readonly stats = {stored: 0, skipped: 0, failed: 0, retrying: false}
  private retryDelayMs: number

  constructor(
    private readonly outbox: WsAuditOutbox,
    private readonly captureUrl: string,
    private readonly captureSecret: string,
    private readonly logger: WsAuditLogger,
    private readonly minimumRetryDelayMs = 500,
    private readonly maximumRetryDelayMs = 30_000,
  ) {
    this.retryDelayMs = minimumRetryDelayMs
  }

  start(): void {
    this.wake()
  }

  wake(): void {
    if (this.stopped) return
    if (this.draining) {
      this.wakeRequested = true
      return
    }
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.draining = this.drain().finally(() => {
        this.draining = undefined
        if (this.wakeRequested) {
          this.wakeRequested = false
          this.wake()
        }
      })
    }, 0)
    this.timer.unref()
  }

  private scheduleRetry(): void {
    if (this.stopped || this.timer) return
    this.stats.retrying = true
    const delay = this.retryDelayMs
    this.retryDelayMs = Math.min(this.maximumRetryDelayMs, this.retryDelayMs * 2)
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.wake()
    }, delay)
    this.timer.unref()
  }

  private async drain(): Promise<void> {
    try {
      const entries = await this.outbox.entries()
      const usage = await this.outbox.usage()
      if (usage.warning) this.logger.warn(usage, 'WS 审计发件箱需要检查')
      for (const envelope of entries) {
        if (this.stopped) return
        const status = await this.deliver(envelope)
        if (status === 400 || status === 422 || status === 413) {
          this.stats.failed++
          await this.outbox.quarantine(envelopeFileName(envelope.id))
          this.logger.error({requestId: envelope.id, status}, 'WS 审计消息已隔离')
          continue
        }
        if (status !== 201 && status !== 204) {
          this.stats.failed++
          this.scheduleRetry()
          return
        }
        if (status === 201) this.stats.stored++
        else this.stats.skipped++
        await this.outbox.remove(envelope.id)
        this.retryDelayMs = this.minimumRetryDelayMs
      }
      this.stats.retrying = false
    } catch {
      this.stats.failed++
      this.logger.error({}, 'WS 审计 outbox 处理失败')
      this.scheduleRetry()
    }
  }

  private async deliver(envelope: StoredEnvelope): Promise<number> {
    // 采集端可能在读取正文前回复。必须先打开文件，才能在确认后安全地隔离或删除。
    const file = await open(envelope.path, 'r')
    const stream = file.createReadStream({ start: envelope.offset, autoClose: false })
    try {
      const response = await fetch(this.captureUrl, {
        method: 'POST',
        headers: {
          'content-type': PROMPT_WS_CAPTURE_CONTENT_TYPE,
          'content-length': String(envelope.payloadBytes),
          'x-ops-capture-secret': this.captureSecret,
          'x-request-id': envelope.id,
          'x-ws-connection-id': envelope.connectionId,
          'x-ws-message-sequence': String(envelope.sequence),
          'x-captured-at': envelope.capturedAt,
        },
        body: stream as unknown as NonNullable<Parameters<typeof fetch>[1]>['body'],
        duplex: 'half',
        signal: AbortSignal.timeout(5_000),
      } as RequestInit & { duplex: 'half' })
      await response.body?.cancel()
      if (![201,204,400,413,422].includes(response.status)) {
        this.logger.warn({ requestId: envelope.id, statusCode: response.status }, 'WS 审计采集端点暂不可用')
      }
      return response.status
    } catch {
      this.logger.warn({ requestId: envelope.id }, 'WS 审计消息将在本地重试')
      return 0
    } finally {
      stream.destroy()
      await file.close()
    }
  }

  async close(): Promise<void> {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    await this.draining
  }
}
