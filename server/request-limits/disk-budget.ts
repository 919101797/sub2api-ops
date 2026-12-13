import { open, statfs, type FileHandle } from 'node:fs/promises'
import { Writable } from 'node:stream'
import { MIB, RequestLimitError } from './policy.js'

export class DiskBudget {
  private pending = 0
  constructor(private readonly available: () => Promise<number>) {}

  static forDirectory(root: string) {
    return new DiskBudget(async () => {
      const disk = await statfs(root)
      return disk.bavail * disk.bsize
    })
  }

  async reserve(bytes: number) {
    // 先登记，再取可用量。写回后由文件系统计入已用空间。
    this.pending += bytes
    const release = () => { this.pending -= bytes }
    try {
      if (await this.available() < this.pending + 128 * MIB) {
        throw new RequestLimitError('临时磁盘空间不足，请稍后重试', 507, 'request_storage_full')
      }
      return release
    } catch (error) {
      release()
      throw error
    }
  }

  writer(path: string) {
    let file: FileHandle
    const write = async (chunks: Buffer[]) => {
      const bytes = chunks.reduce((total, chunk) => total + chunk.length, 0)
      if (!bytes) return
      const release = await this.reserve(bytes)
      try {
        // JSON 规范化会产生大量短片段。按流已经合并的批次写盘，短写只续写剩余部分。
        let start = 0
        while (start < chunks.length) {
          const { bytesWritten } = await file.writev(start === 0 ? chunks : chunks.slice(start))
          if (!bytesWritten) throw new RequestLimitError('临时文件写入失败', 503)
          let remaining = bytesWritten
          while (start < chunks.length && remaining >= chunks[start]!.length) {
            remaining -= chunks[start++]!.length
          }
          if (remaining) chunks[start] = chunks[start]!.subarray(remaining)
        }
      } finally { release() }
    }
    return new Writable({
      construct(done) {
        open(path, 'wx', 0o600).then(handle => { file = handle; done() }, done)
      },
      write(chunk: Buffer, _, done) { write([chunk]).then(() => done(), done) },
      writev(chunks, done) { write(chunks.map(entry => entry.chunk as Buffer)).then(() => done(), done) },
      destroy(error, done) {
        if (file) file.close().then(() => done(error), done)
        else done(error)
      },
    })
  }
}
