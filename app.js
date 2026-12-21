// 兔子 — 对标番茄小说的在线小说平台。
// 公版书静态随页加载；用户书存 Supabase，注册登录即可写作，RLS 保证只能改自己的书。
// 纯 ES5 兼容写法：无 ?. / ?? / 顶层 await / type=module。

// ---- 轻量兼容辅助 ----
function val(v, d) { return v === null || v === undefined ? d : v; }
function obj(o) { return o || {}; }
if (!Array.prototype.find) Array.prototype.find = function(fn){ for (var i=0;i<this.length;i++) if (fn(this[i],i,this)) return this[i]; return undefined; };
if (!Array.prototype.findIndex) Array.prototype.findIndex = function(fn){ for (var i=0;i<this.length;i++) if (fn(this[i],i,this)) return i; return -1; };
if (!Array.prototype.flatMap) Array.prototype.flatMap = function(fn){ var r=[]; for (var i=0;i<this.length;i++){ r=r.concat(fn(this[i],i,this)); } return r; };
if (!Object.entries) Object.entries = function(o){ var r=[]; for (var k in o) if (o.hasOwnProperty(k)) r.push([k,o[k]]); return r; };
if (!Object.values) Object.values = function(o){ var r=[]; for (var k in o) if (o.hasOwnProperty(k)) r.push(o[k]); return r; };

var $ = function(s) { return document.querySelector(s); };
var esc = function(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]; }); };
var cover = function(b) { var c = b.cover || ['#2c4a6e','#4a8f8f']; return 'background:linear-gradient(135deg,' + c[0] + ',' + c[1] + ')'; };

// ---- 配置 ----
var SUPA_URL = (window.__SUPA_URL__ || '').replace(/\/$/, '');
var SUPA_ANON = window.__SUPA_ANON__ || '';
var SUPA_READY = SUPA_URL.indexOf('YOUR_PROJECT') < 0 && SUPA_ANON.indexOf('YOUR_ANON') < 0 && !!SUPA_URL && !!SUPA_ANON;

var store = {
  get: function(k, d) { try { return val(JSON.parse(localStorage.getItem('yg-' + k)), d); } catch(e) { return d; } },
  put: function(k, v) { localStorage.setItem('yg-' + k, JSON.stringify(v)); },
  del: function(k) { localStorage.removeItem('yg-' + k); }
};
var drafts = store.get('drafts', {});
var progress = store.get('progress', {});
var shelfIds = store.get('shelf', []); // 书架收藏的书 id 列表（本机）
var session = store.get('session', null);
var me = function() { return session && session.user ? session.user : null; };
var myUid = function() { var u = me(); return u ? u.id : null; };
var displayName = function() { return store.get('nick', '') || (me() ? me().email.split('@')[0] : '读者'); };

// ---- 数据：静态公版书 + Supabase 用户书 ----
var PUBLIC_BOOKS = Array.isArray(window.__NOVELS__) ? window.__NOVELS__ : [];
var USER_BOOKS = [];
var BOOKS = [];
function rebuildBooks() { BOOKS = PUBLIC_BOOKS.concat(USER_BOOKS); }
var bookById = function(id) { return BOOKS.find(function(b){ return b.id === id; }); };

// ---- Supabase REST 封装 ----
function supaHeaders(withAuth) {
  var h = { 'apikey': SUPA_ANON, 'Content-Type': 'application/json' };
  if (withAuth && session && session.access_token) h['Authorization'] = 'Bearer ' + session.access_token;
  return h;
}
async function supaFetch(path, opts) {
  opts = opts || {};
  opts.headers = Object.assign(supaHeaders(opts.auth !== false), opts.headers || {});
  var r = await fetch(SUPA_URL + path, opts);
  var text = await r.text();
  var data = null;
  try { data = text ? JSON.parse(text) : null; } catch(e) { data = text; }
  if (!r.ok) {
    var err = new Error((data && data.message) || ('HTTP ' + r.status));
    err.status = r.status;
    throw err;
  }
  return data;
}
async function sbLoadBooks() {
  if (!SUPA_READY) return;
  var rows = await supaFetch('/rest/v1/books?select=*', { auth: false });
  // 过滤掉 owner_id 为空的公版书（它们由静态 novels.js 提供，避免重复显示）
  USER_BOOKS = (rows || []).filter(function(b){ return !!b.owner_id; }).map(function(b){
    return {
      id: b.id, title: b.title, author: b.author, tags: b.tags || [], status: b.status,
      summary: b.summary,
      cover: typeof b.cover === 'string' ? JSON.parse(b.cover) : (b.cover || ['#2c4a6e','#4a8f8f']),
      chapters: sortChapters(typeof b.chapters === 'string' ? JSON.parse(b.chapters) : (b.chapters || [])),
      owner_id: b.owner_id, owner_name: b.owner_name || ''
    };
  });
  rebuildBooks();
}

