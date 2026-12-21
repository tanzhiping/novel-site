// PWA 测试：manifest / Service Worker 注册 / 预缓存 / 安装卡。
import pkg from '../node_modules/playwright-core/index.js';
const { chromium } = pkg;
const b = await chromium.launch({ executablePath: process.env.CHROME });
const p = await b.newPage({ viewport: { width: 390, height: 844 } });
const errs = [];
p.on('pageerror', e => errs.push(e.message));
const t = (n, c) => console.log((c ? 'PASS' : 'FAIL') + '  ' + n);

await p.route('**/config.js*', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: "window.__SUPA_URL__='https://x.supabase.co';window.__SUPA_ANON__='a';" }));
await p.route('https://x.supabase.co/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
await p.addInitScript(() => localStorage.clear());
await p.goto('http://127.0.0.1:5577/?pwa=' + Date.now(), { waitUntil: 'load' });

// manifest
const mf = await (await p.request.get('http://127.0.0.1:5577/manifest.webmanifest')).json();
t('manifest display standalone', mf.display === 'standalone');
t('manifest start_url is /', mf.start_url === '/');
t('manifest has 192/512 icons', mf.icons.some(i => i.sizes === '192x192') && mf.icons.some(i => i.sizes === '512x512'));
t('manifest has maskable icon', mf.icons.some(i => i.purpose === 'maskable'));
const mfLink = await p.$eval('link[rel="manifest"]', e => e.getAttribute('href'));
t('manifest linked in head', mfLink === '/manifest.webmanifest');

// 图标可访问
for (const [name, size] of [['icon-192.png',192],['icon-512.png',512],['apple-touch-icon.png',180]]) {
  const resp = await p.request.get('http://127.0.0.1:5577/icons/' + name);
  const body = await resp.body();
  t('icon ' + name + ' reachable', resp.status() === 200 && body.length > 1000);
}

// SW 注册
await p.evaluate(() => navigator.serviceWorker.ready.then(function(){ return true; }).catch(function(){ return false; }));
await p.waitForTimeout(800);
const swState = await p.evaluate(async () => {
  var reg = await navigator.serviceWorker.getRegistration();
  return reg ? (reg.active ? 'active' : (reg.installing ? 'installing' : 'waiting')) : 'none';
});
t('service worker registered & active', swState === 'active');

// 预缓存：HTML 与图标已进缓存
const cacheInfo = await p.evaluate(async () => {
  var c = await caches.open('tuzi-shell-v1');
  var keys = await c.keys();
  return keys.map(function(k){ return new URL(k.url).pathname; });
});
t('SW precached HTML root', cacheInfo.indexOf('/') >= 0);
t('SW precached icons', cacheInfo.some(function(x){ return x.indexOf('/icons/') === 0; }));
t('SW precached manifest', cacheInfo.indexOf('/manifest.webmanifest') >= 0);
t('SW precached versioned app.js', cacheInfo.some(function(x){ return x.indexOf('/app.js') === 0; }));
t('SW precached versioned novels.js', cacheInfo.some(function(x){ return x.indexOf('/novels.js') >= 0; }));

// 安装卡：注入 beforeinstallprompt 后应显示
await p.evaluate(() => {
  var ev = new Event('beforeinstallprompt');
  ev.prompt = function(){ return Promise.resolve(); };
  ev.userChoice = Promise.resolve({ outcome: 'accepted' });
  window.dispatchEvent(ev);
});
await p.waitForTimeout(200);
t('install card shows on beforeinstallprompt', await p.$eval('#installCard', e => getComputedStyle(e).display !== 'none'));

console.log('errors:', errs.length ? errs : 'none');
await b.close();
process.exit(errs.length ? 1 : 0);
