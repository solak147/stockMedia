import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { quasar, transformAssetUrls } from '@quasar/vite-plugin'

export default defineConfig({
  plugins: [
    vue({
      template: { transformAssetUrls }
    }),
    quasar({
      sassVariables: fileURLToPath(new URL('./src/css/quasar.variables.sass', import.meta.url))
    })
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  server: {
    port: 9000,
    // 後端 API 準備好後，把 /api 轉發過去，前端就不用處理 CORS 與金鑰
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        // Finnhub 的即時成交串流走後端代理時會用到 /api/finnhub/ws
        ws: true
      }
    }
  }
})
