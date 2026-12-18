-- 一起生活：手機推播通知（2026-12-17）
-- 搭配 Edge Function「push」（supabase/functions/push）。部署步驟見 supabase/README.md。
-- push_subscriptions（每台裝置的推播訂閱）在這之前已經建立，這裡只補上登記用的函式。

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- 已送出的通知（避免同一則通知送兩次）。只有伺服器（service role）能讀寫，App 碰不到
create table if not exists public.push_deliveries (
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('event', 'daily', 'weekly')),
  key text not null check (char_length(key) <= 200),
  sent_at timestamptz not null default now(),
  primary key (user_id, kind, key)
);
alter table public.push_deliveries enable row level security;
revoke all on table public.push_deliveries from anon, authenticated;
grant select, insert, update, delete on table public.push_deliveries to service_role; -- 這個專案新建的資料表預設不給讀寫權限

-- App 開啟通知時登記這台裝置。
-- 同一台裝置換了帳號時，endpoint 相同但屬於別人，一般的新增會被唯一限制與權限規則擋住，所以用 security definer 改寫擁有者。
-- （endpoint 是推播服務發給這台裝置的祕密網址，拿得到它就代表就是這台裝置）
create or replace function public.register_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default '')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception '請先登入';
  end if;
  if char_length(p_endpoint) > 1000
     or p_endpoint !~ '^https://([a-z0-9-]+\.)*(push\.apple\.com|googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)/' then
    raise exception '不支援的推播服務';
  end if;
  if p_p256dh !~ '^[A-Za-z0-9_=-]{80,100}$' or p_auth !~ '^[A-Za-z0-9_=-]{16,30}$' then
    raise exception '推播訂閱資料不正確';
  end if;
  insert into push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (uid, p_endpoint, p_p256dh, p_auth, left(coalesce(p_user_agent, ''), 300))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent;
  -- 每人最多 10 台裝置，超過時刪掉最舊的
  delete from push_subscriptions
  where id in (select id from push_subscriptions where user_id = uid order by created_at desc offset 10);
end;
$$;
revoke all on function public.register_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.register_push_subscription(text, text, text, text) to authenticated;
-- App 只能透過上面的函式新增或修改訂閱（才會檢查網址）；自己的訂閱仍可讀取、刪除（關閉通知時用）
revoke insert, update on table public.push_subscriptions from anon, authenticated;

-- 排程：每分鐘呼叫一次推播函式；每天清掉 30 天前的送出紀錄與 7 天前的排程執行紀錄（每分鐘一筆，不清會一直累積）
-- 呼叫用的密鑰存在 Vault（名稱 yiqi_push_cron_secret），和函式的 PUSH_CRON_SECRET 相同。建立方式：
--   select vault.create_secret('<隨機字串>', 'yiqi_push_cron_secret', '推播排程呼叫 Edge Function 用');
select cron.schedule('yiqi-push-tick', '* * * * *', $job$
  select net.http_post(
    url := 'https://fwzhqlsxjeugswjccfnl.supabase.co/functions/v1/push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'yiqi_push_cron_secret')
    ),
    body := '{"action":"tick"}'::jsonb,
    timeout_milliseconds := 55000
  );
$job$);
select cron.schedule('yiqi-push-cleanup', '23 4 * * *', $job$
  delete from public.push_deliveries where sent_at < now() - interval '30 days';
  delete from cron.job_run_details where end_time < now() - interval '7 days';
$job$);
