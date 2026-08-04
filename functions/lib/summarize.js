// ─────────────────────────────────────────────────────────────
// 字幕 → OpenAI → 前端要的摘要結構。
//
// 輸出用 Structured Outputs（json_schema + strict），不是「請你回 JSON」然後
// 自己 try/catch JSON.parse —— strict 模式是 API 端保證格式，省掉解析失敗的重試。
//
// 長影片走 map-reduce：字幕切段各自摘要，再把段落筆記合成最終結果。
// 一次全塞進去雖然放得下（context 夠大），但兩小時的逐字稿會讓模型只記得頭尾，
// 而且重跑一次很貴。
// ─────────────────────────────────────────────────────────────

import { logger } from 'firebase-functions/v2'

/** 超過這個長度就切段做 map-reduce（中文字幕約 2 字/秒，30k 字 ≈ 4 小時的一半） */
const MAX_SINGLE_CHARS = 30_000
/** 每段的目標長度 */
const CHUNK_CHARS = 20_000
/** 整支影片最多送這麼多字，再長就截斷（成本上限） */
const MAX_TOTAL_CHARS = 240_000

const LANGUAGES = {
  'zh-TW': '繁體中文（台灣用語）',
  en: 'English',
  ja: '日本語'
}

const STYLES = {
  bullet: '重點條列為主：summary 控制在 3–5 句的總結，重點放在 bullets（6–10 條）。',
  paragraph: 'summary 寫成 2–4 段、每段 3–5 句的短文，bullets 只留最關鍵的 4–6 條。',
  detailed:
    'summary 依影片推進順序分段詳述（可用時間戳如 [12:34] 標示段落），長度不設限但不要複製逐字稿；bullets 給 8–12 條。'
}

/** 前端 SummaryCard 直接吃這三個欄位 */
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'bullets', 'tickers'],
  properties: {
    summary: {
      type: 'string',
      description: '影片內容的完整摘要，依 style 指定的長度與分段方式撰寫。'
    },
    bullets: {
      type: 'array',
      description: '重點條列，每條是完整句子、可獨立閱讀，不要只寫關鍵字。',
      items: { type: 'string' }
    },
    tickers: {
      type: 'array',
      description:
        '影片明確提到的股票代號，大寫（美股如 NVDA、台股如 2330）。沒有明確提到就給空陣列，不要從公司名稱猜測代號以外的東西。',
      items: { type: 'string' }
    }
  }
}

function systemPrompt (language, style) {
  return [
    '你是專門處理股市與財經影片的摘要助理。',
    `輸出語言：${LANGUAGES[language] || language}。不論字幕原文是什麼語言，一律用這個語言輸出。`,
    `輸出風格：${STYLES[style] || STYLES.bullet}`,
    '',
    '規則：',
    '- 只根據提供的內容寫，沒講到的不要補、不要引用外部知識或即時行情。',
    '- 保留講者的數字、價位、日期與時間區間，不要四捨五入或含糊帶過。',
    '- 講者的看法要標成看法（例如「講者認為…」），不要寫成既成事實。',
    '- 字幕若是自動辨識，專有名詞與代號可能有錯字，依上下文合理判讀，判讀不出來就略過。',
    '- 不要加開場白、不要寫「這部影片…」的後設描述，直接給內容。',
    '- 不要給投資建議或買賣結論，講者自己說的除外（要標明是講者說的）。'
  ].join('\n')
}