// ---- 认证 ----
async function sbSignup(email, password) {
  return supaFetch('/auth/v1/signup', { method: 'POST', auth: false, body: JSON.stringify({ email: email, password: password }) });
}
async function sbLogin(email, password) {
  var d = await supaFetch('/auth/v1/token?grant_type=password', { method: 'POST', auth: false, body: JSON.stringify({ email: email, password: password }) });
  session = { access_token: d.access_token, user: d.user };
  store.put('session', session);
  return d;
}
async function sbLogout() {
  try { await supaFetch('/auth/v1/logout', { method: 'POST', auth: false }); } catch(e) {}
  session = null; store.del('session');
}
function requireLogin() {
  if (!SUPA_READY) { alert('站点尚未配置数据库（Supabase），请联系管理员'); return false; }
  if (!me()) { alert('请先登录'); return false; }
  return true;
}

// ---- 导航 ----
var pages = { shelf: $('#p-shelf'), city: $('#p-city'), book: $('#p-book'), reader: $('#reader'), author: $('#p-author') };
var cur = 'shelf';
function go(name) {
  cur = name;
  for (var k in pages) pages[k].classList.toggle('on', k === name);
  $('#back').hidden = name === 'shelf' || name === 'city';
  $('#topTitle').textContent = ({ shelf: '兔子', city: '书城', book: '', reader: '', author: '作者后台' })[name];
  var tabs = '<div class="navtabs">' +
    '<a href="#shelf" class="' + (name === 'shelf' ? 'on' : '') + '">书架</a>' +
    '<a href="#city" class="' + (name === 'city' ? 'on' : '') + '">书城</a>' +
    '<a href="#author" class="' + (name === 'author' ? 'on' : '') + '">作者</a></div>';
  $('#topRight').innerHTML = (name === 'shelf' || name === 'city' || name === 'author') ? tabs : '';
  window.scrollTo(0, 0);
}
$('#back').onclick = function() { location.hash = cur === 'reader' ? '#book' : '#shelf'; };
addEventListener('hashchange', function() {
  if (!BOOKS.length) return;
  var h = location.hash;
  if (h === '#author') openAuthor();
  else if (h === '#city') openCity();
  else if (h.indexOf('#book/') === 0) openBook(h.slice(6));
  else if (h.indexOf('#reader/') === 0) { var p = h.split('/'); openReader(p[1], p[2]); }
  else go(h.slice(1) || 'shelf');
});

// ---- 书卡公共渲染 ----
function bookCard(b, mode) {
  var p = progress[b.id];
  var done = (b.chapters || []).filter(function(c){ return c.draft === false; }).length;
  var pct = p ? Math.round(((b.chapters || []).findIndex(function(c){ return c.id === p.chId; }) + 1) / (b.chapters || []).length * 100) : 0;
  var inShelf = shelfIds.indexOf(b.id) >= 0;
  var act = mode === 'shelf'
    ? '<button class="shelf-act" data-remove="' + esc(b.id) + '">移出书架</button>'
    : (inShelf
        ? '<button class="shelf-act added" data-remove="' + esc(b.id) + '">✓ 已在书架</button>'
        : '<button class="shelf-act" data-add="' + esc(b.id) + '">＋ 加入书架</button>');
  return '<div class="book"><a href="#book/' + esc(b.id) + '">' +
    '<div class="cover" style="' + cover(b) + '">' + esc(b.title.slice(0, 6)) + '</div>' +
    '<div class="bt">' + esc(b.title) + '</div>' +
    '<div class="ba">' + esc(b.author) + ' · ' + done + ' 章' + (p ? ' · 已读至 ' + pct + '%' : '') + '</div>' +
    '</a>' + act + '</div>';
}

