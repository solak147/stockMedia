<template>
  <q-page class="q-pa-lg">
    <div class="page-container">
      <header class="page-head">
        <span class="eyebrow">
          <q-icon name="query_stats" size="14px" />
          Market Overview
        </span>
        <h1 class="page-title">總體概況</h1>
        <p class="page-sub">
          四大美股指數的即時報價與走勢，資料來自 Finnhub。
          指數本身屬付費資料，這裡用追蹤同一指數的 ETF 當代理。
        </p>
      </header>

      <!-- 資料來源提示：沒 key、降級、錯誤 -->
      <div v-if="store.isMock" class="banner">
        <q-icon name="science" size="18px" />
        <div class="banner__text">
          <strong>目前是示範資料。</strong>
          到設定頁填入 Finnhub API Key（免費方案即可）就會改抓真實報價。
        </div>
        <q-btn flat dense no-caps size="12px" color="primary" label="前往設定" to="/settings" />
      </div>

      <div v-else-if="store.notice" class="banner">
        <q-icon name="info" size="18px" />
        <div class="banner__text">{{ store.notice }}</div>
      </div>

      <div v-if="store.error" class="banner banner--error">
        <q-icon name="error_outline" size="18px" />
        <div class="banner__text">{{ store.error }}</div>
        <q-btn flat dense no-caps size="12px" color="negative" label="重試" @click="store.refresh()" />
      </div>

      <!-- 篩選列：一排放在所有內容上面，範圍會同時套用到圖表、卡片走勢與表格 -->
      <div class="filters">
        <div class="range" role="group" aria-label="時間範圍">
          <button
            v-for="r in RANGES"
            :key="r.value"
            type="button"
            class="range__btn"
            :class="{ 'range__btn--active': store.range === r.value }"
            :aria-pressed="store.range === r.value"
            @click="store.setRange(r.value)"
          >{{ r.label }}</button>
        </div>

        <q-space />

        <span v-if="marketStatusLabel" class="pill" :class="marketStatusClass">
          <span v-if="store.marketStatus?.isOpen" class="dot" />
          {{ marketStatusLabel }}
        </span>

        <span v-if="streamLabel" class="pill" :class="streamClass">
          <span v-if="store.streamState === 'open'" class="dot" />
          {{ streamLabel }}
          <q-tooltip>{{ streamHint }}</q-tooltip>
        </span>

        <q-toggle
          v-model="settings.marketAutoRefresh"
          dense
          size="sm"
          color="primary"
          label="自動更新"
          class="filters__toggle"
        >
          <q-tooltip>每 {{ settings.marketRefreshSec }} 秒重新抓一次報價</q-tooltip>
        </q-toggle>

        <span v-if="store.lastUpdated" class="filters__stamp tnum">
          {{ updatedLabel }}
        </span>

        <q-btn
          flat
          dense
          round
          icon="refresh"
          :loading="store.refreshing"
          @click="store.refresh()"
        >
          <q-tooltip>重新整理</q-tooltip>
        </q-btn>
      </div>

      <!-- 首次載入 -->
      <div v-if="store.loading" class="surface q-pa-lg">
        <q-skeleton type="text" width="30%" />
        <q-skeleton height="56px" width="220px" class="q-mt-sm rounded-borders" />
        <q-skeleton height="280px" class="q-mt-lg rounded-borders" />
      </div>

      <template v-else>
        <!-- 主要數字：整頁只有這一個 hero -->
        <section class="surface hero">
          <div class="hero__main">
            <div class="hero__label">
              {{ selectedMeta.index }}
              <span class="hero__proxy">{{ selectedMeta.symbol }}</span>
            </div>
            <div class="hero__value">{{ formatPrice(store.currentQuote?.price) }}</div>
            <div v-if="store.currentQuote" class="hero__delta" :class="deltaClass(store.currentQuote.change)">
              <q-icon :name="deltaIcon(store.currentQuote.change)" size="18px" />
              <span class="tnum">{{ formatSigned(store.currentQuote.change) }}</span>
              <span class="tnum">({{ formatPercent(store.currentQuote.changePercent) }})</span>
              <span class="hero__delta-note">較前一收盤</span>
            </div>
          </div>

          <div class="hero__side">
            <div v-if="store.rangeChange" class="hero__stat">
              <div class="hero__stat-label">{{ store.currentRange.label }}區間變化</div>
              <div class="hero__stat-value" :class="deltaClass(store.rangeChange.change)">
                <q-icon :name="deltaIcon(store.rangeChange.change)" size="15px" />
                <span class="tnum">{{ formatPercent(store.rangeChange.percent) }}</span>
              </div>
            </div>
            <div v-if="store.currentQuote" class="hero__stat">
              <div class="hero__stat-label">當日區間</div>
              <div class="hero__stat-value tnum">
                {{ formatPrice(store.currentQuote.low) }} – {{ formatPrice(store.currentQuote.high) }}
              </div>
            </div>
          </div>
        </section>

        <!-- 四大指數：點卡片換下面的圖 -->
        <div class="cards">
          <button
            v-for="meta in store.symbols"
            :key="meta.symbol"
            type="button"
            class="card"
            :class="{ 'card--active': meta.symbol === store.selected }"
            :aria-pressed="meta.symbol === store.selected"
            @click="store.select(meta.symbol)"
          >
            <div class="card__head">
              <span class="card__name">{{ meta.index }}</span>
              <span class="card__symbol">{{ meta.symbol }}</span>
            </div>
            <div class="card__row">
              <div class="card__price tnum">{{ formatPrice(store.quotes[meta.symbol]?.price) }}</div>
              <MarketSpark :points="store.sparkFor(meta.symbol)" />
            </div>
            <div
              v-if="store.quotes[meta.symbol]"
              class="card__delta"
              :class="deltaClass(store.quotes[meta.symbol].changePercent)"
            >
              <q-icon :name="deltaIcon(store.quotes[meta.symbol].changePercent)" size="14px" />
              <span class="tnum">{{ formatPercent(store.quotes[meta.symbol].changePercent) }}</span>
            </div>
            <div v-else class="card__delta card__delta--empty">無報價</div>
          </button>
        </div>

        <!-- 圖表：單一序列，所以不放圖例，標題直接說明畫的是什麼 -->
        <section class="surface">
          <div class="surface-head">
            <q-icon name="show_chart" size="18px" class="text-primary" />
            <div>
              <div class="title">{{ selectedMeta.index }}收盤價 · 近{{ store.currentRange.label }}</div>
              <div class="desc">{{ sourceDesc }}</div>
            </div>
            <q-space />
            <span class="pill">{{ sourceLabel }}</span>
            <q-btn
              flat
              dense
              no-caps
              size="12px"
              :icon="showTable ? 'expand_less' : 'table_rows'"
              :label="showTable ? '收起數值' : '看數值'"
              @click="showTable = !showTable"
            />
          </div>

          <div class="surface-body">
            <MarketChart
              :points="store.currentSeries.points"
              :label="`${selectedMeta.index}收盤價`"
              :dimmed="store.refreshing"
              :height="320"
            >
              <template #empty>
                <span v-if="store.currentSeries.source === 'live'">
                  免費方案沒有歷史 K 線權限，走勢要從連上串流後開始累積。<br >
                  盤中會隨成交自己長（約 10 秒一點）；休市時沒有成交，
                  可按上方「重新整理」手動記點。
                </span>
                <span v-else>這個區間還沒有資料。</span>
              </template>
            </MarketChart>
          </div>

          <!-- 表格版：tooltip 只是輔助，每個數值都要有不靠 hover 的讀法 -->
          <div v-if="showTable" class="table-wrap">
            <q-markup-table flat dense square class="table">
              <thead>
                <tr>
                  <th class="text-left">時間</th>
                  <th class="text-right">收盤</th>
                  <th class="text-right">與前一點</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in tableRows" :key="row.t">
                  <td class="text-left tnum">{{ row.time }}</td>
                  <td class="text-right tnum">{{ formatPrice(row.value) }}</td>
                  <td class="text-right tnum" :class="deltaClass(row.change)">
                    {{ row.change === null ? '—' : formatSigned(row.change) }}
                  </td>
                </tr>
              </tbody>
            </q-markup-table>
          </div>
        </section>
      </template>
    </div>
  </q-page>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import MarketChart from '@/components/MarketChart.vue'