function videoHeader (video) {
  return [
    `影片標題：${video.title || '（未提供）'}`,
    `頻道：${video.channel || '（未提供）'}`,
    video.duration ? `長度：${video.duration}` : '',
    video.publishedAt ? `發布日期：${video.publishedAt}` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

/** 依行切段，盡量不切斷句子（每行本來就是一個帶時間戳的段落） */
function splitChunks (text, size = CHUNK_CHARS) {
  const chunks = []
  let buf = ''
  for (const line of text.split('\n')) {
    if (buf && buf.length + line.length > size) {
      chunks.push(buf)
      buf = ''
    }
    buf += (buf ? '\n' : '') + line
  }
  if (buf) chunks.push(buf)
  return chunks
}

/** 是不是 reasoning 系列的模型（這類不吃 temperature，要給 reasoning.effort） */
function isReasoning (model) {
  return /^(gpt-5|o\d)/.test(model)
}

async function ask (client, model, { system, user, schema, maxTokens }) {
  const req = {
    model,
    instructions: system,
    input: user,
    max_output_tokens: maxTokens
  }

  if (isReasoning(model)) {
    // 摘要不需要深度推理，低 effort 省時間也省錢
    req.reasoning = { effort: 'low' }
  } else {
    req.temperature = 0.3
  }

  if (schema) {
    req.text = {
      format: { type: 'json_schema', name: 'video_summary', schema, strict: true }
    }
  }

  const res = await client.responses.create(req)

  // 出量被 max_output_tokens 砍斷時 output_text 會是半截 JSON，寧可明確失敗
  if (res.status === 'incomplete') {
    throw new Error(`OPENAI_INCOMPLETE:${res.incomplete_details?.reason || 'unknown'}`)
  }

  return { text: res.output_text || '', usage: res.usage }
}

/** map 階段：把一段字幕壓成筆記（純文字，不用 JSON，reduce 階段才要結構） */
async function summarizeChunk (client, model, { video, chunk, index, total, language }) {
  const { text, usage } = await ask(client, model, {
    system:
      '你是財經影片的逐段記錄員。把這一段字幕壓縮成條列筆記，' +
      `用${LANGUAGES[language] || language}輸出。保留所有數字、價位、日期、個股代號與講者的判斷，` +
      '每條前面標上該重點出現的時間戳。不要總結整支影片，只記錄這一段。',
    user: [
      videoHeader(video),
      `（這是第 ${index + 1} / ${total} 段字幕）`,
      '',
      chunk
    ].join('\n'),
    maxTokens: 2000
  })
  return { text, usage }
}

function addUsage (acc, usage) {
  if (!usage) return acc
  return {
    input_tokens: (acc.input_tokens || 0) + (usage.input_tokens || 0),
    output_tokens: (acc.output_tokens || 0) + (usage.output_tokens || 0),
    total_tokens: (acc.total_tokens || 0) + (usage.total_tokens || 0)
  }
}

/**
 * 產生摘要。
 * @returns {Promise<{ summary, bullets, tickers, source, model, usage }>}
 *   source: 'transcript'（有字幕）| 'metadata'（只有標題與說明）
 */
export async function summarizeVideo (client, model, { video, language, style }) {
  const system = systemPrompt(language, style)
  let usage = {}

  // ── 沒字幕：只能靠標題與影片說明，而且要讓使用者知道 ──────────
  if (!video.transcript) {
    const { text, usage: u } = await ask(client, model, {
      system:
        system +
        '\n\n注意：這支影片沒有可用的字幕，你只拿得到標題與影片說明。' +
        '請只整理這些資訊裡確實有的內容，並在 summary 第一句就說明「這支影片沒有字幕，以下僅根據標題與影片說明整理」。' +
        '不要臆測影片實際講了什麼。',
      user: [videoHeader(video), '', '影片說明：', video.description || '（沒有說明）'].join('\n'),
      schema: SCHEMA,
      maxTokens: 4000
    })
    usage = addUsage(usage, u)
    return { ...JSON.parse(text), source: 'metadata', model, usage }
  }

  // ── 有字幕 ────────────────────────────────────────────────
  let material = video.transcript
  let truncated = false
  if (material.length > MAX_TOTAL_CHARS) {
    material = material.slice(0, MAX_TOTAL_CHARS)
    truncated = true
    logger.warn(`字幕過長已截斷: ${video.videoId} (${video.transcript.length} 字)`)
  }

  let body
  if (material.length <= MAX_SINGLE_CHARS) {
    body = ['字幕（行首 [mm:ss] 是時間戳）：', material].join('\n')
  } else {
    // map：各段獨立摘要，彼此不相依，直接併發
    const chunks = splitChunks(material)
    logger.info(`字幕 ${material.length} 字，切成 ${chunks.length} 段做 map-reduce`)

    const notes = await Promise.all(
      chunks.map((chunk, index) =>
        summarizeChunk(client, model, {
          video,
          chunk,
          index,
          total: chunks.length,
          language
        })
      )
    )
    notes.forEach((n) => { usage = addUsage(usage, n.usage) })

    body = [
      '以下是這支影片依時間順序切段後的逐段筆記（不是完整字幕）：',
      ...notes.map((n, i) => `── 第 ${i + 1} 段 ──\n${n.text}`)
    ].join('\n\n')
  }

  // reduce：產出前端要的結構
  const { text, usage: u } = await ask(client, model, {
    system,
    user: [
      videoHeader(video),
      video.isAuto ? '（字幕來源：YouTube 自動辨識，可能有錯字）' : '',
      truncated ? '（字幕過長，以下內容只到影片中段為止）' : '',
      '',
      body
    ]
      .filter(Boolean)
      .join('\n'),
    schema: SCHEMA,
    maxTokens: style === 'detailed' ? 8000 : 4000
  })
  usage = addUsage(usage, u)

  return { ...JSON.parse(text), source: 'transcript', model, usage }
}
