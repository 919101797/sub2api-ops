// @vitest-environment node
import { expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StateStore } from './store.js'
it('场景-004-15/19：写入失败不发布未提交状态，恢复后进度不重写活动', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ops-store-'))
  const path = join(dir, 'state.json')
  try {
    const store = new StateStore(path)
    await store.initialize()
    await store.addEvent({ category:'system',severity:'info',summary:'保留活动' })
    await store.setNextRun('capacity','first')
    await rename(path, join(dir,'backup'))
    await mkdir(path)
    await expect(store.setNextRun('capacity','failed')).rejects.toThrow()
    expect(store.snapshot().jobs.capacity.nextRunAt).toBe('first')
    await rm(path,{recursive:true})
    await store.setNextRun('capacity','next')
    expect(await readFile(path,'utf8')).not.toContain('保留活动')
    const restarted = new StateStore(path)
    await restarted.initialize()
    expect(restarted.snapshot().events[0]?.summary).toBe('保留活动')
    expect(restarted.snapshot().jobs.capacity.nextRunAt).toBe('next')
  } finally { await rm(dir,{recursive:true,force:true}) }
})

it('场景-004-15：活动写入失败单独降级，进度保存不能掩盖活动故障', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ops-store-'))
  const path = join(dir, 'state.json')
  try {
    const store = new StateStore(path)
    await store.initialize()
    const history = path + '.events'
    await rename(history, history + '.saved')
    await mkdir(history)
    const event = { category: 'system', severity: 'info', summary: '检查写入' } as const
    await expect(store.addEvent(event)).rejects.toThrow()
    expect(store.snapshot().events).toEqual([])
    await store.setNextRun('reset', 'next')
    expect(store.storageError).toBe(true)
    await rm(history, { recursive: true })
    await store.addEvent(event)
    expect(store.storageError).toBe(false)
    expect(store.snapshot().events).toHaveLength(1)
  } finally { await rm(dir, {recursive:true, force:true}) }
})
