// Smoke for TXT/EPUB import: 分章 → 预览 → 发布。自包含（样本在内存里生成，不落盘）。
import pkg from '../node_modules/playwright-core/index.js';
import JSZip from '../vendor/jszip.min.js';
const { chromium } = pkg;
const b = await chromium.launch({ executablePath: process.env.CHROME });
const p = await b.newPage({ viewport: { width: 390, height: 844 } });
const errs = [];
p.on('pageerror', e => errs.push(e.message));
p.on('dialog', d => d.dismiss());
const t = (n, c) => console.log((c ? 'PASS' : 'FAIL') + '  ' + n);

const SUPA = 'https://test.supabase.co', UID = 'u-1', TOKEN = 'jwt-1';
let rows = [];
await p.route('**/config.js*', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: `window.__SUPA_URL__='${SUPA}';window.__SUPA_ANON__='anon';` }));
await p.route('**/data/novels.js*', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.__NOVELS__ = [];' }));
await p.route(SUPA + '/**', r => {
  const u = r.request().url(), m = r.request().method();
  const json = (s, o) => r.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(o) });
  if (u.includes('/auth/v1/signup') || u.includes('/auth/v1/token')) return json(200, { access_token: TOKEN, user: { id: UID, email: 'a@b.com' } });
  if (u.includes('/auth/v1/logout')) return json(204, {});
  if (u.includes('/rest/v1/books')) {
    if (m === 'GET') return json(200, rows);
    if (m === 'POST') { const rec = JSON.parse(r.request().postData()); rows.push(rec); return json(201, [rec]); }
  }
  return json(404, { message: 'no' });
});
await p.addInitScript(() => localStorage.clear());
await p.goto('http://127.0.0.1:5577/?imp=' + Date.now(), { waitUntil: 'load' });
await p.waitForTimeout(400);
await p.evaluate(() => location.hash = '#shelf');
await p.waitForTimeout(300);
t('import button present on shelf', !!(await p.$('#shelfImportBtn')));
t('file input uses extension-only accept (UC browser compat)', (await p.$eval('#shelfImportFile', e => e.getAttribute('accept'))) === '.txt,.epub');
t('no import button in author backend', await p.evaluate(() => { location.hash = '#author'; return true; }).then(async () => { await p.waitForTimeout(200); return !(await p.$('#importBtn')); }));
await p.evaluate(() => location.hash = '#shelf');
await p.waitForTimeout(200);

