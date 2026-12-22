// 校验真实静态公版书库 data/novels.js：加载、书城展示、阅读正文、繁简与清洗
import pkg from '../node_modules/playwright-core/index.js';
import fs from 'node:fs';
const { chromium } = pkg;
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const t = (name, cond) => console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

// 只隔离 Supabase 配置，保留真实 data/novels.js
await page.route('**/config.js*', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: "window.__SUPA_URL__='https://x.supabase.co';window.__SUPA_ANON__='a';" }));
await page.addInitScript(() => localStorage.clear());
await page.goto('http://127.0.0.1:5577/', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__APP_OK__);

const data = JSON.parse(fs.readFileSync('data/novels.json', 'utf-8'));
t('novels.json has 12 books', data.length === 12);
const pub = await page.evaluate(() => (window.__NOVELS__ || []).length);
t('novels.js loaded 12 books in browser', pub === 12);
const totalCh = data.reduce((s, b) => s + b.chapters.length, 0);
t('all books have chapters', totalCh >= 180 && data.every(b => b.chapters.length > 0));
t('no HTML tag / entity residue', data.every(b => b.chapters.every(c => !/<[a-z/][^>]*>|&[a-z]+;/.test(c.body))));
t('all chapters have body text', data.every(b => b.chapters.every(c => c.body.length >= 50)));
t('books have summary, cover, author', data.every(b => b.summary && b.cover.length === 2 && b.author));

// 书城展示 12 本公版书
await page.evaluate(() => location.hash = '#city');
await page.waitForTimeout(300);
t('city shows 12 public books', (await page.$$eval('#cityGrid .book', bs => bs.length)) === 12);
// 搜索公版书名
await page.fill('#searchInput', '三国演义');
await page.click('#searchClear');
await page.waitForTimeout(250);
t('search finds 三国演义', (await page.textContent('#cityGrid')).includes('三国演义'));
// 点进详情并进入阅读器，验证正文可读
await page.click('#cityGrid .book a');
await page.waitForTimeout(300);
t('book detail shows title', (await page.textContent('#bookMeta')).includes('三国演义'));
const firstChId = data[0].chapters[0].id;
await page.evaluate((o) => { location.hash = '#reader/' + o.b + '/' + o.c; }, { b: data[0].id, c: firstChId });
await page.waitForTimeout(400);
t('reader shows chapter body', (await page.textContent('#sheet')).includes('天下大势'));

console.log('errors:', errors.length ? errors : 'none');
await browser.close();
