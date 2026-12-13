import { randomUUID } from 'node:crypto'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export async function writeAtomicJson(path: string, value: unknown, indent?: number): Promise<void> {
  const root = dirname(path)
  await mkdir(root, { recursive: true, mode: 0o700 })
  const temp = join(root, '.' + randomUUID() + '.tmp')
  const file = await open(temp, 'wx', 0o600)
  try {
    try {
      await file.writeFile(JSON.stringify(value, null, indent) + '\n')
      await file.sync()
    } finally { await file.close() }
    await rename(temp, path)
    const directory = await open(root, 'r')
    try { await directory.sync() } finally { await directory.close() }
  } catch (error) {
    await rm(temp, {force:true}).catch(() => undefined)
    throw error
  }
}
