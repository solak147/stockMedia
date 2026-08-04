import { createRouter, createWebHistory } from 'vue-router'
import routes from './routes'

// 沒有登入守衛：每一頁都不需要登入就進得去，登入是右上角按鈕開的彈窗。
// 登入狀態的初始化在 main.js 就先踢出去跑（不 await，不擋首次繪製）。
const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: () => ({ left: 0, top: 0 })
})

export default router
