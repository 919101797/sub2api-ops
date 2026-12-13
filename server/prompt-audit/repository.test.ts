import { describe, expect, it, vi } from 'vitest'

import { buildPromptAuditListQueries, recordsCte, PromptAuditRepository } from './repository.js'

describe('prompt audit record correlation and retention', () => {
  it('场景-006-18：逐轮编号优先，仅允许双向唯一的连接级关联', () => {
    const sql = recordsCte(30, 60)
    expect(sql).toContain('p.request_id = l.request_id')
    expect(sql).toContain("SPLIT_PART(p.request_id, '.ws.', 1) ELSE p.request_id END) = l.request_id")
    expect(sql).toContain("p.endpoint = '/v1/responses#websocket'")
    expect(sql).toContain('WHEN exact THEN exact_count = 1')
    expect(sql).toContain('ELSE log_count = 1 AND prompt_count = 1')
    expect(sql).not.toContain('LEFT(p.prompt_text, 240) = COALESCE(l.input_excerpt')
  })

  it('calculates every deadline from the message creation time', () => {
    const sql = recordsCte(30, 60)

    expect(sql).toContain('l.created_at + make_interval(days => CASE WHEN l.flagged THEN 60 ELSE 30 END)')
    expect(sql).not.toContain('NOW() + make_interval')
  })

  it('场景-006-08：在来源表内应用时间条件并把四类结果合并为两条查询', () => {
    const input = {
      range: 'day' as const,
      statuses: ['clear' as const],
      userId: null,
      groupId: 14,
      search: '',
      startAt: null,
      endAt: null,
      page: 1,
      pageSize: 30,
    }

    const queries = buildPromptAuditListQueries(input, 5, 30)

    expect(queries).toHaveLength(2)
    expect(queries[0]?.sql).toContain('l.created_at >= NOW() - $1::interval')
    expect(queries[0]?.sql).toContain('p.captured_at >= NOW() - $1::interval')
    expect(queries[0]?.sql).toContain('l.group_id = $3')
    expect(queries[0]?.sql).toContain('p.group_id = $3')
    expect(queries[0]?.sql).toContain('COUNT(*) AS total_count FROM deduped_record_keys')
    expect(queries[1]?.sql).toContain('GROUP BY GROUPING SETS')
    expect(queries[1]?.sql).toContain('GROUPING(DATE_TRUNC')
    for (const query of queries) {
      expect(query.sql).toMatch(/PARTITION BY\s+source\.content_identity, COALESCE\(source\.user_id/)
    }
    expect(queries[0]?.sql).toContain("SPLIT_PART(p.request_id, '.ws.', 1)")
  })

  it('场景-006-08a：审核和采集复用批量匹配结果，搜索也只为当前页加载详情', () => {
    const queries = buildPromptAuditListQueries({
      range: 'day', statuses: ['pending', 'flagged'], userId: null, groupId: null,
      search: '筛选词', startAt: null, endAt: null, page: 1, pageSize: 30,
    }, 5, 30)
    for (const {sql} of queries) {
      expect(sql).toContain('moderation_matches AS MATERIALIZED')
      expect(sql).not.toContain('SELECT candidate.*')
      expect(sql).not.toContain('CROSS JOIN sub2api_ops.prompt_audit_control')
      expect(sql).not.toContain('FROM public.content_moderation_logs other')
    }
    const [items, totals] = queries
    expect(items.sql).toContain('prompt_text ILIKE')
    expect(items.sql.match(/resolve_user_status/g)).toHaveLength(1)
    expect(items.sql.match(/FROM sub2api_ops.prompt_media/g)).toHaveLength(1)
    expect(items.sql).not.toContain('筛选词')
    expect(items.values).toContain('%筛选词%')
    expect(totals.sql).not.toContain('ILIKE')
  })

  it('场景-006-09：30 天列表先用窄字段去重分页，再补齐当前页详情', () => {
    const [items, aggregates] = buildPromptAuditListQueries({
      range: 'month',
      statuses: ['pending', 'flagged', 'clear', 'not_required', 'error'],
      userId: null,
      groupId: 14,
      search: '',
      startAt: null,
      endAt: null,
      page: 1,
      pageSize: 20,
    }, 5, 30)

    expect(items.sql).toContain('filtered_records AS MATERIALIZED')
    expect(items.sql).toContain('paged_record_keys AS')
    expect(items.sql).toContain('JOIN filtered_records source ON source.id = page.id')
    expect(items.sql).toContain('LEFT JOIN sub2api_ops.prompt_records detail ON detail.id = paged_records.prompt_record_id')
    expect(items.sql.match(/resolve_user_status/g)).toHaveLength(1)
    expect(items.sql.indexOf('resolve_user_status')).toBeGreaterThan(items.sql.indexOf('paged_record_keys AS'))
    expect(aggregates.sql).toContain('FROM deduped_record_keys')
    expect(aggregates.sql).not.toContain('resolve_user_status')
    expect(aggregates.sql).not.toContain('prompt_media')
  })
})

it('场景-006-19：回滚不删文件，提交后只核销已删除的图片并重试失败项', async () => {
  const repository = new PromptAuditRepository({ host: 'localhost', port: 5432, database: 'test', user: 'test',
    password: '', mediaPath: '/unused', normalRetentionDays: 7, riskRetentionDays: 30 })
  const entries = [{relative_path: 'a', byte_size: 1}, {relative_path: 'b', byte_size: 2}]
  let rollback = true
  let committed = false
  const client = {
    release: vi.fn(),
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FOR UPDATE') && sql.includes('purge_before')) return { rows: [{}] }
      if (sql.includes('INSERT INTO')) return { rows: [{ images: '2', bytes: '3' }] }
      if (sql.includes('DELETE FROM')) return { rowCount: 1 }
      if (sql === 'COMMIT') {
        if (rollback) throw new Error('commit failed')
        committed = true
      }
      return { rows: [] }
    }),
  }
  const pool = {
    connect: async () => client,
    query: vi.fn(async (sql: string, values: [string | string[]]) => {
      if (sql.includes('COUNT(*)')) return { rows: [{ count: entries.length, bytes: 2 }] }
      if (sql.includes('DELETE FROM')) {
        for (const name of values[0]) entries.splice(entries.findIndex(row => row.relative_path === name), 1)
        return { rows: [] }
      }
      return { rows: entries.filter(row => row.relative_path > String(values[0])) }
    }),
  }
  const remove = vi.fn(async ([path]: string[]) => {
    expect(committed).toBe(true)
    if (path === 'b' && remove.mock.calls.length === 2) throw new Error('busy')
  })
  Object.assign(repository, { pool, mediaStore: { remove } })
  await expect(repository.purge(new Date())).rejects.toThrow('commit failed')
  expect(client.query).toHaveBeenCalledWith('ROLLBACK')
  expect(remove).not.toHaveBeenCalled()
  rollback = false
  expect(await repository.purge(new Date())).toMatchObject({deletedRecords: 1, deletedImages: 1, pendingImages: 1, freedImageBytes: 1})
  expect(repository.retentionPending).toBe(true)
  await repository.retryRetention()
  expect(remove.mock.calls.map(([paths]) => paths)).toEqual([['a'], ['b'], ['b']])
  expect(repository.retentionPending).toBe(false)
  expect(entries).toEqual([])
})

