/* 兔子小说 · Service Worker
 * 策略：HTML 走 network-first（总能拿到最新版本/新 hash），
 *       带 ?v= 的静态资源走 cache-first（hash 变 URL 就变，天然破缓存），
 *       Supabase API 与跨域请求不缓存（network only）。
 * 目标：安装到主屏幕后秒开、离线可读已缓存的公版书。
 */
var CACHE = 'tuzi-shell-v1';
var PRECACHE = [
  '/', '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png', '/icons/apple-touch-icon.png'
];

self.addEventListener('install', function(e) {
  e.waitUntil((async function() {
    var cache = await caches.open(CACHE);
    // 基础资源
    try { await cache.addAll(PRECACHE); } catch(err) {}
    // 从首页解析出带 ?v= 的资源，一并预缓存（app.js / config.js / novels.js / jszip）
    // 正则同时匹配绝对路径(/x.js?v=)与相对路径(x.js?v=)，统一补成根路径
    try {
      var res = await fetch('/');
      var html = await res.text();
      await Promise.all(collectVersioned(html).map(function(u){ return cache.add(u).catch(function(){}); }));
    } catch(err) {}
    self.skipWaiting();
  })());
});

self.addEventListener('activate', function(e) {
  e.waitUntil((async function() {
    var keys = await caches.keys();
    await Promise.all(keys.filter(function(k){ return k !== CACHE; }).map(function(k){ return caches.delete(k); }));
    await self.clients.claim();
  })());
});

function isStaticAsset(url) {
  // 同源且带 ?v= 版本号的静态资源
  return url.origin === self.location.origin && /[?&]v=/.test(url.search);
}
function isPrecacheStatic(url) {
  // manifest 按 cache-first
  return url.origin === self.location.origin && url.pathname === '/manifest.webmanifest';
}
function isIcon(url) {
  return url.origin === self.location.origin && /^\/icons\//.test(url.pathname);
}

self.addEventListener('fetch', function(e) {
  var req = e.request;
  if (req.method !== 'GET') return; // 只处理 GET
  var url = new URL(req.url);

  // API / 跨域：不缓存，直接网络
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('/rest/v1/') >= 0 || url.pathname.indexOf('/auth/v1/') >= 0) return;

  // 导航请求（HTML）：network-first
  if (req.mode === 'navigate') {
    e.respondWith((async function() {
      try {
        var res = await fetch(req);
        if (res && res.ok) {
          var cache = await caches.open(CACHE);
          cache.put('/', res.clone());
          refreshVersionedAssets(cache, await res.clone().text());
        }
        return res;
      } catch(err) {
        return (await caches.match('/')) || Response.error();
      }
    })());
    return;
  }

  // 图标：stale-while-revalidate（先给缓存秒开，后台更新，图标换了能刷新）
  if (isIcon(url)) {
    e.respondWith((async function() {
      var cache = await caches.open(CACHE);
      var cached = await cache.match(req);
      var net = fetch(req).then(function(res){
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      }).catch(function(){ return cached; });
      return cached || net;
    })());
    return;
  }
  // 带 hash 静态资源 / manifest：cache-first
  if (isStaticAsset(url) || isPrecacheStatic(url)) {
    e.respondWith((async function() {
      var cached = await caches.match(req);
      if (cached) return cached;
      var res = await fetch(req);
      if (res && res.ok) {
        var cache = await caches.open(CACHE);
        cache.put(req, res.clone());
      }
      return res;
    })());
  }
  // 其余交给浏览器默认
});

// 从 HTML 里提取带 ?v= 的资源 URL（绝对/相对路径都支持，统一补成 / 开头的根路径）
function collectVersioned(html) {
  var urls = [];
  var re = /(?:src|href)="([^"]+\?v=[^"]+)"/g, m;
  while ((m = re.exec(html))) {
    var u = m[1];
    if (u.charAt(0) === '/') urls.push(u);
    else urls.push('/' + u.replace(/^\.\//, ''));
  }
  return urls;
}
// 拿到新 HTML 后，把新 hash 资源补进缓存（旧的自然留在缓存里，URL 不同不会冲突）
async function refreshVersionedAssets(cache, html) {
  try {
    await Promise.all(collectVersioned(html).map(function(u){
      return cache.match(u).then(function(hit){ return hit ? null : cache.add(u).catch(function(){}); });
    }));
  } catch(err) {}
}
