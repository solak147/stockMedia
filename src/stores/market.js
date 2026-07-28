import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  DEFAULT_RANGE,
  DEFAULT_SYMBOL,
  MARKET_SYMBOLS,
  fetchMarketStatus,
  fetchQuote,
  fetchSeries,
  findRange,
  mockMarketStatus,
  mockQuote,
  mockSeries
} from '@/services/finnhub'
import { createTradeStream, tradeStreamUrl } from '@/services/finnhubSocket'
import { useSettingsStore } from '@/stores/settings'

const LIVE_KEY = 'stock-media:market-live'
const LIVE_MAX_POINTS = 1200 // 每個代號最多留 1200 點（串流 10 秒一點約 3.3 小時）
const LIVE_MAX_AGE = 5 * 864e5
const LIVE_MIN_GAP = 20e3 // REST 輪詢：同一段時間內不重複記點
const TICK_MIN_GAP = 10e3 // WebSocket：成交很密，10 秒收斂成一點
const FLUSH_MS = 1000 // 成交先進暫存，每秒才寫進 store，避免每筆都觸發重繪

const NOTICES = {
  premium:
    'Finnhub 免費方案沒有歷史 K 線（/stock/candle）權限，圖表改用即時成交累積的走勢。',
  'no-data': 'Finnhub 這段期間沒有 K 線資料，圖表改用即時成交累積的走勢。'
}

function loadLive () {
  try {
    const raw = JSON.parse(localStorage.getItem(LIVE_KEY)) || {}
    const cutoff = Date.now() - LIVE_MAX_AGE
    const out = {}
    for (const [symbol, points] of Object.entries(raw)) {
      if (!Array.isArray(points)) continue
      out[symbol] = points.filter((p) => Array.isArray(p) && p[0] > cutoff)
    }
    return out
  } catch {
    return {}
  }
}

