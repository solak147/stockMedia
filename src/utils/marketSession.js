// ─────────────────────────────────────────────────────────────
// 美股交易時段（美東 09:30–16:00）
//
// 即時走勢的橫軸要先畫好、資料再長進去，所以需要知道「這一段時間軸是哪裡到哪裡」。
// 用 Intl 取美東牆上時間，日光節約自動處理；假日沒有資料來源，所以不認假日
// （遇到假日就是一條空的軸，不會畫錯資料）。
// ─────────────────────────────────────────────────────────────

const ET = 'America/New_York'
const OPEN_MINUTES = 9 * 60 + 30
const CLOSE_MINUTES = 16 * 60

const ET_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: ET,
  hourCycle: 'h23',
  weekday: 'short',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit'
})

function etParts (ms) {
  const out = {}
  for (const part of ET_FORMAT.formatToParts(new Date(ms))) out[part.type] = part.value
  return {
    year: +out.year,
    month: +out.month,
    day: +out.day,
    hour: +out.hour,
    minute: +out.minute,
    second: +out.second,
    weekday: out.weekday
  }
}

/** 某個時刻的美東 UTC 位移（毫秒） */
function etOffset (ms) {
  const p = etParts(ms)
  const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return asUTC - Math.floor(ms / 1000) * 1000
}

/** 把「美東某一天的第 N 分鐘」換成 epoch ms */
function etWallClock (year, month, day, minutes, referenceMs) {
  const asUTC = Date.UTC(year, month - 1, day, Math.floor(minutes / 60), minutes % 60)
  // 先用參考時刻的位移換算，再用換算結果自己的位移校正一次（跨日光節約邊界時才有差）
  const first = asUTC - etOffset(referenceMs)
  return asUTC - etOffset(first)
}

/**
 * 目前（或最近一個）交易時段。開盤前會退回前一個交易日，週末往回找到週五。
 * -> { start, end, isOpen }
 */
export function currentSession (now = Date.now()) {
  let cursor = now
  for (let i = 0; i < 8; i++) {
    const p = etParts(cursor)
    if (p.weekday !== 'Sat' && p.weekday !== 'Sun') {
      const start = etWallClock(p.year, p.month, p.day, OPEN_MINUTES, cursor)
      const end = etWallClock(p.year, p.month, p.day, CLOSE_MINUTES, cursor)
      // 還沒開盤就往前一天找；盤中與盤後都用這一天
      if (now >= start) return { start, end, isOpen: now < end }
    }
    cursor -= 864e5
  }
  return null
}
