<template>
  <q-page class="q-pa-lg">
    <div class="page-container">
      <header class="page-head">
        <span class="eyebrow">
          <q-icon name="bolt" size="14px" />
          AI 摘要引擎
        </span>
        <h1 class="page-title">把一支股市影片，變成三分鐘可讀的重點</h1>
        <p class="page-sub">
          貼上 YouTube 連結，系統擷取字幕並產生重點條列、完整摘要與提及個股。
        </p>
      </header>

      <!-- 統計列 -->
      <div class="stat-row">
        <div v-for="s in stats" :key="s.label" class="stat">
          <div class="stat__label">{{ s.label }}</div>
          <div class="stat__value tnum">{{ s.value }}</div>
          <div class="stat__hint">{{ s.hint }}</div>
        </div>
      </div>

      <!-- 輸入區 -->
      <section class="surface console">
        <div class="surface-head">
          <q-icon name="link" size="18px" class="text-primary" />
          <div>
            <div class="title">影片來源</div>
            <div class="desc">支援 watch、youtu.be、shorts、embed 與 11 碼影片 ID。</div>
          </div>
        </div>

        <div class="surface-body">
          <q-input
            v-model="store.input"
            outlined
            clearable
            autofocus
            dense
            placeholder="https://www.youtube.com/watch?v=..."
            :error="!!store.error"
            :error-message="store.error"
            class="console__input"
            @keyup.enter="store.run()"
          >
            <template #prepend>
              <q-icon name="smart_display" />
            </template>
          </q-input>

          <div class="console__foot">
            <div class="console__meta">
              <span v-if="store.videoId" class="pill pill--brand tnum">
                <q-icon name="check_circle" size="14px" />
                {{ store.videoId }}
              </span>
              <span v-else class="console__hint">等待輸入有效連結</span>
              <span class="pill">{{ languageLabel }}</span>
              <span class="pill">{{ styleLabel }}</span>
            </div>

            <div class="console__actions">
              <q-btn
                flat
                no-caps
                color="grey-7"
                label="清除"
                :disable="store.loading"
                @click="store.reset()"
              />
              <q-btn
                unelevated
                no-caps
                class="btn-brand"
                icon="auto_awesome"
                label="產生摘要"
                :loading="store.loading"
                :disable="!store.canSubmit"
                @click="store.run()"
              />
            </div>
          </div>
        </div>
      </section>

      <!-- 結果區 -->
      <div class="result">
        <div class="result__head">
          <span class="section-label">分析結果</span>
          <q-separator class="col" />
        </div>

        <div v-if="store.loading" class="surface q-pa-md">
          <div class="row q-col-gutter-md">
            <div class="col-12 col-sm-5">
              <q-skeleton height="150px" class="rounded-borders" />
            </div>
            <div class="col-12 col-sm-7">
              <q-skeleton type="text" width="80%" class="text-h6" />
              <q-skeleton type="text" width="40%" />
              <q-skeleton type="text" width="90%" class="q-mt-md" />
              <q-skeleton type="text" v-for="i in 3" :key="i" />
            </div>
          </div>
        </div>

        <SummaryCard v-else-if="store.current" :data="store.current" />

        <div v-else class="empty-state">
          <div class="icon-wrap">
            <q-icon name="auto_awesome" size="26px" />
          </div>
          <div class="title">尚未產生摘要</div>
          <div class="desc">
            貼上影片連結後按「產生摘要」，結果會同時存進摘要紀錄。
            <template v-if="settings.useMock">
              <br >目前為 Mock 模式，回傳的是示範資料。
            </template>
          </div>
        </div>
      </div>
    </div>
  </q-page>
</template>

<script setup>
import { computed } from 'vue'
import SummaryCard from '@/components/SummaryCard.vue'
import { useSummaryStore } from '@/stores/summary'
import { useSettingsStore } from '@/stores/settings'

const store = useSummaryStore()
const settings = useSettingsStore()

const LANGUAGES = { 'zh-TW': '繁體中文', en: 'English', ja: '日本語' }
const STYLES = { bullet: '重點條列', paragraph: '短段落', detailed: '詳細逐段' }

const languageLabel = computed(() => LANGUAGES[settings.language] || settings.language)
const styleLabel = computed(() => STYLES[settings.style] || settings.style)

const stats = computed(() => {
  const last = store.history[0]
  return [
    { label: '已分析影片', value: store.history.length, hint: '本機保存上限 50 筆' },
    {
      label: '追蹤個股',
      value: new Set(store.history.flatMap((h) => h.tickers || [])).size,
      hint: '摘要中提及的代號'
    },
    {
      label: '最近一次',
      value: last ? new Date(last.createdAt).toLocaleDateString('zh-TW') : '—',
      hint: last ? last.channel || last.videoId : '尚無紀錄'
    }
  ]
})
</script>

<style lang="sass" scoped>
.stat-row
  display: grid
  grid-template-columns: repeat(3, 1fr)
  gap: 12px
  margin-bottom: 20px

  @media (max-width: 599px)
    grid-template-columns: 1fr

.stat
  background: var(--bg-surface)
  border: 1px solid var(--border)
  border-radius: var(--radius-md)
  padding: 14px 16px

.stat__label
  font-size: 11.5px
  font-weight: 600
  letter-spacing: .04em
  color: var(--text-3)

.stat__value
  font-size: 22px
  font-weight: 700
  letter-spacing: -.02em
  line-height: 1.25
  margin-top: 4px

.stat__hint
  font-size: 11.5px
  color: var(--text-3)
  margin-top: 2px
  overflow: hidden
  text-overflow: ellipsis
  white-space: nowrap

.console
  box-shadow: var(--shadow-md)

.console__input
  :deep(.q-field__control)
    height: 48px

.console__foot
  display: flex
  align-items: center
  justify-content: space-between
  gap: 12px
  flex-wrap: wrap
  margin-top: 14px

.console__meta
  display: flex
  align-items: center
  gap: 8px
  flex-wrap: wrap

.console__hint
  font-size: 12.5px
  color: var(--text-3)

.console__actions
  display: flex
  align-items: center
  gap: 8px
  margin-left: auto

.result
  margin-top: 28px

.result__head
  display: flex
  align-items: center
  gap: 12px
  margin-bottom: 12px
</style>
