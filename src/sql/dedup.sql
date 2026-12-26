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
        PARTITION BY
    source.content_identity, COALESCE(source.user_id, 0), COALESCE(source.api_key_id, 0),
    COALESCE(source.group_id, 0), source.capture_kind, source.model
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
        PARTITION BY
    source.content_identity, COALESCE(source.user_id, 0), COALESCE(source.api_key_id, 0),
    COALESCE(source.group_id, 0), source.capture_kind, source.model
        ORDER BY source.captured_at, source.source_sort_id, source.id
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
      ) AS duplicate_group
    FROM records_with_previous source
  ), records_ranked AS (
    SELECT
      source.*,
      COUNT(*) OVER (
        PARTITION BY
    source.content_identity, COALESCE(source.user_id, 0), COALESCE(source.api_key_id, 0),
    COALESCE(source.group_id, 0), source.capture_kind, source.model, source.duplicate_group
      )::INTEGER AS occurrence_count,
      ROW_NUMBER() OVER (
        PARTITION BY
    source.content_identity, COALESCE(source.user_id, 0), COALESCE(source.api_key_id, 0),
    COALESCE(source.group_id, 0), source.capture_kind, source.model, source.duplicate_group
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
  )
