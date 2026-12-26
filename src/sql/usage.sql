SELECT
    usage_logs.user_id,
    users.email,
    users.username,
    usage_logs.model,
    COUNT(*) AS requests,
    COALESCE(SUM(usage_logs.input_tokens), 0) AS input_tokens,
    COALESCE(SUM(usage_logs.output_tokens), 0) AS output_tokens,
    COALESCE(SUM(usage_logs.cache_read_tokens), 0) AS cache_read_tokens,
    COALESCE(SUM(usage_logs.cache_creation_tokens), 0) AS cache_creation_tokens,
    COALESCE(SUM(usage_logs.actual_cost), 0) AS cost_usd,
    COALESCE(SUM(usage_logs.first_token_ms) FILTER (WHERE usage_logs.first_token_ms IS NOT NULL), 0) AS first_token_sum_ms,
    COUNT(usage_logs.first_token_ms) AS first_token_samples,
    COALESCE(SUM(usage_logs.duration_ms) FILTER (WHERE usage_logs.duration_ms IS NOT NULL), 0) AS duration_sum_ms,
    COUNT(usage_logs.duration_ms) AS duration_samples,
    COALESCE(SUM(usage_logs.output_tokens) FILTER (
      WHERE usage_logs.duration_ms IS NOT NULL
        AND usage_logs.duration_ms > COALESCE(usage_logs.first_token_ms, 0)
    ), 0) AS tps_output_tokens,
    COALESCE(SUM(GREATEST(usage_logs.duration_ms - COALESCE(usage_logs.first_token_ms, 0), 1)) FILTER (
      WHERE usage_logs.duration_ms IS NOT NULL
        AND usage_logs.duration_ms > COALESCE(usage_logs.first_token_ms, 0)
    ), 0) AS generation_duration_ms,
    COUNT(*) FILTER (WHERE usage_logs.openai_ws_mode OR usage_logs.request_type = 3) AS websocket_requests,
    COUNT(*) FILTER (
      WHERE NOT (usage_logs.openai_ws_mode OR usage_logs.request_type = 3)
        AND usage_logs.request_type <> 4
        AND usage_logs.stream
    ) AS stream_requests,
    COUNT(*) FILTER (
      WHERE NOT (usage_logs.openai_ws_mode OR usage_logs.request_type = 3)
        AND usage_logs.request_type <> 4
        AND NOT usage_logs.stream
    ) AS sync_requests,
    COUNT(*) FILTER (
      WHERE NOT (usage_logs.openai_ws_mode OR usage_logs.request_type = 3)
        AND usage_logs.request_type = 4
    ) AS live_requests
  FROM usage_logs
  INNER JOIN users ON users.id = usage_logs.user_id
  WHERE usage_logs.account_id = $1
    AND usage_logs.created_at >= $2::timestamptz
    AND usage_logs.created_at < $3::timestamptz
  GROUP BY usage_logs.user_id, users.email, users.username, usage_logs.model
  ORDER BY cost_usd DESC, requests DESC
