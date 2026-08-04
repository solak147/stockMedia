import { initializeApp } from 'firebase/app'
import { getAuth, GoogleAuthProvider } from 'firebase/auth'
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions'

// ─────────────────────────────────────────────────────────────
// Firebase Authentication（Google 帳號 + Email/密碼）
//
// 設定從 .env 讀（見 .env.example）。這幾個值**不是密鑰**：
// Firebase 的 web config 本來就會出現在前端 bundle 裡，官方文件也說可以公開，
// 真正的權限控制在 Firebase Console 的「已授權網域」與各服務的 security rules。
// 放進 .env 只是為了讓 dev / prod 指到不同專案，不是為了藏起來。
//
// 為什麼不像 Alpaca 那樣讓使用者在設定頁自己貼金鑰：
// Alpaca 金鑰是「使用者自己的帳號」，Firebase 專案是「這個 app 的身分」，
// 由部署的人決定，不該讓使用者改。
// ─────────────────────────────────────────────────────────────

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  // 只有 Analytics 會用到，登入不需要，沒填不影響
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID
}

// 缺 config 時**不要**讓 initializeApp 在 import 階段就炸掉整個 app。
// 這個專案的慣例是「沒設定就退回示範模式」，所以登入也一樣：
// 沒設定 → 不啟用登入，其他頁照跑（見 router 的守衛與登入頁的提示）。
const REQUIRED = ['apiKey', 'authDomain', 'projectId', 'appId']

/** config 有沒有齊。false 時整個登入功能是關閉的，不是壞掉 */
export const isFirebaseConfigured = REQUIRED.every((k) => !!config[k])

/** 少了哪幾個 key，登入頁要顯示出來（不然只會看到「登入沒反應」） */
export const missingFirebaseKeys = REQUIRED.filter((k) => !config[k]).map(
  (k) => 'VITE_FIREBASE_' + k.replace(/[A-Z]/g, (c) => '_' + c).toUpperCase()
)

const app = isFirebaseConfigured ? initializeApp(config) : null

/** Auth instance。config 沒齊時是 null，呼叫端一律要先看 isFirebaseConfigured */
export const auth = app ? getAuth(app) : null

/**
 * Google provider。
 * `prompt: 'select_account'` 讓每次都問要用哪個帳號 —— 不然瀏覽器只登入過一個
 * Google 帳號時會直接跳過選擇，使用者想換帳號會覺得按鈕壞了。
 */
export function googleProvider () {
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  return provider
}

// ─────────────────────────────────────────────────────────────
// Cloud Functions（影片摘要）
//
// region 必須跟 functions/index.js 的 setGlobalOptions 一致，
// 不然 SDK 會去打 us-central1 然後拿到 404（訊息還很不明顯）。
// ─────────────────────────────────────────────────────────────

/** 跟 functions/index.js 的 setGlobalOptions({ region }) 對齊 */
export const FUNCTIONS_REGION = 'asia-east1'

let functionsInstance = null

/**
 * Functions instance（lazy）。config 沒齊時回 null，呼叫端要自己處理。
 * 本機把 VITE_FUNCTIONS_EMULATOR=true 打開就改連 emulator（firebase emulators:start）。
 */
export function firebaseFunctions () {
  if (!app) return null
  if (!functionsInstance) {
    functionsInstance = getFunctions(app, FUNCTIONS_REGION)
    if (import.meta.env.VITE_FUNCTIONS_EMULATOR === 'true') {
      connectFunctionsEmulator(functionsInstance, '127.0.0.1', 5001)
    }
  }
  return functionsInstance
}

// callable 丟出來的 code 是 'functions/xxx'，訊息分兩種：
// 我們自己在後端 throw HttpsError 時給的中文訊息（會原樣傳到前端，可以直接顯示），
// 以及 SDK 自己產的英文訊息（internal / deadline-exceeded 那些），要換掉。
const FUNCTION_MESSAGES = {
  'functions/unauthenticated': '請先登入再產生摘要。',
  'functions/permission-denied': '這個帳號沒有權限使用摘要功能。',
  'functions/deadline-exceeded': '摘要花太久逾時了，長影片請再試一次（第二次會讀快取）。',
  'functions/unavailable': '連不上摘要服務，請檢查網路後再試。',
  'functions/not-found': '找不到摘要服務，可能還沒部署 functions（firebase deploy --only functions）。',
  'functions/internal': '摘要服務發生錯誤，請稍後再試。'
}

/**
 * message 是不是 SDK 自己塞的狀態字（'INTERNAL'、'not-found'…）而不是我們寫的訊息。
 * 這種要換成上面的中文，不然使用者只會看到一個大寫英文單字。
 */
function isGenericMessage (msg, code) {
  const m = msg.trim().toLowerCase().replace(/[\s_]/g, '-')
  return m === (code || '').replace(/^functions\//, '') || /^[a-z-]+$/.test(m)
}

/** callable error → 給使用者看的訊息 */
export function functionsErrorMessage (err) {
  const code = err?.code
  const msg = err?.message || ''
  // 後端 throw HttpsError 時寫的中文會原樣送到這裡，有就直接用（比通用訊息具體）
  if (msg && !isGenericMessage(msg, code)) return msg
  return FUNCTION_MESSAGES[code] || '摘要失敗，請稍後再試。'
}

// ─────────────────────────────────────────────────────────────
// 錯誤訊息（Authentication）
//
// Firebase 丟的是 `auth/xxx` 這種 code，訊息是英文而且偏開發者導向
// （"The password is invalid or the user does not have a password."），
// 直接顯示給使用者看不懂，所以自己對一份中文。
// ─────────────────────────────────────────────────────────────
const MESSAGES = {
  // 帳密登入。新版 Firebase 預設開 email enumeration protection，
  // 帳號不存在與密碼錯都回同一個 invalid-credential，所以訊息不能講「密碼錯」
  'auth/invalid-credential': 'Email 或密碼不正確。',
  'auth/wrong-password': 'Email 或密碼不正確。',
  'auth/user-not-found': 'Email 或密碼不正確。',
  'auth/invalid-email': 'Email 格式不正確。',
  'auth/user-disabled': '這個帳號已被停用，請聯絡管理者。',

  // 註冊
  'auth/email-already-in-use': '這個 Email 已經註冊過了，請直接登入。',
  'auth/weak-password': '密碼至少要 6 個字元。',
  'auth/operation-not-allowed': 'Firebase Console 尚未啟用這個登入方式。',

  // Google popup
  'auth/popup-closed-by-user': '登入視窗被關閉，請再試一次。',
  'auth/cancelled-popup-request': '登入視窗被關閉，請再試一次。',
  'auth/popup-blocked': '瀏覽器封鎖了登入視窗，請允許彈出視窗後再試。',
  'auth/account-exists-with-different-credential':
    '這個 Email 已用其他方式註冊過，請改用原本的方式登入。',
  'auth/unauthorized-domain':
    '這個網域不在 Firebase 的授權清單裡（Console → Authentication → Settings → Authorized domains）。',

  // 共通
  'auth/too-many-requests': '嘗試次數過多，請稍後再試。',
  'auth/network-request-failed': '連線失敗，請檢查網路後再試。',
  'auth/requires-recent-login': '這個操作需要重新登入。'
}

/** Firebase error → 給使用者看的中文訊息 */
export function authErrorMessage (err) {
  const code = err?.code
  if (code && MESSAGES[code]) return MESSAGES[code]
  // 對不到的 code 至少把它印出來，不然使用者回報時只有「登入失敗」查不到東西
  if (code) return `登入失敗（${code}）`
  return err?.message || '登入失敗，請再試一次。'
}
