<template>
  <q-page class="q-pa-lg">
    <div class="page-container">
      <header class="page-head">
        <span class="eyebrow">
          <q-icon name="newspaper" size="14px" />
          Market News
        </span>
        <h1 class="page-title">財經新聞</h1>
        <p class="page-sub">
          來自 Alpaca 的 <strong>/v1beta1/news</strong>（供稿為 Benzinga 等來源），由新到舊。
          選主題或自己填代號就是換一組查詢條件，關鍵字則是在已載入的這批裡篩。
        </p>
      </header>

      <!-- 資料來源提示：沒金鑰、快取、錯誤 -->
      <div v-if="store.isMock" class="banner">
        <q-icon name="science" size="18px" />
        <div class="banner__text">
          <strong>目前是示範資料。</strong>
          到設定頁填入 Alpaca 的 API Key ID 與 Secret（免費方案就有新聞）就會改抓真實新聞。
        </div>
        <q-btn flat dense no-caps size="12px" color="primary" label="前往設定" to="/settings" />
      </div>

      <div v-if="store.error" class="banner banner--error">
        <q-icon name="error_outline" size="18px" />
        <div class="banner__text">{{ store.error }}</div>
        <q-btn flat dense no-caps size="12px" color="negative" label="重試" @click="store.load()" />
      </div>

      <div v-if="store.cachedAt" class="banner">
        <q-icon name="history" size="18px" />
        <div class="banner__text">
          這批是 <strong>{{ cachedLabel }}</strong> 存在這台瀏覽器的快取，
          可能少了最新幾則。抓到新資料後會自動換掉。
        </div>
      </div>

      <!-- 條件列：主題 / 自訂代號 -->
      <div class="filters">
        <div class="range" role="group" aria-label="新聞主題">
          <button
            v-for="t in NEWS_TOPICS"
            :key="t.value"
            type="button"
            class="range__btn"
            :class="{ 'range__btn--active': isTopicActive(t.value) }"
            :aria-pressed="isTopicActive(t.value)"
            @click="store.setTopic(t.value)"
          >
            {{ t.label }}
            <q-tooltip>{{ t.desc }}</q-tooltip>
          </button>
        </div>

        <q-input
          v-model="customDraft"
          dense
          outlined
          clearable
          placeholder="自訂代號，例如 AAPL, NVDA"
          class="filters__symbols"
          @keyup.enter="applyCustom"
          @blur="applyCustom"
          @clear="applyCustom"
        >
          <template #prepend>
            <q-icon name="sell" />
          </template>
          <q-tooltip>用逗號或空白分隔，最多 10 個；填了就以這組代號為準（覆蓋上面的主題）</q-tooltip>
        </q-input>

        <q-space />

        <q-toggle
          v-model="settings.marketAutoRefresh"
          dense
          size="sm"
          color="primary"
          label="自動更新"
          class="filters__toggle"
        >
          <q-tooltip>每 {{ Math.round(store.autoMs / 60e3) }} 分鐘重抓一次最新的新聞</q-tooltip>
        </q-toggle>

        <span v-if="store.lastUpdated" class="filters__stamp tnum">{{ updatedLabel }}</span>

        <q-btn flat dense round icon="refresh" :loading="store.refreshing" @click="store.load()">
          <q-tooltip>重新整理（一律重抓，不管幾分鐘前抓過）</q-tooltip>
        </q-btn>
      </div>

      <!-- 搜尋：只篩已載入的那些，所以要把兩個數字都寫出來 -->
      <div class="toolbar">
        <q-input
          v-model="store.keyword"
          dense
          outlined
          clearable
          placeholder="在已載入的新聞中搜尋標題、摘要或代號"
          class="toolbar__search"
        >
          <template #prepend>
            <q-icon name="search" />
          </template>
        </q-input>

        <span class="pill">{{ store.sourceLabel }}</span>
        <span v-if="store.keyword" class="toolbar__count tnum">
          符合 {{ store.filtered.length }} / {{ store.items.length }} 則
        </span>
        <span v-else class="toolbar__count">{{ conditionLabel }}</span>
      </div>

      <!-- 首次載入 -->
      <div v-if="store.loading" class="surface list">
        <div v-for="i in 5" :key="i" class="row-item">
          <q-skeleton class="row-item__thumb" />
          <div class="row-item__main">
            <q-skeleton type="text" width="70%" />
            <q-skeleton type="text" width="90%" height="12px" class="q-mt-xs" />
            <q-skeleton type="text" width="30%" height="10px" class="q-mt-xs" />
          </div>
        </div>
      </div>

      <div v-else-if="!store.items.length" class="empty-state">
        <div class="icon-wrap">
          <q-icon name="newspaper" size="26px" />
        </div>
        <div class="title">沒有新聞</div>
        <div class="desc">
          這組條件沒有回傳任何新聞。換個主題，或確認自訂代號拼對了。
        </div>
      </div>

      <div v-else-if="!store.filtered.length" class="empty-state">
        <div class="icon-wrap">
          <q-icon name="search_off" size="26px" />
        </div>
        <div class="title">找不到符合的新聞</div>
        <div class="desc">
          關鍵字只會篩已經載入的 {{ store.items.length }} 則。換個關鍵字，或載入更多再試。
        </div>
      </div>

      <template v-else>
        <div class="surface list" :class="{ 'list--dimmed': store.refreshing }">
          <component
            :is="item.url ? 'a' : 'div'"
            v-for="item in store.filtered"
            :key="item.id"
            class="row-item"
            :href="item.url || undefined"
            :target="item.url ? '_blank' : undefined"
            :rel="item.url ? 'noopener noreferrer' : undefined"
          >
            <div v-if="item.image" class="row-item__thumb">
              <img :src="item.image" alt="" loading="lazy" referrerpolicy="no-referrer" >
            </div>

            <div class="row-item__main">
              <div class="row-item__title">{{ item.headline }}</div>
              <div v-if="item.summary" class="row-item__summary">{{ item.summary }}</div>

              <div class="row-item__meta">
                <span v-if="item.source" class="row-item__source">{{ item.source }}</span>
                <span v-if="item.author">{{ item.author }}</span>
                <span class="tnum">
                  {{ formatRelativeTime(item.at) }}
                  <q-tooltip>{{ fullTime(item.at) }}</q-tooltip>
                </span>
              </div>

              <div v-if="item.symbols.length" class="row-item__tickers">
                <span v-for="s in item.symbols" :key="s" class="ticker">{{ s }}</span>
              </div>
            </div>

            <q-icon v-if="item.url" name="north_east" size="16px" class="row-item__go" />
          </component>
        </div>

        <div v-if="store.hasMore" class="more">
          <q-btn
            outline
            no-caps
            dense
            color="primary"
            class="q-px-md"
            :loading="store.loadingMore"
            label="載入更多"
            @click="store.loadMore()"
          />
          <span class="more__note">往更舊的方向再接一頁</span>
        </div>
        <div v-else-if="!store.isMock" class="more">
          <span class="more__note">已經到這組條件的最後一則</span>
        </div>
      </template>
    </div>
  </q-page>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useNewsStore } from '@/stores/news'
