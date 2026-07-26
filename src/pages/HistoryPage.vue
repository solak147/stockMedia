<template>
  <q-page class="q-pa-lg">
    <div class="page-container">
      <header class="page-head row items-end q-col-gutter-md">
        <div class="col">
          <span class="eyebrow">
            <q-icon name="inventory_2" size="14px" />
            Archive
          </span>
          <h1 class="page-title">摘要紀錄</h1>
          <p class="page-sub">所有產生過的摘要都保存在本機瀏覽器，最多 50 筆。</p>
        </div>
        <div class="col-auto">
          <q-btn
            v-if="store.history.length"
            outline
            no-caps
            dense
            color="negative"
            icon="delete_sweep"
            label="全部清除"
            class="q-px-sm"
            @click="confirmClear"
          />
        </div>
      </header>

      <div v-if="store.history.length" class="toolbar">
        <q-input
          v-model="keyword"
          dense
          outlined
          clearable
          placeholder="搜尋標題、頻道或股票代號"
          class="toolbar__search"
        >
          <template #prepend>
            <q-icon name="search" />
          </template>
        </q-input>
        <span class="toolbar__count tnum">
          {{ filtered.length }} / {{ store.history.length }} 筆
        </span>
      </div>

      <div v-if="!store.history.length" class="empty-state">
        <div class="icon-wrap">
          <q-icon name="inventory_2" size="26px" />
        </div>
        <div class="title">還沒有任何紀錄</div>
        <div class="desc">產生第一份摘要後，這裡會列出全部歷史。</div>
        <q-btn unelevated no-caps class="btn-brand q-mt-md" label="前往影片摘要" to="/" />
      </div>

      <div v-else-if="!filtered.length" class="empty-state">
        <div class="icon-wrap">
          <q-icon name="search_off" size="26px" />
        </div>
        <div class="title">找不到符合的紀錄</div>
        <div class="desc">換個關鍵字試試。</div>
      </div>

      <div v-else class="surface list">
        <div
          v-for="item in filtered"
          :key="item.videoId"
          class="row-item"
          role="button"
          tabindex="0"
          @click="open(item)"
          @keyup.enter="open(item)"
        >
          <div class="row-item__thumb">
            <img :src="thumbnailUrl(item.videoId)" alt="" loading="lazy" >
          </div>

          <div class="row-item__main">
            <div class="row-item__title">{{ item.title || item.videoId }}</div>
            <div class="row-item__meta">
              <span v-if="item.channel">{{ item.channel }}</span>
              <span class="tnum">{{ formatDate(item.createdAt) }}</span>
              <span v-if="item.bullets?.length" class="tnum">{{ item.bullets.length }} 個重點</span>
            </div>
            <div v-if="item.tickers?.length" class="row-item__tickers">
              <span v-for="t in item.tickers.slice(0, 4)" :key="t" class="ticker">{{ t }}</span>
            </div>
          </div>

          <div class="row-item__actions">
            <q-btn flat dense round icon="north_east" size="12px" @click.stop="open(item)">
              <q-tooltip>開啟摘要</q-tooltip>
            </q-btn>
            <q-btn
              flat
              dense
              round
              icon="delete_outline"
              size="12px"
              @click.stop="store.removeFromHistory(item.videoId)"
            >
              <q-tooltip>刪除</q-tooltip>
            </q-btn>
          </div>
        </div>
      </div>
    </div>
  </q-page>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useQuasar } from 'quasar'
import { useSummaryStore } from '@/stores/summary'
import { thumbnailUrl } from '@/services/youtube'

const store = useSummaryStore()
const router = useRouter()
const $q = useQuasar()

const keyword = ref('')

const filtered = computed(() => {
  const kw = keyword.value?.trim().toLowerCase()
  if (!kw) return store.history
  return store.history.filter((h) =>
    [h.title, h.channel, ...(h.tickers || [])]
      .filter(Boolean)
      .some((field) => String(field).toLowerCase().includes(kw))
  )
})

function formatDate (iso) {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('zh-TW')
}

function open (item) {
  store.openFromHistory(item)
  router.push({ name: 'home' })
}

function confirmClear () {
  $q.dialog({
    title: '清除全部紀錄',
    message: '這個動作無法復原，確定要清除嗎？',
    cancel: true,
    ok: { label: '清除', color: 'negative', flat: true }
  }).onOk(() => store.clearHistory())
}
</script>

<style lang="sass" scoped>
.toolbar
  display: flex
  align-items: center
  gap: 12px
  margin-bottom: 14px

.toolbar__search
  max-width: 340px
  flex: 1

.toolbar__count
  font-size: 12.5px
  color: var(--text-3)
  margin-left: auto

.list
  overflow: hidden

.row-item
  display: flex
  align-items: center
  gap: 14px
  padding: 12px 16px
  cursor: pointer
  transition: background-color .15s ease

  & + .row-item
    border-top: 1px solid var(--border)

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

.row-item__meta
  display: flex
  flex-wrap: wrap
  gap: 4px 12px
  margin-top: 4px
  font-size: 12px
  color: var(--text-3)

.row-item__tickers
  display: flex
  flex-wrap: wrap
  gap: 6px
  margin-top: 8px

  .ticker
    height: 22px
    font-size: 11.5px
    padding: 0 8px

.row-item__actions
  display: flex
  align-items: center
  gap: 2px
  color: var(--text-3)
</style>
