SELECT
          (SELECT COUNT(*) FROM sub2api_ops.prompt_records) AS records,
          pg_total_relation_size('sub2api_ops.prompt_records'::regclass)
            + pg_total_relation_size('sub2api_ops.prompt_media'::regclass)
            + pg_total_relation_size('sub2api_ops.pending_media_deletes'::regclass)
            + pg_total_relation_size('sub2api_ops.prompt_audit_control'::regclass) AS database_bytes,
          control.purge_before
        FROM sub2api_ops.prompt_audit_control control
        WHERE control.singleton = TRUE
