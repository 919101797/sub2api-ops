import { parentPort, workerData } from 'node:worker_threads'
import { ResourceRepository } from './repository.js'

const repository = new ResourceRepository(workerData as string)
parentPort!.on('message', ({key, start, end, now}) => {
  try { parentPort!.postMessage({key, value: repository.query(start, end, now)}) }
  catch (error) { parentPort!.postMessage({key, error: error instanceof Error ? error.message : '资源查询失败'}) }
})
