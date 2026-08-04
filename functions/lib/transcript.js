// ─────────────────────────────────────────────────────────────
// 第三方字幕 API（Supadata）
//
// 為什麼要付錢給別人拿字幕：YouTube 的 timedtext / get_transcript 從 2025 起
// 要 PO token（播放器 JS 即時算的 proof-of-origin），伺服器端拿不到
// —— 空 body 或 FAILED_PRECONDITION，換 IP 也沒用（lib/youtube.js 開頭有記錄）。
// 自己在 function 裡跑 BotGuard 產 token 是另一條路，但相依很重、YouTube 一改版就壞，
// 所以這裡把「跟 YouTube 對抗」外包出去。
//
// 沒設 SUPADATA_API_KEY 時整個模組不會被呼叫，摘要會退回只用標題＋說明。
//
// 計價（會算在你的 credit 上，所以預設 mode=native）：
//   native   有現成字幕 = 1 credit
//   generate 沒字幕就用 Whisper 轉 = **每分鐘 2 credits**（一小時的影片 120 credits，
//            免費方案一個月才 100）
// 文件：https://docs.supadata.ai/get-transcript
// ─────────────────────────────────────────────────────────────

import { logger } from 'firebase-functions/v2'

const BASE = 'https://api.supadata.ai/v1/transcript'
/** 超過 20 分鐘的影片會轉成非同步 job，要自己 poll */
const POLL_INTERVAL_MS = 2000
const POLL_TIMEOUT_MS = 6 * 60 * 1000
const REQUEST_TIMEOUT_MS = 30_000

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function call (url, apiKey) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      headers: { 'x-api-key': apiKey },
      signal: ctrl.signal
    })
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      // 非 JSON（例如 502 的 HTML 錯誤頁）
    }
    return { status: res.status, json, text }
  } finally {
    clearTimeout(timer)
  }
}

/** Supadata 的錯誤 → 我們自己的 code，讓上層決定要不要退回 metadata 模式 */
function providerError (status, json) {
  const code = json?.error || json?.code || ''
  if (code === 'transcript-unavailable' || status === 206) {
    return new Error('TRANSCRIPT_UNAVAILABLE')
  }
  if (code === 'not-found') return new Error('VIDEO_NOT_FOUND')
  if (status === 401 || status === 403) return new Error('PROVIDER_AUTH')
  if (status === 429 || code === 'limit-exceeded') return new Error('PROVIDER_QUOTA')
  return new Error(`PROVIDER_ERROR:${status}:${code || json?.message || ''}`)
}

/** 等非同步 job 完成 */
async function waitForJob (jobId, apiKey) {
  const deadline = Date.now() + POLL_TIMEOUT_MS
  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS)
    const { status, json } = await call(`${BASE}/${jobId}`, apiKey)
    if (status !== 200) throw providerError(status, json)

    if (json?.status === 'completed') return json
    if (json?.status === 'failed') {
      throw new Error(`PROVIDER_JOB_FAILED:${json?.error || 'unknown'}`)
    }
    // queued / active → 繼續等
  }
  throw new Error('PROVIDER_TIMEOUT')
}

/**
 * 抓字幕。
 * @returns {Promise<{ cues: Array<{t:number,text:string}>, lang: string }>}
 * @throws Error 訊息是上面那些 code，上層要自己決定怎麼降級
 */
export async function fetchTranscript ({ apiKey, videoId, language = 'zh-TW', mode = 'native' }) {
  const params = new URLSearchParams({
    url: `https://www.youtube.com/watch?v=${videoId}`,
    // 只是「偏好」，沒有這個語言的字幕它會給原文（之後 LLM 會翻）
    lang: language.split('-')[0],
    mode,
    text: 'false' // 要逐句帶時間戳，不要一整坨純文字
  })

  const { status, json } = await call(`${BASE}?${params}`, apiKey)

  let payload
  if (status === 200) {
    payload = json
  } else if (status === 202 && json?.jobId) {
    logger.info(`Supadata 轉成非同步 job: ${json.jobId}`)
    payload = await waitForJob(json.jobId, apiKey)
  } else {
    throw providerError(status, json)
  }

  const content = payload?.content
  if (!Array.isArray(content) || !content.length) {
    throw new Error('TRANSCRIPT_UNAVAILABLE')
  }

  return {
    // offset 是毫秒
    cues: content
      .map((c) => ({ t: Math.round((c.offset || 0) / 1000), text: (c.text || '').trim() }))
      .filter((c) => c.text),
    lang: payload.lang || content[0]?.lang || null
  }
}
