const routes = [
  {
    path: '/',
    component: () => import('@/layouts/MainLayout.vue'),
    // 登入不是進站門檻，所以這裡沒有 requiresAuth：
    // 每一頁都進得去，要登入是按右上角那顆按鈕（MainLayout 的 AuthDialog）。
    children: [
      {
        path: '',
        name: 'home',
        component: () => import('@/pages/SummaryPage.vue'),
        meta: { title: '影片摘要' }
      },
      {
        path: 'market',
        name: 'market',
        component: () => import('@/pages/MarketPage.vue'),
        meta: { title: '總體概況' }
      },
      {
        path: 'news',
        name: 'news',
        component: () => import('@/pages/NewsPage.vue'),
        meta: { title: '財經新聞' }
      },
      {
        path: 'history',
        name: 'history',
        component: () => import('@/pages/HistoryPage.vue'),
        meta: { title: '摘要紀錄' }
      },
      {
        path: 'settings',
        name: 'settings',
        component: () => import('@/pages/SettingsPage.vue'),
        meta: { title: '設定' }
      }
    ]
  },
  {
    path: '/:catchAll(.*)*',
    component: () => import('@/pages/NotFoundPage.vue')
  }
]

export default routes
