# Stock Media

Vue 3 + Quasar 2 + Vite。三個功能：YouTube 股市影片摘要、美股大盤總體概況，以及財經新聞。
登入走 Firebase Authentication（Google 帳號 / Email 密碼），
影片摘要走 Firebase Functions 串 OpenAI（`functions/`，詳見下面那節）。

## 開發

```bash
npm install
npm run dev      # http://localhost:9000
npm run build    # 輸出到 dist/
npm run preview
```

摘要後端要另外跑：

```bash
cd functions && npm install
firebase emulators:start --only functions   # 127.0.0.1:5001
```

再把 `.env.local` 的 `VITE_FUNCTIONS_EMULATOR` 設成 `true`，前端就會打本機 emulator
而不是雲端（改完要重啟 dev server）。

預設是 **mock 模式**（假資料），不需要後端就能跑起整個前端流程。
接好後端後到「設定」頁把 Mock 模式關掉。Mock 模式只影響影片摘要，
大盤資料的來源另外看下面的 Alpaca 說明。

## 登入（Firebase Authentication）

兩種登入方式：**Google 帳號**與 **Email/密碼**。

**登入不是進站的門檻。** 每一頁不登入都進得去（路由表上沒有 `requiresAuth`，
也沒有 router 守衛），要登入是按 header 右上角那顆按鈕，跳出
`components/AuthDialog.vue` 這個彈窗 —— 登入完就關窗留在原地，不換頁。
已登入時同一個位置變成頭像與帳號選單（設定 / 登出）。

```bash
cp .env.example .env.local   # 填入 Firebase 專案設定後重啟 dev server
```

Firebase Console 那邊要做三件事：

1. **Authentication → Sign-in method**：把 **Google** 與 **Email/Password** 兩個 provider 啟用。
   只啟用一邊的話另一邊會收到 `auth/operation-not-allowed`。
2. **Authentication → Settings → Authorized domains**：加上要跑的網域。
   `localhost` 預設就在裡面，正式站的網域要自己加，不然 Google 登入會噴
   `auth/unauthorized-domain`。
3. **專案設定 → 你的應用程式 → SDK 設定與配置**：把那四個值抄進 `.env.local`。

`VITE_FIREBASE_*` **不是密鑰**。Firebase 的 web config 本來就會出現在前端 bundle 裡，
官方文件也明說可以公開；真正的門檻是上面第 2 點的授權網域與各服務的 security rules。
放進 `.env` 只是為了讓 dev / prod 指到不同專案。

**沒設定的話登入功能不啟用**，其他頁照跑（跟 Alpaca 沒填金鑰就顯示示範資料同一個做法）。
登入按鈕還是在，按了彈窗會列出缺哪幾個環境變數。

### 幾個容易踩到的點

- **`ready` 這個 flag**：重整之後 Firebase 要先去 IndexedDB 撈 refresh token 才知道
  有沒有登入，這段時間 `user` 是 `null` 但**不代表未登入**。所以 header 右上角在
  `ready` 之前**兩顆都不畫**（留一個等寬佔位），不然已登入的人每次重整都會看到
  「登入按鈕 → 頭像」閃一下。`init()` 在 `main.js` 就先踢出去跑，但**不 await**
  —— 登入狀態拿不到不該擋住整個 app 的首次繪製。
- **`q-page` 只能用在 `MainLayout` 底下**。QPage 找不到 QLayout 祖先會直接丟
  `QPage needs to be a deep child of QLayout` 然後**整頁空白**（不是降級渲染）。
  `NotFoundPage.vue` 的路由在 layout 外面，所以它的根元素是 `div` 不是 `q-page`。
- **登入狀態不自己存 localStorage**。SDK 已經把 token 放在 IndexedDB 並自己續期，
  再存一份只會有兩份真相，過期的那份還會騙人。同一個 `onAuthStateChanged` 也順便
  處理其他分頁登出的同步。
- **錯誤訊息自己對一份中文**（`services/firebase.js` 的 `MESSAGES`）。
  Firebase 的原文是開發者導向的英文，直接顯示使用者看不懂；
  對不到的 code 會把 code 本身印出來，不然回報問題時只有「登入失敗」查不到東西。
