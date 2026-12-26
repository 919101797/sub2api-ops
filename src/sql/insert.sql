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
