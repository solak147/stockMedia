<template>
  <q-layout view="LHh LpR lFf" class="app-shell">
    <!-- 側邊工作列：品牌 + 導覽 + 執行模式 -->
    <q-drawer
      v-model="drawer"
      show-if-above
      :width="252"
      :breakpoint="1023"
      class="app-drawer"
    >
      <div class="app-drawer__inner">
        <div class="brand">
          <div class="brand__mark">
            <q-icon name="insights" size="20px" />
          </div>
          <div class="brand__text">
            <div class="brand__name">Stock Media</div>
            <div class="brand__tag">影片摘要工作台</div>
          </div>
        </div>

        <nav class="nav">
          <template v-for="group in navGroups" :key="group.label">
            <div class="section-label nav__group">{{ group.label }}</div>
            <router-link
              v-for="link in group.items"
              :key="link.to"
              :to="link.to"
              class="nav__item"
              active-class="nav__item--active"
              exact-active-class="nav__item--active"
            >
              <q-icon :name="link.icon" size="19px" />
              <span class="nav__label">{{ link.label }}</span>
              <span v-if="link.count" class="nav__count tnum">{{ link.count }}</span>
            </router-link>
          </template>
        </nav>

        <div class="drawer-foot">
          <div class="mode-card">
            <div class="mode-card__row">
              <span class="section-label">資料來源</span>
              <span :class="['pill', settings.useMock ? 'pill--mock' : 'pill--live']">
                <span v-if="!settings.useMock" class="dot" />
                {{ settings.useMock ? 'Mock' : 'Live API' }}
              </span>
            </div>
            <div class="mode-card__desc">
              {{ settings.useMock ? '目前使用示範資料，未呼叫後端。' : '已連線 /api/summarize。' }}
            </div>
            <q-btn
              flat
              dense
              no-caps
              size="12px"
              color="primary"
              class="q-mt-xs"
              label="切換設定"
              to="/settings"
            />
          </div>
        </div>
      </div>
    </q-drawer>

    <!-- 頂部列：目前頁面 + 全域動作 -->
    <q-header class="app-header">
      <div class="app-header__bar">
        <q-btn
          dense
          flat
          round
          icon="menu"
          class="app-header__menu"
          @click="drawer = !drawer"
        />

        <div class="app-header__title">
          <div class="crumb">工作台</div>
          <div class="current">{{ pageTitle }}</div>
        </div>

        <q-space />

        <span class="pill pill--brand app-header__stat tnum">
          <q-icon name="folder_open" size="14px" />
          {{ summary.history.length }} 筆紀錄
        </span>

        <q-btn
          dense
          flat
          round
          :icon="$q.dark.isActive ? 'light_mode' : 'dark_mode'"
          @click="$q.dark.toggle()"
        >
          <q-tooltip>{{ $q.dark.isActive ? '淺色模式' : '深色模式' }}</q-tooltip>
        </q-btn>

        <!-- 未登入：右上角一顆登入按鈕，按了跳彈窗（不換頁）。
             auth.ready 之前兩顆都不畫 —— 還在讀 IndexedDB，這時候顯示「登入」
             會讓已登入的人看到閃動。留一個等寬的位子避免版面跳動。 -->
        <div v-if="!auth.ready" class="user-slot" aria-hidden="true" />

        <q-btn
          v-else-if="!auth.isLoggedIn"
          unelevated
          no-caps
          dense
          icon="login"
          label="登入"
          class="btn-brand login-btn"
          @click="authOpen = true"
        />

        <!-- 已登入：頭像 + 帳號選單 -->
        <q-btn
          v-else
          flat
          round
          dense
          class="user-btn"
          :aria-label="`帳號選單：${auth.displayName}`"
        >
          <!-- Google 的頭像圖若載不出來（換過帳號、被擋圖）就退回文字縮寫，
               不要留一個破圖。referrerpolicy 是必要的：
               googleusercontent 帶 referrer 時會回 403 -->
          <img
            v-if="auth.user.photoURL && !photoFailed"
            class="avatar avatar--photo"
            :src="auth.user.photoURL"
            alt=""
            referrerpolicy="no-referrer"
            @error="photoFailed = true"
          >
          <div v-else class="avatar">{{ auth.initials }}</div>

          <q-menu anchor="bottom right" self="top right" :offset="[0, 8]">
            <div class="user-menu">
              <div class="user-menu__head">
                <div class="user-menu__name">{{ auth.displayName }}</div>
                <div class="user-menu__mail">{{ auth.user.email }}</div>
                <span class="pill user-menu__pill">
                  <q-icon :name="auth.isGoogleAccount ? 'account_circle' : 'mail'" size="13px" />
                  {{ auth.isGoogleAccount ? 'Google 帳號' : 'Email 登入' }}
                </span>
              </div>
              <q-list dense class="user-menu__list">
                <q-item v-close-popup clickable to="/settings">
                  <q-item-section avatar><q-icon name="tune" size="18px" /></q-item-section>
                  <q-item-section>設定</q-item-section>
                </q-item>
                <q-item v-close-popup clickable @click="onLogout">
                  <q-item-section avatar><q-icon name="logout" size="18px" /></q-item-section>
                  <q-item-section>登出</q-item-section>
                </q-item>
              </q-list>
            </div>
          </q-menu>
        </q-btn>
      </div>
    </q-header>

    <q-page-container>
      <router-view />
    </q-page-container>

    <AuthDialog v-model="authOpen" />
  </q-layout>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useQuasar } from 'quasar'
