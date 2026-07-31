<template>
  <div ref="wrap" class="chart" :class="{ 'chart--dimmed': dimmed }">
    <svg
      v-if="showFrame"
      class="chart__svg"
      :width="W"
      :height="height"
      :viewBox="`0 0 ${W} ${height}`"
      tabindex="0"
      role="img"
      :aria-label="ariaLabel"
      @pointermove="onPointer"
      @pointerdown="onPointer"
      @pointerleave="active = null"
      @focus="onFocus"
      @blur="active = null"
      @keydown="onKey"
    >
      <!-- 格線：實線髮絲，壓在資料下面 -->
      <g>
        <line
          v-for="t in yTicks"
          :key="`g${t}`"
          :x1="pad.l"
          :x2="pad.l + plotW"
          :y1="yAt(t)"
          :y2="yAt(t)"
          class="chart__grid"
        />
        <line
          :x1="pad.l"
          :x2="pad.l + plotW"
          :y1="pad.t + plotH"
          :y2="pad.t + plotH"
          class="chart__axis"
        />
      </g>

      <text
        v-for="t in yTicks"
        :key="`y${t}`"
        class="chart__tick chart__tick--y"
        :x="pad.l - 8"
        :y="yAt(t) + 4"
        text-anchor="end"
      >{{ tickLabel(t) }}</text>

      <!-- x 軸刻度：時間軸模式下由時間範圍決定，跟有多少資料無關 -->
      <text
        v-for="tick in xTicks"
        :key="`x${tick.x}`"
        class="chart__tick"
        :x="tick.x"
        :y="pad.t + plotH + 18"
        :text-anchor="tick.anchor"
      >{{ tick.label }}</text>

      <!-- 資料：10% 淡填色 + 2px 折線，畫的是每一段的收盤 -->
      <path v-if="areaPath" :d="areaPath" class="chart__area" />
      <path v-if="linePath" :d="linePath" class="chart__line" />

      <!-- 最新收盤：整條虛線 + 右緣標值，不用 hover 就讀得到現在的價位 -->
      <template v-if="plotted.length">
        <line
          :x1="pad.l"
          :x2="pad.l + plotW"
          :y1="yAt(lastClose)"
          :y2="yAt(lastClose)"
          class="chart__last"
        />
        <text
          class="chart__last-label"
          :x="pad.l + plotW + 6"
          :y="yAt(lastClose) + 4"
        >{{ formatPrice(lastClose) }}</text>
        <circle
          :cx="lastNode.x"
          :cy="lastNode.y"
          r="4.5"
          class="chart__end-dot"
        />
      </template>

      <!-- 游標：垂直線吸附到最近的資料點 -->
      <g v-if="activePoint">
        <line
          :x1="activePoint.x"
          :x2="activePoint.x"
          :y1="pad.t"
          :y2="pad.t + plotH"
          class="chart__crosshair"
        />
        <circle
          :cx="activePoint.x"
          :cy="activePoint.y"
          r="4.5"
          class="chart__end-dot"
        />
      </g>
    </svg>

    <!-- 時間軸已經畫好、只是還沒有資料時，提示疊在圖上而不是取代整張圖 -->
    <div v-if="showFrame && !plotted.length" class="chart__note">
      <slot name="empty">尚無資料</slot>
    </div>

    <div v-else-if="!showFrame" class="chart__empty">
      <slot name="empty">尚無資料</slot>
    </div>

    <div v-if="activePoint" class="tip" :style="tipStyle">
      <div class="tip__row">
        <span class="tip__value tnum">{{ formatPrice(activePoint.c) }}</span>
        <span class="tip__delta tnum" :class="activePoint.dir">
          {{ activePoint.changeLabel }}
        </span>
      </div>
      <div class="tip__ohlc tnum">
        <span>開 {{ formatPrice(activePoint.o) }}</span>
        <span>高 {{ formatPrice(activePoint.h) }}</span>
        <span>低 {{ formatPrice(activePoint.l) }}</span>
      </div>
      <div class="tip__meta tnum">{{ formatFullTime(activePoint.t, spanMs) }}</div>
    </div>

    <div class="sr-only" aria-live="polite">
      {{ activePoint ? srText : '' }}
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatAxisTime, formatFullTime, formatPercent, formatPrice } from '@/utils/format'

