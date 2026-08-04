// ─────────────────────────────────────────────────────────────
// 從 YouTube 取「影片資訊」與（盡量取）「字幕」。
//
// 為什麼不用官方 YouTube Data API：metadata 它拿得到，但**字幕內容拿不到** ——
// captions.download 需要影片擁有者的 OAuth token，第三方影片一律 403。
//
// 字幕的現況（2025 起）：
//   caption track 的 baseUrl（timedtext）與 youtubei 的 get_transcript 都要
//   **PO token** —— 播放器 JS 即時算出來的 proof-of-origin。純伺服器請求沒有它，
//   timedtext 會回 HTTP 200 但 **body 是空的**，get_transcript 回 FAILED_PRECONDITION。
//   換 IP、帶 cookie、帶 visitorData 都沒用（實測過）。
//   → 所以真正的字幕來源是 lib/transcript.js 的第三方 API；這裡只負責
//     metadata，順手試一下 timedtext（哪天 YouTube 放寬就省一次呼叫）。
//
// InnerTube 的 IOS / ANDROID client 也已經要 attestation（回 400
// FAILED_PRECONDITION），所以只留 WEB / MWEB 當備援；主要路徑是 watch 頁面。
//
// 全部失敗時**不要整個炸掉**：拿不到字幕就讓上層改用標題＋說明產摘要
// （回應的 source 會標成 'metadata'，卡片上也會寫出來）。
// ─────────────────────────────────────────────────────────────

import { logger } from 'firebase-functions/v2'

/** youtube.com 前端寫死在頁面裡的公開 InnerTube key，不是密鑰 */
const INNERTUBE_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8'
const PLAYER_URL = `https://www.youtube.com/youtubei/v1/player?key=${INNERTUBE_KEY}&prettyPrint=false`

const DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

// client 版本號會隨 YouTube 改版過期；過期時通常還是能用，真的壞了就更新這裡。
// IOS / ANDROID 已經拿掉：現在一律回 400 FAILED_PRECONDITION（要 app attestation）。
const CLIENTS = [
  {
    name: 'WEB',
    id: 1,
    ua: DESKTOP_UA,
    client: { clientName: 'WEB', clientVersion: '2.20250401.01.00' }
  },
  {
    name: 'MWEB',
    id: 2,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    client: { clientName: 'MWEB', clientVersion: '2.20250401.01.00' }
  }
]

const FETCH_TIMEOUT_MS = 15_000

async function fetchWithTimeout (url, init = {}, ms = FETCH_TIMEOUT_MS) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  try {
    return await fetch(url, { ...init, signal: ctrl.signal })
  } finally {
    clearTimeout(timer)
  }
}

/** 打一次 InnerTube player，回 playerResponse 或 null */
async function playerFromClient (videoId, c, hl) {
  const body = {
    videoId,
    contentCheckOk: true,
    racyCheckOk: true,
    context: {
      client: { ...c.client, hl, gl: 'TW', timeZone: 'Asia/Taipei', utcOffsetMinutes: 480 }
    }
  }

  const res = await fetchWithTimeout(PLAYER_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': c.ua,
      'x-youtube-client-name': String(c.id),
      'x-youtube-client-version': c.client.clientVersion,
      origin: 'https://www.youtube.com'
    },
    body: JSON.stringify(body)
  })

  if (!res.ok) {
    logger.debug(`innertube ${c.name} HTTP ${res.status}`)
    return null
  }
  return res.json()
}

/** 最後手段：抓 watch 頁面 HTML，把嵌在裡面的 ytInitialPlayerResponse 挖出來 */
async function playerFromWatchPage (videoId, hl) {
  const res = await fetchWithTimeout(
    `https://www.youtube.com/watch?v=${videoId}&hl=${hl}&bpctr=9999999999&has_verified=1`,
    {
      headers: {
        'user-agent': DESKTOP_UA,
        'accept-language': `${hl},en;q=0.8`,
        // 歐盟 IP 會被導去同意頁；這兩個 cookie 等同「已同意」
        cookie: 'CONSENT=YES+1; SOCS=CAI'
      }
    }
  )
  if (!res.ok) return null

  const html = await res.text()
  const m = html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\})\s*;\s*(?:var|<\/script>)/s)
  if (!m) return null
  try {
    return JSON.parse(m[1])
  } catch {
    return null
  }
}

/** playerResponse 裡有沒有我們要的東西（能播 + 有 videoDetails） */
function usable (pr) {
  if (!pr) return false
  const status = pr.playabilityStatus?.status
  return !!pr.videoDetails && (!status || status === 'OK')
}

/**
 * watch 頁面優先 —— 實測只有它穩定回得出 videoDetails，
 * innertube 的 WEB/MWEB 常常直接 UNPLAYABLE（機器人判定），只當備援。
 */
async function getPlayerResponse (videoId, hl) {
  try {
    const pr = await playerFromWatchPage(videoId, hl)
    if (usable(pr)) return { pr, via: 'watch-page' }
    logger.debug(`watch page 沒解到 playerResponse: ${videoId}`)
  } catch (e) {
    logger.debug(`watch page 失敗: ${e.message}`)
  }

  for (const c of CLIENTS) {
    try {
      const pr = await playerFromClient(videoId, c, hl)
      if (usable(pr)) return { pr, via: c.name }
      if (pr?.playabilityStatus?.status) {
        logger.debug(`innertube ${c.name}: ${pr.playabilityStatus.status}`)
      }
    } catch (e) {
      logger.debug(`innertube ${c.name} 失敗: ${e.message}`)
    }
  }
  return { pr: null, via: null }
}

// ── 字幕軌挑選 ──────────────────────────────────────────────

