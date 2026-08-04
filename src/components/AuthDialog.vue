<template>
  <!-- 登入不是進站的門檻，是右上角按了才跳的彈窗。
       pending 時鎖住（persistent）：登入請求已經送出去了，這時候關掉視窗
       只會讓人以為沒登入成功。 -->
  <q-dialog
    v-model="open"
    :persistent="auth.pending"
    transition-show="jump-up"
    transition-hide="jump-down"
    @hide="onHide"
  >
    <div class="auth surface" role="document">
      <q-btn
        v-close-popup
        flat
        dense
        round
        icon="close"
        size="12px"
        class="auth__close"
        aria-label="關閉"
        :disable="auth.pending"
      />

      <div class="auth__head">
        <div class="auth__mark">
          <q-icon name="insights" size="20px" />
        </div>
        <!-- h2 而不是 h1：頁面本身的 h1 還在底下，彈窗不該搶走文件的第一層標題 -->
        <h2 class="auth__title">{{ copy.title }}</h2>
        <p class="auth__sub">{{ copy.sub }}</p>
      </div>

      <!-- Firebase 沒設定時整個表單是關的，直接說清楚缺什麼 -->
      <div v-if="!auth.isFirebaseConfigured" class="notice notice--warn">
        <q-icon name="warning_amber" size="18px" />
        <div>
          <div class="notice__title">尚未設定 Firebase，登入功能未啟用</div>
          <div class="notice__desc">
            複製 <code>.env.example</code> 成 <code>.env.local</code> 並填入 Firebase
            專案設定後重啟 dev server。目前缺：
            <code v-for="k in missingFirebaseKeys" :key="k" class="q-mr-xs">{{ k }}</code>
          </div>
        </div>
      </div>

      <template v-else>
        <!-- ── Google ───────────────────────────────────── -->
        <q-btn
          v-if="mode !== 'reset'"
          outline
          no-caps
          class="auth__google full-width"
          :loading="auth.pending && lastAction === 'google'"
          :disable="auth.pending"
          @click="onGoogle"
        >
          <span class="auth__google-icon" v-html="GOOGLE_SVG" />
          使用 Google 帳號{{ mode === 'register' ? '註冊' : '登入' }}
        </q-btn>

        <div v-if="mode !== 'reset'" class="auth__or">
          <span>或使用 Email</span>
        </div>

        <!-- ── 錯誤 ─────────────────────────────────────── -->
        <!-- aria-live：錯誤是非預期出現的，螢幕閱讀器要主動唸出來 -->
        <div v-if="auth.error" class="notice notice--error" role="alert" aria-live="assertive">
          <q-icon name="error_outline" size="18px" />
          <div class="notice__desc">{{ auth.error }}</div>
        </div>

        <div v-if="resetSent" class="notice notice--ok" role="status" aria-live="polite">
          <q-icon name="mark_email_read" size="18px" />
          <div>
            <div class="notice__title">重設連結已送出</div>
            <!-- 故意不寫「已寄到你的信箱」：Email 沒註冊過也會走到這裡，
                 Firebase 刻意不告訴前端哪些 Email 存在 -->
            <div class="notice__desc">
              如果 <strong>{{ email }}</strong> 有註冊過，幾分鐘內會收到重設密碼的信，
              記得看一下垃圾信匣。
            </div>
          </div>
        </div>

        <!-- ── 表單 ─────────────────────────────────────── -->
        <q-form class="auth__form" @submit="onSubmit">
          <label v-if="mode === 'register'" class="field">
            <span class="field__label">顯示名稱<span class="field__hint">（選填）</span></span>
            <q-input
              v-model="name"
              dense
              outlined
              autocomplete="name"
              placeholder="要顯示在右上角的名字"
              :disable="auth.pending"
            />
          </label>

          <label class="field">
            <span class="field__label">Email</span>
            <q-input
              v-model="email"
              dense
              outlined
              autofocus
              type="email"
              autocomplete="email"
              spellcheck="false"
              placeholder="you@example.com"
              :disable="auth.pending"
              :rules="[(v) => !!v?.trim() || '請輸入 Email']"
              lazy-rules
              hide-bottom-space
            />
          </label>

          <label v-if="mode !== 'reset'" class="field">
            <span class="field__label">
              密碼
              <q-btn
                v-if="mode === 'login'"
                flat
                dense
                no-caps
                size="11px"
                color="primary"
                class="field__action"
                label="忘記密碼？"
                :disable="auth.pending"
                @click="switchMode('reset')"
              />
            </span>
            <q-input
              v-model="password"
              dense
              outlined
              :type="showPassword ? 'text' : 'password'"
              :autocomplete="mode === 'register' ? 'new-password' : 'current-password'"
              :placeholder="mode === 'register' ? '至少 6 個字元' : '輸入密碼'"
              :disable="auth.pending"
              :rules="passwordRules"
              lazy-rules
              hide-bottom-space
            >
              <template #append>
                <q-icon
                  :name="showPassword ? 'visibility_off' : 'visibility'"
                  class="cursor-pointer"
                  size="18px"
                  :aria-label="showPassword ? '隱藏密碼' : '顯示密碼'"
                  @click="showPassword = !showPassword"
                />
              </template>
            </q-input>
          </label>

          <label v-if="mode === 'register'" class="field">
            <span class="field__label">再次輸入密碼</span>
            <q-input
              v-model="confirm"
              dense
              outlined
              :type="showPassword ? 'text' : 'password'"
              autocomplete="new-password"
              placeholder="確認密碼"
              :disable="auth.pending"
              :rules="[(v) => v === password || '兩次輸入的密碼不一樣']"
              lazy-rules
              hide-bottom-space
            />
          </label>

          <q-btn
            unelevated
            no-caps
            type="submit"
            class="btn-brand full-width q-mt-sm"
            :label="copy.submit"
            :loading="auth.pending && lastAction === 'email'"
            :disable="auth.pending"
          />
        </q-form>

        <!-- ── 切換 ─────────────────────────────────────── -->
        <div class="auth__switch">
          <template v-if="mode === 'login'">
            還沒有帳號？
            <q-btn flat dense no-caps size="12px" color="primary" label="註冊一個" @click="switchMode('register')" />
          </template>
          <template v-else-if="mode === 'register'">
            已經有帳號了？
            <q-btn flat dense no-caps size="12px" color="primary" label="直接登入" @click="switchMode('login')" />
          </template>
          <template v-else>
            <q-btn flat dense no-caps size="12px" color="primary" icon="arrow_back" label="回登入" @click="switchMode('login')" />
          </template>
        </div>

        <p class="auth__foot">
          <q-icon name="lock" size="13px" />
          登入狀態由 Firebase 保管，密碼不會經過這個前端以外的地方。
        </p>
      </template>
    </div>
  </q-dialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useQuasar } from 'quasar'