// ---- 书架（我的收藏）----
function renderShelf() {
  var list = shelfIds.map(bookById).filter(function(b){ return !!b; });
  $('#shelf').innerHTML = list.map(function(b){ return bookCard(b, 'shelf'); }).join('');
  $('#shelfEmpty').style.display = list.length ? 'none' : 'block';
  $('#shelf').style.display = list.length ? 'grid' : 'none';
}
function addToShelf(id) {
  if (shelfIds.indexOf(id) < 0) { shelfIds.push(id); store.put('shelf', shelfIds); }
  renderShelf(); renderCity();
}
function removeFromShelf(id) {
  shelfIds = shelfIds.filter(function(x){ return x !== id; });
  store.put('shelf', shelfIds);
  renderShelf(); renderCity();
}

// ---- 书城（全部小说 + 搜索）----
var cityQuery = '';
function openCity() { go('city'); renderCity(); }
function renderCity() {
  var q = cityQuery.trim().toLowerCase();
  var list = BOOKS.filter(function(b) {
    if (!q) return true;
    var hay = [b.title, b.author, b.summary, (b.tags || []).join(' ')].join(' ').toLowerCase();
    return hay.indexOf(q) >= 0;
  });
  $('#cityGrid').innerHTML = list.map(function(b){ return bookCard(b, 'city'); }).join('');
  $('#cityEmpty').style.display = list.length ? 'none' : 'block';
  $('#cityGrid').style.display = list.length ? 'grid' : 'none';
}
// 书卡按钮事件委托（加入/移出书架），避免与 <a> 跳转冲突
function bindShelfActions(container) {
  if (!container) return;
  container.addEventListener('click', function(e) {
    var add = e.target.closest('[data-add]');
    var rm = e.target.closest('[data-remove]');
    if (add) { e.preventDefault(); addToShelf(add.getAttribute('data-add')); }
    else if (rm) { e.preventDefault(); removeFromShelf(rm.getAttribute('data-remove')); }
  });
}
bindShelfActions($('#shelf'));
bindShelfActions($('#cityGrid'));
// 搜索框：实时过滤
var searchEl = $('#searchInput');
if (searchEl) {
  searchEl.addEventListener('input', function() { cityQuery = searchEl.value; renderCity(); });
}
var searchClear = $('#searchClear');
if (searchClear) searchClear.onclick = function() {
  cityQuery = ''; if (searchEl) searchEl.value = ''; renderCity();
};
function openBook(id) {
  var b = bookById(id);
  if (!b) return go('shelf');
  $('#topTitle').textContent = b.title;
  var p = progress[id];
  $('#bookMeta').innerHTML =
    '<div class="cover" style="' + cover(b) + '">' + esc(b.title) + '</div>' +
    '<div class="info"><h1>' + esc(b.title) + '</h1>' +
      '<div class="sub">' + esc(b.author) + ' · ' + esc(b.status) + '</div>' +
      '<p class="sub" style="margin:8px 0">' + esc(b.summary) + '</p>' +
      '<div class="tags">' + (b.tags || []).map(function(t){ return '<span>' + esc(t) + '</span>'; }).join('') + '</div>' +
    '</div>';
  $('#toc').innerHTML = sortChapters(b.chapters || []).map(function(c) {
    var d = drafts[b.id] && drafts[b.id][c.id];
    var isDraft = d ? d.draft : c.draft;
    return '<a href="#reader/' + esc(b.id) + '/' + esc(c.id) + '"><span>' + esc(c.title) + (isDraft ? '<span class="badge draft">草稿</span>' : '') + '</span><span class="sub">' + c.words + ' 字</span></a>';
  }).join('');
  go('book');
}

