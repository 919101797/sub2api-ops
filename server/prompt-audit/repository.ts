import { randomUUID } from 'node:crypto'
import { Pool, type PoolClient, type QueryResultRow } from 'pg'

import type {
  PromptAuditListResponse,
  PromptAuditRange,
  PromptAuditRecordDetail,
  PromptAuditRecordSummary,
  PromptAuditPurgeResponse,
  PromptAuditSessionResponse,
  PromptAuditStorageResponse,
  PromptAuditUserStatus,
  PromptCaptureKind,
  PromptRiskStatus,
  PromptSessionSource,
} from '../../shared/contracts.js'
import type { ParsedPrompt } from './parser.js'
import { PromptMediaStore, type StoredPromptMedia } from './media-store.js'

export interface PromptAuditDatabaseConfig {
  host: string
  port: number
  database: string
  user: string
  password: string
  mediaPath: string
  normalRetentionDays: number
  riskRetentionDays: number
}

export interface CapturedPrompt extends ParsedPrompt {
  requestId: string
  endpoint: string
  capturedAt: Date
  apiKey: string
  sessionFingerprint: string
  sessionSource: PromptSessionSource
}

export interface PromptAuditListInput {
  range: PromptAuditRange
  statuses: PromptRiskStatus[]
  userId: number | null
  groupId: number | null
  search: string
  startAt: Date | null
  endAt: Date | null
  page: number
  pageSize: number
}

interface PromptRow {
  id: string
  prompt_record_id: string | number | null
  request_id: string
  user_id: string | number | null
  user_email: string
  api_key_id: string | number | null
  api_key_name: string
  group_id: string | number | null
  group_name: string
  model: string
  preview: string
  prompt_text?: string
  prompt_hash: string
  char_count: string | number
  redacted: boolean
  truncated: boolean
  risk_status: PromptRiskStatus
  risk_category: string
  risk_score: string | number | null
  moderation_action: string
  matched_keyword: string
  auto_banned: boolean
  full_content_available: boolean
  review_required: boolean
  capture_kind: PromptCaptureKind
  session_fingerprint: string
  session_source: PromptSessionSource
  media_count: string | number
  occurrence_count: string | number
  user_status: PromptAuditUserStatus | null
  captured_at: string | Date
  expires_at: string | Date
  total_count?: string | number
  hydrated_preview?: string | null
  hydrated_media_count?: string | number | null
  hydrated_user_status?: PromptAuditUserStatus | null
}

interface PromptMediaRow {
  id: string | number
  mime_type: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
  byte_size: string | number
  sha256: string
  relative_path: string
}

interface DeletedMediaRow {
  relative_path: string
  byte_size: string | number
}

export interface PromptAuditMediaFile {
  path: string
  mimeType: PromptMediaRow['mime_type']
  byteSize: number
  fileName: string
}

interface TotalsRow {
  records: string | number
  reviewed: string | number
  not_required: string | number
  pending: string | number
  clear: string | number
  flagged: string | number
  error: string | number
  users: string | number
}

interface AggregateRow extends TotalsRow {
  bucket: string | Date | null
  aggregate_level: string | number
  pending: string | number
  clear: string | number
  flagged: string | number
  error: string | number
  not_required: string | number
}

const RANGE_INTERVAL: Record<PromptAuditRange, string> = {
  day: '1 day',
  week: '7 days',
  month: '30 days',
}

