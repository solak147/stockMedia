# Stock Media

Vue 3 + Quasar 2 + Vite，用來做 YouTube 股市影片摘要。

## 開發

```bash
npm install
npm run dev      # http://localhost:9000
npm run build    # 輸出到 dist/
npm run preview
```

預設是 **mock 模式**（假資料），不需要後端就能跑起整個前端流程。
接好後端後到「設定」頁把 Mock 模式關掉。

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
│   ├── HistoryPage.vue         # localStorage 摘要紀錄
│   ├── SettingsPage.vue        # mock 模式 / 語言 / 摘要風格
│   └── NotFoundPage.vue
├── components/
│   └── SummaryCard.vue         # 摘要卡片（縮圖、重點、複製）
├── stores/                     # Pinia（setup store 寫法）
│   ├── summary.js              # 輸入、loading、current、history
│   └── settings.js             # 偏好設定，持久化到 localStorage
└── services/
    ├── http.js                 # axios instance，baseURL = /api
    └── youtube.js              # videoId 解析、摘要 API、mock 實作
```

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