- **「帳號不存在」與「密碼錯」是同一個錯誤**：新版 Firebase 預設開
  email enumeration protection，兩者都回 `auth/invalid-credential`，
  所以訊息只能寫「Email 或密碼不正確」。同理，重設密碼信對沒註冊過的 Email
  也會「成功」，所以 UI 的文案是「如果這個 Email 有註冊過就會收到」而不是「已寄出」。
- **popup 被封鎖時退回整頁跳轉**（`signInWithRedirect`），那條路的錯誤要在
  `init()` 的 `getRedirectResult` 收。使用者自己關掉視窗不算封鎖，不會退回跳轉。
- Google 頭像要帶 `referrerpolicy="no-referrer"`，`googleusercontent` 帶 referrer 時會回 403；
  載不出來就退回文字縮寫。
- **關窗要把表單清空**（`AuthDialog` 的 `onHide`），密碼尤其不能留在記憶體裡等下次打開。
  彈窗在 `auth.pending` 時是 `persistent` 的：請求已經送出去了，這時候關掉只會讓人
  以為沒登入成功。
- 「登入成功就關窗」是 watch `isLoggedIn` 而不是寫在 submit 之後 —— 另一個分頁登入時
  `onAuthStateChanged` 會同步過來，那時候這邊的彈窗也該自己收掉。

## 總體概況（Alpaca）

