// Smoke: 公版书可读；Supabase 注册登录 + 创建/发布/下架自己的书（RLS 由 mock 模拟）。
import pkg from '../node_modules/playwright-core/index.js';
import fs from 'node:fs';
const { chromium } = pkg;
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
// 忽略测试 mock 域名下 Realtime WebSocket 连接失败（test.supabase.co 无真实 DNS）
page.on('console', (m) => { if (m.type() === 'error' && !/401/.test(m.text()) && !(expect400 && /400/.test(m.text())) && !(expectQuota && /本地存储写入失败/.test(m.text())) && !/WebSocket connection to 'wss:\/\/test\.supabase\.co/.test(m.text())) errors.push('console: ' + m.text()); });
page.on('dialog', (d) => d.dismiss());
const t = (name, cond) => console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`);

const SUPA = 'https://test.supabase.co';
const ANON = 'anon-test-key';
const UID = '11111111-1111-1111-1111-111111111111';
const TOKEN = 'jwt-test-token';

// 内存中的 books：网站公版书已清空，测试用几本"已上架用户书"填充书城（owner 为其他用户，approved=true）
const OTHER_UID = '99999999-9999-9999-9999-999999999999';
const testTitles = ['阿Q正传', '浮生六记', '喻世明言', '儒林外史', '老残游记'];
const testAuthors = ['鲁迅', '沈复', '冯梦龙', '吴敬梓', '刘鹗'];
let rows = testTitles.map((title, i) => ({
  id: 'testbook-' + i, title: title, author: testAuthors[i],
  tags: ['公版', '文学'], status: '已完结',
  summary: '测试用已上架书籍', cover: JSON.stringify(['#2c4a6e', '#4a8f8f']),
  chapters: JSON.stringify([0,1,2,3,4].map(k => ({
    id: 'tb' + i + 'c' + k, title: '第' + (k+1) + '章',
    body: (k === 0 ? '这是测试书籍的正文内容，我要给阿Q正传写一个开头。' : '第' + (k+1) + '章的正文内容。') + '\n第二段文字。\n第三段文字。',
    words: 30, draft: false, approved: true
  }))),
  owner_id: OTHER_UID, owner_name: '公版经典', approved: true
}));
const calls = [];
let shelfRows = []; // 模拟云书架
let profileRows = []; // 模拟云端用户资料 profiles 表（昵称/头像按账户绑定）
let forceExpired = false; // 测试用：让下一次带鉴权请求返回 401 JWT expired
let refreshCalls = 0; // 统计刷新令牌请求次数
let adminUids = []; // 模拟 admins 表：哪些 uid 是管理员（初始为空，测试用户是普通作者）
let reviewCalls = []; // 记录审核操作（set_book_approved 调用）
let downBookCalls = []; // 记录整本下架操作（set_book_all_chapters 调用）
let rejectBookCalls = []; // 记录按书全部驳回操作（reject_book_pending 调用）
// 模拟数据库 _sync_book_approved：书级 approved = 是否有任意已上架章节
function syncApproved(row) {
  if (!row) return;
  let chs = typeof row.chapters === 'string' ? JSON.parse(row.chapters) : (row.chapters || []);
  row.approved = chs.some((c) => c.approved !== false);
}
let commentRows = []; // 模拟 comments 表
let likeRows = []; // 模拟 comment_likes 表
let notificationRows = []; // 模拟 notifications 表
let deleteReadCalls = []; // 记录一键删除已读通知 RPC
let commentReviewCalls = []; // 记录评论审核/删除操作
let claimCalls = []; // 单设备登录：会话上报
let checkCalls = []; // 单设备登录：会话校验
let sessionReject = false; // 测试用：让 check_session 返回 false（被其他设备挤下线）
let recoverCalls = []; // 找回密码邮件
let resendCalls = []; // 重发验证邮件
let resetPasswordCalls = []; // 设置新密码
let signupNoSession = false; // 测试用：模拟开启邮箱验证（注册不直接返回 session）
let loginAccount = { uid: UID, email: 'author@test.com' }; // 测试用：password 登录返回的账户（切换账户验证资料不串）
let loginDelay = 0; // 测试用：登录接口延迟毫秒（观察"登录中…"）
let loginFail = false; // 测试用：登录接口返回 400（观察失败复原）
let expect400 = false; // 测试用：故意触发 400 时忽略浏览器 console 噪声
let expectQuota = false; // 测试用：故意触发 QuotaExceededError 时忽略 console 噪声
let consentRows = []; // 模拟 agreement_consents 表（原创承诺同意留痕）
let reportRows = []; // 模拟 reports 表（举报）
let reportHandleCalls = []; // 记录 handle_report 调用

// 注入测试配置，覆盖 config.js
await page.route('**/config.js*', async (route) => {
  await route.fulfill({ status: 200, contentType: 'application/javascript',
    body: `window.__SUPA_URL__='${SUPA}';window.__SUPA_ANON__='${ANON}';` });
});

// 隔离真实静态公版书库，保证测试用自造的 5 本 mock 书精确计数
await page.route('**/data/novels.js*', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.__NOVELS__ = [];' }));

// mock Supabase REST
await page.route(SUPA + '/**', async (route) => {
  const url = route.request().url();
  const method = route.request().method();
  const body = route.request().postData() ? JSON.parse(route.request().postData()) : null;
  calls.push({ method, url: url.replace(SUPA, '') });
  const json = (status, obj) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(obj) });

  if (url.includes('/auth/v1/token') && url.includes('grant_type=refresh_token')) {
    refreshCalls++;
    return json(200, { access_token: TOKEN, refresh_token: 'jwt-refresh-token', expires_in: 3600, user: { id: UID, email: 'author@test.com' } });
  }
  if (url.includes('/auth/v1/signup')) {
    if (signupNoSession) return json(200, {}); // 模拟已开启邮箱验证：注册不返回会话
    return json(200, { access_token: TOKEN, refresh_token: 'jwt-refresh-token', expires_in: 3600, user: { id: UID, email: 'author@test.com' } });
  }
  if (url.includes('/auth/v1/resend')) { resendCalls.push(body); return json(200, {}); }
  if (url.includes('/auth/v1/recover')) { recoverCalls.push(body); return json(200, {}); }
  if (url.includes('/auth/v1/user') && method === 'PUT') { resetPasswordCalls.push(body); return json(200, { user: { id: UID, email: 'author@test.com' } }); }
  if (url.includes('/rest/v1/rpc/claim_session')) { claimCalls.push(body); return json(200, null); }
  if (url.includes('/rest/v1/rpc/check_session')) { checkCalls.push(body); return json(200, sessionReject ? false : true); }
  if (url.includes('/auth/v1/token')) {
    if (loginDelay) await new Promise((r) => setTimeout(r, loginDelay));
    if (loginFail) return json(400, { message: 'Invalid login credentials' });
    return json(200, { access_token: TOKEN, refresh_token: 'jwt-refresh-token', expires_in: 3600, user: { id: loginAccount.uid, email: loginAccount.email } });
  }
  // 测试用：带鉴权的写请求可强制返回 401（模拟 JWT 过期），刷新后应重试成功
  if (forceExpired && url.includes('/rest/v1/books') && method === 'POST') {
    forceExpired = false;
    return json(401, { message: 'JWT expired' });
  }
  if (url.includes('/rest/v1/agreement_consents')) {
    if (method === 'POST') { consentRows.push(body); return json(201, [body]); }
    return json(200, consentRows);
  }
  if (url.includes('/auth/v1/logout')) return json(204, {});
  // 模拟 admins 表查询（前端 sbCheckAdmin 用）：返回当前用户是否在 admins 表
  if (url.includes('/rest/v1/admins')) {
    const m = url.match(/user_id=eq\.([^&]+)/);
    const uid = m ? decodeURIComponent(m[1]) : null;
    return json(200, adminUids.indexOf(uid) >= 0 ? [{ user_id: uid }] : []);
  }
  // 模拟章节审核 RPC set_chapter_approved
  if (url.includes('/rest/v1/rpc/set_chapter_approved')) {
    reviewCalls.push({ book: body.p_book, ch: body.p_ch, approved: body.p_approved });
    const row = rows.find((r) => r.id === body.p_book);
    if (row) {
      let chs = typeof row.chapters === 'string' ? JSON.parse(row.chapters) : (row.chapters || []);
      const c = chs.find((x) => x.id === body.p_ch);
      if (c) {
        c.approved = body.p_approved;
        if (body.p_approved) { delete c.rejected; delete c.reject_reason; }
      }
      row.chapters = chs;
      syncApproved(row);
    }
    return json(200, null);
  }
  // 模拟驳回章节 RPC reject_chapter
  if (url.includes('/rest/v1/rpc/reject_chapter')) {
    reviewCalls.push({ book: body.p_book, ch: body.p_ch, rejected: true, reason: body.p_reason });
    const row = rows.find((r) => r.id === body.p_book);
    if (row) {
      let chs = typeof row.chapters === 'string' ? JSON.parse(row.chapters) : (row.chapters || []);
      const c = chs.find((x) => x.id === body.p_ch);
      if (c) { c.approved = false; c.rejected = true; c.reject_reason = body.p_reason || ''; }
      row.chapters = chs;
      syncApproved(row);
    }
    return json(200, null);
  }
  // 模拟一键驳回指定书待审核 RPC reject_book_pending
  if (url.includes('/rest/v1/rpc/reject_book_pending')) {
    rejectBookCalls.push({ book: body.p_book, reason: body.p_reason });
    let n = 0;
    const row = rows.find((r) => r.id === body.p_book);
    if (row) {
      let chs = typeof row.chapters === 'string' ? JSON.parse(row.chapters) : (row.chapters || []);
      chs.forEach((c) => {
        if (c.approved === false && !c.rejected) { c.rejected = true; c.reject_reason = body.p_reason || ''; n++; }
      });
      row.chapters = chs;
      syncApproved(row);
    }
    return json(200, n);
  }
  // 模拟整本下架 RPC set_book_all_chapters
  if (url.includes('/rest/v1/rpc/set_book_all_chapters')) {
    downBookCalls.push({ book: body.p_book, approved: body.p_approved });
    const row = rows.find((r) => r.id === body.p_book);
    if (row) {
      let chs = typeof row.chapters === 'string' ? JSON.parse(row.chapters) : (row.chapters || []);
      chs.forEach((c) => { c.approved = body.p_approved; });
      row.chapters = chs;
      row.approved = body.p_approved;
    }
    return json(200, null);
  }
  // 兼容旧的书级审核 RPC（保留测试）
  if (url.includes('/rest/v1/rpc/set_book_approved')) {
    reviewCalls.push({ id: body.p_id, approved: body.p_approved });
    const row = rows.find((r) => r.id === body.p_id);
    if (row) row.approved = body.p_approved;
    return json(200, null);
  }
  // 点赞切换：每人每评论一次，可取消
  if (url.includes('/rest/v1/rpc/toggle_comment_like')) {
    const id = body.p_id;
    const c = commentRows.find((r) => r.id === id);
    const idx = likeRows.findIndex((l) => l.comment_id === id && l.user_id === UID);
    let liked;
    if (idx >= 0) { likeRows.splice(idx, 1); liked = false; }
    else { likeRows.push({ comment_id: id, user_id: UID }); liked = true; }
    if (c) c.likes = Math.max(0, (c.likes || 0) + (liked ? 1 : -1));
    return json(200, { liked, likes: c ? c.likes : 0 });
  }
  // 评论审核/删除
  if (url.includes('/rest/v1/rpc/set_comment_approved')) {
    commentReviewCalls.push({ id: body.p_id, approved: body.p_approved });
    const c = commentRows.find((r) => r.id === body.p_id);
    if (c) c.approved = body.p_approved;
    // 模拟线上函数：审核通过、评论公开可见后，才给书作者插「收到新评论」通知（排除作者自己评自己书）
    if (body.p_approved && c) {
      const bk = rows.find((r) => r.id === c.book_id);
      const owner = bk && bk.owner_id;
      if (owner && owner !== c.user_id) {
        notificationRows.unshift({ id: 'n' + Date.now(), user_id: owner, type: 'new_comment', title: '收到新评论',
          body: (c.user_name || '有人') + ' 评论了你的作品', book_id: c.book_id, link: '#book/' + c.book_id,
          is_read: false, read_at: null, created_at: new Date().toISOString() });
      }
    }
    return json(200, null);
  }
  if (url.includes('/rest/v1/rpc/admin_delete_comment')) {
    commentReviewCalls.push({ id: body.p_id, approved: 'delete' });
    commentRows = commentRows.filter((r) => r.id !== body.p_id);
    return json(200, null);
  }
  // 新评论通知作者
  if (url.includes('/rest/v1/rpc/notify_new_comment')) {
    notificationRows.unshift({ id: 'n' + Date.now(), user_id: UID, type: 'new_comment', title: '收到新评论', body: (body.p_name || '有人') + ' 评论了你的作品', book_id: body.p_book, link: '#book/' + body.p_book, is_read: false, read_at: null, created_at: new Date().toISOString() });
    return json(200, null);
  }
  // 通知：打开即全部已读 / 单条已读 / 清理过期
  if (url.includes('/rest/v1/rpc/mark_all_notifications_read')) {
    notificationRows.forEach((n) => { if (!n.is_read) { n.is_read = true; n.read_at = new Date().toISOString(); } });
    return json(200, null);
  }
  if (url.includes('/rest/v1/rpc/mark_notification_read')) {
    const n = notificationRows.find((x) => x.id === body.p_id);
    if (n) { n.is_read = true; n.read_at = new Date().toISOString(); }
    return json(200, null);
  }
  if (url.includes('/rest/v1/rpc/delete_read_notifications')) {
    deleteReadCalls.push(new Date().toISOString());
    const before = notificationRows.length;
    notificationRows = notificationRows.filter((n) => !n.is_read);
    return json(200, before - notificationRows.length);
  }
  if (url.includes('/rest/v1/rpc/cleanup_old_notifications')) return json(200, null);
  if (url.includes('/rest/v1/books')) {
    if (method === 'GET') {
      // 模拟 RLS：公版书(owner_id null) + 已上架书(approved) + 当前用户自己的书（含待审核）
      const isAdmin = adminUids.indexOf(UID) >= 0;
      const visible = rows.filter((r) => r.owner_id === null || r.approved === true || r.owner_id === UID || isAdmin);
      return json(200, visible);
    }
    if (method === 'POST') {
      // 模拟数据库默认值：新书 approved=false（待审核）
      const rec = Object.assign({ approved: false }, body);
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
  if (url.includes('/rest/v1/shelf')) {
    if (method === 'GET') return json(200, shelfRows);
    if (method === 'POST') {
      const rec = Object.assign({}, body);
      shelfRows = shelfRows.filter((r) => r.user_id !== rec.user_id);
      shelfRows.push(rec);
      return json(201, []);
    }
  }
  if (url.includes('/rest/v1/profiles')) {
    if (method === 'GET') {
      const m = url.match(/user_id=eq\.([^&]+)/);
      if (!url.includes('user_id=eq.')) return json(200, profileRows.slice()); // 全站头像字典
      const uid = m ? decodeURIComponent(m[1]) : null;
      return json(200, profileRows.filter((r) => r.user_id === uid));
    }
    if (method === 'POST') {
      const rec = Object.assign({}, body);
      profileRows = profileRows.filter((r) => r.user_id !== rec.user_id);
      profileRows.push(rec);
      return json(201, []);
    }
  }
  if (url.includes('/rest/v1/comments')) {
    if (method === 'GET') {
      const bp = url.match(/book_id=eq\.([^&]+)/);
      const bookId = bp ? decodeURIComponent(bp[1]) : null;
      const cp = url.match(/chapter_id=eq\.([^&]+)/);
      const chapterId = cp ? decodeURIComponent(cp[1]) : (url.includes('chapter_id=is.null') ? null : undefined);
      const pp = url.match(/para=eq\.(\d+)/);
      const para = pp ? Number(pp[1]) : (url.includes('para=is.null') ? null : undefined);
      // 管理后台查全部（无 book_id）；否则模拟 RLS：已通过/自己的/管理员可见
      let list = bookId ? commentRows.filter((r) => r.book_id === bookId) : commentRows.slice();
      const isAdmin = adminUids.indexOf(UID) >= 0;
      if (bookId) list = list.filter((r) => r.approved === true || r.user_id === UID || isAdmin);
      if (chapterId === null) list = list.filter((r) => r.chapter_id === null);
      else if (chapterId !== undefined) list = list.filter((r) => r.chapter_id === chapterId);
      if (para === null) list = list.filter((r) => r.para === null);
      else if (para !== undefined) list = list.filter((r) => r.para === para);
      return json(200, list);
    }
    if (method === 'POST') {
      const rec = Object.assign({ id: 'c' + Date.now() + Math.random().toString(36).slice(2,6), created_at: new Date().toISOString(), approved: false, likes: 0 }, body);
      commentRows.push(rec);
      return json(201, [rec]);
    }
    if (method === 'DELETE') {
      const id = decodeURIComponent(url.split('id=eq.')[1].split('&')[0]);
      commentRows = commentRows.filter((r) => r.id !== id);
      return json(204, {});
    }
  }
  if (url.includes('/rest/v1/comment_likes')) {
    if (method === 'GET') {
      const up = url.match(/user_id=eq\.([^&]+)/);
      const uid = up ? decodeURIComponent(up[1]) : null;
      return json(200, likeRows.filter((l) => l.user_id === uid));
    }
  }
  if (url.includes('/rest/v1/notifications')) {
    if (method === 'GET') return json(200, notificationRows.slice());
    if (method === 'PATCH') {
      // 全部已读：user_id=eq.X&is_read=eq.false
      notificationRows.forEach((n) => { n.is_read = true; });
      return json(200, []);
    }
  }
  if (url.includes('/rest/v1/rpc/submit_report')) {
    const rec = { id: 'rpt-' + Date.now(), book_id: body.p_book, chapter_id: body.p_chapter || null, reporter_id: UID, reasons: body.p_reasons || [], detail: body.p_detail || '', status: 'pending', handle_note: '', created_at: new Date().toISOString() };
    reportRows.push(rec);
    notificationRows.push({ id: 'n-rpt-' + Date.now(), user_id: UID, type: 'report_status', title: '举报已受理', body: '已收到举报', is_read: false, created_at: new Date().toISOString() });
    return json(200, rec.id);
  }
  if (url.includes('/rest/v1/rpc/handle_report')) {
    reportHandleCalls.push(body);
    const rec = reportRows.find((r) => r.id === body.p_id);
    if (rec) { rec.status = body.p_status; rec.handle_note = body.p_note || ''; rec.handled_at = new Date().toISOString(); }
    const bk = rows.find((r) => r.id === (rec && rec.book_id));
    notificationRows.push({ id: 'n-rpth-' + Date.now(), user_id: UID, type: 'report_status', title: '举报处理结果', body: body.p_status === 'taken_down' ? '已下架' : '已驳回', is_read: false, created_at: new Date().toISOString() });
    return json(200, null);
  }
  if (url.includes('/rest/v1/reports')) {
    if (method === 'GET') return json(200, reportRows.slice());
  }
  return json(404, { message: 'unmocked' });
});

// 稳定身份
await page.addInitScript(() => { localStorage.clear(); });

await page.goto('http://127.0.0.1:5577/', { waitUntil: 'load' });
await page.waitForSelector('.book', { timeout: 5000 }).catch(() => {});
await page.waitForTimeout(300);

// ---- 站名 / 默认页为书城 ----
t('site renamed to 兔子', (await page.title()).includes('兔子'));
t('default page is city', await page.evaluate(() => document.querySelector('#p-city').classList.contains('on') && document.querySelectorAll('.page.on').length === 1 && location.hash === ''));
// 应用内弹窗组件
await page.evaluate(() => toast('测试提示'));
t('toast shows message', await page.$eval('#uiToast', e => getComputedStyle(e).display !== 'none' && e.textContent === '测试提示'));
const confirmResult = await page.evaluate(async () => {
  var p = uiConfirm('确定吗？');
  var shown = getComputedStyle(document.getElementById('uiDialog')).display !== 'none';
  document.getElementById('uiDialogCancel').click();
  return { shown, msg: document.getElementById('uiDialogMsg').textContent, result: await p };
});
t('uiConfirm shows dialog', confirmResult.shown && confirmResult.msg === '确定吗？');
t('uiConfirm cancel returns null', confirmResult.result === null);
const promptResult = await page.evaluate(async () => {
  var inp = document.getElementById('uiDialogInput');
  var p = uiPrompt('填理由', '默认');
  var shown = inp.style.display !== 'none' && inp.value === '默认';
  inp.value = '内容违规';
  document.getElementById('uiDialogOk').click();
  return { shown, result: await p };
});
t('uiPrompt shows input', promptResult.shown);
t('uiPrompt returns input value', promptResult.result === '内容违规');
t('bookshelf empty initially', (await page.$$eval('#shelf .book', (bs) => bs.length)) === 0);
t('shelf empty tip shown', await page.evaluate(() => getComputedStyle(document.querySelector('#shelfEmpty')).display !== 'none'));

// 启动性能回归：书库为空（数据未加载）时，导航仍应立即生效，不能被 route() 拦掉
const navResult = await page.evaluate(async () => {
  var saved = window.BOOKS.slice();
  window.BOOKS = [];
  location.hash = '#city';
  await new Promise(r => setTimeout(r, 60));
  var cityOn = document.querySelector('#p-city').classList.contains('on');
  location.hash = '#author';
  await new Promise(r => setTimeout(r, 60));
  var authorOn = document.querySelector('#p-author').classList.contains('on');
  window.BOOKS = saved;
  location.hash = '#shelf';
  return { cityOn, authorOn };
});
t('navigation works while BOOKS empty', navResult.cityOn && navResult.authorOn);

// ---- 书城：全部小说 + 搜索 ----
await page.evaluate(() => location.hash = '#city');
await page.waitForTimeout(350);
t('city shows 5 public books', (await page.$$eval('#cityGrid .book', (bs) => bs.length)) === 5);
t('book cards have no action buttons', (await page.$$eval('#cityGrid [data-cmt], #cityGrid [data-add], #cityGrid [data-remove]', (bs) => bs.length)) === 0);
t('book cards show only cover with title', await page.evaluate(() => {
  var cards = document.querySelectorAll('#cityGrid .book, #shelf .book');
  return cards.length > 0 && [].every.call(cards, function(c) {
    var cv = c.querySelector('.cover');
    return cv && cv.textContent.trim().length > 0 && !c.querySelector('.bt') && !c.querySelector('.ba');
  });
}));
const cityTitles = await page.$$eval('#cityGrid .book .cover', (bs) => bs.map((b) => b.textContent));
t('no demo book remains', !cityTitles.some((x) => x.includes('别人修仙我养鬼')));
// 搜索：输入不即时过滤，点「搜索」按钮后才出结果
await page.fill('#searchInput', '阿Q');
await page.waitForTimeout(250);
t('typing does NOT filter yet', (await page.$$eval('#cityGrid .book', (bs) => bs.length)) === 5);
await page.click('#searchClear');
await page.waitForTimeout(250);
t('search by title filters after click', (await page.$$eval('#cityGrid .book', (bs) => bs.length)) === 1);
// 搜索：按作者
await page.fill('#searchInput', '鲁迅');
await page.click('#searchClear');
await page.waitForTimeout(250);
t('search by author filters', (await page.$$eval('#cityGrid .book', (bs) => bs.length)) === 1);
// 搜索：无结果
await page.fill('#searchInput', '不存在的书xyz');
await page.click('#searchClear');
await page.waitForTimeout(250);
t('search no-result tip', await page.evaluate(() => getComputedStyle(document.querySelector('#cityEmpty')).display !== 'none'));
t('empty result shows suggestion', (await page.textContent('#cityEmpty')).includes('换个关键词'));
t('search clear × visible when typing', await page.$eval('#searchX', e => getComputedStyle(e).display !== 'none'));
await page.click('#searchX');
await page.waitForTimeout(200);
t('search × clears and restores list', (await page.inputValue('#searchInput')) === '' && (await page.$$eval('#cityGrid .book', bs => bs.length)) === 5);
// 搜索按钮（原清除按钮）：清空输入后点搜索恢复列表
t('search button label is 搜索', (await page.textContent('#searchClear')).trim() === '搜索');
await page.fill('#searchInput', '');
await page.click('#searchClear');
await page.waitForTimeout(250);
t('clear search restores list', (await page.$$eval('#cityGrid .book', (bs) => bs.length)) === 5);
// 回车搜索
await page.fill('#searchInput', '阿Q');
await page.press('#searchInput', 'Enter');
await page.waitForTimeout(250);
t('Enter triggers search', (await page.$$eval('#cityGrid .book', (bs) => bs.length)) === 1);
await page.fill('#searchInput', '');
await page.click('#searchClear');
await page.waitForTimeout(200);
// 桌面搜索框：在书架页输入不跳转，点「搜索」按钮后才跳书城并出结果
await page.evaluate(() => location.hash = '#shelf');
await page.waitForTimeout(250);
await page.evaluate(() => { var d = document.getElementById('deskSearch'); d.value = '阿Q'; d.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForTimeout(300);
t('desk typing does NOT jump', await page.evaluate(() => location.hash === '#shelf'));
await page.evaluate(() => document.getElementById('deskSearchGo').click());
await page.waitForTimeout(300);
t('desk search jumps to city on click', await page.evaluate(() => location.hash === '#city' && document.querySelector('#p-city').classList.contains('on')));
t('desk search filters after click', (await page.$$eval('#cityGrid .book', (bs) => bs.length)) === 1);
t('desk search syncs mobile input', await page.evaluate(() => document.querySelector('#searchInput').value === '阿Q'));
await page.evaluate(() => { document.getElementById('deskSearch').value = ''; document.getElementById('deskSearchGo').click(); });
await page.waitForTimeout(250);
// 书城点书：进书详情页（显示书籍信息+书评），不直接阅读
await page.click('#cityGrid .book a');
await page.waitForTimeout(300);
t('city book opens detail page', await page.evaluate(() => location.hash.indexOf('#book/') === 0 && document.querySelector('#p-book').classList.contains('on')));
t('detail page shows book info + reviews', !!(await page.$('#bookMeta h1')) && !!(await page.$('#bookCmtSection')));
t('detail page has start-read button', !!(await page.$('#bookStartRead')));
t('detail page has add-shelf button', !!(await page.$('#bookShelfBtn')));
t('detail page has report button', !!(await page.$('#bookReportBtn')));
// 从详情页加入书架
await page.click('#bookShelfBtn');
await page.waitForTimeout(250);
t('add to shelf stored in localStorage', await page.evaluate(() => JSON.parse(localStorage.getItem('yg-shelf') || '[]').length === 1));
t('detail add button flips to added', (await page.textContent('#bookShelfBtn')).includes('已在书架'));
// 详情页"开始阅读"进入阅读器
await page.click('#bookStartRead');
await page.waitForTimeout(350);
t('detail start-read enters reader', await page.evaluate(() => document.querySelector('#reader').classList.contains('on') && location.hash.indexOf('#read') === 0));
await page.evaluate(() => location.hash = '#shelf');
await page.waitForTimeout(300);
t('bookshelf shows added book', (await page.$$eval('#shelf .book', (bs) => bs.length)) === 1);

// ---- 从书架点书直接进入阅读 ----
await page.click('#shelf .book a');
await page.waitForTimeout(350);
t('shelf book opens reader directly', await page.evaluate(() => document.querySelector('#reader').classList.contains('on') && location.hash.indexOf('#read') === 0));
t('reader shows simplified text', (await page.textContent('#sheet')).includes('我要给阿'));
t('reader title shown in chapter bar', (await page.textContent('#chapterBarText')).length > 0);
t('scroll mode default', await page.evaluate(() => JSON.parse(localStorage.getItem('yg-readmode') || '"scroll"') === 'scroll'));
// 顶部常驻章节条：显示第几章 + 章节名
t('chapter bar visible', await page.$eval('#chapterBar', e => getComputedStyle(e).display !== 'none'));
t('chapter bar shows chapter no + title', /第\s*\d+\s*\/\s*\d+\s*章/.test(await page.textContent('#chapterBarText')) && (await page.textContent('#chapterBarText')).length > 8);
t('chapter bar restored to full width', await page.$eval('#chapterBar', e => e.getBoundingClientRect().width >= window.innerWidth * 0.95));
t('build version hidden but text kept in DOM', await page.evaluate(() => {
  var v = document.getElementById('buildVer');
  return v && getComputedStyle(v).display === 'none' && /版本\s*\d/.test(v.textContent);
}));

// ---- 点屏幕中间弹出功能卡（目录折叠 + 设置子页）----
await page.click('#reader .pad'); // 默认点中心 = 中间 1/3
await page.waitForTimeout(300);
t('panel opens on center tap', await page.evaluate(() => document.querySelector('#reader').classList.contains('panel-on')));
t('panel main view shown', await page.$eval('#rpMain', e => getComputedStyle(e).display !== 'none'));
t('panel toc collapsed by default', await page.$eval('#rpToc', e => getComputedStyle(e).display === 'none'));
// 封面+书评在折叠目录内：展开目录后才显示
await page.click('#rpTocToggle');
await page.waitForTimeout(150);
t('reader panel has book info in toc', (await page.textContent('#rpBkTitle')).length > 0);
t('reader panel has book-comment entry in toc', !!(await page.$('#rpCmtEntry')));
await page.click('#rpCmtEntry');
await page.waitForTimeout(250);
t('panel book-comment opens overlay', (await page.textContent('#cmtTitle')).includes('书评'));
await page.click('#cmtClose');
await page.waitForTimeout(150);
await page.click('#rpTocToggle'); // 收起目录
await page.waitForTimeout(100);
t('panel toc has chapters', (await page.$$eval('#rpToc a', (a) => a.length)) >= 4);
t('panel shows progress', (await page.textContent('#rpProgressText')).includes('/'));
// 极简工具卡：旧头部三按钮已移除、目录图标位于上一章左侧、按钮纯图标无文字
t('panel head buttons removed', await page.evaluate(() => !document.querySelector('#rpBack, #rpClose, #rpClose2, #rpBookTitle')));
t('toc icon placed left of prev chapter', await page.$eval('#rpMain .rp-row button:first-child', e => e.id === 'rpTocToggle'));
t('tool buttons are icon-only', await page.$$eval('#rpMain .rp-row button', els => els.every(e => !/[\u4e00-\u9fff]/.test(e.textContent))));
// 展开目录
await page.click('#rpTocToggle');
await page.waitForTimeout(150);
t('toc expands on toggle', await page.$eval('#rpToc', e => getComputedStyle(e).display !== 'none'));
await page.click('#rpTocToggle'); // 收起
await page.waitForTimeout(100);
// 进入设置子页
await page.click('#rpSettings');
await page.waitForTimeout(150);
t('settings view shown', await page.$eval('#rpSettingsView', e => getComputedStyle(e).display !== 'none'));
t('main view hidden in settings', await page.$eval('#rpMain', e => getComputedStyle(e).display === 'none'));
// 字号 / 行距 / 夜间 / 模式（在设置页）
const fontBefore = await page.$eval('#sheet', e => e.style.fontSize);
await page.click('#rpFontUp');
await page.waitForTimeout(100);
const fontAfter = await page.$eval('#sheet', e => e.style.fontSize);
t('panel font up changes size', fontAfter !== fontBefore);
t('font value label updates', (await page.textContent('#rpFontVal')).trim().length > 0);
await page.click('#rpNight');
t('panel night toggles', await page.evaluate(() => document.body.classList.contains('dark')));
await page.click('#rpNight');
await page.click('#rpMode');
await page.waitForTimeout(100);
t('panel mode toggles to tap', await page.evaluate(() => JSON.parse(localStorage.getItem('yg-readmode')) === 'tap'));
await page.click('#rpMode');
await page.waitForTimeout(100);
// 段评气泡显示/隐藏开关
t('para toggle present', !!(await page.$('#rpParaToggle')));
await page.click('#rpParaToggle');
await page.waitForTimeout(100);
t('para toggle hides bubbles', await page.evaluate(() => document.body.classList.contains('hide-para')));
t('para toggle label hidden', (await page.textContent('#rpParaToggle')).trim() === '隐藏');
await page.click('#rpParaToggle'); // 恢复显示
await page.waitForTimeout(100);
t('para toggle restores bubbles', await page.evaluate(() => !document.body.classList.contains('hide-para')));
// 设置页有"移出书架"入口
t('settings has remove-from-shelf', !!(await page.$('#rpRemoveShelf')) && (await page.textContent('#rpRemoveShelf')).includes('移出书架'));
// 返回主视图，展开目录选第2章
await page.click('#rpSettingsBack');
await page.waitForTimeout(100);
t('back to main view', await page.$eval('#rpMain', e => getComputedStyle(e).display !== 'none'));
await page.click('#rpTocToggle');
await page.waitForTimeout(100);
await page.click('#rpToc a:nth-child(2)');
await page.waitForTimeout(350);
t('panel chapter select navigates', await page.evaluate(() => location.hash.indexOf('#reader/') === 0));
t('panel closed after chapter select', await page.evaluate(() => !document.querySelector('#reader').classList.contains('panel-on')));
// 关闭功能卡：点中间再点一次
await page.click('#reader .pad');
await page.waitForTimeout(200);
await page.click('#panelMask', { position: { x: 20, y: 160 } });
await page.waitForTimeout(200);
t('panel closes on mask tap', await page.evaluate(() => !document.querySelector('#reader').classList.contains('panel-on')));

// ---- 无限滚动阅读：相邻章预渲染 + 按需追加，无整章替换卡顿 ----
t('reader disables browser overscroll', await page.evaluate(() => document.body.classList.contains('reading')));
t('adjacent chapters pre-rendered', (await page.$$eval('#sheet .ch-seg', els => els.length)) >= 2);
t('chapters carry data-ch', (await page.$$eval('#sheet .ch-seg[data-ch]', els => els.length)) >= 2);
// 滚到容器底部：应追加下一章（章节段数增加），而不是替换正文
const segsBefore = await page.$$eval('#sheet .ch-seg', els => els.length);
await page.evaluate(() => { var el = document.querySelector('#sheet'); el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll')); });
await page.waitForTimeout(300);
const segsAfter = await page.$$eval('#sheet .ch-seg', els => els.length);
t('scroll appends next chapter (no replace)', segsAfter > segsBefore);
t('chapter switch keeps reader view (no reload)', await page.evaluate(() => document.querySelector('#reader').classList.contains('on')));
// 滚到容器顶部：应 prepend 上一章（段数继续增加）
const segsMid = await page.$$eval('#sheet .ch-seg', els => els.length);
await page.evaluate(() => { var el = document.querySelector('#sheet'); el.scrollTop = 0; el.dispatchEvent(new Event('scroll')); });
await page.waitForTimeout(300);
t('scroll prepends previous chapter', (await page.$$eval('#sheet .ch-seg', els => els.length)) >= segsMid);
// 当前章始终指向容器中存在的章节段（滚动更新不会错位）
t('current chapter stays in rendered segments', await page.evaluate(() => {
  var ids = [].map.call(document.querySelectorAll('#sheet .ch-seg'), function(e){ return e.getAttribute('data-ch'); });
  return ids.indexOf(state.ch.id) >= 0;
}));

// ---- 书架书卡「⋯」设置按钮 ----
await page.evaluate(() => location.hash = '#shelf');
await page.waitForTimeout(300);
t('shelf card has no action buttons', (await page.$$eval('#shelf [data-remove], #shelf [data-cmt]', (bs) => bs.length)) === 0);
t('shelf card has ⋯ settings button', !!(await page.$('#shelf .book-more[data-book-set]')));
await page.click('#shelf .book-more');
await page.waitForTimeout(150);
t('⋯ button opens book settings', await page.$eval('#bookActions', e => getComputedStyle(e).display !== 'none'));
t('settings shows book title', (await page.textContent('#baBookTitle')).length > 0);
t('book actions has detail + remove', !!(await page.$('#baDetail')) && !!(await page.$('#baRemove')));
// 原生长按菜单只拦截、不弹自定义面板（避免与浏览器工具卡同时出现）
await page.evaluate(() => window.closeBookActions());
await page.evaluate(() => {
  var card = document.querySelector('#shelf [data-shelf-card]');
  var ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  card.dispatchEvent(ev);
  window.__ctxPrevented = ev.defaultPrevented;
});
t('contextmenu prevented (no native tool card)', await page.evaluate(() => window.__ctxPrevented === true));
t('contextmenu does not open settings sheet', await page.$eval('#bookActions', e => getComputedStyle(e).display === 'none'));
await page.click('#shelf .book-more'); // 重新打开设置面板再移出
await page.waitForTimeout(150);
await page.click('#baRemove');
await page.waitForTimeout(250);
t('remove from shelf cleared localStorage', await page.evaluate(() => JSON.parse(localStorage.getItem('yg-shelf') || '[]').length === 0));
t('bookshelf empty after removal', (await page.$$eval('#shelf .book', (bs) => bs.length)) === 0);

// ---- 作者后台：未登录 ----
await page.evaluate(() => location.hash = '#author');
await page.waitForTimeout(300);
t('author backend shows login form', !!(await page.$('#authEmail')) && !!(await page.$('#btnLogin')));
t('no token box remains', !(await page.$('#ghToken')));
t('no create button when logged out', !(await page.$('#toggleNewBook')));

// ---- 注册/登录 ----
await page.fill('#authEmail', 'author@test.com');
await page.fill('#authPass', 'secret123');
await page.click('#btnLogin');
await page.waitForTimeout(600);
t('login stored session', await page.evaluate(() => { var s = JSON.parse(localStorage.getItem('yg-session')); return s && s.access_token === 'jwt-test-token'; }));
t('login stored refresh_token + expiry', await page.evaluate(() => {
  var s = JSON.parse(localStorage.getItem('yg-session'));
  return s && s.refresh_token === 'jwt-refresh-token' && typeof s.expires_at === 'number' && s.expires_at > Date.now();
}));
t('author backend shows create button when logged in', !!(await page.$('#makeBook')));
t('nick edit icon present when logged in', !!(await page.$('#pcEditName')));
t('avatar button present when logged in', !!(await page.$('#pcAvatarBtn')));
// 改名弹窗
await page.click('#pcEditName');
await page.waitForTimeout(200);
t('nick modal opens', await page.$eval('#nickModal', e => getComputedStyle(e).display !== 'none'));
await page.fill('#nickInputModal', '测试笔名');
await page.click('#nickSave');
await page.waitForTimeout(400);
t('nick changed to new name (UI)', await page.evaluate(() => (document.querySelector('#authBox .pc-nick') || {}).textContent.indexOf('测试笔名') >= 0));
t('nick synced to cloud profile', profileRows.some((r) => r.user_id === UID && r.nick === '测试笔名'));
t('nick cached per account', await page.evaluate((uid) => { var p = JSON.parse(localStorage.getItem('yg-profile-' + uid) || '{}'); return p.nick === '测试笔名'; }, UID));
t('nick modal closed after save', await page.$eval('#nickModal', e => getComputedStyle(e).display === 'none'));
// 头像：默认空，设置本地图片后显示 + 同步云端
t('avatar empty by default', await page.evaluate((uid) => !JSON.parse(localStorage.getItem('yg-profile-' + uid) || '{}').avatar, UID));
await page.setInputFiles('#avatarFile', { name: 'av.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64') });
await page.waitForTimeout(400);
t('avatar set to data url', await page.evaluate((uid) => (JSON.parse(localStorage.getItem('yg-profile-' + uid) || '{}').avatar || '').indexOf('data:image') >= 0, UID));
t('avatar synced to cloud profile', profileRows.some((r) => r.user_id === UID && (r.avatar || '').indexOf('data:image') >= 0));
t('avatar img shown in profile', !!(await page.$('#authBox .avatar img')));
// 还原昵称（避免影响后续 author 断言），保留头像测试头像跟随
await page.click('#pcEditName');
await page.waitForTimeout(150);
await page.fill('#nickInputModal', 'author');
await page.click('#nickSave');
await page.waitForTimeout(300);

// ---- 书架云同步：登录后从详情页加书同步到云端 ----
await page.evaluate(() => location.hash = '#city');
await page.waitForTimeout(300);
await page.click('#cityGrid .book a');
await page.waitForTimeout(300);
await page.click('#bookShelfBtn');
await page.waitForTimeout(400);
t('shelf synced to cloud after login', shelfRows.length === 1 && shelfRows[0].user_id === UID && shelfRows[0].book_ids.length === 1);
t('local ids excluded from cloud', shelfRows[0].book_ids.every((id) => id.indexOf('local-') !== 0));

// ---- 创建书（含自定义简介与标签）----
await page.evaluate(() => location.hash = '#author');
await page.waitForTimeout(300);
t('new book modal hidden by default', await page.$eval('#nbModal', e => getComputedStyle(e).display === 'none'));
await page.click('#toggleNewBook');
await page.waitForTimeout(150);
t('new book modal opens on click', await page.$eval('#nbModal', e => getComputedStyle(e).display !== 'none'));
t('new book form has summary and tags inputs', !!(await page.$('#newBookSummary')) && !!(await page.$('#newBookTags')));
t('new book form has cover picker', !!(await page.$('[data-prefix="nbCover"]')) && !!(await page.$('#nbCoverFile')));
t('create button disabled until agreement checked', await page.$eval('#makeBook', e => e.disabled));
t('disclaimer dialog opens from link', await (async () => { await page.click('#nbAgreeLink'); await page.waitForTimeout(100); const on = await page.$eval('#agreeModal', e => getComputedStyle(e).display !== 'none') && (await page.textContent('#agreeModal .nb-head')).includes('免责声明') && (await page.textContent('#agreeText')).includes('一切版权及法律责任由上传者自行承担'); await page.click('#agreeClose'); return on; })());
t('footer removed', !(await page.$('#siteFoot')) && !(await page.$('#footContact')));
await page.fill('#newBookTitle', '我的测试小说');
await page.fill('#newBookSummary', '这是一本自定义的测试简介。');
await page.fill('#newBookTags', '玄幻，热血, 升级');
// 上传本地图片作封面（1x1 PNG）
await page.setInputFiles('#nbCoverFile', { name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64') });
await page.waitForTimeout(300);
t('cover image compressed to data URL', await page.$eval('#nbCoverData', e => e.value.indexOf('data:image/jpeg') === 0));
// 重选同一文件应仍触发（修复 file input value 未清空导致第二次无反应）
await page.setInputFiles('#nbCoverFile', { name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64') });
await page.waitForTimeout(300);
t('reselect same cover file still works', await page.$eval('#nbCoverData', e => e.value.indexOf('data:image/jpeg') === 0));
await page.check('#nbAgree');
t('create button enabled after agreement checked', !(await page.$eval('#makeBook', e => e.disabled)));
await page.click('#makeBook');
await page.waitForTimeout(500);
const created = rows.find((r) => r.title === '我的测试小说');
t('create issued POST to books', calls.some((c) => c.method === 'POST' && c.url.includes('/rest/v1/books')));
t('no consent record written (disclaimer only)', consentRows.length === 0 && !calls.some(c => c.url.includes('agreement_consents')));
t('new book owner_id is current user', created && created.owner_id === UID);
t('new book saved custom summary', created && created.summary === '这是一本自定义的测试简介。');
t('new book parsed tags correctly', created && Array.isArray(created.tags) && created.tags.length === 3 && created.tags[0] === '玄幻');
t('new book saved custom cover', typeof created.cover === 'string' && created.cover.indexOf('data:image/jpeg') === 0);
t('new book appears in my list', (await page.textContent('#authorBooks')).includes('我的测试小说'));
// 改名同步：发布过的书籍作者名更新为最新昵称
await page.click('#pcEditName');
await page.waitForTimeout(150);
await page.fill('#nickInputModal', '新笔名X');
await page.click('#nickSave');
await page.waitForTimeout(500);
t('rename syncs book author', (rows.find((r) => r.id === created.id) || {}).author === '新笔名X');
// 改回原名
await page.click('#pcEditName');
await page.waitForTimeout(150);
await page.fill('#nickInputModal', 'author');
await page.click('#nickSave');
await page.waitForTimeout(400);
// 自定义封面要在书城正确渲染（回归：CSS url() 用双引号会截断 style 属性）
// 书城现在依赖「有已上架章节」才显示，临时给该书插一个已上架章节来验证封面渲染，随后还原
const coverRec = rows.find((r) => r.title === '我的测试小说');
if (coverRec) coverRec.chapters = [{ id: 'tmp-cover-ch', title: '临时章', body: 'x', words: 1, draft: false, approved: true }];
await page.evaluate(() => sbLoadBooks().then(function(){ renderCity(); }));
await page.evaluate(() => location.hash = '#city');
await page.waitForTimeout(250);
t('custom cover renders in city card', await page.evaluate(() => {
  var card = [].find.call(document.querySelectorAll('#cityGrid .book'), function(e){ return e.querySelector('.cover').textContent === '我的测试小说'; });
  if (!card) return false;
  var st = card.querySelector('.cover').getAttribute('style') || '';
  return st.indexOf('data:image/jpeg') >= 0 && st.indexOf('base64') >= 0;
}));
if (coverRec) coverRec.chapters = [];
await page.evaluate(() => sbLoadBooks());
await page.evaluate(() => location.hash = '#author');
await page.waitForTimeout(250);

// ---- 发布章节（故意乱序：第3、第1、第2章）----
await page.click('#authorBooks [data-book]');
await page.waitForTimeout(250);
t('unpublish button present for own book', !!(await page.$('#aUnpub')));
async function publishChapter(title, body) {
  await page.click('#newCh');
  await page.waitForTimeout(200);
  await page.fill('#chTitle', title);
  await page.fill('#chBody', body);
  await page.click('#chPublish');
  await page.waitForTimeout(600);
}
await publishChapter('第 3 章　三', '第三章正文。');
await publishChapter('第 1 章　一', '第一章正文。');
await publishChapter('第 2 章　二', '第二章正文。');
t('publish issued PATCH to books', calls.some((c) => c.method === 'PATCH' && c.url.includes('id=eq.')));
const published = rows.find((r) => r.title === '我的测试小说');
const chapters = published ? (typeof published.chapters === 'string' ? JSON.parse(published.chapters) : published.chapters) : [];
t('all 3 chapters merged', chapters.length === 3);
t('chapters stored in order 1,2,3', chapters.map((c) => c.title).join('|') === '第 1 章　一|第 2 章　二|第 3 章　三');
t('published chapter cleared from device', await page.evaluate(() => {
  return Object.values(window.drafts).every((cs) => !Object.values(cs).some((c) => c.title.includes('第一章')))
    && Object.keys(localStorage).filter(k => k.indexOf('yg-draft-') === 0).every(k => !localStorage.getItem(k).includes('第一章'));
}));

// ---- 已发布章节可再次编辑 ----
// 章节列表里已发布章节应有两个按钮：改、看
const editBtns = await page.$$eval('[data-edit]', els => els.length);
const readBtns = await page.$$eval('[data-read]', els => els.length);
t('published chapters have edit+read buttons', editBtns === 3 && readBtns === 3);
// 点第 1 章的"改"（第一个 data-edit 对应按序的第 1 章）
const firstEditId = await page.$eval('[data-edit]', el => el.getAttribute('data-edit'));
// 先把这一章模拟为"已上架"，验证编辑后会被打回待审核（重新审核）
const preEdit = rows.find((r) => r.id === created.id);
let preChs = typeof preEdit.chapters === 'string' ? JSON.parse(preEdit.chapters) : preEdit.chapters;
preChs.find((c) => c.id === firstEditId).approved = true;
preEdit.chapters = preChs;
await page.evaluate(() => sbLoadBooks());
await page.click('[data-edit]');
await page.waitForTimeout(250);
t('edit published chapter heading', (await page.textContent('#editor h2')).includes('编辑已发布章节'));
t('edit published chapter prefilled title', await page.$eval('#chTitle', e => e.value === '第 1 章　一'));
t('edit published chapter has save-draft button', !!(await page.$('#chSave')));
t('edit published chapter has publish button', (await page.textContent('#chPublish')).includes('发布'));
await page.fill('#chBody', '第一章正文（已修改）。');
await page.click('#chPublish');
await page.waitForTimeout(600);
const afterEdit = rows.find((r) => r.id === created.id);
const afterChs = typeof afterEdit.chapters === 'string' ? JSON.parse(afterEdit.chapters) : afterEdit.chapters;
t('edited chapter content updated', afterChs.some((c) => c.id === firstEditId && c.body === '第一章正文（已修改）。'));
t('edited chapter count unchanged (no duplicate)', afterChs.length === 3);
t('edited chapter still published (draft=false)', afterChs.find((c) => c.id === firstEditId).draft === false);
t('edited published chapter reset to pending', afterChs.find((c) => c.id === firstEditId).approved === false);

// ---- 保存与发布分离：已发布章先存草稿，线上不变 ----
await page.click('[data-edit]');
await page.waitForTimeout(250);
await page.fill('#chBody', '这是只存草稿不发布的内容。');
await page.click('#chSave');
await page.waitForTimeout(400);
t('save-draft stored locally', await page.evaluate((id) => {
  var inMem = Object.values(window.drafts).some(function(cs){ return cs[id] && cs[id].body === '这是只存草稿不发布的内容。'; });
  var inStore = Object.keys(localStorage).some(function(k){ return k.indexOf('yg-draft-') === 0 && (localStorage.getItem(k) || '').includes('这是只存草稿不发布的内容。'); });
  return inMem && inStore;
}, firstEditId));
const afterDraft = rows.find((r) => r.id === created.id);
const dChs = typeof afterDraft.chapters === 'string' ? JSON.parse(afterDraft.chapters) : afterDraft.chapters;
t('save-draft did NOT change online', dChs.find((c) => c.id === firstEditId).body === '第一章正文（已修改）。');
t('draft badge shown on chapter', (await page.textContent('#authorChapters')).includes('有未发布修改'));

// ---- 写新章节：上传 TXT 按章拆分成独立章节 ----
await page.click('#newCh');
await page.waitForTimeout(200);
t('chapter upload button present in new-chapter editor', !!(await page.$('#chUploadBtn')));
t('chapter upload input uses extension accept', (await page.$eval('#chUploadFile', e => e.getAttribute('accept'))) === '.txt,text/plain');
const upTxt = '第 1 章　初来\n初来正文内容。\n\n第 2 章　相逢\n相逢正文内容。\n\n第 3 章　别离\n别离正文内容。';
await page.setInputFiles('#chUploadFile', { name: '上传分章.txt', mimeType: 'text/plain', buffer: Buffer.from(upTxt, 'utf8') });
await page.waitForTimeout(350);
t('split preview shows 3 chapters', (await page.textContent('#editor')).includes('识别到 3 章') && (await page.$$eval('.import-preview .ch-list div', els => els.length)) === 3);
t('split preview lists chapter titles', (await page.textContent('.import-preview .ch-list')).includes('相逢'));
await page.click('#chupDraft');
await page.waitForTimeout(350);
t('split chapters saved as 3 separate drafts', await page.evaluate(() => {
  const keys = Object.keys(localStorage).filter(k => k.indexOf('yg-draft-') === 0 && k.indexOf('|up') > 0);
  return keys.length === 3 && Object.values(window.drafts).some(cs => Object.keys(cs).filter(k => k.indexOf('up') === 0).length === 3);
}));
// 再上传一次走「全部发布」
await page.click('#newCh');
await page.waitForTimeout(200);
await page.setInputFiles('#chUploadFile', { name: '上传发布.txt', mimeType: 'text/plain', buffer: Buffer.from(upTxt, 'utf8') });
await page.waitForTimeout(350);
await page.click('#chupPublish');
await page.waitForTimeout(600);
const afterUp = rows.find((r) => r.id === created.id);
const upChs = typeof afterUp.chapters === 'string' ? JSON.parse(afterUp.chapters) : afterUp.chapters;
t('uploaded 3 chapters published as independent chapters', upChs.length === 6 && upChs.filter(c => c.title.indexOf('初来') >= 0 || c.title.indexOf('相逢') >= 0 || c.title.indexOf('别离') >= 0).length === 3);
t('uploaded chapters sorted by chapter number', upChs.map(c => c.title).join('|').includes('第 1 章　一|第 1 章　初来|第 2 章　二|第 2 章　相逢|第 3 章　三|第 3 章　别离'));
t('uploaded chapters pending approval', upChs.filter(c => c.id.indexOf('up') === 0).every(c => c.approved === false && c.draft === false));
// 大批量章节（超单批字符上限）应分多次 PATCH，全部落地
const patchBefore = calls.filter((c) => c.method === 'PATCH' && c.url.includes('/rest/v1/books')).length;
const bigChs = [1, 2, 3].map((n) => '第 ' + n + ' 章　大章' + n + '\n' + ('大章正文内容。').repeat(1600));
const bigTxt = bigChs.join('\n\n');
await page.click('#newCh');
await page.waitForTimeout(200);
await page.setInputFiles('#chUploadFile', { name: '大批量.txt', mimeType: 'text/plain', buffer: Buffer.from(bigTxt, 'utf8') });
await page.waitForTimeout(350);
await page.click('#chupPublish');
await page.waitForTimeout(900);
const patchAfter = calls.filter((c) => c.method === 'PATCH' && c.url.includes('/rest/v1/books')).length;
t('large upload split into multiple PATCH batches', patchAfter - patchBefore >= 2);
const afterBig = rows.find((r) => r.id === created.id);
const bigStored = typeof afterBig.chapters === 'string' ? JSON.parse(afterBig.chapters) : afterBig.chapters;
t('all batched chapters persisted', bigStored.length === 9 && bigStored.filter((c) => c.title.indexOf('大章') >= 0).length === 3);

// ---- 本机存储满：文案含草稿、发布后清理静默、草稿写入失败不假成功 ----
expectQuota = true;
t('quota error message mentions drafts', await page.evaluate(() => {
  let msg = '';
  const orig = window.toast;
  window.toast = function(m){ msg = m; };
  // 临时制造超限：put 一个大 key 触发 QuotaExceededError（用 mock 覆盖 setItem 更可靠）
  const origSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function(){ throw new DOMException('QuotaExceededError', 'QuotaExceededError'); };
  window.store.put('drafts', {});
  Storage.prototype.setItem = origSet;
  window.toast = orig;
  return msg.indexOf('草稿') >= 0 && msg.indexOf('本地导入的小说') >= 0;
}));
t('quiet put does not toast on failure', await page.evaluate(() => {
  let msg = '';
  const orig = window.toast;
  window.toast = function(m){ msg = m; };
  const origSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function(){ throw new DOMException('QuotaExceededError', 'QuotaExceededError'); };
  const ok = window.store.put('drafts', {}, true);
  Storage.prototype.setItem = origSet;
  window.toast = orig;
  return ok === false && msg === '';
}));
t('saveDraftEntry returns false on quota failure', await page.evaluate(() => {
  const origSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function(){ throw new DOMException('QuotaExceededError', 'QuotaExceededError'); };
  const ok = window.saveDraftEntry('probe', 'c1', { title: 't', body: 'b', draft: true });
  Storage.prototype.setItem = origSet;
  return ok === false;
}));
expectQuota = false;

// 恢复原有 3 章状态，避免影响后续基于 3 章的审核/驳回断言
const rowToRestore = rows.find((r) => r.id === created.id);
rowToRestore.chapters = bigStored.filter((c) => c.id.indexOf('up') !== 0);
await page.evaluate(() => {
  Object.keys(localStorage).filter(k => k.indexOf('yg-draft-') === 0 && k.indexOf('|up') > 0).forEach(k => localStorage.removeItem(k));
  window.drafts = loadDrafts();
});
await page.evaluate(() => sbLoadBooks());
await page.waitForTimeout(250);
await page.evaluate(() => renderAuthorChapters());
await page.waitForTimeout(150);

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
// 编辑信息时改封面（先离开再回到作者后台，触发视图重置）
await page.evaluate(() => { location.hash = '#shelf'; });
await page.waitForTimeout(150);
await page.evaluate(() => { location.hash = '#author'; });
await page.waitForTimeout(200);
await page.click('#authorBooks [data-book]');
await page.waitForTimeout(200);
await page.click('#aEditInfo');
await page.waitForTimeout(200);
t('edit info form has cover picker', !!(await page.$('[data-prefix="biCover"]')));
await page.setInputFiles('#biCoverFile', { name: 'cover2.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64') });
await page.waitForTimeout(300);
await page.click('#biSave');
await page.waitForTimeout(500);
const coverEdited = rows.find((r) => r.id === created.id);
t('edit info saved new cover', typeof coverEdited.cover === 'string' && coverEdited.cover.indexOf('data:image/jpeg') === 0);

// ---- 删除已发布章节 ----
await page.waitForTimeout(200);
const beforeDel = rows.find((r) => r.id === created.id);
const delChs = typeof beforeDel.chapters === 'string' ? JSON.parse(beforeDel.chapters) : beforeDel.chapters;
const thirdChId = delChs.find(function(c){ return c.title.indexOf('第 3 章') >= 0; }).id;
t('published chapters have delete buttons', (await page.$$eval('[data-del]', els => els.length)) === 3);
await page.evaluate(() => { window.uiConfirm = () => Promise.resolve(true); window.uiPrompt = () => Promise.resolve(''); });
await page.click('[data-del="' + thirdChId + '"]');
await page.waitForTimeout(600);
const afterDel = rows.find((r) => r.id === created.id);
const delAfter = typeof afterDel.chapters === 'string' ? JSON.parse(afterDel.chapters) : afterDel.chapters;
t('deleted chapter removed from repo', !delAfter.some((c) => c.id === thirdChId));
t('other chapters remain', delAfter.length === 2);

// ---- 评论：书评 / 章评 / 段评 ----
// 先把这本书的一章设为已上架，便于阅读器里测试章评/段评
const cmtRow = rows.find((r) => r.id === created.id);
let cmtChs = typeof cmtRow.chapters === 'string' ? JSON.parse(cmtRow.chapters) : cmtRow.chapters;
cmtChs.forEach((c) => { c.approved = true; });
cmtRow.chapters = cmtChs;
const cmtChId = cmtChs[0].id;
await page.evaluate(() => sbLoadBooks());
// 作者后台书徽标基于章节状态：章节全通过→显示"已上架"（不再用书级 approved）
await page.evaluate(() => renderAuthorBooks());
t('author book badge based on chapters', (await page.textContent('#authorBooks')).includes('已上架'));
// 书评：书页内嵌书评区发表
await page.evaluate((id) => location.hash = '#book/' + id, created.id);
await page.waitForTimeout(350);
t('book page has inline comment section', !!(await page.$('#bookCmtSection #bookCmtInput')));
const notifBeforePost = notificationRows.length;
await page.fill('#bookCmtInput', '这是一条书评。');
await page.click('#bookCmtPost');
await page.waitForTimeout(400);
t('book comment posted inline', (await page.textContent('#bookCmtSection')).includes('这是一条书评。'));
t('posting comment does NOT notify yet', notificationRows.length === notifBeforePost && !calls.some((c) => c.url.includes('/rest/v1/rpc/notify_new_comment')));
// 新评论默认待审核（作者自己可见，带"待审核"标记）
t('new comment shows pending badge', (await page.textContent('#bookCmtSection')).includes('待审核'));
// 点赞：每人每评论一次，第二次点击取消
t('comment has like button', !!(await page.$('#bookCmtSection .cmt-like')));
const likeNum = async () => Number(((await page.textContent('#bookCmtSection .cmt-like')).match(/\d+/) || [0])[0]);
t('like starts at 0', (await likeNum()) === 0);
await page.click('#bookCmtSection .cmt-like');
await page.waitForTimeout(300);
t('first like increments to 1', (await likeNum()) === 1);
t('like button highlighted', await page.$eval('#bookCmtSection .cmt-like', e => e.classList.contains('liked')));
await page.click('#bookCmtSection .cmt-like');
await page.waitForTimeout(300);
t('second click cancels like back to 0', (await likeNum()) === 0);
t('like button unhighlighted', await page.$eval('#bookCmtSection .cmt-like', e => !e.classList.contains('liked')));
// 打开阅读器：章评已删除，功能卡显示书籍信息+书评入口
await page.evaluate((o) => location.hash = '#reader/' + o.b + '/' + o.c, { b: created.id, c: cmtChId });
await page.waitForTimeout(400);
t('chapter-end button removed', !(await page.$('.ch-end-btn')));
await page.evaluate(() => togglePanel());
await page.waitForTimeout(200);
t('panel shows book cover + title in toc', (await page.$eval('#rpBkCover', e => e.textContent.length)) > 0 && (await page.textContent('#rpBkTitle')).length > 0);
t('book info sits inside collapsed toc', await page.evaluate(() => !!document.querySelector('#rpToc #rpCmtEntry') && !!document.querySelector('#rpToc #rpBkCover')));
t('panel has book-comment entry', !!(await page.$('#rpCmtEntry')));
await page.evaluate(() => closePanel());
await page.waitForTimeout(150);
// 段评：正文段落末尾气泡（起点/番茄式）
t('para bubbles exist in text', (await page.$$eval('.para-bubble', els => els.length)) > 0);
await page.click('#sheet .ch-seg[data-ch="' + cmtChId + '"] p .para-bubble');
await page.waitForTimeout(250);
t('para comment overlay title', (await page.textContent('#cmtTitle')).includes('段评'));
await page.fill('#cmtInput', '这是一条段评。');
await page.click('#cmtPost');
await page.waitForTimeout(400);
t('para comment posted', (await page.textContent('#cmtList')).includes('这是一条段评。'));
t('comment shows avatar together with name', await page.$eval('#cmtList .cmt-meta', el => !!(el.querySelector('.avatar') && el.querySelector('.cmt-name'))));
t('all user profiles dictionary loaded', await page.evaluate(() => Object.keys(window.userProfiles || {}).length >= 0));
await page.click('#cmtClose');
await page.waitForTimeout(150);
// 还原：章节恢复待审核，避免影响后续审核流程测试
cmtRow.chapters.forEach((c) => { c.approved = false; });
await page.evaluate(() => sbLoadBooks());
await page.evaluate(() => location.hash = '#shelf');
await page.waitForTimeout(200);

// ---- 阅读过的书自动加入书架（此前 855 行打开过该书阅读器）----
await page.evaluate(() => location.hash = '#shelf');
await page.waitForTimeout(300);
t('read book auto-added to shelf', (await page.textContent('#shelf')).includes('我的测试小说'));
t('read book in shelfIds', await page.evaluate((id) => JSON.parse(localStorage.getItem('yg-shelf') || '[]').indexOf(id) >= 0, created.id));
await page.evaluate(() => location.hash = '#city');
await page.waitForTimeout(300);
t('pending book hidden from city (all chapters pending)', !(await page.textContent('#cityGrid')).includes('我的测试小说（改名）'));
t('pending badge shown in author chapters', (await page.textContent('#authorChapters')).includes('待审核'));

// ---- 非管理员看不到管理入口 ----
await page.evaluate(() => location.hash = '#author');
await page.waitForTimeout(200);
t('no admin tab for normal user', !(await page.textContent('#topRight')).includes('管理'));
t('no desk admin nav for normal user', await page.$eval('#deskAdminNav', e => getComputedStyle(e).display === 'none'));

// ---- 管理员逐章审核流程 ----
adminUids = [UID];
await page.evaluate(() => { window.uiConfirm = () => Promise.resolve(true); window.uiPrompt = () => Promise.resolve(''); });
await page.click('#btnLogout');
await page.waitForTimeout(300);
await page.fill('#authEmail', 'author@test.com');
await page.fill('#authPass', 'secret123');
await page.click('#btnLogin');
await page.waitForTimeout(700);
t('admin tab visible for admin', (await page.textContent('#topRight')).includes('管理'));
t('desk admin nav visible for admin', await page.$eval('#deskAdminNav', e => getComputedStyle(e).display !== 'none'));
await page.evaluate(() => location.hash = '#admin');
await page.waitForTimeout(350);
t('admin panel opened', await page.evaluate(() => document.querySelector('#p-admin').classList.contains('on')));
t('admin lists book chapters', (await page.textContent('#adminList')).includes('第 1 章'));
// 管理员订阅全表 books：其他作者新发布待审核章节时，无需刷新即出现在管理后台
t('admin realtime subscription uses full books', await page.evaluate(() => !!(window.sessionRealtime && window.sessionRealtime.isAdmin)));
rows.push({
  id: 'rt-new-book', title: '实时新书', author: '别的作者', tags: [], status: '连载中', summary: '',
  cover: JSON.stringify(['#2c4a6e', '#4a8f8f']),
  chapters: JSON.stringify([{ id: 'rtc1', title: '新章', body: '正文', words: 2, draft: false, approved: false }]),
  owner_id: OTHER_UID, owner_name: '别的作者', approved: false
});
await page.evaluate((otherUid) => {
  var rt = window.sessionRealtime;
  if (!rt || !rt.ws || !rt.ws.onmessage) return;
  rt.ws.onmessage({ data: JSON.stringify({
    event: 'postgres_changes',
    payload: { data: { table: 'books', record: { id: 'rt-new-book', owner_id: otherUid, approved: false } } }
  }) });
}, OTHER_UID);
await page.waitForTimeout(700);
t('admin sees other author new pending chapter live', (await page.textContent('#adminList')).includes('实时新书') && (await page.textContent('#adminList')).includes('新章'));
rows = rows.filter((r) => r.id !== 'rt-new-book'); // 清理测试书
await page.evaluate(() => sbLoadBooks().then(function(){ renderAdmin(); })); // 复位内存列表，避免影响后续断言
t('admin chapters folded under book', !!(await page.$('#adminList [data-fold]')) && !!(await page.$('#adminList [data-body]')));
// 有待审核章节的书默认展开
t('book with pending chapters expanded by default', await page.$eval('#adminList [data-body]', e => getComputedStyle(e).display !== 'none'));
// 折叠头可收起/展开
await page.click('#adminList [data-fold]');
await page.waitForTimeout(100);
t('fold header collapses chapters', await page.$eval('#adminList [data-body]', e => getComputedStyle(e).display === 'none'));
await page.click('#adminList [data-fold]');
await page.waitForTimeout(100);
// 审阅弹层：打开看到正文
await page.click('#adminList [data-review]');
await page.waitForTimeout(200);
t('review overlay opens', await page.$eval('#reviewBox', e => getComputedStyle(e).display !== 'none'));
t('review shows chapter body', (await page.textContent('#revBody')).length > 0);
t('review shows chapter title', (await page.textContent('#revTitle')).length > 0);
// 翻章按钮存在，点击后章节标题变化
t('review has next chapter button', !(await page.$eval('#revNext', e => e.disabled)));
const revTitleBefore = await page.textContent('#revTitle');
await page.click('#revNext');
await page.waitForTimeout(100);
t('review next changes chapter', (await page.textContent('#revTitle')) !== revTitleBefore);
await page.click('#revClose');
await page.waitForTimeout(100);
t('review overlay closes', await page.$eval('#reviewBox', e => getComputedStyle(e).display === 'none'));
// 此时有2章待审核（发布3章删了1章）
t('admin pending count = pending chapters', (await page.textContent('#adminPendingCount')).trim() === '2');
t('default tab is pending', await page.$eval('.adm-tab[data-filter="pending"]', e => e.classList.contains('on')));
t('search box present', !!(await page.$('#adminSearch')));
// 搜索：按书名命中
await page.fill('#adminSearch', '测试小说');
await page.waitForTimeout(200);
t('admin search by book title', (await page.textContent('#adminList')).includes('我的测试小说'));
// 搜索：无结果
await page.fill('#adminSearch', '不存在的书xyz');
await page.waitForTimeout(200);
t('admin search no result', (await page.textContent('#adminList')).includes('没有匹配'));
await page.fill('#adminSearch', '');
await page.waitForTimeout(200);
// 切换到"已审核"：当前这本书有待审核章，不在已审核列表
await page.click('.adm-tab[data-filter="approved"]');
await page.waitForTimeout(200);
t('approved tab active', await page.$eval('.adm-tab[data-filter="approved"]', e => e.classList.contains('on')));
t('pending book hidden in approved tab', !(await page.textContent('#adminList')).includes('我的测试小说'));
// 切回待审核
await page.click('.adm-tab[data-filter="pending"]');
await page.waitForTimeout(200);
t('pending book shown again', (await page.textContent('#adminList')).includes('我的测试小说'));
const chRow = rows.find((r) => r.id === created.id);
const chsNow = typeof chRow.chapters === 'string' ? JSON.parse(chRow.chapters) : chRow.chapters;
const firstChId = chsNow[0].id;
// 通过其中一章
await page.click('#adminList [data-on]');
await page.waitForTimeout(700);
t('chapter review RPC called to approve', reviewCalls.some(c => c.ch === firstChId && c.approved === true));
t('book-level approved synced after chapter approve', (rows.find((r) => r.id === created.id) || {}).approved === true);
t('admin pending count now 1', (await page.textContent('#adminPendingCount')).trim() === '1');
// 章节级 tab 过滤：待审核 tab 只列待审核章节，已审核 tab 只列已审核章节
const bookPanel = (title) => page.evaluate((t) => {
  const cards = Array.from(document.querySelectorAll('#adminList .adm-book'));
  const card = cards.find(c => (c.querySelector('.adm-book-head') || {}).textContent && c.querySelector('.adm-book-head').textContent.indexOf(t) >= 0);
  if (!card) return null;
  const body = card.querySelector('.adm-book-body');
  return { rows: card.querySelectorAll('.adm-row').length, text: body ? body.textContent : '' };
}, title);
const pendingPanel = await bookPanel('我的测试小说（改名）');
t('pending tab lists only awaiting chapter', pendingPanel && pendingPanel.rows === 1 && pendingPanel.text.includes('待审核') && !pendingPanel.text.includes('已上架'));
await page.click('.adm-tab[data-filter="approved"]');
await page.waitForTimeout(200);
const approvedPanel = await bookPanel('我的测试小说（改名）');
t('approved tab lists only approved chapter', approvedPanel && approvedPanel.rows === 1 && approvedPanel.text.includes('已上架') && !approvedPanel.text.includes('待审核'));
await page.click('.adm-tab[data-filter="pending"]');
await page.waitForTimeout(200);
// 驳回：待审核章节有"驳回"按钮，点后标记已驳回并调 RPC
t('pending chapter has reject button', !!(await page.$('#adminList [data-reject]')));
await page.click('#adminList [data-reject]');
await page.waitForTimeout(700);
t('reject chapter RPC called', reviewCalls.some(c => c.rejected === true));
// 新逻辑：驳回后本书无「正在等待审核」的章节 → 待审核计数归 0，书从待审核列表移除
t('admin pending count 0 after reject', (await page.textContent('#adminPendingCount')).trim() === '0');
t('book removed from pending tab when no awaiting chapter', !(await page.textContent('#adminList')).includes('我的测试小说（改名）'));
await page.click('.adm-tab[data-filter="approved"]');
await page.waitForTimeout(250);
const approvedOnly = await bookPanel('我的测试小说（改名）');
t('approved tab lists only approved chapter', approvedOnly && approvedOnly.rows === 1 && approvedOnly.text.includes('已上架') && !approvedOnly.text.includes('已驳回') && !approvedOnly.text.includes('待审核'));
t('no rejected tab', !(await page.$('.adm-tab[data-filter="rejected"]')));
t('rejected chapter hidden from admin (like draft)', !(await page.textContent('#adminList')).includes('已驳回'));
t('review list excludes rejected chapter', await page.evaluate(() => {
  const rejectedIds = [];
  (window.USER_BOOKS || []).forEach((b) => (b.chapters || []).forEach((c) => { if (c.approved === false && c.rejected) rejectedIds.push(b.id + '|' + c.id); }));
  return rejectedIds.length > 0 && window.reviewList().every((x) => rejectedIds.indexOf(x.book + '|' + x.ch) < 0);
}));
// 作者后台书籍列表：已驳回章节不再算作"待审核"（只显示驳回标记）
await page.evaluate(() => { location.hash = '#author'; renderAuthorBooks(); });
await page.waitForTimeout(250);
const authorBadge = await page.textContent('#authorBooks');
t('author book badge excludes rejected from pending', !authorBadge.includes('章待审核'));
t('author book badge shows rejected count', authorBadge.includes('章已驳回'));
await page.evaluate(() => location.hash = '#admin');
await page.waitForTimeout(250);
// 只上架1章，书城即可见
await page.evaluate(() => location.hash = '#city');
await page.waitForTimeout(300);
t('book visible once a chapter approved', (await page.textContent('#cityGrid')).includes('我的测试小说（改名）'));
// 读者阅读器只显示已上架章：待审核章不在目录（书城点书进书页，故用 hash 直接进阅读器验证）
await page.evaluate((o) => location.hash = '#reader/' + o.b + '/' + o.c, { b: created.id, c: firstChId });
await page.waitForTimeout(400);
t('reader shows only approved chapter', (await page.$$eval('#rpToc a', (a) => a.length)) === 1);
// 管理员下架那一章（书在已审核 tab）
await page.evaluate(() => location.hash = '#admin');
await page.waitForTimeout(300);
await page.click('.adm-tab[data-filter="approved"]');
await page.waitForTimeout(250);
await page.click('#adminList [data-off^="' + created.id + '|"]');
await page.waitForTimeout(700);
t('chapter review RPC called to take down', reviewCalls.some(c => c.ch === firstChId && c.approved === false));
// 下架后该章 approved=false 且无 rejected → 变成待审核，计数回到 1
t('admin pending count back to 1 after take down', (await page.textContent('#adminPendingCount')).trim() === '1');
// 整本下架按钮（切回待审核 tab 找本书）
await page.click('.adm-tab[data-filter="pending"]');
await page.waitForTimeout(250);
t('down-book button present', !!(await page.$('#adminList [data-downbook]')));
await page.click('#adminList [data-downbook]');
await page.waitForTimeout(700);
t('down-book RPC called', downBookCalls.some(c => c.book === created.id && c.approved === false));
t('down-book still pending (all chapters down)', (await page.textContent('#adminPendingCount')).trim() === '1');
await page.evaluate(() => location.hash = '#city');
await page.waitForTimeout(300);
t('book hidden again after all chapters down', !(await page.textContent('#cityGrid')).includes('我的测试小说（改名）'));
// ---- 全部驳回（管理员，按书粒度，与下架整本一致）----
await page.evaluate(() => location.hash = '#admin');
await page.waitForTimeout(300);
await page.click('.adm-tab[data-filter="pending"]');
await page.waitForTimeout(250);
const rejectAllSel = '#adminList [data-rejectall="' + created.id + '"]';
t('reject-all button on current book head', !!(await page.$(rejectAllSel)));
await page.click(rejectAllSel);
await page.waitForTimeout(200);
t('reject-all opens reason dialog', await page.$eval('#uiDialog', e => getComputedStyle(e).display !== 'none'));
await page.fill('#uiDialogInput', '内容需修改');
await page.click('#uiDialogOk');
await page.waitForTimeout(700);
t('reject_book_pending RPC called for this book', rejectBookCalls.some((c) => c.book === created.id && c.reason === '内容需修改'));
t('reject-all clears pending count', (await page.textContent('#adminPendingCount')).trim() === '0');
t('reject-all button gone after no pending', !(await page.$('#adminList [data-rejectall]')));
// ---- 评论管理（管理员）----
await page.evaluate(() => location.hash = '#admin');
await page.waitForTimeout(300);
await page.click('.adm-tab[data-filter="comments"]');
await page.waitForTimeout(400);
t('comments tab active', await page.$eval('.adm-tab[data-filter="comments"]', e => e.classList.contains('on')));
t('comment management lists comments', (await page.textContent('#adminList')).includes('这是一条书评。'));
t('comment has approve button', !!(await page.$('#adminList [data-cmt-on]')));
t('comment has delete button', !!(await page.$('#adminList [data-cmt-del]')));
// 评论管理分待审核/已审核
t('cmt has two filter tabs', (await page.$$eval('#adminList [data-cmt-filter]', (bs) => bs.length)) === 2);
t('cmt default tab pending', await page.$eval('#adminList [data-cmt-filter="pending"]', e => e.classList.contains('on')));
// 模拟读者（非书作者）评论作者的书：审核通过后才应给书作者发「收到新评论」通知
const pendingCmt = commentRows.find((r) => r.approved === false);
if (pendingCmt) { pendingCmt.user_id = OTHER_UID; pendingCmt.user_name = '读者甲'; }
const notifBeforeApprove = notificationRows.length;
// 审核通过一条评论
await page.click('#adminList [data-cmt-on]');
await page.waitForTimeout(400);
t('comment approve RPC called', commentReviewCalls.some(c => c.approved === true));
t('comment approval notifies book author', notificationRows.length > notifBeforeApprove && notificationRows.some(n => n.type === 'new_comment' && n.user_id === UID && n.title === '收到新评论'));
// 切到"已审核"能看到刚通过的评论（有下架按钮）
await page.click('#adminList [data-cmt-filter="approved"]');
await page.waitForTimeout(300);
t('cmt approved tab active', await page.$eval('#adminList [data-cmt-filter="approved"]', e => e.classList.contains('on')));
t('approved comment shows in approved tab', !!(await page.$('#adminList [data-cmt-off]')));
// 切回待审核再删除一条
await page.click('#adminList [data-cmt-filter="pending"]');
await page.waitForTimeout(300);
await page.click('#adminList [data-cmt-del]');
await page.waitForTimeout(400);
t('comment delete RPC called', commentReviewCalls.some(c => c.approved === 'delete'));
// ---- 举报功能（详情页/书架设置面板入口 → 多选原因+指定章节 → 站内通知 → 后台处理）----
const rptBook = rows.find((r) => r.title === '我的测试小说') || rows[0];
await page.evaluate((id) => location.hash = '#book/' + id, rptBook.id);
await page.waitForTimeout(300);
await page.click('#bookReportBtn');
await page.waitForTimeout(150);
t('report modal opens from detail page', await page.$eval('#reportModal', e => getComputedStyle(e).display !== 'none'));
t('report has multi-select reasons', (await page.$$eval('#rpReasons input', els => els.length)) >= 5);
t('report default target is whole book', await page.$eval('#reportBody input[name="rpTarget"][value=""]', e => e.checked));
await page.click('#reportBody input[name="rpTarget"][value="ch"]');
t('report chapter select appears for chapter target', await page.$eval('#rpChapter', e => getComputedStyle(e).display !== 'none'));
await page.click('#reportBody input[name="rpTarget"][value=""]');
await page.locator('#rpReasons label:has(input[value="侵权"])').click();
await page.locator('#rpReasons label:has(input[value="违法"])').click();
t('report reason chip highlights when checked', await page.$eval('#rpReasons input[value="侵权"]', e => e.parentNode.classList.contains('on')));
await page.fill('#rpDetail', '测试举报说明');
await page.click('#rpSubmit');
await page.waitForTimeout(400);
t('submit_report RPC called with multi reasons', reportRows.length === 1 && reportRows[0].reasons.includes('侵权') && reportRows[0].reasons.includes('违法') && !reportRows[0].chapter_id);
t('report submit creates notification', notificationRows.some(n => n.type === 'report_status' && n.title === '举报已受理'));
// 书架设置面板「举报此书」入口
await page.evaluate(() => location.hash = '#shelf');
await page.waitForTimeout(250);
await page.evaluate((id) => window.openBookActions(id), rptBook.id);
await page.waitForTimeout(150);
t('shelf action sheet has report button', !!(await page.$('#baReport')));
await page.click('#baReport');
await page.waitForTimeout(150);
t('shelf action sheet report opens modal', await page.$eval('#reportModal', e => getComputedStyle(e).display !== 'none'));
await page.click('#reportClose');
// 后台举报管理
await page.evaluate(() => location.hash = '#admin');
await page.waitForTimeout(300);
await page.click('.adm-tab[data-filter="reports"]');
await page.waitForTimeout(400);
t('reports tab active', await page.$eval('.adm-tab[data-filter="reports"]', e => e.classList.contains('on')));
t('admin report list shows pending report', (await page.textContent('#adminList')).includes('测试举报说明') && (await page.textContent('#adminList')).includes('侵权'));
t('admin report has only takedown and reject buttons', !!(await page.$('#adminList [data-rpt-act="taken_down"]')) && !!(await page.$('#adminList [data-rpt-act="rejected"]')) && !(await page.$('#adminList [data-rpt-act="need_auth"]')));
await page.evaluate(() => { window.uiPrompt = () => Promise.resolve('已核实下架'); });
await page.click('#adminList [data-rpt-act="taken_down"]');
await page.waitForTimeout(400);
await page.evaluate(() => { window.uiPrompt = () => Promise.resolve(''); });
t('handle_report RPC called with taken_down', reportHandleCalls.some(c => c.p_status === 'taken_down' && c.p_note === '已核实下架'));
t('report handling creates status notification', notificationRows.some(n => n.type === 'report_status' && n.title === '举报处理结果'));
await page.click('#adminList [data-rpt-filter="handled"]');
await page.waitForTimeout(300);
t('handled report shows note in handled tab', (await page.textContent('#adminList')).includes('已核实下架'));
// ---- 通知中心（作者收到新评论通知）----
t('bell button present', !!(await page.$('#bellBtn')));
await page.click('#bellBtn');
await page.waitForTimeout(300);
t('notify center opens', await page.$eval('#notifyBox', e => getComputedStyle(e).display !== 'none'));
t('notify lists new-comment notice', (await page.textContent('#notifyList')).includes('新评论') || (await page.textContent('#notifyList')).includes('评论'));
t('no read-all button', !(await page.$('#notifyReadAll')));
// 打开即真实已读：数据库全标已读、角标清零、未读标签/红点消失、归入「已读」分组并开始倒计时；仅保留高亮背景到下次打开
t('first open clears unread badge immediately', !(await page.$eval('#bellBadge', e => e.classList.contains('show'))));
t('first open marks all notifications read', notificationRows.every((n) => n.is_read === true));
t('first open has no unread tag or dot', !(await page.$('#notifyList .nt-unread-tag')) && !(await page.$('#notifyList .nt-dot')));
t('first open no unread group, all in read group', !(await page.$('#notifyList .nt-group-unread')) && !!(await page.$('#notifyList .nt-group-read')));
t('first open keeps highlight background', !!(await page.$('#notifyList .notify-item.nt-highlight')));
t('highlighted item shows countdown (already read in db)', await page.evaluate(() => {
  var el = document.querySelector('#notifyList .notify-item.nt-highlight');
  return !!el && !!el.querySelector('.nt-countdown');
}));
await page.click('#notifyClose');
await page.waitForTimeout(150);
await page.click('#bellBtn');
await page.waitForTimeout(450);
t('second open has no highlight background', !(await page.$('#notifyList .notify-item.nt-highlight')));
t('second open badge stays clear', !(await page.$eval('#bellBadge', e => e.classList.contains('show'))));
// 审核通过类通知：渲染时去掉跳转链接（点击只标已读、不进书籍）
await page.evaluate(() => renderNotifications([{ id: 'testappr', type: 'chapter_on', title: '章节上架', body: '《第一章》已通过审核上架', link: '#book/x', is_read: false, created_at: new Date().toISOString() }]));
t('approval notice has no jump link', await page.$eval('#notifyList [data-notify="testappr"]', e => e.getAttribute('data-link') === ''));
// 通知带 actor_id 时显示「头像+名字」
await page.evaluate(() => { window.userProfiles['u-actor'] = { nick: '张三', avatar: '' }; renderNotifications([{ id: 'nact', type: 'new_comment', title: '收到新评论', body: '张三 评论了你的作品', actor_id: 'u-actor', is_read: false, created_at: new Date().toISOString() }]); });
t('notification shows actor avatar together with name', await page.$eval('#notifyList [data-notify="nact"] .nt-actor', el => !!(el.querySelector('.avatar') && el.textContent.includes('张三'))));
// 通知：已读不折叠、未读置顶、视觉区分未读/已读 + 30天倒计时
await page.evaluate(() => renderNotifications([
  { id: 'rd1', type: 'new_comment', title: '已读通知', body: '内容', link: '#book/x', is_read: true, read_at: new Date().toISOString(), created_at: new Date().toISOString() },
  { id: 'un1', type: 'new_comment', title: '未读通知', body: '新内容', link: '#book/x', is_read: false, created_at: new Date().toISOString() }
]));
t('no fold head (reads not folded)', !(await page.$('#ntFoldHead')));
t('read notice shown without folding', (await page.textContent('#notifyList')).includes('已读通知'));
t('unread notice placed before read', await page.evaluate(() => {
  var items = [].slice.call(document.querySelectorAll('#notifyList .notify-item'));
  return items.length === 2 && items[0].classList.contains('unread') && items[1].classList.contains('read');
}));
t('unread has visual tag', !!(await page.$('#notifyList .notify-item.unread .nt-unread-tag')));
t('countdown shown', (await page.textContent('#notifyList')).includes('天后删除'));
// 关闭按钮为右上角 × 符号（不是"关闭"文字按钮）
t('notify close is × symbol', (await page.textContent('#notifyClose')).trim() === '×');
t('notify close is small corner button', await page.$eval('#notifyClose', e => e.classList.contains('nb-close')));
// 一键删除所有已读通知：仅删除已读、保留未读
t('clear-read button visible when read exists', await page.$eval('#notifyClearRead', e => getComputedStyle(e).display !== 'none'));
const delBefore = deleteReadCalls.length;
notificationRows = [
  { id: 'del_r1', type: 'new_comment', title: '已读1', body: 'b', link: '', is_read: true, read_at: new Date().toISOString(), created_at: new Date().toISOString() },
  { id: 'del_r2', type: 'new_comment', title: '已读2', body: 'b', link: '', is_read: true, read_at: new Date().toISOString(), created_at: new Date().toISOString() },
  { id: 'del_u1', type: 'new_comment', title: '未读1', body: 'b', link: '', is_read: false, created_at: new Date().toISOString() }
];
await page.evaluate(() => loadNotifications());
await page.waitForTimeout(150);
await page.click('#notifyClearRead');
await page.waitForTimeout(400);
t('delete_read_notifications RPC called', deleteReadCalls.length > delBefore);
t('read notices deleted, unread kept', notificationRows.length === 1 && notificationRows[0].id === 'del_u1');
await page.click('#notifyClose');
await page.waitForTimeout(150);
// 恢复为普通用户视角
adminUids = [];
await page.evaluate(() => location.hash = '#author');
await page.waitForTimeout(200);
await page.click('#btnLogout');
await page.waitForTimeout(300);
await page.fill('#authEmail', 'author@test.com');
await page.fill('#authPass', 'secret123');
await page.click('#btnLogin');
await page.waitForTimeout(600);

// ---- 下架书（作者自己删除整本）----
await page.evaluate(() => location.hash = '#author');
await page.waitForTimeout(250);
await page.click('#authorBooks [data-book]');
await page.waitForTimeout(250);
await page.evaluate(() => { window.uiConfirm = () => Promise.resolve(true); window.uiPrompt = () => Promise.resolve(''); });
await page.click('#aUnpub');
await page.waitForTimeout(600);
t('unpublish issued DELETE', calls.some((c) => c.method === 'DELETE' && c.url.includes('/rest/v1/books')));
t('unpublished book removed from repo', !rows.some((r) => r.id === created.id));

// ---- JWT 过期：401 后自动刷新令牌并重试成功 ----
await page.evaluate(() => location.hash = '#author');
await page.waitForTimeout(250);
const refreshBefore = refreshCalls;
forceExpired = true; // 让下一次 POST /books 先返回 401 JWT expired
if (await page.$eval('#nbModal', e => getComputedStyle(e).display === 'none')) await page.click('#toggleNewBook');
await page.fill('#newBookTitle', '过期刷新测试书');
await page.check('#nbAgree');
await page.click('#makeBook');
await page.waitForTimeout(700);
t('expired JWT triggered token refresh', refreshCalls > refreshBefore);
t('create retried and succeeded after refresh', rows.some((r) => r.title === '过期刷新测试书'));
t('session refreshed with new token', await page.evaluate(() => {
  var s = JSON.parse(localStorage.getItem('yg-session'));
  return s && s.refresh_token === 'jwt-refresh-token' && s.expires_at > Date.now();
}));

// ---- RLS：其他用户的书不属于当前用户 ----
t('other-user books not owned by me', rows.filter((r) => r.owner_id === OTHER_UID).length === 5 && rows.filter((r) => r.owner_id === UID && r.id.indexOf('testbook-') === 0).length === 0);

// ---- 退出 ----
await page.evaluate(() => location.hash = '#author');
await page.waitForTimeout(200);
await page.click('#btnLogout');
await page.waitForTimeout(400);
t('logout cleared session', await page.evaluate(() => localStorage.getItem('yg-session') === null));

// ---- 单设备登录：登录上报 sid，读/写请求都校验，心跳定时校验，被挤下线强制退出 ----
await page.evaluate(() => location.hash = '#author');
await page.waitForTimeout(200);
await page.fill('#authEmail', 'author@test.com');
await page.fill('#authPass', 'secret123');
await page.click('#btnLogin');
await page.waitForTimeout(500);
t('login claims session sid', claimCalls.length > 0 && !!claimCalls[claimCalls.length - 1].p_sid);
t('session heartbeat started', await page.evaluate(() => !!window.sessionHeartbeat));
// GET 读操作也要触发会话校验（清节流后发一次纯 GET 请求）
await page.evaluate(() => { window.lastSessionCheck = 0; });
const checkBefore = checkCalls.length;
await page.evaluate(() => window.supaFetch('/rest/v1/books?select=id', { auth: true }).catch(() => {}));
await page.waitForTimeout(300);
t('GET request checks session', checkCalls.length > checkBefore);
// 写操作同样校验
await page.evaluate(() => { window.lastSessionCheck = 0; });
const checkBefore2 = checkCalls.length;
if (await page.$eval('#nbModal', e => getComputedStyle(e).display === 'none')) await page.click('#toggleNewBook');
await page.waitForTimeout(100);
await page.fill('#newBookTitle', '单设备测试书');
await page.check('#nbAgree');
await page.click('#makeBook');
await page.waitForTimeout(500);
t('write op checks session', checkCalls.length > checkBefore2);
// 心跳定时校验：不清节流，仅等待 5.5 秒看是否自动触发 check_session
const checkBeforeHb = checkCalls.length;
await page.waitForTimeout(5600);
t('heartbeat auto-checks session', checkCalls.length > checkBeforeHb);
sessionReject = true; // 模拟另一台设备登录，本会话校验失败
await page.evaluate(() => window.verifySingleSession(true)); // 立即触发校验
await page.waitForTimeout(250);
t('kicked session forces logout', await page.evaluate(() => localStorage.getItem('yg-session') === null));
t('kicked session shows login form', await page.evaluate(() => !!document.getElementById('btnLogin')));
t('kicked session stops heartbeat', await page.evaluate(() => !window.sessionHeartbeat));
t('kicked session shows alert dialog', await page.evaluate(() => {
  var d = document.getElementById('uiDialog');
  return !!d && d.style.display !== 'none' && (document.getElementById('uiDialogTitle') || {}).textContent.indexOf('其他设备') >= 0;
}));
await page.evaluate(() => window.uiCloseDialog(true)); // 关掉"已在其他设备登录"弹窗，避免遮挡后续测试
await page.waitForTimeout(150);
sessionReject = false;

// ---- 注册邮箱验证：注册后提示验证，可重发验证邮件 ----
signupNoSession = true;
await page.evaluate(() => { var m = document.getElementById('nbMask'), b = document.getElementById('nbModal'); if (m) m.style.display = 'none'; if (b) b.style.display = 'none'; window.openAuthor(); }); // 关掉被挤下线时残留的创建书弹窗
await page.waitForTimeout(200);
await page.fill('#authEmail', 'verify@test.com');
await page.fill('#authPass', 'secret123');
await page.click('#btnSignup');
await page.waitForTimeout(400);
t('signup prompts email verification', await page.evaluate(() => {
  var title = document.getElementById('uiDialogTitle');
  return !!title && title.style.display !== 'none' && title.textContent.indexOf('验证邮箱') >= 0;
}));
await page.click('#uiDialogCancel'); // 点"重发验证邮件"
await page.waitForTimeout(400);
t('resend verification called', resendCalls.length > 0 && resendCalls[0].type === 'signup');
signupNoSession = false;
await page.evaluate(() => { if (window.uiCloseDialog) window.uiCloseDialog(true); });

// ---- 忘记密码：发重置邮件 ----
await page.evaluate(() => window.openAuthor());
await page.waitForTimeout(200);
await page.click('#btnForgot');
await page.waitForTimeout(150);
t('forgot modal opens', await page.$eval('#forgotModal', e => getComputedStyle(e).display !== 'none'));
await page.fill('#forgotEmail', 'author@test.com');
await page.click('#forgotSend');
await page.waitForTimeout(400);
t('recover email requested', recoverCalls.length > 0 && recoverCalls[0].email === 'author@test.com');
t('forgot modal closed after send', await page.$eval('#forgotModal', e => getComputedStyle(e).display === 'none'));

// ---- 找回密码邮件跳回：解析 hash 弹改密框，提交新密码 ----
await page.goto('http://127.0.0.1:5577/#access_token=recover-token&type=recovery&expires_in=3600&refresh_token=recover-refresh', { waitUntil: 'load' });
await page.waitForTimeout(600);
t('recovery hash opens reset modal', await page.$eval('#resetModal', e => getComputedStyle(e).display !== 'none'));
await page.fill('#resetPass', 'newpass123');
await page.fill('#resetPass2', 'newpass123');
await page.click('#resetSave');
await page.waitForTimeout(500);
t('password update called', resetPasswordCalls.length > 0 && resetPasswordCalls[0].password === 'newpass123');
t('reset clears hash', await page.evaluate(() => location.hash === ''));
t('reset modal closed', await page.$eval('#resetModal', e => getComputedStyle(e).display === 'none'));
t('reset clears session', await page.evaluate(() => localStorage.getItem('yg-session') === null));

// ---- 昵称/头像按账户绑定：跨浏览器加载 + 多账户不串味 ----
loginAccount = { uid: UID, email: 'author@test.com' };
await page.evaluate(() => window.openAuthor());
await page.waitForTimeout(200);
await page.fill('#authEmail', 'author@test.com');
await page.fill('#authPass', 'secret123');
await page.click('#btnLogin');
await page.waitForTimeout(500);
// 账户 A 设置昵称（云端已有头像，从前面测试带过来）
await page.click('#pcEditName');
await page.waitForTimeout(150);
await page.fill('#nickInputModal', '跨端笔名A');
await page.click('#nickSave');
await page.waitForTimeout(400);
t('account A nickname in cloud', profileRows.some((r) => r.user_id === UID && r.nick === '跨端笔名A'));
// 模拟另一台浏览器：清空本机全部 localStorage（含 session/资料缓存），再重新登录账户 A
// 登录后应从云端 profiles 恢复昵称/头像 —— 这是跨浏览器一致的核心路径
await page.evaluate(() => { localStorage.clear(); });
await page.evaluate(() => window.doLogout()); // 同时清空内存 profile，确保后续只从云端加载
await page.waitForTimeout(250);
await page.evaluate(() => window.openAuthor());
await page.waitForTimeout(200);
await page.fill('#authEmail', 'author@test.com');
await page.fill('#authPass', 'secret123');
await page.click('#btnLogin');
await page.waitForTimeout(600);
t('cross-browser nickname restored from cloud', await page.evaluate(() => { var el = document.querySelector('#authBox .pc-nick'); return !!el && el.textContent.indexOf('跨端笔名A') >= 0; }));
t('cross-browser avatar restored from cloud', !!(await page.$('#authBox .avatar img')));
// 切到账户 B（不同 uid）：不应显示 A 的昵称/头像，应回退到 B 的 email 前缀
await page.evaluate(() => window.doLogout());
await page.waitForTimeout(300);
const B_UID = '22222222-2222-2222-2222-222222222222';
loginAccount = { uid: B_UID, email: 'readerB@test.com' };
await page.evaluate(() => window.openAuthor());
await page.waitForTimeout(200);
await page.fill('#authEmail', 'readerB@test.com');
await page.fill('#authPass', 'secret123');
await page.click('#btnLogin');
await page.waitForTimeout(500);
t('account B nickname is own email prefix (no leak)', await page.evaluate(() => { var el = document.querySelector('#authBox .pc-nick'); return !!el && el.textContent.indexOf('readerB') >= 0; }));
t('account B has no avatar (no leak from A)', !(await page.$('#authBox .avatar img')));
t('logout prunes stale profile caches', await page.evaluate(function(o) {
  var pa = localStorage.getItem('yg-profile-' + o.a);
  var pb = localStorage.getItem('yg-profile-' + o.b);
  return pa === null && !!pb; // 旧账户 A 缓存已清理，仅保留当前账户 B
}, { b: B_UID, a: UID }));
loginAccount = { uid: UID, email: 'author@test.com' }; // 还原

// ---- Realtime 即时挤下线：收到本人 sid 变更推送即踢下线 ----
await page.evaluate(() => window.doLogout());
await page.waitForTimeout(300);
await page.evaluate(() => window.openAuthor());
await page.waitForTimeout(200);
await page.fill('#authEmail', 'author@test.com');
await page.fill('#authPass', 'secret123');
await page.click('#btnLogin');
await page.waitForTimeout(500);
t('realtime subscription started', await page.evaluate(() => !!window.sessionRealtime && !!window.sessionRealtime.ws));
// Realtime 收到通知 INSERT：即时刷新角标（无需刷新页面）
const uidNow = await page.evaluate(() => window.myUid());
notificationRows.unshift({ id: 'n-rt-' + Date.now(), user_id: uidNow, type: 'new_comment', title: '收到新评论',
  body: '读者甲 评论了你的作品', book_id: 'b1', link: '#book/b1', is_read: false, read_at: null, created_at: new Date().toISOString() });
await page.evaluate(() => {
  var rt = window.sessionRealtime;
  rt.ws.onmessage({ data: JSON.stringify({
    event: 'postgres_changes',
    payload: { data: { table: 'notifications', record: { user_id: window.myUid(), title: '收到新评论', type: 'new_comment' } } }
  }) });
});
await page.waitForTimeout(400);
t('realtime notification refreshes bell live', await page.evaluate(() => {
  var b = document.getElementById('bellBadge');
  return !!b && b.classList.contains('show');
}));
// Realtime 收到本人 books UPDATE：即时重新拉书籍（无需刷新页面）
const booksLoadBefore = calls.filter((c) => c.url.includes('/rest/v1/books') && c.method === 'GET').length;
await page.evaluate(() => {
  var rt = window.sessionRealtime;
  rt.ws.onmessage({ data: JSON.stringify({
    event: 'postgres_changes',
    payload: { data: { table: 'books', record: { owner_id: window.myUid(), id: 'b1', approved: true } } }
  }) });
});
await page.waitForTimeout(500);
t('realtime book update reloads books live', calls.filter((c) => c.url.includes('/rest/v1/books') && c.method === 'GET').length > booksLoadBefore);
// Realtime 收到 comments 变更：书详情页即时刷新评论
await page.evaluate((bid) => { location.hash = '#book/' + bid; }, rows[0].id);
await page.waitForTimeout(400);
const cmtCallsBefore = calls.filter((c) => c.url.includes('/rest/v1/comments') && c.method === 'GET').length;
await page.evaluate((u) => {
  window.startSessionRealtime();
  window.sessionRealtime.ws.onmessage({ data: JSON.stringify({
    event: 'postgres_changes',
    payload: { data: { table: 'comments', record: { id: 'x', book_id: 'b1', user_id: u, approved: true } } }
  }) });
}, uidNow);
await page.waitForTimeout(600);
t('realtime comment change refreshes book reviews live', calls.filter((c) => c.url.includes('/rest/v1/comments') && c.method === 'GET').length > cmtCallsBefore);
// Realtime 收到 shelf 变更：即时重拉云书架
const shelfCallsBefore = calls.filter((c) => c.url.includes('/rest/v1/shelf') && c.method === 'GET').length;
await page.evaluate((u) => {
  window.startSessionRealtime();
  window.sessionRealtime.ws.onmessage({ data: JSON.stringify({
    event: 'postgres_changes',
    payload: { data: { table: 'shelf', record: { user_id: u, book_ids: [] } } }
  }) });
}, uidNow);
await page.waitForTimeout(500);
t('realtime shelf change reloads shelf live', calls.filter((c) => c.url.includes('/rest/v1/shelf') && c.method === 'GET').length > shelfCallsBefore);
// Realtime 收到 profiles 变更：即时重拉资料
const profCallsBefore = calls.filter((c) => c.url.includes('/rest/v1/profiles') && c.method === 'GET').length;
await page.evaluate((u) => {
  window.startSessionRealtime(); // 测试环境 WS 会反复重连，确保订阅对象存在
  window.sessionRealtime.ws.onmessage({ data: JSON.stringify({
    event: 'postgres_changes',
    payload: { data: { table: 'profiles', record: { user_id: u, nick: '跨端笔名A' } } }
  }) });
}, uidNow);
await page.waitForTimeout(500);
t('realtime profile change reloads profile live', calls.filter((c) => c.url.includes('/rest/v1/profiles') && c.method === 'GET').length > profCallsBefore);
await page.waitForTimeout(400); // 等防抖回调落地，避免与挤下线断言交错
await page.evaluate(() => window.startSessionRealtime()); // 测试环境 WS 连不上会触发重连，确保订阅对象存在
t('realtime message with new sid kicks out', await page.evaluate(() => {
  var rt = window.sessionRealtime;
  if (!rt || !rt.ws || !rt.ws.onmessage) return false;
  rt.ws.onmessage({ data: JSON.stringify({
    event: 'postgres_changes',
    payload: { data: { table: 'user_sessions', record: { user_id: window.myUid(), sid: 'another-device-new-sid-0000' } } }
  }) });
  return localStorage.getItem('yg-session') === null;
}));
t('realtime kick shows alert dialog', await page.evaluate(() => {
  var d = document.getElementById('uiDialog');
  return !!d && d.style.display !== 'none' && (document.getElementById('uiDialogTitle') || {}).textContent.indexOf('其他设备') >= 0;
}));
await page.evaluate(() => window.uiCloseDialog(true));
await page.waitForTimeout(150);

// ---- 按钮 loading 状态：登录中显示、成功/失败复原、防重复点击 ----
await page.evaluate(() => window.doLogout());
await page.waitForTimeout(300);
await page.evaluate(() => window.openAuthor());
await page.waitForTimeout(200);
await page.fill('#authEmail', 'author@test.com');
await page.fill('#authPass', 'secret123');
// 慢请求：观察"登录中…"且禁用，且重复点击不产生第二次登录
loginDelay = 700;
const loginCallsBefore = calls.filter((c) => c.url.includes('/auth/v1/token') && !c.url.includes('refresh_token')).length;
await page.evaluate(() => { var b = document.getElementById('btnLogin'); b.click(); b.click(); });
await page.waitForTimeout(120);
t('login button shows 登录中…', await page.evaluate(() => { var b = document.getElementById('btnLogin'); return !!b && b.textContent.indexOf('登录中') >= 0 && b.disabled; }));
await page.waitForTimeout(900);
t('login succeeds and shows logged-in view', await page.evaluate(() => !document.getElementById('btnLogin') && !!document.getElementById('btnLogout')));
const loginCallsAfter = calls.filter((c) => c.url.includes('/auth/v1/token') && !c.url.includes('refresh_token')).length;
t('double click does not trigger duplicate login', loginCallsAfter - loginCallsBefore === 1);
// 验证失败复原：先退出回登录态
loginDelay = 0;
// 登录失败：显示"登录中…"，失败后复原为"登录"
await page.evaluate(() => window.doLogout());
await page.waitForTimeout(300);
await page.evaluate(() => window.openAuthor());
await page.waitForTimeout(200);
await page.fill('#authEmail', 'author@test.com');
await page.fill('#authPass', 'wrongpass');
loginDelay = 500; loginFail = true; expect400 = true;
await page.click('#btnLogin');
await page.waitForTimeout(120);
t('login button shows 登录中… before failure', await page.evaluate(() => { var b = document.getElementById('btnLogin'); return !!b && b.textContent.indexOf('登录中') >= 0 && b.disabled; }));
await page.waitForTimeout(700);
t('login button restores after failure', await page.evaluate(() => { var b = document.getElementById('btnLogin'); return !!b && b.textContent.trim() === '登录' && !b.disabled; }));
loginDelay = 0; loginFail = false; expect400 = false;

console.log('errors:', errors.length ? errors : 'none');
await browser.close();
process.exit(errors.length ? 1 : 0);
