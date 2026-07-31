# Stock Media

Vue 3 + Quasar 2 + Vite。兩個功能：YouTube 股市影片摘要，以及美股大盤總體概況。

## 開發

```bash
npm install
npm run dev      # http://localhost:9000
npm run build    # 輸出到 dist/
npm run preview
```

預設是 **mock 模式**（假資料），不需要後端就能跑起整個前端流程。
接好後端後到「設定」頁把 Mock 模式關掉。Mock 模式只影響影片摘要，
大盤資料的來源另外看下面的 Alpaca 說明。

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

## 目錄結構

```
src/
├── main.js                     # app 進入點，註冊 Quasar / Pinia / Router
├── App.vue
├── css/
│   ├── quasar.variables.sass   # Quasar 主題色
│   └── app.sass                # 全站自訂樣式 + --chart-* 設計 token
├── router/
│   ├── index.js
│   └── routes.js               # 路由表
├── layouts/
│   └── MainLayout.vue          # header + drawer + 深色模式切換
├── pages/
│   ├── SummaryPage.vue         # 貼連結 → 產生摘要
│   ├── MarketPage.vue          # 總體概況：報價卡 + K 線圖 + 數值表
│   ├── HistoryPage.vue         # localStorage 摘要紀錄
│   ├── SettingsPage.vue        # mock 模式 / Alpaca / 語言 / 摘要風格
│   └── NotFoundPage.vue
├── components/
│   ├── SummaryCard.vue         # 摘要卡片（縮圖、重點、複製）
│   ├── MarketCandles.vue       # K 線圖：Lightweight Charts 的包裝
│   └── MarketChart.vue         # 舊的手寫 SVG 圖，目前沒有人 import（留作參考）
├── stores/                     # Pinia（setup store 寫法）
│   ├── summary.js              # 輸入、loading、current、history
│   ├── market.js               # 報價、K 線、週期切換、輪詢
│   └── settings.js             # 偏好設定，持久化到 localStorage
├── services/
│   ├── http.js                 # axios instance，baseURL = /api
│   ├── youtube.js              # videoId 解析、摘要 API、mock 實作
│   └── alpaca.js               # 代號/週期設定、feed 降級階梯、bars 與 snapshots、mock 產生器
└── utils/
    ├── format.js               # 價格、漲跌、時間軸的顯示格式
    └── marketSession.js        # 美東交易時段（Intl 取牆上時間，含日光節約）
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

## 後端需要提供的 API

前端只呼叫自家後端，YouTube Data API 與 LLM 的金鑰都留在後端
（`vite.config.js` 已把 `/api` proxy 到 `http://localhost:3000`）。

```
POST /api/summarize
  request  { videoId, language, style }
  response {
    videoId, title, channel, publishedAt, duration,
    summary: string,
    bullets: string[],
    tickers: string[]
  }
```

後端大致流程：取字幕（youtube transcript / caption API，沒字幕就走 ASR）
→ 丟給 LLM 產生摘要 → 依 videoId + language + style 做快取。

## 待辦

- [ ] 後端 `/api/summarize`
- [ ] 影片沒有字幕時的處理（ASR fallback 或明確錯誤訊息）
- [ ] 長影片分段摘要 + 時間戳連結
- [ ] 摘要紀錄改存後端（目前只在瀏覽器 localStorage）
- [ ] 後端 `/api/alpaca/*` 代理（把 Alpaca 金鑰從前端移走，data / trading 兩個前綴）
- [ ] 盤中狀態改用 `/v2/calendar` 認假日（現在的後備推算不認假日）
- [ ] 評估 `adjustment=all`：現在是 `split`（只調整分割），月 K 拉十年的話
      股息會讓走勢看起來比總報酬低約 15~20%
- [ ] 往左拖到底時載入更早的資料（現在是一次抓固定長度，拖到頭就沒有了）
- [ ] 把摘要提到的個股跟大盤 K 線放在一起看
