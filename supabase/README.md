# 雲端（Supabase）：推播通知

網站本身不需要這個資料夾，這裡是雲端那一側的程式，方便日後修改與重新部署。

## 運作方式

1. 使用者在 App「設定 › 提醒與通知」按「開啟通知」：手機向推播服務（Apple／Google…）取得訂閱，App 呼叫 `register_push_subscription` 登記到 `push_subscriptions`。
2. 資料庫排程（pg_cron 的 `yiqi-push-tick`）每分鐘呼叫 Edge Function `push`（`{"action":"tick"}`，標頭 `x-cron-secret`）。
3. 函式算出到期的通知（`functions/push/logic.js`），先在 `push_deliveries` 登記（同一則只送一次），再加密送出（`functions/push/webpush.js`）。
4. 手機上的 Service Worker（`tools/sw.src.js`）顯示通知；點通知會打開對應畫面（新增記帳、新增行程、行程詳情）。

通知種類（每人可在設定裡個別關閉，偏好存在 `user_prefs.prefs.push`）：

| 種類 | 時間 | 條件 |
| --- | --- | --- |
| 記帳提醒 | 每晚（預設 21:00，可改） | 今天還沒自己新增帳目 |
| 下週安排 | 週日 20:00 | 附上下週的行程數 |
| 行程提醒 | 依每個行程的「提醒」設定 | 參加者（沒有婉拒），或沒有指定參加者時的建立者；規則和 App 內提醒相同 |

## 重新部署函式

用 Supabase CLI：

```
supabase functions deploy push --no-verify-jwt --project-ref fwzhqlsxjeugswjccfnl
```

一定要 `--no-verify-jwt`：排程呼叫時沒有使用者登入，函式自己檢查密鑰與登入狀態。

## 需要的設定

- Edge Function secrets：`VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY`、`VAPID_SUBJECT`、`PUSH_CRON_SECRET`
- Vault：`yiqi_push_cron_secret`（和 `PUSH_CRON_SECRET` 相同）
- 網頁：`js/config.js` 的 `VAPID_PUBLIC_KEY` 要和函式的 `VAPID_PUBLIC_KEY` 相同

**不要隨便更換 VAPID 金鑰**：換了之後，所有手機都要重新按「開啟通知」（App 打開時會自動重新訂閱，但沒打開 App 的人會收不到）。

## 測試

試算某個時間點會送出幾則通知（不會真的送出，只回傳數量）：

```
curl -X POST https://fwzhqlsxjeugswjccfnl.supabase.co/functions/v1/push \
  -H 'Content-Type: application/json' -H "x-cron-secret: $PUSH_CRON_SECRET" \
  -d '{"action":"tick","dryRun":true,"allUsers":true,"at":"2026-12-17T13:00:00Z"}'
```

排程執行紀錄：`select * from cron.job_run_details order by start_time desc limit 5;`，函式回應：`select * from net._http_response order by created desc limit 5;`。
