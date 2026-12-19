// 앱처럼 설치되게 하는 최소 서비스워커. 항상 네트워크에서 최신 파일을 받고(잔액 화면이 낡으면 안 되므로),
// 인터넷이 안 될 때만 마지막으로 받은 화면 파일을 보여줍니다. 장부 데이터(API)는 절대 저장하지 않아요.
var CACHE = 'meal-shell-v1';
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function (e) {
  var req = e.request;
  var url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
      return res;
    }).catch(function () { return caches.match(req); })
  );
});
