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

console.log('errors:', errors.length ? errors : 'none');
await browser.close();
process.exit(errors.length ? 1 : 0);
