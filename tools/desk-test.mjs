// 响应式双 UI 测试：手机端保持移动布局，桌面端(≥900px)套用高端布局。
import pkg from '../node_modules/playwright-core/index.js';
const { chromium } = pkg;
const b = await chromium.launch({ executablePath: process.env.CHROME });
const errs = [];
const t = (n, c) => console.log((c ? 'PASS' : 'FAIL') + '  ' + n);

async function makePage(width, height) {
  const p = await b.newPage({ viewport: { width, height } });
  p.on('pageerror', e => errs.push(e.message));
  p.on('dialog', d => d.dismiss());
  await p.route('**/config.js*', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: "window.__SUPA_URL__='https://x.supabase.co';window.__SUPA_ANON__='a';" }));
await p.route('**/data/novels.js*', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.__NOVELS__ = [];' }));
  await p.route('https://x.supabase.co/**', r => {
    const url = r.request().url();
    if (url.includes('/rest/v1/books')) {
      const testBooks = [0,1,2,3,4].map(i => ({
        id: 'testbook-' + i, title: '测试书' + i, author: '作者' + i, tags: [], status: '已完结',
        summary: '', cover: JSON.stringify(['#2c4a6e','#4a8f8f']),
        chapters: JSON.stringify([{ id: 'tb'+i+'c0', title:'第一章', body:'正文', words:2, draft:false, approved:true }]),
        owner_id: '99999999-9999-9999-9999-999999999999', approved: true
      }));
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(testBooks) });
    }
    return r.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await p.addInitScript(() => localStorage.clear());
  await p.goto('http://127.0.0.1:5577/?ui=' + width + Date.now(), { waitUntil: 'load' });
  await p.waitForTimeout(400);
  return p;
}

// ============ 手机端 ============
const m = await makePage(390, 844);
t('mobile: desktop header hidden', await m.$eval('.desk-header', e => getComputedStyle(e).display === 'none'));
t('mobile: top bar visible', await m.$eval('.top', e => getComputedStyle(e).display !== 'none'));
t('mobile: hero hidden', await m.$eval('#p-shelf .desk-hero', e => getComputedStyle(e).display === 'none'));
t('mobile: m-only titles visible', await m.$eval('#p-shelf .mob-only', e => getComputedStyle(e).display !== 'none'));
await m.evaluate(() => location.hash = '#city');
await m.waitForTimeout(250);
t('mobile: grid 3 columns', await m.$eval('#cityGrid', e => getComputedStyle(e).gridTemplateColumns.split(' ').length === 3));
t('mobile: only one page visible', (await m.$$eval('.page.on', e => e.length)) === 1);
await m.close();

// ============ 桌面端 ============
const d = await makePage(1280, 900);
t('desktop: header visible', await d.$eval('.desk-header', e => getComputedStyle(e).display !== 'none'));
t('desktop: mobile top bar hidden', await d.$eval('.top', e => getComputedStyle(e).display === 'none'));
t('desktop: hero visible', await d.$eval('#p-shelf .desk-hero', e => getComputedStyle(e).display === 'flex'));
t('desktop: m-only titles hidden', await d.$eval('#p-shelf .mob-only', e => getComputedStyle(e).display === 'none'));
t('desktop: wrap max-width 1240', await d.$eval('.wrap', e => getComputedStyle(e).maxWidth === '1240px'));
t('desktop: only one page visible', (await d.$$eval('.page.on', e => e.length)) === 1);
t('desktop: nav has 3 visible items', (await d.$$eval('.desk-nav a', (els) => els.filter(e => getComputedStyle(e).display !== 'none').length)) === 3);
t('desktop: user area present', !!(await d.$('#deskUser')));

// 书城：自适应列数 + 导航高亮 + 左侧栏
await d.evaluate(() => location.hash = '#city');
await d.waitForTimeout(300);
t('desktop: city grid auto-fill columns >=3', await d.$eval('#cityGrid', e => getComputedStyle(e).gridTemplateColumns.split(' ').length >= 3));
t('desktop: left side nav visible', await d.$eval('#deskSide', e => getComputedStyle(e).display !== 'none'));
t('desktop: side nav has main links', (await d.$$eval('#deskSide a', els => els.length)) >= 3);
t('desktop: nav highlights city', await d.$eval('.desk-nav a[data-nav="city"]', e => e.classList.contains('on')));
t('desktop: city stat filled', await d.$eval('#deskCityCount', e => Number(e.textContent) >= 5));
// 自适应：更宽的视口列数不少于更窄视口
const wide = await makePage(1680, 900);
await wide.evaluate(() => location.hash = '#city'); await wide.waitForTimeout(250);
const colsNarrow = await d.$eval('#cityGrid', e => getComputedStyle(e).gridTemplateColumns.split(' ').length);
const colsWide = await wide.$eval('#cityGrid', e => getComputedStyle(e).gridTemplateColumns.split(' ').length);
t('desktop: wider screen >= columns', colsWide >= colsNarrow);
await wide.close();

// 桌面搜索：输入不即时过滤，点搜索按钮后才跳书城并过滤
await d.fill('#deskSearch', '测试书1');
await d.waitForTimeout(250);
const beforeClick = await d.$$eval('#cityGrid .book', e => e.length);
t('desktop: typing does not filter', beforeClick === 5);
await d.click('#deskSearchGo');
await d.waitForTimeout(300);
const found = await d.$$eval('#cityGrid .book', e => e.length);
t('desktop: desk search filters after click', found >= 1 && found < 5);
t('desktop: search synced to mobile input', await d.$eval('#searchInput', e => e.value === '测试书1'));

// 阅读器：沉浸隐藏导航 + 正文居中 + 面板右侧
await d.fill('#deskSearch', '');
await d.click('#deskSearchGo');
await d.waitForTimeout(200);
await d.evaluate(() => location.hash = '#shelf');
await d.waitForTimeout(200);
await d.evaluate(() => {
  var el = document.querySelector('#cityGrid');
  return el;
});
await d.evaluate(() => location.hash = '#city');
await d.waitForTimeout(200);
t('desktop: city cards have no inline add button', (await d.$$eval('#cityGrid [data-add]', els => els.length)) === 0);
// 书城点书进详情 → 详情页「加入书架」→ 回书架打开阅读
await d.click('#cityGrid .book a');
await d.waitForTimeout(250);
t('desktop: detail page shows add-to-shelf', !!(await d.$('#bookShelfBtn')));
await d.click('#bookShelfBtn');
await d.waitForTimeout(200);
await d.evaluate(() => location.hash = '#shelf');
await d.waitForTimeout(200);
await d.click('#shelf .book a');
await d.waitForTimeout(300);
t('desktop: reading hides header', await d.$eval('.desk-header', e => getComputedStyle(e).display === 'none'));
t('desktop: reader seg centered', await d.$eval('#sheet .ch-seg', e => getComputedStyle(e).maxWidth === '820px'));
await d.click('#reader .pad');
await d.waitForTimeout(300);
t('desktop: panel docks right', await d.$eval('#readPanel', e => parseFloat(getComputedStyle(e).right) === 0 && parseFloat(getComputedStyle(e).width) === 380));
await d.close();

console.log('errors:', errs.length ? errs : 'none');
await b.close();
process.exit(errs.length ? 1 : 0);
