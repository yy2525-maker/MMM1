# 記帳機器人

手機和電腦都能用的個人記帳網頁：三餐一眼看出記了沒、手動記帳、幫人付款和聚餐分帳、定位選附近店家、欠款提醒、掃描電子發票、每週和每月分析、雲端發票匯入、疑似重複標記、預算、每月固定、手機通知提醒。

這個儲存庫只有網頁的程式，**沒有任何消費紀錄**。紀錄存在另一個私人儲存庫 `MMM1-data`，由每台裝置自己的金鑰存取。

## 第一次設定

1. 在 GitHub 建立兩個儲存庫：
   - `MMM1`：選 **Public**，放這些網頁檔案。
   - `MMM1-data`：選 **Private**，放紀錄。
2. 到 `MMM1` 的 **Settings → Pages**，Source 選 **Deploy from a branch**，Branch 選 **main**、資料夾選 **/ (root)**，按 **Save**。等一兩分鐘，網址是 `https://你的帳號.github.io/MMM1/`。
3. iPhone 用 Safari 打開網址，點「分享」→「加入主畫面」，再從主畫面打開。電腦直接打開就好。
4. 按「連接」，照畫面做一把金鑰貼上。每台裝置各做一次。

## 做金鑰

網頁裡的「連接 GitHub」有連結，名稱、期限（366 天）和權限會先填好。

1. **Repository access** 選 **Only select repositories**，再選 **MMM1-data**。只選這一個。
2. **Permissions**（權限）裡的 **Contents**（內容）要是 **Read and write**（讀取和寫入）。
3. 按 **Generate token**，複製 `github_pat_` 開頭的那一串，貼回網頁。

金鑰只留在那台裝置的瀏覽器裡。不要寫進這個儲存庫，也不要傳給別人。手機掉了，到 GitHub 的 **Settings → Developer settings → Personal access tokens → Fine-grained tokens** 刪掉那一把就好。金鑰過期時網頁會說，期間記的先留在裝置上，換一把後自動補傳。

## 手機通知

iPhone 要 iOS 16.4 以上，而且要從主畫面打開網頁。到「設定」→「提醒」開啟，允許通知。

傳送在 `MMM1-data` 的 GitHub Actions 裡跑（私人儲存庫，每月有免費額度，一天只跑幾次）。提醒時間到了由 Claude 的排程碰一下 `push/go` 觸發；GitHub 自己的排程常常晚幾個小時，只當備用。

## 檔案

| 檔案 | 做什麼 |
|---|---|
| `index.html` | 畫面和樣式 |
| `app.js` | 操作 |
| `logic.js` | 計算：看懂輸入、讀發票、找重複、統計、預算 |
| `scan.js`、`vendor/` | 用相機掃發票的 QR Code。`vendor/` 是別人寫的解碼程式（zxing-wasm），授權見 `vendor/LICENSE.txt` |
| `near.js` | 按「定位」時抓位置，向 [overpass.private.coffee](https://overpass.private.coffee) 查附近的店（OpenStreetMap 資料），連不上改問 [Photon](https://photon.komoot.io)。只傳經緯度 |
| `notify.js` | 「設定」裡的手機通知開關，訂閱資料存到紀錄儲存庫的 `push/subs/` |
| `reminder/push.js`、`webpush.js` | 傳手機通知。由紀錄儲存庫的 `.github/workflows/notify.yml` 執行 |
| `backend.js` | 存資料和同步。要換地方存，只改這個檔案 |
| `config.js` | 紀錄放在哪個儲存庫（只有名字） |
| `sw.js` | 讓網頁沒網路也能打開 |
| `reminder/remind.js` | 三餐提醒和每月 1 號的上月總結，由 Claude 的排程執行。排程狀態在私人儲存庫的 `reminder.json` |
| `test/` | 測試，用的都是編出來的資料。全部跑一次：`sh test/all.sh` |

改完任何檔案後執行 `node stamp.mjs`，再推上來，已經裝在手機上的才會換成新版。