function numeric(value: string | number | null): number | null {
  if (value === null) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function iso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

// 审核表没有请求编号索引。只投影关联键，分开做等值连接，避免对每条采集重复扫描日志。
// 先在完整关联窗口中判定唯一性，再按留存、会话和列表筛选条件选记录。
function moderationMatchesCte(logFilters: string[] = []): string {
  return `
  log_keys AS MATERIALIZED (
    SELECT l.id, l.request_id, l.created_at
    FROM public.content_moderation_logs l
    WHERE l.request_id <> ''
      ${logFilters.map(filter => 'AND ' + filter).join('\n      ')}
  ), candidates AS (
    SELECT l.id AS log_id, p.id AS prompt_record_id, TRUE AS exact
    FROM log_keys l
    JOIN sub2api_ops.prompt_records p ON p.request_id = l.request_id
      AND p.captured_at BETWEEN l.created_at - INTERVAL '10 minutes' AND l.created_at + INTERVAL '2 minutes'
    UNION ALL
    SELECT l.id, p.id, FALSE
    FROM log_keys l
    JOIN sub2api_ops.prompt_records p
      ON (CASE WHEN p.endpoint = '/v1/responses#websocket'
            THEN SPLIT_PART(p.request_id, '.ws.', 1) ELSE p.request_id END) = l.request_id
      AND p.endpoint = '/v1/responses#websocket' AND p.request_id <> l.request_id
      AND p.captured_at BETWEEN l.created_at - INTERVAL '10 minutes' AND l.created_at + INTERVAL '2 minutes'
  ), counted_candidates AS (
    SELECT candidates.*,
      COUNT(*) FILTER (WHERE exact) OVER (PARTITION BY prompt_record_id) AS exact_count,
      COUNT(*) OVER (PARTITION BY prompt_record_id) AS log_count,
      COUNT(*) OVER (PARTITION BY log_id) AS prompt_count
    FROM candidates
  ), moderation_matches AS MATERIALIZED (
    SELECT log_id, prompt_record_id FROM counted_candidates
    WHERE CASE WHEN exact THEN exact_count = 1
               ELSE log_count = 1 AND prompt_count = 1 END
  )`
}

// 只收集目标可能用到的审核日志。候选采集仍取自整张表，避免漏掉会话外的同连接冲突。
function targetMatchesCte(condition: string): string {
  return `
  target_prompts AS MATERIALIZED (
    SELECT id, captured_at, request_id, endpoint FROM sub2api_ops.prompt_records
    WHERE ${condition}
  ), ${moderationMatchesCte([
    "l.created_at >= (SELECT MIN(captured_at) FROM target_prompts) - INTERVAL '2 minutes'",
    "l.created_at <= (SELECT MAX(captured_at) FROM target_prompts) + INTERVAL '10 minutes'",
    `l.request_id IN (
        SELECT request_id FROM target_prompts
        UNION ALL
        SELECT SPLIT_PART(request_id, '.ws.', 1) FROM target_prompts WHERE endpoint = '/v1/responses#websocket'
      )`,
  ])}`
}

function summary(row: PromptRow): PromptAuditRecordSummary {
  return {
    id: row.id,
    requestId: row.request_id,
    userId: numeric(row.user_id),
    userEmail: row.user_email,
    apiKeyId: numeric(row.api_key_id),
    apiKeyName: row.api_key_name,
    groupId: numeric(row.group_id),
    groupName: row.group_name,
    model: row.model,
    preview: row.hydrated_preview ?? row.preview,
    promptHash: row.prompt_hash,
    charCount: Number(row.char_count),
    redacted: row.redacted,
    truncated: row.truncated,
    riskStatus: row.risk_status,
    riskCategory: row.risk_category,
    riskScore: numeric(row.risk_score),
    moderationAction: row.moderation_action,
    matchedKeyword: row.matched_keyword,
    autoBanned: row.auto_banned,
    fullContentAvailable: row.full_content_available,
    reviewRequired: row.review_required,
    captureKind: row.capture_kind,
    sessionFingerprint: row.session_fingerprint,
    sessionSource: row.session_source,
    mediaCount: Number(row.hydrated_media_count ?? row.media_count),
    occurrenceCount: Number(row.occurrence_count),
    userStatus: row.hydrated_user_status ?? row.user_status,
    capturedAt: iso(row.captured_at),
    expiresAt: iso(row.expires_at),
  }
}

export function recordsCte(
  normalRetentionDays: number,
  riskRetentionDays: number,
  { sourceFilters = [], logFilters = [], details = true, sessionOnly = false, search }: {
    sourceFilters?: string[]
    logFilters?: string[]
    details?: boolean
    sessionOnly?: boolean
    search?: string
  } = {},
): string {
  const retentionDeadline = `l.created_at + make_interval(days => CASE WHEN l.flagged THEN ${riskRetentionDays} ELSE ${normalRetentionDays} END)`
  const reviewedTimeWhere = sourceFilters
    .map((filter) => filter.replaceAll('records.captured_at', 'l.created_at').replaceAll('records.', 'l.'))
    .join('\n      AND ')
  const capturedTimeWhere = sourceFilters
    .map((filter) => filter.replaceAll('records.captured_at', 'p.captured_at').replaceAll('records.', 'p.'))
    .join('\n      AND ')
  const reviewedPreview = details
    ? `COALESCE(NULLIF(LEFT(p.prompt_text, 240), ''), l.input_excerpt, '')`
    : `COALESCE(l.input_excerpt, '')`
  const capturedPreview = details ? `LEFT(p.prompt_text, 240)` : `''::TEXT`
  const reviewedPromptText = details ? `COALESCE(p.prompt_text, l.input_excerpt, '')` : `''::TEXT`
  const capturedPromptText = details ? `p.prompt_text` : `''::TEXT`
  const mediaCount = details ? `COALESCE(media.media_count, 0)` : `0::INTEGER`
  const reviewedUserStatus = details ? `sub2api_ops.resolve_user_status(l.user_id)` : `NULL::VARCHAR`
  const capturedUserStatus = details ? `sub2api_ops.resolve_user_status(p.user_id)` : `NULL::VARCHAR`
  const mediaJoin = details ? `
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::INTEGER AS media_count
      FROM sub2api_ops.prompt_media item
      WHERE item.prompt_record_id = p.id
    ) media ON TRUE` : ''
  return `
  WITH ${sessionOnly ? targetMatchesCte('session_fingerprint = $1') : moderationMatchesCte(logFilters)}, records AS (
    SELECT
      'reviewed:' || l.id::text AS id,
      l.id AS source_sort_id,
      p.id AS prompt_record_id,
      l.request_id,
      l.user_id,
      COALESCE(l.user_email, '') AS user_email,
      l.api_key_id,
      COALESCE(l.api_key_name, '') AS api_key_name,
      l.group_id,
      COALESCE(l.group_name, '') AS group_name,
      COALESCE(NULLIF(l.model, ''), p.model, '未知模型') AS model,
      ${reviewedPreview} AS preview,
      ${reviewedPromptText} AS prompt_text,
      ${search ? `COALESCE(p.prompt_text, l.input_excerpt, '') ILIKE ${search} AS text_matches,` : ''}
      COALESCE(p.prompt_hash, '') AS prompt_hash,
      COALESCE(NULLIF(p.prompt_hash, ''), MD5(COALESCE(l.input_excerpt, ''))) AS content_identity,
      COALESCE(p.char_count, CHAR_LENGTH(COALESCE(l.input_excerpt, ''))) AS char_count,
      COALESCE(p.redacted, TRUE) AS redacted,
      CASE WHEN p.id IS NULL THEN CHAR_LENGTH(COALESCE(l.input_excerpt, '')) = 240 ELSE p.truncated END AS truncated,
      CASE
        WHEN l.flagged THEN 'flagged'
        WHEN COALESCE(l.error, '') <> '' THEN 'error'
        WHEN COALESCE(p.review_required, l.endpoint <> '/v1/alpha/search') = FALSE THEN 'not_required'
        ELSE 'clear'
      END AS risk_status,
      COALESCE(l.highest_category, '') AS risk_category,
      l.highest_score AS risk_score,
      COALESCE(l.action, '') AS moderation_action,
      COALESCE(l.matched_keyword, '') AS matched_keyword,
      COALESCE(l.auto_banned, FALSE) AS auto_banned,
      (p.id IS NOT NULL OR CHAR_LENGTH(COALESCE(l.input_excerpt, '')) <> 240) AS full_content_available,
      COALESCE(p.review_required, l.endpoint <> '/v1/alpha/search') AS review_required,
      COALESCE(p.capture_kind, CASE WHEN l.endpoint = '/v1/alpha/search' THEN 'tool' ELSE 'user' END) AS capture_kind,
      COALESCE(p.session_fingerprint, '') AS session_fingerprint,
      COALESCE(p.session_source, '') AS session_source,
      ${mediaCount} AS media_count,
      ${reviewedUserStatus} AS user_status,
      l.created_at AS captured_at,
      ${retentionDeadline} AS expires_at
    FROM public.content_moderation_logs l
    LEFT JOIN moderation_matches m ON m.log_id = l.id
    LEFT JOIN sub2api_ops.prompt_records p ON p.id = m.prompt_record_id
      AND p.captured_at >= (SELECT purge_before FROM sub2api_ops.prompt_audit_control WHERE singleton)
      AND p.expires_at > NOW()
    ${mediaJoin}
    WHERE ${retentionDeadline} > NOW()
      AND l.created_at >= (SELECT purge_before FROM sub2api_ops.prompt_audit_control WHERE singleton)
      ${sessionOnly ? 'AND p.session_fingerprint = $1' : ''}
      ${reviewedTimeWhere ? `AND ${reviewedTimeWhere}` : ''}

    UNION ALL

    SELECT
      'captured:' || p.id::text AS id,
      p.id AS source_sort_id,
      p.id AS prompt_record_id,
      p.request_id,
      p.user_id,
      p.user_email,
      p.api_key_id,
      p.api_key_name,
      p.group_id,
      p.group_name,
      COALESCE(NULLIF(p.model, ''), '未知模型') AS model,
      ${capturedPreview} AS preview,
      ${capturedPromptText} AS prompt_text,
      ${search ? `p.prompt_text ILIKE ${search} AS text_matches,` : ''}
      p.prompt_hash,
      COALESCE(NULLIF(p.prompt_hash, ''), MD5(COALESCE(p.prompt_text, ''))) AS content_identity,
      p.char_count,
      p.redacted,
      p.truncated,
      CASE WHEN p.review_required THEN 'pending' ELSE 'not_required' END AS risk_status,
      '' AS risk_category,
      NULL::DECIMAL AS risk_score,
      '' AS moderation_action,
      '' AS matched_keyword,
      FALSE AS auto_banned,
      TRUE AS full_content_available,
      p.review_required,
      p.capture_kind,
      p.session_fingerprint,
      p.session_source,
      ${mediaCount} AS media_count,
      ${capturedUserStatus} AS user_status,
      p.captured_at,
      p.expires_at
    FROM sub2api_ops.prompt_records p
    ${mediaJoin}
    WHERE p.expires_at > NOW()
      AND p.captured_at >= (SELECT purge_before FROM sub2api_ops.prompt_audit_control WHERE singleton)
      ${sessionOnly ? 'AND p.session_fingerprint = $1' : ''}
      ${capturedTimeWhere ? `AND ${capturedTimeWhere}` : ''}
      AND NOT EXISTS (SELECT 1 FROM moderation_matches m WHERE m.prompt_record_id = p.id)
  )
`
}

export function dedupedRecordsCte(): string {
  // 内容标识通常最分散，排在窗口分区键首位可减少多列比较。其余身份字段仍全部参与分组。
  const identity = `
    source.content_identity, COALESCE(source.user_id, 0), COALESCE(source.api_key_id, 0),
    COALESCE(source.group_id, 0), source.capture_kind, source.model`
  return `
  , record_keys AS (
    SELECT
      source.id,
      source.source_sort_id,
      source.user_id,
      source.api_key_id,
      source.group_id,
      source.capture_kind,
      source.model,
      source.risk_status,
      source.review_required,
      source.captured_at,
      source.content_identity
    FROM filtered_records source
  ), records_with_previous AS (
    SELECT
      source.*,
      LAG(source.captured_at) OVER (
        PARTITION BY ${identity}
        ORDER BY source.captured_at, source.source_sort_id, source.id
      ) AS previous_same_at
    FROM record_keys source
  ), records_grouped AS (
    SELECT
      source.*,
      SUM(CASE
        WHEN source.previous_same_at IS NOT NULL
          AND source.captured_at - source.previous_same_at <= INTERVAL '5 minutes'
          THEN 0
        ELSE 1
      END) OVER (
        PARTITION BY ${identity}
        ORDER BY source.captured_at, source.source_sort_id, source.id
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
      ) AS duplicate_group
    FROM records_with_previous source
  ), records_ranked AS (
    SELECT
      source.*,
      COUNT(*) OVER (
        PARTITION BY ${identity}, source.duplicate_group
      )::INTEGER AS occurrence_count,
      ROW_NUMBER() OVER (
        PARTITION BY ${identity}, source.duplicate_group
        ORDER BY
          (source.risk_status = 'flagged') DESC,
          (source.risk_status = 'error') DESC,
          source.captured_at DESC,
          source.source_sort_id DESC,
          source.id DESC
      ) AS duplicate_rank
    FROM records_grouped source
  ), deduped_record_keys AS (
    SELECT ranked.*
    FROM records_ranked ranked
    WHERE ranked.duplicate_rank = 1
  )`
}

function queryWindow(input: PromptAuditListInput) {
  const values: string[] = []
  const sourceFilters: string[] = []
  const logFilters: string[] = []
  // 一条入选审核可关联到 10 分钟前的采集，另一次审核又可能早 2 分钟。上界同理。
  function add(operator: '>=' | '<=', value: string, relative = false) {
    const param = `$${values.push(value)}`
    const expression = relative ? `NOW() - ${param}::interval` : `${param}::timestamptz`
    sourceFilters.push(`records.captured_at ${operator} ${expression}`)
    logFilters.push(`l.created_at ${operator} ${expression} ${operator === '>=' ? '-' : '+'} INTERVAL '12 minutes'`)
  }
  if (input.startAt) add('>=', input.startAt.toISOString())
  if (input.endAt) add('<=', input.endAt.toISOString())
  if (!input.startAt && !input.endAt) add('>=', RANGE_INTERVAL[input.range], true)
  return { values, sourceFilters, logFilters }
}

function timelineGranularity(input: PromptAuditListInput): 'hour' | 'day' {
  if (!input.startAt || !input.endAt) return input.range === 'day' ? 'hour' : 'day'
  return input.endAt.getTime() - input.startAt.getTime() <= 48 * 60 * 60 * 1_000 ? 'hour' : 'day'
}

export interface PromptAuditListQuery {
  sql: string
  values: unknown[]
}

export function buildPromptAuditListQueries(
  input: PromptAuditListInput,
  normalRetentionDays: number,
  riskRetentionDays: number,
): [PromptAuditListQuery, PromptAuditListQuery] {
  const { sourceFilters, logFilters, values } = queryWindow(input)
  const itemValues: unknown[] = [...values]
  const itemSourceFilters = [...sourceFilters]
  const itemFilters = ['TRUE']
  if (input.statuses.length === 0) {
    itemFilters.push('FALSE')
  } else if (input.statuses.length < 5) {
    itemValues.push([...input.statuses].sort())
    itemFilters.push(`records.risk_status = ANY($${itemValues.length}::text[])`)
  }
  if (input.userId !== null) {
    itemValues.push(input.userId)
    itemSourceFilters.push(`records.user_id = $${itemValues.length}`)
  }
  if (input.groupId !== null) {
    itemValues.push(input.groupId)
    itemSourceFilters.push(`records.group_id = $${itemValues.length}`)
  }
  if (input.search) {
    itemValues.push(`%${input.search}%`)
    itemFilters.push(`(
      records.user_email ILIKE $${itemValues.length}
      OR records.api_key_name ILIKE $${itemValues.length}
      OR records.group_name ILIKE $${itemValues.length}
      OR records.model ILIKE $${itemValues.length}
      OR records.text_matches
      OR records.matched_keyword ILIKE $${itemValues.length}
    )`)
  }
  const pageValues = [...itemValues, input.pageSize, Math.min(Number.MAX_SAFE_INTEGER, (input.page - 1) * input.pageSize)]
  const offset = `$${pageValues.length}::bigint`
  const itemRecords = recordsCte(normalRetentionDays, riskRetentionDays, {
    sourceFilters: itemSourceFilters,
    logFilters,
    details: false,
    search: input.search && `$${itemValues.length}`,
  })
  const filteredItems = `, filtered_records AS MATERIALIZED (SELECT * FROM records WHERE ${itemFilters.join(' AND ')})${dedupedRecordsCte()}`
  const items: PromptAuditListQuery = {
    sql: `
      ${itemRecords}
      ${filteredItems}
      , record_count AS (
        SELECT COUNT(*) AS total_count FROM deduped_record_keys
      ), paged_record_keys AS (
        SELECT id, occurrence_count
        FROM deduped_record_keys
        ORDER BY deduped_record_keys.captured_at DESC, deduped_record_keys.source_sort_id DESC, deduped_record_keys.id DESC
        LIMIT $${pageValues.length - 1}
        OFFSET (SELECT CASE WHEN ${offset} < total_count THEN ${offset} ELSE 0 END FROM record_count)
      ), paged_records AS (
        SELECT source.*, page.occurrence_count, record_count.total_count
        FROM paged_record_keys page
        JOIN filtered_records source ON source.id = page.id
        CROSS JOIN record_count
      )
      SELECT
        paged_records.*,
        COALESCE(NULLIF(LEFT(detail.prompt_text, 240), ''), paged_records.preview, '') AS hydrated_preview,
        COALESCE(media.media_count, 0) AS hydrated_media_count,
        sub2api_ops.resolve_user_status(paged_records.user_id) AS hydrated_user_status
      FROM paged_records
      LEFT JOIN sub2api_ops.prompt_records detail ON detail.id = paged_records.prompt_record_id
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::INTEGER AS media_count
        FROM sub2api_ops.prompt_media item
        WHERE item.prompt_record_id = paged_records.prompt_record_id
      ) media ON TRUE
      ORDER BY paged_records.captured_at DESC, paged_records.source_sort_id DESC, paged_records.id DESC
    `,
    values: pageValues,
  }

  const aggregateValues = [...values, timelineGranularity(input)]
  const granularityParameter = `$${aggregateValues.length}`
  const bucket = `DATE_TRUNC(${granularityParameter}, deduped_record_keys.captured_at)`
  const aggregateRecords = recordsCte(normalRetentionDays, riskRetentionDays, {
    sourceFilters, logFilters, details: false,
  })
  const filteredAggregates = `, filtered_records AS NOT MATERIALIZED (SELECT * FROM records)${dedupedRecordsCte()}`
  const aggregates: PromptAuditListQuery = {
    sql: `
      ${aggregateRecords}
      ${filteredAggregates}
      SELECT
        ${bucket} AS bucket,
        GROUPING(${bucket}) AS aggregate_level,
        COUNT(*) AS records,
        COUNT(*) FILTER (WHERE deduped_record_keys.review_required = TRUE) AS reviewed,
        COUNT(*) FILTER (WHERE deduped_record_keys.review_required = FALSE) AS not_required,
        COUNT(*) FILTER (WHERE deduped_record_keys.risk_status = 'pending') AS pending,
        COUNT(*) FILTER (WHERE deduped_record_keys.risk_status = 'clear') AS clear,
        COUNT(*) FILTER (WHERE deduped_record_keys.risk_status = 'flagged') AS flagged,
        COUNT(*) FILTER (WHERE deduped_record_keys.risk_status = 'error') AS error,
        COUNT(DISTINCT deduped_record_keys.user_id) FILTER (WHERE deduped_record_keys.user_id IS NOT NULL) AS users
      FROM deduped_record_keys
      GROUP BY GROUPING SETS ((${bucket}), ())
      ORDER BY aggregate_level DESC, bucket
    `,
    values: aggregateValues,
  }
  return [items, aggregates]
}

export class PromptAuditRepository {
  private readonly pool: Pool
  private readonly mediaStore: PromptMediaStore
  private normalRetentionDays: number
  private riskRetentionDays: number

  constructor(config: PromptAuditDatabaseConfig) {
    const { mediaPath, normalRetentionDays, riskRetentionDays, ...database } = config
    this.pool = new Pool({
      ...database,
      max: 4,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 15_000,
      application_name: 'sub2api-ops-prompt-audit',
    })
    this.mediaStore = new PromptMediaStore(mediaPath)
    this.normalRetentionDays = normalRetentionDays
    this.riskRetentionDays = riskRetentionDays
  }

  async verifySchema(): Promise<void> {
    await this.mediaStore.initialize()
    await this.pool.query('SELECT relative_path, byte_size, batch_id FROM sub2api_ops.pending_media_deletes LIMIT 0')
    await this.pool.query(`
      WITH ${moderationMatchesCte()}
      SELECT
        l.matched_keyword,
        l.auto_banned,
        sub2api_ops.resolve_user_status(l.user_id),
        p.prompt_text,
        p.prompt_hash,
        p.review_required,
        p.capture_kind,
        p.session_fingerprint,
        p.session_source,
        media.id,
        control.purge_before
      FROM public.content_moderation_logs l
      LEFT JOIN moderation_matches m ON m.log_id = l.id
      LEFT JOIN sub2api_ops.prompt_records p ON p.id = m.prompt_record_id
      LEFT JOIN sub2api_ops.prompt_media media ON media.prompt_record_id = p.id
      CROSS JOIN sub2api_ops.prompt_audit_control control
      LIMIT 0
    `)
  }

  async insert(prompt: CapturedPrompt): Promise<boolean> {
    const client = await this.pool.connect()
    let stored: StoredPromptMedia[] = []
    let committing = false
    try {
      await client.query('BEGIN')
      const fence = await client.query<{ allowed: boolean }>(`
        SELECT $1::timestamptz >= purge_before
          AND $1::timestamptz + make_interval(days => $2::int) > NOW() AS allowed
        FROM sub2api_ops.prompt_audit_control WHERE singleton = TRUE FOR SHARE
      `, [prompt.capturedAt.toISOString(), this.normalRetentionDays])
      if (!fence.rows[0]) throw new Error('缺少审计清理边界')
      if (!fence.rows[0].allowed) {
        await client.query('ROLLBACK')
        return false
      }
      const result = await client.query<{ id: string | number }>(`
        INSERT INTO sub2api_ops.prompt_records (
          request_id, endpoint, user_id, user_email, api_key_id, api_key_name, group_id, group_name,
          model, prompt_text, prompt_hash, char_count, redacted, truncated, review_required, capture_kind,
          session_fingerprint, session_source, risk_status, captured_at, expires_at
        )
        SELECT
          $1, $2, identity.user_id, COALESCE(identity.user_email, ''), identity.api_key_id,
          COALESCE(identity.api_key_name, ''), identity.group_id, COALESCE(identity.group_name, ''),
          $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
          CASE WHEN $9::boolean THEN 'pending' ELSE 'not_required' END,
          $13::timestamptz, $13::timestamptz + make_interval(days => $15::integer)
          FROM (SELECT 1) seed
        LEFT JOIN LATERAL sub2api_ops.resolve_api_key($14) identity ON TRUE
        ON CONFLICT (request_id) DO NOTHING
        RETURNING id
      `, [
        prompt.requestId,
        prompt.endpoint,
        prompt.model,
        prompt.promptText,
        prompt.promptHash,
        prompt.charCount,
        prompt.redacted,
        prompt.truncated,
        prompt.reviewRequired,
        prompt.captureKind,
        prompt.sessionFingerprint,
        prompt.sessionSource,
        prompt.capturedAt.toISOString(),
        prompt.apiKey,
        this.normalRetentionDays,
      ])
      const recordId = Number(result.rows[0]?.id)
      if (Number.isSafeInteger(recordId) && recordId > 0 && prompt.media.length > 0) {
        stored = await this.mediaStore.persist(recordId, prompt.capturedAt, prompt.media)
        for (const item of stored) await this.insertMedia(client, recordId, item)
      }
      committing = true
      await client.query('COMMIT')
      if (result.rowCount) this.invalidateListReads()
      return true
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      if (!committing && stored.length > 0) await this.mediaStore.remove(stored.map((item) => item.relativePath)).catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }

  private async insertMedia(client: PoolClient, recordId: number, item: StoredPromptMedia): Promise<void> {
    await client.query(`
      INSERT INTO sub2api_ops.prompt_media (
        prompt_record_id, mime_type, byte_size, sha256, relative_path
      ) VALUES ($1, $2, $3, $4, $5)
    `, [recordId, item.mimeType, item.byteSize, item.sha256, item.relativePath])
  }

  private maintenance = Promise.resolve()
  private policyPending = false
  private filesPending = false
  get retentionPending() { return this.policyPending || this.filesPending }

  async configureRetention(normalRetentionDays: number, riskRetentionDays: number): Promise<void> {
    if (!Number.isInteger(normalRetentionDays) || !Number.isInteger(riskRetentionDays)
      || normalRetentionDays < 1 || riskRetentionDays < normalRetentionDays) {
      throw new Error('Invalid prompt audit retention configuration')
    }
    this.normalRetentionDays = normalRetentionDays
    this.riskRetentionDays = riskRetentionDays
    this.invalidateListReads()
    this.policyPending = true
    await this.retryRetention()
  }

  async retryRetention(): Promise<void> {
    const task = this.maintenance.then(async () => {
      if (this.policyPending) {
        const previous = [this.normalRetentionDays, this.riskRetentionDays]
        await this.applyConfiguredRetention()
        if (previous[0] !== this.normalRetentionDays || previous[1] !== this.riskRetentionDays) return
        await this.cleanup()
        this.policyPending = previous[0] !== this.normalRetentionDays || previous[1] !== this.riskRetentionDays
      } else if (this.filesPending) await this.drainMediaDeletes()
      if (this.filesPending) throw new Error('仍有图片待清理')
    })
    this.maintenance = task.catch(() => undefined)
    return task
  }

  async applyConfiguredRetention(): Promise<void> {
    const result = await this.pool.query(`
      UPDATE sub2api_ops.prompt_records
      SET expires_at = captured_at + make_interval(days => CASE WHEN risk_status = 'flagged' THEN $2::integer ELSE $1::integer END)
      WHERE expires_at IS DISTINCT FROM captured_at + make_interval(days => CASE WHEN risk_status = 'flagged' THEN $2::integer ELSE $1::integer END)
    `, [this.normalRetentionDays, this.riskRetentionDays])
    if (result.rowCount) this.invalidateListReads()
  }

  async enrich(limit = 500): Promise<number> {
    const result = await this.pool.query(`
      WITH ${targetMatchesCte(`review_required AND enriched_at IS NULL AND expires_at > NOW()
        AND captured_at >= (SELECT purge_before FROM sub2api_ops.prompt_audit_control WHERE singleton)`)}, matched AS (
        SELECT
          p.id,
          m.user_id,
          COALESCE(m.user_email, p.user_email) AS user_email,
          m.api_key_id,
          COALESCE(m.api_key_name, p.api_key_name) AS api_key_name,
          m.group_id,
          COALESCE(m.group_name, p.group_name) AS group_name,
          COALESCE(NULLIF(m.model, ''), p.model) AS model,
          m.flagged,
          m.highest_category,
          m.highest_score,
          m.action,
          m.matched_keyword,
          COALESCE(m.auto_banned, p.auto_banned) AS auto_banned,
          m.error
        FROM target_prompts pending
        JOIN moderation_matches link ON link.prompt_record_id = pending.id
        JOIN sub2api_ops.prompt_records p ON p.id = pending.id
        JOIN public.content_moderation_logs m ON m.id = link.log_id
        ORDER BY p.captured_at
        LIMIT $1
      )
      UPDATE sub2api_ops.prompt_records p
      SET
        user_id = matched.user_id,
        user_email = matched.user_email,
        api_key_id = matched.api_key_id,
        api_key_name = matched.api_key_name,
        group_id = matched.group_id,
        group_name = matched.group_name,
        model = matched.model,
        risk_status = CASE
          WHEN matched.flagged THEN 'flagged'
          WHEN COALESCE(matched.error, '') <> '' THEN 'error'
          ELSE 'clear'
        END,
        risk_category = COALESCE(matched.highest_category, ''),
        risk_score = matched.highest_score,
        moderation_action = COALESCE(matched.action, ''),
        moderation_error = COALESCE(matched.error, ''),
        matched_keyword = COALESCE(matched.matched_keyword, ''),
        auto_banned = COALESCE(matched.auto_banned, FALSE),
        enriched_at = NOW(),
        expires_at = p.captured_at + make_interval(days => CASE WHEN matched.flagged THEN $2::integer ELSE $3::integer END)
      FROM matched
      WHERE p.id = matched.id
    `, [limit, this.riskRetentionDays, this.normalRetentionDays])
    if (result.rowCount) this.invalidateListReads()
    return result.rowCount ?? 0
  }

  async cleanup(): Promise<number> {
    return (await this.deleteRecords('records.expires_at < NOW()', [])).deletedRecords
  }

  async purge(before: Date): Promise<PromptAuditPurgeResponse> {
    if (!Number.isFinite(before.getTime())) throw new Error('Invalid purge date')
    const result = await this.deleteRecords('records.captured_at < $1::timestamptz', [before.toISOString()], before)
    return { before: before.toISOString(), ...result }
  }

  private async deleteRecords(
    condition: string,
    values: unknown[],
    purgeBefore?: Date,
  ): Promise<Omit<PromptAuditPurgeResponse, 'before'>> {
    const client = await this.pool.connect()
    const batchId = randomUUID()
    let images = 0
    let bytes = 0
    let deletedRecords = 0
    try {
      await client.query('BEGIN')
      const control = await client.query('SELECT purge_before FROM sub2api_ops.prompt_audit_control WHERE singleton = TRUE FOR UPDATE')
      if (!control.rows.length) throw new Error('缺少审计清理边界')
      const queued = await client.query<{images: string; bytes: string}>(`
        WITH queued AS (
          INSERT INTO sub2api_ops.pending_media_deletes (relative_path, byte_size, batch_id)
          SELECT media.relative_path, media.byte_size, $${values.length + 1}::uuid
          FROM sub2api_ops.prompt_media media
          JOIN sub2api_ops.prompt_records records ON records.id = media.prompt_record_id
          WHERE ${condition} FOR UPDATE OF records, media
          RETURNING byte_size
        )
        SELECT COUNT(*) AS images, COALESCE(SUM(byte_size), 0) AS bytes FROM queued
      `, [...values, batchId])
      images = Number(queued.rows[0]!.images)
      bytes = Number(queued.rows[0]!.bytes)
      const deleted = await client.query(`DELETE FROM sub2api_ops.prompt_records records WHERE ${condition}`, values)
      deletedRecords = deleted.rowCount ?? 0
      if (purgeBefore) {
        await client.query(`
          UPDATE sub2api_ops.prompt_audit_control
          SET purge_before = GREATEST(purge_before, $1::timestamptz), updated_at = NOW()
          WHERE singleton = TRUE
        `, [purgeBefore.toISOString()])
      }
      await client.query('COMMIT')
      this.invalidateListReads()
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
    await this.drainMediaDeletes()
    const remaining = this.filesPending && images ? (await this.pool.query<{count:string; bytes:string}>(`
        SELECT COUNT(*) AS count, COALESCE(SUM(byte_size), 0) AS bytes
        FROM sub2api_ops.pending_media_deletes WHERE batch_id = $1
      `, [batchId])).rows[0] : undefined
    const pendingImages = Number(remaining?.count ?? 0)
    return { deletedRecords, pendingImages, deletedImages: images - pendingImages,
      freedImageBytes: bytes - Number(remaining?.bytes ?? 0) }
  }

  private async drainMediaDeletes() {
    this.filesPending = true
    let after = ''
    let failed = false
    while (true) {
      const { rows } = await this.pool.query<DeletedMediaRow>(`
        SELECT relative_path, byte_size FROM sub2api_ops.pending_media_deletes
        WHERE relative_path > $1 ORDER BY relative_path LIMIT 64
      `, [after])
      if (!rows.length) break
      after = rows.at(-1)!.relative_path
      const removed: string[] = []
      for (const row of rows) {
        try { await this.mediaStore.remove([row.relative_path]); removed.push(row.relative_path) }
        catch { failed = true }
      }
      if (removed.length) await this.pool.query(
        'DELETE FROM sub2api_ops.pending_media_deletes WHERE relative_path = ANY($1::text[])', [removed])
    }
    this.filesPending = failed
  }

  private readonly itemReads = new Map<string, Promise<PromptRow[]>>()
  private readonly aggregateReads = new Map<string, Promise<AggregateRow[]>>()

  invalidateListReads(): void {
    this.itemReads.clear()
    this.aggregateReads.clear()
  }

  private readRows<T extends QueryResultRow>(reads: Map<string, Promise<T[]>>, query: PromptAuditListQuery): Promise<T[]> {
    // SQL 区分用户和分组等占位符相同的条件。只合并在途查询，不缓存已完成的审计内容。
    const key = query.sql + JSON.stringify(query.values)
    const prior = reads.get(key)
    if (prior) return prior
    const task = this.pool.query<T>(query.sql, query.values).then(result => result.rows).finally(() => {
      if (reads.get(key) === task) reads.delete(key)
    })
    reads.set(key, task)
    return task
  }

  async list(input: PromptAuditListInput): Promise<PromptAuditListResponse> {
    const [itemsQuery, aggregateQuery] = buildPromptAuditListQueries(
      input,
      this.normalRetentionDays,
      this.riskRetentionDays,
    )
    const [items, aggregates] = await Promise.all([
      this.readRows(this.itemReads, itemsQuery),
      this.readRows(this.aggregateReads, aggregateQuery),
    ])
    const total = Number(items[0]?.total_count ?? 0)
    const totals = aggregates.find((row) => Number(row.aggregate_level) === 1) ?? {
      records: 0,
      reviewed: 0,
      not_required: 0,
      pending: 0,
      clear: 0,
      flagged: 0,
      error: 0,
      users: 0,
    }
    return {
      generatedAt: new Date().toISOString(),
      range: input.range,
      page: (input.page - 1) * input.pageSize < total ? input.page : 1,
      pageSize: input.pageSize,
      total,
      totals: {
        records: Number(totals.records),
        reviewed: Number(totals.reviewed),
        notRequired: Number(totals.not_required),
        pending: Number(totals.pending),
        clear: Number(totals.clear),
        flagged: Number(totals.flagged),
        error: Number(totals.error),
        users: Number(totals.users),
      },
      timeline: aggregates.filter((row) => Number(row.aggregate_level) === 0 && row.bucket !== null).map((row) => ({
        bucket: iso(row.bucket!),
        pending: Number(row.pending),
        clear: Number(row.clear),
        flagged: Number(row.flagged),
        error: Number(row.error),
        notRequired: Number(row.not_required),
      })),
      items: items.map(summary),
    }
  }

  async detail(id: string): Promise<PromptAuditRecordDetail | null> {
    const match = /^(reviewed|captured):([1-9]\d{0,18})$/.exec(id)
    if (!match || BigInt(match[2]!) > 9223372036854775807n) return null
    const anchor = match[1] === 'reviewed'
      ? '(SELECT created_at FROM public.content_moderation_logs WHERE id = $1)'
      : '(SELECT captured_at FROM sub2api_ops.prompt_records WHERE id = $1)'
    const result = await this.pool.query<PromptRow>(`
      ${recordsCte(this.normalRetentionDays, this.riskRetentionDays, {
        sourceFilters: ['records.id = $1::bigint'],
        logFilters: [`l.created_at BETWEEN ${anchor} - INTERVAL '12 minutes' AND ${anchor} + INTERVAL '12 minutes'`],
      })}
      SELECT records.*, 1::INTEGER AS occurrence_count
      FROM records
      WHERE records.id = $2
    `, [match[2], id])
    const row = result.rows[0]
    if (!row) return null
    const media = row.prompt_record_id === null ? [] : (await this.pool.query<PromptMediaRow>(`
      SELECT id, mime_type, byte_size, sha256, relative_path
      FROM sub2api_ops.prompt_media
      WHERE prompt_record_id = $1
      ORDER BY id
    `, [row.prompt_record_id])).rows.map((item) => ({
      id: Number(item.id),
      mimeType: item.mime_type,
      byteSize: Number(item.byte_size),
      sha256: item.sha256,
      fileName: this.mediaStore.fileName(item.relative_path),
    }))
    return { ...summary(row), promptText: row.prompt_text ?? '', media }
  }

  async session(fingerprint: string, cursor?: string): Promise<PromptAuditSessionResponse | null> {
    const [tick, id, ceiling] = cursor?.split('.') ?? []
    type SessionRow = PromptRow & Pick<PromptAuditSessionResponse, 'totals' | 'models'> & {
      first_at: Date; last_at: Date; tick: string; ceiling: string
    }
    // 游标使用采集时间的微秒值与本地记录号，审核补录不会改变排序键。
    const result = await this.pool.query<SessionRow>(`
      ${recordsCte(this.normalRetentionDays, this.riskRetentionDays, { details: false, sessionOnly: true })}
      , timeline AS MATERIALIZED (
        SELECT records.*, original.captured_at AS original_at,
          (EXTRACT(EPOCH FROM original.captured_at) * 1000000)::bigint AS tick
        FROM records JOIN sub2api_ops.prompt_records original ON original.id = records.prompt_record_id
        WHERE $4::bigint IS NULL OR original.id <= $4
      ), stats AS (
        SELECT MIN(original_at) AS first_at, MAX(original_at) AS last_at, MAX(prompt_record_id) AS ceiling,
          json_build_object('records', COUNT(*), 'reviewed', COUNT(*) FILTER (WHERE review_required),
            'notRequired', COUNT(*) FILTER (WHERE NOT review_required),
            'pending', COUNT(*) FILTER (WHERE risk_status = 'pending'),
            'flagged', COUNT(*) FILTER (WHERE risk_status = 'flagged'),
            'errors', COUNT(*) FILTER (WHERE risk_status = 'error')) AS totals,
          (SELECT json_agg(m ORDER BY m.records DESC, m.model)
            FROM (SELECT model, COUNT(*) AS records FROM timeline GROUP BY model) m) AS models
        FROM timeline
      ), page AS (
        SELECT * FROM timeline WHERE $2::bigint IS NULL OR (tick, prompt_record_id) > ($2, $3::bigint)
        ORDER BY tick, prompt_record_id LIMIT 51
      )
      SELECT page.*, stats.*, 1 AS occurrence_count, LEFT(detail.prompt_text, 240) AS hydrated_preview,
        (SELECT COUNT(*) FROM sub2api_ops.prompt_media media WHERE media.prompt_record_id = detail.id) AS hydrated_media_count,
        sub2api_ops.resolve_user_status(page.user_id) AS hydrated_user_status
      FROM page JOIN sub2api_ops.prompt_records detail ON detail.id = page.prompt_record_id CROSS JOIN stats
      ORDER BY page.tick, page.prompt_record_id
    `, [fingerprint, tick ?? null, id ?? null, ceiling ?? null])
    const first = result.rows[0]
    if (!first) return null
    const page = result.rows.slice(0, 50)
    const last = page.at(-1)!
    const startedAt = iso(first.first_at)
    const endedAt = iso(first.last_at)
    return {
      fingerprint, startedAt, endedAt,
      durationMs: Math.max(0, Date.parse(endedAt) - Date.parse(startedAt)),
      totals: first.totals, models: first.models, items: page.map(summary),
      nextCursor: result.rows.length > page.length ? [last.tick, last.prompt_record_id, first.ceiling].join('.') : null,
    }
  }

  async mediaFile(id: number): Promise<PromptAuditMediaFile | null> {
    const result = await this.pool.query<PromptMediaRow>(`
      SELECT media.id, media.mime_type, media.byte_size, media.sha256, media.relative_path
      FROM sub2api_ops.prompt_media media
      JOIN sub2api_ops.prompt_records record ON record.id = media.prompt_record_id
      CROSS JOIN sub2api_ops.prompt_audit_control control
      WHERE media.id = $1
        AND record.expires_at > NOW()
        AND record.captured_at >= control.purge_before
    `, [id])
    const row = result.rows[0]
    if (!row) return null
    const path = await this.mediaStore.readablePath(row.relative_path)
    return path ? {
      path,
      mimeType: row.mime_type,
      byteSize: Number(row.byte_size),
      fileName: this.mediaStore.fileName(row.relative_path),
    } : null
  }

  async storage(): Promise<PromptAuditStorageResponse> {
    const [database, images] = await Promise.all([
      this.pool.query<{
        records: string | number
        database_bytes: string | number
        purge_before: string | Date
      }>(`
        SELECT
          (SELECT COUNT(*) FROM sub2api_ops.prompt_records) AS records,
          pg_total_relation_size('sub2api_ops.prompt_records'::regclass)
            + pg_total_relation_size('sub2api_ops.prompt_media'::regclass)
            + pg_total_relation_size('sub2api_ops.pending_media_deletes'::regclass)
            + pg_total_relation_size('sub2api_ops.prompt_audit_control'::regclass) AS database_bytes,
          control.purge_before
        FROM sub2api_ops.prompt_audit_control control
        WHERE control.singleton = TRUE
      `),
      this.mediaStore.usage(),
    ])
    const row = database.rows[0]
    const databaseBytes = Number(row?.database_bytes ?? 0)
    return {
      generatedAt: new Date().toISOString(),
      purgeBefore: row ? iso(row.purge_before) : new Date(0).toISOString(),
      logs: {
        records: Number(row?.records ?? 0),
        databaseBytes,
      },
      images,
      totalBytes: databaseBytes + images.bytes,
    }
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}
