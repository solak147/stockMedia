import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  DEFAULT_PERIOD,
  DEFAULT_SYMBOL,
  MARKET_SYMBOLS,
  barModeLabel,
  fetchClock,
  fetchSeries,
  fetchSnapshots,
  findPeriod,
  mockClock,
  mockQuote,
  mockSeries,
  resetBarMode
} from '@/services/alpaca'
import { currentSession } from '@/utils/marketSession'
import { useSettingsStore } from '@/stores/settings'

// ─────────────────────────────────────────────────────────────
// 總體概況只做歷史 K 線：
//   K 線 = Alpaca /v2/stocks/bars，週期（日／週／月）由篩選列決定，
//          feed 走 SIP（見 services/alpaca 的 BAR_MODES），
//          沒有 WebSocket 串流，也沒有分 K。
//   報價（hero、卡片數字）走 /v2/stocks/snapshots，靠 REST 輪詢更新。
// ─────────────────────────────────────────────────────────────

export const useMarketStore = defineStore('market', () => {
  const settings = useSettingsStore()

  const symbols = MARKET_SYMBOLS
  const symbolList = symbols.map((s) => s.symbol)
  const selected = ref(DEFAULT_SYMBOL)
  const period = ref(DEFAULT_PERIOD)

  const quotes = ref({}) // symbol -> quote
  const historyMap = ref({}) // `symbol:period` -> [{ t, o, h, l, c }]
  const historySrc = ref({}) // `symbol:period` -> 'bars' | 'mock'
  const barMode = ref(null) // K 線實際用到的 feed 策略：sip / sip-delayed / iex

  const loading = ref(false) // 首次載入才顯示骨架
  const refreshing = ref(false) // 重新抓時畫面保留舊圖，只降透明度
  const error = ref('')
  const lastUpdated = ref(null)
  const marketStatus = ref(null)

  let timer = null

  // 沒有金鑰、也沒走後端代理時就用示範資料，介面照樣完整
  const isMock = computed(() => !settings.hasMarketAccess)

  // ── 交易時段 ────────────────────────────────────────────────
  // 盤中狀態抓不到時的後備，以及示範報價的當日走勢用。
  // 每分鐘重算一次就夠（開盤／收盤時會換段）。
  const sessionTick = ref(Date.now())
  let sessionTimer = null

  const session = computed(() => currentSession(sessionTick.value))

  // ── 歷史 K 線 ───────────────────────────────────────────────
  function historyFor (symbol, periodValue = period.value) {
    const key = `${symbol}:${periodValue}`
    return {
      points: historyMap.value[key] || [],
      source: historySrc.value[key] || null
    }
  }

  const currentQuote = computed(() => quotes.value[selected.value] || null)
  const currentHistory = computed(() => historyFor(selected.value))
  const currentPeriod = computed(() => findPeriod(period.value))

  /** K 線 feed 的顯示名稱（'SIP' / 'SIP（延遲 15 分）' / 'IEX'） */
  const barFeedLabel = computed(() => barModeLabel(barMode.value))

  const notice = computed(() => {
    if (isMock.value) return ''
    const { points, source } = currentHistory.value
    if (source === 'bars' && !points.length) {
      return 'Alpaca 這段期間沒有 K 線資料（免費方案的歷史資料從 2016 年起）。'
    }
    // SIP 兩級都被打回來才會落到 IEX，這時開高低是失真的，要講清楚
    if (barMode.value === 'iex') {
      return 'K 線退回 IEX feed（帳號沒有 SIP 歷史資料的權限）。IEX 只涵蓋約 2~3% 的成交量，開高低與影線會偏離真實行情。'
    }
    return ''
  })

  /** 整段的漲跌（第一根開盤 → 最後一根收盤），與 currentQuote 的當日漲跌不同 */
  const windowChange = computed(() => {
    const pts = currentHistory.value.points
    if (pts.length < 2) return null
    const first = pts[0].o
    const last = pts[pts.length - 1].c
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
      for (const s of symbols) next[s.symbol] = mockQuote(s.symbol, session.value)
      quotes.value = next
      return
    }

    quotes.value = { ...quotes.value, ...(await fetchSnapshots(symbolList, settings.alpacaAuth)) }
  }

  async function loadHistory () {
    const p = period.value

    if (isMock.value) {
      const pts = { ...historyMap.value }
      const src = { ...historySrc.value }
      for (const s of symbols) {
        pts[`${s.symbol}:${p}`] = mockSeries({ symbol: s.symbol, period: p })
        src[`${s.symbol}:${p}`] = 'mock'
      }
      historyMap.value = pts
      historySrc.value = src
      barMode.value = null
      return
    }

    // 最後一根是還在跑的那根（日K 盤中就是今天），每次輪詢都會用新的值蓋掉，
    // 所以會看到它的高低收隨盤變動；SIP 延遲那一級的話是慢 15 分鐘的版本。
    const { bars, mode } = await fetchSeries({ symbols: symbolList, period: p }, settings.alpacaAuth)
    barMode.value = mode

    const pts = { ...historyMap.value }
    const src = { ...historySrc.value }
    for (const symbol of symbolList) {
      pts[`${symbol}:${p}`] = bars[symbol] || []
      src[`${symbol}:${p}`] = 'bars'
    }
    historyMap.value = pts
    historySrc.value = src
  }

  async function loadClock () {
    if (isMock.value) {
      marketStatus.value = mockClock(session.value)
      return
    }
    try {
      marketStatus.value = await fetchClock(settings.alpacaAuth)
    } catch {
      // /v2/clock 在 trading API 上，紙上／實盤選錯就會 403。
      // 盤中狀態只是輔助資訊，抓不到就退回自己算的交易時段。
      marketStatus.value = session.value
        ? { isOpen: session.value.isOpen, estimated: true }
        : null
    }
  }

  /** silent = 背景輪詢，不清畫面、不搶錯誤訊息 */
  async function refresh ({ silent = false } = {}) {
    if (refreshing.value) return
    const firstLoad = !currentHistory.value.points.length && !currentQuote.value
    refreshing.value = true
    if (firstLoad && !silent) loading.value = true
    if (!silent) error.value = ''

    // 一項失敗不該讓另一項也沒資料，所以各自 settle，錯誤取第一個
    const results = await Promise.allSettled([loadQuotes(), loadHistory(), loadClock()])

    // loadClock 自己吞錯（有推算的後備），所以只看前兩項決定成功與否；
    // 有失敗時時間戳留在上一次真的抓到資料的時間，才不會蓋掉錯誤訊息的語意
    const failed = results.slice(0, 2).find((r) => r.status === 'rejected')
    error.value = failed ? failed.reason?.message || '大盤資料載入失敗' : ''
    if (!failed) lastUpdated.value = Date.now()

    loading.value = false
    refreshing.value = false
  }

  /** 頁面掛載時呼叫；已有資料就只在背景更新 */
  async function init () {
    if (currentHistory.value.points.length) {
      await refresh({ silent: true })
    } else {
      await refresh()
    }
  }

  function select (symbol) {
    if (selected.value === symbol) return
    selected.value = symbol
  }

  /**
   * 換金鑰／換 feed／切換代理之後重抓。
   * K 線的 feed 策略也要歸零：換了帳號（或方案升級了）就該重新從 SIP 試一次，
   * 不然會一直沿用上一組金鑰被打回來的那一級。
   */
  function reloadForAuthChange () {
    resetBarMode()
    return refresh({ silent: true })
  }

  async function setPeriod (value) {
    if (period.value === value) return
    period.value = value
    // 換週期只補 K 線，報價不用重抓
    refreshing.value = true
    try {
      await loadHistory()
    } catch (err) {
      error.value = err.message || 'K 線載入失敗'
    } finally {
      refreshing.value = false
    }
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

  /** 每分鐘重算交易時段，盤中狀態的後備與示範報價才會跟著換段 */
  function startClock () {
    stopClock()
    sessionTick.value = Date.now()
    sessionTimer = setInterval(() => { sessionTick.value = Date.now() }, 60e3)
  }

  function stopClock () {
    if (sessionTimer) clearInterval(sessionTimer)
    sessionTimer = null
  }

  return {
    symbols,
    selected,
    period,
    quotes,
    loading,
    refreshing,
    error,
    notice,
    lastUpdated,
    marketStatus,
    isMock,
    barMode,
    barFeedLabel,
    currentQuote,
    currentHistory,
    currentPeriod,
    windowChange,
    session,
    historyFor,
    init,
    refresh,
    select,
    setPeriod,
    reloadForAuthChange,
    startAuto,
    stopAuto,
    startClock,
    stopClock
  }
})
