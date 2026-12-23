// 校验真实静态公版书库：元信息轻量、随机6本+换一批、搜索命中全部12本、正文按需加载
import pkg from '../node_modules/playwright-core/index.js';
import fs from 'node:fs';
const { chromium } = pkg;
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const t = (name, cond) => console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

// 只隔离 Supabase 配置，保留真实 data/novels.js 与按需正文
await page.route('**/config.js*', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: "window.__SUPA_URL__='https://x.supabase.co';window.__SUPA_ANON__='a';" }));
await page.goto('http://127.0.0.1:5577/', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => !!window.__APP_OK__);

const meta = JSON.parse(fs.readFileSync('data/novels.json', 'utf-8'));
t('novels.json has 12 books (meta only)', meta.length === 12 && meta.every(b => b.chapters.every(c => !c.body)));
t('novels.js is lightweight (<100KB)', fs.statSync('data/novels.js').size < 100000);
t('no redundant whole-book files', meta.every(b => !fs.existsSync('data/books/' + b.id + '.js')));
t('per-chapter body files exist and are small', meta.every(b => b.chapters.every(c => {
  const p = 'data/books/' + b.id + '/' + c.id + '.js';
  return fs.existsSync(p) && fs.statSync(p).size < 80000;
})));
const loadedAtBoot = await page.evaluate(() => Object.keys(window.__BOOK_BODIES__ || {}).length);
t('no book body loaded at boot (on-demand)', loadedAtBoot === 0);

// 书城上下分区：随便看看 6 本 + 最新发布（7 天内）
await page.evaluate(() => location.hash = '#city');
await page.waitForTimeout(300);
t('featured section shows 6 random books', (await page.$$eval('#cityGrid .book', bs => bs.length)) === 6);
t('both sections shown stacked', await page.$eval('#cityFeaturedSec', e => getComputedStyle(e).display !== 'none') && await page.$eval('#cityLatestSec', e => getComputedStyle(e).display !== 'none'));
t('最新发布 is above 随便看看', await page.evaluate(() => document.getElementById('cityLatestSec').getBoundingClientRect().top < document.getElementById('cityFeaturedSec').getBoundingClientRect().top));
t('section titles are 随便看看 + 最新发布', (await page.textContent('#cityFeaturedSec .city-sec-title')).trim() === '随便看看' && (await page.textContent('#cityLatestSec .city-sec-title')).trim() === '最新发布');
t('latest empty tip when no recent 7-day books', await page.$eval('#latestEmpty', e => getComputedStyle(e).display !== 'none'));
const firstPick = await page.$$eval('#cityGrid .book .cover', bs => bs.map(b => b.textContent).join('|'));
await page.click('#cityReroll');
await page.waitForTimeout(300);
t('featured reroll changes the 6 books', (await page.$$eval('#cityGrid .book', bs => bs.length)) === 6 && (await page.$$eval('#cityGrid .book .cover', bs => bs.map(b => b.textContent).join('|'))) !== firstPick);

// 最新发布：注入 7 天内 8 本 + 8 天前 1 本，验证只取 7 天内最多 6 本且可换一批
await page.evaluate(() => {
  window.USER_BOOKS = [];
  for (var i = 0; i < 8; i++) window.USER_BOOKS.push({ id: 'recent-' + i, title: '近期新书' + i, author: '作者', tags: [], summary: '', cover: ['#123','#456'], chapters: [{ id: 'r' + i + 'c1', title: '第1章', body: '正文', words: 2, approved: true }], owner_id: 'u1', created_at: new Date().toISOString() });
  window.USER_BOOKS.push({ id: 'old-1', title: '过期老书', author: '作者', tags: [], summary: '', cover: ['#123','#456'], chapters: [{ id: 'o1c1', title: '第1章', body: '正文', words: 2, approved: true }], owner_id: 'u1', created_at: new Date(Date.now() - 8 * 86400000).toISOString() });
  window.rebuildBooks();
  window.cityLatestPick = null;
  window.renderCity();
});
await page.waitForTimeout(200);
t('latest shows only 7-day books (max 6)', (await page.$$eval('#cityLatestGrid .book', bs => bs.length)) === 6);
t('latest excludes >7-day book', !(await page.textContent('#cityLatestGrid')).includes('过期老书'));
const latest1 = await page.$$eval('#cityLatestGrid .book .cover', bs => bs.map(b => b.textContent).join('|'));
await page.click('#latestReroll');
await page.waitForTimeout(300);
t('latest reroll changes 6 books', (await page.$$eval('#cityLatestGrid .book', bs => bs.length)) === 6 && (await page.$$eval('#cityLatestGrid .book .cover', bs => bs.map(b => b.textContent).join('|'))) !== latest1);
await page.evaluate(() => { window.USER_BOOKS = []; window.rebuildBooks(); window.cityLatestPick = null; window.cityPublicPick = null; window.renderCity(); });

