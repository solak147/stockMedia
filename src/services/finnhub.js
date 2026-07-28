import axios from 'axios'

// ─────────────────────────────────────────────────────────────
// Finnhub 大盤資料
//
// 兩個免費方案的限制要先講清楚，頁面的 fallback 都是為它們設計的：
//   1. 指數本身（^GSPC、^IXIC…）屬付費資料，免費 key 拿不到，
//      所以這裡用追蹤同一指數的 ETF 當代理，/quote 免費就能查。
//   2. /stock/candle（歷史 K 線）也是付費端點，免費 key 會回 403。
//      拿不到歷史資料時，store 會改用「輪詢 /quote 累積的即時走勢」，
//      連 key 都沒有時就用 mock 資料，介面永遠有東西可看。
// ─────────────────────────────────────────────────────────────

export const FINNHUB_BASE = 'https://finnhub.io/api/v1'

/** 用 ETF 代理四大美股指數 */
export const MARKET_SYMBOLS = [
  { symbol: 'SPY', name: 'S&P 500', index: '標普 500', base: 615 },
  { symbol: 'QQQ', name: 'Nasdaq 100', index: '納斯達克 100', base: 548 },
  { symbol: 'DIA', name: 'Dow 30', index: '道瓊工業', base: 445 },
  { symbol: 'IWM', name: 'Russell 2000', index: '羅素 2000', base: 228 }
]

export const DEFAULT_SYMBOL = 'SPY'

/**
 * 時間範圍。resolution 是 Finnhub /stock/candle 的參數，
 * points 只給 mock 產生器用（大約等於該範圍的實際 K 線根數）。
 */
export const RANGES = [
  { value: '1D', label: '1日', resolution: '5', days: 1, points: 78 },
  { value: '1W', label: '1週', resolution: '30', days: 7, points: 65 },
  { value: '1M', label: '1月', resolution: 'D', days: 30, points: 21 },
  { value: '3M', label: '3月', resolution: 'D', days: 92, points: 63 },
  { value: '1Y', label: '1年', resolution: 'W', days: 366, points: 52 }
]

export const DEFAULT_RANGE = '1M'

export function findRange (value) {
  return RANGES.find((r) => r.value === value) || RANGES[2]
}

export function findSymbol (symbol) {
  return MARKET_SYMBOLS.find((s) => s.symbol === symbol) || MARKET_SYMBOLS[0]
}

