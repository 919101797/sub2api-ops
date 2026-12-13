import { expect, it } from 'vitest'
import { loadRelayDatabase } from './config.js'

it('场景-001-12：中继只使用独立身份查询账号，不接受审计写入或管理凭据代替', () => {
  const database = { SUB2API_DB_HOST: 'db', SUB2API_DB_PORT: '5432', SUB2API_DB_NAME: 'app' }
  const relay = { WS_RELAY_DB_USER: 'sub2api_ops_relay', WS_RELAY_DB_PASSWORD: 'test-secret' }
  const writer = { PROMPT_AUDIT_DB_USER: 'writer', PROMPT_AUDIT_DB_PASSWORD: 'test-writer' }
  const env = loadRelayDatabase({ ...database, ...relay })
  expect(env.SUB2API_DB_PORT).toBe(5432)
  expect(loadRelayDatabase({ ...database, ...relay, ...writer })).toEqual(env)
  expect(() => loadRelayDatabase({ ...database, ...writer })).toThrow()
  expect(() => loadRelayDatabase({ ...database, ...relay, WS_RELAY_DB_PASSWORD: '' })).toThrow()
})