import { useSettingsStore } from '@/stores/settings'
import { NEWS_TOPICS } from '@/services/news'
import { formatRelativeTime } from '@/utils/format'

const store = useNewsStore()
const settings = useSettingsStore()

// 輸入中的值先放在本地，按 Enter 或離開欄位才送出去重抓，
// 免得每打一個字元就打一次 API
const customDraft = ref(store.customInput)

const isTopicActive = (value) => !store.customSymbols.length && store.topic === value

const conditionLabel = computed(() => {
  if (store.customSymbols.length) return `代號：${store.customSymbols.join('、')}`
  const { label, symbols } = store.currentTopic
  return symbols.length ? `${label}：${symbols.join('、')}` : `${label}：不限代號`
})

const cachedLabel = computed(() => {
  const d = new Date(store.cachedAt)
  const sameDay = d.toDateString() === new Date().toDateString()
  const time = d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })
  if (sameDay) return `今天 ${time}`
  return `${d.toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })} ${time}`
})

const updatedLabel = computed(() => {
  const d = new Date(store.lastUpdated)
  return `更新於 ${d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}`
})

function fullTime (ts) {
  return new Date(ts).toLocaleString('zh-TW', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })
}

function applyCustom () {
  store.setCustom(customDraft.value)
}

// 點主題時 store 會把自訂代號清掉，輸入框要跟著清
watch(() => store.customInput, (v) => { customDraft.value = v })

