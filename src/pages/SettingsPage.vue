<template>
  <q-page class="q-pa-lg">
    <div class="page-container page-container--narrow">
      <header class="page-head">
        <span class="eyebrow">
          <q-icon name="tune" size="14px" />
          Preferences
        </span>
        <h1 class="page-title">設定</h1>
        <p class="page-sub">所有偏好只存在這台瀏覽器的 localStorage，不會上傳。</p>
      </header>

      <section class="surface q-mb-md">
        <div class="surface-head">
          <q-icon name="dns" size="18px" class="text-primary" />
          <div>
            <div class="title">資料來源</div>
            <div class="desc">後端尚未接上時，可用 Mock 模式跑完整前端流程。</div>
          </div>
          <q-space />
          <span :class="['pill', settings.useMock ? 'pill--mock' : 'pill--live']">
            <span v-if="!settings.useMock" class="dot" />
            {{ settings.useMock ? 'Mock' : 'Live API' }}
          </span>
        </div>

        <div class="setting-row">
          <div class="setting-row__text">
            <div class="setting-row__label">Mock 模式</div>
            <div class="setting-row__desc">
              開啟時回傳示範資料，不呼叫 <code>POST /api/summarize</code>。
            </div>
          </div>
          <q-toggle v-model="settings.useMock" color="primary" />
        </div>
      </section>

      <section class="surface">
        <div class="surface-head">
          <q-icon name="auto_awesome" size="18px" class="text-primary" />
          <div>
            <div class="title">摘要輸出</div>
            <div class="desc">影響送給後端的 language 與 style 參數。</div>
          </div>
        </div>

        <div class="setting-row">
          <div class="setting-row__text">
            <div class="setting-row__label">摘要語言</div>
            <div class="setting-row__desc">產生摘要與重點時使用的語言。</div>
          </div>
          <q-select
            v-model="settings.language"
            dense
            outlined
            emit-value
            map-options
            class="setting-row__control"
            :options="languageOptions"
          />
        </div>

        <div class="setting-row">
          <div class="setting-row__text">
            <div class="setting-row__label">摘要風格</div>
            <div class="setting-row__desc">條列適合快速掃讀，逐段適合完整回顧。</div>
          </div>
          <q-select
            v-model="settings.style"
            dense
            outlined
            emit-value
            map-options
            class="setting-row__control"
            :options="styleOptions"
          />
        </div>
      </section>

      <p class="foot-note">
        <q-icon name="lock" size="14px" />
        設定與摘要紀錄皆保存在本機，清除瀏覽器資料後會一併消失。
      </p>
    </div>
  </q-page>
</template>

<script setup>
import { useSettingsStore } from '@/stores/settings'

const settings = useSettingsStore()

const languageOptions = [
  { label: '繁體中文', value: 'zh-TW' },
  { label: 'English', value: 'en' },
  { label: '日本語', value: 'ja' }
]

const styleOptions = [
  { label: '重點條列', value: 'bullet' },
  { label: '短段落', value: 'paragraph' },
  { label: '詳細逐段', value: 'detailed' }
]
</script>

<style lang="sass" scoped>
.page-container--narrow
  max-width: 760px

.setting-row
  display: flex
  align-items: center
  gap: 20px
  padding: 16px 20px

  & + .setting-row
    border-top: 1px solid var(--border)

.setting-row__text
  flex: 1
  min-width: 0

.setting-row__label
  font-size: 14px
  font-weight: 600
  letter-spacing: -.01em

.setting-row__desc
  font-size: 12.5px
  color: var(--text-2)
  margin-top: 3px

  code
    background: var(--bg-inset)
    border-radius: 5px
    padding: 1px 5px
    font-size: 11.5px

.setting-row__control
  width: 180px
  flex: 0 0 auto

.foot-note
  display: flex
  align-items: center
  gap: 6px
  margin-top: 16px
  font-size: 12.5px
  color: var(--text-3)
</style>
