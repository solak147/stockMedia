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
              開啟時回傳示範資料，不呼叫 Cloud Functions 的 <code>summarize</code>。
              只影響影片摘要；大盤資料看下面的 Alpaca 設定。
            </div>
            <div v-if="!settings.useMock && !auth.isLoggedIn" class="setting-row__warn">
              <q-icon name="warning" size="14px" />
              後端預設只接受已登入的請求，請先從右上角登入，否則會一直看到「請先登入再產生摘要」。
            </div>
          </div>
          <q-toggle v-model="settings.useMock" color="primary" />
        </div>
      </section>

      <section class="surface q-mb-md">
        <div class="surface-head">
          <q-icon name="query_stats" size="18px" class="text-primary" />
          <div>
            <div class="title">大盤資料（Alpaca）</div>
            <div class="desc">「總體概況」與「財經新聞」兩頁的來源。金鑰沒填齊時顯示示範資料。</div>
          </div>
          <q-space />
          <span :class="['pill', settings.hasMarketAccess ? 'pill--live' : 'pill--mock']">
            <span v-if="settings.hasMarketAccess" class="dot" />
            {{ settings.hasMarketAccess ? '已設定' : '示範資料' }}
          </span>
        </div>

        <div class="setting-row">
          <div class="setting-row__text">
            <div class="setting-row__label">API Key ID</div>
            <div class="setting-row__desc">
              到 <code>alpaca.markets</code> 註冊，在 Paper Trading 的面板產生一組金鑰即可
              （免費的 Basic 方案就有 IEX 的即時與歷史資料）。存在本機 localStorage。
            </div>
          </div>
          <q-input
            v-model="settings.alpacaKey"
            dense
            outlined
            clearable
            spellcheck="false"
            autocomplete="off"
            placeholder="PK…"
            class="setting-row__control setting-row__control--wide"
          />
        </div>

        <div class="setting-row">
          <div class="setting-row__text">
            <div class="setting-row__label">API Secret</div>
            <div class="setting-row__desc">
              產生金鑰時只會顯示一次，關掉就要重新產生。
              <br >注意：不走後端代理時，這組金鑰會出現在瀏覽器的請求標頭裡。
            </div>
          </div>
          <q-input
            v-model="settings.alpacaSecret"
            dense
            outlined
            clearable
            spellcheck="false"
            autocomplete="off"
            :type="showSecret ? 'text' : 'password'"
            placeholder="貼上 Alpaca API Secret"
            class="setting-row__control setting-row__control--wide"
          >
            <template #append>
              <q-icon
                :name="showSecret ? 'visibility_off' : 'visibility'"
                class="cursor-pointer"
                size="18px"
                @click="showSecret = !showSecret"
              />
            </template>
          </q-input>
        </div>

        <div class="setting-row">
          <div class="setting-row__text">
            <div class="setting-row__label">報價 feed</div>
            <div class="setting-row__desc">
              只影響<strong>報價</strong>（hero 與卡片的數字）。<code>IEX</code> 的即時報價
              免費方案就有，但只涵蓋 IEX 交易所的成交；<code>SIP</code> 的<em>即時</em>報價
              要付費方案，免費方案選了會收到 subscription 錯誤。<br >
              <strong>K 線不看這個設定</strong>：一律走 SIP 全市場行情（免費方案可以，
              但最後一根會延遲 15 分鐘），因為 IEX 的開高低畫成 K 線會失真。
            </div>
          </div>
          <q-select
            v-model="settings.alpacaFeed"
            dense
            outlined
            emit-value
            map-options
            class="setting-row__control"
            :options="feedOptions"
          />
        </div>

        <div class="setting-row">
          <div class="setting-row__text">
            <div class="setting-row__label">紙上交易金鑰</div>
            <div class="setting-row__desc">
              只影響盤中狀態（<code>/v2/clock</code> 在 trading API 上，紙上與實盤是不同網域）。
              行情資料兩者共用，抓不到狀態時會退回用美東交易時段推算。
            </div>
          </div>
          <q-toggle v-model="settings.alpacaPaper" color="primary" />
        </div>

        <div class="setting-row">
          <div class="setting-row__text">
            <div class="setting-row__label">透過後端代理</div>
            <div class="setting-row__desc">
              開啟後改打 <code>/api/alpaca/*</code>，金鑰留在後端（正式環境建議這樣做）。
            </div>
          </div>
          <q-toggle v-model="settings.alpacaViaBackend" color="primary" />
        </div>

        <div class="setting-row">
          <div class="setting-row__text">
            <div class="setting-row__label">自動更新</div>
            <div class="setting-row__desc">
              REST 輪詢：報價、歷史 K 線與盤中狀態。
              一次更新用掉 3 次請求，免費方案上限每分鐘 200 次。
              <br >「財經新聞」頁也吃這個開關，但間隔固定 5 分鐘（新聞不需要每分鐘重抓）。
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
import { useAuthStore } from '@/stores/auth'

const settings = useSettingsStore()
// 關掉 Mock 之後要打 Cloud Functions，而後端預設只收登入的請求
const auth = useAuthStore()

const showSecret = ref(false)

const feedOptions = [
  { label: 'IEX（免費）', value: 'iex' },
  { label: 'SIP（付費方案）', value: 'sip' }
]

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

.setting-row__warn
  display: flex
  align-items: flex-start
  gap: 6px
  margin-top: 6px
  font-size: 12px
  line-height: 1.5
  // 沒有專門的 warn 色；--chart-down 是唯一在明暗兩個主題都調過的警示紅
  color: var(--chart-down)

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