「總體概況」頁顯示四大美股指數的報價與**歷史 K 線**。到「設定」頁貼上
[alpaca.markets](https://alpaca.markets) 的 **API Key ID + Secret**（免費的 Basic 方案就夠）
即可，沒填齊的話顯示示範資料。Paper Trading 面板產生的金鑰就能用，行情資料紙上與實盤共用。

指數本身 Alpaca 沒有（`^GSPC` 這種代號在它的 API 裡不存在，付費方案也一樣），
所以用追蹤同一指數的 ETF 當代理：
`SPY`（標普 500）、`QQQ`（納斯達克 100）、`DIA`（道瓊工業）、`IWM`（羅素 2000）。
漲跌幅基本一致，但**點數對不上**（SPY ≈ 標普 / 10），所以 UI 上顯示的是 ETF 價格，不是指數點數。

### 這一頁只做歷史 K 線

刻意收斂過的範圍：**沒有即時串流、沒有分 K**。頁面只有兩塊資料。

| | 畫什麼 | 資料來源 | 更新方式 |
|---|---|---|---|
| **K 線圖** | 日K／週K／月K 的開高低收 | `GET /v2/stocks/bars` | 換週期時重抓；輪詢時最後一根會更新 |
| **報價**（hero 與卡片數字） | 現價、當日高低、對前收的漲跌 | `GET /v2/stocks/snapshots` | REST 輪詢（預設關閉，設定頁可開） |

週期就是 K 線圖標題列的那三個按鈕，每個週期有自己的預設回溯長度：

| 按鈕 | `timeframe` | 往回抓 | 根數 |
|---|---|---|---|
| 日K | `1Day` | 6 個月 | ~126 |
| 週K | `1Week` | 3 年 | ~156 |
| 月K | `1Month` | 10 年 | ~120 |

月 K 的 10 年剛好貼著免費方案「歷史資料從 2016 年起」的邊界。
資料是整段抓回來的，圖上初次只顯示最近一段（見下面的圖表章節），其餘往左拖就看得到。

### K 線走 SIP，報價走 IEX

**這是這一頁最重要的一個決定。** IEX 只涵蓋全市場約 2~3% 的成交量，
所以 IEX 的日 K「開高低」不是真正的開盤與最高最低 —— 影線偏短、開盤價不是官方開盤。
畫收盤折線時誤差很小，畫 K 線就不能用。

而免費方案的限制**不是「不能用 SIP」，是「不能查最近 15 分鐘的 SIP」**：

> for historical queries, the `end` parameter must be at least 15 minutes old
> to query **SIP** data without a subscription
> —— Alpaca Market Data FAQ

（`alpaca.markets/data` 的方案表寫「15-minute delay via API」、docs 寫
「historical data limitation: latest 15 minutes」，看起來像 REST 一律延遲，
但實際限制就只有上面那一條。）

所以 `services/alpaca.js` 的 `fetchSeries` 是一個**三級降級階梯**，由好到差試：

| 級 | 請求 | 誰會過 |
|---|---|---|
| `sip` | `feed=sip`，不帶 `end` | 付費方案 → 最後一根即時 |
| `sip-delayed` | `feed=sip` + `end = now - 16min` | **免費方案** → 開高低是真的，最後一根慢 15 分鐘 |
| `iex` | `feed=iex` | 連 SIP 歷史都沒權限時的後備 |

- 多留 1 分鐘（16 而不是 15）是免得剛好卡在邊界。
- **只有 403 `subscription does not permit…` 才降級**；金鑰錯、參數錯、斷線都直接往上丟
  —— 不然會把「金鑰打錯」偽裝成「資料很粗」。
- 降到哪一級會**記在 module 變數裡**，之後的輪詢直接從那一級開始，
  不用每次都白打前面必失敗的請求（免費帳號第一次會多花 1 次額度，之後就沒有）。
  換金鑰／換 feed／切代理時 `reloadForAuthChange()` 會把它歸零重試（方案升級了才吃得到 `sip`）。
- 實際用到哪一級會顯示在圖表標題列的 pill（`SIP` / `SIP（延遲 15 分）` / `IEX`），
  **退到 `IEX` 時另外跳 banner** 說明開高低會失真 —— 這種事不該悄悄發生。

報價則走**使用者在設定頁選的 feed**（預設 `iex`）。報價要的是「現在多少錢」，
延遲 15 分鐘的 SIP 反而更差；SIP 的*即時*報價要付費方案，免費方案選了會收到 subscription 403。

### 用到的端點

| 端點 | 用途 |
|---|---|
| `GET /v2/stocks/bars` | K 線的開高低收 |
| `GET /v2/stocks/snapshots` | 報價。一次拿到最新成交、當日 K、前一日 K，所以現價／當日高低／前收都在同一次請求裡 |
| `GET /v2/clock`（trading API） | 盤中狀態 |
| `GET /v1beta1/news` | 財經新聞（見下面「財經新聞」一節） |

前兩個都吃 `symbols=SPY,QQQ,DIA,IWM`，四個代號合起來算一次請求，
所以一次更新只花 **3 次**額度（免費方案 200 次／分）。

`limit` 開到 10000，而最大的一次請求是週 K 三年 × 4 檔 ≈ 624 根，所以分頁永遠不會觸發。

`/v2/clock` 在 **trading API**（`api.alpaca.markets` / `paper-api.alpaca.markets`）上，
紙上與實盤是不同網域，選錯會 403；它算不算在那 200 次／分裡文件沒寫清楚
（一次更新只打 1 次，所以不影響）。抓不到時會退回用 `utils/marketSession.js`
自己算的美東交易時段推算（不認假日，標籤上的 tooltip 會說明）。

### 免費方案（Basic）的額度與限制

| 項目 | Basic（免費） | 這個頁面實際用掉 |
|---|---|---|
| 行情 REST | **200 次／分** | 一次更新 **3 次**（60 秒間隔＝ 3 次／分，1.5%） |
| 歷史資料（SIP） | **不能查最近 15 分鐘** | 月 K 回溯 10 年，右界收在 16 分鐘前 |
| 歷史資料回溯 | **2016 年至今** | 最長用到 10 年（月 K） |
| 即時 feed | **只有 IEX** | 報價走 IEX |

額度非常寬鬆，四個代號能合併成一次請求是主要原因。

> **授權**：行情資料的再散布（把資料公開展示給第三方）有授權限制，
> 跟「額度夠不夠」是兩件事。要對外上線前先確認 Alpaca 的市場資料條款。

### 金鑰放哪裡

| 設定 | 行為 | 適用 |
|---|---|---|
| 關閉「透過後端代理」 | 瀏覽器直接打 Alpaca，金鑰帶在 `APCA-API-*` 請求標頭 | 本機開發最快 |
| 開啟「透過後端代理」 | 改打 `/api/alpaca/*`，金鑰留在後端 | 正式環境 |

直連可行是因為 `data.alpaca.markets` 與 `paper-api.alpaca.markets` 都回
`Access-Control-Allow-Origin: *`，而且 `Access-Control-Allow-Headers` 裡就有
`Apca-Api-Key-Id, Apca-Api-Secret-Key`。代價是金鑰會出現在瀏覽器的請求裡。

走代理時後端把路徑原樣轉出去並補上兩個標頭，data 與 trading 分成兩個前綴：

```
GET  /api/alpaca/data/v2/stocks/bars?symbols=SPY&timeframe=1Day&feed=sip
  -> https://data.alpaca.markets/v2/stocks/bars?…
GET  /api/alpaca/trading/v2/clock
  -> https://paper-api.alpaca.markets/v2/clock
     （兩者都補上 APCA-API-KEY-ID / APCA-API-SECRET-KEY）
```

## 財經新聞（Alpaca）

「財經新聞」頁走 `GET /v1beta1/news`（`data.alpaca.markets`），供稿來源是 Benzinga 等，
用的是**同一組金鑰**，不必另外設定；沒填金鑰時一樣顯示示範資料。

新聞跟行情不同，**沒有 feed 的概念**，也沒有「不能查最近 15 分鐘」那種限制，
免費方案拿到的就是最新的。

| 參數 | 這裡怎麼帶 | 為什麼 |
|---|---|---|
| `symbols` | 主題那一組代號，或使用者自己填的 | Alpaca 沒有分類參數，「主題」就是自己挑一組代號 |
| `limit` | `50`（API 上限） | 抓滿一頁，省請求數 |
| `sort` | `desc` | 由新到舊 |
| `include_content` | `false` | 內文是整篇 HTML，列表用不到；要看全文就開原文連結 |
| `exclude_contentless` | `true` | 只有標題沒有內文的（多半是自動發稿）在列表上是空的一列 |
| `page_token` | 「載入更多」時帶上一次的 `next_page_token` | 往更舊的方向接一頁 |

四個主題（`services/news.js` 的 `NEWS_TOPICS`）都只是一組代號：
全部市場（不帶 `symbols`）、大盤 ETF、權值股、利率與原物料。
自訂代號填了就蓋掉主題，最多 10 個。

**關鍵字是前端篩的**：Alpaca 沒有全文搜尋參數，所以搜尋只會篩「已經載入的那幾則」，
UI 上把 `符合 N / 共 M 則` 兩個數字都寫出來，避免誤會成搜了全部歷史。

自動更新沿用設定頁的「自動更新」開關，但間隔固定 **5 分鐘**（新聞不像報價會一直跳）。

### 兩層快取

| | 放哪 | 存什麼 | 活多久 | 作用 |
|---|---|---|---|---|
| `memo` | 記憶體（`stores/news.js`） | 整份列表 + 翻頁游標 | 這個分頁的生命週期 | 兩分鐘內**不重打** |
| `localStorage` | `stock-media:news` | 只有第一頁，一組條件一份、最多 6 份 | 2 小時 | 重整後不閃骨架 |

新鮮窗 2 分鐘（`FRESH_MS`）只認 `memo`：切到別頁再切回來、主題按來按去都不會重打 API，
連翻到第幾頁都留著。使用者自己按重新整理一律強制重抓（`load()` 的 `force` 預設 = 「不是背景更新」）。

`localStorage` 那層**不**參與新鮮窗，因為它沒有游標——跳過重抓的話「載入更多」會消失、
畫面會變成「已經到最後一則」，那是錯的。所以重整後一定會抓一次，
在那之前畫面上會標示「這是快取」。

換金鑰或切換代理時 `memo` 整個清掉並強制重抓，不然會停在示範資料或上一組金鑰的結果。

走後端代理時路徑一樣是原樣轉出去：

```
GET /api/alpaca/data/v1beta1/news?symbols=SPY,QQQ&limit=50&sort=desc
  -> https://data.alpaca.markets/v1beta1/news?…
```

## 目錄結構

```
src/
├── main.js                     # app 進入點，註冊 Quasar / Pinia / Router，踢 auth.init()
├── App.vue
├── css/
│   ├── quasar.variables.sass   # Quasar 主題色
│   └── app.sass                # 全站自訂樣式 + --chart-* 設計 token
├── router/
│   ├── index.js                # 只有 router，沒有守衛
│   └── routes.js               # 路由表
├── layouts/
│   └── MainLayout.vue          # header + drawer + 深色模式 + 登入按鈕／帳號選單
├── pages/
│   ├── SummaryPage.vue         # 貼連結 → 產生摘要
│   ├── MarketPage.vue          # 總體概況：報價卡 + K 線圖 + 數值表
│   ├── NewsPage.vue            # 財經新聞：主題／代號篩選 + 列表 + 載入更多
│   ├── HistoryPage.vue         # localStorage 摘要紀錄
│   ├── SettingsPage.vue        # mock 模式 / Alpaca / 語言 / 摘要風格
│   └── NotFoundPage.vue
├── components/
│   ├── AuthDialog.vue          # 登入彈窗：Google / Email 登入、註冊、重設密碼
│   ├── SummaryCard.vue         # 摘要卡片（縮圖、重點、複製）
│   ├── MarketCandles.vue       # K 線圖：Lightweight Charts 的包裝
│   └── MarketChart.vue         # 舊的手寫 SVG 圖，目前沒有人 import（留作參考）
├── stores/                     # Pinia（setup store 寫法）
│   ├── auth.js                 # 登入狀態、ready flag、Google／帳密登入註冊、登出
│   ├── summary.js              # 輸入、loading、current、history
│   ├── market.js               # 報價、K 線、週期切換、輪詢
│   ├── news.js                 # 新聞列表、主題／代號條件、翻頁、快取
│   └── settings.js             # 偏好設定，持久化到 localStorage
├── services/
│   ├── firebase.js             # Firebase 初始化、Google provider、Functions instance、錯誤訊息中文化
│   ├── http.js                 # axios instance，baseURL = /api（給之後的 Alpaca 代理用）
│   ├── youtube.js              # videoId 解析、呼叫 callable summarize、mock 實作
│   ├── alpaca.js               # 代號/週期設定、feed 降級階梯、bars 與 snapshots、mock 產生器
│   └── news.js                 # /v1beta1/news：主題定義、欄位整理、mock 產生器（共用 alpaca.js 的 request）
└── utils/
    ├── format.js               # 價格、漲跌、時間軸的顯示格式
    └── marketSession.js        # 美東交易時段（Intl 取牆上時間，含日光節約）
```

摘要後端（獨立的 npm 專案，自己的 `package.json`）：

```
functions/
├── index.js                    # callable summarize：驗身分 → 影片 → 字幕 → OpenAI → 回傳
├── .env                        # 非密鑰參數（模型、是否要登入、字幕模式），要進版控
├── .secret.local               # 本機 emulator 用的金鑰，不進版控
└── lib/
    ├── youtube.js              # 影片資訊（watch 頁面解 ytInitialPlayerResponse）
    ├── transcript.js           # 字幕（Supadata，含非同步 job 輪詢）
    ├── summarize.js            # OpenAI：prompt、json_schema、長影片 map-reduce
    └── cache.js                # 記憶體快取（videoId + 語言 + 風格 + 模型）
```

## 圖表 `MarketCandles.vue`

畫圖交給 [TradingView Lightweight Charts](https://tradingview.github.io/lightweight-charts/)
（v5，`addSeries(CandlestickSeries, …)`）。縮放、拖曳、十字線、價格軸都是套件給的，
這個元件只負責四件事：

**1. 資料轉換** —— `{ t: ms, o, h, l, c }` → 套件要的 `{ time: 秒, open, high, low, close }`。
順序與時間唯一性是**硬要求**（重複或亂序會讓 `setData` 丟 assertion），所以轉換時一律
去重 + 排序，不預設上游給的是乾淨的。

**2. 設計 token** —— 顏色不寫死，從 `app.sass` 的 CSS 變數讀
（`--chart-up` / `--chart-down` / `--chart-grid` / `--chart-axis` / `--bg-surface`），
套件只吃字串所以每次主題變動都要重讀再 `applyOptions`；
深色模式是 Quasar 的 body class 在切，所以 watch `$q.dark.isActive`。

**漲＝空心（實體填 surface 色，只看到框）、跌＝實心。** 顏色是輔助，實心／空心才是主要區分
—— 紅綠對色弱使用者分辨不出來。套件沒有「空心」選項，做法是把 `upColor` 設成表面色、
`borderUpColor` 設成上漲色。

**3. 時間標籤** —— 套件預設用 UTC 顯示，所以自己格式化成 zh-TW 的本地時間。

- x 軸用套件給的 `tickMarkType`（年／月／日／時）**分層標**：年份那格標 `2023`、
  月那格標 `8月`、日那格標 `15`。不照層級標的話多年跨度會出現「23/8」這種
  分不出年月日的標籤（這也是 TradingView 自己的標法）。
- 游標讀數看的是**週期**而不是整段跨度：月 K 唸「2016年9月」、日K／週K 唸「2026/2/7」。
  一根月 K 講的是某個月，跨度是十年這件事不該影響它怎麼唸。

**4. 初始縮放** —— 不用 `fitContent()` 把整段硬塞進一個畫面。
日 K 半年有 ~126 根，在 1080px 的版面上硬塞是一根 7.8px，實體會細到看不出空心／實心。
所以一根 K 至少給 `MIN_BAR_PX = 12`：塞得下就 `fitContent`，塞不下就
`barSpacing = 12` + `scrollToRealTime()`，顯示最近一段、其餘往左拖。

輪詢時**不會**把縮放拉回預設 —— 用「第一根的時間」判斷是不是同一條序列，
同一條（輪詢、或同週期換代號）就保住使用者現在的視窗，換了週期才重新框。

### 無障礙

canvas 圖不像 SVG 能逐點聚焦，所以：

- 圖本身只給 `role="img"` + 一段摘要（範圍、根數）。
- **逐根的數值靠「看數值」表格**（時間／開／高／低／收／漲跌），與圖是同一份資料。
  每個數字都有不必靠 hover 的讀法。
- 游標讀數（開高低收 + 對前一根收盤的漲跌）釘在圖的左上角，不跟著游標跑
  —— 十字線已經負責指位了。
- 漲跌顏色一定搭配箭頭圖示與正負號。

> Lightweight Charts 是 Apache-2.0，圖右下角的 TradingView logo 是它要求的標示，
> 目前保留（`layout.attributionLogo` 預設 `true`）。要關掉的話請在別處補上標示。

## 影片摘要後端（Firebase Functions + OpenAI）

程式碼在 `functions/`，一個 callable function：

```
summarize (asia-east1, Node 22)
  request  { videoId, language, style }
  response {
    videoId, title, channel, publishedAt, duration,
    summary: string, bullets: string[], tickers: string[],
    source: 'transcript' | 'metadata',   // 沒字幕時是 metadata，卡片上會標出來
    transcriptSource, transcriptLang, isAutoCaption, model, usage, cached?
  }
```

流程：**影片資訊（YouTube）→ 字幕（Supadata）→ OpenAI → 前端 `SummaryCard` 的形狀**。

### 為什麼是 callable 不是 `POST /api/summarize`

Firebase SDK 會自動帶 ID token，後端 `request.auth` 直接拿得到已驗證的使用者
（不用自己接 Admin SDK 驗 token），CORS 也由 callable 協定自己處理。
代價是**這條路不經過 `vite.config.js` 的 `/api` proxy**，本機要嘛連 emulator，
要嘛直接打雲端的 function；也不能用 curl 隨手打（要照 callable 的 `{ "data": {…} }` 格式）。

前端 region 寫在 `src/services/firebase.js` 的 `FUNCTIONS_REGION`，
必須跟 `functions/index.js` 的 `setGlobalOptions({ region })` 一致，
不然 SDK 會去打 `us-central1` 然後回一個很難懂的 404。

### 字幕為什麼要靠第三方 API

YouTube 從 2025 起在字幕上加了 **PO token**（proof-of-origin，播放器 JS 即時算出來的）：

| 路徑 | 結果 |
| --- | --- |
| caption track 的 `timedtext` baseUrl | HTTP **200 但 body 是空的** |
| `youtubei/v1/get_transcript` | `400 FAILED_PRECONDITION` |
| InnerTube 的 IOS / ANDROID client | `400 FAILED_PRECONDITION`（要 app attestation） |
| 官方 YouTube Data API `captions.download` | 403，只有影片擁有者的 OAuth token 能下載 |

帶 cookie、帶 `visitorData`、換 IP 都試過，沒有用。所以字幕外包給
[Supadata](https://docs.supadata.ai/get-transcript)（`functions/lib/transcript.js`）：
免費 100 支/月，之後 $17 / 3000 支。**沒設這把金鑰功能也不會掛**，
只是會退回「只根據標題與影片說明」的降級模式，並且在摘要卡片上明講。

影片的標題／頻道／長度／說明還是自己抓（`functions/lib/youtube.js`，
解 watch 頁面裡的 `ytInitialPlayerResponse`），這部分不需要金鑰。

### 部署

```bash
# 1. 兩把金鑰進 Secret Manager（不是 .env）
firebase functions:secrets:set OPENAI_API_KEY
firebase functions:secrets:set SUPADATA_API_KEY

# 2. 部署
firebase deploy --only functions
```

非密鑰的設定在 `functions/.env`（**這個檔要進版控**，不然每次 deploy 都會停下來問）：

| 參數 | 預設 | 說明 |
| --- | --- | --- |
| `OPENAI_MODEL` | `gpt-5.4-mini` | 要更好的中文語感可換 `gpt-5.5` |
| `SUMMARY_REQUIRE_AUTH` | `true` | 只有登入者能呼叫。改 `false` 等於誰都能花你的 OpenAI 額度 |
| `SUPADATA_MODE` | `native` | `auto` 會在沒字幕時叫 Whisper 轉寫，**每分鐘 2 credits** |

本機 emulator 讀 `functions/.secret.local`（已 gitignore）：

```
OPENAI_API_KEY=sk-...
SUPADATA_API_KEY=...
```

### 實作上的幾個決定

- **Structured Outputs**（`json_schema` + `strict`）而不是「請你回 JSON」再自己 parse
  —— 格式由 API 端保證，省掉解析失敗的重試。
- **長影片走 map-reduce**（`functions/lib/summarize.js`）：字幕超過 3 萬字就切段各自摘要
  再合併。一次全塞進去雖然放得下，但模型只會記得頭尾，重跑一次還很貴。
- **快取是記憶體的**（`functions/lib/cache.js`），一個 instance 一份、6 小時。
  擋得住「按錯又按一次」，擋不了跨 instance；要真的共用得換 Firestore。
- **速率限制也是記憶體的**：每人每小時 20 次，同樣只在單一 instance 內有效。
  認真控成本請去 OpenAI 後台設 usage limit。
- 摘要的 prompt 要求「講者的看法要標成看法」「不要給投資建議」，
  自動字幕還會額外提醒模型專有名詞可能有錯字。

## 待辦

- [x] 摘要後端（`functions/` 的 callable `summarize`：YouTube → Supadata → OpenAI）
- [x] 影片沒有字幕時的處理（退回標題＋說明，卡片上標明來源）
- [x] 長影片分段摘要（map-reduce）
- [x] 後端驗 Firebase ID token（改用 callable，`request.auth` 就是驗過的身分）
- [ ] 摘要裡的時間戳做成可點的 `?t=` 連結（字幕已經帶時間戳進 prompt 了）
- [ ] 快取搬到 Firestore（現在是單一 instance 的記憶體，冷啟動就沒了）
- [ ] 摘要紀錄改存後端（目前只在瀏覽器 localStorage）
- [ ] **摘要紀錄與設定還沒綁帳號**：現在存的是「這台瀏覽器」的資料，
      同一台機器換人登入會看到上一個人的紀錄。要嘛 localStorage 的 key 加上 uid，
      要嘛跟著上面那條一起搬到後端（後者才管得住多裝置）
- [ ] 後端 `/api/alpaca/*` 代理（把 Alpaca 金鑰從前端移走，data / trading 兩個前綴）
- [ ] 盤中狀態改用 `/v2/calendar` 認假日（現在的後備推算不認假日）
- [ ] 評估 `adjustment=all`：現在是 `split`（只調整分割），月 K 拉十年的話
      股息會讓走勢看起來比總報酬低約 15~20%
- [ ] 往左拖到底時載入更早的資料（現在是一次抓固定長度，拖到頭就沒有了）
- [ ] 把摘要提到的個股跟大盤 K 線放在一起看
- [ ] 新聞的關鍵字搜尋（現在只篩已載入的那幾則，Alpaca 沒有全文搜尋參數，
      要做得靠後端自己存一份索引）
- [ ] 把摘要抓到的 tickers 直接帶去新聞頁當篩選條件
