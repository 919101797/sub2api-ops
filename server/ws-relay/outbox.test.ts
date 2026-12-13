import { createServer } from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { WsAuditDelivery, WsAuditOutbox } from './outbox.js'

const cleanup: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()?.()
})

describe('WS audit outbox', () => {
  it('场景-007-11：发件箱容量不足时保留已写消息，重启重新核算字节数', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ws-audit-capacity-'))
    cleanup.push(() => rm(directory, { recursive: true, force: true }))
    const outbox = new WsAuditOutbox(directory, 512)
    await outbox.initialize()
    const first = {
      id: 'test.ws.1', connectionId: 'test', sequence: 1, capturedAt: new Date().toISOString(),
      endpoint: '/v1/responses', payload: '第一条',
    }
    await outbox.persist(first)
    const used = await outbox.usage()
    expect(used.bytes).toBeGreaterThan(Buffer.byteLength(first.payload))
    const second = { ...first, id: 'test.ws.2', sequence: 2, payload: Buffer.alloc(512 - used.bytes) }
    await expect(outbox.persist(second)).rejects.toThrow('storage limit')
    const restarted = new WsAuditOutbox(directory, 512)
    await restarted.initialize()
    expect(await restarted.usage()).toMatchObject({ messages: used.messages, bytes: used.bytes, maximumBytes: used.maximumBytes })
    expect((await restarted.entries()).map(message => message.id)).toEqual([first.id])
    await restarted.remove(first.id)
    expect(await restarted.usage()).toMatchObject({ messages: 0, bytes: 0 })
  })

  it.each([201, 204])('场景-007-03/10：503 后重试，收到 %i 才移除文件', async status => {
    const directory = await mkdtemp(join(tmpdir(), 'ws-audit-outbox-'))
    cleanup.push(() => rm(directory, { recursive: true, force: true }))
    const outbox = new WsAuditOutbox(directory)
    await outbox.initialize()
    const capturedAt = new Date().toISOString()
    await outbox.persist({
      id: 'connection-1.ws.1',
      connectionId: 'connection-1',
      sequence: 1,
      capturedAt,
      endpoint: '/v1/responses#websocket',
      payload: '{"type":"response.create","input":"完整输入"}',
    })
    expect(await outbox.pendingCount()).toBe(1)
    expect(await outbox.entries()).toEqual([expect.objectContaining({ id: 'connection-1.ws.1', capturedAt })])

    let attempts = 0
    const captureServer = createServer((_request, response) => {
      attempts += 1
      response.writeHead(attempts === 1 ? 503 : status).end()
    })
    await new Promise<void>((resolve) => captureServer.listen(0, '127.0.0.1', resolve))
    cleanup.push(() => new Promise<void>((resolve) => captureServer.close(() => resolve())))
    const address = captureServer.address()
    if (!address || typeof address === 'string') throw new Error('Capture test server did not bind')
    const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() }
    const delivery = new WsAuditDelivery(outbox, `http://127.0.0.1:${address.port}/capture`, 'x'.repeat(32), logger, 10, 20)
    cleanup.push(() => delivery.close())
    delivery.start()

    await vi.waitFor(async () => expect(await outbox.pendingCount()).toBe(0), { timeout: 2_000, interval: 10 })
    expect(attempts).toBe(2)
  })
})

it('场景-012-07：重启只加载元数据，投递保留二进制原始字节与长度', async () => {
  const { createHash } = await import('node:crypto')
  const directory = await mkdtemp(join(tmpdir(), 'ws-stream-outbox-'))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const outbox = new WsAuditOutbox(directory); await outbox.initialize()
  const payload = Buffer.alloc(2 * 1024 * 1024, 0xff)
  await outbox.persist({ id: 'binary.ws.1',connectionId:'binary',sequence:1,capturedAt:new Date().toISOString(),endpoint:'/v1/responses#websocket',payload })
  const restarted = new WsAuditOutbox(directory); await restarted.initialize()
  const entries = await restarted.entries()
  expect(entries[0]).not.toHaveProperty('payload')
  expect(entries[0]!.payloadBytes).toBe(payload.length)
  let captured = ''
  const server = createServer((req,res) => {
    const hash = createHash('sha256'); req.on('data',(chunk: Buffer) => hash.update(chunk)); req.on('end',() => { captured=hash.digest('hex');res.writeHead(201).end() })
  })
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve))
  cleanup.push(() => new Promise<void>(resolve => server.close(() => resolve())))
  const address=server.address() as {port:number}
  const delivery=new WsAuditDelivery(restarted,`http://127.0.0.1:${address.port}/capture`,'s'.repeat(32),{error:vi.fn(),info:vi.fn(),warn:vi.fn()})
  cleanup.push(() => delivery.close()); delivery.start()
  await vi.waitFor(async () => expect(await restarted.pendingCount()).toBe(0))
  expect(captured).toBe(createHash('sha256').update(payload).digest('hex'))
})

it('场景-007-13/14：坏文件和明确拒绝独立隔离，跳过不计为存储', async () => {
  const directory = await mkdtemp(join(tmpdir(),'ops-ws-check-'))
  cleanup.push(()=>rm(directory,{recursive:true,force:true}))
  await writeFile(join(directory, 'a'.repeat(64)+'.capture'),'broken')
  const outbox = new WsAuditOutbox(directory)
  await outbox.initialize()
  for (const sequence of [1,2,3]) await outbox.persist({id:'c.ws.'+sequence,sequence,connectionId:'c',
    capturedAt:new Date(Date.now()-600_000+sequence).toISOString(),endpoint:'/v1/responses',payload:'{}'})
  expect((await outbox.usage()).oldestAgeSeconds).toBeGreaterThan(590)
  const logger={error:vi.fn(),info:vi.fn(),warn:vi.fn()}
  const delivery = new WsAuditDelivery(outbox, 'http://example.test', 'secret', logger)
  const statuses=[400,204,201]
  vi.stubGlobal('fetch',vi.fn(async ()=>new Response(null,{status:statuses.shift()!})))
  try {
    delivery.start()
    await vi.waitFor(async ()=> expect(await outbox.pendingCount()).toBe(0))
    expect(await outbox.usage()).toMatchObject({quarantined:2,warning:true})
    expect(delivery.stats).toMatchObject({skipped:1,stored:1,failed:1})
  } finally { await delivery.close(); vi.unstubAllGlobals() }
})
