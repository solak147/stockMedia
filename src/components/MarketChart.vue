<template>
  <div ref="wrap" class="chart" :class="{ 'chart--dimmed': dimmed }">
    <svg
      v-if="hasData"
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
      @focus="active = active ?? points.length - 1"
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

      <!-- y 軸刻度（整數化過的漂亮數字） -->
      <text
        v-for="t in yTicks"
        :key="`y${t}`"
        class="chart__tick chart__tick--y"
        :x="pad.l - 8"
        :y="yAt(t) + 4"
        text-anchor="end"
      >{{ tickLabel(t) }}</text>

      <!-- x 軸刻度 -->
      <text
        v-for="i in xTickIndexes"
        :key="`x${i}`"
        class="chart__tick"
        :x="xAt(i)"
        :y="pad.t + plotH + 18"
        :text-anchor="i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'"
      >{{ formatAxisTime(points[i].t, spanMs) }}</text>

      <!-- 資料：10% 淡填色 + 2px 折線 -->
      <path :d="areaPath" class="chart__area" />
      <path :d="linePath" class="chart__line" />

      <!-- 尾端直接標值（單一序列不需要圖例，標題已經說了畫的是什麼） -->
      <circle
        :cx="xAt(points.length - 1)"
        :cy="yAt(lastValue)"
        r="4.5"
        class="chart__end-dot"
      />
      <text
        class="chart__end-label"
        :x="Math.min(xAt(points.length - 1) + 10, W - 4)"
        :y="yAt(lastValue) + 4"
      >{{ formatPrice(lastValue) }}</text>

      <!-- 游標十字線：吸附最近的資料點 -->
      <g v-if="activePoint">
        <line
          :x1="xAt(active)"
          :x2="xAt(active)"
          :y1="pad.t"
          :y2="pad.t + plotH"
          class="chart__crosshair"
        />
        <circle
          :cx="xAt(active)"
          :cy="yAt(activePoint.value)"
          r="4.5"
          class="chart__end-dot"
        />
      </g>
    </svg>

    <div v-else class="chart__empty">
      <slot name="empty">尚無資料</slot>
    </div>

    <!-- tooltip：數值大、標籤小（讀者已經知道是哪條線，要的是數字） -->
    <div v-if="activePoint" class="tip" :style="tipStyle">
      <div class="tip__value tnum">{{ formatPrice(activePoint.value) }}</div>
      <div class="tip__meta tnum">{{ formatFullTime(activePoint.t, spanMs) }}</div>
    </div>

    <!-- 鍵盤操作時給讀螢幕軟體同一份內容 -->
    <div class="sr-only" aria-live="polite">
      {{ activePoint ? `${formatFullTime(activePoint.t, spanMs)}，${formatPrice(activePoint.value)}` : '' }}
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatAxisTime, formatFullTime, formatPrice } from '@/utils/format'

const props = defineProps({
  /** [{ t: ms, value: Number }]，時間由舊到新 */
  points: { type: Array, default: () => [] },
  height: { type: Number, default: 320 },
  /** 給 aria-label 用的序列名稱 */
  label: { type: String, default: '走勢' },
  /** 重新抓資料時降透明度，不換骨架、不跳版 */
  dimmed: Boolean
})

const wrap = ref(null)
const W = ref(720)
const active = ref(null)

const pad = { t: 18, r: 64, b: 28, l: 56 }

const hasData = computed(() => props.points.length >= 2)
const plotW = computed(() => Math.max(W.value - pad.l - pad.r, 40))
const plotH = computed(() => Math.max(props.height - pad.t - pad.b, 40))

const lastValue = computed(() => props.points[props.points.length - 1]?.value ?? 0)
const spanMs = computed(() => {
  if (props.points.length < 2) return 0
  return props.points[props.points.length - 1].t - props.points[0].t
})

// y 值域：資料範圍 + 8% 留白，避免線貼著上下邊
const domain = computed(() => {
  const vals = props.points.map((p) => p.value)
  let min = Math.min(...vals)
  let max = Math.max(...vals)
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1 }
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

const yTicks = computed(() => niceTicks(domain.value.min, domain.value.max, 4))

function tickLabel (v) {
  return v >= 1000 ? Math.round(v).toLocaleString('en-US') : v.toFixed(v % 1 ? 1 : 0)
}

// x 用序位而非時間，週末與收盤時段才不會在圖上留下空洞
function xAt (i) {
  const n = props.points.length
  if (n <= 1) return pad.l + plotW.value / 2
  return pad.l + (plotW.value * i) / (n - 1)
}

function yAt (v) {
  const { min, max } = domain.value
  const ratio = (v - min) / (max - min || 1)
  return pad.t + plotH.value - ratio * plotH.value
}

const linePath = computed(() =>
  props.points.map((p, i) => `${i ? 'L' : 'M'}${xAt(i).toFixed(2)} ${yAt(p.value).toFixed(2)}`).join(' ')
)

const areaPath = computed(() => {
  if (!hasData.value) return ''
  const base = (pad.t + plotH.value).toFixed(2)
  return `${linePath.value} L${xAt(props.points.length - 1).toFixed(2)} ${base} L${xAt(0).toFixed(2)} ${base} Z`
})

const xTickIndexes = computed(() => {
  const n = props.points.length
  if (n < 2) return []
  const want = Math.min(5, n)
  const out = []
  for (let k = 0; k < want; k++) out.push(Math.round((k * (n - 1)) / (want - 1)))
  return [...new Set(out)]
})

const activePoint = computed(() =>
  active.value == null ? null : props.points[active.value] || null
)

const ariaLabel = computed(() => {
  const first = props.points[0]
  if (!first) return props.label
  return `${props.label}折線圖，${formatFullTime(first.t, spanMs.value)} 至 ${formatFullTime(
    props.points[props.points.length - 1].t,
    spanMs.value
  )}，最新 ${formatPrice(lastValue.value)}。可用左右方向鍵逐點查看。`
})

const tipStyle = computed(() => {
  if (!activePoint.value) return {}
  const x = Math.min(Math.max(xAt(active.value), 84), Math.max(W.value - 84, 84))
  const y = Math.max(yAt(activePoint.value.value) - 14, 6)
  return { left: `${x}px`, top: `${y}px` }
})

// 命中範圍是整張圖，讀者只要對到大概的時間就好
function onPointer (e) {
  const rect = wrap.value?.getBoundingClientRect()
  if (!rect || props.points.length < 2) return
  const x = e.clientX - rect.left - pad.l
  const step = plotW.value / (props.points.length - 1)
  active.value = Math.min(Math.max(Math.round(x / step), 0), props.points.length - 1)
}

function onKey (e) {
  const n = props.points.length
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

.chart__crosshair
  stroke: var(--chart-axis)
  stroke-width: 1

.chart__tick
  font-size: 11px
  fill: var(--text-3)
  font-variant-numeric: tabular-nums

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

.chart__end-label
  font-size: 12px
  font-weight: 650
  fill: var(--text-1)
  font-variant-numeric: tabular-nums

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

.tip__value
  font-size: 14px
  font-weight: 700
  letter-spacing: -.01em
  color: var(--text-1)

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