export const useMarketStore = defineStore('market', () => {
  const settings = useSettingsStore()

  const symbols = MARKET_SYMBOLS
  const selected = ref(DEFAULT_SYMBOL)
  const range = ref(DEFAULT_RANGE)

  const quotes = ref({}) // symbol -> quote
  const pointsMap = ref({}) // `symbol:range` -> [{ t, value }]（candle / mock）
  const sourceMap = ref({}) // `symbol:range` -> 'candle' | 'mock' | 'live'
  const liveTicks = ref(loadLive()) // symbol -> [[t, value]]，輪詢報價累積

  const loading = ref(false) // 首次載入才顯示骨架
  const refreshing = ref(false) // 重新抓時畫面保留舊圖，只降透明度
  const error = ref('')
  const notice = ref('')
  const lastUpdated = ref(null)
  const marketStatus = ref(null)

  // WebSocket 串流狀態：off / connecting / open / reconnecting / unsupported
  const streamState = ref('off')
  const lastTickAt = ref(null)

  let timer = null
  let stream = null
  let flushTimer = null
  // 暫存故意不放在 reactive 裡：一秒可能有上百筆成交，不需要每筆都重繪
  const pendingTrades = new Map()

  // 沒有 key、也沒走後端代理時就用示範資料，介面照樣完整
  const isMock = computed(() => !settings.hasMarketAccess)

  // ── 即時走勢累積 ───────────────────────────────────────────
  function persistLive () {
    try {
      localStorage.setItem(LIVE_KEY, JSON.stringify(liveTicks.value))
    } catch {
      // localStorage 滿了就算了，圖表下次重抓即可
    }
  }

  /** 記一個點；minGap 內的重複資料直接丟掉 */
  function recordPoint (symbol, price, at, minGap) {
    const list = liveTicks.value[symbol] || []
    const last = list[list.length - 1]
    if (last && at - last[0] < minGap) return false
    const next = [...list, [at, price]].slice(-LIVE_MAX_POINTS)
    liveTicks.value = { ...liveTicks.value, [symbol]: next }
    return true
  }

  function recordTick (quote) {
    if (recordPoint(quote.symbol, quote.price, quote.at, LIVE_MIN_GAP)) persistLive()
  }

  function liveSeriesFor (symbol, rangeValue) {
    const cutoff = Date.now() - findRange(rangeValue).days * 864e5
    return (liveTicks.value[symbol] || [])
      .filter((p) => p[0] >= cutoff)
      .map((p) => ({ t: p[0], value: p[1] }))
  }

  /** 圖表要畫的序列。live 來源直接讀累積資料，所以會隨輪詢自動長長。 */
  function seriesFor (symbol, rangeValue = range.value) {
    const key = `${symbol}:${rangeValue}`
    const source = sourceMap.value[key] || null
    if (source === 'live') return { points: liveSeriesFor(symbol, rangeValue), source }
    return { points: pointsMap.value[key] || [], source }
  }

  const currentQuote = computed(() => quotes.value[selected.value] || null)
  const currentSeries = computed(() => seriesFor(selected.value))
  const currentRange = computed(() => findRange(range.value))

  /** 卡片上的迷你走勢：最後 24 點 */
  function sparkFor (symbol) {
    return seriesFor(symbol).points.slice(-24)
  }

  /** 該區間的漲跌（第一點 → 最後一點），與 currentQuote 的當日漲跌不同 */
  const rangeChange = computed(() => {
    const pts = currentSeries.value.points
    if (pts.length < 2) return null
    const first = pts[0].value
    const last = pts[pts.length - 1].value
    return {
      change: last - first,
      percent: first ? ((last - first) / first) * 100 : 0,
      from: pts[0].t,
      to: pts[pts.length - 1].t
    }
  })

  // ── 載入 ───────────────────────────────────────────────────
  async function loadQuotes () {
    if (isMock.value) {
      const next = {}
      for (const s of symbols) next[s.symbol] = mockQuote(s.symbol, range.value)
      quotes.value = next
      return
    }

    const results = await Promise.allSettled(
      symbols.map((s) => fetchQuote(s.symbol, settings.finnhubAuth))
    )
    const next = { ...quotes.value }
    let firstError = ''
    results.forEach((res, i) => {
      if (res.status === 'fulfilled') {
        next[symbols[i].symbol] = res.value
        recordTick(res.value)
      } else if (!firstError) {
        firstError = res.reason?.message || '報價載入失敗'
      }
    })
    quotes.value = next
    if (firstError && !results.some((r) => r.status === 'fulfilled')) throw new Error(firstError)
    error.value = firstError
  }

  async function loadSeries () {
    const r = range.value

    if (isMock.value) {
      const pts = { ...pointsMap.value }
      const src = { ...sourceMap.value }
      for (const s of symbols) {
        pts[`${s.symbol}:${r}`] = mockSeries({ symbol: s.symbol, range: r })
        src[`${s.symbol}:${r}`] = 'mock'
      }
      pointsMap.value = pts
      sourceMap.value = src
      notice.value = ''
      return
    }

    const results = await Promise.allSettled(
      symbols.map((s) => fetchSeries({ symbol: s.symbol, range: r }, settings.finnhubAuth))
    )
    const pts = { ...pointsMap.value }
    const src = { ...sourceMap.value }
    let degraded = ''
    let hardError = ''

    results.forEach((res, i) => {
      const key = `${symbols[i].symbol}:${r}`
      if (res.status === 'fulfilled') {
        pts[key] = res.value
        src[key] = 'candle'
        return
      }
      const code = res.reason?.code
      if (code === 'premium' || code === 'no-data') {
        // 拿不到歷史 K 線 → 改吃輪詢累積的即時走勢
        src[key] = 'live'
        degraded = degraded || code
      } else if (!hardError) {
        hardError = res.reason?.message || 'K 線載入失敗'
      }
    })

    pointsMap.value = pts
    sourceMap.value = src
    notice.value = degraded ? NOTICES[degraded] : ''
    if (hardError) error.value = hardError
  }

  async function loadStatus () {
    if (isMock.value) {
      marketStatus.value = mockMarketStatus()
      return
    }
    try {
      marketStatus.value = await fetchMarketStatus(settings.finnhubAuth)
    } catch {
      // 盤中狀態只是輔助資訊，抓不到就不顯示
      marketStatus.value = null
    }
  }

  /** silent = 背景輪詢，不清畫面、不搶錯誤訊息 */
  async function refresh ({ silent = false } = {}) {
    if (refreshing.value) return
    const firstLoad = !currentSeries.value.points.length && !currentQuote.value
    refreshing.value = true
    if (firstLoad && !silent) loading.value = true
    if (!silent) error.value = ''

    try {
      await Promise.all([loadQuotes(), loadSeries(), loadStatus()])
      lastUpdated.value = Date.now()
    } catch (err) {
      error.value = err.message || '大盤資料載入失敗'
    } finally {
      loading.value = false
      refreshing.value = false
    }
  }

  /** 頁面掛載時呼叫；已有資料就只在背景更新 */
  async function init () {
    if (currentSeries.value.points.length) {
      await refresh({ silent: true })
    } else {
      await refresh()
    }
  }

  function select (symbol) {
    if (selected.value === symbol) return
    selected.value = symbol
  }

  async function setRange (value) {
    if (range.value === value) return
    range.value = value
    // 換區間只補這個區間的序列，報價不用重抓
    refreshing.value = true
    try {
      await loadSeries()
    } finally {
      refreshing.value = false
    }
  }

  // ── WebSocket 即時成交 ─────────────────────────────────────
  function flushTrades () {
    if (!pendingTrades.size) return
    const next = { ...quotes.value }
    let touchedLive = false

    for (const [symbol, trade] of pendingTrades) {
      const prev = next[symbol]
      // 前一日收盤只有 REST /quote 拿得到，成交價只更新現價與漲跌
      const prevClose = prev?.prevClose ?? trade.price
      next[symbol] = {
        ...prev,
        symbol,
        price: trade.price,
        at: trade.at,
        prevClose,
        change: trade.price - prevClose,
        changePercent: prevClose ? ((trade.price - prevClose) / prevClose) * 100 : 0,
        high: Math.max(prev?.high ?? trade.price, trade.price),
        low: Math.min(prev?.low ?? trade.price, trade.price),
        streaming: true
      }
      if (recordPoint(symbol, trade.price, trade.at, TICK_MIN_GAP)) touchedLive = true
      lastTickAt.value = trade.at
    }

    pendingTrades.clear()
    quotes.value = next
    if (touchedLive) persistLive()
  }

  function startStream () {
    stopStream()
    if (isMock.value || !settings.marketStream) return

    const url = tradeStreamUrl(settings.finnhubAuth)
    if (!url) {
      streamState.value = 'unsupported'
      return
    }

    stream = createTradeStream({
      url,
      symbols: symbols.map((s) => s.symbol),
      onTrade: (trade) => pendingTrades.set(trade.symbol, trade),
      onState: (state) => { streamState.value = state }
    })
    flushTimer = setInterval(flushTrades, FLUSH_MS)
  }

  function stopStream () {
    if (flushTimer) clearInterval(flushTimer)
    flushTimer = null
    pendingTrades.clear()
    stream?.close()
    stream = null
    streamState.value = 'off'
  }

  function startAuto () {
    stopAuto()
    if (!settings.marketAutoRefresh) return
    const sec = Math.max(15, Number(settings.marketRefreshSec) || 60)
    timer = setInterval(() => refresh({ silent: true }), sec * 1000)
  }

  function stopAuto () {
    if (timer) clearInterval(timer)
    timer = null
  }

  function clearLive () {
    liveTicks.value = {}
    persistLive()
  }

  return {
    symbols,
    selected,
    range,
    quotes,
    loading,
    refreshing,
    error,
    notice,
    lastUpdated,
    marketStatus,
    streamState,
    lastTickAt,
    isMock,
    currentQuote,
    currentSeries,
    currentRange,
    rangeChange,
    seriesFor,
    sparkFor,
    init,
    refresh,
    select,
    setRange,
    startAuto,
    stopAuto,
    startStream,
    stopStream,
    clearLive
  }
})
