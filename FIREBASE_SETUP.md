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

## 步驟三：啟用 Cloud Firestore（3 槽位雲端備份、共用倉庫、全服排行榜與公會系統）

1. 在左側選單點選 **Build → Firestore Database**，按 **Create database**。
2. 地區建議選擇 **`asia-east1`（台灣）** 或 **`asia-southeast1`（新加坡）**，以 **Production mode** 建立。
3. 進入 **Rules（規則）** 分頁，將專案根目錄的 **`firestore.rules`** 內容完整貼上並點擊 **Publish（發布）**（**⚠ 第 7 階段已新增 `guilds/{guildId}` 與 `guilds/{guildId}/vault/{docId}` 公會與 24 格公會倉庫規則，若先前已建立過 Firestore，請務必重新貼上發佈最新版 `firestore.rules`！**）：
   - `users/{userId}` 與 `users/{userId}/shared_stash/{docId}`：僅本人可讀寫（3 角色槽位雲端備份、所屬公會索引與 24 格帳號共用倉庫）。
   - `leaderboards/{boardId}/entries/{uid}`：已登入可瀏覽三榜，僅本人可提交個人最佳紀錄。
   - `guilds/{guildId}`：已登入可瀏覽公會列表；依角色職位（會長／副會長／成員／非成員）分層驗證設定修改、捐獻、加入與解散權限。
   - `guilds/{guildId}/vault/{docId}`：僅該公會成員可讀寫（前端全程以 Firestore Transaction 防止裝備複製）。

---

## 步驟四：啟用 Realtime Database（多人同圖、4 人即時組隊、組隊魔塔、公會頻道與即時聊天室）

1. 在左側選單點選 **Build → Realtime Database**，按 **Create Database**。
2. **重要 — 選擇地區**：建議選擇 **`Singapore (asia-southeast1)`**（亞洲延遲最低，遊玩手感最流暢）。
3. 初始安全規則可先選 **Start in locked mode**，建立完成後複製頂部的資料庫網址，例如：
   ```text
   https://<your-project-id>-default-rtdb.asia-southeast1.firebasedatabase.app
   ```
4. 切換至 Realtime Database 的 **Rules（規則）** 分頁，將專案根目錄的 **`database.rules.json`** 內容完整貼上並點擊 **Publish（發布）**（**⚠ 第 7 階段已新增 `guild_chats/$guildId` 公會持久聊天頻道規則，若先前已發佈過舊規則，請務必重新貼上發佈最新版 `database.rules.json`！**）：
   - 僅允許已登入玩家（`auth != null`）存取 `rooms/`（含野外地圖與 `rooms/tower_{partyId}` 組隊魔塔）、`parties/`（隊伍與隊伍聊天室）、`party_codes/`（4 碼組隊碼查詢）與 `guild_chats/`（公會跨地圖持久聊天頻道，保留最新 40 則）。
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
4. 進入主選單頂部的 **「帳號登入／註冊」** 註冊帳號並登入，邀請朋友開啟同一網址登入各自帳號，即可在「晨光鎮」、「霜風雪原」與「熔岩深淵」中即時同圖組隊討伐魔王、創立公會並共用 24 格公會倉庫！

---

## 免費額度（Spark Plan）優化說明

本專案已針對 Firebase Spark 免費方案進行多項省流量優化：
- **玩家座標 100ms 節流＋髒值比對**：角色靜止不動時不重複寫入資料庫。
- **Host 怪物同步 150ms 節流**：僅回傳數值或位移有變動的怪物狀態。
- **斷線自動清理（`onDisconnect().remove()`）**：關閉瀏覽器或切換地圖時自動移除節點，不留殘影。
- **公會與排行榜快取**：排行榜與公會列表 60 秒快取、公會倉庫 45 秒快取（均附手動「重新整理」按鈕），避免重複讀取消耗額度。
- **聊天室自動裁切**：世界／隊伍聊天室保留最新 30 則、公會聊天室保留最新 40 則，避免資料無限膨脹。
