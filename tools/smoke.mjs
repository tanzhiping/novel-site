// Smoke: 公版书可读；Supabase 注册登录 + 创建/发布/下架自己的书（RLS 由 mock 模拟）。
import pkg from '../node_modules/playwright-core/index.js';
import fs from 'node:fs';
const { chromium } = pkg;
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('dialog', (d) => d.dismiss());
const t = (name, cond) => console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`);

const SUPA = 'https://test.supabase.co';
const ANON = 'anon-test-key';
const UID = '11111111-1111-1111-1111-111111111111';
const TOKEN = 'jwt-test-token';

// 内存中的 books（含公版书 + 用户书），mock RLS：只让当前用户看到/改自己的书
let rows = JSON.parse(fs.readFileSync(new URL('../data/novels.json', import.meta.url), 'utf8')).map((b) => ({
  id: b.id, title: b.title, author: b.author, tags: b.tags, status: b.status,
  summary: b.summary, cover: JSON.stringify(b.cover), chapters: JSON.stringify(b.chapters),
  owner_id: null, owner_name: '公版经典'
}));
const calls = [];

// 注入测试配置，覆盖 config.js
await page.route('**/config.js*', async (route) => {
  await route.fulfill({ status: 200, contentType: 'application/javascript',
    body: `window.__SUPA_URL__='${SUPA}';window.__SUPA_ANON__='${ANON}';` });
});

// mock Supabase REST
await page.route(SUPA + '/**', async (route) => {
  const url = route.request().url();
  const method = route.request().method();
  const body = route.request().postData() ? JSON.parse(route.request().postData()) : null;
  calls.push({ method, url: url.replace(SUPA, '') });
  const json = (status, obj) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(obj) });

  if (url.includes('/auth/v1/signup')) {
    return json(200, { access_token: TOKEN, user: { id: UID, email: 'author@test.com' } });
  }
  if (url.includes('/auth/v1/token')) {
    return json(200, { access_token: TOKEN, user: { id: UID, email: 'author@test.com' } });
  }
  if (url.includes('/auth/v1/logout')) return json(204, {});
  if (url.includes('/rest/v1/books')) {
    if (method === 'GET') {
      // 模拟 RLS：返回公版书(owner_id null) + 当前用户的书
      const visible = rows.filter((r) => r.owner_id === null || r.owner_id === UID);
      return json(200, visible);
    }
    if (method === 'POST') {
      const rec = Object.assign({}, body);
      rows.push(rec);
      return json(201, [rec]);
    }
    if (method === 'PATCH') {
      const id = decodeURIComponent(url.split('id=eq.')[1].split('&')[0]);
      const row = rows.find((r) => r.id === id);
      if (row && row.owner_id === UID) Object.assign(row, body);
      return json(200, [row]);
    }
    if (method === 'DELETE') {
      const id = decodeURIComponent(url.split('id=eq.')[1].split('&')[0]);
      rows = rows.filter((r) => !(r.id === id && r.owner_id === UID));
      return json(204, {});
    }
  }
  return json(404, { message: 'unmocked' });
});

// 稳定身份
await page.addInitScript(() => { localStorage.clear(); });

await page.goto('http://127.0.0.1:5577/', { waitUntil: 'load' });
await page.waitForSelector('.book', { timeout: 5000 }).catch(() => {});
await page.waitForTimeout(300);

// ---- 站名 / 书架 / 阅读器 ----
t('site renamed to 兔子', (await page.title()).includes('兔子') && (await page.textContent('#topTitle')) === '兔子');
t('bookshelf renders 5 public classics', (await page.$$eval('.book', (bs) => bs.length)) === 5);
const titles = await page.$$eval('.book .bt', (bs) => bs.map((b) => b.textContent));
t('no demo book remains', !titles.some((x) => x.includes('别人修仙我养鬼')));
await page.click('.book');
await page.waitForTimeout(250);
t('book page shows chapters', (await page.$$eval('#toc a', (a) => a.length)) >= 4);
await page.click('#toc a');
await page.waitForTimeout(350);
t('reader shows simplified text', (await page.textContent('#sheet')).includes('我要给阿'));
await page.click('#nightBtn');
t('night mode toggles', await page.evaluate(() => document.body.classList.contains('dark')));
await page.click('#nightBtn');

// ---- 作者后台：未登录 ----
await page.evaluate(() => location.hash = '#author');
await page.waitForTimeout(300);
t('author backend shows login form', !!(await page.$('#authEmail')) && !!(await page.$('#btnLogin')));
t('no token box remains', !(await page.$('#ghToken')));
t('no create button when logged out', !(await page.$('#makeBook')));

// ---- 注册/登录 ----
await page.fill('#authEmail', 'author@test.com');
await page.fill('#authPass', 'secret123');
await page.click('#btnLogin');
await page.waitForTimeout(600);
t('login stored session', await page.evaluate(() => { var s = JSON.parse(localStorage.getItem('yg-session')); return s && s.access_token === 'jwt-test-token'; }));
t('author backend shows create button when logged in', !!(await page.$('#makeBook')));
t('nick input present when logged in', !!(await page.$('#nickInput')));

// ---- 创建书（含自定义简介与标签）----
t('new book form has summary and tags inputs', !!(await page.$('#newBookSummary')) && !!(await page.$('#newBookTags')));
await page.fill('#newBookTitle', '我的测试小说');
await page.fill('#newBookSummary', '这是一本自定义的测试简介。');
await page.fill('#newBookTags', '玄幻，热血, 升级');
await page.click('#makeBook');
await page.waitForTimeout(500);
const created = rows.find((r) => r.title === '我的测试小说');
t('create issued POST to books', calls.some((c) => c.method === 'POST' && c.url.includes('/rest/v1/books')));
t('new book owner_id is current user', created && created.owner_id === UID);
t('new book saved custom summary', created && created.summary === '这是一本自定义的测试简介。');
t('new book parsed tags correctly', created && Array.isArray(created.tags) && created.tags.length === 3 && created.tags[0] === '玄幻');
t('new book appears in my list', (await page.textContent('#authorBooks')).includes('我的测试小说'));

// ---- 发布章节 ----
await page.click('#authorBooks [data-book]');
await page.waitForTimeout(250);
t('unpublish button present for own book', !!(await page.$('#aUnpub')));
await page.click('#newCh');
await page.waitForTimeout(200);
await page.fill('#chTitle', '第 1 章　开局');
await page.fill('#chBody', '这是我写的第一章正文。');
await page.click('#chPublish');
await page.waitForTimeout(600);
t('publish issued PATCH to books', calls.some((c) => c.method === 'PATCH' && c.url.includes('id=eq.')));
const published = rows.find((r) => r.title === '我的测试小说');
const chapters = published ? (typeof published.chapters === 'string' ? JSON.parse(published.chapters) : published.chapters) : [];
t('chapter merged into my book', chapters.some((c) => c.title.includes('开局') && c.draft === false));
t('published chapter cleared from device', await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem('yg-drafts') || '{}');
  return Object.values(d).every((cs) => !Object.values(cs).some((c) => c.title.includes('开局')));
}));

// ---- 编辑书籍信息（简介/标签/书名/状态）----
t('edit info button present', !!(await page.$('#aEditInfo')));
await page.click('#aEditInfo');
await page.waitForTimeout(250);
t('edit form prefilled with title', await page.$eval('#biTitle', e => e.value === '我的测试小说'));
await page.fill('#biTitle', '我的测试小说（改名）');
await page.fill('#biSummary', '编辑后的新简介。');
await page.fill('#biTags', '都市, 系统');
await page.fill('#biStatus', '已完结');
await page.click('#biSave');
await page.waitForTimeout(600);
const edited = rows.find((r) => r.id === created.id);
t('edit info PATCHed title', edited && edited.title === '我的测试小说（改名）');
t('edit info PATCHed summary', edited && edited.summary === '编辑后的新简介。');
t('edit info PATCHed tags', edited && Array.isArray(edited.tags) && edited.tags.length === 2 && edited.tags[1] === '系统');
t('edit info PATCHed status', edited && edited.status === '已完结');

// ---- 下架书 ----
await page.evaluate(() => { window.confirm = () => true; });
await page.click('#aUnpub');
await page.waitForTimeout(600);
t('unpublish issued DELETE', calls.some((c) => c.method === 'DELETE' && c.url.includes('/rest/v1/books')));
t('unpublished book removed from repo', !rows.some((r) => r.id === created.id));

// ---- RLS：公版书不可被改 ----
t('public books owner_id is null', rows.filter((r) => r.owner_id === null).length === 5);

// ---- 退出 ----
await page.evaluate(() => location.hash = '#author');
await page.waitForTimeout(200);
await page.click('#btnLogout');
await page.waitForTimeout(400);
t('logout cleared session', await page.evaluate(() => localStorage.getItem('yg-session') === null));

console.log('errors:', errors.length ? errors : 'none');
await browser.close();
process.exit(errors.length ? 1 : 0);
