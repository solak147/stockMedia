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
          四大美股指數的報價與<strong>歷史 K 線</strong>（日K／週K／月K），資料來自 Alpaca。
          點卡片換代號，K 線可以拖曳與縮放。
          指數本身 Alpaca 沒有，這裡用追蹤同一指數的 ETF 當代理。
        </p>
      </header>

      <!-- 資料來源提示：沒金鑰、feed 沒資料、錯誤 -->
      <div v-if="store.isMock" class="banner">
        <q-icon name="science" size="18px" />
        <div class="banner__text">
          <strong>目前是示範資料。</strong>
          到設定頁填入 Alpaca 的 API Key ID 與 Secret（免費方案即可）就會改抓真實資料。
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

      <!-- 快取：抓到新資料前先畫上次的，最後一根一定是舊的，要講清楚 -->
      <div v-if="store.historyCachedAt" class="banner">
        <q-icon name="history" size="18px" />
        <div class="banner__text">
          K 線是 <strong>{{ cachedLabel }}</strong> 存在這台瀏覽器的快取，
          最後一根還沒更新。抓到新資料後會自動換掉。
        </div>
      </div>

      <!-- 狀態列：盤中狀態與輪詢。時間範圍只影響 K 線圖，所以放在圖自己的標題列 -->
      <div class="filters">
        <span v-if="marketStatusLabel" class="pill" :class="marketStatusClass">
          <span v-if="store.marketStatus?.isOpen" class="dot" />
          {{ marketStatusLabel }}
          <q-tooltip v-if="store.marketStatus?.estimated">
            拿不到 Alpaca /v2/clock，這是用美東交易時段推算的（不認假日）。
          </q-tooltip>
        </span>

        <q-space />

        <q-toggle
          v-model="settings.marketAutoRefresh"
          dense
          size="sm"
          color="primary"
          label="自動更新"
          class="filters__toggle"
        >
          <q-tooltip>每 {{ settings.marketRefreshSec }} 秒重抓報價與 K 線</q-tooltip>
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
            <div v-if="store.windowChange" class="hero__stat">
              <div class="hero__stat-label">近{{ store.currentPeriod.windowLabel }}變化</div>
              <div class="hero__stat-value" :class="deltaClass(store.windowChange.change)">
                <q-icon :name="deltaIcon(store.windowChange.change)" size="15px" />
                <span class="tnum">{{ formatPercent(store.windowChange.percent) }}</span>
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

        <!-- 四大指數：報價快照；點卡片換下面的 K 線圖 -->
        <section class="group">
          <div class="group__head">
            <div class="group__title">四大指數 · 最新報價</div>
            <div class="group__desc">
              報價來自 /v2/stocks/snapshots（最新成交與前一日收盤），
              重新整理或自動更新時才會變動。點卡片可切換下面的 K 線圖。
            </div>
          </div>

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
        </section>

        <!-- 歷史 K 線。單一序列，所以不放圖例，標題直接說明畫的是什麼 -->
        <section class="surface">
          <div class="surface-head surface-head--wrap">
            <q-icon name="candlestick_chart" size="18px" class="text-primary" />
            <div class="surface-head__text">
              <div class="title">
                {{ selectedMeta.index }} {{ store.currentPeriod.label }} ·
                近{{ store.currentPeriod.windowLabel }}
              </div>
              <div class="desc">{{ sourceDesc }}</div>
            </div>
            <q-space />

            <div class="range" role="group" aria-label="K 線週期">
              <button
                v-for="p in PERIODS"
                :key="p.value"
                type="button"
                class="range__btn"
                :class="{ 'range__btn--active': store.period === p.value }"
                :aria-pressed="store.period === p.value"
                @click="store.setPeriod(p.value)"
              >{{ p.label }}</button>
            </div>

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
            <MarketCandles
              :points="store.currentHistory.points"
              :label="`${selectedMeta.index} ${store.currentPeriod.label}`"
              :dimmed="store.refreshing"
              :height="360"
            >
              <template #empty>
                還沒有這個週期的 K 線。<br >
                免費方案的歷史資料從 2016 年起，再往前就沒有了。
              </template>
            </MarketCandles>
          </div>

          <!-- 表格版：tooltip 只是輔助，每個數值都要有不靠 hover 的讀法 -->
          <div v-if="showTable" class="table-wrap">
            <q-markup-table flat dense square class="table">
              <thead>
                <tr>
                  <th class="text-left">時間</th>
                  <th class="text-right">開</th>
                  <th class="text-right">高</th>
                  <th class="text-right">低</th>
                  <th class="text-right">收</th>
                  <th class="text-right">漲跌</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in tableRows" :key="row.t">
                  <td class="text-left tnum">{{ row.time }}</td>
                  <td class="text-right tnum">{{ formatPrice(row.o) }}</td>
                  <td class="text-right tnum">{{ formatPrice(row.h) }}</td>
                  <td class="text-right tnum">{{ formatPrice(row.l) }}</td>
                  <td class="text-right tnum">{{ formatPrice(row.c) }}</td>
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
import MarketCandles from '@/components/MarketCandles.vue'
import { useMarketStore } from '@/stores/market'
import { useSettingsStore } from '@/stores/settings'
import { PERIODS, findSymbol } from '@/services/alpaca'
import { formatFullTime, formatPercent, formatPrice, formatSigned } from '@/utils/format'

