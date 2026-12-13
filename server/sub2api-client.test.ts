// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest'

import { Sub2ApiClient } from './sub2api-client.js'

afterEach(() => vi.unstubAllGlobals())

describe('Sub2ApiClient.batchSetUserLimits', () => {
  it('atomically writes concurrency and RPM for at most 500 users per native Sub2API batch request', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 0, message: 'ok', data: { affected: 500 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 0, message: 'ok', data: { affected: 1 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }))
    vi.stubGlobal('fetch', fetchMock)
    const client = new Sub2ApiClient('http://sub2api.test/api/v1', 'admin-key', 1_000)

    await expect(client.batchSetUserLimits(
      Array.from({ length: 501 }, (_, index) => index + 1),
      { concurrency: 3, rpmLimit: 30 },
    )).resolves.toBe(501)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const first = fetchMock.mock.calls[0]!
    const second = fetchMock.mock.calls[1]!
    expect(String(first[0])).toBe('http://sub2api.test/api/v1/admin/users/batch-limits')
    expect(JSON.parse(String(first[1]?.body))).toMatchObject({ all: false, concurrency: 3, rpm_limit: 30 })
    expect(JSON.parse(String(first[1]?.body)).user_ids).toHaveLength(500)
    expect(JSON.parse(String(second[1]?.body)).user_ids).toEqual([501])
  })
})

it('场景-005-12/004-14/17：按修订合并解析，精确邮箱跨页唯一，新请求使用新超时', async () => {
  const client = new Sub2ApiClient('http://sub2api.test/api/v1','test',1000)
  const page = (items: object[], pages = 1) => Response.json({code:0,message:'ok',data:{items,pages}})
  const account = {id:1,name:'name',credentials:{email:'one@example.test'}}
  const fetch = vi.fn().mockResolvedValueOnce(page([account]))
    .mockResolvedValueOnce(page([{...account,id:2}]))
    .mockResolvedValueOnce(page([{...account,name:'other@example.test'}]))
    .mockResolvedValueOnce(page([account],2)).mockResolvedValueOnce(page([{...account,id:3}],2))
    .mockResolvedValueOnce(page([account]))
  vi.stubGlobal('fetch',fetch)
  const timeout = vi.spyOn(AbortSignal,'timeout')
  try {
    const requests = Array.from({length:10},()=>client.resolveOpenAIAccount('one@example.test','v1'))
    requests.push(client.resolveOpenAIAccount('one@example.test','v2'))
    expect((await Promise.all(requests)).map(item=>item.id)).toEqual([...Array(10).fill(1),2])
    expect(fetch).toHaveBeenCalledTimes(2)
    await expect(client.resolveOpenAIAccount('other@example.test')).rejects.toThrow('未找到')
    await expect(client.resolveOpenAIAccount('one@example.test')).rejects.toThrow('不唯一')
    client.setTimeoutSeconds(9)
    expect((await client.resolveOpenAIAccount('one@example.test')).id).toBe(1)
    expect(timeout).toHaveBeenLastCalledWith(9000)
  } finally { timeout.mockRestore() }
})

it('场景-009-13：第一批人数不符时立即停止，不提交下一批', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ code: 0, message: 'ok', data: { affected: 499 } }))
  vi.stubGlobal('fetch', fetch)
  const client = new Sub2ApiClient('http://sub2api.test/api/v1', 'test', 1000)
  const userIds = Array.from({ length: 501 }, (_, index) => index + 1)
  await expect(client.batchSetUserLimits(userIds, { concurrency: 3, rpmLimit: 30 })).rejects.toThrow(/500.*499/)
  expect(fetch).toHaveBeenCalledOnce()
})

it('场景-004-14：家宽信息遇到相同邮箱的多个账号时不展示任一代理', async () => {
  const account = { id: 1, name: '账号', credentials: { email: 'ops@example.test' } }
  const accounts = [account, { ...account, id: 2 }]
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ code: 0, message: 'ok', data: {items:accounts, pages:1} })))
  const client = new Sub2ApiClient('http://sub2api.test/api/v1', 'test', 1000)
  const result = await client.accountInfrastructure([{key:'ops', email:'ops@example.test', label:'账号', enabled:true,
    targetGroupIds:[2], shareCount:1, reserveMode:'usd', reserveValue:0, redistributionEnabled:false}])
  expect(result[0]).toMatchObject({proxy:null, error:expect.stringContaining('不唯一')})
  expect(result[0]).not.toHaveProperty('accountId')
})

it('场景-002-12：只按账号调用 OpenAI 用卡接口，不传卡号，回执仅返回消费结果', async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ code: 0, message: 'ok', data: { code: 'ok', windows_reset: 2, credit: { id: 'omitted' } } }))
    .mockResolvedValueOnce(Response.json({ code: 0, message: 'ok', data: { code: 'no_credit', windows_reset: 0 } }))
    .mockResolvedValueOnce(Response.json({ code: 0, message: 'ok', data: { code: 'unknown' } }))
  vi.stubGlobal('fetch', fetchMock)
  const client = new Sub2ApiClient('http://sub2api.test/api/v1', 'test', 1000)
  await expect(client.useResetCredit(57)).resolves.toBe('redeemed')
  const [url, init] = fetchMock.mock.calls[0]!
  expect(String(url)).toBe('http://sub2api.test/api/v1/admin/openai/accounts/57/reset-quota')
  expect(init.method).toBe('POST')
  expect(init.headers.get('x-api-key')).toBe('test')
  expect(init.body).toBeUndefined()
  await expect(client.useResetCredit(57)).resolves.toBe('unavailable')
  await expect(client.useResetCredit(57)).rejects.toThrow()
})
