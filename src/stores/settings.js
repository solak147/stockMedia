import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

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

  watch([useMock, language, style], () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ useMock: useMock.value, language: language.value, style: style.value })
    )
  })

  return { useMock, language, style }
})
