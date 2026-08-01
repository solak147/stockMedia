import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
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

// ── K 線快取 ─────────────────────────────────────────────────
// 重整後先把上次抓到的 K 線畫出來，再背景更新，省掉白畫面。
// 快取只是加速，不是資料來源：每次成功的 fetch 都會整段覆蓋掉，
// 尤其最後一根（日K 盤中就是今天）在快取裡一定是舊的。
const HISTORY_KEY = 'stock-media:market-history'
const HISTORY_VERSION = 1
// 超過一週的那一段先丟掉，重抓比修補中間缺的那幾根單純。
// 時效是每段各自算的：日K 一直在更新，不該讓放了很久的月K 跟著續命。
const HISTORY_TTL = 7 * 864e5

function loadHistoryCache () {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY))
    if (!raw || raw.version !== HISTORY_VERSION) return null

    const now = Date.now()
    const points = {}
    const at = {}
    for (const [key, bars] of Object.entries(raw.points || {})) {
      const ts = raw.at?.[key]
      if (!Array.isArray(bars) || !bars.length) continue
      if (!Number.isFinite(ts) || now - ts > HISTORY_TTL) continue
      points[key] = bars
      at[key] = ts
    }
    if (!Object.keys(points).length) return null

    return { points, at, barMode: raw.barMode || null }
  } catch {
    // 壞掉的 JSON、無痕模式讀不到：當作沒有快取
    return null
  }
}

