import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { extractVideoId, summarizeVideo, summarizeVideoMock } from '@/services/youtube'
import { useSettingsStore } from './settings'

const HISTORY_KEY = 'stock-media:history'
const HISTORY_LIMIT = 50

function loadHistory () {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY)) || []
  } catch {
    return []
  }
}

export const useSummaryStore = defineStore('summary', () => {
  const settings = useSettingsStore()

  const input = ref('')
  const loading = ref(false)
  const error = ref('')
  const current = ref(null)
  const history = ref(loadHistory())

  const videoId = computed(() => extractVideoId(input.value))
  const canSubmit = computed(() => !!videoId.value && !loading.value)

  watch(history, (val) => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(val))
  }, { deep: true })

  async function run () {
    const id = videoId.value
    if (!id) {
      error.value = '請貼上有效的 YouTube 影片連結'
      return
    }

    loading.value = true
    error.value = ''
    try {
      const fn = settings.useMock ? summarizeVideoMock : summarizeVideo
      const result = await fn({ videoId: id, language: settings.language, style: settings.style })
      current.value = { ...result, videoId: result.videoId || id, createdAt: new Date().toISOString() }
      pushHistory(current.value)
    } catch (e) {
      error.value = e.message
      current.value = null
    } finally {
      loading.value = false
    }
  }

  function pushHistory (item) {
    history.value = [item, ...history.value.filter((h) => h.videoId !== item.videoId)]
      .slice(0, HISTORY_LIMIT)
  }

  function openFromHistory (item) {
    current.value = item
    input.value = item.videoId
  }

  function removeFromHistory (videoIdToRemove) {
    history.value = history.value.filter((h) => h.videoId !== videoIdToRemove)
  }

  function clearHistory () {
    history.value = []
  }

  function reset () {
    input.value = ''
    current.value = null
    error.value = ''
  }

  return {
    input,
    loading,
    error,
    current,
    history,
    videoId,
    canSubmit,
    run,
    openFromHistory,
    removeFromHistory,
    clearHistory,
    reset
  }
})
