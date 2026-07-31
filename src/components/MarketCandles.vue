<template>
  <div class="candles" :class="{ 'candles--dimmed': dimmed }">
    <!--
      canvas 圖不像 SVG 能逐點聚焦，所以這裡只給讀螢幕軟體一段摘要，
      逐根的數值靠外面的「看數值」表格（大圖與表格是同一份資料）。
    -->
    <div
      ref="host"
      class="candles__host"
      :style="{ height: `${height}px` }"
      role="img"
      :aria-label="ariaLabel"
    />

    <!-- 游標讀數：canvas 沒有 hover 的 DOM，所以自己畫一條 legend -->
    <div v-if="legend" class="legend">
      <span class="legend__time tnum">{{ legend.time }}</span>
      <span class="legend__ohlc tnum">
        <span>開 {{ formatPrice(legend.o) }}</span>
        <span>高 {{ formatPrice(legend.h) }}</span>
        <span>低 {{ formatPrice(legend.l) }}</span>
        <span class="legend__close">收 {{ formatPrice(legend.c) }}</span>
      </span>
      <span class="legend__delta tnum" :class="legend.dir">{{ legend.changeLabel }}</span>
    </div>

    <!-- 沒資料時圖框照樣在，提示疊上去而不是取代整張圖 -->
    <div v-if="!bars.length" class="candles__note">
      <slot name="empty">尚無資料</slot>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useQuasar } from 'quasar'
import { CandlestickSeries, CrosshairMode, TickMarkType, createChart } from 'lightweight-charts'
import { formatPercent, formatPrice } from '@/utils/format'

// ─────────────────────────────────────────────────────────────
// 歷史 K 線，畫圖交給 TradingView Lightweight Charts。
// 縮放、拖曳、十字線、價格軸都是套件給的；這個元件只負責三件事：
//   1. 把 { t: ms, o, h, l, c } 轉成套件要的 { time: 秒, open… }
//   2. 把設計 token（CSS 變數）餵進去，明暗主題切換時重新套用
//   3. 時間標籤自己格式化成 zh-TW 的本地時間（套件預設是 UTC）
// ─────────────────────────────────────────────────────────────

const props = defineProps({
  /** [{ t: ms, o, h, l, c }]，時間由舊到新 */
  points: { type: Array, default: () => [] },
  height: { type: Number, default: 320 },
  /** 給 aria-label 用的序列名稱 */
  label: { type: String, default: '歷史 K 線' },
  /** 重新抓資料時降透明度，不換骨架、不跳版 */
  dimmed: Boolean
})

const $q = useQuasar()

const host = ref(null)
// 圖表與序列是套件的實例，不需要深層響應（也不該被 Proxy 包住）
const chart = shallowRef(null)
const series = shallowRef(null)
const legend = ref(null)

const DAY = 864e5

/** 套件要 UNIX 秒；順序與唯一性是硬要求（不然 setData 會丟 assertion） */
const bars = computed(() => {
  const seen = new Map()
  for (const p of props.points) {
    if (!Number.isFinite(p?.t) || !Number.isFinite(p?.c)) continue
    seen.set(Math.floor(p.t / 1000), {
      time: Math.floor(p.t / 1000),
      open: Number.isFinite(p.o) ? p.o : p.c,
      high: Number.isFinite(p.h) ? p.h : p.c,
      low: Number.isFinite(p.l) ? p.l : p.c,
      close: p.c
    })
  }
  return [...seen.values()].sort((a, b) => a.time - b.time)
})

/**
 * 一根 K 涵蓋多久，決定讀數要細到什麼程度。
 * 這裡不用 utils/format 的「照整段跨度決定」：月 K 跨十年、日 K 跨半年，
 * 但一根月 K 講的是某個月、一根日 K 講的是某一天，看的是週期而不是跨度。
 */
const grain = computed(() => {
  const n = bars.value.length
  if (n < 2) return 'day'
  const step = ((bars.value[n - 1].time - bars.value[0].time) / (n - 1)) * 1000
  if (step < DAY) return 'time'
  return step < 20 * DAY ? 'day' : 'month'
})

const intraday = computed(() => grain.value === 'time')