export const useMarketStore = defineStore('market', () => {
  const settings = useSettingsStore()

  const symbols = MARKET_SYMBOLS
  const symbolList = symbols.map((s) => s.symbol)
  const selected = ref(DEFAULT_SYMBOL)
  const period = ref(DEFAULT_PERIOD)

  // 示範資料不進快取（每次重產就好，而且它的時間軸跟著現在跑），
  // 所以沒金鑰時也不用還原——還原了下一秒也會被 mock 蓋掉，只是閃一下。
  const cached = settings.hasMarketAccess ? loadHistoryCache() : null

  const quotes = ref({}) // symbol -> quote
  const historyMap = ref(cached ? { ...cached.points } : {}) // `symbol:period` -> [{ t, o, h, l, c }]
  const historySrc = ref(
    cached ? Object.fromEntries(Object.keys(cached.points).map((k) => [k, 'bars'])) : {}
  ) // `symbol:period` -> 'bars' | 'mock'
  const barMode = ref(cached?.barMode || null) // K 線實際用到的 feed 策略：sip / sip-delayed / iex

  // `symbol:period` -> 這段 K 線是什麼時候從 Alpaca 抓下來的（存回快取時要寫進去，
  // 時效才能一段一段各自算）
  const historyAt = ref(cached ? { ...cached.at } : {})
  // 還沒被這次的 fetch 蓋掉、直接從快取畫出來的那些段。
  // 用集合而不是比時間戳：兩者可能落在同一毫秒，比大小會分不出來。
  const fromCache = ref(new Set(cached ? Object.keys(cached.points) : []))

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
  /** 只存真實 K 線；沒有可存的（例如切回示範資料）就把快取清掉 */
  function saveHistoryCache () {
    const points = {}
    const at = {}
    for (const [key, bars] of Object.entries(historyMap.value)) {
      if (historySrc.value[key] !== 'bars' || !bars.length) continue
      if (!Number.isFinite(historyAt.value[key])) continue
      points[key] = bars
      at[key] = historyAt.value[key]
    }

    try {
      if (!Object.keys(points).length) {
        localStorage.removeItem(HISTORY_KEY)
        return
      }
      localStorage.setItem(
        HISTORY_KEY,
        JSON.stringify({
          version: HISTORY_VERSION,
          barMode: barMode.value,
          points,
          at
        })
      )
    } catch {
      // 無痕模式或空間不足。快取只是加速，寫不進去就整份放棄，
      // 免得留下半套資料下次被當成完整快取讀回來。
      try {
        localStorage.removeItem(HISTORY_KEY)
      } catch { /* 連刪都不行就算了 */ }
    }
  }

  // historyMap 每次都是整份換掉（不是原地改），所以淺層 watch 就夠
  watch(historyMap, saveHistoryCache)

  function historyFor (symbol, periodValue = period.value) {
    const key = `${symbol}:${periodValue}`
    return {
      points: historyMap.value[key] || [],
      source: historySrc.value[key] || null,
      // 這次還沒重抓、直接沿用上次存下來的：最後一根一定是舊的
      cachedAt: fromCache.value.has(key) ? historyAt.value[key] || null : null
    }
  }

  const currentQuote = computed(() => quotes.value[selected.value] || null)
  const currentHistory = computed(() => historyFor(selected.value))
  const currentPeriod = computed(() => findPeriod(period.value))

  /** 目前這張圖畫的是快取時，快取存下來的時間；已經重抓過就是 null */
  const historyCachedAt = computed(() => currentHistory.value.cachedAt)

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

  /**
   * 這個週期的 K 線還用不用重抓。
   *
   * 收盤後 K 線就定案了：最後一根不會再動，下一根要等明天開盤才出現，
   * 所以只要快取是「這次收盤之後」抓的，整晚（到隔天開盤前）都不必再打。
   * 盤中則一定要抓——最後一根正在跑，那正是使用者在看的那根。
   *
   * 假日不認（marketSession 沒有假日表），所以假日會照打；多打幾次而已，不會拿到錯的資料。
   */
  function historyIsFresh (p) {
    const s = session.value
    if (!s || s.isOpen) return false
    return symbolList.every((symbol) => {
      const at = historyAt.value[`${symbol}:${p}`]
      return Number.isFinite(at) && at > s.end
    })
  }

  async function loadHistory ({ force = false } = {}) {
    const p = period.value

    if (!isMock.value && !force && historyIsFresh(p)) {
      // 沿用快取。這時它跟重抓的結果一模一樣，所以不算「舊資料」，
      // 要把快取標記拿掉，免得畫面一直掛著「這是快取」的提示
      const stale = new Set(fromCache.value)
      for (const symbol of symbolList) stale.delete(`${symbol}:${p}`)
      fromCache.value = stale
      return
    }

    if (isMock.value) {
      const pts = { ...historyMap.value }
      const src = { ...historySrc.value }
      const at = { ...historyAt.value }
      const stale = new Set(fromCache.value)
      for (const s of symbols) {
        const key = `${s.symbol}:${p}`
        pts[key] = mockSeries({ symbol: s.symbol, period: p })
        src[key] = 'mock'
        // 示範資料不進快取，也不該算年紀
        delete at[key]
        stale.delete(key)
      }
      historyMap.value = pts
      historySrc.value = src
      historyAt.value = at
      fromCache.value = stale
      barMode.value = null
      return
    }

    // 最後一根是還在跑的那根（日K 盤中就是今天），每次輪詢都會用新的值蓋掉，
    // 所以會看到它的高低收隨盤變動；SIP 延遲那一級的話是慢 15 分鐘的版本。
    const { bars, mode } = await fetchSeries({ symbols: symbolList, period: p }, settings.alpacaAuth)
    barMode.value = mode

    const pts = { ...historyMap.value }
    const src = { ...historySrc.value }
    const at = { ...historyAt.value }
    const stale = new Set(fromCache.value)
    const now = Date.now()
    for (const symbol of symbolList) {
      const key = `${symbol}:${p}`
      pts[key] = bars[symbol] || []
      src[key] = 'bars'
      at[key] = now
      stale.delete(key) // 抓到新的了，這段就不再算快取
    }
    historyMap.value = pts
    historySrc.value = src
    historyAt.value = at
    fromCache.value = stale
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

  /**
   * silent = 背景輪詢，不清畫面、不搶錯誤訊息。
   * force  = 連收盤後也硬抓一次 K 線。預設綁在「不是背景輪詢」上：
   *          使用者自己按重新整理就該真的重抓，背景輪詢才省。
   */
  async function refresh ({ silent = false, force = !silent } = {}) {
    if (refreshing.value) return
    const firstLoad = !currentHistory.value.points.length && !currentQuote.value
    refreshing.value = true
    if (firstLoad && !silent) loading.value = true
    if (!silent) error.value = ''

    // 一項失敗不該讓另一項也沒資料，所以各自 settle，錯誤取第一個
    const results = await Promise.allSettled([loadQuotes(), loadHistory({ force }), loadClock()])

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
    // 換了帳號／feed，快取那份是別組金鑰拿到的，不能因為「收盤後」就跳過
    return refresh({ silent: true, force: true })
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
    historyCachedAt,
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
