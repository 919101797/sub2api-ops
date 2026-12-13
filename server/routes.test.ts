// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Fastify from 'fastify'
import { expect, it, vi } from 'vitest'
import { registerRoutes } from './routes.js'
import { registerSecurityHeaders } from './security-headers.js'
import { StateStore } from './store.js'
import { loadConfig } from './config.js'
import { AutomationEngine } from './automation/engine.js'
import { Sub2ApiClient } from './sub2api-client.js'

it('场景-006-08b：查询超时明确返回 504，不把数据库原始错误传给浏览器', async () => {
  const app = Fastify()
  const list = vi.fn().mockRejectedValue(Object.assign(new Error('internal query'), { code: '57014' }))
  await registerRoutes(app, {
    env: { COOKIE_PATH: '/ops' }, auth: { requireAdmin: async () => {} }, promptAuditRepository: { list },
  } as unknown as Parameters<typeof registerRoutes>[1])
  try {
    const reply = await app.inject({ method: 'POST', url: '/ops/api/prompts/query', payload: {} })
    expect(reply.statusCode).toBe(504)
    expect(reply.json().error).toContain('查询超时')
    expect(reply.body).not.toContain('internal query')
    expect(list).toHaveBeenCalledOnce()
  } finally {
    await app.close()
  }
})

it('场景-008-72：玻璃贴图只需图片来源，Worker 保持同源', async () => {
  const app = Fastify()
  await registerSecurityHeaders(app)
  app.get('/ops/', (_req, reply) => reply.type('text/html').send('<main></main>'))
  try {
    const response = await app.inject('/ops/')
    const policy = String(response.headers['content-security-policy']).split(/;\s*/)
    expect(policy).toEqual(expect.arrayContaining([
      "default-src 'self'",
      "img-src 'self' data: blob:",
      "worker-src 'self'",
      "script-src 'self' https://challenges.cloudflare.com",
      "connect-src 'self' https://challenges.cloudflare.com",
      'frame-src https://challenges.cloudflare.com',
    ]))
  } finally {
    await app.close()
  }
})

it('场景-004-13/16、006-22、008-45/46：验证修订、保存顺序、任务与解封审计', async () => {
  const app = Fastify()
  const directory = await mkdtemp(join(tmpdir(), 'ops-routes-'))
  const store = new StateStore(join(directory,'state.json'))
  await store.initialize()
  const client = new Sub2ApiClient('https://example.test','test',1000)
  const unban = vi.spyOn(client,'unbanRiskControlledUser').mockResolvedValue(undefined)
  vi.spyOn(client,'accountInfrastructure').mockResolvedValue([])
  const config = await loadConfig(fileURLToPath(new URL('../config.example.json',import.meta.url)))
  const save = vi.fn(async()=>{})
  const cleanup = vi.fn(async()=>{})
  const invalidateListReads = vi.fn()
  const engine = new AutomationEngine(structuredClone(config),client,store,async()=>[],save)
  await engine.initialize()
  const deps = {env:{COOKIE_PATH:'/ops'},client,store,engine,startedAt:new Date().toISOString(),auditStats:()=>({}),
    promptAuditRepository:{configureRetention:cleanup, invalidateListReads},auth:{requireAdmin:async()=>{},sessionUser:()=>({email:'operator@example.test'})}}
  await registerRoutes(app,deps as unknown as Parameters<typeof registerRoutes>[1])
  const post = (path:string, payload:object) => app.inject({url:'/ops/api/'+path,method:'POST',payload})
  const put = (revision:string) => app.inject({url:'/ops/api/config',method:'PUT',payload:config,headers:{'if-match':revision}})
  try {
    const dashboard = (await app.inject('/ops/api/dashboard')).json()
    const health = (await app.inject('/health')).json()
    expect(health.reachable).toBe(true)
    expect(health.version).toBe(dashboard.service.version)
    const revision=dashboard.configRevision
    config.promptAudit.normalRetentionDays=1
    save.mockRejectedValueOnce(new Error('save failed'))
    expect((await put(revision)).statusCode).toBe(500)
    expect(cleanup).not.toHaveBeenCalled()
    cleanup.mockRejectedValueOnce(new Error('db failed'))
    const response=await put(revision)
    expect(response.json().warning).toContain('留存')
    expect((await put(revision)).statusCode).toBe(409)
    expect((await put(response.json().revision)).statusCode).toBe(200)
    expect(cleanup).toHaveBeenCalledOnce()
    engine.stop()
    vi.spyOn(engine,'tryRun').mockReturnValue(false)
    expect((await post('run',{kind:'capacity'})).statusCode).toBe(409)
    expect((await post('prompts/users/42/unban',{})).statusCode).toBe(200)
    expect(invalidateListReads).toHaveBeenCalledOnce()
    unban.mockRejectedValueOnce(new Error('upstream'))
    expect((await post('prompts/users/42/unban',{})).statusCode).toBe(500)
    const events=store.snapshot().events.filter(item=>item.category==='prompt_audit')
    expect(events.map(item=>item.details)).toEqual([false,true].map(success=>({actor:'operator@example.test',userId:42,success})))
  } finally {
    engine.stop()
    await app.close()
    await store.update(()=>{})
    await rm(directory,{recursive:true,force:true})
  }
})
