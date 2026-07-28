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
大盤資料的來源另外看下面的 Finnhub 說明。

## 總體概況（Finnhub）

「總體概況」頁顯示四大美股指數的即時報價與走勢圖。到「設定」頁貼上
[finnhub.io](https://finnhub.io) 的 API Key（免費方案就夠）即可，沒填的話顯示示範資料。

> **授權**：Finnhub 免費方案限個人／非商業用途，商業使用要另外向 Finnhub 取得授權
> （sales@finnhub.io）。這是授權限制，不是額度限制 —— 要對外上線前先確認這條。

### 免費方案的兩個限制

1. **指數本身是付費資料**（`^GSPC`、`^IXIC`…），所以用追蹤同一指數的 ETF 當代理：
   `SPY`（標普 500）、`QQQ`（納斯達克 100）、`DIA`（道瓊工業）、`IWM`（羅素 2000）。
   `/quote` 對美股 ETF 免費。
2. **歷史 K 線 `/stock/candle` 也是付費端點**，免費 key 會收到 403
   （[有時是 401](https://github.com/finnhubio/Finnhub-API/issues/405)，但訊息一樣是
   `You don't have access to this resource.`，所以判斷以訊息內容優先）。
   遇到這個錯誤時圖表自動降級成「即時累積」的走勢，見下一節。
   要看真正的歷史 K 線得升級付費方案。

速率限制（60 次／分）跟端點權限是兩件事：`/stock/candle` 不管打幾次都會被拒絕。

圖表上的來源標籤會明確標示現在畫的是哪一種：`Finnhub K 線` / `即時累積` / `示範資料`。

### 即時累積走勢

拿不到歷史 K 線時，走勢改由**免費方案就有的 WebSocket 成交串流**餵
（`wss://ws.finnhub.io`，免費上限 50 檔，這裡只用 4 檔；
限的是訂閱檔數，**不吃 REST 那 60 次／分的額度**）：

- 進入頁面就訂閱四個代號的成交，斷線自動重連（指數退避，上限 30 秒）。
- 成交很密，先進暫存每秒才寫進 store，走勢每 10 秒收斂成一點，
  存在 localStorage（`stock-media:market-live`，每個代號最多 1200 點、保留 5 天）。
- 前一日收盤與當日高低只有 REST `/quote` 有，所以「自動更新」的輪詢仍然保留，
  同時也是串流連不上時的後備。
- 篩選列上的 `即時串流` 標籤會顯示連線狀態，hover 可看最後一筆成交時間。
- 休市時沒有成交，走勢不會長；可按「重新整理」手動記一點。
- 這仍然不是歷史資料：只能從連上線那一刻開始累積。

### 金鑰放哪裡

| 設定 | 行為 | 適用 |
|---|---|---|
| 關閉「透過後端代理」 | 瀏覽器直接打 `finnhub.io`（它有開 CORS），key 帶在 query string | 本機開發最快 |
| 開啟「透過後端代理」 | 改打 `/api/finnhub/*`，key 留在後端 | 正式環境 |

走代理時後端要把路徑原樣轉給 Finnhub 並補上 token，例如：

```
GET  /api/finnhub/quote?symbol=SPY
  -> https://finnhub.io/api/v1/quote?symbol=SPY&token=$FINNHUB_TOKEN
```

REST 需要轉發的端點：`/quote`、`/stock/candle`、`/stock/market-status`。

### WebSocket 代理要做扇出，不要 1:1 轉發

`WS /api/finnhub/ws` **不要**每個瀏覽器都開一條 upstream。後端應該對 Finnhub
只維持**一條**連線、訂閱所有使用者需要的代號聯集，再把成交廣播給連進來的瀏覽器：

```
瀏覽器 A ─┐
瀏覽器 B ─┼─→ 後端（1 條連線，訂閱代號聯集）─→ wss://ws.finnhub.io?token=…
瀏覽器 C ─┘
```

理由：免費方案的 50 檔上限與併發連線數，官方文件沒寫清楚是「每條連線」還是
「每組 key」算（token 掛在連線上，合理推測跟 key 綁）。1:1 轉發的話 N 個使用者
就是 N 條連線 × 4 檔，會不會爆掉取決於一個沒有文件保證的細節；扇出之後永遠是
1 條連線 / 4 檔，跟上限脫鉤，也省頻寬。

各使用者自己填 key 的直連模式沒有這個問題（各自算各自的 50 檔），
但如果一組 key 給多人共用，等於回到同一個狀況。

`vite.config.js` 的 proxy 已經開了 `ws: true`，所以開發時 WebSocket 會一起轉；
前端不論哪種模式都只在頁面開著時維持一條連線，離開頁面就關掉。

## 目錄結構

```
src/
├── main.js                     # app 進入點，註冊 Quasar / Pinia / Router
├── App.vue
├── css/
│   ├── quasar.variables.sass   # Quasar 主題色
│   └── app.sass                # 全站自訂樣式
├── router/
│   ├── index.js
│   └── routes.js               # 路由表
├── layouts/
│   └── MainLayout.vue          # header + drawer + 深色模式切換
├── pages/
│   ├── SummaryPage.vue         # 貼連結 → 產生摘要
│   ├── MarketPage.vue          # 總體概況：四大指數 + 走勢圖 + 數值表
│   ├── HistoryPage.vue         # localStorage 摘要紀錄
│   ├── SettingsPage.vue        # mock 模式 / Finnhub / 語言 / 摘要風格
│   └── NotFoundPage.vue
├── components/
│   ├── SummaryCard.vue         # 摘要卡片（縮圖、重點、複製）
│   ├── MarketChart.vue         # 手寫 SVG 折線圖（十字線、tooltip、鍵盤操作）
│   └── MarketSpark.vue         # 卡片上的迷你走勢
├── stores/                     # Pinia（setup store 寫法）
│   ├── summary.js              # 輸入、loading、current、history
│   ├── market.js               # 報價、K 線快取、降級邏輯、串流與輪詢
│   └── settings.js             # 偏好設定，持久化到 localStorage
├── services/
│   ├── http.js                 # axios instance，baseURL = /api
│   ├── youtube.js              # videoId 解析、摘要 API、mock 實作
│   ├── finnhub.js              # 代號/區間設定、報價與 K 線、mock 產生器
│   └── finnhubSocket.js        # 即時成交 WebSocket（訂閱、重連）
└── utils/
    └── format.js               # 價格、漲跌、時間軸的顯示格式
```

## 圖表

`MarketChart.vue` 是手寫 SVG，沒有引入圖表套件，顏色全部走 `app.sass` 的
`--chart-*` token，明暗兩套各自挑過步階：

- 單一序列 → 一個藍色、不放圖例（標題已經說明畫的是什麼），尾端直接標值。
- x 軸用序位而非時間刻度，週末與盤後才不會在圖上留下空洞。
- 格線是實線髮絲、壓在資料下面；面積填色只有 10% 不透明度。
- 十字線吸附最近的資料點，整張圖都是命中範圍；`Tab` 進圖後可用左右方向鍵逐點讀值。
- 「看數值」會展開表格版，所有數字都不必靠 hover 才讀得到。
- 漲跌顏色一定搭配箭頭圖示與正負號（紅綠對色弱使用者分辨不出來）。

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
- [ ] 後端 `/api/finnhub/*` 代理（把 Finnhub key 從前端移走）
- [ ] WebSocket 代理做成扇出（一條 upstream 廣播給所有使用者），別 1:1 轉發
- [ ] 跟 Finnhub 確認 50 檔上限與併發連線數是按連線還是按 key 計算
- [ ] 歷史 K 線：升級 Finnhub 付費方案，或改接其他免費的歷史資料來源
- [ ] 即時累積的走勢改存後端，換裝置就不會從零開始
- [ ] 把摘要提到的個股跟大盤走勢放在一起看
