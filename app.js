// 养鬼阁 — a novel platform: read on the phone, write chapters in the browser.
// What is written is kept on the device (drafts) and handed over as a data file when published;
// the site's books are served from data/novels.json.
// ES5-friendly helpers (avoid ?. / ?? so older android browsers can parse this file)
function val(v, d) { return v === null || v === undefined ? d : v; }
function obj(o) { return o || {}; }
// 轻量 polyfill：兼容较老安卓浏览器的 Array/Object 方法
if (!Array.prototype.find) Array.prototype.find = function(fn){ for (var i=0;i<this.length;i++) if (fn(this[i],i,this)) return this[i]; return undefined; };
if (!Array.prototype.findIndex) Array.prototype.findIndex = function(fn){ for (var i=0;i<this.length;i++) if (fn(this[i],i,this)) return i; return -1; };
if (!Array.prototype.flatMap) Array.prototype.flatMap = function(fn){ var r=[]; for (var i=0;i<this.length;i++){ var v=fn(this[i],i,this); r=r.concat(v); } return r; };
if (!Object.entries) Object.entries = function(o){ var r=[]; for (var k in o) if (o.hasOwnProperty(k)) r.push([k,o[k]]); return r; };
if (!Object.values) Object.values = function(o){ var r=[]; for (var k in o) if (o.hasOwnProperty(k)) r.push(o[k]); return r; };
const $ = (s) => document.querySelector(s);
// 书库随页面同步加载（data/novels.js 设 window.__NOVELS__），不依赖运行时 fetch——
// 微信 WebView 里 fetch 可能永久 pending 导致空书架。发布流程会同时更新 novels.js 与 novels.json。
let BOOKS = Array.isArray(window.__NOVELS__) ? window.__NOVELS__ : [];
const store = {
  get(k, d) { try { return val(JSON.parse(localStorage.getItem('yg-' + k)), d); } catch(e) { return d; } },
  put(k, v) { localStorage.setItem('yg-' + k, JSON.stringify(v)); },
};
const drafts = store.get('drafts', {}); // { bookId: { chId: {title, body, draft} } }
const progress = store.get('progress', {}); // { bookId: { chId, para } }

// ---- local identity (demo-grade, browser only) ----
// A stable random id per browser. NOTE: this is client-side only — a determined user
// could forge it. Real isolation needs a server; see HANDOVER.md.
function userId() {
  let id = store.get('uid', '');
  if (!id) { id = 'u-' + Math.random().toString(36).slice(2, 10); store.put('uid', id); }
  return id;
}
function nick() { return store.get('nick', '') || ('读者' + userId().slice(-4)); }
const isMine = (b) => !!b && b.owner === userId();
const isPublic = (b) => !!b && b.owner === 'public';

// ---- auto-publish config ----
// Token lives only in this browser's localStorage — it is never written into the site source.
// A classic PAT with repo scope (or fine-grained Contents:read/write on this repo) works.
const REPO = 'tanzhiping/novel-site';
const DATA_API = `https://api.github.com/repos/${REPO}/contents/data/novels.json`;
const token = () => (store.get('token', '') || '').trim();

// Merge a published patch into a books array. Returns a new array; never mutates input.
// Enforces ownership: only chapters for books the current user owns are merged.
function mergePatch(books, published) {
  const out = JSON.parse(JSON.stringify(books));
  const uid = userId();
  for (const [bookId, chapters] of Object.entries(published || {})) {
    const book = out.find((b) => b.id === bookId);
    if (!book || book.owner !== uid) continue; // 只能改自己的书
    for (const [chId, ch] of Object.entries(chapters)) {
      const entry = { id: chId, title: ch.title, words: ch.words, draft: false, body: ch.body };
      const i = book.chapters.findIndex((c) => c.id === chId);
      if (i >= 0) book.chapters[i] = { ...book.chapters[i], ...entry };
      else book.chapters.push(entry);
    }
  }
  return out;
}

