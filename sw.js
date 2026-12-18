// 도겸 수면 — 저장된 사본으로 먼저 열고 뒤에서 새 파일로 캐시를 바꿔 둔다 (다른 웹앱과 같은 틀, 2026-09-30)
// ⚠ index.html이 부르는 파일을 바꾸면 CACHE 버전과 OWN 목록을 같이 고친다.
// 2026-12-18: Firebase 라이브러리를 vendor/ 로 같이 배포 — 바깥 주소(CDN)는 더 받지도 저장하지도 않는다(같은 출처의 정상 응답만 저장)
const CACHE = 'dsleep-v20261218';
const OWN = [
  "./",
  "./index.html",
  "./manifest.json",
  "./manifest-tab.json",
  "./icons/app-any-192.png",
  "./css/style.css?v=20261218",
  "./js/head.js?v=20261218",
  "./vendor/firebase-app-compat.js?v=20261218",
  "./vendor/firebase-auth-compat.js?v=20261218",
  "./vendor/firebase-database-compat.js?v=20261218",
  "./js/sleep.js?v=20261218",
  "./js/app.js?v=20261218"
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(cache => Promise.all(OWN.map(u => cache.add(new Request(u, { cache: 'reload' }))))));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    // 이 앱 캐시만 지운다 — github.io 한 출처를 여러 웹앱이 나눠 쓴다
    .then(keys => Promise.all(keys.filter(k => k.startsWith('dsleep-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url; try { url = new URL(req.url); } catch { return; }
  const own = url.origin === self.location.origin && req.url.startsWith(self.registration.scope);
  if (!own) return;                                   // 바깥 주소(로그인·DB)는 건드리지 않는다 — 저장되면 옛 데이터가 되살아난다
  e.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(req);
    const fresh = fetch(req.url, { cache: 'no-cache' }).then(res => {
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    });
    if (cached) { e.waitUntil(fresh.catch(() => {})); return cached; }
    return fresh.catch(() => req.destination === 'document' ? cache.match('./index.html') : Response.error());
  }));
});
