import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  createUserWithEmailAndPassword,
  getRedirectResult,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile
} from 'firebase/auth'
import {
  auth,
  authErrorMessage,
  googleProvider,
  isFirebaseConfigured
} from '@/services/firebase'

// ─────────────────────────────────────────────────────────────
// 登入狀態
//
// 兩種登入方式：Google 帳號與 Email/密碼，都是 Firebase Authentication。
// 登入狀態**不自己存 localStorage** —— Firebase SDK 已經把 refresh token 放在
// IndexedDB 並自己續期，再存一份只會有兩份真相（過期的那份還會騙人）。
//
// `ready` 是這裡最重要的一個 flag：重整後 Firebase 要先去 IndexedDB 撈 token
// 才知道有沒有登入，這中間 `user` 是 null 但**不代表未登入**。
// router 守衛一定要 await init()，不然每次重整都會被踢去登入頁再彈回來。
// ─────────────────────────────────────────────────────────────

/**
 * Firebase 的 User 物件帶著一堆內部可變狀態（token manager、proactive refresh），
 * 直接塞進 ref 讓 Vue 去深度代理它不是好主意，所以只取畫面要用的欄位攤平。
 */
function mapUser (u) {
  if (!u) return null
  return {
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
    photoURL: u.photoURL,
    emailVerified: u.emailVerified,
    // 'google.com' / 'password'，設定頁與使用者選單要標示是哪種帳號
    providers: u.providerData.map((p) => p.providerId)
  }
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref(null)
  /** 第一次 onAuthStateChanged 回來之前是 false —— 還不知道有沒有登入 */
  const ready = ref(false)
  /** 某個登入動作正在進行（按鈕轉圈用），與 ready 是兩件事 */
  const pending = ref(false)
  const error = ref('')

  const isLoggedIn = computed(() => !!user.value)

  /** 使用者顯示名稱：沒設定名字就退回 Email 的帳號部分 */
  const displayName = computed(() => {
    const u = user.value
    if (!u) return ''
    return u.displayName || u.email?.split('@')[0] || '使用者'
  })

  /** 頭像沒有照片時用的縮寫，最多兩個字 */
  const initials = computed(() => {
    const name = displayName.value
    if (!name) return '?'
    // 中文名沒有空白可切，取前兩個字；英文名取首尾兩個詞的首字母
    const parts = name.trim().split(/[\s._-]+/).filter(Boolean)
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
    }
    return name.slice(0, 2).toUpperCase()
  })

  const isGoogleAccount = computed(
    () => !!user.value?.providers.includes('google.com')
  )

  // ── 初始化 ───────────────────────────────────────────────
  // 只做一次；重複呼叫（每次守衛都會叫）拿到的是同一個 promise。
  let initPromise = null

  function init () {
    if (initPromise) return initPromise

    if (!isFirebaseConfigured) {
      // 沒設定 Firebase：直接視為「已經知道結果了，就是沒有登入」，
      // 守衛才不會卡在等待上。整個登入功能是關閉狀態，不是壞掉。
      ready.value = true
      initPromise = Promise.resolve()
      return initPromise
    }

    initPromise = new Promise((resolve) => {
      // 這個 listener 跟著 app 活到最後，不 unsubscribe：
      // 它同時負責「初次判定」與之後的 token 續期／登出同步（含其他分頁登出）。
      onAuthStateChanged(
        auth,
        (u) => {
          user.value = mapUser(u)
          ready.value = true
          resolve()
        },
        (err) => {
          // 撈 token 本身失敗（例如 IndexedDB 被封）：當作未登入，但要說出原因
          error.value = authErrorMessage(err)
          ready.value = true
          resolve()
        }
      )
    })

    // popup 被封鎖時會退回 redirect（見 signInWithGoogle），
    // 那條路的錯誤是在「跳回來之後」才拿得到，所以要在這裡收。
    getRedirectResult(auth).catch((err) => {
      error.value = authErrorMessage(err)
    })

    return initPromise
  }

  // ── 登入動作 ─────────────────────────────────────────────
  // 統一包一層：清錯誤 → pending → catch 轉中文訊息 → 回傳成功與否。
  // 呼叫端只要看 boolean，錯誤訊息一律從 store 的 error 讀。
  async function run (fn) {
    if (!isFirebaseConfigured) {
      error.value = '尚未設定 Firebase，登入功能未啟用。'
      return false
    }
    error.value = ''
    pending.value = true
    try {
      await fn()
      return true
    } catch (err) {
      error.value = authErrorMessage(err)
      return false
    } finally {
      pending.value = false
    }
  }

  /** Google 登入。popup 為主，被瀏覽器封鎖時改用整頁跳轉 */
  function signInWithGoogle () {
    return run(async () => {
      try {
        await signInWithPopup(auth, googleProvider())
      } catch (err) {
        // 這兩種是「環境不允許開視窗」而不是使用者取消，
        // 換成 redirect 還救得回來；其他錯誤（含使用者自己關掉）照樣往上丟。
        if (
          err?.code === 'auth/popup-blocked' ||
          err?.code === 'auth/operation-not-supported-in-this-environment'
        ) {
          // 這一步會離開頁面，所以後面不會再執行；結果在 init() 的 getRedirectResult 收
          await signInWithRedirect(auth, googleProvider())
          return
        }
        throw err
      }
    })
  }

  function signInWithEmail (email, password) {
    return run(() => signInWithEmailAndPassword(auth, email.trim(), password))
  }

  /**
   * 註冊。Firebase 建完帳號會直接進入登入狀態，
   * 有填名字就順手寫進 profile（updateProfile 不會觸發 onAuthStateChanged，
   * 所以要自己把 user 更新一次，不然選單上還是舊的名字）。
   */
  function registerWithEmail (email, password, name = '') {
    return run(async () => {
      const cred = await createUserWithEmailAndPassword(
        auth,
        email.trim(),
        password
      )
      const trimmed = name.trim()
      if (trimmed) {
        await updateProfile(cred.user, { displayName: trimmed })
      }
      user.value = mapUser(cred.user)
    })
  }

  /**
   * 寄重設密碼信。
   * 注意：開了 email enumeration protection 之後，Email 沒註冊過也會「成功」
   * （回傳 true），這是刻意的 —— 不能讓人靠這個介面試出哪些 Email 有註冊。
   * 所以 UI 上的文案要寫「如果這個 Email 有註冊就會收到」，不能寫「已寄出」。
   */
  function sendReset (email) {
    return run(() => sendPasswordResetEmail(auth, email.trim()))
  }

  async function logout () {
    if (!isFirebaseConfigured) return
    error.value = ''
    try {
      await signOut(auth)
    } catch (err) {
      error.value = authErrorMessage(err)
    }
  }

  function clearError () {
    error.value = ''
  }

  return {
    user,
    ready,
    pending,
    error,
    isLoggedIn,
    displayName,
    initials,
    isGoogleAccount,
    isFirebaseConfigured,
    init,
    signInWithGoogle,
    signInWithEmail,
    registerWithEmail,
    sendReset,
    logout,
    clearError
  }
})
