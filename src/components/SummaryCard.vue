<template>
  <article class="surface report">
    <!-- 影片資訊 -->
    <div class="report__hero">
      <a class="thumb" :href="watchUrl(data.videoId)" target="_blank" rel="noopener">
        <img :src="thumbnailUrl(data.videoId)" alt="" loading="lazy" >
        <span class="thumb__play">
          <q-icon name="play_arrow" size="22px" />
        </span>
        <span v-if="data.duration" class="thumb__time tnum">{{ data.duration }}</span>
      </a>

      <div class="meta">
        <h2 class="meta__title">{{ data.title || '（未提供標題）' }}</h2>

        <div class="meta__line">
          <span v-if="data.channel" class="meta__channel">
            <q-icon name="account_circle" size="15px" />
            {{ data.channel }}
          </span>
          <span v-if="data.publishedAt" class="tnum">{{ formatDate(data.publishedAt) }}</span>
          <span v-if="data.duration" class="tnum">{{ data.duration }}</span>
        </div>

        <!-- 摘要品質的來源說明：沒字幕時內容只來自標題與說明，這件事一定要講 -->
        <div v-if="sourceNote" class="meta__note">
          <q-icon name="info" size="14px" />
          <span>{{ sourceNote }}</span>
        </div>

        <div v-if="data.tickers?.length" class="meta__tickers">
          <span class="section-label">提及個股</span>
          <span v-for="t in data.tickers" :key="t" class="ticker">{{ t }}</span>
        </div>
      </div>
    </div>

    <!-- 重點 -->
    <section v-if="data.bullets?.length" class="block">
      <div class="block__head">
        <q-icon name="format_list_bulleted" size="16px" />
        <span>重點整理</span>
        <span class="block__count tnum">{{ data.bullets.length }}</span>
      </div>
      <ol class="bullets">
        <li v-for="(b, i) in data.bullets" :key="i">
          <span class="bullets__no tnum">{{ String(i + 1).padStart(2, '0') }}</span>
          <span class="bullets__text">{{ b }}</span>
        </li>
      </ol>
    </section>

    <!-- 摘要 -->
    <section v-if="data.summary" class="block">
      <div class="block__head">
        <q-icon name="subject" size="16px" />
        <span>完整摘要</span>
      </div>
      <div class="summary-text">{{ data.summary }}</div>
    </section>

    <footer class="report__foot">
      <span class="report__stamp tnum">
        <q-icon name="schedule" size="14px" />
        {{ data.createdAt ? formatDateTime(data.createdAt) : '' }}
      </span>
      <q-space />
      <q-btn flat no-caps dense icon="content_copy" label="複製摘要" @click="copy" />
      <q-btn
        outline
        no-caps
        dense
        icon="open_in_new"
        label="看原片"
        type="a"
        :href="watchUrl(data.videoId)"
        target="_blank"
        class="q-px-sm"
      />
    </footer>
  </article>
</template>

<script setup>
import { computed } from 'vue'
import { useQuasar } from 'quasar'
import { thumbnailUrl, watchUrl } from '@/services/youtube'

const props = defineProps({
  data: { type: Object, required: true }
})

const $q = useQuasar()

/**
 * 摘要是從哪來的。舊的紀錄（localStorage）沒有 source 欄位，
 * 那就什麼都不顯示 —— 不要對舊資料亂猜。
 */
const sourceNote = computed(() => {
  const { source, isAutoCaption, transcriptLang } = props.data
  if (source === 'metadata') {
    return '這支影片沒有可用的字幕，摘要僅根據標題與影片說明整理。'
  }
  if (source === 'transcript' && isAutoCaption) {
    return `字幕來源為 YouTube 自動辨識（${transcriptLang}），專有名詞可能有誤。`
  }
  return ''
})

function formatDate (iso) {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('zh-TW')
}

function formatDateTime (iso) {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('zh-TW')
}

async function copy () {
  const { title, bullets, summary } = props.data
  const text = [
    title,
    bullets?.length ? bullets.map((b) => `• ${b}`).join('\n') : '',
    summary
  ].filter(Boolean).join('\n\n')

  try {
    await navigator.clipboard.writeText(text)
    $q.notify({ type: 'positive', message: '已複製摘要' })
  } catch {
    $q.notify({ type: 'negative', message: '複製失敗，請手動選取' })
  }
}
</script>

<style lang="sass" scoped>
.report
  overflow: hidden

.report__hero
  display: grid
  grid-template-columns: 260px 1fr
  gap: 20px
  padding: 20px
  border-bottom: 1px solid var(--border)

  @media (max-width: 767px)
    grid-template-columns: 1fr
    gap: 16px

.thumb
  position: relative
  display: block
  aspect-ratio: 16 / 9
  border-radius: var(--radius-md)
  overflow: hidden
  background: var(--bg-inset)

  img
    width: 100%
    height: 100%
    object-fit: cover
    display: block
    transition: transform .35s ease

  &:hover img
    transform: scale(1.04)

.thumb__play
  position: absolute
  inset: 0
  margin: auto
  width: 46px
  height: 46px
  border-radius: 50%
  display: grid
  place-items: center
  color: #fff
  background: rgba(12, 16, 24, .58)
  backdrop-filter: blur(4px)
  border: 1px solid rgba(255, 255, 255, .28)

.thumb__time
  position: absolute
  right: 8px
  bottom: 8px
  padding: 2px 6px
  border-radius: 6px
  font-size: 11.5px
  font-weight: 600
  color: #fff
  background: rgba(12, 16, 24, .78)

.meta__title
  font-size: 19px
  line-height: 1.4
  font-weight: 700
  letter-spacing: -.02em
  margin: 0

.meta__line
  display: flex
  align-items: center
  flex-wrap: wrap
  gap: 6px 14px
  margin-top: 10px
  font-size: 12.5px
  color: var(--text-2)

.meta__channel
  display: inline-flex
  align-items: center
  gap: 5px
  font-weight: 600
  color: var(--text-1)

.meta__note
  display: flex
  align-items: flex-start
  gap: 6px
  margin-top: 10px
  font-size: 12px
  line-height: 1.5
  color: var(--text-3)

.meta__tickers
  display: flex
  align-items: center
  flex-wrap: wrap
  gap: 8px
  margin-top: 16px

.block
  padding: 20px

  & + .block
    border-top: 1px solid var(--border)

.block__head
  display: flex
  align-items: center
  gap: 8px
  font-size: 13px
  font-weight: 650
  letter-spacing: -.01em
  color: var(--text-1)
  margin-bottom: 14px

  .q-icon
    color: var(--brand-1)

.block__count
  font-size: 11px
  font-weight: 700
  color: var(--text-3)
  background: var(--bg-inset)
  border-radius: 999px
  padding: 1px 7px

.bullets
  list-style: none
  margin: 0
  padding: 0

  li
    display: flex
    gap: 12px
    padding: 10px 0
    font-size: 14.5px
    line-height: 1.7

    & + li
      border-top: 1px dashed var(--border)

.bullets__no
  flex: 0 0 auto
  font-size: 11.5px
  font-weight: 700
  color: var(--brand-1)
  background: var(--brand-soft)
  border-radius: 6px
  padding: 2px 6px
  height: 22px
  margin-top: 3px

.report__foot
  display: flex
  align-items: center
  gap: 8px
  padding: 12px 16px
  border-top: 1px solid var(--border)
  background: var(--bg-subtle)

.report__stamp
  display: inline-flex
  align-items: center
  gap: 5px
  font-size: 12px
  color: var(--text-3)
</style>
