// 养鬼阁 — a novel platform: read on the phone, write chapters in the browser.
// What is written is kept on the device (drafts) and handed over as a data file when published;
// the site's books are served from data/novels.json.
const $ = (s) => document.querySelector(s);
const BOOKS = await fetch('data/novels.json').then((r) => r.json());
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('yg-' + k)) ?? d; } catch { return d; } },
  put(k, v) { localStorage.setItem('yg-' + k, JSON.stringify(v)); },
};
const drafts = store.get('drafts', {}); // { bookId: { chId: {title, body, draft} } }
const progress = store.get('progress', {}); // { bookId: { chId, para } }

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
      <div class="bt">${esc(b.title)}</div>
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
    const d = drafts[b.id]?.[c.id];
    const isDraft = d ? d.draft : c.draft;
    return `<a href="#reader/${b.id}/${c.id}"><span>${esc(c.title)}${isDraft ? '<span class="badge draft">草稿</span>' : ''}</span><span class="sub">${c.words} 字</span></a>`;
  }).join('');
  go('book');
}

// ---- reader ----
let state = { book: null, ch: null, para: 0 };
function openReader(bookId, chId) {
  const b = bookById(bookId);
  const c = b?.chapters.find((x) => x.id === chId);
  if (!c) return;
  const d = drafts[bookId]?.[chId];
  const ch = d ? { title: d.title, body: d.body } : c;
  state = { book: b, ch: c, para: progress[bookId]?.chId === chId ? (progress[bookId]?.para ?? 0) : 0 };
  const paras = ch.body.split('\n');
  state.paras = paras;
  renderSheet();
  go('reader');
}
function renderSheet() {
  const { book, ch, paras, para } = state;
  $('#sheet').innerHTML = `<h3>${esc(ch.title)}</h3>` + paras.map((p, i) => `<p data-i="${i}">${esc(p) || '&nbsp;'}</p>`).join('');
  $('#sheet').style.fontSize = state.font ?? 17;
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
$('#reader .pad')?.addEventListener('click', (e) => {
  if (e.target.closest('.ribbon') || e.target.closest('.tools')) return;
  const r = e.currentTarget.getBoundingClientRect();
  if (e.clientX - r.left > r.width / 2) nextPara(); else prevPara();
});
function nextPara() {
  const sheet = $('#sheet');
  const ps = [...sheet.querySelectorAll('p')];
  const at = ps.findIndex((p) => p.getBoundingClientRect().top > 60);
  const next = at + 1 < ps.length ? at + 1 : ps.length - 1;
  ps[next]?.scrollIntoView({ block: 'start' });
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
  ps[at - 1]?.scrollIntoView({ block: 'start' });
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
$('#fontDown').onclick = () => { state.font = Math.max(14, (state.font ?? 17) - 1); $('#sheet').style.fontSize = state.font; };
$('#fontUp').onclick = () => { state.font = Math.min(24, (state.font ?? 17) + 1); $('#sheet').style.fontSize = state.font; };
$('#nightBtn').onclick = () => { document.body.classList.toggle('dark'); $('#nightBtn').textContent = document.body.classList.contains('dark') ? '☀️' : '🌙'; };

// ---- author ----
let aBook = null, editingId = null;
function renderAuthorBooks() {
  $('#authorBooks').innerHTML = BOOKS.map((b) => {
    const ds = Object.keys(drafts[b.id] ?? {}).length;
    return `<div style="display:flex;justify-content:space-between;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-top:10px">
      <div><b>${esc(b.title)}</b><div class="sub">共 ${b.chapters.length} 章 · ${ds} 篇草稿</div></div>
      <button class="btn ghost" style="flex:none;padding:8px 16px" data-book="${b.id}">管理章节</button>
    </div>`;
  }).join('') + `<div style="display:flex;gap:10px;margin-top:10px">
      <input id="newBookTitle" placeholder="新书书名">
      <button class="btn" id="makeBook">创建</button></div>`;
  $('#authorBooks').querySelectorAll('[data-book]').forEach((btn) => btn.onclick = () => openAuthorBook(btn.dataset.book));
  $('#makeBook').onclick = () => {
    const t = $('#newBookTitle').value.trim();
    if (!t) return;
    BOOKS.push({ id: 'b' + Date.now(), title: t, author: 'me', tags: ['未分类'], status: '连载中', summary: '（简介待补）', cover: ['#2c4a6e', '#4a8f8f'], chapters: [] });
    fetch('data/novels.json').then(() => {});
    localStorage.setItem('yg-newbook', JSON.stringify(BOOKS[BOOKS.length - 1]));
    alert('书已建在本地（演示环境新书不进线上库）；发布时随数据文件一起提交');
    $('#newBookTitle').value = '';
  };
}
function openAuthorBook(id) {
  aBook = bookById(id);
  $('#authorBooks').style.display = 'none';
  $('#authorChapters').style.display = 'block';
  renderAuthorChapters();
}
function renderAuthorChapters() {
  const ds = drafts[aBook.id] ?? {};
  const list = [...aBook.chapters.map((c) => ({ ...c, mine: false })), ...Object.entries(ds).map(([id, d]) => ({ id, title: d.title, words: d.body.length, mine: true, draft: true }))];
  $('#authorChapters').innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><h2>${esc(aBook.title)}</h2><button class="btn ghost" style="flex:none;padding:8px 14px" id="aBack">返回</button></div>` +
    list.map((c) => `<div style="display:flex;justify-content:space-between;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-top:8px">
      <div><b>${esc(c.title)}${c.draft ? '<span class="draft-tag">草稿</span>' : ''}</b><div class="sub">${c.words} 字</div></div>
      <div style="display:flex;gap:6px">
        <button class="btn ghost" style="flex:none;padding:7px 12px" data-edit="${c.id}">${c.mine ? '改' : '看'}</button>
        ${c.mine ? `<button class="btn ghost" style="flex:none;padding:7px 12px" data-del="${c.id}">删</button>` : ''}
      </div>
    </div>`).join('') +
    `<button class="newbook" id="newCh">＋ 写新章节</button>`;
  $('#aBack').onclick = () => { $('#authorBooks').style.display = 'block'; $('#authorChapters').style.display = 'none'; };
  $('#authorChapters').querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => {
    const item = list.find((c) => c.id === b.dataset.edit);
    if (item?.mine) editChapter(b.dataset.edit); else openReader(aBook.id, b.dataset.edit);
  });
  $('#authorChapters').querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { delete drafts[aBook.id][b.dataset.del]; store.put('drafts', drafts); renderAuthorChapters(); });
  $('#newCh').onclick = () => editChapter(null);
}
function editChapter(chId) {
  editingId = chId;
  const existing = chId ? drafts[aBook.id]?.[chId] : null;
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
    <p class="pub-note">发布会把这一章打包成数据文件（novels-patch.json）下载——把它发给我，我合并进站点，线上读者就看到新章节了。存草稿只留在本机。</p>`;
  $('#chCancel').onclick = () => { $('#editor').style.display = 'none'; $('#authorChapters').style.display = 'block'; renderAuthorChapters(); };
  $('#chSave').onclick = () => saveChapter(true);
  $('#chPublish').onclick = () => saveChapter(false);
}
function saveChapter(draft) {
  const title = $('#chTitle').value.trim();
  const body = $('#chBody').value;
  if (!title || !body.trim()) return alert('标题和正文都要有');
  drafts[aBook.id] = drafts[aBook.id] ?? {};
  const id = editingId ?? ('ch' + Date.now());
  drafts[aBook.id][id] = { title, body, draft };
  store.put('drafts', drafts);
  // publish: hand the chapter over as a data file
  if (!draft) {
    const patch = { published: { [aBook.id]: { [id]: { title, body, words: body.length, draft: false } } } };
    const blob = new Blob([JSON.stringify(patch)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'novels-patch.json';
    a.click();
    alert('已生成 novels-patch.json 并下载——发给我，合并后线上读者即可看到');
  } else {
    alert('草稿已存（本机）');
  }
  $('#editor').style.display = 'none';
  $('#authorChapters').style.display = 'block';
  renderAuthorChapters();
}
function openAuthor() { go('author'); renderAuthorBooks(); }

// boot
renderShelf();
go(location.hash.slice(1) || 'shelf');
