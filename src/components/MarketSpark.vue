<template>
  <svg
    v-if="path"
    class="spark"
    :width="width"
    :height="height"
    :viewBox="`0 0 ${width} ${height}`"
    aria-hidden="true"
    focusable="false"
  >
    <path :d="path" class="spark__line" />
    <circle :cx="lastX" :cy="lastY" r="2.6" class="spark__dot" />
  </svg>
</template>

<script setup>
import { computed } from 'vue'

// 卡片上的迷你走勢。純輔助圖形，數值一律由旁邊的文字負責，
// 所以線用弱化色、只有最新一點上重點色。
const props = defineProps({
  points: { type: Array, default: () => [] },
  width: { type: Number, default: 96 },
  height: { type: Number, default: 30 }
})

const geometry = computed(() => {
  const vals = props.points.map((p) => p.value).filter(Number.isFinite)
  if (vals.length < 2) return null
  const min = Math.min(...vals)
  const max = Math.max(...vals)
  const span = max - min || 1
  const inset = 4
  const h = props.height - inset * 2
  return vals.map((v, i) => ({
    x: (props.width * i) / (vals.length - 1),
    y: inset + h - ((v - min) / span) * h
  }))
})

const path = computed(() => {
  if (!geometry.value) return ''
  return geometry.value.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
})

const lastX = computed(() => geometry.value?.[geometry.value.length - 1].x ?? 0)
const lastY = computed(() => geometry.value?.[geometry.value.length - 1].y ?? 0)
</script>

<style lang="sass" scoped>
.spark
  display: block
  overflow: visible

.spark__line
  fill: none
  stroke: var(--chart-spark)
  stroke-width: 1.75
  stroke-linejoin: round
  stroke-linecap: round

.spark__dot
  fill: var(--chart-series)
  stroke: var(--bg-surface)
  stroke-width: 2
</style>
