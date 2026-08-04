import { httpsCallable } from 'firebase/functions'
import {
  firebaseFunctions,
  functionsErrorMessage,
  isFirebaseConfigured
} from './firebase'

/** 從各種 YouTube 網址格式抽出 videoId；抽不到回傳 null */
export function extractVideoId (input) {
  if (!input) return null
  const raw = input.trim()

  // 使用者直接貼 11 碼 ID
  if (/^[\w-]{11}$/.test(raw)) return raw

  try {
    const url = new URL(raw.startsWith('http') ? raw : `https://${raw}`)
    const host = url.hostname.replace(/^www\./, '')

    if (host === 'youtu.be') {
      return url.pathname.slice(1).split('/')[0] || null
    }
    if (host.endsWith('youtube.com')) {
      const v = url.searchParams.get('v')
      if (v) return v
      // /shorts/xxx、/embed/xxx、/live/xxx
      const m = url.pathname.match(/^\/(shorts|embed|live|v)\/([\w-]{11})/)
      if (m) return m[2]
    }
  } catch {
    return null
  }
  return null
}

export function thumbnailUrl (videoId) {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
}

export function watchUrl (videoId) {
  return `https://www.youtube.com/watch?v=${videoId}`
}

/**
 * 取得影片摘要 —— 打 Firebase Functions 的 callable `summarize`
 * （原始碼在 functions/index.js：YouTube 字幕 → OpenAI）。
 *
 * 送 { videoId, language, style }，回
 *   { videoId, title, channel, publishedAt, duration, summary, bullets[], tickers[],
 *     source, transcriptLang, isAutoCaption, model, usage, cached? }
 *
 * 用 callable 而不是 axios 打 /api 的原因：Firebase SDK 會自動帶 ID token，
 * 後端不用自己驗，前端也不用處理 CORS。所以這條路**不經過 vite 的 /api proxy**，
 * 本機要嘛連 emulator（VITE_FUNCTIONS_EMULATOR=true），要嘛直接打雲端的 function。
 *
 * 後端還沒部署好時，設定頁可切成 mock 模式先跑前端流程。
 */
export async function summarizeVideo ({ videoId, language = 'zh-TW', style = 'bullet' }) {
  if (!isFirebaseConfigured) {
    throw new Error('尚未設定 Firebase，摘要功能無法使用（可先到「設定」頁開 Mock 模式）。')
  }

  // 兩小時的影片會走分段摘要，跑好幾分鐘是正常的；SDK 預設 70 秒會先斷掉
  const call = httpsCallable(firebaseFunctions(), 'summarize', { timeout: 9 * 60 * 1000 })

  try {
    const { data } = await call({ videoId, language, style })
    return data
  } catch (err) {
    throw new Error(functionsErrorMessage(err))
  }
}

/** 前端開發用假資料，介面/流程可以先跑起來 */
export async function summarizeVideoMock ({ videoId }) {
  await new Promise((r) => setTimeout(r, 1200))
  return {
    videoId,
    title: '（Mock）美股本週回顧：科技股領漲，聯準會會議前市場觀望',
    channel: 'Mock Finance Channel',
    publishedAt: '2026-07-24T12:00:00Z',
    duration: '18:42',
    summary:
      '這是一段示範摘要。實際內容會由後端串接字幕擷取 + LLM 產生。\n\n' +
      '把 vite proxy 指向你的後端，或在「設定」頁關掉 mock 模式，即可改用真實 API。',
    bullets: [
      '大盤本週上漲，資金集中在半導體與雲端服務類股',
      '聯準會利率決議前市場交易量偏低，波動度指數下滑',
      '講者提醒財報季前後留意營收指引而非單看 EPS'
    ],
    tickers: ['NVDA', 'MSFT', 'TSM']
  }
}