const store = useMarketStore()
const settings = useSettingsStore()

const showTable = ref(false)

const selectedMeta = computed(() => findSymbol(store.selected))

const sourceLabel = computed(() => {
  const n = store.currentHistory.points.length
  if (store.currentHistory.source === 'bars') return `${store.barFeedLabel} · ${n} 根`
  if (store.currentHistory.source === 'mock') return `示範資料 · ${n} 根`
  return '無資料'
})

const sourceDesc = computed(() => {
  if (store.currentHistory.source !== 'bars') {
    return store.currentHistory.source === 'mock'
      ? '本機產生的示範 K 線，僅供介面預覽。'
      : '尚未取得資料。'
  }
  const head = `Alpaca /v2/stocks/bars 的開高低收（${store.currentPeriod.timeframe} 一根）。漲＝空心、跌＝實心。`
  if (store.barMode === 'sip-delayed') {
    return `${head}走 SIP 全市場行情，免費方案不能查最近 15 分鐘，所以最後一根慢 15 分鐘。`
  }
  if (store.barMode === 'iex') return `${head}退回 IEX，開高低只涵蓋 IEX 的成交。`
  return `${head}走 SIP 全市場行情；最後一根是還在跑的，會隨盤變動。`
})

const marketStatusLabel = computed(() => {
  const s = store.marketStatus
  if (!s || s.mock) return ''
  return s.isOpen ? '美股開盤中' : '美股休市'
})

const marketStatusClass = computed(() => (store.marketStatus?.isOpen ? 'pill--live' : ''))

const cachedLabel = computed(() => {
  const d = new Date(store.historyCachedAt)
  const sameDay = d.toDateString() === new Date().toDateString()
  const time = d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })
  if (sameDay) return `今天 ${time}`
  return `${d.toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })} ${time}`
})

const updatedLabel = computed(() => {
  const d = new Date(store.lastUpdated)
  return `更新於 ${d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}`
})

const tableRows = computed(() => {
  const pts = store.currentHistory.points
  const span = pts.length > 1 ? pts[pts.length - 1].t - pts[0].t : 0
  // 新的放上面，讀者最想看的是最近的幾根
  return pts
    .map((p, i) => ({
      ...p,
      time: formatFullTime(p.t, span),
      change: i === 0 ? null : p.c - pts[i - 1].c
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
  store.startClock()
})

onBeforeUnmount(() => {
  store.stopAuto()
  store.stopClock()
})

watch(
  () => [settings.marketAutoRefresh, settings.marketRefreshSec],
  () => store.startAuto()
)

// 換金鑰、換 feed 或切換代理後要重抓一次，不然畫面還是舊來源的資料
watch(
  () => [settings.alpacaKey, settings.alpacaSecret, settings.alpacaFeed, settings.alpacaViaBackend],
  () => store.reloadForAuthChange()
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

// ── 狀態列 ──────────────────────────────────────────────────
.filters
  display: flex
  align-items: center
  gap: 10px
  flex-wrap: wrap
  margin-bottom: 16px

.filters__toggle
  :deep(.q-toggle__label)
    font-size: 12.5px
    color: var(--text-2)

.filters__stamp
  font-size: 12px
  color: var(--text-3)

// ── 時間範圍（只影響大圖）────────────────────────────────────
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
  height: 26px
  padding: 0 11px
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

// 標題列塞了範圍鈕，窄畫面要能換行
.surface-head--wrap
  flex-wrap: wrap

.surface-head__text
  min-width: 0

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
.group
  margin: 16px 0

.group__head
  margin-bottom: 10px

.group__title
  display: flex
  align-items: center
  gap: 8px
  font-size: 14px
  font-weight: 650
  letter-spacing: -.01em

.group__desc
  font-size: 12.5px
  color: var(--text-2)
  margin-top: 2px

.cards
  display: grid
  grid-template-columns: repeat(4, 1fr)
  gap: 12px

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
  // 開高低收共六欄，窄畫面要能橫向捲，不能讓整頁跟著跑
  overflow-x: auto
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
