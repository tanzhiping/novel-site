// 校验本站原创静态书库：元信息轻量、随机推荐+换一批、搜索命中、按章按需加载、缓存
import pkg from '../node_modules/playwright-core/index.js';
import fs from 'node:fs';
const { chromium } = pkg;
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const t = (name, cond) => console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

await page.route('**/config.js*', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: "window.__SUPA_URL__='https://x.supabase.co';window.__SUPA_ANON__='a';" }));
await page.goto('http://127.0.0.1:5577/', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => !!window.__APP_OK__);

const meta = JSON.parse(fs.readFileSync('data/novels.json', 'utf-8'));
t('original novels meta present and body-free', meta.length >= 3 && meta.every(b => b.chapters.length > 0 && b.chapters.every(c => !c.body)));
t('novels.js is lightweight (<50KB)', fs.statSync('data/novels.js').size < 50000);
t('no redundant whole-book files', meta.every(b => !fs.existsSync('data/books/' + b.id + '.js')));
t('per-chapter body files exist', meta.every(b => b.chapters.every(c => {
  const p = 'data/books/' + b.id + '/' + c.id + '.js';
  return fs.existsSync(p) && fs.statSync(p).size < 80000;
})));
t('no book body loaded at boot', (await page.evaluate(() => Object.keys(window.__BOOK_BODIES__ || {}).length)) === 0);

await page.evaluate(() => location.hash = '#city');
await page.waitForTimeout(300);
const shown = await page.$$eval('#cityGrid .book', bs => bs.length);
t('featured shows up to 6 books', shown > 0 && shown <= 6);
t('both sections shown stacked', await page.$eval('#cityFeaturedSec', e => getComputedStyle(e).display !== 'none') && await page.$eval('#cityLatestSec', e => getComputedStyle(e).display !== 'none'));
t('最新发布 is above 随便看看', await page.evaluate(() => document.getElementById('cityLatestSec').getBoundingClientRect().top < document.getElementById('cityFeaturedSec').getBoundingClientRect().top));
t('section titles are 随便看看 + 最新发布', (await page.textContent('#cityFeaturedSec .city-sec-title')).trim() === '随便看看' && (await page.textContent('#cityLatestSec .city-sec-title')).trim() === '最新发布');

// 搜索命中全部原创书（含未在随机里的）
await page.fill('#searchInput', '星野食堂');
await page.click('#searchClear');
await page.waitForTimeout(250);
const xingye = meta.find(b => b.title === '星野食堂');
t('search finds 星野食堂', (await page.textContent('#cityGrid')).includes('星野食堂'));
t('search results are visible', await page.$eval('#cityGrid .book', e => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length)));
await page.click('#searchX');
await page.waitForTimeout(200);

// 进详情页 → 开始阅读：按章按需加载 + 自动加书架 + 本地缓存
await page.evaluate((id) => location.hash = '#book/' + id, xingye.id);
await page.waitForTimeout(250);
const reqs = [];
const onReq = (r) => { if (r.url().includes('data/books/')) reqs.push(r.url()); };
page.on('request', onReq);
await page.click('#bookStartRead');
await page.waitForTimeout(600);
page.off('request', onReq);
const loadedIds = await page.evaluate(() => Object.keys(window.__BOOK_BODIES__ || {}));
t('only clicked book body loaded on demand', loadedIds.length === 1 && loadedIds[0] === xingye.id);
t('first open fetches only a few chapter files', reqs.length > 0 && reqs.length <= 3 && reqs.every(u => u.includes('/data/books/' + xingye.id + '/')));
t('reader shows chapter body', (await page.textContent('#sheet')).includes('长庚号'));
t('reading auto-adds book to shelf', await page.evaluate((id) => JSON.parse(localStorage.getItem('yg-shelf') || '[]').indexOf(id) >= 0, xingye.id));
t('body cached to localStorage', await page.evaluate((id) => !!localStorage.getItem('yg-body-' + id), xingye.id));

let bodyScriptReqs = 0;
page.on('request', (r) => { if (r.url().includes('data/books/')) bodyScriptReqs++; });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => !!window.__APP_OK__);
await page.evaluate((o) => location.hash = '#reader/' + o.b + '/' + o.c, { b: xingye.id, c: xingye.chapters[0].id });
await page.waitForTimeout(500);
t('cached body opens without network fetch', bodyScriptReqs === 0 && (await page.textContent('#sheet')).includes('长庚号'));

console.log('errors:', errors.length ? errors : 'none');
await browser.close();
