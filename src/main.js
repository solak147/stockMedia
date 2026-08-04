import { createApp } from 'vue'
import { Quasar, Notify, Dialog, Loading } from 'quasar'
import { createPinia } from 'pinia'

import '@quasar/extras/roboto-font/roboto-font.css'
import '@quasar/extras/material-icons/material-icons.css'
import 'quasar/src/css/index.sass'
import './css/app.sass'

import App from './App.vue'
import router from './router'
import { useAuthStore } from './stores/auth'

const app = createApp(App)
const pinia = createPinia()

app.use(Quasar, {
  plugins: { Notify, Dialog, Loading },
  config: {
    notify: { position: 'top', timeout: 2500 }
  }
})
app.use(pinia)
app.use(router)

// 越早開始越好：Firebase 要去 IndexedDB 撈 token 才知道有沒有登入，
// 這段時間 header 右上角先不畫（看 auth.ready），避免已登入的人看到
// 「登入按鈕 → 頭像」閃一下。
// 刻意**不 await**：登入狀態拿不到也不該擋住整個 app 的首次繪製。
useAuthStore(pinia).init()

app.mount('#app')
