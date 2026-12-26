WITH
  target_prompts AS MATERIALIZED (
    SELECT id, captured_at, request_id, endpoint FROM sub2api_ops.prompt_records
    WHERE review_required AND enriched_at IS NULL AND expires_at > NOW()
        AND captured_at >= (SELECT purge_before FROM sub2api_ops.prompt_audit_control WHERE singleton)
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
  ), matched AS (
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
