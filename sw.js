/*
 * Service worker: makes Genshin Optimizer installable and usable offline.
 * - page navigations: network first, cached copy when offline
 * - files whose name carries a build hash (bundles): cache first, they never change
 * - everything else (locales, the gcsim engine, images): network first, so an
 *   update is used at once; the cached copy is the offline fallback
 */
const CACHE = 'go-app-v3'
const HASHED = /[-.][A-Za-z0-9_-]{8,}\.(js|css|woff2?)$/

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))
      )
      await self.clients.claim()
    })()
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE)
        try {
          const res = await fetch(req)
          if (res.ok) cache.put(req, res.clone())
          return res
        } catch {
          return (
            (await cache.match(req)) ||
            (await cache.match('./')) ||
            Response.error()
          )
        }
      })()
    )
    return
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE)
      if (HASHED.test(url.pathname)) {
        const cached = await cache.match(req)
        if (cached) return cached
      }
      try {
        const res = await fetch(req)
        if (res.ok && res.type === 'basic') cache.put(req, res.clone())
        return res
      } catch {
        return (await cache.match(req)) || Response.error()
      }
    })()
  )
})
