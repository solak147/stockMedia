import { MARKET_SYMBOLS, apiError, request } from './alpaca'

// ─────────────────────────────────────────────────────────────
// Alpaca 財經新聞
//
// 端點：/v1beta1/news（data.alpaca.markets），免費方案就有，
// 目前的供稿來源是 Benzinga。跟行情不一樣，沒有 feed 的概念，
// 也沒有「不能查最近 15 分鐘」那種延遲限制，所以拿到的就是最新的。
//
// 一次最多 50 則，再往前要用 next_page_token 翻頁（頁面上的「載入更多」）。
// 內文（content）是整篇 HTML，列表用不到也很佔空間，所以 include_content=false，
// 只留 headline / summary，要看全文就開原文連結。
// ─────────────────────────────────────────────────────────────

/** Alpaca 單次上限 50，抓滿一頁省請求數 */
export const NEWS_PAGE_SIZE = 50

/**
 * 主題 = 一組代號。Alpaca 只吃 symbols，沒有分類，
 * 所以「產業／主題」就是自己挑一組代號送過去。
 * symbols 空陣列 = 不帶條件，拿全市場的新聞。
 */
export const NEWS_TOPICS = [
  { value: 'all', label: '全部市場', symbols: [], desc: '不限代號，Benzinga 的全市場新聞' },
  {
    value: 'index',
    label: '大盤 ETF',
    symbols: MARKET_SYMBOLS.map((s) => s.symbol),
    desc: '追蹤四大指數的 ETF：SPY／QQQ／DIA／IWM'
  },
  {
    value: 'megacap',
    label: '權值股',
    symbols: ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA'],
    desc: '影響大盤最重的七檔'
  },
  {
    value: 'macro',
    label: '利率與原物料',
    symbols: ['TLT', 'GLD', 'USO', 'UUP'],
    desc: '用 ETF 代理債券、黃金、原油、美元'
  }
]

export const DEFAULT_TOPIC = 'all'

export function findTopic (value) {
  return NEWS_TOPICS.find((t) => t.value === value) || NEWS_TOPICS[0]
}

/** 「AAPL, nvda tsla」→ ['AAPL','NVDA','TSLA']；上限 10 個，免得 URL 太長 */
export function parseSymbols (input) {
  return [...new Set(
    String(input || '')
      .toUpperCase()
      .split(/[^A-Z.]+/)
      .filter((s) => s.length >= 1 && s.length <= 6)
  )].slice(0, 10)
}

// ── 整理回傳 ─────────────────────────────────────────────────
const ENTITIES = {
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' '
}

/** summary 偶爾夾雜 HTML（連結、粗體）。列表是純文字，所以標籤拔掉、實體還原 */
function toText (raw) {
  if (!raw) return ''
  return String(raw)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (m) => ENTITIES[m] || m)
    .replace(/\s+/g, ' ')
    .trim()
}

/** 列表只放小圖；沒有 thumb 就退而求其次，都沒有就不放圖 */
function pickImage (images) {
  if (!Array.isArray(images)) return ''
  for (const size of ['thumb', 'small', 'large']) {
    const hit = images.find((i) => i?.size === size && i?.url)
    if (hit) return hit.url
  }
  return images.find((i) => i?.url)?.url || ''
}

function normalize (n) {
  const at = Date.parse(n?.created_at)
  const headline = toText(n?.headline)
  // 沒標題或沒時間的那筆排不進時間軸，也沒東西可讀，直接丟掉
  if (!headline || !Number.isFinite(at)) return null

  return {
    id: String(n.id ?? `${at}:${headline}`),
    headline,
    summary: toText(n.summary),
    author: toText(n.author),
    source: n.source || '',
    url: n.url || '',
    image: pickImage(n.images),
    // 一則新聞掛十幾個代號是常態，列表只顯示前幾個
    symbols: Array.isArray(n.symbols) ? n.symbols.filter(Boolean).slice(0, 6) : [],
    at
  }
}

