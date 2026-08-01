import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  DEFAULT_TOPIC,
  NEWS_PAGE_SIZE,
  fetchNews,
  findTopic,
  mockNews,
  parseSymbols
} from '@/services/news'
import { useSettingsStore } from '@/stores/settings'

// ─────────────────────────────────────────────────────────────
// 財經新聞（Alpaca /v1beta1/news）
//
// 一次抓一頁（50 則），要更舊的再用 next_page_token 往下接（「載入更多」）。
// 主題（= 一組代號）換掉就是換一組條件重抓，翻頁的游標也要跟著歸零。
// 關鍵字是抓回來之後在前端篩的：Alpaca 沒有全文搜尋的參數。
// ─────────────────────────────────────────────────────────────

// ── 快取 ─────────────────────────────────────────────────────
// 跟 K 線同一個用意：重整後先把上次的列表畫出來，再背景更新。
// 只存第一頁；翻過的頁不存，重整後從第一頁重新接就好。
const CACHE_KEY = 'stock-media:news'
const CACHE_VERSION = 1
// 新聞的時效比 K 線短得多，放兩小時以上就沒有「最新」的意義了
const CACHE_TTL = 2 * 36e5
// 每組條件一份，留最近用過的幾組（切主題來回時不用重等）
const CACHE_MAX = 6

/** 自動更新的間隔。新聞不像報價會一直跳，5 分鐘一次就夠 */
const AUTO_MS = 5 * 60e3

// 這組條件在 2 分鐘內抓過就不再打（背景更新才適用，使用者自己按重新整理一律重抓）。
// 省的是「切到別頁再切回來」「主題按來按去」這種來回：那幾秒內新聞不會變，
// 打回來的會是一模一樣的 50 則。開得比 AUTO_MS 短，所以不會擋掉自動更新。
const FRESH_MS = 2 * 60e3

function loadCache () {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY))
    if (!raw || raw.version !== CACHE_VERSION) return {}

    const now = Date.now()
    const out = {}
    for (const [key, entry] of Object.entries(raw.entries || {})) {
      if (!Array.isArray(entry?.items) || !entry.items.length) continue
      if (!Number.isFinite(entry.at) || now - entry.at > CACHE_TTL) continue
      out[key] = { items: entry.items, at: entry.at }
    }
    return out
  } catch {
    // 壞掉的 JSON、無痕模式讀不到：當作沒有快取
    return {}
  }
}

