import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

const STORAGE_KEY = 'stock-media:settings'

function load () {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}
  } catch {
    return {}
  }
}

export const useSettingsStore = defineStore('settings', () => {
  const saved = load()

  // 後端還沒接上時用假資料跑前端流程
  const useMock = ref(saved.useMock ?? true)
  const language = ref(saved.language ?? 'zh-TW')
  const style = ref(saved.style ?? 'bullet')

  // ── 大盤（Alpaca）───────────────────────────────────────────
  // data.alpaca.markets 與 paper-api 都有開 CORS、也允許帶 APCA-API-* 標頭，
  // 所以瀏覽器直接打最快能跑，但金鑰會出現在前端；
  // 正式環境把 alpacaViaBackend 開起來，改由 /api/alpaca 代理。
  const alpacaKey = ref(saved.alpacaKey ?? '')
  const alpacaSecret = ref(saved.alpacaSecret ?? '')
  // 免費方案（Basic）只有 iex；sip 要付費方案
  const alpacaFeed = ref(saved.alpacaFeed ?? 'iex')
  // /v2/clock 在 trading API 上，紙上交易與實盤是不同的網域
  const alpacaPaper = ref(saved.alpacaPaper ?? true)
  const alpacaViaBackend = ref(saved.alpacaViaBackend ?? false)
  const marketAutoRefresh = ref(saved.marketAutoRefresh ?? false)
  const marketRefreshSec = ref(saved.marketRefreshSec ?? 60)

  // 傳給 services/alpaca 的認證設定
  const alpacaAuth = computed(() => ({
    key: alpacaKey.value.trim(),
    secret: alpacaSecret.value.trim(),
    feed: alpacaFeed.value,
    paper: alpacaPaper.value,
    viaBackend: alpacaViaBackend.value
  }))

  /** 有沒有辦法拿到真實資料（金鑰齊了，或走後端代理） */
  const hasMarketAccess = computed(
    () => alpacaViaBackend.value || !!(alpacaKey.value.trim() && alpacaSecret.value.trim())
  )

  watch(
    [
      useMock,
      language,
      style,
      alpacaKey,
      alpacaSecret,
      alpacaFeed,
      alpacaPaper,
      alpacaViaBackend,
      marketAutoRefresh,
      marketRefreshSec
    ],
    () => {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            useMock: useMock.value,
            language: language.value,
            style: style.value,
            alpacaKey: alpacaKey.value,
            alpacaSecret: alpacaSecret.value,
            alpacaFeed: alpacaFeed.value,
            alpacaPaper: alpacaPaper.value,
            alpacaViaBackend: alpacaViaBackend.value,
            marketAutoRefresh: marketAutoRefresh.value,
            marketRefreshSec: marketRefreshSec.value
          })
        )
      } catch {
        // 無痕模式或空間不足時寫不進去，不要讓整個 watcher 炸掉
      }
    }
  )

  return {
    useMock,
    language,
    style,
    alpacaKey,
    alpacaSecret,
    alpacaFeed,
    alpacaPaper,
    alpacaViaBackend,
    marketAutoRefresh,
    marketRefreshSec,
    alpacaAuth,
    hasMarketAccess
  }
})
