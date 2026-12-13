import {expect,it} from 'vitest'
import { DiskBudget } from './disk-budget.js'
it('场景-012-19：并发临时写入和规范化副本共享余量，完成后归还', async () => {
  const mib=1024*1024
  let available=130*mib
  const disk = new DiskBudget(async()=>available)
  const [first,second]=await Promise.all([disk.reserve(mib),disk.reserve(mib)])
  await expect(disk.reserve(1)).rejects.toMatchObject({status:507})
  first(); available-=mib
  await expect(disk.reserve(1)).rejects.toMatchObject({status:507})
  second()
  const copy=await disk.reserve(mib)
  copy()
  const next=await disk.reserve(512)
  next()
})
