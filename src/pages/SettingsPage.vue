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
              只影響影片摘要；大盤資料看下面的 Finnhub 設定。
            </div>
          </div>
          <q-toggle v-model="settings.useMock" color="primary" />
        </div>
      </section>

      <section class="surface q-mb-md">
        <div class="surface-head">
          <q-icon name="query_stats" size="18px" class="text-primary" />
          <div>
            <div class="title">大盤資料（Finnhub）</div>
            <div class="desc">「總體概況」頁的報價來源。沒填 Key 時顯示示範資料。</div>
          </div>
          <q-space />
          <span :class="['pill', settings.hasMarketAccess ? 'pill--live' : 'pill--mock']">
            <span v-if="settings.hasMarketAccess" class="dot" />
            {{ settings.hasMarketAccess ? '已設定' : '示範資料' }}
          </span>
        </div>

        <div class="setting-row">
          <div class="setting-row__text">
            <div class="setting-row__label">API Key</div>
            <div class="setting-row__desc">
              到 <code>finnhub.io</code> 註冊免費方案即可取得。存在本機 localStorage。
              <br >注意：不走後端代理時，這個 Key 會出現在瀏覽器的請求裡。
            </div>
          </div>
          <q-input
            v-model="settings.finnhubToken"
            dense
            outlined
            clearable
            spellcheck="false"
            autocomplete="off"
            :type="showToken ? 'text' : 'password'"
            placeholder="貼上 Finnhub API Key"
            class="setting-row__control setting-row__control--wide"
          >
            <template #append>
              <q-icon
                :name="showToken ? 'visibility_off' : 'visibility'"
                class="cursor-pointer"
                size="18px"
                @click="showToken = !showToken"
              />
            </template>
          </q-input>
        </div>

        <div class="setting-row">
          <div class="setting-row__text">
            <div class="setting-row__label">透過後端代理</div>
            <div class="setting-row__desc">
              開啟後改打 <code>/api/finnhub/*</code>，Key 留在後端（正式環境建議這樣做）。
            </div>
          </div>
          <q-toggle v-model="settings.finnhubViaBackend" color="primary" />
        </div>

        <div class="setting-row">
          <div class="setting-row__text">
            <div class="setting-row__label">即時成交串流</div>
            <div class="setting-row__desc">
              用 WebSocket 訂閱四個代號的成交（免費方案就有，不吃每分鐘 60 次的額度）。
              走勢圖的「即時累積」靠它，關掉就只剩下面的輪詢。
            </div>
          </div>
          <q-toggle v-model="settings.marketStream" color="primary" />
        </div>

        <div class="setting-row">
          <div class="setting-row__text">
            <div class="setting-row__label">自動更新報價</div>
            <div class="setting-row__desc">
              REST 輪詢，補上前一日收盤與當日高低。免費方案上限每分鐘 60 次，
              一次更新會用掉 4 個代號的額度。
            </div>
          </div>
          <div class="setting-row__control row items-center no-wrap q-gutter-sm">
            <q-select
              v-model="settings.marketRefreshSec"
              dense
              outlined
              emit-value
              map-options
              class="col"
              :options="intervalOptions"
              :disable="!settings.marketAutoRefresh"
            />
            <q-toggle v-model="settings.marketAutoRefresh" color="primary" />
          </div>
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
import { ref } from 'vue'
import { useSettingsStore } from '@/stores/settings'

const settings = useSettingsStore()

const showToken = ref(false)

const intervalOptions = [
  { label: '每 30 秒', value: 30 },
  { label: '每 60 秒', value: 60 },
  { label: '每 5 分鐘', value: 300 }
]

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

.setting-row__control--wide
  width: 260px

  @media (max-width: 599px)
    width: 180px

.foot-note
  display: flex
  align-items: center
  gap: 6px
  margin-top: 16px
  font-size: 12.5px
  color: var(--text-3)
</style>
