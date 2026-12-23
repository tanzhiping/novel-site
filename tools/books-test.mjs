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
await page.addInitScript(() => localStorage.clear());
await page.goto('http://127.0.0.1:5577/', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__APP_OK__);

const meta = JSON.parse(fs.readFileSync('data/novels.json', 'utf-8'));
t('novels.json has 12 books (meta only)', meta.length === 12 && meta.every(b => b.chapters.every(c => !c.body)));
t('novels.js is lightweight (<100KB)', fs.statSync('data/novels.js').size < 100000);
t('12 body files exist', meta.every(b => fs.existsSync('data/books/' + b.id + '.js')));
const loadedAtBoot = await page.evaluate(() => Object.keys(window.__BOOK_BODIES__ || {}).length);
t('no book body loaded at boot (on-demand)', loadedAtBoot === 0);

// 书城随机显示 6 本
await page.evaluate(() => location.hash = '#city');
await page.waitForTimeout(300);
t('city shows 6 random public books', (await page.$$eval('#cityGrid .book', bs => bs.length)) === 6);
t('reroll bar visible', await page.$eval('#cityRerollBar', e => getComputedStyle(e).display !== 'none'));
const firstPick = await page.$$eval('#cityGrid .bt', bs => bs.map(b => b.textContent).join('|'));
await page.click('#cityReroll');
await page.waitForTimeout(300);
t('reroll changes the 6 books', (await page.$$eval('#cityGrid .book', bs => bs.length)) === 6 && (await page.$$eval('#cityGrid .bt', bs => bs.map(b => b.textContent).join('|'))) !== firstPick);

// 搜索命中全部 12 本（含未在随机 6 本里的）
await page.fill('#searchInput', '西游记');
await page.click('#searchClear');
await page.waitForTimeout(250);
t('search finds 西游记 even if not in random 6', (await page.textContent('#cityGrid')).includes('西游记'));
await page.fill('#searchInput', '');
await page.click('#searchClear');
await page.waitForTimeout(250);

// 点开始阅读：按需加载正文
const xiyou = meta.find(b => b.title === '西游记');
await page.evaluate((id) => location.hash = '#book/' + id, xiyou.id);
await page.waitForTimeout(250);
await page.click('#bookStartRead');
await page.waitForTimeout(600);
const loadedIds = await page.evaluate(() => Object.keys(window.__BOOK_BODIES__ || {}));
t('only clicked book body loaded on demand', loadedIds.length === 1 && loadedIds[0] === xiyou.id);
t('reader shows chapter body after on-demand load', (await page.textContent('#sheet')).includes('混沌未分天地乱'));

console.log('errors:', errors.length ? errors : 'none');
await browser.close();
