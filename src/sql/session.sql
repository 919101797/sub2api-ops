WITH
  target_prompts AS MATERIALIZED (
    SELECT id, captured_at, request_id, endpoint FROM sub2api_ops.prompt_records
    WHERE session_fingerprint = $1
  ),
  log_keys AS MATERIALIZED (
    SELECT l.id, l.request_id, l.created_at
    FROM public.content_moderation_logs l
    WHERE l.request_id <> ''
      AND l.created_at >= (SELECT MIN(captured_at) FROM target_prompts) - INTERVAL '2 minutes'
      AND l.created_at <= (SELECT MAX(captured_at) FROM target_prompts) + INTERVAL '10 minutes'
      AND l.request_id IN (
        SELECT request_id FROM target_prompts
        UNION ALL
        SELECT SPLIT_PART(request_id, '.ws.', 1) FROM target_prompts WHERE endpoint = '/v1/responses#websocket'
      )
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
      AND p.session_fingerprint = $1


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
      AND p.session_fingerprint = $1

      AND NOT EXISTS (SELECT 1 FROM moderation_matches m WHERE m.prompt_record_id = p.id)
  )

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
