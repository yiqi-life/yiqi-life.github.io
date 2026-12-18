// 一起生活：推播通知（Supabase Edge Function「push」）
//
// 兩種呼叫方式（部署時 verify_jwt = false，由這裡自己檢查身分）：
// - { "action": "tick" }：資料庫排程（pg_cron）每分鐘呼叫一次，標頭 x-cron-secret 要等於 PUSH_CRON_SECRET。
//   送出到期的行程提醒、每晚記帳提醒、週日晚上的下週安排提醒。
// - { "action": "test", "endpoint": "…" }：App 設定頁的「傳送測試通知」，用登入者的 JWT（Authorization: Bearer）驗證。
//
// 需要的 secrets：VAPID_PUBLIC_KEY、VAPID_PRIVATE_KEY、VAPID_SUBJECT、PUSH_CRON_SECRET
// （SUPABASE_URL 與 service role key 由 Supabase 自動提供）
import { createClient } from 'npm:@supabase/supabase-js@2';
import { importVapidKeys, sendWebPush } from './webpush.js';
import { runTick, runTest } from './tick.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
});

function serviceKey() {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
    return keys.default ?? Object.values(keys)[0];
  } catch {
    return undefined;
  }
}

// 比對密鑰（先做雜湊再逐位比較，避免從回應時間猜出密鑰）
async function sameSecret(a: string | null, b: string | undefined) {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', enc.encode(s))));
  const u = new Uint8Array(x); const v = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i];
  return d === 0;
}

// deno-lint-ignore no-explicit-any
function createDb(admin: any) {
  // deno-lint-ignore no-explicit-any
  const check = ({ data, error }: any) => { if (error) throw new Error(error.message); return data; };
  const SUB = 'id, user_id, endpoint, p256dh, auth';
  return {
    subscriptions: async () => check(await admin.from('push_subscriptions').select(SUB)),
    subscriptionsOf: async (uid: string) => check(await admin.from('push_subscriptions').select(SUB).eq('user_id', uid)),
    // deno-lint-ignore no-explicit-any
    allUserIds: async () => [...new Set(check(await admin.from('group_members').select('user_id')).map((r: any) => r.user_id))],
    // deno-lint-ignore no-explicit-any
    prefs: async (ids: string[]) => new Map(check(await admin.from('user_prefs').select('user_id, prefs').in('user_id', ids)).map((r: any) => [r.user_id, r.prefs])),
    members: async (ids: string[]) => check(await admin.from('group_members').select('group_id, user_id, role').in('user_id', ids)),
    groups: async (ids: string[]) => check(await admin.from('groups').select('id, name, kind, archived_at').in('id', ids)),
    events: async (gids: string[], from: string, to: string) => check(await admin.from('events')
      .select('id, group_id, title, all_day, start_date, end_date, start_time, location, visibility, reminder_minutes, recur_freq, recur_until, exdates, cancelled_dates, status, created_by, event_participants(user_id, status)')
      .in('group_id', gids).lte('start_date', to).or(`recur_freq.neq.none,end_date.gte.${from}`)),
    loggedToday: async (ids: string[], since: string) => new Set(check(await admin.from('transactions')
      // deno-lint-ignore no-explicit-any
      .select('created_by').in('created_by', ids).gte('created_at', since)).map((r: any) => r.created_by)),
    // deno-lint-ignore no-explicit-any
    claim: async (rows: any[]) => new Set(check(await admin.from('push_deliveries')
      // deno-lint-ignore no-explicit-any
      .upsert(rows, { onConflict: 'user_id,kind,key', ignoreDuplicates: true }).select('user_id, kind, key')).map((r: any) => `${r.user_id}|${r.kind}|${r.key}`)),
    // deno-lint-ignore no-explicit-any
    unclaim: async (rows: any[]) => {
      for (const r of rows) check(await admin.from('push_deliveries').delete().match({ user_id: r.user_id, kind: r.kind, key: r.key }));
    },
    removeSubscriptions: async (ids: string[]) => check(await admin.from('push_subscriptions').delete().in('id', ids)),
    markSuccess: async (ids: string[]) => check(await admin.from('push_subscriptions').update({ last_success_at: new Date().toISOString() }).in('id', ids)),
  };
}

let vapidPromise: Promise<unknown> | null = null;
function vapid() {
  vapidPromise ||= importVapidKeys({ publicKey: Deno.env.get('VAPID_PUBLIC_KEY') ?? '', privateKey: Deno.env.get('VAPID_PRIVATE_KEY') ?? '' })
    .catch((e) => { vapidPromise = null; throw e; });
  return vapidPromise;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: '只接受 POST' }, 405);
  // deno-lint-ignore no-explicit-any
  let body: any = {};
  try { body = await req.json(); } catch { /* 空的或不是 JSON */ }

  const url = Deno.env.get('SUPABASE_URL');
  const key = serviceKey();
  if (!url || !key) return json({ error: '伺服器設定不完整' }, 500);
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const db = createDb(admin);
  const subject = Deno.env.get('VAPID_SUBJECT') || 'https://yiqi-life.github.io';
  // deno-lint-ignore no-explicit-any
  const send = async (sub: any, payload: any, opts: any) => sendWebPush(sub, payload, { ...opts, vapid: await vapid(), subject });

  try {
    if (body.action === 'tick') {
      if (!(await sameSecret(req.headers.get('x-cron-secret'), Deno.env.get('PUSH_CRON_SECRET')))) return json({ error: '未授權' }, 401);
      // 試算（dryRun）時可以指定時間，用來檢查某個時間點會送出哪些通知（只回傳數量）
      const at = body.dryRun && typeof body.at === 'string' ? Date.parse(body.at) : NaN;
      return json(await runTick({ db, send, nowMs: Number.isFinite(at) ? at : Date.now(), dryRun: !!body.dryRun, allUsers: !!body.allUsers }));
    }
    if (body.action === 'test') {
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      const { data, error } = token ? await admin.auth.getUser(token) : { data: null, error: true };
      if (error || !data?.user) return json({ error: '登入狀態已失效，請重新整理後再試' }, 401);
      const endpoint = typeof body.endpoint === 'string' ? body.endpoint : null;
      const r = await runTest({ db, send, userId: data.user.id, endpoint });
      return json(r.body, r.status);
    }
    return json({ error: '不支援的動作' }, 400);
  } catch (e) {
    console.error('推播發生錯誤', e);
    return json({ error: '推播暫時無法使用，請稍後再試' }, 500);
  }
});