// ---- 阅读器 ----
var state = { book: null, ch: null, para: 0 };
function openReader(bookId, chId) {
  var b = bookById(bookId);
  var c = b && b.chapters.find(function(x){ return x.id === chId; });
  if (!c) return;
  var d = drafts[bookId] && drafts[bookId][chId];
  var ch = d ? { title: d.title, body: d.body } : c;
  state = { book: b, ch: c, para: obj(progress[bookId]).chId === chId ? val(obj(progress[bookId]).para, 0) : 0 };
  state.paras = ch.body.split('\n');
  renderSheet();
  go('reader');
}
function renderSheet() {
  var paras = state.paras, para = state.para;
  $('#sheet').innerHTML = '<h3>' + esc(state.ch.title) + '</h3>' + paras.map(function(p, i){ return '<p data-i="' + i + '">' + (esc(p) || '&nbsp;') + '</p>'; }).join('');
  $('#sheet').style.fontSize = val(state.font, 17);
  var el = $('#sheet');
  el.scrollTop = 0;
  var ps = el.querySelectorAll('p');
  for (var i=0;i<ps.length;i++) ps[i].style.opacity = Number(ps[i].getAttribute('data-i')) <= para ? 1 : .55;
  var idx = state.book.chapters.findIndex(function(c){ return c.id === state.ch.id; });
  $('#prog').style.width = Math.round((idx + 1) / state.book.chapters.length * 100) + '%';
  $('#prevCh').disabled = idx <= 0;
  $('#nextCh').disabled = idx >= state.book.chapters.length - 1;
  progress[state.book.id] = { chId: state.ch.id, para: state.para };
  store.put('progress', progress);
}
var pad = $('#reader .pad');
if (pad) pad.addEventListener('click', function(e) {
  if (e.target.closest('.ribbon') || e.target.closest('.tools')) return;
  var r = e.currentTarget.getBoundingClientRect();
  if (e.clientX - r.left > r.width / 2) nextPara(); else prevPara();
});
function nextPara() {
  var ps = [].slice.call($('#sheet').querySelectorAll('p'));
  var at = ps.findIndex(function(p){ return p.getBoundingClientRect().top > 60; });
  var next = at + 1 < ps.length ? at + 1 : ps.length - 1;
  if (ps[next]) ps[next].scrollIntoView({ block: 'start' });
  state.para = Math.max(state.para, next);
  ps.forEach(function(p){ p.style.opacity = Number(p.getAttribute('data-i')) <= state.para ? 1 : .55; });
  progress[state.book.id] = { chId: state.ch.id, para: state.para };
  store.put('progress', progress);
}
function prevPara() {
  var ps = [].slice.call($('#sheet').querySelectorAll('p'));
  var at = ps.findIndex(function(p){ return p.getBoundingClientRect().top > 60; });
  if (at <= 0) { goChapter(-1); return; }
  if (ps[at - 1]) ps[at - 1].scrollIntoView({ block: 'start' });
  state.para = Math.max(0, at - 1);
  ps.forEach(function(p){ p.style.opacity = Number(p.getAttribute('data-i')) <= state.para ? 1 : .55; });
  progress[state.book.id] = { chId: state.ch.id, para: state.para };
  store.put('progress', progress);
}
function goChapter(d) {
  var idx = state.book.chapters.findIndex(function(c){ return c.id === state.ch.id; }) + d;
  if (idx < 0 || idx >= state.book.chapters.length) return;
  location.hash = '#reader/' + state.book.id + '/' + state.book.chapters[idx].id;
}
$('#prevCh').onclick = function() { goChapter(-1); };
$('#nextCh').onclick = function() { goChapter(1); };
$('#tocBtn').onclick = function() { location.hash = '#book/' + state.book.id; };
$('#fontDown').onclick = function() { state.font = Math.max(14, val(state.font, 17) - 1); $('#sheet').style.fontSize = state.font; };
$('#fontUp').onclick = function() { state.font = Math.min(24, val(state.font, 17) + 1); $('#sheet').style.fontSize = state.font; };
$('#nightBtn').onclick = function() { document.body.classList.toggle('dark'); $('#nightBtn').textContent = document.body.classList.contains('dark') ? '☀️' : '🌙'; };

