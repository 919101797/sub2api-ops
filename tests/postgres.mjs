import assert from 'node:assert/strict'
const expect = (value) => ({
  toEqual: (next) => assert.deepEqual(value, next),
  toMatchObject: (next) => assert.partialDeepStrictEqual(value, next),
  toBe: (next) => assert.equal(value, next),
  toBeNull: () => assert.equal(value, null),
  toContain: (s) => assert.ok(value.includes(s)),
  toBeGreaterThan: (n) => assert.ok(value > n),
})
export async function auditCases(db, api) {
  const repo = {
    list: (query) =>
      api(
        'prompts/query',
        Object.fromEntries(
          Object.entries({ ...query, statuses: query.statuses.join(',') }).filter(([, v]) => v !== null),
        ),
      ),
    detail: async (id) => {
      try {
        return await api('prompts/' + id)
      } catch (e) {
        if (e.actual === 404 || e.actual === 400) return null
        throw e
      }
    },
    session: (f) => api('prompts/sessions/' + f),
  }
  const startAt = new Date(Date.now() - 3600000)
  const endAt = new Date(startAt.valueOf() + 600000)
  const filters = {
    range: 'day',
    statuses: ['pending', 'flagged', 'clear', 'not_required', 'error'],
    userId: null,
    groupId: null,
    search: '',
    startAt,
    endAt,
    page: 1,
    pageSize: 30,
  }
  await db.query(
    `
    INSERT INTO sub2api_ops.prompt_records (request_id, endpoint, captured_at, expires_at, prompt_text, prompt_hash, char_count, session_fingerprint)
    SELECT key, '/v1/responses#websocket', $1::timestamptz + minutes * interval '1 minute', NOW() + interval '5 days',
      repeat('x', 300) || 'needle-' || key, md5(key) || md5(key), 320, repeat('a', 64)
    FROM (VALUES ('a.ws.1',0), ('b.ws.1',0), ('c.ws.1',0), ('c.ws.2',0), ('d.ws.1',0),
      ('early.ws.1',-10), ('late.ws.1',12), ('dup.ws.1',0)) t(key,minutes)
  `,
    [startAt],
  )
  await db.query(
    `
    INSERT INTO content_moderation_logs (request_id, created_at, input_excerpt, flagged)
    SELECT key, $1::timestamptz + minutes * interval '1 minute', key || minutes, key = 'a.ws.1'
    FROM (VALUES ('a',1), ('a.ws.1',2), ('b',10), ('c',0), ('d',1), ('d',2), ('early',0), ('early.ws.1',-12),
      ('late',10), ('late.ws.1',22), ('dup.ws.1',2), ('dup.ws.1',3)) t(key,minutes)
  `,
    [startAt],
  )
  const all = await repo.list(filters)
  expect(
    all.items
      .filter((r) => r.promptHash)
      .map((r) => r.requestId)
      .sort(),
  ).toEqual(['a.ws.1', 'b', 'c.ws.1', 'c.ws.2', 'd.ws.1', 'dup.ws.1'])
  expect(all.items.filter((item) => item.id.endsWith(':4')).map((item) => item.id)).toEqual([
    'reviewed:4',
    'captured:4',
  ])
  expect(all.totals).toMatchObject({ records: 14, pending: 4, flagged: 1 })
  const found = await repo.list({ ...filters, search: 'needle-b' })
  expect(found.total).toBe(1)
  expect(found.totals).toEqual(all.totals)
  expect(found.timeline).toEqual(all.timeline)
  expect((await repo.detail(found.items[0].id))?.promptText).toContain('needle-b.ws.1')
  expect(await repo.detail('captured:2')).toBeNull()
  expect((await repo.detail('captured:3'))?.promptText).toContain('needle-c.ws.1')
  expect((await repo.detail('reviewed:7'))?.promptHash).toBe('')
  expect((await repo.detail('reviewed:9'))?.promptHash).toBe('')
  expect(await repo.detail('reviewed:999999999999999999999999')).toBeNull()
  expect((await repo.session('a'.repeat(64)))?.totals).toMatchObject({ records: 8, pending: 4, flagged: 1 })

  await db.query("UPDATE sub2api_ops.prompt_records SET session_fingerprint=repeat('b',64) WHERE request_id='c.ws.1'")
  const otherSession = await repo.session('b'.repeat(64))
  expect(otherSession?.items.map((item) => item.id)).toEqual(['captured:3'])
  expect(otherSession?.totals.pending).toBe(1)
  const overflow = await repo.list({ ...filters, page: 9, pageSize: 10 })
  expect(overflow.page).toBe(1)
  expect(overflow.total).toBe(all.total)
  expect(overflow.items.map((item) => item.id)).toEqual(all.items.slice(0, 10).map((item) => item.id))
  expect((await repo.list({ ...filters, page: 2, pageSize: 10 })).items.map((item) => item.id)).toEqual(
    all.items.slice(10).map((item) => item.id),
  )
  await db.query(`
    INSERT INTO sub2api_ops.prompt_records (request_id, captured_at, expires_at, prompt_text, prompt_hash, char_count, review_required)
    SELECT md5(i::text), NOW() - i * interval '3.4 seconds', NOW() + interval '2 days',
      repeat(md5(i::text), 10), md5(i::text) || md5(i::text), 320, i % 7 = 0
    FROM generate_series(1,67000) i;
    INSERT INTO content_moderation_logs (request_id, created_at, input_excerpt, flagged)
    SELECT request_id, captured_at, left(prompt_text, 240), false FROM sub2api_ops.prompt_records
    WHERE endpoint = '/v1/responses' AND review_required ORDER BY id LIMIT 9000;
    ANALYZE sub2api_ops.prompt_records;
    ANALYZE content_moderation_logs;
  `)
  const preset = { ...filters, startAt: null, endAt: null }
  const day = await repo.list(preset)
  const two = await repo.list({ ...preset, statuses: ['pending', 'flagged'] })
  expect(day.total).toBeGreaterThan(24000)
  expect(two.total).toBe(5)
  expect(two.totals.flagged).toBe(1)
  expect((await repo.list({ ...preset, range: 'month' })).total).toBe(67016)

  // 相同内容不能跨用户合并。相邻四分钟的三次输入选风险记录，间隔六分钟后另起一组。
  const base = new Date(Date.now() - 4 * 86_400_000)
  await db.query(
    `
    INSERT INTO sub2api_ops.prompt_records
      (request_id, user_id, model, prompt_text, prompt_hash, char_count, captured_at, expires_at)
    SELECT 'merge-' || minutes, uid, 'test-model', 'same', repeat('b', 64), 4,
      $1::timestamptz + minutes * interval '1 minute', NOW() + interval '1 day'
    FROM (VALUES (42,0), (42,4), (42,8), (42,14), (43,3)) AS inputs(uid, minutes)
  `,
    [base],
  )
  await db.query(
    `
    INSERT INTO content_moderation_logs (request_id, user_id, created_at, input_excerpt, flagged)
    VALUES ('merge-4', 42, $1::timestamptz + interval '4 minutes', 'same', true)
  `,
    [base],
  )
  const merged = await repo.list({ ...filters, startAt: base, endAt: new Date(base.getTime() + 15 * 60_000) })
  expect(merged.totals).toMatchObject({ records: 3, users: 2, flagged: 1 })
  expect(merged.items.map((row) => [row.requestId, row.occurrenceCount])).toEqual([
    ['merge-14', 1],
    ['merge-4', 3],
    ['merge-3', 1],
  ])
}