const props = defineProps({
  /** [{ t: ms, o, h, l, c }]，時間由舊到新 */
  points: { type: Array, default: () => [] },
  /**
   * 給定 { start, end }（ms）就走「固定時間軸」：
   * 橫軸範圍先定好，每個點按真實時間落點，不會隨資料多寡重新縮放。
   * 1 日的盤中走勢用這個（軸＝當天交易時段，還沒開完的部分是空的）。
   * 不給就用序位排（跨日的區間用這個，週末與盤後才不會留下空洞）。
   */
  timeDomain: { type: Object, default: null },
  height: { type: Number, default: 320 },
  label: { type: String, default: '走勢' },
  /** 重新抓資料時降透明度，不換骨架、不跳版 */
  dimmed: Boolean
})

const wrap = ref(null)
const W = ref(720)
const active = ref(null)

const pad = { t: 18, r: 64, b: 28, l: 56 }

const useTimeAxis = computed(
  () => !!props.timeDomain && props.timeDomain.end > props.timeDomain.start
)

// 落在時間軸範圍外的點不畫
const plotted = computed(() => {
  const pts = props.points.filter((p) => Number.isFinite(p?.c))
  if (!useTimeAxis.value) return pts
  const { start, end } = props.timeDomain
  return pts.filter((p) => p.t >= start && p.t <= end)
})

// 有時間軸就先把框畫出來（還沒有資料也一樣）；序位模式一個點也畫得出來
const showFrame = computed(() => useTimeAxis.value || plotted.value.length > 0)

const plotW = computed(() => Math.max(W.value - pad.l - pad.r, 40))
const plotH = computed(() => Math.max(props.height - pad.t - pad.b, 40))

const lastClose = computed(() => plotted.value[plotted.value.length - 1]?.c ?? 0)

const spanMs = computed(() => {
  if (useTimeAxis.value) return props.timeDomain.end - props.timeDomain.start
  if (plotted.value.length < 2) return 0
  return plotted.value[plotted.value.length - 1].t - plotted.value[0].t
})

// y 值域：畫的是收盤，所以值域只看收盤（＋8% 留白，避免線貼著上下邊）
const domain = computed(() => {
  const pts = plotted.value
  if (!pts.length) return { min: 0, max: 1, empty: true }
  let min = Math.min(...pts.map((p) => p.c))
  let max = Math.max(...pts.map((p) => p.c))
  if (min === max) {
    min -= Math.abs(min) * 0.01 || 1
    max += Math.abs(max) * 0.01 || 1
  }
  const padding = (max - min) * 0.08
  return { min: min - padding, max: max + padding }
})

// 刻度落在 1 / 2 / 5 × 10ⁿ 上（好讀的整數），
// 再從候選裡挑條數最接近目標的那一個，免得一張圖只剩兩條格線
function niceTicks (min, max, count = 4) {
  const span = max - min
  if (!(span > 0)) return [min]
  const mag = 10 ** Math.floor(Math.log10(span / count))
  let step = mag
  let best = Infinity
  for (const m of [1, 2, 5, 10]) {
    const s = m * mag
    const n = Math.floor(max / s) - Math.ceil(min / s) + 1
    if (n < 2) continue
    const score = Math.abs(n - (count + 1))
    if (score < best) {
      best = score
      step = s
    }
  }
  const out = []
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) {
    out.push(Number(v.toFixed(6)))
  }
  return out
}

const yTicks = computed(() =>
  domain.value.empty ? [] : niceTicks(domain.value.min, domain.value.max, 4)
)

function tickLabel (v) {
  return v >= 1000 ? Math.round(v).toLocaleString('en-US') : v.toFixed(v % 1 ? 1 : 0)
}

function yAt (v) {
  const { min, max } = domain.value
  const ratio = (v - min) / (max - min || 1)
  return pad.t + plotH.value - ratio * plotH.value
}

function xAtTime (t) {
  const { start, end } = props.timeDomain
  const ratio = (t - start) / (end - start)
  return pad.l + Math.min(Math.max(ratio, 0), 1) * plotW.value
}

/**
 * 一個點的 x。時間軸模式下按這一段的起始時間落點
 * （所以 1 日還沒走完時，線只畫到現在，右邊留空）；
 * 序位模式就把寬度均分（週末與盤後才不會留下空洞）。
 */
function xAt (i) {
  const n = plotted.value.length
  if (useTimeAxis.value) {
    const p = plotted.value[i]
    return p ? xAtTime(p.t) : pad.l
  }
  if (n <= 1) return pad.l + plotW.value / 2
  return pad.l + (plotW.value * i) / (n - 1)
}

