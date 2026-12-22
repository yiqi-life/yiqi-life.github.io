# 一起生活（yiqi-life.github.io）

給家人／伴侶／室友共用的生活管理 PWA，介面與文件一律使用繁體中文（台灣用語）。

## 發布前一定要打包

`index.html` 只載入 `assets/` 裡打包好的檔案，改 `js/`、`css/` 不會直接生效。改完後執行：

```
cd tools && npm ci && node build.mjs
```

然後把 `js/`、`css/`、`assets/`、`index.html`、`sw.js`、`tools/build-manifest.json` 一起 commit。詳見 `tools/README.md`。

- `sw.js` 由 `tools/sw.src.js` 產生，不要直接改。
- 雲端是 Supabase（匿名帳號、免密碼）。登入資料只要還在，就不能因為「連不上網」而清掉，否則帳號會永久遺失；只有雲端明確回覆登入失效時才能清除（見 `js/data/cloud.js` 的 `fetchState`）。
- 登入元件會把 402、403、429、540 等錯誤也當成登入失效並刪掉登入資料，所以 `cloudFetch` 只放行明確的失效代碼，其他一律改成 503。升級 `@supabase/supabase-js` 後要重測。
- 傳出去的連結（邀請、換裝置登入）一律用 `js/lib/env.js` 的 `shareLink`，在 LINE 裡才會改用手機的瀏覽器打開。
- 還沒送到雲端的變更會存在 localStorage 的 `yiqi-cloud-pending:<uid>`，下次打開會自動補送；送出動作要能重送不重複（insert 撞到相同 id 視為成功）。
- 部分原始碼檔案是 CRLF 換行，修改時保持原本的換行格式。
