import axios from 'axios'

// ─────────────────────────────────────────────────────────────
// Alpaca 大盤資料
//
// 總體概況只做歷史 K 線：/v2/stocks/bars 的 OHLC，週期由篩選列決定。
// 卡片與 hero 的報價走 /v2/stocks/snapshots（REST 輪詢，沒有 WebSocket 串流）。
//
// 兩者的 feed 故意不一樣：
//   K 線 → SIP（全市場整合行情）。IEX 只有 2~3% 的成交量，
//          開高低會失真（影線偏短、開盤價不是官方開盤），畫 K 線不能用。
//          免費方案的 SIP 不能查最近 15 分鐘，所以會退一步用「延遲」的查法。
//   報價 → 使用者選的 feed（預設 iex）。IEX 的即時免費方案就有，
//          SIP 即時要付費方案。
//
// 免費方案 200 次／分，歷史資料 2016 年至今。
// 指數本身（^GSPC…）Alpaca 沒有，所以延續用追蹤同一指數的 ETF 當代理。
// ─────────────────────────────────────────────────────────────

export const ALPACA_DATA_BASE = 'https://data.alpaca.markets'
export const ALPACA_LIVE_BASE = 'https://api.alpaca.markets'
export const ALPACA_PAPER_BASE = 'https://paper-api.alpaca.markets'

/** 用 ETF 代理四大美股指數 */
export const MARKET_SYMBOLS = [
  { symbol: 'SPY', name: 'S&P 500', index: '標普 500', base: 615 },
  { symbol: 'QQQ', name: 'Nasdaq 100', index: '納斯達克 100', base: 548 },
  { symbol: 'DIA', name: 'Dow 30', index: '道瓊工業', base: 445 },
  { symbol: 'IWM', name: 'Russell 2000', index: '羅素 2000', base: 228 }
]

export const DEFAULT_SYMBOL = 'SPY'

/**
 * K 線週期。timeframe 是 /v2/stocks/bars 的參數；
 * days 是預設往回抓多久（每個週期給到「看得出趨勢又不會擠成一團」的根數），
 * points 只給 mock 產生器用（大約等於實際會拿到的根數）。
 *
 * 免費方案的歷史資料從 2016 年起，所以月 K 抓 10 年剛好貼著上限。
 */
export const PERIODS = [
  { value: 'day', label: '日K', timeframe: '1Day', windowLabel: '6 個月', days: 183, points: 126 },
  { value: 'week', label: '週K', timeframe: '1Week', windowLabel: '3 年', days: 1096, points: 156 },
  { value: 'month', label: '月K', timeframe: '1Month', windowLabel: '10 年', days: 3653, points: 120 }
]

export const DEFAULT_PERIOD = 'day'

export function findPeriod (value) {
  return PERIODS.find((p) => p.value === value) || PERIODS[0]
}

export function findSymbol (symbol) {
  return MARKET_SYMBOLS.find((s) => s.symbol === symbol) || MARKET_SYMBOLS[0]
}

