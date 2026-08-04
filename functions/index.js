// ─────────────────────────────────────────────────────────────
// summarize —— 影片摘要的後端（Firebase Functions v2, callable）
//
// 流程：videoId → 影片資訊（YouTube）＋字幕（第三方 API）→ OpenAI → 前端要的結構。
//
// 字幕為什麼不是自己抓：YouTube 從 2025 起在 timedtext 上要 PO token，
// 伺服器端拿到的是空 body（lib/youtube.js 開頭有完整記錄）。所以字幕外包給
// Supadata，沒設金鑰時就退回「只用標題＋影片說明」的降級模式，功能不會整個掛掉。
//
// 為什麼是 callable（onCall）而不是 onRequest：
//   - Firebase SDK 會自動帶 ID token，後端 request.auth 直接拿得到已驗證的
//     使用者（README 上「後端驗 Firebase ID token」那條 TODO 就是這個）。
//   - CORS 由 callable 協定自己處理，不用維護 allow-list。
//   - 前端不必先 getIdToken() 再手動塞 Authorization 標頭。
//   代價是不能用 curl 隨手打（要照 callable 的 { data: {...} } 格式），
//   而且 vite.config.js 的 /api proxy 對它沒作用 —— 本機請開 emulator。
//
// OpenAI 金鑰放 Secret Manager（defineSecret），不是 .env、也不是 functions.config()。
// ─────────────────────────────────────────────────────────────

import { HttpsError, onCall } from 'firebase-functions/v2/https'
import { logger, setGlobalOptions } from 'firebase-functions/v2'
import { defineBoolean, defineSecret, defineString } from 'firebase-functions/params'
import OpenAI from 'openai'

import { fetchVideo, toTimestampedText } from './lib/youtube.js'
import { fetchTranscript } from './lib/transcript.js'
import { summarizeVideo } from './lib/summarize.js'
import { cacheGet, cacheKey, cacheSet } from './lib/cache.js'

// asia-east1（彰化）離使用者最近；前端 getFunctions() 的 region 要跟這裡一致
setGlobalOptions({ region: 'asia-east1', maxInstances: 10 })

const OPENAI_API_KEY = defineSecret('OPENAI_API_KEY')

/**
 * 字幕來源（Supadata）。**沒設也能跑**，只是摘要會退回只看標題與影片說明。
 * 為什麼需要它：見檔案開頭。
 */
const SUPADATA_API_KEY = defineSecret('SUPADATA_API_KEY')

/**
 * native = 只拿現成字幕（1 credit）；auto / generate = 沒字幕就叫 Whisper 轉，
 * **每分鐘 2 credits**，一支一小時的影片就吃掉 120 credits（免費方案月配額 100）。
 * 所以預設 native，要開 auto 請自己看清楚帳單。
 */
const SUPADATA_MODE = defineString('SUPADATA_MODE', { default: 'native' })

/**
 * 模型可改，不用重寫程式碼。值寫在 functions/.env（params 機制，
 * 舊的 functions.config() 已經廢棄）。gpt-5.4-mini 是這個用途的甜蜜點。
 */
const OPENAI_MODEL = defineString('OPENAI_MODEL', { default: 'gpt-5.4-mini' })

/** 是否只有登入使用者能呼叫。預設要登入 —— 每次呼叫都在花 OpenAI 的錢 */
const REQUIRE_AUTH = defineBoolean('SUMMARY_REQUIRE_AUTH', { default: true })

const LANGUAGES = ['zh-TW', 'en', 'ja']
const STYLES = ['bullet', 'paragraph', 'detailed']
const VIDEO_ID_RE = /^[\w-]{11}$/

// 每個 instance、每個使用者一小時 20 次。跨 instance 不共用，所以是「防手滑」
// 等級的保護，不是嚴謹的配額；真要控管成本請在 OpenAI 後台設 usage limit。
const RATE_LIMIT = 20
const RATE_WINDOW_MS = 60 * 60 * 1000
const calls = new Map()

/** YouTube 那邊全掛、但第三方字幕拿得到時，用這個當底 */
function emptyVideo (videoId) {
  return {
    videoId,
    title: '',
    channel: '',
    publishedAt: '',
    duration: '',
    durationSec: 0,
    description: '',
    transcript: '',
    transcriptLang: null,
    isAuto: false,
    hasCaptionTrack: false,
    via: null
  }
}

function rateLimit (uid) {
  const now = Date.now()
  const recent = (calls.get(uid) || []).filter((t) => now - t < RATE_WINDOW_MS)
  if (recent.length >= RATE_LIMIT) return false
  recent.push(now)
  calls.set(uid, recent)
  return true
}

