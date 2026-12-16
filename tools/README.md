# 發布用打包工具

網站只載入 `assets/` 裡打包好的檔案。**改了 `js/` 或 `css/` 之後，一定要重新打包**，網站才會用到新的程式：

```
cd tools
npm ci            # 第一次才需要
node build.mjs
```

打包會更新這些檔案，請和 `js/`、`css/` 的修改一起 commit：

- `assets/`：打包好的程式與樣式（檔名含版本雜湊）
- `index.html`：改成指向新的檔案
- `sw.js`：讓手機沒網路也能打開 App（由 `tools/sw.src.js` 產生，**不要直接改 sw.js**）
- `tools/build-manifest.json`：記錄這次的檔名

注意：

- 沒重新打包（或 `sw.js` 沒一起更新），手機沒網路時打開的會是上一次打包的版本。
- 上一版的檔案會保留一次，給還開著舊版的手機用；更早的版本會自動刪除。
- 要改「沒網路時怎麼打開 App」的行為，改 `tools/sw.src.js` 再打包。