import MarketSpark from '@/components/MarketSpark.vue'
import { useMarketStore } from '@/stores/market'
import { useSettingsStore } from '@/stores/settings'
import { RANGES, findSymbol } from '@/services/finnhub'
import { formatFullTime, formatPercent, formatPrice, formatSigned } from '@/utils/format'

const store = useMarketStore()
const settings = useSettingsStore()

const showTable = ref(false)

const selectedMeta = computed(() => findSymbol(store.selected))

const SOURCE_LABELS = {
  candle: 'Finnhub K 線',
  live: '即時累積',
  mock: '示範資料'
}

const SOURCE_DESCS = {
  candle: 'Finnhub /stock/candle 的收盤價序列。',
  live: '由 WebSocket 成交（搭配 REST 輪詢）累積的即時走勢，資料保存在這台瀏覽器。',
  mock: '本機產生的示範資料，僅供介面預覽。'
}

const sourceLabel = computed(() => SOURCE_LABELS[store.currentSeries.source] || '無資料')
const sourceDesc = computed(() => SOURCE_DESCS[store.currentSeries.source] || '尚未取得資料。')

const marketStatusLabel = computed(() => {
  const s = store.marketStatus
  if (!s || s.mock) return ''
  return s.isOpen ? '美股開盤中' : '美股休市'
})

