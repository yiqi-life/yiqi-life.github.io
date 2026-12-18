// 雲端設定（Supabase）
// publishable key 本來就是設計放在網頁上的公開金鑰，權限由資料庫的 RLS 規則把關。
// 注意：secret / service_role 金鑰絕對不能放進這個檔案或任何前端程式。
export const SUPABASE_URL = 'https://fwzhqlsxjeugswjccfnl.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_LI8ZXxEhttytP-KRMDRjzg_9FZV2EsB';
// 推播通知的伺服器公鑰（VAPID）。公開的，必須和雲端 Edge Function「push」的 VAPID_PUBLIC_KEY 相同（見 supabase/README.md）
export const VAPID_PUBLIC_KEY = 'BIwsjxm9FsvLP1jTzQ6T1Mxyl_xn0Qof6CiRE8ZtNkBSlqwH3LC7R3iAL0t6NdKx3bWXwtzdlEfN1zw_YeyziCI';
