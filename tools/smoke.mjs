// Smoke: public classics render, read, and the multi-user author flow works.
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

// mock GitHub Contents API with an in-memory books state.
// commitBooks writes TWO files (novels.json + novels.js); only the json PUT records a commit.
const DATA_API = 'https://api.github.com/repos/tanzhiping/novel-site/contents/data/novels.json';
const DATA_JS_API = 'https://api.github.com/repos/tanzhiping/novel-site/contents/data/novels.js';
let books = JSON.parse(fs.readFileSync(new URL('../data/novels.json', import.meta.url), 'utf8'));
const commits = [];
const b64 = (o) => Buffer.from(JSON.stringify(o, null, 2) + '\n', 'utf8').toString('base64');
const mockApi = (isJson) => async (route) => {
  if (route.request().method() === 'GET') {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sha: 'sha-' + commits.length, content: b64(books) }) });
  } else if (route.request().method() === 'PUT') {
    const body = JSON.parse(route.request().postData());
    if (isJson) {
      commits.push(body);
      books = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'));
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ commit: { sha: 'new-sha' } }) });
  }
};
await page.route(DATA_API, mockApi(true));
await page.route(DATA_JS_API, mockApi(false));

// stable identity + token in localStorage before app boots
await page.addInitScript(() => {
  localStorage.setItem('yg-uid', JSON.stringify('u-test123'));
  localStorage.setItem('yg-nick', JSON.stringify('测试作者'));
  localStorage.setItem('yg-token', JSON.stringify('ghp_test_token'));
});

await page.goto('http://127.0.0.1:5577/', { waitUntil: 'load' });
await page.waitForTimeout(600);

// ---- shelf / reader ----
t('bookshelf renders 5 public classics', (await page.$$eval('.book', (bs) => bs.length)) === 5);
const titles = await page.$$eval('.book .bt', (bs) => bs.map((b) => b.textContent));
t('public classics present', titles.some((x) => x.includes('阿Q正传')) && titles.some((x) => x.includes('儒林外史')));
t('no demo book remains', !titles.some((x) => x.includes('别人修仙我养鬼')));

await page.click('.book');
await page.waitForTimeout(300);
const tocCount = await page.$$eval('#toc a', (a) => a.length);
t('book page shows chapters', tocCount >= 4);
await page.click('#toc a');
await page.waitForTimeout(400);
const sheet = await page.textContent('#sheet');
t('reader shows simplified Chinese text', sheet.includes('我要给阿') && sheet.includes('正传'));
await page.click('#nightBtn');
t('night mode toggles', await page.evaluate(() => document.body.classList.contains('dark')));
await page.click('#nightBtn');

// ---- author backend identity / token / nick ----
await page.evaluate(() => location.hash = '#author');
await page.waitForTimeout(400);
t('author backend shows identity card', (await page.textContent('#authorBooks')).includes('测试作者'));
t('public books not listed for management', !(await page.textContent('#authorBooks')).includes('阿Q正传'));
t('empty state shown when no own books', (await page.textContent('#authorBooks')).includes('还没有书'));
t('nick input prefilled', await page.$eval('#nickInput', (e) => e.value === '测试作者'));
t('token saved', await page.evaluate(() => JSON.parse(localStorage.getItem('yg-token')) === 'ghp_test_token'));

// ---- create a book -> committed with correct owner ----
await page.fill('#newBookTitle', '我的测试小说');
await page.click('#makeBook');
await page.waitForTimeout(600);
t('new book create issued a PUT', commits.length === 1);
t('create commit message names the book', commits[0].message.includes('我的测试小说'));
const created = books.find((b) => b.title === '我的测试小说');
t('new book owner is current user', created?.owner === 'u-test123');
t('new book appears in my management list', (await page.textContent('#authorBooks')).includes('我的测试小说'));

// ---- publish a chapter to my own book ----
await page.click('#authorBooks [data-book]');
await page.waitForTimeout(300);
await page.click('#newCh');
await page.waitForTimeout(200);
await page.fill('#chTitle', '第 1 章　开局');
await page.fill('#chBody', '这是我写的第一章正文。');
await page.click('#chPublish');
await page.waitForTimeout(700);
t('publish issued a PUT', commits.length === 2);
t('publish commit message names chapter', commits[1].message.includes('开局'));
const myBook = books.find((b) => b.title === '我的测试小说');
t('chapter merged into my book', myBook.chapters.some((c) => c.title.includes('开局') && c.draft === false));
t('published chapter cleared from device', await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem('yg-drafts') || '{}');
  return Object.values(d).every((cs) => !Object.values(cs).some((c) => c.title.includes('开局')));
}));

// ---- unpublish my book ----
// 发布成功后停留在章节列表，aBook 仍是我的书
await page.waitForTimeout(200);
t('unpublish button present for own book', !!(await page.$('#aUnpub')));
await page.evaluate(() => { window.confirm = () => true; });
await page.click('#aUnpub');
await page.waitForTimeout(700);
t('unpublish issued a PUT', commits.length === 3);
t('unpublish removed the book from repo', !books.some((b) => b.title === '我的测试小说'));
t('unpublish commit message names the book', commits[2].message.includes('我的测试小说'));

// ---- ownership guard: public books are owned by 'public', never by a browser user ----
t('all public classics have owner=public', books.filter((b) => b.owner === 'public').length === 5);
t('my deleted book is gone, public books intact', books.length === 5 && !books.some((b) => b.owner === 'u-test123'));

console.log('errors:', errors.length ? errors : 'none');
await browser.close();
process.exit(errors.length ? 1 : 0);