const fmtDateTime = new Intl.DateTimeFormat('zh-TW', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
})
const fmtDate = new Intl.DateTimeFormat('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric' })
const fmtMonth = new Intl.DateTimeFormat('zh-TW', { year: 'numeric', month: 'long' })
const fmtHourMin = new Intl.DateTimeFormat('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })

/** 一根 K 的時間怎麼唸（游標讀數與 aria 用） */
function barTime (ms) {
  const d = new Date(ms)
  if (grain.value === 'time') return fmtDateTime.format(d)
  if (grain.value === 'month') return fmtMonth.format(d)
  return fmtDate.format(d)
}

/**
 * x 軸刻度。套件會告訴我們這一格代表的是年／月／日／時，
 * 照它給的層級標就不會出現「23/8」這種年月日分不出來的標籤
 * （年份那格已經把年講清楚了，月那格只要講月）。
 */
function tickLabel (time, tickMarkType) {
  const d = new Date(time * 1000)
  switch (tickMarkType) {
    case TickMarkType.Year: return `${d.getFullYear()}`
    case TickMarkType.Month: return `${d.getMonth() + 1}月`
    case TickMarkType.DayOfMonth: return `${d.getDate()}`
    default: return fmtHourMin.format(d)
  }
}

const ariaLabel = computed(() => {
  const n = bars.value.length
  if (!n) return `${props.label}，尚無資料。`
  const first = barTime(bars.value[0].time * 1000)
  const last = barTime(bars.value[n - 1].time * 1000)
  return `${props.label}，${first} 至 ${last}，共 ${n} 根。逐根的開高低收請看下方的數值表格。`
})

// ── 設計 token ───────────────────────────────────────────────
// 顏色寫在 css/app.sass 的 CSS 變數裡（明暗兩套），
// 套件只吃字串，所以每次主題變動都要重新讀一次再 applyOptions。
function token (name, fallback = '') {
  if (typeof window === 'undefined') return fallback
  const v = getComputedStyle(document.body).getPropertyValue(name).trim()
  return v || fallback
}

function chartOptions () {
  const axis = token('--chart-axis', 'rgba(15,23,42,.16)')
  const grid = token('--chart-grid', 'rgba(15,23,42,.07)')
  const text3 = token('--text-3', '#98a2b8')

  return {
    autoSize: true,
    layout: {
      // 透明底才吃得到 surface 的顏色（明暗兩套都不用另外設）
      background: { color: 'transparent' },
      textColor: text3,
      fontFamily: getComputedStyle(document.body).fontFamily,
      fontSize: 11
    },
    grid: {
      vertLines: { color: grid },
      horzLines: { color: grid }
    },
    rightPriceScale: {
      borderColor: axis,
      // 上下各留 8% 空白，K 線才不會貼著邊
      scaleMargins: { top: 0.08, bottom: 0.08 }
    },
    timeScale: {
      borderColor: axis,
      timeVisible: intraday.value,
      secondsVisible: false,
      tickMarkFormatter: tickLabel
    },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: axis, width: 1, style: 0, labelBackgroundColor: text3 },
      horzLine: { color: axis, width: 1, style: 0, labelBackgroundColor: text3 }
    },
    localization: {
      locale: 'zh-TW',
      priceFormatter: formatPrice,
      timeFormatter: (time) => barTime(time * 1000)
    }
  }
}

/**
 * 漲＝空心（實體填表面色，只看到框）、跌＝實心。
 * 紅綠對色弱使用者分辨不出來，所以實心／空心才是主要的區分方式。
 */
function seriesOptions () {
  const up = token('--chart-up', '#006300')
  const down = token('--chart-down', '#c92a2a')
  const surface = token('--bg-surface', '#ffffff')

  return {
    upColor: surface,
    borderUpColor: up,
    wickUpColor: up,
    downColor: down,
    borderDownColor: down,
    wickDownColor: down,
    borderVisible: true,
    priceLineColor: token('--chart-axis', 'rgba(15,23,42,.16)'),
    priceLineStyle: 2, // 虛線：最新收盤的水平參考線
    lastValueVisible: true
  }
}

function applyTheme () {
  chart.value?.applyOptions(chartOptions())
  series.value?.applyOptions(seriesOptions())
}

// ── 初始縮放 ─────────────────────────────────────────────────
/**
 * 一根 K 初次顯示時至少要占多少像素。
 * 太窄的話實體會細到看不出空心／實心（那是漲跌的主要線索），影線也糊成一片，
 * 所以根數多到塞不下時不硬擠進一個畫面 —— 顯示最近的一段，其餘往左拖。
 * 日 K 半年有 ~126 根，在 1080px 的版面上硬塞是一根 7.8px；這裡給到 12px。
 */
const MIN_BAR_PX = 12

/** 價格軸大約吃掉的寬度。估算用，只影響初始顯示幾根 */
const PRICE_SCALE_PX = 64