// ── 錯誤 ─────────────────────────────────────────────────────
// code 讓上層決定怎麼降級：premium / no-data 走 fallback，其餘直接顯示訊息。
export function apiError (code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

const MESSAGES = {
  'no-token': '尚未設定 Finnhub API Key',
  auth: 'Finnhub API Key 無效或已停用',
  premium: '這個端點需要 Finnhub 付費方案',
  'rate-limit': '呼叫太頻繁，已達 Finnhub 速率上限（免費方案 60 次／分）',
  'no-data': 'Finnhub 沒有回傳這段期間的資料',
  network: '無法連線 Finnhub'
}

function normalizeError (err) {
  const status = err.response?.status
  const detail = err.response?.data?.error || ''

  // Finnhub 對「這個端點不在你的方案裡」有時回 403、有時回 401，
  // 但訊息都是 "You don't have access to this resource."，
  // 所以先看內容再看 status，否則會被當成 key 失效而不觸發降級。
  if (/access to this resource/i.test(detail)) return apiError('premium', MESSAGES.premium)
  if (status === 403) return apiError('premium', MESSAGES.premium)
  if (status === 401) return apiError('auth', MESSAGES.auth)
  if (status === 429) return apiError('rate-limit', MESSAGES['rate-limit'])
  return apiError('network', detail || err.message || MESSAGES.network)
}

// ── 請求 ─────────────────────────────────────────────────────
// auth = { token, viaBackend }
//   viaBackend: true  → 打自家後端 /api/finnhub/*，key 留在後端（正式環境建議）
//   viaBackend: false → 瀏覽器直接打 finnhub.io（它有開 CORS），key 會出現在前端
function request (path, params, auth = {}) {
  const { token, viaBackend } = auth
  if (!viaBackend && !token) {
    return Promise.reject(apiError('no-token', MESSAGES['no-token']))
  }

  const client = axios.create({
    baseURL: viaBackend ? '/api/finnhub' : FINNHUB_BASE,
    timeout: 15000
  })

  return client
    .get(path, { params: viaBackend ? params : { ...params, token } })
    .then((res) => res.data)
    .catch((err) => Promise.reject(normalizeError(err)))
}

/**
 * 即時報價。Finnhub 對查不到的代號會回一組 0，所以 c === 0 視為無資料。
 * -> { symbol, price, change, changePercent, open, high, low, prevClose, at }
 */
export async function fetchQuote (symbol, auth) {
  const d = await request('/quote', { symbol }, auth)
  if (!d || !Number.isFinite(d.c) || d.c === 0) {
    throw apiError('no-data', `${symbol} 沒有報價資料`)
  }
  return {
    symbol,
    price: d.c,
    change: d.d ?? d.c - d.pc,
    changePercent: d.dp ?? (d.pc ? ((d.c - d.pc) / d.pc) * 100 : 0),
    open: d.o,
    high: d.h,
    low: d.l,
    prevClose: d.pc,
    at: d.t ? d.t * 1000 : Date.now()
  }
}

/**
 * 歷史 K 線（收盤價序列）。免費方案會丟 code = 'premium'。
 * -> [{ t: ms, value }]
 */
export async function fetchSeries ({ symbol, range }, auth) {
  const cfg = findRange(range)
  const to = Math.floor(Date.now() / 1000)
  const from = to - cfg.days * 86400
  const d = await request(
    '/stock/candle',
    { symbol, resolution: cfg.resolution, from, to },
    auth
  )

  if (!d || d.s !== 'ok' || !Array.isArray(d.t) || !d.t.length) {
    throw apiError('no-data', MESSAGES['no-data'])
  }
  return d.t.map((t, i) => ({ t: t * 1000, value: d.c[i] })).filter((p) => Number.isFinite(p.value))
}

/** 美股盤中狀態。-> { isOpen, session, timezone } */
export async function fetchMarketStatus (auth) {
  const d = await request('/stock/market-status', { exchange: 'US' }, auth)
  return {
    isOpen: !!d?.isOpen,
    session: d?.session || null,
    timezone: d?.timezone || 'America/New_York'
  }
}

// ── Mock ────────────────────────────────────────────────────
// 沒有 key 也要能看到完整介面。用固定 seed 的亂數，
// 同一個 symbol + range 每次重畫都是同一條線（不會一 render 就跳動）。
function seedFrom (str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function rng (seed) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const STEP_MS = { 1: 60e3, 5: 3e5, 15: 9e5, 30: 18e5, 60: 36e5, D: 864e5, W: 6048e5 }

// 簡化的交易時鐘：週一～週五、13:30–20:00 UTC（≈ 美東 09:30–16:00，不管日光節約與假日）。
// 只有 mock 資料用得到，目的是讓 x 軸的時間標籤跟真實 K 線一樣有週末與盤後的空檔。
const SESSION_START_MIN = 13 * 60 + 30
const SESSION_END_MIN = 20 * 60

function isTradingTime (ms, intraday) {
  const d = new Date(ms)
  const day = d.getUTCDay()
  if (day === 0 || day === 6) return false
  if (!intraday) return true
  const min = d.getUTCHours() * 60 + d.getUTCMinutes()
  return min >= SESSION_START_MIN && min < SESSION_END_MIN
}

/** 從 ms 往前找最近一個落在交易時段的時間點 */
function stepBackToTrading (ms, step, intraday) {
  let t = ms
  let guard = 0
  while (!isTradingTime(t, intraday) && guard++ < 20000) t -= step
  return t
}

/** 假的收盤價序列（隨機漫步，尾端對齊最近一個交易時點） */
export function mockSeries ({ symbol, range }) {
  const cfg = findRange(range)
  const meta = findSymbol(symbol)
  const next = rng(seedFrom(`${symbol}:${range}`))
  const step = STEP_MS[cfg.resolution] || 864e5
  const intraday = !['D', 'W'].includes(cfg.resolution)

  // 波動幅度隨範圍放大，1 日的線才不會看起來跟 1 年一樣抖
  const vol = meta.base * (intraday ? 0.0018 : 0.008)
  let price = meta.base * (0.94 + next() * 0.04)
  const drift = vol * 0.12

  // 時間軸由新往舊排，跳過週末與盤後，最後再反轉成由舊到新
  const stamps = []
  let t = stepBackToTrading(Date.now(), step, intraday)
  for (let i = 0; i < cfg.points; i++) {
    stamps.push(t)
    t = stepBackToTrading(t - step, step, intraday)
  }

  return stamps.reverse().map((ts) => {
    price = Math.max(price + (next() - 0.5) * 2 * vol + drift, meta.base * 0.5)
    return { t: ts, value: Number(price.toFixed(2)) }
  })
}

/** 假的即時報價，與 mockSeries 的尾端一致 */
export function mockQuote (symbol, range = DEFAULT_RANGE) {
  const points = mockSeries({ symbol, range })
  const last = points[points.length - 1].value
  const prev = points[points.length - 2]?.value ?? last
  return {
    symbol,
    price: last,
    change: Number((last - prev).toFixed(2)),
    changePercent: prev ? Number((((last - prev) / prev) * 100).toFixed(2)) : 0,
    open: prev,
    high: Math.max(...points.slice(-12).map((p) => p.value)),
    low: Math.min(...points.slice(-12).map((p) => p.value)),
    prevClose: prev,
    at: Date.now(),
    mock: true
  }
}

export function mockMarketStatus () {
  return { isOpen: false, session: null, timezone: 'America/New_York', mock: true }
}
