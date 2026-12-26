SELECT media.id, media.mime_type, media.byte_size, media.sha256, media.relative_path
      FROM sub2api_ops.prompt_media media
      JOIN sub2api_ops.prompt_records record ON record.id = media.prompt_record_id
      CROSS JOIN sub2api_ops.prompt_audit_control control
      WHERE media.id = $1
        AND record.expires_at > NOW()
        AND record.captured_at >= control.purge_before
