// ─────────────────────────────────────────────────────────────
// Finnhub 即時成交串流（WebSocket）
//
// 免費方案就包含 WebSocket（上限 50 檔），而且不吃 REST 那 60 次／分的額度，
// 所以「即時累積」的走勢改由這裡餵，比每 60 秒輪詢一次 /quote 密得多。
// 注意這仍然不是歷史 K 線：只能從連上線的那一刻開始累積。
// ─────────────────────────────────────────────────────────────

export const FINNHUB_WS = 'wss://ws.finnhub.io'

/** 走後端代理時連自家的 /api/finnhub/ws，key 才不會出現在前端 */
export function tradeStreamUrl ({ token, viaBackend }) {
  if (viaBackend) {
    if (typeof location === 'undefined') return null
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${proto}//${location.host}/api/finnhub/ws`
  }
  return token ? `${FINNHUB_WS}?token=${encodeURIComponent(token)}` : null
}

const MAX_BACKOFF = 30000

/**
 * 訂閱一組代號的成交價。
 *   onTrade({ symbol, price, at })  at = 毫秒（Finnhub 的 trade.t 就是毫秒）
 *   onState('connecting' | 'open' | 'reconnecting' | 'unsupported' | 'off')
 * 回傳 { close() }。斷線會自己重連（指數退避，上限 30 秒）。
 */
export function createTradeStream ({ url, symbols, onTrade, onState = () => {} }) {
  if (!url || typeof WebSocket === 'undefined') {
    onState('unsupported')
    return { close () {} }
  }

  let ws = null
  let stopped = false
  let attempt = 0
  let timer = null

  function connect () {
    if (stopped) return
    onState(attempt ? 'reconnecting' : 'connecting')

    try {
      ws = new WebSocket(url)
    } catch {
      scheduleRetry()
      return
    }

    ws.onopen = () => {
      attempt = 0
      onState('open')
      for (const symbol of symbols) {
        ws.send(JSON.stringify({ type: 'subscribe', symbol }))
      }
    }

    ws.onmessage = (event) => {
      let msg
      try {
        msg = JSON.parse(event.data)
      } catch {
        return
      }
      // 另外還會收到 { type: 'ping' }，忽略即可
      if (msg?.type !== 'trade' || !Array.isArray(msg.data)) return
      for (const d of msg.data) {
        if (!d?.s || !Number.isFinite(d.p)) continue
        onTrade({ symbol: d.s, price: d.p, at: d.t || Date.now() })
      }
    }

    ws.onerror = () => {
      // onclose 一定會跟著來，重連邏輯集中在那裡
    }

    ws.onclose = () => {
      if (stopped) return
      scheduleRetry()
    }
  }

  function scheduleRetry () {
    attempt += 1
    const delay = Math.min(1000 * 2 ** (attempt - 1), MAX_BACKOFF)
    onState('reconnecting')
    timer = setTimeout(connect, delay)
  }

  connect()

  return {
    close () {
      stopped = true
      clearTimeout(timer)
      try {
        if (ws?.readyState === WebSocket.OPEN) {
          for (const symbol of symbols) {
            ws.send(JSON.stringify({ type: 'unsubscribe', symbol }))
          }
        }
        ws?.close()
      } catch {
        // 已經斷了就不用管
      }
      onState('off')
    }
  }
}
