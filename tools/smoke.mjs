// Smoke: the platform renders, reads, and the author flow works.
import pkg from '../node_modules/playwright-core/index.js';
const { chromium } = pkg;
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
const t = (name, cond) => console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`);

await page.goto('http://127.0.0.1:5577/', { waitUntil: 'load' });
await page.waitForTimeout(600);

t('bookshelf renders a book', (await page.$$eval('.book', (bs) => bs.length)) >= 1);
const title = await page.textContent('.book .bt');
t('demo book is 别人修仙我养鬼', title.includes('别人修仙我养鬼'));

// open the book
await page.click('.book');
await page.waitForTimeout(400);
t('book page shows toc', (await page.$$eval('#toc a', (a) => a.length)) === 3);

// open chapter 1 in the reader
await page.click('#toc a');
await page.waitForTimeout(500);
const sheet = await page.textContent('#sheet');
t('reader shows chapter text', sheet.includes('山君庙的香灰是湿的'));
t('reader has chapter nav', (await page.$('#prevCh')) && (await page.$('#nextCh')));

// night mode
await page.click('#nightBtn');
t('night mode toggles', await page.evaluate(() => document.body.classList.contains('dark')));
await page.click('#nightBtn');

// back to shelf, into the author backend
await page.click('#tocBtn');
await page.waitForTimeout(300);
await page.evaluate(() => location.hash = '#author');
await page.waitForTimeout(500);
t('author backend lists books', (await page.$$eval('#authorBooks [data-book]', (b) => b.length)) >= 1);

// manage chapters of the demo book
await page.click('#authorBooks [data-book]');
await page.waitForTimeout(400);
t('chapter list shows 3 chapters + new', (await page.$$eval('#authorChapters [data-edit], #newCh', (els) => els.length)) >= 4);

// write a draft chapter
await page.click('#newCh');
await page.waitForTimeout(300);
await page.fill('#chTitle', '第 4 章　鬼市');
await page.fill('#chBody', '鬼市在子时的雾里开市。');
await page.click('#chSave');
await page.waitForTimeout(500);
t('draft saved on device', await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem('yg-drafts'));
  const keys = Object.keys(d);
  return keys.length === 1 && Object.keys(d[keys[0]]).length === 1;
}));

// the draft shows in the chapter list and the reader can open it
const draftShown = await page.textContent('#authorChapters');
t('draft appears in the list with badge', draftShown.includes('草稿'));

// ---- auto-publish config + flow ----
// dismiss alerts so the async publish flow is not blocked
page.on('dialog', (d) => d.dismiss());

// token box exists in the author backend
t('token box present', !!(await page.$('#ghToken')) && !!(await page.$('#saveToken')));

// save a token -> stored in localStorage under yg-token, hint turns green
await page.fill('#ghToken', 'ghp_test_token_123');
await page.click('#saveToken');
await page.waitForTimeout(200);
t('token saved to localStorage', await page.evaluate(() => JSON.parse(localStorage.getItem('yg-token')) === 'ghp_test_token_123'));
t('token hint confirms saved', await page.evaluate(() => document.querySelector('#tokenHint').classList.contains('ok')));

// mock the GitHub Contents API and drive a full publish
const DATA_API = 'https://api.github.com/repos/tanzhiping/novel-site/contents/data/novels.json';
let putBody = null;
await page.route(DATA_API, async (route) => {
  if (route.request().method() === 'GET') {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sha: 'abc-sha', content: '' }) });
  } else if (route.request().method() === 'PUT') {
    putBody = JSON.parse(route.request().postData());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ commit: { sha: 'new-sha' } }) });
  }
});

// write a brand-new chapter and publish it
await page.click('#newCh');
await page.waitForTimeout(200);
await page.fill('#chTitle', '第 5 章　自动发布测试');
await page.fill('#chBody', '这一章通过 Contents API 直接提交上线。');
await page.click('#chPublish');
await page.waitForTimeout(800);

t('publish issued a PUT with correct sha', !!putBody && putBody.sha === 'abc-sha');
t('publish commit message names the chapter', !!putBody && putBody.message.includes('自动发布测试'));
const publishedJson = putBody ? Buffer.from(putBody.content, 'base64').toString('utf8') : '';
t('published content is valid UTF-8 JSON with new chapter', (() => {
  try { const books = JSON.parse(publishedJson); return books[0].chapters.some((c) => c.title.includes('自动发布测试') && c.draft === false); }
  catch { return false; }
})());
t('published draft cleared from device', await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem('yg-drafts') || '{}');
  return Object.values(d).every((cs) => !Object.values(cs).some((c) => c.title.includes('自动发布测试')));
}));

// clear token -> can clear it
await page.evaluate(() => location.hash = '#author');
await page.waitForTimeout(300);
await page.fill('#ghToken', '');
await page.click('#saveToken');
await page.waitForTimeout(200);
t('token can be cleared', await page.evaluate(() => JSON.parse(localStorage.getItem('yg-token')) === ''));

console.log('errors:', errors.length ? errors : 'none');
await browser.close();
process.exit(errors.length ? 1 : 0);