// ---- 作者后台 ----
var aBook = null, editingId = null, editingPublished = false;
function renderAuthUI() {
  var box = $('#authBox');
  if (!box) return;
  if (!me()) {
    box.innerHTML = '<div class="authrow"><input id="authEmail" type="email" placeholder="邮箱"><input id="authPass" type="password" placeholder="密码">' +
      '<button class="btn ghost" id="btnLogin" style="flex:none;padding:9px 14px">登录</button>' +
      '<button class="btn ghost" id="btnSignup" style="flex:none;padding:9px 14px">注册</button></div>' +
      '<p class="pub-note">注册登录即可写作发布，只能管理自己的书，不需要任何 token。</p>';
    $('#btnLogin').onclick = doLogin;
    $('#btnSignup').onclick = doSignup;
  } else {
    box.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
      '<span style="font-size:13px">已登录：<b>' + esc(me().email) + '</b></span>' +
      '<button class="btn ghost" id="btnLogout" style="flex:none;padding:8px 14px">退出</button></div>' +
      '<div class="nick-row"><input id="nickInput" placeholder="笔名（显示用）" value="' + esc(displayName()) + '"><button class="btn ghost" id="saveNick" style="flex:none;padding:9px 14px">存笔名</button></div>';
    $('#btnLogout').onclick = doLogout;
    $('#saveNick').onclick = function() {
      var v = $('#nickInput').value.trim();
      if (v) { store.put('nick', v); alert('笔名已保存'); renderAuthorBooks(); }
    };
  }
}
async function doLogin() {
  var email = $('#authEmail').value.trim(), pass = $('#authPass').value;
  if (!email || !pass) return alert('请填邮箱和密码');
  try {
    await sbLogin(email, pass);
    await sbLoadBooks();
    renderAuthUI(); renderAuthorBooks(); renderShelf(); renderCity();
    alert('登录成功');
  } catch(e) { alert('登录失败：' + e.message); }
}
async function doSignup() {
  var email = $('#authEmail').value.trim(), pass = $('#authPass').value;
  if (!email || !pass) return alert('请填邮箱和密码');
  if (pass.length < 6) return alert('密码至少 6 位');
  try {
    var d = await sbSignup(email, pass);
    if (d && d.access_token) {
      session = { access_token: d.access_token, user: d.user };
      store.put('session', session);
      await sbLoadBooks();
      renderAuthUI(); renderAuthorBooks(); renderShelf(); renderCity();
      alert('注册成功，已自动登录');
    } else {
      alert('注册成功！请查收验证邮件后登录（若邮箱验证已开启）');
    }
  } catch(e) { alert('注册失败：' + e.message); }
}
async function doLogout() {
  await sbLogout();
  USER_BOOKS = []; rebuildBooks();
  renderAuthUI(); renderAuthorBooks(); renderShelf(); renderCity();
  alert('已退出');
}
function myBooks() {
  var uid = myUid();
  return USER_BOOKS.filter(function(b){ return uid && b.owner_id === uid; });
}
function renderAuthorBooks() {
  var mine = myBooks();
  var list = mine.length
    ? mine.map(function(b) {
        var ds = obj(drafts[b.id]);
        var n = Object.keys(ds).length;
        return '<div style="display:flex;justify-content:space-between;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-top:10px">' +
          '<div><b>' + esc(b.title) + '</b><div class="sub">共 ' + (b.chapters || []).length + ' 章 · ' + n + ' 篇草稿</div></div>' +
          '<button class="btn ghost" style="flex:none;padding:8px 16px" data-book="' + esc(b.id) + '">管理章节</button></div>';
      }).join('')
    : '<p class="sub" style="margin-top:14px">' + (me() ? '你还没有书，在下方创建一本即可开始写作。' : '登录后即可创建和管理自己的书。') + '</p>';
  $('#authorBooks').innerHTML = list +
    (me() ? '<div class="bookform"><h3>＋ 创建新书</h3>' +
      '<input id="newBookTitle" placeholder="书名">' +
      '<textarea id="newBookSummary" placeholder="简介：用一两句话介绍你的书，吸引读者"></textarea>' +
      '<input id="newBookTags" placeholder="标签：用逗号分隔，如 玄幻,热血,升级">' +
      '<div class="hint">标签用中文或英文逗号分隔，最多 6 个</div>' +
      '<button class="btn" id="makeBook" style="width:100%">创建</button></div>' : '');
  $('#authorBooks').querySelectorAll('[data-book]').forEach(function(btn){ btn.onclick = function(){ openAuthorBook(btn.getAttribute('data-book')); }; });
  var mk = $('#makeBook');
  if (mk) mk.onclick = makeBook;
}
// 解析标签字符串为数组
function parseTags(str) {
  return String(str || '').split(/[,，]/).map(function(s){ return s.trim(); }).filter(Boolean).slice(0, 6);
}
// 中文数字转阿拉伯（支持到 999，够章节用）
function cn2num(s) {
  var map = { 零:0, 〇:0, 一:1, 二:2, 三:3, 四:4, 五:5, 六:6, 七:7, 八:8, 九:9 };
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  var total = 0, section = 0, n = 0;
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    if (map[ch] !== undefined) n = map[ch];
    else if (ch === '十') { section += (n || 1) * 10; n = 0; }
    else if (ch === '百') { section += (n || 1) * 100; n = 0; }
    else if (ch === '千') { section += (n || 1) * 1000; n = 0; }
  }
  return total + section + n;
}
// 从章节标题提取章节序号，提取不到返回 null
function chapterNo(title) {
  var m = String(title || '').match(/第\s*([0-9]+|[零〇一二三四五六七八九十百千]+)\s*章/);
  return m ? cn2num(m[1]) : null;
}
// 按章节序号排序：有序号的升序在前，无序号的保持原顺序置后
function sortChapters(list) {
  return list.map(function(c, i){ return { c: c, i: i, no: chapterNo(c.title) }; }).sort(function(a, b) {
    if (a.no === null && b.no === null) return a.i - b.i;
    if (a.no === null) return 1;
    if (b.no === null) return -1;
    if (a.no !== b.no) return a.no - b.no;
    return a.i - b.i;
  }).map(function(x){ return x.c; });
}
async function makeBook() {
  if (!requireLogin()) return;
  var title = $('#newBookTitle').value.trim();
  if (!title) return alert('请填书名');
  var summary = $('#newBookSummary').value.trim();
  var tags = parseTags($('#newBookTags').value);
  if (!tags.length) tags = ['原创'];
  var btn = $('#makeBook'); btn.disabled = true; btn.textContent = '创建中…';
  var rec = {
    id: 'b' + Date.now(), title: title, author: displayName(), tags: tags, status: '连载中',
    summary: summary || '（暂无简介）', cover: ['#2c4a6e','#4a8f8f'], chapters: [], owner_id: myUid(), owner_name: displayName()
  };
  try {
    await supaFetch('/rest/v1/books', { method: 'POST', auth: true, headers: { 'Prefer': 'return=representation' }, body: JSON.stringify(rec) });
    await sbLoadBooks();
    alert('新书已创建！现在可以为它写章节了。');
    renderAuthorBooks(); renderShelf(); renderCity();
  } catch(e) {
    btn.disabled = false; btn.textContent = '创建';
    alert('创建失败：' + e.message);
  }
}
async function unpublishBook() {
  if (!me()) return alert('请先登录');
  if (!aBook || aBook.owner_id !== myUid()) return alert('只能下架自己的书');
  if (!confirm('确定下架《' + aBook.title + '》？所有章节会从书库移除，本机草稿也会清除。')) return;
  try {
    await supaFetch('/rest/v1/books?id=eq.' + encodeURIComponent(aBook.id), { method: 'DELETE', auth: true });
    var bookId = aBook.id;
    delete drafts[bookId]; store.put('drafts', drafts);
    delete progress[bookId]; store.put('progress', progress);
    await sbLoadBooks();
    alert('《' + aBook.title + '》已下架。');
    $('#authorChapters').style.display = 'none';
    $('#authorBooks').style.display = 'block';
    renderAuthorBooks(); renderShelf(); renderCity();
  } catch(e) { alert('下架失败：' + e.message); }
}
// 编辑书籍信息：书名/简介/标签/状态
function editBookInfo() {
  if (!aBook || aBook.owner_id !== myUid()) return alert('只能编辑自己的书');
  $('#authorChapters').style.display = 'none';
  $('#editor').style.display = 'block';
  $('#editor').innerHTML = '<h2>编辑书籍信息</h2>' +
    '<input id="biTitle" placeholder="书名" value="' + esc(aBook.title) + '">' +
    '<textarea id="biSummary" placeholder="简介：用一两句话介绍你的书">' + esc(aBook.summary) + '</textarea>' +
    '<input id="biTags" placeholder="标签：用逗号分隔，如 玄幻,热血,升级" value="' + esc((aBook.tags || []).join(',')) + '">' +
    '<input id="biStatus" placeholder="状态（如 连载中 / 已完结）" value="' + esc(aBook.status) + '">' +
    '<div class="bar"><button class="btn ghost" id="biCancel">取消</button><button class="btn" id="biSave">保存</button></div>' +
    '<p class="pub-note">标签用中文或英文逗号分隔，最多 6 个。保存后所有人可见。</p>';
  // 简介用 textarea 需要单独高度
  var ta = $('#biSummary');
  if (ta) { ta.style.height = '110px'; }
  $('#biCancel').onclick = function() { $('#editor').style.display = 'none'; $('#authorChapters').style.display = 'block'; renderAuthorChapters(); };
  $('#biSave').onclick = saveBookInfo;
}
async function saveBookInfo() {
  if (!aBook || aBook.owner_id !== myUid()) return alert('只能编辑自己的书');
  var title = $('#biTitle').value.trim();
  if (!title) return alert('书名不能为空');
  var summary = $('#biSummary').value.trim();
  var tags = parseTags($('#biTags').value);
  if (!tags.length) tags = ['原创'];
  var status = $('#biStatus').value.trim() || '连载中';
  var btn = $('#biSave'); btn.disabled = true; btn.textContent = '保存中…';
  try {
    await supaFetch('/rest/v1/books?id=eq.' + encodeURIComponent(aBook.id), {
      method: 'PATCH', auth: true, headers: { 'Prefer': 'return=representation' },
      body: JSON.stringify({ title: title, summary: summary, tags: tags, status: status, updated_at: new Date().toISOString() })
    });
    await sbLoadBooks();
    aBook = bookById(aBook.id); // 刷新内存中的书
    alert('书籍信息已保存。');
    $('#editor').style.display = 'none';
    $('#authorChapters').style.display = 'block';
    renderAuthorChapters(); renderAuthorBooks(); renderShelf(); renderCity();
  } catch(e) {
    btn.disabled = false; btn.textContent = '保存';
    alert('保存失败：' + e.message);
  }
}
function openAuthorBook(id) {
  aBook = bookById(id);
  if (!aBook || aBook.owner_id !== myUid()) return alert('只能管理自己的书');
  $('#authorBooks').style.display = 'none';
  $('#authorChapters').style.display = 'block';
  renderAuthorChapters();
}
function renderAuthorChapters() {
  var ds = obj(drafts[aBook.id]);
  var list = sortChapters(
    (aBook.chapters || []).map(function(c){ return { id: c.id, title: c.title, words: c.words, mine: true, draft: false }; })
      .concat(Object.keys(ds).map(function(id){ var d = ds[id]; return { id: id, title: d.title, words: (d.body || '').length, mine: true, draft: true }; }))
  );
  $('#authorChapters').innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px">' +
      '<h2 style="margin:0">' + esc(aBook.title) + '</h2>' +
      '<div style="display:flex;gap:6px"><button class="btn ghost" style="flex:none;padding:8px 12px" id="aBack">返回</button>' +
      '<button class="btn ghost" style="flex:none;padding:8px 12px" id="aEditInfo">编辑信息</button>' +
      '<button class="btn ghost danger" style="flex:none;padding:8px 12px" id="aUnpub">下架</button></div></div>' +
    list.map(function(c) {
      return '<div style="display:flex;justify-content:space-between;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-top:8px">' +
        '<div><b>' + esc(c.title) + (c.draft ? '<span class="draft-tag">草稿</span>' : '') + '</b><div class="sub">' + c.words + ' 字</div></div>' +
        '<div style="display:flex;gap:6px">' +
          '<button class="btn ghost" style="flex:none;padding:7px 12px" data-edit="' + esc(c.id) + '">改</button>' +
          (!c.draft ? '<button class="btn ghost" style="flex:none;padding:7px 12px" data-read="' + esc(c.id) + '">看</button>' : '') +
          (c.draft ? '<button class="btn ghost" style="flex:none;padding:7px 12px" data-del="' + esc(c.id) + '">删</button>' : '') +
        '</div></div>';
    }).join('') +
    '<button class="newbook" id="newCh">＋ 写新章节</button>';
  $('#aBack').onclick = function() { $('#authorBooks').style.display = 'block'; $('#authorChapters').style.display = 'none'; };
  $('#aEditInfo').onclick = editBookInfo;
  $('#aUnpub').onclick = unpublishBook;
  $('#authorChapters').querySelectorAll('[data-edit]').forEach(function(b) {
    b.onclick = function() { editChapter(b.getAttribute('data-edit')); };
  });
  $('#authorChapters').querySelectorAll('[data-read]').forEach(function(b) {
    b.onclick = function() { openReader(aBook.id, b.getAttribute('data-read')); };
  });
  $('#authorChapters').querySelectorAll('[data-del]').forEach(function(b) {
    b.onclick = function() { delete drafts[aBook.id][b.getAttribute('data-del')]; store.put('drafts', drafts); renderAuthorChapters(); };
  });
  $('#newCh').onclick = function() { editChapter(null); };
}
function editChapter(chId) {
  editingId = chId;
  // 判断是草稿还是已发布章节：草稿优先，否则从线上章节加载
  var draft = chId ? obj(drafts[aBook.id])[chId] : null;
  var published = chId ? (aBook.chapters || []).find(function(c){ return c.id === chId; }) : null;
  editingPublished = !draft && !!published;
  var existing = draft || published || null;
  var heading = editingPublished ? '编辑已发布章节' : (draft ? '改草稿' : '写新章节');
  $('#authorChapters').style.display = 'none';
  $('#editor').style.display = 'block';
  $('#editor').innerHTML = '<h2>' + heading + '</h2>' +
    '<input id="chTitle" placeholder="章节标题（如：第 1 章　开局）" value="' + (existing ? esc(existing.title) : '') + '">' +
    '<textarea id="chBody" placeholder="正文…">' + (existing ? esc(existing.body) : '') + '</textarea>' +
    '<div class="bar"><button class="btn ghost" id="chCancel">放弃</button>' +
    (editingPublished ? '' : '<button class="btn" id="chSave">存草稿</button>') +
    '<button class="btn" id="chPublish">' + (editingPublished ? '保存修改' : '发布') + '</button></div>' +
    '<p class="pub-note">' + (editingPublished
      ? '这是已发布章节，保存修改会直接更新线上这一章（所有人可见）。'
      : '发布会提交到线上（所有人可见）；存草稿只留在本机。') + '</p>';
  $('#chCancel').onclick = function() { $('#editor').style.display = 'none'; $('#authorChapters').style.display = 'block'; renderAuthorChapters(); };
  if (!editingPublished) $('#chSave').onclick = function() { saveChapter(true); };
  $('#chPublish').onclick = function() { saveChapter(false); };
}
async function saveChapter(draft) {
  if (!aBook || aBook.owner_id !== myUid()) return alert('只能编辑自己书里的章节');
  var title = $('#chTitle').value.trim(), body = $('#chBody').value;
  if (!title || !body.trim()) return alert('标题和正文都要有');
  var id = val(editingId, 'ch' + Date.now());
  if (draft) {
    drafts[aBook.id] = obj(drafts[aBook.id]);
    drafts[aBook.id][id] = { title: title, body: body, draft: true };
    store.put('drafts', drafts);
    alert('草稿已存（本机）');
    $('#editor').style.display = 'none'; $('#authorChapters').style.display = 'block'; renderAuthorChapters();
    return;
  }
  if (!requireLogin()) return;
  var btn = $('#chPublish'); btn.disabled = true; btn.textContent = '发布中…';
  var chapters = JSON.parse(JSON.stringify(aBook.chapters || []));
  var entry = { id: id, title: title, body: body, words: body.length, draft: false };
  var i = chapters.findIndex(function(c){ return c.id === id; });
  if (i >= 0) chapters[i] = entry; else chapters.push(entry);
  chapters = sortChapters(chapters); // 按章节序号存储，阅读器翻章顺序也一致
  try {
    await supaFetch('/rest/v1/books?id=eq.' + encodeURIComponent(aBook.id), {
      method: 'PATCH', auth: true, headers: { 'Prefer': 'return=representation' },
      body: JSON.stringify({ chapters: chapters, updated_at: new Date().toISOString() })
    });
    if (drafts[aBook.id]) { delete drafts[aBook.id][id]; store.put('drafts', drafts); }
    await sbLoadBooks();
    aBook = bookById(aBook.id); // 刷新内存引用，确保列表显示最新内容
    alert(editingPublished ? '修改已保存，线上章节已更新。' : '已发布上线！所有人现在都能读到这一章。');
    $('#editor').style.display = 'none'; $('#authorChapters').style.display = 'block'; renderAuthorChapters(); renderShelf(); renderCity();
  } catch(e) {
    btn.disabled = false; btn.textContent = '发布';
    alert('发布失败：' + e.message);
  }
}
function openAuthor() {
  go('author');
  // 重置作者后台视图：始终先回到书列表（之前可能停在章节列表/编辑器）
  $('#authorBooks').style.display = 'block';
  $('#authorChapters').style.display = 'none';
  $('#editor').style.display = 'none';
  renderAuthUI();
  renderAuthorBooks();
}

// ---- boot ----
function boot() {
  window.__APP_OK__ = true;
  if (!PUBLIC_BOOKS.length && !SUPA_READY) {
    $('#shelf').innerHTML = '<p class="sub" style="padding:20px">书库加载失败，请下拉刷新重试。</p>';
    return;
  }
  rebuildBooks();
  renderShelf();
  renderCity();
  if (SUPA_READY) {
    sbLoadBooks().then(function(){
      renderShelf(); renderCity();
      if (cur === 'author') renderAuthorBooks();
    }).catch(function(e){ console.error('加载用户书失败', e); });
  }
  var initial = location.hash.slice(1) || 'shelf';
  go(initial);
  if (initial === 'city') renderCity();
}
boot();
