<template>
  <q-page class="notfound">
    <div class="notfound__code tnum">404</div>
    <div class="notfound__title">找不到這個頁面</div>
    <div class="notfound__desc">連結可能已失效，或網址輸入有誤。</div>
    <q-btn unelevated no-caps class="btn-brand q-mt-lg" icon="arrow_back" label="回工作台" to="/" />
  </q-page>
</template>

<style lang="sass" scoped>
.notfound
  min-height: 100vh
  display: flex
  flex-direction: column
  align-items: center
  justify-content: center
  padding: 24px
  text-align: center

.notfound__code
  font-size: 76px
  font-weight: 800
  line-height: 1
  letter-spacing: -.04em
  background: linear-gradient(135deg, var(--brand-1), var(--brand-2))
  -webkit-background-clip: text
  background-clip: text
  color: transparent

.notfound__title
  margin-top: 14px
  font-size: 18px
  font-weight: 650

.notfound__desc
  margin-top: 6px
  font-size: 13.5px
  color: var(--text-2)
</style>