/**
 * 挑一條字幕軌。
 * 偏好順序：使用者要的語言（人工字幕 > 自動字幕）→ 中文 → 英文 → 第一條。
 * 不用 YouTube 的 tlang 自動翻譯（機翻品質差），語言交給 LLM 處理。
 */
function pickTrack (tracks, language) {
  if (!tracks?.length) return null

  const want = language.split('-')[0].toLowerCase()
  const score = (t) => {
    const code = (t.languageCode || '').toLowerCase()
    const auto = t.kind === 'asr'
    let s = 0
    if (code === language.toLowerCase()) s = 100
    else if (code.split('-')[0] === want) s = 90
    else if (code.startsWith('zh')) s = 60
    else if (code.startsWith('en')) s = 50
    else s = 10
    return auto ? s - 5 : s
  }

  return [...tracks].sort((a, b) => score(b) - score(a))[0]
}

/** json3 的 events → [{ t: 秒, text }]，過濾掉純換行與音效標記 */
function parseJson3 (json) {
  const out = []
  for (const ev of json.events || []) {
    const text = (ev.segs || [])
      .map((s) => s.utf8 || '')
      .join('')
      .replace(/\s+/g, ' ')
      .trim()
    if (!text || text === '[音樂]' || /^\[[^\]]*\]$/.test(text)) continue
    out.push({ t: Math.round((ev.tStartMs || 0) / 1000), text })
  }
  return out
}

/** 舊版 timedtext 的 XML 格式（json3 拿不到時的退路） */
function parseXml (xml) {
  const out = []
  const re = /<text start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g
  let m
  while ((m = re.exec(xml))) {
    const text = m[2]
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;#(\d+);/g, (_, d) => String.fromCharCode(+d))
      .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim()
    if (text) out.push({ t: Math.round(parseFloat(m[1])), text })
  }
  return out
}

async function fetchTrack (track) {
  const base = track.baseUrl
  if (!base) return []

  try {
    const res = await fetchWithTimeout(`${base}&fmt=json3`, {
      headers: { 'user-agent': DESKTOP_UA }
    })
    if (res.ok) {
      const text = await res.text()
      if (text.trim().startsWith('{')) {
        const cues = parseJson3(JSON.parse(text))
        if (cues.length) return cues
      }
    }
  } catch (e) {
    logger.debug(`timedtext json3 失敗: ${e.message}`)
  }

  try {
    const res = await fetchWithTimeout(base, { headers: { 'user-agent': DESKTOP_UA } })
    if (res.ok) return parseXml(await res.text())
  } catch (e) {
    logger.debug(`timedtext xml 失敗: ${e.message}`)
  }
  return []
}

// ── 輸出整理 ────────────────────────────────────────────────

function mmss (sec) {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  const pad = (n) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`
}

/**
 * 逐句字幕 → 帶時間戳的段落文字。
 *
 * 一句一行對 LLM 來說雜訊太多（而且 token 全花在時間戳上），
 * 所以每累積約 240 字才收一段，行首放這段開始的時間 —— 摘要就能引用時間點。
 */
export function toTimestampedText (cues, chunkChars = 240) {
  const lines = []
  let buf = ''
  let start = cues[0]?.t ?? 0

  for (const c of cues) {
    if (!buf) start = c.t
    buf += (buf ? ' ' : '') + c.text
    if (buf.length >= chunkChars) {
      lines.push(`[${mmss(start)}] ${buf}`)
      buf = ''
    }
  }
  if (buf) lines.push(`[${mmss(start)}] ${buf}`)
  return lines.join('\n')
}

/**
 * 取得影片資訊與字幕。
 * @returns {Promise<{
 *   videoId: string, title: string, channel: string, publishedAt: string,
 *   duration: string, durationSec: number, description: string,
 *   transcript: string, transcriptLang: string|null, isAuto: boolean,
 *   hasCaptionTrack: boolean, via: string|null
 * }>}
 * 抓不到影片時丟 Error（上層轉成 not-found）；只是沒字幕的話 transcript 會是空字串。
 */
export async function fetchVideo (videoId, language = 'zh-TW') {
  const hl = language.startsWith('zh') ? 'zh-TW' : language.split('-')[0]
  const { pr, via } = await getPlayerResponse(videoId, hl)

  if (!pr) {
    throw new Error('YOUTUBE_UNAVAILABLE')
  }

  const d = pr.videoDetails || {}
  const micro = pr.microformat?.playerMicroformatRenderer || {}
  const lengthSec = Number(d.lengthSeconds || micro.lengthSeconds || 0)

  const tracks = pr.captions?.playerCaptionsTracklistRenderer?.captionTracks
  const track = pickTrack(tracks, language)
  const cues = track ? await fetchTrack(track) : []

  if (track && !cues.length) {
    // 幾乎一定會走到這裡：timedtext 沒有 PO token 就回空 body。
    // 不是 warn，因為上層本來就準備好要改用第三方字幕 API。
    logger.debug(`timedtext 空的（缺 PO token）: ${videoId} (${track.languageCode})`)
  }

  return {
    videoId,
    title: d.title || micro.title?.simpleText || '',
    channel: d.author || micro.ownerChannelName || '',
    publishedAt: micro.publishDate || micro.uploadDate || '',
    duration: lengthSec ? mmss(lengthSec) : '',
    durationSec: lengthSec,
    description: (d.shortDescription || '').slice(0, 4000),
    transcript: cues.length ? toTimestampedText(cues) : '',
    transcriptLang: cues.length ? track.languageCode : null,
    isAuto: cues.length ? track.kind === 'asr' : false,
    // YouTube 說這支有字幕（只是我們拿不到內容）—— 第三方 API 應該抓得到
    hasCaptionTrack: !!track,
    via
  }
}
