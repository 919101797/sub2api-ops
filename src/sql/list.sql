WITH
  log_keys AS MATERIALIZED (
    SELECT l.id, l.request_id, l.created_at
    FROM public.content_moderation_logs l
    WHERE l.request_id <> ''
      AND l.created_at >= $1::timestamptz - INTERVAL '12 minutes'
      AND l.created_at <= $2::timestamptz + INTERVAL '12 minutes'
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
  ), records AS (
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
      COALESCE(l.input_excerpt, '') AS preview,
      ''::TEXT AS prompt_text,
      CASE WHEN $6::text IS NULL THEN FALSE ELSE COALESCE(p.prompt_text, l.input_excerpt, '') ILIKE $6 END AS text_matches,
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
      0::INTEGER AS media_count,
      NULL::VARCHAR AS user_status,
      l.created_at AS captured_at,
      l.created_at + make_interval(days => CASE WHEN l.flagged THEN /*risk*/ ELSE /*normal*/ END) AS expires_at
    FROM public.content_moderation_logs l
    LEFT JOIN moderation_matches m ON m.log_id = l.id
    LEFT JOIN sub2api_ops.prompt_records p ON p.id = m.prompt_record_id
      AND p.captured_at >= (SELECT purge_before FROM sub2api_ops.prompt_audit_control WHERE singleton)
      AND p.expires_at > NOW()

    WHERE l.created_at + make_interval(days => CASE WHEN l.flagged THEN /*risk*/ ELSE /*normal*/ END) > NOW()
      AND l.created_at >= (SELECT purge_before FROM sub2api_ops.prompt_audit_control WHERE singleton)

      AND l.created_at >= $1::timestamptz
      AND l.created_at <= $2::timestamptz
      AND ($4::bigint IS NULL OR l.user_id = $4)
      AND ($5::bigint IS NULL OR l.group_id = $5)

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
      ''::TEXT AS preview,
      ''::TEXT AS prompt_text,
      CASE WHEN $6::text IS NULL THEN FALSE ELSE p.prompt_text ILIKE $6 END AS text_matches,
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
      0::INTEGER AS media_count,
      NULL::VARCHAR AS user_status,
      p.captured_at,
      p.expires_at
    FROM sub2api_ops.prompt_records p

    WHERE p.expires_at > NOW()
      AND p.captured_at >= (SELECT purge_before FROM sub2api_ops.prompt_audit_control WHERE singleton)

      AND p.captured_at >= $1::timestamptz
      AND p.captured_at <= $2::timestamptz
      AND ($4::bigint IS NULL OR p.user_id = $4)
      AND ($5::bigint IS NULL OR p.group_id = $5)
      AND NOT EXISTS (SELECT 1 FROM moderation_matches m WHERE m.prompt_record_id = p.id)
  )

      , filtered_records AS MATERIALIZED (SELECT * FROM records WHERE TRUE AND records.risk_status = ANY($3::text[]) AND ($6::text IS NULL OR
      records.user_email ILIKE $6
      OR records.api_key_name ILIKE $6
      OR records.group_name ILIKE $6
      OR records.model ILIKE $6
      OR records.text_matches
      OR records.matched_keyword ILIKE $6
    ))/*dedup*/
      , record_count AS (
        SELECT COUNT(*) AS total_count FROM deduped_record_keys
      ), paged_record_keys AS (
        SELECT id, occurrence_count
        FROM deduped_record_keys
        ORDER BY deduped_record_keys.captured_at DESC, deduped_record_keys.source_sort_id DESC, deduped_record_keys.id DESC
        LIMIT $7
        OFFSET (SELECT CASE WHEN $8::bigint < total_count THEN $8::bigint ELSE 0 END FROM record_count)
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