function frameData () {
  const ts = chart.value?.timeScale()
  const n = bars.value.length
  if (!ts || !n) return

  const plotW = Math.max((host.value?.clientWidth || 0) - PRICE_SCALE_PX, 160)
  const fits = Math.max(Math.floor(plotW / MIN_BAR_PX), 10)

  if (n <= fits) {
    // 整段塞得下就全部顯示，不要留白
    ts.applyOptions({ rightOffset: 0 })
    ts.fitContent()
    return
  }

  // 右邊留兩根的空隙，最新那根才不會貼在價格軸上
  ts.applyOptions({ barSpacing: MIN_BAR_PX, rightOffset: 2 })
  ts.scrollToRealTime()
}

// ── 游標讀數 ─────────────────────────────────────────────────
function updateLegend (param) {
  const bar = param?.seriesData?.get(series.value)
  if (!bar) {
    legend.value = null
    return
  }
  const i = bars.value.findIndex((b) => b.time === bar.time)
  // 漲跌比的是前一根收盤；第一根沒有前一根，就退回自己的開盤
  const from = i > 0 ? bars.value[i - 1].close : bar.open
  const change = bar.close - from

  legend.value = {
    time: barTime(bar.time * 1000),
    o: bar.open,
    h: bar.high,
    l: bar.low,
    c: bar.close,
    dir: change === 0 ? 'is-flat' : change > 0 ? 'is-up' : 'is-down',
    changeLabel: from
      ? `${change > 0 ? '+' : change < 0 ? '−' : ''}${formatPrice(Math.abs(change))} (${formatPercent((change / from) * 100)})`
      : '—'
  }
}

/**
 * 上一次的第一根時間。換週期要重算縮放，但輪詢（更新最後一根的高低收）
 * 也會走到 watch，那時候把縮放拉回預設的話，使用者正在看的更早區間會被硬拉回最新。
 * 所以用「第一根的時間」判斷是不是同一條序列：
 *   同一條（輪詢、或同週期換代號）→ 保住使用者現在的視窗
 *   換了週期（第一根的時間就變了）→ 重新框一次
 */
let lastFirst = null

onMounted(() => {
  if (!host.value) return
  chart.value = createChart(host.value, chartOptions())
  series.value = chart.value.addSeries(CandlestickSeries, seriesOptions())
  series.value.setData(bars.value)
  frameData()
  lastFirst = bars.value.length ? bars.value[0].time : null
  chart.value.subscribeCrosshairMove(updateLegend)
})

onBeforeUnmount(() => {
  chart.value?.remove()
  chart.value = null
  series.value = null
})

watch(bars, (next) => {
  if (!series.value) return
  const first = next.length ? next[0].time : null
  const ts = chart.value.timeScale()
  const keep = first !== null && first === lastFirst ? ts.getVisibleLogicalRange() : null

  series.value.setData(next)
  legend.value = null
  // 格式化函式不用重掛（它們每次被呼叫時才讀 grain），只有時間軸要不要顯示時分要換
  chart.value.applyOptions({ timeScale: { timeVisible: intraday.value } })

  if (keep) ts.setVisibleLogicalRange(keep)
  else frameData()
  lastFirst = first
})

// height 不用 applyOptions：autoSize 會跟著容器的高度（上面的 inline style）走

// 深色模式是 Quasar 的 body class 在切，CSS 變數的值會整組換掉
watch(() => $q.dark.isActive, () => applyTheme())
</script>

<style lang="sass" scoped>
.candles
  position: relative
  width: 100%
  transition: opacity .2s ease

.candles--dimmed
  opacity: .55

.candles__host
  width: 100%

// 游標讀數：疊在圖的左上角，不跟著游標跑（K 線本身已經有十字線指位）
.legend
  position: absolute
  top: 2px
  left: 2px
  display: flex
  align-items: baseline
  flex-wrap: wrap
  gap: 4px 10px
  padding: 5px 9px
  pointer-events: none
  background: var(--bg-surface)
  border: 1px solid var(--border)
  border-radius: var(--radius-sm)
  box-shadow: var(--shadow-sm)
  font-size: 11.5px
  white-space: nowrap

.legend__time
  color: var(--text-3)

.legend__ohlc
  display: flex
  gap: 8px
  color: var(--text-2)

.legend__close
  font-weight: 700
  color: var(--text-1)

.legend__delta
  font-weight: 650

  &.is-up
    color: var(--chart-up)

  &.is-down
    color: var(--chart-down)

  &.is-flat
    color: var(--text-3)

.candles__note
  position: absolute
  inset: 0
  display: grid
  place-items: center
  padding: 24px
  text-align: center
  font-size: 12.5px
  color: var(--text-2)
  line-height: 1.7
  pointer-events: none
</style>