// ── 錯誤 ─────────────────────────────────────────────────────
// code 讓上層決定怎麼處理：no-key / auth 要引導去設定頁，其餘直接顯示訊息。
export function apiError (code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

export const MESSAGES = {
  'no-key': '尚未設定 Alpaca API Key',
  auth: 'Alpaca 金鑰無效或沒有這個端點的權限',
  premium: '這筆資料超出 Alpaca 方案允許的範圍（SIP 即時行情要付費方案），報價請改用 IEX',
  'rate-limit': '呼叫太頻繁，已達 Alpaca 速率上限（免費方案 200 次／分）',
  'no-data': 'Alpaca 沒有回傳這段期間的資料',
  network: '無法連線 Alpaca'
}

function normalizeError (err) {
  const status = err.response?.status
  const data = err.response?.data
  const detail = typeof data === 'string' ? '' : data?.message || ''

  // 免費方案要 SIP 資料時回 403 + "subscription does not permit…"，
  // 跟金鑰失效是兩件事，訊息要分開講清楚。
  if (/subscription/i.test(detail)) return apiError('premium', MESSAGES.premium)
  if (status === 401 || status === 403) return apiError('auth', MESSAGES.auth)
  if (status === 429) return apiError('rate-limit', MESSAGES['rate-limit'])
  if (status === 422) return apiError('bad-request', detail || '參數不正確')
  return apiError('network', detail || err.message || MESSAGES.network)
}

// ── 請求 ─────────────────────────────────────────────────────
// auth = { key, secret, feed, paper, viaBackend }
//   viaBackend: true  → 打自家後端 /api/alpaca/*，金鑰留在後端（正式環境建議）
//   viaBackend: false → 瀏覽器直接打 alpaca（data 與 paper-api 都有開 CORS，
//                       也允許帶 APCA-API-* 標頭），金鑰會出現在前端
function baseFor (api, auth) {
  if (auth.viaBackend) return api === 'trading' ? '/api/alpaca/trading' : '/api/alpaca/data'
  if (api === 'trading') return auth.paper ? ALPACA_PAPER_BASE : ALPACA_LIVE_BASE
  return ALPACA_DATA_BASE
}

// 匯出給 services/news.js 用：新聞是同一組金鑰、同一套錯誤分類，只是路徑不同
export function request (api, path, params, auth = {}) {
  const { key, secret, viaBackend } = auth
  if (!viaBackend && !(key && secret)) {
    return Promise.reject(apiError('no-key', MESSAGES['no-key']))
  }

  const client = axios.create({
    baseURL: baseFor(api, auth),
    timeout: 15000,
    headers: viaBackend
      ? {}
      : { 'APCA-API-KEY-ID': key, 'APCA-API-SECRET-KEY': secret }
  })

  return client
    .get(path, { params })
    .then((res) => res.data)
    .catch((err) => Promise.reject(normalizeError(err)))
}

// ── 歷史 K 線 ────────────────────────────────────────────────
/**
 * 多代號一次抓。Alpaca 的 /v2/stocks/bars 吃 symbols=A,B,C，
 * 所以四個代號只花一次額度。
 * -> { [symbol]: [{ t: ms, o, h, l, c }] }（由舊到新）
 */
export async function fetchBars ({ symbols, timeframe, start, end, feed }, auth) {
  const base = {
    symbols: symbols.join(','),
    timeframe,
    start: new Date(start).toISOString(),
    limit: 10000,
    adjustment: 'split',
    sort: 'asc',
    feed: feed || auth.feed || 'iex'
  }
  if (end) base.end = new Date(end).toISOString()

  const out = {}
  let token = null
  let page = 0
  // limit 已經開到 10000，正常不會分頁；留個上限當保險就好
  do {
    const params = token ? { ...base, page_token: token } : base
    const d = await request('data', '/v2/stocks/bars', params, auth)
    for (const [symbol, bars] of Object.entries(d?.bars || {})) {
      const list = out[symbol] || (out[symbol] = [])
      for (const b of bars || []) {
        const t = Date.parse(b?.t)
        // 收盤是必要的；OHLC 其他欄位缺了就拿收盤補，K 線至少畫得出一條線
        if (!Number.isFinite(t) || !Number.isFinite(b?.c)) continue
        list.push({
          t,
          o: Number.isFinite(b.o) ? b.o : b.c,
          h: Number.isFinite(b.h) ? b.h : b.c,
          l: Number.isFinite(b.l) ? b.l : b.c,
          c: b.c
        })
      }
    }
    token = d?.next_page_token || null
  } while (token && ++page < 5)

  return out
}

// ── K 線的 feed 策略 ─────────────────────────────────────────
// 由好到差排：
//   sip          SIP 到最新一刻。付費方案（Algo Trader Plus 以上）才過。
//   sip-delayed  SIP 但右界收在 16 分鐘前。免費方案就是這一段
//                （限制是「不能查最近 15 分鐘」，不是「不能用 SIP」）。
//   iex          真的都不行時的後備。開高低會失真，但至少畫得出圖。
// 拿到 403 subscription 就往下降一級，並記住這個 session 從哪一級開始試，
// 免得每次輪詢都白打前面幾個必失敗的請求。
export const BAR_MODES = ['sip', 'sip-delayed', 'iex']

/** 免費方案不能查最近 15 分鐘，多留 1 分鐘餘裕免得剛好卡在邊界 */
const SIP_DELAY_MS = 16 * 60e3

const BAR_MODE_LABELS = {
  sip: 'SIP',
  'sip-delayed': 'SIP（延遲 15 分）',
  iex: 'IEX'
}

export function barModeLabel (mode) {
  return BAR_MODE_LABELS[mode] || ''
}

let barMode = BAR_MODES[0]

/** 換金鑰或換方案之後重新從最好的那一級試 */
export function resetBarMode () {
  barMode = BAR_MODES[0]
}

function fetchBarsFor (mode, { symbols, timeframe, start }, auth) {
  if (mode === 'iex') return fetchBars({ symbols, timeframe, start, feed: 'iex' }, auth)
  return fetchBars(
    {
      symbols,
      timeframe,
      start,
      end: mode === 'sip-delayed' ? Date.now() - SIP_DELAY_MS : undefined,
      feed: 'sip'
    },
    auth
  )
}

/**
 * 某個週期的 OHLC 序列（日K／週K／月K）。
 * -> { bars: { [symbol]: [{ t, o, h, l, c }] }, mode }
 * mode 要回傳給 UI：使用者得知道自己看的 K 線是 SIP 還是退回 IEX 的。
 */
export async function fetchSeries ({ symbols, period }, auth) {
  const cfg = findPeriod(period)
  const start = Date.now() - cfg.days * 864e5
  const from = Math.max(BAR_MODES.indexOf(barMode), 0)

  for (let i = from; i < BAR_MODES.length; i++) {
    const mode = BAR_MODES[i]
    try {
      const bars = await fetchBarsFor(mode, { symbols, timeframe: cfg.timeframe, start }, auth)
      barMode = mode
      return { bars, mode }
    } catch (err) {
      // 只有「方案不允許」才降級；金鑰錯、參數錯、斷線都該直接讓上層看到
      if (err.code !== 'premium' || i === BAR_MODES.length - 1) throw err
    }
  }
}

// ── 報價 ────────────────────────────────────────────────────
/**
 * /v2/stocks/snapshots 一次拿到最新成交、當日 K 與前一日 K，
 * 所以現價、當日高低、前一日收盤都在同一次請求裡。
 * -> { [symbol]: quote }
 */
export async function fetchSnapshots (symbols, auth) {
  const d = await request(
    'data',
    '/v2/stocks/snapshots',
    { symbols: symbols.join(','), feed: auth.feed || 'iex' },
    auth
  )
  // 這個端點有時把結果包在 snapshots 底下，有時直接放在根層
  const map = d?.snapshots || d || {}
  const out = {}

  for (const symbol of symbols) {
    const s = map[symbol]
    if (!s) continue
    const day = s.dailyBar || {}
    const prev = s.prevDailyBar || {}
    const trade = s.latestTrade || {}
    const minute = s.minuteBar || {}

    const price = [trade.p, minute.c, day.c].find(Number.isFinite)
    if (!Number.isFinite(price)) continue
    // 盤前／盤後 dailyBar 還沒開，前一日收盤才是漲跌的比較基準
    const prevClose = Number.isFinite(prev.c) ? prev.c : price

    out[symbol] = {
      symbol,
      price,
      prevClose,
      change: price - prevClose,
      changePercent: prevClose ? ((price - prevClose) / prevClose) * 100 : 0,
      open: Number.isFinite(day.o) ? day.o : prevClose,
      high: Math.max(Number.isFinite(day.h) ? day.h : price, price),
      low: Math.min(Number.isFinite(day.l) ? day.l : price, price),
      at: Date.parse(trade.t) || Date.parse(minute.t) || Date.now()
    }
  }

  if (!Object.keys(out).length) throw apiError('no-data', MESSAGES['no-data'])
  return out
}

/** 美股盤中狀態，走 trading API 的 /v2/clock。-> { isOpen, nextOpen, nextClose } */
export async function fetchClock (auth) {
  const d = await request('trading', '/v2/clock', {}, auth)
  return {
    isOpen: !!d?.is_open,
    nextOpen: Date.parse(d?.next_open) || null,
    nextClose: Date.parse(d?.next_close) || null
  }
}

// ── Mock ────────────────────────────────────────────────────
// 沒有金鑰也要能看到完整介面。用固定 seed 的亂數，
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

/**
 * 每個代號一個固定的「前一日收盤」。所有 mock 序列都收斂到這個值，
 * 換週期時價格水位才會一致。
 */
function anchorPrice (symbol) {
  const meta = findSymbol(symbol)
  const next = rng(seedFrom(`${symbol}:anchor`))
  return Number((meta.base * (0.97 + next() * 0.06)).toFixed(2))
}

const STEP_MS = {
  '1Min': 60e3,
  '5Min': 3e5,
  '15Min': 9e5,
  '30Min': 18e5,
  '1Hour': 36e5,
  '1Day': 864e5,
  '1Week': 6048e5,
  '1Month': 2592e6 // 30 天，mock 用的近似值就好
}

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

/**
 * 從 ms 往前找最近一個落在交易時段的時間點。
 * 往回的幅度最多一天：週 K／月 K 的 step 是好幾天，
 * 用整個 step 去跳週末的話整條時間軸會被推得比實際區間長很多。
 */
function stepBackToTrading (ms, step, intraday) {
  const nudge = Math.min(step, 864e5)
  let t = ms
  let guard = 0
  while (!isTradingTime(t, intraday) && guard++ < 20000) t -= nudge
  return t
}

/** 一根 K 的波動幅度（占價格的比例）。週期越長，一根吃掉的波動越大。 */
const MOCK_VOL = {
  '1Min': 0.0006,
  '5Min': 0.0018,
  '30Min': 0.004,
  '1Day': 0.008,
  '1Week': 0.018,
  '1Month': 0.045
}

/** 假 K 線：隨機漫步出收盤，再往外撐出開高低，尾端對齊 anchorPrice */
export function mockSeries ({ symbol, period }) {
  const cfg = findPeriod(period)
  const next = rng(seedFrom(`${symbol}:${period}`))
  const step = STEP_MS[cfg.timeframe] || 864e5
  const intraday = step < 864e5
  const vol = MOCK_VOL[cfg.timeframe] ?? 0.008
  const drift = vol * 0.12 // 長期向上，看起來才像大盤

  // 時間軸由新往舊排，跳過週末與盤後，最後再反轉成由舊到新
  const stamps = []
  let t = stepBackToTrading(Date.now(), step, intraday)
  for (let i = 0; i < cfg.points; i++) {
    stamps.push(t)
    t = stepBackToTrading(t - step, step, intraday)
  }

  // 幾何隨機漫步（不是加法）：月 K 拉到十年也不會走出負價或誇張的低點
  let logp = 0
  const closes = stamps.reverse().map((ts) => {
    logp += (next() - 0.5) * 2 * vol + drift
    return { t: ts, c: Math.exp(logp) }
  })

  // 整條等比縮放到 anchorPrice 收尾，各週期的水位才對得上
  const k = anchorPrice(symbol) / closes[closes.length - 1].c
  const px = (v) => Number(v.toFixed(2))

  return closes.map((p, i) => {
    const c = p.c * k
    // 開盤沿用前一根收盤（第一根往回推一點），影線再往上下各撐一段
    const o = i === 0 ? c * (1 - (next() - 0.5) * vol) : closes[i - 1].c * k
    const wick = c * vol * 0.9
    const h = Math.max(o, c) + next() * wick
    const l = Math.min(o, c) - next() * wick
    return { t: p.t, o: px(o), h: px(h), l: px(l), c: px(c) }
  })
}

/** 假報價的當日走勢：從 anchorPrice 出發，每分鐘一點，走到 now（或收盤） */
function mockIntraday (symbol, session, now = Date.now()) {
  if (!session) return []
  const meta = findSymbol(symbol)
  const next = rng(seedFrom(`${symbol}:intraday`))
  const stop = Math.min(now, session.end)
  const vol = meta.base * 0.0006
  let price = anchorPrice(symbol)

  const out = []
  for (let t = session.start; t <= stop; t += 60e3) {
    price = Math.max(price + (next() - 0.5) * 2 * vol, meta.base * 0.5)
    out.push({ t, value: Number(price.toFixed(2)) })
  }
  return out
}

/** 假的即時報價，與 mockIntraday 的尾端一致 */
export function mockQuote (symbol, session, now = Date.now()) {
  const prevClose = anchorPrice(symbol)
  const intraday = mockIntraday(symbol, session, now)
  const vals = intraday.map((p) => p.value)
  const price = vals.length ? vals[vals.length - 1] : prevClose

  return {
    symbol,
    price,
    prevClose,
    change: Number((price - prevClose).toFixed(2)),
    changePercent: prevClose ? Number((((price - prevClose) / prevClose) * 100).toFixed(2)) : 0,
    open: vals.length ? vals[0] : prevClose,
    high: vals.length ? Math.max(...vals) : price,
    low: vals.length ? Math.min(...vals) : price,
    at: now,
    mock: true
  }
}

export function mockClock (session) {
  return { isOpen: !!session?.isOpen, nextOpen: null, nextClose: null, mock: true }
}
