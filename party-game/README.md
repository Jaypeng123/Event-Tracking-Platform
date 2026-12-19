# 光訊派對（Party Game）

手機網頁派對遊戲，繁體中文介面，2～15 人同房。三款遊戲共用同一套房間、倒數、計分與結果流程：

| 遊戲 | 玩法 | 道具 |
| --- | --- | --- |
| 光標對戰 | 後鏡頭辨識別人胸前的徽章，點光圈標記 +1 | 印出的 15 枚徽章（`/print/badges`） |
| 能量據點 | 每 15 秒換一個目標據點，看到正確卡片後按住能量球 1 秒捕捉 | 印出的 A／B／C 三張據點卡（`/print/cards`） |
| 360° 訊號解碼 | 拖曳或開啟體感轉動 3D 房間，依私人線索找出 3 格符號 | 不需道具 |

技術：Next.js 16（App Router）＋ TypeScript，部署在 Vercel；Supabase Postgres ＋ Realtime（private channel）＋ 匿名登入；Three.js；js-aruco2（ArUco MIP 36h12）在 Web Worker 中辨識標記，影像完全不離開手機。

> 本資料夾是獨立的 Next.js 專案，與 repo 根目錄的埋點規劃工具互不相依。

## 架構重點

- **伺服器為準**：所有規則（分隊、準備、開局條件、計分、冷卻、保護、波次、解碼提交、交接、結算）都寫在 Postgres 函式裡（`supabase/migrations`）。前端只呼叫 RPC，不能直接讀寫資料表。
- **權限**：遊戲資料表放在不對外的 `party` schema，開啟 RLS 且撤銷所有權限；`public` 只暴露 `security definer` RPC，且只授權給已登入（匿名）使用者。答案、線索、卡片順序只在伺服器；每位玩家只收到自己的線索。
- **同步**：每次狀態變更都會遞增 `rooms.version`，並透過 `realtime.send` 只對房間成員的 private topic `room:<id>` 廣播「已確認的事件」。前端收到後抓版本化快照（只接受較新版本），並有心跳偵測版本落差的輪詢備援。
- **時間**：倒數 3 秒、開始與結束時間（`startsAt`/`endsAt`）都由伺服器決定；前端以多次 RTT 取樣估算時鐘差。任何在線玩家都會在時間邊界呼叫冪等的 `tick`，所以房主離線也能結算。
- **冪等**：每個遊戲操作都帶 `actionId`，`(round_id, member_id, action_id)` 唯一；網路重送不會重複計分。
- **速率限制**：房號嘗試（每帳號 10 分鐘 10 次失敗、每 IP 60 次）、續玩碼、建房（每小時 20 次）、遊戲操作（每秒 8 次）。
- **清理**：閒置 2 小時的房間在建房時與每日排程（`/api/cron/cleanup`）清除，進行中的回合不會被刪。

## 本機開發

需求：Node 20+、Docker（給 Supabase CLI）。

```bash
cd party-game
npm install
npx supabase start          # 啟動本機 Supabase（第一次會下載映像檔）
npx supabase db reset       # 套用 migrations 與解碼卡片資料
cp .env.example .env.local  # 填入 supabase start 印出的 API URL 與 anon key
npm run dev                 # http://localhost:3000
```

手機實機測試需要 HTTPS 才能開相機（`localhost` 以外）：可用 `npm run dev -- --experimental-https`，或直接部署到 Vercel Preview。

### 測試模式（不用實體道具）

`.env.local` 設 `NEXT_PUBLIC_TEST_MODE=1` 後，所有相機畫面會換成「模擬標記」面板，點按鈕就等於鏡頭看到該徽章或卡片，可以用多個瀏覽器分頁快速走完三款遊戲。**正式環境不要開。**

### 測試

```bash
npm run lint && npm run typecheck
npm test            # 單元測試：標記可辨識、鏡頭座標換算等
npm run test:db     # 資料庫規則測試（需 supabase start；會改動本機資料庫時鐘偏移）
npm run test:e2e    # Playwright：測試模式流程 + 正式建置搭配 Chromium 假鏡頭辨識徽章 #3
```

`test:e2e` 會建置兩份（`.next-test` 測試模式、`.next` 正式），分別在 3100、3200 埠啟動；需要 `ffmpeg` 產生假鏡頭影片。

## 部署到 Vercel ＋ Supabase

1. **Supabase**：建立專案後
   - 套用資料庫：`npx supabase link --project-ref <ref>`，再 `npx supabase db push`（會依序執行 `supabase/migrations/*.sql`）。
   - Authentication → Sign In / Providers：**開啟 Anonymous sign-ins**。
   - Authentication → Rate Limits：把 *anonymous sign-ins* 調高（預設每小時每 IP 30 次；同一個 Wi‑Fi 15 人一起加入會共用 IP）。
   - 建議開啟 CAPTCHA 或 Cloudflare Turnstile 以防濫用匿名帳號（目前程式未整合）。
   - Realtime 設定：確認允許 private channels（本專案用 `realtime.messages` 的 RLS 控制誰能收房間事件）。
2. **Vercel**：Import 這個 GitHub repo，**Root Directory 設為 `party-game`**，Framework 自動偵測 Next.js。
3. **環境變數**（Vercel → Settings → Environment Variables）：

   | 變數 | 說明 |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase 專案 URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon 或 publishable key（公開） |
   | `SUPABASE_SERVICE_ROLE_KEY` | 只給 `/api/cron/cleanup` 使用，**不要**加 `NEXT_PUBLIC_` |
   | `CRON_SECRET` | 任意長隨機字串，Vercel Cron 會自動帶 `Authorization: Bearer` |
   | `NEXT_PUBLIC_TEST_MODE` | 正式環境 `0`；Preview 想用模擬標記可設 `1` |

4. `vercel.json` 已設定每日一次的清理排程（Hobby 方案只允許每日）。建房時也會順便清理，所以排程只是補強。

## 道具與資料

- `/print/badges`：15 枚徽章（A4 兩欄，每枚標記 6 公分），每枚有號碼與 ArUco 標記；房主在大廳指派每位出賽者一個號碼。`?show=3` 可在另一支手機全螢幕顯示單一徽章當臨時道具。
- `/print/cards`：據點卡 A、B、C（每張卡一頁），貼在場地三個不同位置。
- 印刷建議：100% 比例、不要縮放；白邊要留著，霧面紙比亮面好辨識。
- 解碼卡片資料：`data/decode-cards.json`（8 張場景，每局隨機抽 3 張）。修改後執行 `npm run seed:cards` 重新產生 `supabase/migrations/20261219000004_decode_cards.sql`，再 `db reset`／`db push`。每張卡的 `answer` 是 3 個符號，`clues` 是 3 條線索，分隊時依加入順序分給隊員。

## 目錄

```
app/            路由：首頁、/r/[code] 房間、/resume 續玩碼、/print/*、/api/cron/cleanup
components/     大廳、裝置檢查、相機、HUD、三款遊戲、結果頁
lib/            Supabase 用戶端、RPC 包裝、房間同步 hook、錯誤訊息、標記與符號
lib/vision/     標記辨識 Worker 與座標換算
supabase/       config 與 migrations（schema、規則函式、RPC、卡片資料）
tests/unit      單元測試    tests/db  資料庫規則測試    tests/e2e  Playwright
```
