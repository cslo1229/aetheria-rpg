# 艾瑟利亞紀元（Aetheria RPG）— Firebase 連線與多人即時同圖設定指南

本遊戲內建 **100% 優雅降級機制**：
- **不設定 `.env` 或選擇「訪客離線模式」**：遊戲會以單機模式順暢執行（支援 3 角色槽位、三大 3D 地圖、本機聊天氣泡預覽與零報錯）。
- **完成下方 Firebase 設定並登入帳號**：立即解鎖 **跨裝置雲端存檔同步**、**Realtime Database 多人同圖 3D 冒險**、**組隊共鬥世界魔王 Boss（自動房主 Host＋15 秒公平獨立掉寶＋祭司團補）** 與 **全域即時聊天室**！

---

## 步驟一：建立 Firebase 專案與 Web 應用程式

1. 前往 [Firebase Console](https://console.firebase.google.com/)，點選 **「新增專案」**（或選取現有專案）。
2. 進入專案後，點選首頁的 **Web 圖示（`</>`）** 註冊 Web App（例如命名為 `aetheria-rpg`）。
3. 複製畫面顯示的 `firebaseConfig` 數值（`apiKey`、`authDomain`、`projectId`、`storageBucket`、`messagingSenderId`、`appId`）。

---

## 步驟二：啟用 Authentication（Email／密碼帳號註冊）

1. 在左側選單點選 **Build → Authentication**，按下 **Get started**。
2. 於 **Sign-in method** 分頁開啟 **Email/Password**（電子郵件／密碼），按 **Save** 儲存。

---

## 步驟三：啟用 Cloud Firestore（雲端備份、共用倉庫、排行榜、公會與郵箱／拍賣行）

1. 在左側選單點選 **Build → Firestore Database**，按 **Create database**。
2. 地區建議選擇 **`asia-east1`（台灣）** 或 **`asia-southeast1`（新加坡）**，以 **Production mode** 建立。
3. 進入 **Rules（規則）** 分頁，將專案根目錄的 **`firestore.rules`** 內容完整貼上並點擊 **Publish（發布）**（**⚠ 第 8 階段已新增 `users/{userId}/mails/{mailId}` 與 `market_listings/{listingId}` 規則，請務必重新貼上發佈最新版 `firestore.rules`！**）：
   - `users/{userId}` 與 `users/{userId}/shared_stash/{docId}`：僅本人可讀寫（3 角色槽位雲端備份、所屬公會索引與 24 格帳號共用倉庫）。
   - `users/{userId}/mails/{mailId}`：已登入玩家可寄信給其他玩家；僅收件人本人可讀取、透過 Transaction 標記已領取或刪除（支援贈送裝備與貨到付款）。
   - `leaderboards/{boardId}/entries/{uid}`：已登入可瀏覽三榜，僅本人可提交個人最佳紀錄。
   - `guilds/{guildId}` 與 `guilds/{guildId}/vault/{docId}`：公會管理與 24 格 Transaction 防複製公會倉庫。
   - `market_listings/{listingId}`：全服拍賣行（已登入可讀，僅賣家可上架或下架，買家以 Transaction 原子購買並由系統寄發 5% 扣稅後成交款郵件）。

---

## 步驟四：啟用 Realtime Database（多人同圖、4 人即時組隊、組隊魔塔、公會頻道與即時聊天室）

1. 在左側選單點選 **Build → Realtime Database**，按 **Create Database**。
2. **重要 — 選擇地區**：建議選擇 **`Singapore (asia-southeast1)`**（亞洲延遲最低，遊玩手感最流暢）。
3. 初始安全規則可先選 **Start in locked mode**，建立完成後複製頂部的資料庫網址，例如：
   ```text
   https://<your-project-id>-default-rtdb.asia-southeast1.firebasedatabase.app
   ```
4. 切換至 Realtime Database 的 **Rules（規則）** 分頁，將專案根目錄的 **`database.rules.json`** 內容完整貼上並點擊 **Publish（發布）**（**⚠ 已新增 `presence` 全服即時在線名單與 `guild_chats/$guildId` 公會持久聊天規則，若先前已發佈過舊規則，請務必重新貼上發佈最新版 `database.rules.json`！**）：
   - 僅允許已登入玩家（`auth != null`）存取 `rooms/`（含野外地圖與 `rooms/tower_{partyId}` 組隊魔塔）、`parties/`、`party_codes/`、`guild_chats/`（公會聊天室，保留最新 40 則）與 `presence/`（全服與同圖即時在線人數名單，`$uid` 僅本人可寫入並綁定斷線自動移除）。
   - `rooms/$mapId/players/$uid` 嚴格限定僅玩家本人（`auth.uid == $uid`）可寫入自己的角色座標與外觀。
   - `party_invites/$targetUid` 僅受邀本人可讀取與清除，且僅已登入玩家可發送邀請。

---

## 步驟五：建立 `.env` 並啟動遊戲

1. 複製 `.env.example` 為 `.env`：
   ```bash
   cp .env.example .env
   ```
2. 將步驟一與步驟四取得的數值填入 `.env`（特別留意 **`VITE_FIREBASE_DATABASE_URL`** 必須填寫正確）。
3. 重新啟動或重新打包專案：
   ```bash
   npm run dev
   # 或正式環境打包
   npm run build
   ```
4. 進入主選單頂部的 **「帳號登入／註冊」** 註冊帳號並登入，邀請朋友開啟同一網址登入各自帳號，即可在「晨光鎮」、「霜風雪原」與「熔岩深淵」中即時同圖組隊討伐魔王、創立公會、寄送裝備與在全服拍賣行交易！

---

## 免費額度（Spark Plan）優化說明

本專案已針對 Firebase Spark 免費方案進行多項省流量優化：
- **玩家座標 100ms 節流＋髒值比對**：角色靜止不動時不重複寫入資料庫。
- **Host 怪物同步 150ms 節流**：僅回傳數值或位移有變動的怪物狀態。
- **斷線自動清理（`onDisconnect().remove()`）**：關閉瀏覽器或切換地圖時自動移除節點，不留殘影。
- **快取與零複合索引查詢**：排行榜／公會列表 60 秒快取、公會倉庫 45 秒快取、全服拍賣行 30 秒快取（均附手動「重新整理」按鈕且不需建立複合索引）。
- **聊天室自動裁切**：世界／隊伍聊天室保留最新 30 則、公會聊天室保留最新 40 則，避免資料無限膨脹。

---

## 更新規則提醒（全服角色名稱唯一性）

> [!IMPORTANT]
> 本次更新已在 `firestore.rules` 新增 `usernames/{nameKey}` 集合規則（確保全服角色不撞名、刪除槽位時自動釋放名稱）。請到 Firebase Console → **Firestore Database → Rules**，貼上專案最新 `firestore.rules` 並點擊 **Publish（發佈）** 才會生效。