// ---- TXT 样本（内存 buffer）→ 加入书架 ----
const txt = '第一章　开端\n这是第一章的正文内容，讲述故事的开端。\n\n第二章　奇遇\n主角遇到了一位神秘的老者。\n\n第三章　远行\n带着嘱托，主角踏上了远行的道路。';
await p.setInputFiles('#shelfImportFile', { name: '测试小说.txt', mimeType: 'text/plain', buffer: Buffer.from(txt, 'utf8') });
await p.waitForTimeout(600);
t('TXT preview shown', await p.evaluate(() => getComputedStyle(document.querySelector('#importView')).display !== 'none'));
t('TXT title from filename', await p.$eval('#impTitle', e => e.value === '测试小说'));
t('TXT detected 3 chapters', (await p.$$eval('.import-preview .ch-list div', els => els.length)) === 3);
t('preview says local only', (await p.textContent('#importView')).includes('不会'));
t('import preview has cover picker', !!(await p.$('[data-prefix="impCover"]')));
await p.fill('#impSummary', '一本测试小说的简介');
await p.fill('#impTags', '玄幻, 测试');
await p.setInputFiles('#impCoverFile', { name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64') });
await p.waitForTimeout(300);
await p.click('#impSaveLocal');
await p.waitForTimeout(700);
t('NOT published to Supabase', rows.length === 0);
t('saved to localbooks', await p.evaluate(() => JSON.parse(localStorage.getItem('yg-localbooks') || '[]').length === 1));
t('local book saved custom cover', await p.evaluate(() => { var b = JSON.parse(localStorage.getItem('yg-localbooks') || '[]')[0]; return typeof b.cover === 'string' && b.cover.indexOf('data:image/jpeg') === 0; }));
t('added to shelf with local- id', await p.evaluate(() => { var s = JSON.parse(localStorage.getItem('yg-shelf') || '[]'); return s.length === 1 && s[0].indexOf('local-') === 0; }));
t('shelf shows the book', (await p.textContent('#shelf')).includes('测试小说'));
t('local book body cached to yg-body-<id>', await p.evaluate(() => {
  var b = JSON.parse(localStorage.getItem('yg-localbooks') || '[]')[0];
  var bd = JSON.parse(localStorage.getItem('yg-body-' + b.id) || 'null');
  return !!bd && bd[b.chapters[0].id].includes('这是第一章的正文内容');
}));
t('localbooks stores catalog only (no duplicate body)', await p.evaluate(() => {
  var b = JSON.parse(localStorage.getItem('yg-localbooks') || '[]')[0];
  return b.chapters.every(c => !('body' in c));
}));
t('local body NOT in public LRU list', await p.evaluate(() => {
  var b = JSON.parse(localStorage.getItem('yg-localbooks') || '[]')[0];
  return (JSON.parse(localStorage.getItem('yg-body-lru') || '[]')).indexOf(b.id) < 0;
}));
await p.evaluate(() => {
  var b = JSON.parse(localStorage.getItem('yg-localbooks') || '[]')[0];
  window.openReader(b.id, b.chapters[0].id);
});
await p.waitForTimeout(300);
t('local book reads from cache', (await p.textContent('#sheet')).includes('这是第一章的正文内容'));
t('local book reader has no paragraph comment bubbles', (await p.$$eval('#sheet .para-bubble', els => els.length)) === 0);
t('local book reader hides book-comment entry', await p.$eval('#rpCmtEntry', e => getComputedStyle(e).display === 'none'));
var firstLocalId2 = await p.evaluate(() => JSON.parse(localStorage.getItem('yg-localbooks') || '[]')[0].id);
await p.evaluate((id) => window.openBookActions(id), firstLocalId2);
await p.waitForTimeout(150);
t('local book action sheet hides detail & report', await p.evaluate(() => getComputedStyle(document.querySelector('#baDetail')).display === 'none' && getComputedStyle(document.querySelector('#baReport')).display === 'none' && getComputedStyle(document.querySelector('#baRemove')).display !== 'none'));
t('local book cannot open report modal', await p.evaluate((id) => { window.openReportModal(id); return getComputedStyle(document.querySelector('#reportMask')).display === 'none'; }, firstLocalId2));
await p.evaluate(() => window.closeBookActions());
await p.evaluate(() => location.hash = '#shelf');
await p.waitForTimeout(200);

// ---- 书城不显示本地书 ----
await p.evaluate(() => location.hash = '#city');
await p.waitForTimeout(300);
t('local book NOT in city', !(await p.textContent('#cityGrid')).includes('测试小说'));

// ---- EPUB 样本（内存生成）→ 加入书架 ----
await p.evaluate(() => location.hash = '#shelf');
await p.waitForTimeout(300);
const zip = new JSZip();
zip.file('mimetype', 'application/epub+zip');
zip.file('META-INF/container.xml', '<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
zip.file('OEBPS/content.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>EPUB测试书</dc:title><dc:description>测试简介。</dc:description></metadata><manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>');
zip.file('OEBPS/ch1.xhtml', '<html><body><h1>第一回 相遇</h1><p>EPUB第一章正文。</p></body></html>');
zip.file('OEBPS/ch2.xhtml', '<html><body><h1>第二回 告别</h1><p>EPUB第二章正文。</p></body></html>');
const epubBuf = await zip.generateAsync({ type: 'nodebuffer' });
await p.setInputFiles('#shelfImportFile', { name: '测试.epub', mimeType: 'application/epub+zip', buffer: epubBuf });
await p.waitForTimeout(700);
t('EPUB preview shown', await p.evaluate(() => getComputedStyle(document.querySelector('#importView')).display !== 'none'));
t('EPUB title from opf', await p.$eval('#impTitle', e => e.value === 'EPUB测试书'));
t('EPUB detected 2 chapters', (await p.$$eval('.import-preview .ch-list div', els => els.length)) === 2);
await p.click('#impSaveLocal');
await p.waitForTimeout(700);
t('EPUB saved locally (2 books total)', await p.evaluate(() => JSON.parse(localStorage.getItem('yg-localbooks') || '[]').length === 2));
t('EPUB still NOT published', rows.length === 0);
const libs = await p.evaluate(() => JSON.parse(localStorage.getItem('yg-localbooks') || '[]'));
t('EPUB body cached', await p.evaluate(() => {
  var b = JSON.parse(localStorage.getItem('yg-localbooks') || '[]')[1];
  var bd = JSON.parse(localStorage.getItem('yg-body-' + b.id) || 'null');
  return !!bd && bd[b.chapters[0].id].includes('EPUB第一章正文');
}));

// ---- 移出书架时删除本地书 ----
await p.evaluate(() => location.hash = '#shelf');
await p.waitForTimeout(300);
t('shelf shows 2 local books', (await p.$$eval('#shelf .book', els => els.length)) === 2);
t('shelf card has no inline remove button', (await p.$$eval('#shelf [data-remove]', els => els.length)) === 0);
// 移除书架书：长按出选项卡 → 点「移出书架」（本地书随之删除）
const firstLocalId = await p.$eval('#shelf .book', el => el.getAttribute('data-shelf-card'));
await p.evaluate((id) => window.openBookActions(id), firstLocalId);
await p.waitForTimeout(150);
t('long-press action sheet opens', await p.$eval('#bookActions', el => getComputedStyle(el).display !== 'none'));
await p.click('#baRemove');
await p.waitForTimeout(300);
t('removed local book deleted from localbooks', await p.evaluate(() => JSON.parse(localStorage.getItem('yg-localbooks') || '[]').length === 1));
t('removed local book body cache deleted', await p.evaluate((id) => !localStorage.getItem('yg-body-' + id), firstLocalId));

// ---- 粘贴文字导入（UC 兜底）----
await p.evaluate(() => location.hash = '#shelf');
await p.waitForTimeout(200);
t('paste import button on shelf', !!(await p.$('#shelfPasteBtn')));
await p.click('#shelfPasteBtn');
await p.waitForTimeout(150);
t('paste modal opens', await p.$eval('#pasteModal', e => getComputedStyle(e).display !== 'none'));
const pasteTxt = '第一章　初见\n粘贴导入的第一章正文。\n\n第二章　再会\n粘贴导入的第二章正文。';
await p.fill('#pasteTitle', '粘贴测试书');
await p.fill('#pasteText', pasteTxt);
await p.click('#pasteParse');
await p.waitForTimeout(300);
t('paste import shows preview', await p.$eval('#importView', e => getComputedStyle(e).display !== 'none'));
t('paste import title kept', await p.$eval('#impTitle', e => e.value === '粘贴测试书'));
t('paste import detected 2 chapters', (await p.$$eval('.import-preview .ch-list div', els => els.length)) === 2);
await p.click('#impSaveLocal');
await p.waitForTimeout(500);
t('paste import saved to localbooks', await p.evaluate(() => JSON.parse(localStorage.getItem('yg-localbooks') || '[]').some(b => b.title === '粘贴测试书')));
t('paste import NOT published', rows.length === 0);

console.log('errors:', errs.length ? errs : 'none');
await b.close();
process.exit(errs.length ? 1 : 0);