import { useAuthStore } from '@/stores/auth'
import { missingFirebaseKeys } from '@/services/firebase'

// 官方 G 標誌。inline SVG 而不是圖檔：省一次請求，也不用管 public/ 路徑。
// 四個顏色是 Google 品牌規範規定的，不要換成 currentColor。
const GOOGLE_SVG = `<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true" focusable="false">
  <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.91c1.7-1.57 2.69-3.88 2.69-6.62Z"/>
  <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.91-2.26c-.81.54-1.84.86-3.05.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.34A9 9 0 0 0 9 18Z"/>
  <path fill="#FBBC05" d="M3.97 10.72a5.41 5.41 0 0 1 0-3.44V4.94H.96a9 9 0 0 0 0 8.12l3.01-2.34Z"/>
  <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.59C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.94l3.01 2.34C4.68 5.16 6.66 3.58 9 3.58Z"/>
</svg>`

const open = defineModel({ type: Boolean })

const $q = useQuasar()
const auth = useAuthStore()

/** 'login' | 'register' | 'reset' */
const mode = ref('login')
/** 哪個按鈕該轉圈：store 只有一個 pending，兩顆按鈕要自己分 */
const lastAction = ref('')

const name = ref('')
const email = ref('')
const password = ref('')
const confirm = ref('')
const showPassword = ref(false)
const resetSent = ref(false)

const COPY = {
  login: {
    title: '登入 Stock Media',
    sub: '登入後摘要紀錄可以跟著帳號走，不再只留在這台瀏覽器。',
    submit: '登入'
  },
  register: {
    title: '建立帳號',
    sub: '用 Email 註冊，密碼至少 6 個字元。',
    submit: '註冊並登入'
  },
  reset: {
    title: '重設密碼',
    sub: '輸入註冊時用的 Email，我們寄一條重設連結給你。',
    submit: '寄送重設連結'
  }
}

const copy = computed(() => COPY[mode.value])

// 註冊時才擋長度：登入不該幫 Firebase 判斷密碼合不合規，
// 舊帳號的密碼規則可能跟現在不一樣，擋在前端只會讓人登不進來。
const passwordRules = computed(() =>
  mode.value === 'register'
    ? [
        (v) => !!v || '請輸入密碼',
        (v) => (v?.length ?? 0) >= 6 || '密碼至少要 6 個字元'
      ]
    : [(v) => !!v || '請輸入密碼']
)

function switchMode (next) {
  mode.value = next
  // 換模式時把上一個模式的錯誤與提示清掉，不然「註冊失敗」會留在登入表單上
  auth.clearError()
  resetSent.value = false
  confirm.value = ''
  if (next === 'reset') password.value = ''
}