// 每個點的座標算一次就好，折線、填色、命中都共用同一份
const nodes = computed(() =>
  plotted.value.map((p, i) => ({ ...p, x: xAt(i), y: yAt(p.c) }))
)

const lastNode = computed(() => nodes.value[nodes.value.length - 1] || { x: pad.l, y: pad.t })

const linePath = computed(() => {
  if (nodes.value.length < 2) return ''
  return nodes.value
    .map((n, i) => `${i ? 'L' : 'M'}${n.x.toFixed(2)} ${n.y.toFixed(2)}`)
    .join(' ')
})

const areaPath = computed(() => {
  if (!linePath.value) return ''
  const base = (pad.t + plotH.value).toFixed(2)
  const first = nodes.value[0]
  return `${linePath.value} L${lastNode.value.x.toFixed(2)} ${base} L${first.x.toFixed(2)} ${base} Z`
})

const activePoint = computed(() => {
  if (active.value == null) return null
  const n = nodes.value[active.value]
  if (!n) return null
  const prev = plotted.value[active.value - 1]
  // 漲跌比的是前一段收盤；第一點沒有前一段，就退回自己的開盤
  const from = prev ? prev.c : n.o
  const change = n.c - from
  return {
    ...n,
    change,
    dir: change === 0 ? 'is-flat' : change > 0 ? 'is-up' : 'is-down',
    changeLabel: from
      ? `${change > 0 ? '+' : change < 0 ? '−' : ''}${formatPrice(Math.abs(change))} (${formatPercent((change / from) * 100)})`
      : '—'
  }
})

const MIN = 6e4
const HOUR = 36e5
const DAY = 864e5
const TICK_STEPS = [
  15 * MIN, 30 * MIN, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR,
  DAY, 2 * DAY, 7 * DAY, 14 * DAY, 28 * DAY, 91 * DAY, 182 * DAY, 365 * DAY
]

/** 固定時間軸的刻度：由時間範圍決定，資料還沒來就已經畫好了 */
function timeAxisTicks () {
  const { start, end } = props.timeDomain
  const span = end - start
  const step = TICK_STEPS.find((s) => span / s <= 6) || TICK_STEPS[TICK_STEPS.length - 1]
  const out = []
  for (let t = Math.ceil(start / step) * step; t <= end; t += step) {
    out.push(t)
  }
  return out
}

const xTicks = computed(() => {
  if (useTimeAxis.value) {
    const ticks = timeAxisTicks()
    return ticks.map((t, i) => ({
      x: xAtTime(t),
      label: formatAxisTime(t, spanMs.value),
      anchor: i === 0 && xAtTime(t) - pad.l < 12
        ? 'start'
        : i === ticks.length - 1 && pad.l + plotW.value - xAtTime(t) < 12
          ? 'end'
          : 'middle'
    }))
  }

  const n = plotted.value.length
  if (n < 2) return []
  const want = Math.min(5, n)
  const idx = [...new Set(
    Array.from({ length: want }, (_, k) => Math.round((k * (n - 1)) / (want - 1)))
  )]
  return idx.map((i) => ({
    x: xAt(i),
    label: formatAxisTime(plotted.value[i].t, spanMs.value),
    anchor: i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'
  }))
})

const srText = computed(() => {
  const p = activePoint.value
  if (!p) return ''
  return `${formatFullTime(p.t, spanMs.value)}，開 ${formatPrice(p.o)}，高 ${formatPrice(p.h)}，低 ${formatPrice(p.l)}，收 ${formatPrice(p.c)}，${p.changeLabel}`
})

const ariaLabel = computed(() => {
  if (!plotted.value.length) {
    return useTimeAxis.value ? `${props.label}折線圖，時間軸已就緒，尚無資料。` : props.label
  }
  const first = plotted.value[0]
  return `${props.label}折線圖，${formatFullTime(first.t, spanMs.value)} 至 ${formatFullTime(
    plotted.value[plotted.value.length - 1].t,
    spanMs.value
  )}，共 ${plotted.value.length} 點，最新收盤 ${formatPrice(lastClose.value)}。可用左右方向鍵逐點查看開高低收。`
})

const tipStyle = computed(() => {
  const p = activePoint.value
  if (!p) return {}
  const x = Math.min(Math.max(p.x, 92), Math.max(W.value - 92, 92))
  const y = Math.max(p.y - 14, 6)
  return { left: `${x}px`, top: `${y}px` }
})