import AuthDialog from '@/components/AuthDialog.vue'
import { useAuthStore } from '@/stores/auth'
import { useSettingsStore } from '@/stores/settings'
import { useSummaryStore } from '@/stores/summary'

const $q = useQuasar()
const route = useRoute()
const auth = useAuthStore()
const settings = useSettingsStore()
const summary = useSummaryStore()

const drawer = ref(false)
const authOpen = ref(false)
const photoFailed = ref(false)

// 換人登入時要讓頭像重試一次，不然前一個人的載入失敗會一直沾著
watch(() => auth.user?.photoURL, () => { photoFailed.value = false })

async function onLogout () {
  await auth.logout()
  // 不換頁：沒有哪一頁需要登入，登出後留在原地就好
  if (!auth.error) $q.notify({ type: 'positive', message: '已登出' })
}

const pageTitle = computed(() => route.meta.title || '影片摘要')

const navGroups = computed(() => [
  {
    label: '工作區',
    items: [
      { label: '影片摘要', icon: 'auto_awesome', to: '/' },
      { label: '總體概況', icon: 'query_stats', to: '/market' },
      { label: '財經新聞', icon: 'newspaper', to: '/news' },
      { label: '摘要紀錄', icon: 'inventory_2', to: '/history', count: summary.history.length }
    ]
  },
  {
    label: '系統',
    items: [{ label: '設定', icon: 'tune', to: '/settings' }]
  }
])
</script>

<style lang="sass" scoped>
.app-drawer
  background: var(--bg-surface)
  border-right: 1px solid var(--border)

.app-drawer__inner
  height: 100%
  display: flex
  flex-direction: column
  padding: 16px 14px 14px

.brand
  display: flex
  align-items: center
  gap: 11px
  padding: 4px 6px 20px

.brand__mark
  width: 36px
  height: 36px
  border-radius: 11px
  display: grid
  place-items: center
  color: #fff
  background: linear-gradient(135deg, var(--brand-1), var(--brand-2))
  box-shadow: 0 8px 18px -10px var(--brand-ring)

.brand__name
  font-size: 15px
  font-weight: 700
  line-height: 1.2
  letter-spacing: -.02em
  color: var(--text-1)

.brand__tag
  font-size: 11.5px
  color: var(--text-3)
  margin-top: 2px

.nav
  flex: 1
  min-height: 0
  overflow-y: auto

