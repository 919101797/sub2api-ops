SELECT DISTINCT
    users.id AS user_id,
    users.email,
    users.username
  FROM user_subscriptions
  INNER JOIN users ON users.id = user_subscriptions.user_id
  WHERE user_subscriptions.group_id = ANY($1::bigint[])
    AND user_subscriptions.status = 'active'
    AND user_subscriptions.deleted_at IS NULL
    AND users.status = 'active'
    AND users.deleted_at IS NULL
  ORDER BY users.id