describe('审计并发读取', () => {
  const input = {
    range: 'day' as const, statuses: ['clear' as const, 'pending' as const], userId: null, groupId: null,
    search: '', startAt: null, endAt: null, page: 1, pageSize: 30,
  }
  function withQuery(query: (sql: string) => Promise<unknown>) {
    const repo = new PromptAuditRepository({ host: 'localhost', port: 5432, database: 'test', user: 'test',
      password: '', mediaPath: '/unused', normalRetentionDays: 7, riskRetentionDays: 30 })
    Object.assign(repo, { pool: { query } })
    return repo
  }

  it('场景-006-08c：只合并相同在途查询，筛选、页码和时段互不串用', async () => {
    const query = vi.fn(async (_sql: string) => ({ rows: [] }))
    const repo = withQuery(query)
    await Promise.all([repo.list(input), repo.list({ ...input, statuses: [...input.statuses].reverse() }),
      repo.list({ ...input, groupId: 3 }), repo.list({ ...input, userId: 3 }),
      repo.list({ ...input, search: '关键词' }), repo.list({ ...input, page: 2 }), repo.list({ ...input, range: 'week' })])
    expect(query.mock.calls.filter(([sql]) => sql.includes('GROUPING SETS'))).toHaveLength(2)
    expect(query).toHaveBeenCalledTimes(8)
    await repo.list(input)
    expect(query).toHaveBeenCalledTimes(10)
  })

  it('场景-006-08c：留存期限更新成功后不沿用更新前的在途结果', async () => {
    const first = Promise.withResolvers<{ rows: never[] }>()
    const query = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(first.promise)
      .mockResolvedValue({ rowCount: 1, rows: [] })
    const repo = withQuery(query)
    const old = repo.list(input)
    await repo.applyConfiguredRetention()
    const fresh = repo.list(input)
    first.resolve({ rows: [] })
    await Promise.all([old, fresh])
    expect(query).toHaveBeenCalledTimes(5)
  })

  it('场景-006-08c：旧查询完成不覆盖清理后发起的查询，失败后可立即重试', async () => {
    const first = Promise.withResolvers<{rows: never[]}>()
    const second = Promise.withResolvers<{rows: never[]}>()
    const query = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise).mockReturnValueOnce(second.promise).mockResolvedValue({rows: []})
    const repo = withQuery(query)
    const old = repo.list(input)
    repo.invalidateListReads()
    const fresh = repo.list(input)
    first.resolve({ rows: [] })
    await old
    const joined = repo.list(input)
    expect(query).toHaveBeenCalledTimes(4)
    second.reject(new Error('timeout'))
    await Promise.all([expect(fresh).rejects.toThrow('timeout'), expect(joined).rejects.toThrow('timeout')])
    expect((await repo.list(input)).total).toBe(0)
    expect(query).toHaveBeenCalledTimes(6)
  })
})