const marketStatusClass = computed(() => (store.marketStatus?.isOpen ? 'pill--live' : ''))

const STREAM_LABELS = {
  connecting: '串流連線中',
  open: '即時串流',
  reconnecting: '串流重連中',
  unsupported: '串流不可用'
}

const streamLabel = computed(() => (store.isMock ? '' : STREAM_LABELS[store.streamState] || ''))

const streamClass = computed(() => {
  if (store.streamState === 'open') return 'pill--live'
  if (store.streamState === 'reconnecting' || store.streamState === 'unsupported') return 'pill--mock'
  return ''
})

const streamHint = computed(() => {
  if (store.streamState !== 'open') {
    return '連不上 WebSocket 時，報價改由 REST 輪詢負責（設定頁可調間隔）。'
  }
  if (!store.lastTickAt) return '已訂閱四個代號，等待成交（休市時不會有）。'
  const d = new Date(store.lastTickAt)
  return `最後一筆成交 ${d.toLocaleTimeString('zh-TW', { hour12: false })}`
})

const updatedLabel = computed(() => {
  const d = new Date(store.lastUpdated)
  return `更新於 ${d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}`
})

const tableRows = computed(() => {
  const pts = store.currentSeries.points
  const span = pts.length > 1 ? pts[pts.length - 1].t - pts[0].t : 0
  // 新的放上面，讀者最想看的是最近的幾點
  return pts
    .map((p, i) => ({
      t: p.t,
      time: formatFullTime(p.t, span),
      value: p.value,
      change: i === 0 ? null : p.value - pts[i - 1].value
    }))
    .reverse()
})

function deltaClass (v) {
  if (!Number.isFinite(v) || v === 0) return 'is-flat'
  return v > 0 ? 'is-up' : 'is-down'
}

// 箭頭 + 正負號，讓漲跌不只靠顏色（紅綠對色弱使用者分不開）
function deltaIcon (v) {
  if (!Number.isFinite(v) || v === 0) return 'remove'
  return v > 0 ? 'arrow_upward' : 'arrow_downward'
}

onMounted(() => {
  store.init()
  store.startAuto()
  store.startStream()
})

onBeforeUnmount(() => {
  store.stopAuto()
  store.stopStream()
})

watch(
  () => [settings.marketAutoRefresh, settings.marketRefreshSec],
  () => store.startAuto()
)

// 換 key、切換代理或關掉串流都要重接
watch(
  () => [settings.marketStream, settings.finnhubToken, settings.finnhubViaBackend],
  () => store.startStream()
)
</script>

<style lang="sass" scoped>
.banner
  display: flex
  align-items: center
  gap: 10px
  padding: 12px 14px
  margin-bottom: 14px
  border: 1px solid var(--border)
  border-radius: var(--radius-md)
  background: var(--bg-subtle)
  color: var(--text-2)
  font-size: 13px
  line-height: 1.6

  .q-icon
    color: var(--brand-1)
    flex: 0 0 auto

.banner__text
  flex: 1
  min-width: 0

  strong
    color: var(--text-1)

.banner--error
  border-color: rgba(201, 42, 42, .3)

  .q-icon
    color: var(--chart-down)

// ── 篩選列 ──────────────────────────────────────────────────
.filters
  display: flex
  align-items: center
  gap: 10px
  flex-wrap: wrap
  margin-bottom: 16px

.range
  display: flex
  gap: 2px
  padding: 3px
  border: 1px solid var(--border)
  border-radius: var(--radius-md)
  background: var(--bg-surface)