export const summarize = onCall(
  {
    secrets: [OPENAI_API_KEY, SUPADATA_API_KEY],
    // 兩小時的影片走 map-reduce 會跑好幾分鐘，預設 60 秒不夠
    timeoutSeconds: 540,
    memory: '512MiB',
    // 一路都在等外部 API（YouTube、OpenAI），開併發比多開 instance 划算。
    // concurrency > 1 需要至少 1 顆 CPU，512MiB 預設不到 1，所以要明講。
    cpu: 1,
    concurrency: 20
  },
  async (request) => {
    const uid = request.auth?.uid
    if (REQUIRE_AUTH.value() && !uid) {
      throw new HttpsError('unauthenticated', '請先登入再產生摘要。')
    }

    const { videoId, language = 'zh-TW', style = 'bullet' } = request.data || {}

    if (typeof videoId !== 'string' || !VIDEO_ID_RE.test(videoId)) {
      throw new HttpsError('invalid-argument', 'videoId 不是有效的 YouTube 影片 ID。')
    }
    if (!LANGUAGES.includes(language)) {
      throw new HttpsError('invalid-argument', `language 只能是 ${LANGUAGES.join(' / ')}。`)
    }
    if (!STYLES.includes(style)) {
      throw new HttpsError('invalid-argument', `style 只能是 ${STYLES.join(' / ')}。`)
    }

    if (!rateLimit(uid || request.rawRequest?.ip || 'anon')) {
      throw new HttpsError('resource-exhausted', '呼叫太頻繁了，請等一下再試。')
    }

    const model = OPENAI_MODEL.value()
    const key = cacheKey(videoId, language, style, model)
    const cached = cacheGet(key)
    if (cached) {
      logger.info(`cache hit: ${key}`)
      return { ...cached, cached: true }
    }

    // ── 1. 影片資訊（標題、頻道、長度、說明）────────────────
    // 抓不到不一定要放棄：只要字幕拿得到，還是能產摘要，只是卡片上少了標題。
    let video = null
    try {
      video = await fetchVideo(videoId, language)
    } catch (e) {
      logger.warn(`抓影片資訊失敗 ${videoId}: ${e.message}`)
    }

    if (video && video.durationSec > 4 * 60 * 60) {
      throw new HttpsError('invalid-argument', '影片超過 4 小時，目前不支援。')
    }

    // ── 2. 字幕 ───────────────────────────────────────────
    // youtube.js 幾乎一定拿不到（PO token），所以主力是 Supadata。
    let transcriptSource = video?.transcript ? 'youtube' : null
    const supadataKey = SUPADATA_API_KEY.value()

    if (!transcriptSource && !supadataKey) {
      // 沒設字幕來源時摘要會很淺，這件事要在 log 裡講清楚，不要讓人以為是模型變笨
      logger.warn(
        `沒有 SUPADATA_API_KEY，${videoId} 只能用標題與說明產摘要` +
          `（firebase functions:secrets:set SUPADATA_API_KEY）`
      )
    }

    if (!transcriptSource && supadataKey) {
      try {
        const { cues, lang } = await fetchTranscript({
          apiKey: supadataKey,
          videoId,
          language,
          mode: SUPADATA_MODE.value()
        })
        video = {
          ...(video || emptyVideo(videoId)),
          transcript: toTimestampedText(cues),
          transcriptLang: lang,
          // 第三方不會告訴我們是不是自動字幕，用 YouTube 那邊的資訊補
          isAuto: video?.isAuto ?? false
        }
        transcriptSource = 'supadata'
      } catch (e) {
        // 沒字幕、額度用完、金鑰錯 —— 都不讓整個請求失敗，退回 metadata 模式，
        // 但金鑰／額度問題要用 error 記下來，不然只會看到「摘要很淺」查不出原因。
        const level = /TRANSCRIPT_UNAVAILABLE|VIDEO_NOT_FOUND/.test(e.message) ? 'info' : 'error'
        logger[level](`Supadata 取字幕失敗 ${videoId}: ${e.message}`)
      }
    }

    if (!video) {
      throw new HttpsError(
        'not-found',
        '拿不到這支影片的資料，可能是私人／已刪除影片，或 YouTube 暫時擋住了請求。'
      )
    }
    if (!video.transcript && !video.title && !video.description) {
      throw new HttpsError('not-found', '這支影片既沒有字幕也讀不到任何資訊，無法產生摘要。')
    }

    logger.info(
      `${videoId} via=${video.via} 字幕=${transcriptSource || '無'}` +
        `(${video.transcriptLang || '-'}${video.isAuto ? ',自動' : ''}) ${video.transcript.length} 字`
    )

    // ── 3. OpenAI ─────────────────────────────────────────
    const apiKey = OPENAI_API_KEY.value()
    if (!apiKey) {
      // 自己先擋掉，不然 new OpenAI() 會丟一個「Missing credentials」的原生錯誤，
      // 前端只會看到 INTERNAL，查半天才發現是忘了設 secret
      logger.error('OPENAI_API_KEY 是空的：firebase functions:secrets:set OPENAI_API_KEY')
      throw new HttpsError('failed-precondition', '後端尚未設定 OpenAI 金鑰。')
    }
    const client = new OpenAI({ apiKey, maxRetries: 2 })

    let result
    try {
      result = await summarizeVideo(client, model, { video, language, style })
    } catch (e) {
      logger.error(`OpenAI 失敗 ${videoId}: ${e.message}`)
      if (e?.status === 401) {
        throw new HttpsError('failed-precondition', 'OpenAI 金鑰無效，請檢查 OPENAI_API_KEY。')
      }
      if (e?.status === 429) {
        throw new HttpsError('resource-exhausted', 'OpenAI 額度或速率上限已滿，請稍後再試。')
      }
      throw new HttpsError('internal', '產生摘要時失敗，請稍後再試。')
    }

    // ── 4. 回前端要的形狀（SummaryCard 直接吃）──────────────
    const payload = {
      videoId,
      title: video.title,
      channel: video.channel,
      publishedAt: video.publishedAt,
      duration: video.duration,
      summary: result.summary,
      bullets: result.bullets || [],
      tickers: (result.tickers || []).map((t) => String(t).toUpperCase()),
      // 前端用來提示「這支沒字幕，摘要只根據標題與說明」
      source: result.source,
      transcriptSource,
      transcriptLang: video.transcriptLang,
      isAutoCaption: video.isAuto,
      model: result.model,
      usage: result.usage
    }

    cacheSet(key, payload)
    return payload
  }
)