/** 命中範圍是整張圖：找 x 像素最接近的那個點，讀者只要對到大概的位置就好 */
function nearestIndex (px) {
  let best = null
  let bestDist = Infinity
  nodes.value.forEach((n, i) => {
    const d = Math.abs(n.x - px)
    if (d < bestDist) {
      bestDist = d
      best = i
    }
  })
  return best
}

function onPointer (e) {
  const rect = wrap.value?.getBoundingClientRect()
  if (!rect || !plotted.value.length) return
  active.value = nearestIndex(e.clientX - rect.left)
}

function onFocus () {
  if (plotted.value.length) active.value = active.value ?? plotted.value.length - 1
}

function onKey (e) {
  const n = plotted.value.length
  if (!n) return
  const cur = active.value ?? n - 1
  const map = {
    ArrowLeft: Math.max(cur - 1, 0),
    ArrowRight: Math.min(cur + 1, n - 1),
    Home: 0,
    End: n - 1
  }
  if (!(e.key in map)) return
  e.preventDefault()
  active.value = map[e.key]
}

let ro = null
onMounted(() => {
  if (!wrap.value) return
  ro = new ResizeObserver(([entry]) => {
    W.value = Math.max(Math.round(entry.contentRect.width), 280)
  })
  ro.observe(wrap.value)
})
onBeforeUnmount(() => ro?.disconnect())

// 換代號 / 換區間時不要留著上一條線的游標位置
watch(() => props.points, () => { active.value = null })
</script>

<style lang="sass" scoped>
.chart
  position: relative
  width: 100%
  transition: opacity .2s ease

.chart--dimmed
  opacity: .55

.chart__svg
  display: block
  overflow: visible

  &:focus
    outline: none

  &:focus-visible
    outline: 2px solid var(--brand-ring)
    outline-offset: 4px
    border-radius: var(--radius-sm)

.chart__grid
  stroke: var(--chart-grid)
  stroke-width: 1

.chart__axis
  stroke: var(--chart-axis)
  stroke-width: 1

.chart__tick
  font-size: 11px
  fill: var(--text-3)
  font-variant-numeric: tabular-nums

.chart__crosshair
  stroke: var(--chart-axis)
  stroke-width: 1

// ── 折線 ────────────────────────────────────────────────────
.chart__area
  fill: var(--chart-series-wash)
  stroke: none

.chart__line
  fill: none
  stroke: var(--chart-series)
  stroke-width: 2
  stroke-linejoin: round
  stroke-linecap: round

.chart__end-dot
  fill: var(--chart-series)
  // 2px 表面色的環，讓點跨過線的時候還看得清楚
  stroke: var(--bg-surface)
  stroke-width: 2

// 最新收盤的水平參考線
.chart__last
  stroke: var(--chart-axis)
  stroke-width: 1
  stroke-dasharray: 3 3

.chart__last-label
  font-size: 12px
  font-weight: 650
  fill: var(--text-1)
  font-variant-numeric: tabular-nums

// 軸已經畫好、還沒有資料時的提示（疊在圖上，不取代整張圖）
.chart__note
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

.chart__empty
  display: grid
  place-items: center
  min-height: 200px
  padding: 32px 20px
  text-align: center
  font-size: 13px
  color: var(--text-2)
  line-height: 1.7

.tip
  position: absolute
  transform: translate(-50%, -100%)
  pointer-events: none
  background: var(--bg-surface)
  border: 1px solid var(--border)
  border-radius: var(--radius-sm)
  box-shadow: var(--shadow-md)
  padding: 7px 10px
  white-space: nowrap

.tip__row
  display: flex
  align-items: baseline
  gap: 8px

.tip__value
  font-size: 14px
  font-weight: 700
  letter-spacing: -.01em
  color: var(--text-1)

.tip__delta
  font-size: 11.5px
  font-weight: 650

  &.is-up
    color: var(--chart-up)

  &.is-down
    color: var(--chart-down)

  &.is-flat
    color: var(--text-3)

.tip__ohlc
  display: flex
  gap: 8px
  font-size: 11.5px
  color: var(--text-2)
  margin-top: 3px

.tip__meta
  font-size: 11.5px
  color: var(--text-3)
  margin-top: 1px

.sr-only
  position: absolute
  width: 1px
  height: 1px
  overflow: hidden
  clip: rect(0 0 0 0)
  white-space: nowrap
</style>
