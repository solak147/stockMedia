import axios from 'axios'

// 所有請求都打自家後端 /api，金鑰（YouTube Data API、LLM API）留在後端，
// 不要放進前端 bundle。開發時由 vite.config.js 的 proxy 轉發。
const http = axios.create({
  baseURL: '/api',
  timeout: 120000
})

http.interceptors.response.use(
  (res) => res.data,
  (err) => {
    const msg = err.response?.data?.message || err.message || '請求失敗'
    return Promise.reject(new Error(msg))
  }
)

export default http