onMounted(() => {
  store.init()
  store.startAuto()
})

onBeforeUnmount(() => store.stopAuto())

watch(() => settings.marketAutoRefresh, () => store.startAuto())

// 換金鑰或切換代理後要重抓，不然畫面還是舊來源的資料
watch(
  () => [settings.alpacaKey, settings.alpacaSecret, settings.alpacaViaBackend],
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

// ── 條件列 ──────────────────────────────────────────────────
.filters
  display: flex
  align-items: center
  gap: 10px
  flex-wrap: wrap
  margin-bottom: 12px

.filters__symbols
  width: 240px

.filters__toggle
  :deep(.q-toggle__label)
    font-size: 12.5px
    color: var(--text-2)

.filters__stamp
  font-size: 12px
  color: var(--text-3)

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

// ── 搜尋列 ──────────────────────────────────────────────────
.toolbar
  display: flex
  align-items: center
  gap: 12px
  flex-wrap: wrap
  margin-bottom: 14px

.toolbar__search
  max-width: 340px
  flex: 1
  min-width: 200px

.toolbar__count
  font-size: 12.5px
  color: var(--text-3)
  margin-left: auto

// ── 列表 ────────────────────────────────────────────────────
.list
  overflow: hidden

.list--dimmed
  opacity: .6
  transition: opacity .15s ease

.row-item
  display: flex
  align-items: flex-start
  gap: 14px
  padding: 14px 16px
  color: inherit
  text-decoration: none
  transition: background-color .15s ease

  & + .row-item
    border-top: 1px solid var(--border)

  &[href]
    cursor: pointer

    &:hover
      background: var(--bg-subtle)

  &:focus-visible
    outline: 2px solid var(--brand-ring)
    outline-offset: -2px

.row-item__thumb
  flex: 0 0 auto
  width: 108px
  aspect-ratio: 16 / 9
  border-radius: 10px
  overflow: hidden
  background: var(--bg-inset)

  img
    width: 100%
    height: 100%
    object-fit: cover
    display: block

  @media (max-width: 599px)
    width: 80px

.row-item__main
  min-width: 0
  flex: 1

.row-item__title
  font-size: 14.5px
  font-weight: 600
  letter-spacing: -.01em
  line-height: 1.45
  display: -webkit-box
  -webkit-line-clamp: 2
  -webkit-box-orient: vertical
  overflow: hidden

.row-item__summary
  margin-top: 4px
  font-size: 12.5px
  line-height: 1.6
  color: var(--text-2)
  display: -webkit-box
  -webkit-line-clamp: 2
  -webkit-box-orient: vertical
  overflow: hidden

.row-item__meta
  display: flex
  flex-wrap: wrap
  align-items: center
  gap: 4px 12px
  margin-top: 6px
  font-size: 12px
  color: var(--text-3)

.row-item__source
  text-transform: uppercase
  letter-spacing: .04em
  font-weight: 650

.row-item__tickers
  display: flex
  flex-wrap: wrap
  gap: 6px
  margin-top: 8px

  .ticker
    height: 22px
    font-size: 11.5px
    padding: 0 8px

.row-item__go
  flex: 0 0 auto
  margin-top: 2px
  color: var(--text-3)

// ── 載入更多 ────────────────────────────────────────────────
.more
  display: flex
  align-items: center
  justify-content: center
  gap: 10px
  padding: 16px 0 4px

.more__note
  font-size: 12px
  color: var(--text-3)
</style>