.range__btn
  appearance: none
  border: none
  cursor: pointer
  font: inherit
  font-size: 12.5px
  font-weight: 600
  height: 28px
  padding: 0 12px
  border-radius: 8px
  background: transparent
  color: var(--text-2)
  transition: background-color .15s ease, color .15s ease

  &:hover
    background: var(--bg-subtle)
    color: var(--text-1)

  &:focus-visible
    outline: 2px solid var(--brand-ring)
    outline-offset: 1px

.range__btn--active
  background: var(--brand-soft)
  color: var(--brand-1)

  &:hover
    background: var(--brand-soft)
    color: var(--brand-1)

.filters__toggle
  :deep(.q-toggle__label)
    font-size: 12.5px
    color: var(--text-2)

.filters__stamp
  font-size: 12px
  color: var(--text-3)

// ── Hero ────────────────────────────────────────────────────
.hero
  display: flex
  align-items: flex-end
  justify-content: space-between
  gap: 24px
  flex-wrap: wrap
  padding: 20px

.hero__label
  display: flex
  align-items: center
  gap: 8px
  font-size: 13px
  font-weight: 600
  color: var(--text-2)

.hero__proxy
  font-size: 11px
  font-weight: 700
  letter-spacing: .04em
  color: var(--text-3)
  background: var(--bg-inset)
  border-radius: 5px
  padding: 2px 6px

.hero__value
  // hero 用比例數字，等寬數字在大字級下會顯得鬆散
  font-size: 48px
  font-weight: 700
  letter-spacing: -.03em
  line-height: 1.1
  margin: 6px 0 4px

.hero__delta
  display: flex
  align-items: center
  gap: 6px
  font-size: 14px
  font-weight: 650

.hero__delta-note
  font-weight: 500
  color: var(--text-3)
  margin-left: 2px

.hero__side
  display: flex
  gap: 28px
  padding-bottom: 6px

.hero__stat-label
  font-size: 11.5px
  color: var(--text-3)

.hero__stat-value
  display: flex
  align-items: center
  gap: 4px
  font-size: 15px
  font-weight: 650
  margin-top: 3px

// ── 指數卡片 ────────────────────────────────────────────────
.cards
  display: grid
  grid-template-columns: repeat(4, 1fr)
  gap: 12px
  margin: 16px 0

  @media (max-width: 899px)
    grid-template-columns: repeat(2, 1fr)

  @media (max-width: 479px)
    grid-template-columns: 1fr

.card
  appearance: none
  text-align: left
  cursor: pointer
  font: inherit
  color: inherit
  background: var(--bg-surface)
  border: 1px solid var(--border)
  border-radius: var(--radius-md)
  padding: 13px 14px
  transition: border-color .15s ease, background-color .15s ease

  &:hover
    border-color: var(--border-strong)

  &:focus-visible
    outline: 2px solid var(--brand-ring)
    outline-offset: 2px

.card--active
  border-color: transparent
  background: var(--brand-soft)
  box-shadow: inset 0 0 0 1.5px var(--brand-1)

.card__head
  display: flex
  align-items: baseline
  justify-content: space-between
  gap: 8px

.card__name
  font-size: 12.5px
  font-weight: 600
  color: var(--text-2)

.card__symbol
  font-size: 10.5px
  font-weight: 700
  letter-spacing: .05em
  color: var(--text-3)

.card__row
  display: flex
  align-items: flex-end
  justify-content: space-between
  gap: 10px
  margin-top: 6px

.card__price
  font-size: 20px
  font-weight: 700
  letter-spacing: -.02em
  line-height: 1.2

.card__delta
  display: flex
  align-items: center
  gap: 4px
  margin-top: 4px
  font-size: 12.5px
  font-weight: 650

.card__delta--empty
  color: var(--text-3)
  font-weight: 500

// ── 漲跌色（一定搭配箭頭與正負號）──────────────────────────
.is-up
  color: var(--chart-up)

.is-down
  color: var(--chart-down)

.is-flat
  color: var(--text-3)

// ── 表格版 ──────────────────────────────────────────────────
.table-wrap
  max-height: 320px
  overflow-y: auto
  border-top: 1px solid var(--border)

.table
  background: transparent

  :deep(th)
    font-size: 11.5px
    font-weight: 700
    letter-spacing: .04em
    color: var(--text-3)
    position: sticky
    top: 0
    background: var(--bg-surface)
    z-index: 1

  :deep(td)
    font-size: 12.5px
</style>