// 书库有两份：data/novels.json（规范数据）与 data/novels.js（页面同步加载用）。
// 每次提交都要同时更新，否则线上书架不刷新。
const DATA_JS_API = `https://api.github.com/repos/${REPO}/contents/data/novels.js`;
async function putFile(api, content, message, headers, patchForFallback) {
  const cur = await fetch(api, { headers }).then((r) => {
    if (!r.ok) throw Object.assign(new Error('读取线上文件失败 (HTTP ' + r.status + ')'), { patch: patchForFallback });
    return r.json();
  });
  const res = await fetch(api, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, content, sha: cur.sha, branch: 'main' }),
  });
  if (!res.ok) {
    const info = await res.json().catch(() => ({}));
    throw Object.assign(new Error('提交失败 (HTTP ' + res.status + ')' + (info.message ? '：' + info.message : '')), { patch: patchForFallback });
  }
}
// Commit a full books array to the repo via the Contents API. Throws on error.
async function commitBooks(books, message, patchForFallback) {
  const tok = token();
  if (!tok) throw Object.assign(new Error('未配置 token'), { code: 'no-token', patch: patchForFallback });
  const headers = { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json', 'User-Agent': 'yangguige/1.0' };
  const jsonContent = btoa(unescape(encodeURIComponent(JSON.stringify(books, null, 2) + '\n')));
  const jsContent = btoa(unescape(encodeURIComponent('// 书库数据：随页面同步加载，避免微信 WebView 运行时 fetch 卡死。发布流程会同时更新本文件与 novels.json。\nwindow.__NOVELS__ = ' + JSON.stringify(books, null, 2) + ';\n')));
  await putFile(DATA_API, jsonContent, message, headers, patchForFallback);
  await putFile(DATA_JS_API, jsContent, message, headers, patchForFallback);
  BOOKS.splice(0, BOOKS.length, ...books); // keep in-memory books in sync
  return true;
}

// Publish chapters: merge then commit. Falls back to a patch download on failure.
async function publishOnline(patch) {
  const merged = mergePatch(BOOKS, patch.published);
  const titles = Object.values(patch.published || {}).flatMap((cs) => Object.values(cs).map((c) => c.title));
  const message = '发布章节：' + (titles[0] || '新章节') + (titles.length > 1 ? ` 等 ${titles.length} 章` : '');
  return commitBooks(merged, message, patch);
}

function downloadPatch(patch) {
  const blob = new Blob([JSON.stringify(patch)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'novels-patch.json';
  a.click();
}

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cover = (b) => `background:linear-gradient(135deg, ${b.cover[0]}, ${b.cover[1]})`;
const bookById = (id) => BOOKS.find((b) => b.id === id);

// ---- navigation ----
const pages = { shelf: $('#p-shelf'), book: $('#p-book'), reader: $('#reader'), author: $('#p-author') };
let cur = 'shelf';
function go(name) {
  cur = name;
  for (const k in pages) pages[k].classList.toggle('on', k === name);
  $('#back').hidden = name === 'shelf';
  $('#topTitle').textContent = { shelf: '养鬼阁', book: '', reader: '', author: '作者后台' }[name];
  $('#topRight').innerHTML = name === 'shelf' ? '<a href="#author" style="color:var(--accent)">作者</a>' : '';
  window.scrollTo(0, 0);
}
$('#back').onclick = () => location.hash = cur === 'reader' ? '#book' : '#shelf';
addEventListener('hashchange', () => {
  if (!BOOKS.length) return; // 书库还没加载好，交给 boot() 按当前 hash 渲染
  const h = location.hash;
  if (h === '#author') openAuthor();
  else if (h.startsWith('#book/')) openBook(h.slice(6));
  else if (h.startsWith('#reader/')) { const [, bid, cid] = h.split('/'); openReader(bid, cid); }
  else go(h.slice(1) || 'shelf');
});

// ---- bookshelf ----
function renderShelf() {
  $('#shelf').innerHTML = BOOKS.map((b) => {
    const p = progress[b.id];
    const done = b.chapters.filter((c) => c.draft === false).length;
    const pct = p ? Math.round((b.chapters.findIndex((c) => c.id === p.chId) + 1) / b.chapters.length * 100) : 0;
    return `<a class="book" href="#book/${b.id}">
      <div class="cover" style="${cover(b)}">${esc(b.title.slice(0, 6))}</div>
      <div class="bt">${esc(b.title)}${isMine(b) ? '<span class="badge mine">我的</span>' : ''}</div>
      <div class="ba">${esc(b.author)} · ${done} 章${p ? ` · 已读至 ${pct}%` : ''}</div>
    </a>`;
  }).join('');
}
function openBook(id) {
  const b = bookById(id);
  if (!b) return go('shelf');
  $('#topTitle').textContent = b.title;
  const p = progress[id];
  $('#bookMeta').innerHTML = `
    <div class="cover" style="${cover(b)}">${esc(b.title)}</div>
    <div class="info">
      <h1>${esc(b.title)}</h1>
      <div class="sub">${esc(b.author)} · ${b.status}</div>
      <p class="sub" style="margin:8px 0">${esc(b.summary)}</p>
      <div class="tags">${b.tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>
    </div>`;
  $('#toc').innerHTML = b.chapters.map((c) => {
    const d = obj(drafts[b.id])[c.id];
    const isDraft = d ? d.draft : c.draft;
    return `<a href="#reader/${b.id}/${c.id}"><span>${esc(c.title)}${isDraft ? '<span class="badge draft">草稿</span>' : ''}</span><span class="sub">${c.words} 字</span></a>`;
  }).join('');
  go('book');
}

// ---- reader ----
let state = { book: null, ch: null, para: 0 };
function openReader(bookId, chId) {
  const b = bookById(bookId);
  const c = b && b.chapters.find((x) => x.id === chId);
  if (!c) return;
  const d = obj(drafts[bookId])[chId];
  const ch = d ? { title: d.title, body: d.body } : c;
  state = { book: b, ch: c, para: obj(progress[bookId]).chId === chId ? val(obj(progress[bookId]).para, 0) : 0 };
  const paras = ch.body.split('\n');
  state.paras = paras;
  renderSheet();
  go('reader');
}
function renderSheet() {
  const { book, ch, paras, para } = state;
  $('#sheet').innerHTML = `<h3>${esc(ch.title)}</h3>` + paras.map((p, i) => `<p data-i="${i}">${esc(p) || '&nbsp;'}</p>`).join('');
  $('#sheet').style.fontSize = val(state.font, 17);
  const el = $('#sheet');
  el.scrollTop = 0;
  // mark the read paragraph
  const ps = el.querySelectorAll('p');
  ps.forEach((p) => p.style.opacity = Number(p.dataset.i) <= para ? 1 : .55);
  const idx = book.chapters.findIndex((c) => c.id === ch.id);
  $('#prog').style.width = `${Math.round((idx + 1) / book.chapters.length * 100)}%`;
  $('#prevCh').disabled = idx <= 0;
  $('#nextCh').disabled = idx >= book.chapters.length - 1;
  // remember progress
  progress[book.id] = { chId: ch.id, para: state.para };
  store.put('progress', progress);
}
// tap zones: right half of the screen goes on, left half back (a phone held one-handed)
$('#reader .pad') && $('#reader .pad').addEventListener('click', (e) => {
  if (e.target.closest('.ribbon') || e.target.closest('.tools')) return;
  const r = e.currentTarget.getBoundingClientRect();
  if (e.clientX - r.left > r.width / 2) nextPara(); else prevPara();
});
function nextPara() {
  const sheet = $('#sheet');
  const ps = [...sheet.querySelectorAll('p')];
  const at = ps.findIndex((p) => p.getBoundingClientRect().top > 60);
  const next = at + 1 < ps.length ? at + 1 : ps.length - 1;
  if (ps[next]) ps[next].scrollIntoView({ block: 'start' });
  state.para = Math.max(state.para, next);
  ps.forEach((p) => p.style.opacity = Number(p.dataset.i) <= state.para ? 1 : .55);
  progress[state.book.id] = { chId: state.ch.id, para: state.para };
  store.put('progress', progress);
}
function prevPara() {
  const sheet = $('#sheet');
  const ps = [...sheet.querySelectorAll('p')];
  const at = ps.findIndex((p) => p.getBoundingClientRect().top > 60);
  if (at <= 0) { goChapter(-1); return; }
  if (ps[at - 1]) ps[at - 1].scrollIntoView({ block: 'start' });
  state.para = Math.max(0, at - 1);
  ps.forEach((p) => p.style.opacity = Number(p.dataset.i) <= state.para ? 1 : .55);
  progress[state.book.id] = { chId: state.ch.id, para: state.para };
  store.put('progress', progress);
}
function goChapter(d) {
  const idx = state.book.chapters.findIndex((c) => c.id === state.ch.id) + d;
  if (idx < 0 || idx >= state.book.chapters.length) return;
  location.hash = `#reader/${state.book.id}/${state.book.chapters[idx].id}`;
}
$('#prevCh').onclick = () => goChapter(-1);
$('#nextCh').onclick = () => goChapter(1);
$('#tocBtn').onclick = () => location.hash = `#book/${state.book.id}`;
$('#fontDown').onclick = () => { state.font = Math.max(14, (val(state.font, 17)) - 1); $('#sheet').style.fontSize = state.font; };
$('#fontUp').onclick = () => { state.font = Math.min(24, (val(state.font, 17)) + 1); $('#sheet').style.fontSize = state.font; };
$('#nightBtn').onclick = () => { document.body.classList.toggle('dark'); $('#nightBtn').textContent = document.body.classList.contains('dark') ? '☀️' : '🌙'; };

// ---- author ----
let aBook = null, editingId = null;
function renderAuthorBooks() {
  const mine = BOOKS.filter(isMine);
  $('#authorBooks').innerHTML = `<div class="idcard">身份：<b>${esc(nick())}</b> <span class="sub">（本机 · ${esc(userId())}）</span></div>` +
    (mine.length
      ? mine.map((b) => {
          const ds = Object.keys(obj(drafts[b.id])).length;
          return `<div style="display:flex;justify-content:space-between;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-top:10px">
            <div><b>${esc(b.title)}</b><div class="sub">共 ${b.chapters.length} 章 · ${ds} 篇草稿</div></div>
            <button class="btn ghost" style="flex:none;padding:8px 16px" data-book="${b.id}">管理章节</button>
          </div>`;
        }).join('')
      : '<p class="sub" style="margin-top:14px">你还没有书。在下方创建一本，即可开始写作与发布。</p>') +
    `<div style="display:flex;gap:10px;margin-top:14px">
      <input id="newBookTitle" placeholder="新书书名">
      <button class="btn" id="makeBook">创建</button></div>`;
  $('#authorBooks').querySelectorAll('[data-book]').forEach((btn) => btn.onclick = () => openAuthorBook(btn.dataset.book));
  $('#makeBook').onclick = makeBook;
}

// Create a book and commit it straight to the repo, owned by this browser.
async function makeBook() {
  const title = $('#newBookTitle').value.trim();
  if (!title) return;
  if (!token()) return alert('请先在上方配置 GitHub token，新书需要提交到线上书库');
  const btn = $('#makeBook');
  btn.disabled = true; btn.textContent = '创建中…';
  const book = {
    id: 'b' + Date.now(), title, author: nick(), tags: ['原创'], status: '连载中',
    summary: '（简介待补）', cover: ['#2c4a6e', '#4a8f8f'],
    owner: userId(), ownerName: nick(), chapters: [],
  };
  const next = [...BOOKS, book];
  try {
    await commitBooks(next, '新建书籍：' + title, { newBook: book });
    $('#newBookTitle').value = '';
    alert('新书已创建并上线！现在可以为它写章节了。');
    renderAuthorBooks();
  } catch (e) {
    btn.disabled = false; btn.textContent = '创建';
    alert('创建失败：' + e.message + '（未写入线上，请重试）');
  }
}

// 下架整本书：从线上书库移除（仅限本人）
async function unpublishBook() {
  if (!isMine(aBook)) return alert('只能下架自己的书');
  if (!confirm('确定下架《' + aBook.title + '》？这本线的所有章节都会从书库移除，本机草稿也会清除。')) return;
  if (!token()) return alert('请先配置 GitHub token');
  const book = aBook;
  const next = BOOKS.filter((b) => b.id !== book.id);
  try {
    await commitBooks(next, '下架书籍：' + book.title, { unpublish: book.id });
    delete drafts[book.id]; store.put('drafts', drafts);
    delete progress[book.id]; store.put('progress', progress);
    alert('《' + book.title + '》已下架。');
    $('#authorChapters').style.display = 'none';
    $('#authorBooks').style.display = 'block';
    renderAuthorBooks();
    renderShelf();
  } catch (e) {
    alert('下架失败：' + e.message);
  }
}

function openAuthorBook(id) {
  aBook = bookById(id);
  if (!isMine(aBook)) return alert('只能管理自己的书');
  $('#authorBooks').style.display = 'none';
  $('#authorChapters').style.display = 'block';
  renderAuthorChapters();
}
function renderAuthorChapters() {
  const ds = obj(drafts[aBook.id]);
  // 整本书都是本人的，线上章节也可编辑（编辑后重新发布覆盖）
  const list = [...aBook.chapters.map((c) => ({ ...c, mine: true })), ...Object.entries(ds).map(([id, d]) => ({ id, title: d.title, words: d.body.length, mine: true, draft: true }))];
  $('#authorChapters').innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px">
      <h2 style="margin:0">${esc(aBook.title)}</h2>
      <div style="display:flex;gap:6px">
        <button class="btn ghost" style="flex:none;padding:8px 12px" id="aBack">返回</button>
        <button class="btn ghost danger" style="flex:none;padding:8px 12px" id="aUnpub">下架</button>
      </div>
    </div>` +
    list.map((c) => `<div style="display:flex;justify-content:space-between;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-top:8px">
      <div><b>${esc(c.title)}${c.draft ? '<span class="draft-tag">草稿</span>' : ''}</b><div class="sub">${c.words} 字</div></div>
      <div style="display:flex;gap:6px">
        <button class="btn ghost" style="flex:none;padding:7px 12px" data-edit="${c.id}">${c.mine ? '改' : '看'}</button>
        ${c.mine ? `<button class="btn ghost" style="flex:none;padding:7px 12px" data-del="${c.id}">删</button>` : ''}
      </div>
    </div>`).join('') +
    `<button class="newbook" id="newCh">＋ 写新章节</button>`;
  $('#aBack').onclick = () => { $('#authorBooks').style.display = 'block'; $('#authorChapters').style.display = 'none'; };
  $('#aUnpub').onclick = unpublishBook;
  $('#authorChapters').querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => {
    const item = list.find((c) => c.id === b.dataset.edit);
    if (item && item.mine) editChapter(b.dataset.edit); else openReader(aBook.id, b.dataset.edit);
  });
  $('#authorChapters').querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { delete drafts[aBook.id][b.dataset.del]; store.put('drafts', drafts); renderAuthorChapters(); });
  $('#newCh').onclick = () => editChapter(null);
}
function editChapter(chId) {
  editingId = chId;
  const existing = chId ? obj(drafts[aBook.id])[chId] : null;
  $('#authorChapters').style.display = 'none';
  $('#editor').style.display = 'block';
  $('#editor').innerHTML = `
    <h2>${existing ? '改章节' : '写新章节'}</h2>
    <input id="chTitle" placeholder="章节标题（如：第 4 章　鬼市）" value="${existing ? esc(existing.title) : ''}">
    <textarea id="chBody" placeholder="正文…">${existing ? esc(existing.body) : ''}</textarea>
    <div class="bar">
      <button class="btn ghost" id="chCancel">放弃</button>
      <button class="btn" id="chSave">存草稿</button>
      <button class="btn" id="chPublish">发布</button>
    </div>
    <p class="pub-note">发布：若已在作者后台配置 GitHub token，会直接提交到线上（1–2 分钟生效）；未配置则下载 novels-patch.json 作为兜底。存草稿只留在本机。</p>`;
  $('#chCancel').onclick = () => { $('#editor').style.display = 'none'; $('#authorChapters').style.display = 'block'; renderAuthorChapters(); };
  $('#chSave').onclick = () => saveChapter(true);
  $('#chPublish').onclick = () => saveChapter(false);
}
function saveChapter(draft) {
  if (!isMine(aBook)) return alert('只能编辑自己书里的章节');
  const title = $('#chTitle').value.trim();
  const body = $('#chBody').value;
  if (!title || !body.trim()) return alert('标题和正文都要有');
  drafts[aBook.id] = obj(drafts[aBook.id]);
  const id = val(editingId, 'ch' + Date.now());
  drafts[aBook.id][id] = { title, body, draft };
  store.put('drafts', drafts);
  // publish: try auto-publish first, fall back to downloading the patch
  if (!draft) {
    const patch = { published: { [aBook.id]: { [id]: { title, body, words: body.length, draft: false } } } };
    const pubBtn = $('#chPublish');
    if (pubBtn) { pubBtn.disabled = true; pubBtn.textContent = '发布中…'; }
    publishOnline(patch).then(() => {
      alert('已发布上线！稍等 1–2 分钟，线上读者即可看到新章节。');
      // 清掉本机已发布的草稿，避免重复显示
      if (drafts[aBook.id]) { delete drafts[aBook.id][id]; store.put('drafts', drafts); }
      $('#editor').style.display = 'none';
      $('#authorChapters').style.display = 'block';
      renderAuthorChapters();
    }).catch((e) => {
      if (pubBtn) { pubBtn.disabled = false; pubBtn.textContent = '发布'; }
      downloadPatch(patch);
      const hint = e.code === 'no-token'
        ? '尚未配置 GitHub token，已下载 novels-patch.json 作为兜底。可到作者后台顶部填入 token 后重试，或把文件发给我手动合并。'
        : '自动发布失败（' + e.message + '），已下载 novels-patch.json 作为兜底——可发给我手动合并。';
      alert(hint);
    });
    return; // keep editor visible until the async result arrives
  } else {
    alert('草稿已存（本机）');
  }
  $('#editor').style.display = 'none';
  $('#authorChapters').style.display = 'block';
  renderAuthorChapters();
}
function openAuthor() {
  go('author');
  // 昵称
  const nickInput = $('#nickInput');
  if (nickInput) {
    nickInput.value = nick();
    const saveNick = $('#saveNick');
    if (saveNick) saveNick.onclick = () => {
      const v = nickInput.value.trim();
      if (v) { store.put('nick', v); alert('昵称已保存'); renderAuthorBooks(); }
    };
  }
  // 回填已保存的 token（只显示是否配置，不回显明文到页面文本）
  const gh = $('#ghToken');
  if (gh) gh.value = token();
  const hint = $('#tokenHint');
  if (hint) {
    hint.textContent = token()
      ? '✓ 已在本机保存 token，点「发布」将自动提交到线上。留空并保存可清除。'
      : '自动发布需填一个 GitHub token（classic 勾 repo，或 fine-grained 给本仓库 Contents 读写）。只存在这台设备，不会写进网站源码。';
    hint.classList.toggle('ok', !!token());
  }
  const save = $('#saveToken');
  if (save) save.onclick = () => {
    store.put('token', gh.value.trim());
    const ok = !!token();
    hint.textContent = ok ? '✓ 已保存 token，点「发布」将自动提交到线上。' : '已清除 token，发布会回到下载 patch 文件的方式。';
    hint.classList.toggle('ok', ok);
    alert(ok ? 'token 已保存到本机' : 'token 已清除');
  };
  renderAuthorBooks();
}

// boot —— 书库已随页面同步加载，直接渲染
function boot() {
  window.__APP_OK__ = true; // 自检标记：脚本已成功执行
  if (!BOOKS.length) {
    $('#shelf').innerHTML = '<p class="sub" style="padding:20px">书库加载失败，请下拉刷新重试。</p>';
    return;
  }
  renderShelf();
  go(location.hash.slice(1) || 'shelf');
}
boot();