.nav__group
  padding: 14px 10px 6px

  &:first-child
    padding-top: 2px

.nav__item
  display: flex
  align-items: center
  gap: 11px
  height: 40px
  padding: 0 10px
  margin-bottom: 2px
  border-radius: 10px
  color: var(--text-2)
  font-size: 13.5px
  font-weight: 550
  text-decoration: none
  transition: background-color .15s ease, color .15s ease

  &:hover
    background: var(--bg-subtle)
    color: var(--text-1)

.nav__item--active
  background: var(--brand-soft)
  color: var(--brand-1)
  font-weight: 650

  .q-icon
    color: var(--brand-1)

.nav__label
  flex: 1

.nav__count
  font-size: 11.5px
  font-weight: 700
  color: var(--text-3)
  background: var(--bg-inset)
  border-radius: 999px
  padding: 2px 7px

.drawer-foot
  padding-top: 12px

.mode-card
  border: 1px solid var(--border)
  border-radius: var(--radius-md)
  background: var(--bg-subtle)
  padding: 12px

.mode-card__row
  display: flex
  align-items: center
  justify-content: space-between
  gap: 8px

.mode-card__desc
  margin-top: 8px
  font-size: 11.5px
  line-height: 1.5
  color: var(--text-2)

// ── Header ──────────────────────────────────
.app-header
  background: var(--bg-header)
  backdrop-filter: saturate(1.6) blur(12px)
  color: var(--text-1)
  border-bottom: 1px solid var(--border)
  box-shadow: none

.app-header__bar
  display: flex
  align-items: center
  gap: 10px
  height: 60px
  padding: 0 20px

.app-header__menu
  display: none

  @media (max-width: 1023px)
    display: inline-flex

.crumb
  font-size: 11px
  font-weight: 600
  letter-spacing: .08em
  text-transform: uppercase
  color: var(--text-3)
  line-height: 1.1

.current
  font-size: 15px
  font-weight: 650
  letter-spacing: -.01em
  line-height: 1.3
  margin-top: 2px

.app-header__stat
  @media (max-width: 599px)
    display: none

// ── 帳號 ────────────────────────────────────
// auth.ready 之前的佔位：跟登入按鈕差不多寬，狀態確定時版面不跳
.user-slot
  width: 76px
  height: 32px
  margin-left: 4px

.login-btn
  height: 32px
  margin-left: 4px
  padding: 0 12px
  border-radius: 999px
  font-size: 13px

  :deep(.q-btn__content)
    gap: 5px

  :deep(.q-icon)
    font-size: 16px

.user-btn
  margin-left: 4px
  padding: 0

  // 頭像自己就是圓的，Quasar 的 ripple 方框會露出來
  :deep(.q-btn__content)
    width: 32px
    height: 32px

.avatar
  width: 32px
  height: 32px
  border-radius: 50%
  display: grid
  place-items: center
  font-size: 12px
  font-weight: 700
  letter-spacing: .02em
  color: #fff
  background: linear-gradient(135deg, #3d4a63, #1f2736)

.avatar--photo
  display: block
  object-fit: cover
  background: var(--bg-inset)

body.body--dark .avatar
  background: linear-gradient(135deg, #56637f, #2c3547)

.user-menu
  min-width: 230px

.user-menu__head
  padding: 14px 16px 12px
  border-bottom: 1px solid var(--border)

.user-menu__name
  font-size: 13.5px
  font-weight: 650
  letter-spacing: -.01em
  color: var(--text-1)

.user-menu__mail
  margin-top: 2px
  font-size: 12px
  color: var(--text-2)
  overflow-wrap: anywhere

.user-menu__pill
  margin-top: 10px
  height: 22px
  font-size: 11px

.user-menu__list
  padding: 6px

  .q-item
    border-radius: var(--radius-sm)
    min-height: 38px
    font-size: 13px
    color: var(--text-1)

  :deep(.q-item__section--avatar)
    min-width: 28px
    color: var(--text-2)
</style>
