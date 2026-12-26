WITH
  log_keys AS MATERIALIZED (
    SELECT l.id, l.request_id, l.created_at
    FROM public.content_moderation_logs l
    WHERE l.request_id <> ''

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
  )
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