/**
 * 一頁新聞（由新到舊）。
 * -> { items: [...], nextToken }
 * nextToken 傳回來就代表還有更舊的，拿去當下一次的 pageToken。
 */
export async function fetchNews ({ symbols = [], limit = NEWS_PAGE_SIZE, pageToken } = {}, auth) {
  const params = {
    limit: Math.min(Math.max(Number(limit) || NEWS_PAGE_SIZE, 1), 50),
    sort: 'desc',
    include_content: false,
    // 只有標題沒有內文的那些（多半是自動發稿）在列表上是空的一列，先擋掉
    exclude_contentless: true
  }
  if (symbols.length) params.symbols = symbols.join(',')
  if (pageToken) params.page_token = pageToken

  const d = await request('data', '/v1beta1/news', params, auth)
  const items = (d?.news || []).map(normalize).filter(Boolean)

  // 第一頁就空的才算沒資料；翻頁翻到底回空是正常結束，不該報錯
  if (!items.length && !pageToken) throw apiError('no-data', 'Alpaca 沒有回傳這組條件的新聞')

  return { items, nextToken: d?.next_page_token || null }
}

// ── Mock ────────────────────────────────────────────────────
// 沒有金鑰時照樣看得到完整版面。標題是固定的樣板，時間依現在往回排，
// 所以每次重整內容一樣、只有「幾分鐘前」會跟著走。
const MOCK_TEMPLATES = [
  ['{name}公布財報優於預期，盤後走高', '營收與每股盈餘雙雙超過分析師預估，管理層並上調全年財測。'],
  ['聯準會會議紀要公布：官員對降息步調意見分歧', '多數官員認為通膨回落速度仍需更多數據佐證，市場調整降息預期。'],
  ['{name}獲大型券商調升評等，目標價上看新高', '分析師認為市占率與毛利率同步改善，重申長線看多。'],
  ['美國就業數據優於預期，十年期公債殖利率走揚', '非農就業人數超出市場共識，勞動市場韌性推升殖利率。'],
  ['{name}宣布擴大庫藏股計畫', '董事會通過新一輪買回額度，並維持既有股利政策。'],
  ['科技股領漲大盤，市場聚焦本週財報', '半導體與雲端服務類股走勢強勢，資金重回成長股。'],
  ['{name}與供應鏈夥伴簽訂長約，鎖定明年產能', '雙方將共同投入產線擴充，預計明年下半年開始貢獻營收。'],
  ['原油庫存意外增加，油價回落', 'EIA 週報顯示庫存高於預期，能源類股承壓。'],
  ['{name}法說會釋出樂觀展望，機構同步調高預估', '管理層表示需求能見度延伸至明年上半年。'],
  ['通膨數據符合預期，美股三大指數收紅', '核心 CPI 年增率持平前月，市場鬆一口氣。']
]

const MOCK_SOURCES = ['benzinga', 'benzinga', 'globe newswire']

/** 假新聞列表。symbols 有給就掛在新聞上，讓標籤那一列也看得到東西 */
export function mockNews ({ symbols = [], count = 12, offset = 0, now = Date.now() } = {}) {
  const pool = symbols.length ? symbols : MARKET_SYMBOLS.map((s) => s.symbol)

  return Array.from({ length: count }, (_, i) => {
    const idx = offset + i
    const [title, summary] = MOCK_TEMPLATES[idx % MOCK_TEMPLATES.length]
    const symbol = pool[idx % pool.length]
    const name = MARKET_SYMBOLS.find((s) => s.symbol === symbol)?.index || symbol

    return {
      id: `mock-${idx}`,
      headline: title.replace('{name}', name),
      summary,
      author: '示範資料',
      source: MOCK_SOURCES[idx % MOCK_SOURCES.length],
      url: '',
      image: '',
      symbols: [symbol],
      // 越往後間隔越大，時間軸看起來像真的新聞流
      at: now - (idx + 1) * (18 + idx * 7) * 60e3,
      mock: true
    }
  })
}
