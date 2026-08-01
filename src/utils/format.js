// 大盤數字的顯示格式，圖表、卡片、表格共用同一套規則
const priceFmt = new Intl.NumberFormat('zh-TW', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
})

export function formatPrice (v) {
  return Number.isFinite(v) ? priceFmt.format(v) : '—'
}

/** 帶正負號的絕對變化，例如 +4.28 / -12.90 */
export function formatSigned (v) {
  if (!Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${priceFmt.format(Math.abs(v))}`
}

/** 帶正負號的百分比，例如 +0.72% */
export function formatPercent (v) {
  if (!Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%`
}

/** 依整段資料的時間跨度決定 x 軸 / tooltip 的時間格式 */
export function formatAxisTime (ts, spanMs) {
  const d = new Date(ts)
  if (!Number.isFinite(d.getTime())) return ''
  const day = 864e5
  if (spanMs <= 2 * day) {
    return d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })
  }
  if (spanMs <= 200 * day) {
    return d.toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })
  }
  return d.toLocaleDateString('zh-TW', { year: '2-digit', month: 'numeric' })
}

/**
 * 相對時間（新聞列表用）：一天以內講「幾分鐘／幾小時前」，
 * 再久就直接給日期——「37 小時前」還要自己換算，不如寫日期。
 */
export function formatRelativeTime (ts, now = Date.now()) {
  const diff = now - ts
  if (!Number.isFinite(diff)) return ''
  if (diff < 60e3) return '剛剛'
  if (diff < 36e5) return `${Math.floor(diff / 60e3)} 分鐘前`
  if (diff < 864e5) return `${Math.floor(diff / 36e5)} 小時前`

  const d = new Date(ts)
  const sameYear = d.getFullYear() === new Date(now).getFullYear()
  return d.toLocaleDateString('zh-TW', {
    year: sameYear ? undefined : 'numeric',
    month: 'numeric',
    day: 'numeric'
  })
}

export function formatFullTime (ts, spanMs) {
  const d = new Date(ts)
  if (!Number.isFinite(d.getTime())) return ''
  if (spanMs <= 2 * 864e5) {
    return d.toLocaleString('zh-TW', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    })
  }
  return d.toLocaleDateString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric' })
}