async function onGoogle () {
  lastAction.value = 'google'
  await auth.signInWithGoogle()
}

async function onSubmit () {
  lastAction.value = 'email'
  resetSent.value = false

  if (mode.value === 'reset') {
    if (await auth.sendReset(email.value)) resetSent.value = true
    return
  }

  if (mode.value === 'register') {
    await auth.registerWithEmail(email.value, password.value, name.value)
  } else {
    await auth.signInWithEmail(email.value, password.value)
  }
}

// 登入成功就關窗 —— 不換頁。使用者是在某一頁按登入的，登完該留在原地。
// 用 watch 而不是在 onSubmit 裡關：另一個分頁登入時 onAuthStateChanged 也會同步過來，
// 這時候這邊的彈窗也該自己收掉。
watch(
  () => auth.isLoggedIn,
  (yes) => {
    if (!yes || !open.value) return
    open.value = false
    $q.notify({ type: 'positive', message: `已登入：${auth.displayName}` })
  }
)

/** 關窗時把狀態清乾淨，下次打開是全新的表單（密碼尤其不能留） */
function onHide () {
  auth.clearError()
  mode.value = 'login'
  lastAction.value = ''
  name.value = ''
  email.value = ''
  password.value = ''
  confirm.value = ''
  showPassword.value = false
  resetSent.value = false
}
</script>

<style lang="sass" scoped>
.auth
  position: relative
  width: 100%
  max-width: 420px
  padding: 28px
  border-radius: var(--radius-lg)

.auth__close
  position: absolute
  top: 10px
  right: 10px
  color: var(--text-3)

.auth__head
  text-align: center
  margin-bottom: 22px

.auth__mark
  width: 40px
  height: 40px
  margin: 0 auto 14px
  border-radius: 12px
  display: grid
  place-items: center
  color: #fff
  background: linear-gradient(135deg, var(--brand-1), var(--brand-2))
  box-shadow: 0 8px 18px -10px var(--brand-ring)

.auth__title
  font-size: 20px
  font-weight: 700
  letter-spacing: -.02em
  line-height: 1.3
  margin: 0

.auth__sub
  margin: 6px 0 0
  font-size: 13px
  color: var(--text-2)

.auth__google
  height: 42px
  border-radius: var(--radius-md)
  color: var(--text-1)

  :deep(.q-btn__content)
    gap: 10px

.auth__google-icon
  display: inline-flex

// 「或使用 Email」：左右兩條線靠 ::before/::after 畫，不用額外的 div
.auth__or
  display: flex
  align-items: center
  gap: 12px
  margin: 18px 0 16px
  font-size: 11.5px
  font-weight: 600
  letter-spacing: .04em
  color: var(--text-3)

  &::before,
  &::after
    content: ''
    flex: 1
    height: 1px
    background: var(--border)

.auth__form
  display: flex
  flex-direction: column
  gap: 14px

.field
  display: block

.field__label
  display: flex
  align-items: center
  justify-content: space-between
  gap: 8px
  min-height: 22px
  margin-bottom: 6px
  font-size: 12.5px
  font-weight: 600
  color: var(--text-1)

.field__hint
  font-weight: 500
  color: var(--text-3)

.field__action
  margin: -4px -6px -4px 0

.auth__switch
  margin-top: 18px
  padding-top: 16px
  border-top: 1px solid var(--border)
  text-align: center
  font-size: 12.5px
  color: var(--text-2)

.auth__foot
  display: flex
  align-items: center
  justify-content: center
  gap: 6px
  margin: 14px 0 0
  font-size: 11.5px
  color: var(--text-3)

// ── 提示區塊 ────────────────────────────────
.notice
  display: flex
  align-items: flex-start
  gap: 10px
  padding: 12px 14px
  margin-bottom: 16px
  border-radius: var(--radius-md)
  border: 1px solid var(--border)
  background: var(--bg-subtle)
  font-size: 12.5px
  line-height: 1.6

  code
    background: var(--bg-inset)
    border-radius: 5px
    padding: 1px 5px
    font-size: 11px

.notice__title
  font-weight: 650
  color: var(--text-1)

.notice__desc
  color: var(--text-2)

// 顏色都搭配圖示，不只靠顏色分辨狀態
.notice--error
  border-color: transparent
  background: rgba(201, 42, 42, .10)

  .q-icon
    color: var(--chart-down)

  .notice__desc
    color: var(--chart-down)

.notice--warn
  border-color: transparent
  background: rgba(224, 140, 5, .12)

  .q-icon
    color: #b97605

.notice--ok
  border-color: transparent
  background: rgba(21, 163, 73, .10)

  .q-icon
    color: #15a349

body.body--dark
  .notice--warn .q-icon
    color: #e8a93a
</style>
