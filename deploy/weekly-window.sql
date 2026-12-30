-- 由数据库管理员安装。控制台只能提交账号、分组、订阅与已核实的周起点，不能指定金额。
BEGIN;
CREATE OR REPLACE FUNCTION sub2api_ops.reconcile_week(
  p_account bigint, p_group bigint, p_subscription bigint, p_start bigint
) RETURNS TABLE (member_id bigint, changed boolean, previous_usage numeric, current_usage numeric)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '500ms'
AS $$
DECLARE
  boundary timestamptz := to_timestamp(p_start);
  prior_start timestamptz;
  expected numeric;
  incorrect bigint;
  observed_end timestamptz;
BEGIN
  IF boundary IS NULL OR boundary > now() OR boundary <= now() - interval '7 days'
     OR p_account IS NULL OR p_group IS NULL OR p_subscription IS NULL THEN
    RAISE EXCEPTION 'invalid weekly boundary';
  END IF;
  SELECT (a.extra->>'codex_7d_reset_at')::timestamptz INTO STRICT observed_end
  FROM public.accounts a JOIN public.account_groups g ON g.account_id=a.id
  WHERE a.id=p_account AND a.deleted_at IS NULL AND g.group_id=p_group
    AND NOT EXISTS (SELECT 1 FROM public.account_groups x
                    WHERE x.group_id=p_group AND x.account_id<>p_account);
  IF observed_end IS NULL OR abs(extract(epoch FROM observed_end) - p_start - 604800)>300 THEN
    RAISE EXCEPTION 'account weekly boundary mismatch';
  END IF;

  SELECT s.user_id,s.weekly_window_start,s.weekly_usage_usd
    INTO STRICT member_id,prior_start,previous_usage
  FROM public.user_subscriptions s
  WHERE s.id=p_subscription AND s.group_id=p_group AND s.deleted_at IS NULL
    AND s.status='active' AND s.expires_at>now();
  IF prior_start >= boundary - interval '2 seconds' THEN
    RETURN QUERY SELECT member_id,false,previous_usage,previous_usage;
    RETURN;
  END IF;
  IF previous_usage IS NULL OR (prior_start IS NULL AND previous_usage<>0) THEN
    RAISE EXCEPTION 'missing weekly baseline';
  END IF;

  -- 先按订阅和时间索引汇总，不在扫描流水期间锁住新消费。仅接受可由流水解释的当前累计。
  -- Sub2API 对订阅逐笔按八位小数计费，流水字段本身有十位。
  SELECT coalesce(sum(round(l.actual_cost,8)),0),
         coalesce(sum(round(l.actual_cost,8)) FILTER (WHERE l.created_at>=boundary),0),
         count(*) FILTER (WHERE (l.user_id,l.group_id,l.account_id)
                        IS DISTINCT FROM (member_id,p_group,p_account)
                        OR l.actual_cost IS NULL OR l.actual_cost<0)
    INTO expected,current_usage,incorrect
  FROM public.usage_logs l
  WHERE l.subscription_id=p_subscription AND l.billing_type=1
    AND l.created_at>=coalesce(prior_start,boundary);
  IF incorrect<>0 OR abs(previous_usage-expected)>0.00001 THEN
    RAISE EXCEPTION 'weekly ledger mismatch';
  END IF;

  UPDATE public.user_subscriptions s
  SET weekly_window_start=boundary,weekly_usage_usd=current_usage,updated_at=clock_timestamp()
  WHERE s.id=p_subscription AND s.group_id=p_group AND s.user_id=member_id
    AND s.deleted_at IS NULL AND s.status='active' AND s.expires_at>now()
    AND s.weekly_window_start IS NOT DISTINCT FROM prior_start
    AND s.weekly_usage_usd=previous_usage
    AND EXISTS (SELECT 1 FROM public.account_groups g WHERE g.account_id=p_account AND g.group_id=p_group)
    AND NOT EXISTS (SELECT 1 FROM public.account_groups g WHERE g.account_id<>p_account AND g.group_id=p_group);
  IF NOT FOUND THEN RAISE EXCEPTION 'weekly subscription changed'; END IF;
  RETURN QUERY SELECT member_id,true,previous_usage,current_usage;
END;
$$;
REVOKE ALL ON FUNCTION sub2api_ops.reconcile_week(bigint,bigint,bigint,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sub2api_ops.reconcile_week(bigint,bigint,bigint,bigint) TO sub2api_ops_writer;
COMMIT;