// 搜索命中全部 12 本（含未在随机 6 本里的）+ 清除×
await page.fill('#searchInput', '西游记');
t('search clear × appears when typing', await page.$eval('#searchX', e => getComputedStyle(e).display !== 'none'));
await page.click('#searchClear');
await page.waitForTimeout(250);
t('search finds 西游记 even if not in random 6', (await page.textContent('#cityGrid')).includes('西游记'));
t('search results are actually visible', await page.$eval('#cityGrid .book', e => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length)));
t('search hides section title but keeps grid', await page.$eval('#cityFeaturedSec .city-sec-head', e => getComputedStyle(e).display === 'none') && await page.$eval('#cityGrid', e => getComputedStyle(e).display === 'grid'));
await page.click('#searchX');
await page.waitForTimeout(250);
t('search × clears input and restores list', (await page.inputValue('#searchInput')) === '' && (await page.$$eval('#cityGrid .book', bs => bs.length)) === 6);
// 空结果建议
await page.fill('#searchInput', '不存在的书xyz');
await page.click('#searchClear');
await page.waitForTimeout(250);
t('empty result shows suggestion', (await page.textContent('#cityEmpty')).includes('换个关键词'));
await page.click('#searchX');
await page.waitForTimeout(200);

// 点开始阅读：按需加载正文 + 自动加入书架 + 本地正文缓存
const xiyou = meta.find(b => b.title === '西游记');
await page.evaluate((id) => location.hash = '#book/' + id, xiyou.id);
await page.waitForTimeout(250);
const firstReq = [];
const onFirstReq = (r) => { if (r.url().includes('data/books/')) firstReq.push(r.url()); };
page.on('request', onFirstReq);
await page.click('#bookStartRead');
await page.waitForTimeout(600);
page.off('request', onFirstReq);
const loadedIds = await page.evaluate(() => Object.keys(window.__BOOK_BODIES__ || {}));
t('only clicked book body loaded on demand', loadedIds.length === 1 && loadedIds[0] === xiyou.id);
t('first open fetches only a few chapter files (not whole book)', firstReq.length > 0 && firstReq.length <= 3 && firstReq.every(u => u.includes('/data/books/' + xiyou.id + '/')));
t('reader shows chapter body after on-demand load', (await page.textContent('#sheet')).includes('混沌未分天地乱'));
t('reading auto-adds book to shelf', await page.evaluate((id) => JSON.parse(localStorage.getItem('yg-shelf') || '[]').indexOf(id) >= 0, xiyou.id));
t('body cached to localStorage', await page.evaluate((id) => !!localStorage.getItem('yg-body-' + id), xiyou.id));

// 刷新后：命中本地缓存秒开，不再发网络请求加载该书正文
let bodyScriptReqs = 0;
await page.on('request', (r) => { if (r.url().includes('data/books/')) bodyScriptReqs++; });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => !!window.__APP_OK__);
await page.evaluate((o) => location.hash = '#reader/' + o.b + '/' + o.c, { b: xiyou.id, c: xiyou.chapters[0].id });
await page.waitForTimeout(500);
t('cached body opens without network fetch', bodyScriptReqs === 0 && (await page.textContent('#sheet')).includes('混沌未分天地乱'));

console.log('errors:', errors.length ? errors : 'none');
await browser.close();
