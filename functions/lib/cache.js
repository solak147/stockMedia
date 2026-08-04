// 同一支影片用同樣的語言／風格重跑，結果一樣但要再付一次 OpenAI 的錢，
// 所以擋一層快取。
//
// 這是**記憶體**快取，不是 Firestore：一個 instance 一份，冷啟動或擴容就沒了。
// 對「使用者按錯又按一次」「同事貼同一支影片」這種主要情境已經夠用，
// 而且不用開 Firestore、不用管清理。要跨 instance 共用再換 Firestore／Redis。

const TTL_MS = 6 * 60 * 60 * 1000
const MAX_ENTRIES = 200

const store = new Map()

export function cacheKey (...parts) {
  return parts.join('|')
}

export function cacheGet (key) {
  const hit = store.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > TTL_MS) {
    store.delete(key)
    return null
  }
  // 讀到就移到最後面，下面淘汰時才會先丟掉最久沒用的（Map 保證插入順序）
  store.delete(key)
  store.set(key, hit)
  return hit.value
}

export function cacheSet (key, value) {
  store.delete(key)
  store.set(key, { at: Date.now(), value })
  while (store.size > MAX_ENTRIES) {
    store.delete(store.keys().next().value)
  }
}