export const useNewsStore = defineStore('news', () => {
  const settings = useSettingsStore()

  // 示範資料不進快取（每次重產就好，時間軸也跟著現在跑）
  const cache = settings.hasMarketAccess ? loadCache() : {}

  const topic = ref(DEFAULT_TOPIC)
  const customInput = ref('') // 使用者自己打的代號，會蓋掉主題
  const keyword = ref('') // 只在前端篩已載入的那些

  const items = ref([])
  const nextToken = ref(null)
  const loading = ref(false) // 首次載入才顯示骨架
  const refreshing = ref(false) // 重抓時畫面保留舊列表
  const loadingMore = ref(false)
  const error = ref('')
  const lastUpdated = ref(null)
  // 這批是直接從快取畫出來、還沒重抓的：時間標籤可能已經不新了
  const cachedAt = ref(null)

  let timer = null
  // 同一組條件併發時只認最後一次的結果，免得慢的請求蓋掉快的
  let seq = 0
  // 這個 session 裡抓過的結果，一組條件一份，只放在記憶體：
  // 切到別頁再切回來、主題按來按去都能原樣還原，連翻頁的游標一起。
  // 跟 localStorage 快取的差別就在游標與新鮮度——那份只有第一頁，也跨得過重整。
  const memo = {} // key -> { items, nextToken, at }

  const isMock = computed(() => !settings.hasMarketAccess)

  const customSymbols = computed(() => parseSymbols(customInput.value))
  const currentTopic = computed(() => findTopic(topic.value))

  /** 送給 Alpaca 的代號；自訂代號優先，空的才用主題那組 */
  const symbols = computed(() =>
    customSymbols.value.length ? customSymbols.value : currentTopic.value.symbols
  )

  /** 一組條件一個快取鍵 */
  const cacheKey = computed(() => (symbols.value.length ? symbols.value.join(',') : 'all'))

  const filtered = computed(() => {
    const kw = keyword.value?.trim().toLowerCase()
    if (!kw) return items.value
    return items.value.filter((n) =>
      [n.headline, n.summary, n.source, n.author, ...(n.symbols || [])]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(kw))
    )
  })

  const hasMore = computed(() => !!nextToken.value)

  const sourceLabel = computed(() => {
    if (isMock.value) return `示範資料 · ${items.value.length} 則`
    return items.value.length ? `Alpaca 新聞 · ${items.value.length} 則` : '無資料'
  })

  // ── 快取讀寫 ────────────────────────────────────────────────
  function saveCache () {
    if (isMock.value) return
    try {
      const raw = JSON.parse(localStorage.getItem(CACHE_KEY))
      const entries = raw?.version === CACHE_VERSION ? { ...raw.entries } : {}
      // 存第一頁就好；翻過的頁重整後重新接
      entries[cacheKey.value] = { items: items.value.slice(0, NEWS_PAGE_SIZE), at: Date.now() }

      // 超過上限就丟掉最舊的那幾組
      const keys = Object.keys(entries).sort((a, b) => entries[b].at - entries[a].at)
      const kept = {}
      for (const k of keys.slice(0, CACHE_MAX)) kept[k] = entries[k]

      localStorage.setItem(CACHE_KEY, JSON.stringify({ version: CACHE_VERSION, entries: kept }))
    } catch {
      // 無痕模式或空間不足。快取只是加速，寫不進去就整份放棄，
      // 免得留下半套資料下次被當成完整快取讀回來。
      try {
        localStorage.removeItem(CACHE_KEY)
      } catch { /* 連刪都不行就算了 */ }
    }
  }

  /** 這個 session 抓過的：連游標一起還原，所以還接得下去，也不用標成快取 */
  function showMemo () {
    const m = memo[cacheKey.value]
    if (!m) return false
    items.value = m.items
    nextToken.value = m.nextToken
    cachedAt.value = null
    return true
  }

  /** 退而求其次用 localStorage 的：只有第一頁、沒有游標，所以要標記成快取 */
  function showCached () {
    const entry = cache[cacheKey.value]
    if (!entry) return false
    items.value = entry.items
    cachedAt.value = entry.at
    nextToken.value = null // 快取沒存游標，翻頁要等重抓後的結果
    return true
  }

  /**
   * 這組條件手上這份還夠新嗎（夠新就不用再打一次）。
   * 只認 memo：localStorage 那份沒有游標，跳過重抓的話「載入更多」會消失，
   * 畫面會變成「已經到最後一則」——那是錯的，所以重整後一定要抓一次。
   */
  function isFresh () {
    const m = memo[cacheKey.value]
    return !!m && Date.now() - m.at < FRESH_MS
  }

  // ── 載入 ───────────────────────────────────────────────────
  /**
   * silent = 背景輪詢，不清畫面、不顯示骨架。
   * force  = 連「剛抓過」也硬抓一次。預設綁在「不是背景輪詢」上：
   *          使用者自己按重新整理就該真的重抓，背景更新才省。
   *
   * 每次都是抓第一頁，所以會把已經翻出來的舊新聞收回去——這是刻意的：
   * 混著接會讓中間出現一段時間空洞（新的插進來、舊的還在下面）。
   */
  async function load ({ silent = false, force = !silent } = {}) {
    // 這組條件兩分鐘內抓過就不打了，把那份原樣還原（含翻到第幾頁）。
    // 時間戳留當初抓的時間，不要蓋成現在——沒去打的話就不能說「剛更新」。
    if (!force && !isMock.value && isFresh()) {
      showMemo()
      lastUpdated.value = memo[cacheKey.value].at
      return
    }

    const mine = ++seq
    refreshing.value = true
    if (!silent) {
      if (!items.value.length) loading.value = true
      error.value = ''
    }

    try {
      const result = isMock.value
        ? { items: mockNews({ symbols: symbols.value, count: 12 }), nextToken: null }
        : await fetchNews({ symbols: symbols.value }, settings.alpacaAuth)

      if (mine !== seq) return // 條件已經換過了，這批結果不要
      items.value = result.items
      nextToken.value = result.nextToken
      cachedAt.value = null
      lastUpdated.value = Date.now()
      error.value = ''
      // 示範資料不記也不存：不然填完金鑰後會被新鮮窗擋住，畫面繼續停在假新聞上
      if (!isMock.value) {
        memo[cacheKey.value] = {
          items: items.value,
          nextToken: nextToken.value,
          at: lastUpdated.value
        }
        saveCache()
      }
    } catch (err) {
      if (mine !== seq) return
      // 有東西在畫面上（快取或上一批）就留著，只把錯誤講出來
      error.value = err.message || '新聞載入失敗'
      if (!items.value.length) nextToken.value = null
    } finally {
      if (mine === seq) {
        loading.value = false
        refreshing.value = false
      }
    }
  }

  /** 往更舊的方向接一頁 */
  async function loadMore () {
    if (loadingMore.value || !nextToken.value) return
    const mine = seq
    loadingMore.value = true
    try {
      if (isMock.value) return
      const result = await fetchNews(
        { symbols: symbols.value, pageToken: nextToken.value },
        settings.alpacaAuth
      )
      if (mine !== seq) return
      // 兩頁交界偶爾會重複同一則，用 id 擋掉
      const seen = new Set(items.value.map((n) => n.id))
      items.value = [...items.value, ...result.items.filter((n) => !seen.has(n.id))]
      nextToken.value = result.nextToken
      // 翻到第幾頁也記著，切回來時不用重翻。
      // at 沿用第一頁抓下來的時間：新鮮度算的是「最上面那幾則多舊」，跟翻了幾頁無關。
      const m = memo[cacheKey.value]
      if (m) memo[cacheKey.value] = { ...m, items: items.value, nextToken: nextToken.value }
    } catch (err) {
      if (mine === seq) error.value = err.message || '載入更多失敗'
    } finally {
      loadingMore.value = false
    }
  }

  /** 頁面掛載時呼叫；先把手上有的畫出來，再視新鮮度決定要不要重抓 */
  async function init () {
    // 這個 session 抓過就原樣還原，沒有才退回上次存在瀏覽器的那份
    if (!items.value.length && !showMemo()) showCached()
    await load({ silent: !!items.value.length })
  }

  /** 換條件：先清游標與錯誤，有東西頂著就先畫出來，再抓新的 */
  async function reload ({ force = false } = {}) {
    seq++ // 舊條件還在飛的請求作廢
    nextToken.value = null
    error.value = ''
    items.value = []
    cachedAt.value = null
    if (!showMemo()) showCached()
    await load({ silent: !!items.value.length, force })
  }

  function setTopic (value) {
    if (topic.value === value) return
    topic.value = value
    // 主題與自訂代號互斥：點了主題就把自訂的清掉，不然按了沒反應
    customInput.value = ''
    return reload()
  }

  function setCustom (value) {
    const next = String(value || '')
    // 比較解析後的結果：多打一個空白或逗號不該觸發重抓
    if (parseSymbols(next).join(',') === customSymbols.value.join(',')) {
      customInput.value = next
      return
    }
    customInput.value = next
    return reload()
  }

  /**
   * 換金鑰／切換代理之後重抓。
   * 要 force：剛剛可能是示範資料或另一組金鑰拿到的，不能因為「兩分鐘內抓過」就跳過。
   */
  function reloadForAuthChange () {
    for (const key of Object.keys(memo)) delete memo[key]
    return reload({ force: true })
  }

  function startAuto () {
    stopAuto()
    if (!settings.marketAutoRefresh) return
    timer = setInterval(() => load({ silent: true }), AUTO_MS)
  }

  function stopAuto () {
    if (timer) clearInterval(timer)
    timer = null
  }

  return {
    topic,
    customInput,
    keyword,
    items,
    filtered,
    loading,
    refreshing,
    loadingMore,
    hasMore,
    error,
    lastUpdated,
    cachedAt,
    isMock,
    symbols,
    customSymbols,
    currentTopic,
    sourceLabel,
    autoMs: AUTO_MS,
    init,
    load,
    loadMore,
    reload,
    setTopic,
    setCustom,
    reloadForAuthChange,
    startAuto,
    stopAuto
  }
})
