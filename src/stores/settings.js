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

  // ── 大盤（Finnhub）─────────────────────────────────────────
  // 直接從瀏覽器打 finnhub.io 最快能跑，但 key 會出現在前端；
  // 正式環境把 finnhubViaBackend 開起來，改由 /api/finnhub 代理。
  const finnhubToken = ref(saved.finnhubToken ?? '')
  const finnhubViaBackend = ref(saved.finnhubViaBackend ?? false)
  const marketAutoRefresh = ref(saved.marketAutoRefresh ?? false)
  const marketRefreshSec = ref(saved.marketRefreshSec ?? 60)
  // WebSocket 即時成交串流。免費方案就有，也不吃 REST 額度，所以預設開著。
  const marketStream = ref(saved.marketStream ?? true)

  // 傳給 services/finnhub 的認證設定
  const finnhubAuth = computed(() => ({
    token: finnhubToken.value.trim(),
    viaBackend: finnhubViaBackend.value
  }))

  /** 有沒有辦法拿到真實資料（有 key，或走後端代理） */
  const hasMarketAccess = computed(
    () => finnhubViaBackend.value || !!finnhubToken.value.trim()
  )

  watch(
    [
      useMock,
      language,
      style,
      finnhubToken,
      finnhubViaBackend,
      marketAutoRefresh,
      marketRefreshSec,
      marketStream
    ],
    () => {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            useMock: useMock.value,
            language: language.value,
            style: style.value,
            finnhubToken: finnhubToken.value,
            finnhubViaBackend: finnhubViaBackend.value,
            marketAutoRefresh: marketAutoRefresh.value,
            marketRefreshSec: marketRefreshSec.value,
            marketStream: marketStream.value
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
    finnhubToken,
    finnhubViaBackend,
    marketAutoRefresh,
    marketRefreshSec,
    marketStream,
    finnhubAuth,
    hasMarketAccess
  }
})
