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
if (!Object.assign) Object.assign = function(t){ for (var s=1; s<arguments.length; s++){ var src=arguments[s]; if (src) for (var k in src) if (src.hasOwnProperty(k)) t[k]=src[k]; } return t; };
// Promise.prototype.finally polyfill（老 WebView 缺此方法时 .finally() 会中断脚本）
if (typeof Promise !== 'undefined' && !Promise.prototype.finally) {
  Promise.prototype.finally = function(cb) {
    var P = this.constructor;
    return this.then(function(v){ return P.resolve(cb()).then(function(){ return v; }); },
                    function(e){ return P.resolve(cb()).then(function(){ throw e; }); });
  };
}
if (!Object.values) Object.values = function(o){ var r=[]; for (var k in o) if (o.hasOwnProperty(k)) r.push(o[k]); return r; };

var $ = function(s) { return document.querySelector(s); };
var esc = function(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){ return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]; }); };

// ---- 应用内弹窗组件（替代原生 alert/confirm/prompt）----
var toastTimer = null;
function toast(msg) {
  var el = document.getElementById('uiToast'); if (!el) return;
  el.textContent = String(msg == null ? '' : msg);
  el.style.display = 'block';
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){ el.style.display = 'none'; }, 2600);
}
var uiDialogResolve = null;
function uiCloseDialog(result) {
  var mask = document.getElementById('uiDialogMask'), box = document.getElementById('uiDialog');
  if (mask) mask.style.display = 'none';
  if (box) box.style.display = 'none';
  var r = uiDialogResolve; uiDialogResolve = null;
  if (r) r(result);
}
// opts: {title, message, input, defaultValue, okText, cancelText, danger}
function uiDialog(opts) {
  opts = opts || {};
  return new Promise(function(resolve) {
    uiDialogResolve = resolve;
    var title = document.getElementById('uiDialogTitle'), msg = document.getElementById('uiDialogMsg');
    var inp = document.getElementById('uiDialogInput'), ok = document.getElementById('uiDialogOk');
    var cancel = document.getElementById('uiDialogCancel');
    var mask = document.getElementById('uiDialogMask'), box = document.getElementById('uiDialog');
    if (title) title.textContent = opts.title || '提示';
    if (msg) { msg.textContent = opts.message || ''; msg.style.display = opts.message ? 'block' : 'none'; }
    if (inp) { inp.style.display = opts.input ? 'block' : 'none'; inp.value = opts.defaultValue || ''; }
    if (ok) { ok.textContent = opts.okText || '确定'; ok.className = 'btn' + (opts.danger ? ' danger' : ''); }
    if (cancel) cancel.style.display = opts.input || opts.cancelText !== undefined ? '' : 'none';
    if (mask) mask.style.display = 'block';
    if (box) box.style.display = 'block';
    if (opts.input && inp) setTimeout(function(){ try { inp.focus(); } catch(e){} }, 30);
  });
}
function uiConfirm(message, opts) { return uiDialog(Object.assign({ message: message, cancelText: '取消' }, opts || {})); }
function uiPrompt(message, defaultValue) { return uiDialog({ message: message, input: true, defaultValue: defaultValue || '' }); }
(function bindUiDialog(){
  var mask = document.getElementById('uiDialogMask');
  var ok = document.getElementById('uiDialogOk'), cancel = document.getElementById('uiDialogCancel'), inp = document.getElementById('uiDialogInput');
  if (mask) mask.onclick = function(){ uiCloseDialog(null); }; // 点遮罩=取消/关闭
  if (cancel) cancel.onclick = function(){ uiCloseDialog(null); };
  if (ok) ok.onclick = function(){
    if (inp && inp.style.display !== 'none') uiCloseDialog(inp.value.trim());
    else uiCloseDialog(true);
  };
  if (inp) inp.addEventListener('keydown', function(e){ if (e.key === 'Enter') uiCloseDialog(inp.value.trim()); });
})();
// ---- 按钮 loading 状态：点击显示"XX中…"并禁用，成功/失败都复原，防重复点击 ----
// 用法：withBtnLoading(btn, '登录中…', async function(){ ... })
// 注意：fn 内若先弹 uiConfirm/uiPrompt 且用户取消，会在 fn 返回后自动复原；
//       若异步期间按钮被重新渲染（脱离 DOM），复原时跳过，避免影响新元素。
async function withBtnLoading(btn, busyText, fn) {
  if (!btn) return fn();
  if (btn._busy) return; // 防重复点击
  btn._busy = true;
  var origHtml = btn.innerHTML, origDisabled = btn.disabled;
  btn.disabled = true;
  btn.textContent = busyText || '处理中…';
  try { return await fn(); }
  finally {
    btn._busy = false;
    if (btn.parentNode) { btn.innerHTML = origHtml; btn.disabled = origDisabled; }
  }
}
// 滚动到元素顶部：老浏览器 WebView 只支持 boolean 参数，传 {block:'start'} 会失效/报错，做兼容降级
function scrollToStart(el) {
  if (!el) return;
  try { el.scrollIntoView({ block: 'start' }); }
  catch(e) { try { el.scrollIntoView(true); } catch(e2) {} }
}
// 封面：字符串=data URL 本地图片；数组=旧渐变色（兼容）
var cover = function(b) {
  var c = b.cover;
  if (typeof c === 'string' && c.indexOf('data:image') === 0) return "background-image:url('" + c + "');background-size:cover;background-position:center";
  var g = Array.isArray(c) && c.length === 2 ? c : ['#2c4a6e','#4a8f8f'];
  return 'background:linear-gradient(135deg,' + g[0] + ',' + g[1] + ')';
};
// 封面选择器：上传本地图片 → canvas 压缩为 data URL；无图片则用默认渐变色
var DEFAULT_COVER = ['#2c4a6e', '#4a8f8f'];
function coverPickerHtml(prefix, current) {
  var isImg = typeof current === 'string' && current.indexOf('data:image') === 0;
  var style = isImg ? "background-image:url('" + current + "');background-size:cover;background-position:center"
                    : 'background:linear-gradient(135deg,' + (Array.isArray(current) ? current[0] : DEFAULT_COVER[0]) + ',' + (Array.isArray(current) ? current[1] : DEFAULT_COVER[1]) + ')';
  return '<div class="cover-picker" data-prefix="' + prefix + '">' +
    '<div class="cover-picker-preview" id="' + prefix + 'Preview" style="' + style + '">点击上传封面图片</div>' +
    '<input type="file" id="' + prefix + 'File" accept="image/*" style="display:none">' +
    '<input type="hidden" id="' + prefix + 'Data" value="' + (isImg ? esc(current) : '') + '">' +
    '<div class="cover-custom"><button type="button" class="btn ghost" id="' + prefix + 'Pick" style="flex:none;padding:7px 14px">选择图片</button>' +
    '<button type="button" class="btn ghost" id="' + prefix + 'Clear" style="flex:none;padding:7px 14px">用默认封面</button>' +
    '<span class="sub">建议竖版图，自动压缩</span></div>' +
    '</div>';
}
function bindCoverPicker(prefix) {
  var pick = $('#' + prefix + 'Pick'), file = $('#' + prefix + 'File'), clear = $('#' + prefix + 'Clear');
  var pv = $('#' + prefix + 'Preview');
  if (pv) pv.onclick = function(){ if (file) file.click(); };
  if (pick) pick.onclick = function(){ if (file) file.click(); };
  if (clear) clear.onclick = function() {
    var data = $('#' + prefix + 'Data'); if (data) data.value = '';
    if (pv) pv.style.cssText = 'background:linear-gradient(135deg,' + DEFAULT_COVER[0] + ',' + DEFAULT_COVER[1] + ')';
  };
  if (file) file.onchange = function(e) {
    var f = e.target.files && e.target.files[0];
    e.target.value = ''; // 选完即清空，允许重复选择同一文件（否则第二次点无反应）
    if (!f) return;
    compressImage(f, function(dataUrl) {
      var data = $('#' + prefix + 'Data'); if (data) data.value = dataUrl;
      if (pv) pv.style.cssText = 'background-image:url("' + dataUrl + '");background-size:cover;background-position:center';
    });
  };
}
// 把图片压缩成固定尺寸 data URL（JPEG，控制体积）
function compressImage(file, cb) {
  var reader = new FileReader();
  reader.onload = function() {
    var img = new Image();
    img.onload = function() {
      var maxW = 300, maxH = 420;
      var w = img.width, h = img.height;
      var scale = Math.min(maxW / w, maxH / h, 1);
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#2c4a6e'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      cb(canvas.toDataURL('image/jpeg', 0.75));
    };
    img.onerror = function(){ toast('图片读取失败'); };
    img.src = reader.result;
  };
  reader.onerror = function(){ toast('图片读取失败'); };
  reader.readAsDataURL(file);
}
function readCoverPicker(prefix) {
  var data = $('#' + prefix + 'Data');
  return data && data.value ? data.value : DEFAULT_COVER.slice();
}

// ---- 配置 ----
var SUPA_URL = (window.__SUPA_URL__ || '').replace(/\/$/, '');
var SUPA_ANON = window.__SUPA_ANON__ || '';
var SUPA_READY = SUPA_URL.indexOf('YOUR_PROJECT') < 0 && SUPA_ANON.indexOf('YOUR_ANON') < 0 && !!SUPA_URL && !!SUPA_ANON;

var store = {
  get: function(k, d) { try { return val(JSON.parse(localStorage.getItem('yg-' + k)), d); } catch(e) { return d; } },
  put: function(k, v, quiet) {
    try { localStorage.setItem('yg-' + k, JSON.stringify(v)); return true; }
    catch(e) {
      // quiet=true 用于发布成功后的草稿清理：线上已成功，不再弹「存储已满」误导用户
      if (!quiet) {
        try { toast('本机存储空间已满，请删除部分草稿、本地导入的小说或换张更小的头像'); } catch(e2){}
      }
      console.error('本地存储写入失败', k, e);
      return false;
    }
  },
  del: function(k) { localStorage.removeItem('yg-' + k); }
};
// 草稿按章独立 key 存储（yg-draft-<bookId>|<chId>），避免整本草稿一个大 key 反复重写撑爆 localStorage
function draftKey(bookId, chId) { return 'draft-' + bookId + '|' + chId; }
function saveDraftEntry(bookId, chId, entry) { return store.put(draftKey(bookId, chId), entry); }
function removeDraftEntry(bookId, chId) { store.del(draftKey(bookId, chId)); }
function removeBookDrafts(bookId) {
  var prefix = 'yg-draft-' + bookId + '|', keys = [];
  for (var i = 0; i < localStorage.length; i++) {
    var k = localStorage.key(i);
    if (k && k.indexOf(prefix) === 0) keys.push(k);
  }
  keys.forEach(function(k){ localStorage.removeItem(k); });
}
function loadDrafts() {
  var d = {}, prefix = 'yg-draft-';
  for (var i = 0; i < localStorage.length; i++) {
    var k = localStorage.key(i);
    if (!k || k.indexOf(prefix) !== 0) continue;
    var sep = k.indexOf('|', prefix.length);
    if (sep < 0) continue;
    var bid = k.slice(prefix.length, sep), cid = k.slice(sep + 1);
    var entry = null;
    try { entry = JSON.parse(localStorage.getItem(k)); } catch(e) {}
    if (entry) { d[bid] = obj(d[bid]); d[bid][cid] = entry; }
  }
  // 迁移旧版单一 yg-drafts（按章写回后删除旧键）
  var old = store.get('drafts', null);
  if (old && typeof old === 'object') {
    Object.keys(old).forEach(function(bid){
      var chs = obj(old[bid]);
      Object.keys(chs).forEach(function(cid){ saveDraftEntry(bid, cid, chs[cid]); });
    });
    localStorage.removeItem('yg-drafts');
  }
  return d;
}
var drafts = loadDrafts();
var progress = store.get('progress', {});
var shelfIds = store.get('shelf', []); // 书架收藏的书 id 列表（本机）
var LOCAL_BOOKS = store.get('localbooks', []); // 本机导入的书（只给自己看，不上服务器、不进书城）
migrateLocalBooks(); // 兼容旧版本地书：补章节 id、正文迁入统一缓存
var session = store.get('session', null);
var me = function() { return session && session.user ? session.user : null; };
var myUid = function() { var u = me(); return u ? u.id : null; };
// 用户资料：昵称/头像按账户绑定（云端 profiles 表）。登录后由 sbLoadProfile() 填充。
var profile = { nick: '', avatar: '' };
var displayName = function() { return profile.nick || (me() ? me().email.split('@')[0] : '读者'); };
var myAvatar = function() { return profile.avatar || ''; }; // 当前账户头像 data URL，默认空
var isAdmin = false; // 当前登录用户是否管理员（登录后从 admins 表判定）

// 头像 HTML：有图显示图片，无图显示空占位圆（默认头像为空，不显示文字）
function avatarHtml(size, extraClass) {
  var av = myAvatar();
  var cls = 'avatar' + (extraClass ? ' ' + extraClass : '');
  var st = 'width:' + size + 'px;height:' + size + 'px';
  if (av) return '<span class="' + cls + '" style="' + st + '"><img src="' + av + '" alt=""></span>';
  return '<span class="' + cls + ' avatar-empty" style="' + st + '"></span>';
}
// 全站用户资料字典（uid -> {nick, avatar}），profiles 表所有人可读，用于任意名字旁配对应头像
var userProfiles = {};
var userProfilesLoaded = false;
var userProfilesPromise = null;
async function loadUserProfiles() {
  if (!SUPA_READY) return;
  if (userProfilesPromise) return userProfilesPromise;
  userProfilesPromise = (async function(){
    try {
      var rows = await supaFetch('/rest/v1/profiles?select=user_id,nick,avatar', { auth: false });
      (rows || []).forEach(function(r){ if (r && r.user_id) userProfiles[r.user_id] = { nick: r.nick || '', avatar: r.avatar || '' }; });
      userProfilesLoaded = true;
      if (notifyRowsCache && notifyRowsCache.length) renderNotifications(notifyRowsCache);
    } catch(e) {} finally { userProfilesPromise = null; }
  })();
  return userProfilesPromise;
}
// 需要展示他人头像时确保字典已就绪（首屏错峰加载后的兜底）
function ensureUserProfiles() { if (!userProfilesLoaded) loadUserProfiles(); }
// 指定 uid+名字 的「头像+名字」组合：有真实头像显示图片，否则显示首字占位圆；名字优先用资料里的昵称
function avatarForUser(uid, name, size, extraClass) {
  size = size || 22;
  var p = (uid && userProfiles[uid]) || {};
  var av = (uid === myUid()) ? myAvatar() : (p.avatar || '');
  if (av) return '<span class="avatar ' + (extraClass || 'ava-inline') + '" style="width:' + size + 'px;height:' + size + 'px"><img src="' + av + '" alt=""></span>';
  var initial = (name || p.nick || '?').slice(0, 1);
  return '<span class="avatar avatar-initial ' + (extraClass || 'ava-inline') + '" style="width:' + size + 'px;height:' + size + 'px">' + esc(initial) + '</span>';
}
function userAvatarTag(uid, name, size, extraClass) {
  var p = (uid && userProfiles[uid]) || {};
  var nm = esc(name || p.nick || '读者');
  return '<span class="name-with-avatar">' + avatarForUser(uid, name, size, extraClass) + '<span>' + nm + '</span></span>';
}
// 从 admins 表判断当前用户是否管理员；未登录或读不到则视为非管理员
async function sbCheckAdmin() {
  var uid = myUid();
  isAdmin = false;
  if (!SUPA_READY || !uid) return isAdmin;
  try {
    var rows = await supaFetch('/rest/v1/admins?user_id=eq.' + encodeURIComponent(uid) + '&select=user_id');
    isAdmin = Array.isArray(rows) && rows.length > 0;
  } catch(e) { isAdmin = false; }
  // 管理员需要订阅全表 books（收其他作者新发布/更新的章节）；身份判定后若订阅模式不同则重建
  if (typeof sessionRealtime !== 'undefined' && sessionRealtime && sessionRealtime.isAdmin !== isAdmin) {
    stopSessionRealtime(); startSessionRealtime();
  }
  return isAdmin;
}

// 清理本机所有按 uid 缓存的资料（退出/被挤下线时调用，避免多账户头像 data URL 累积占满 localStorage）
function pruneProfileCache() {
  try {
    var del = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf('yg-profile-') === 0) del.push(k);
    }
    for (var j = 0; j < del.length; j++) localStorage.removeItem(del[j]);
  } catch(e) {}
}

// ---- 用户资料：昵称/头像按账户绑定（云端 profiles 表）----
// 从云端加载当前账户资料；本地缓存按 uid 存，离线时降级读取；旧版本地 nick/avatar 首次登录自动迁移。
async function sbLoadProfile() {
  var uid = myUid();
  if (!SUPA_READY || !uid) { profile = { nick: '', avatar: '' }; return; }
  try {
    var rows = await supaFetch('/rest/v1/profiles?user_id=eq.' + encodeURIComponent(uid) + '&select=nick,avatar', { auth: true });
    var row = rows && rows[0];
    if (row) {
      profile = { nick: row.nick || '', avatar: row.avatar || '' };
      store.del('nick'); store.del('avatar'); // 云端有权威记录，清理旧键避免串到别的账户
    } else {
      // 云端无记录：迁移旧版本机数据（yg-nick / yg-avatar 仅作一次性来源），或读本地按 uid 缓存
      var oldNick = store.get('nick', ''), oldAvatar = store.get('avatar', '');
      var cached = store.get('profile-' + uid, null);
      profile = {
        nick: oldNick || (cached && cached.nick) || '',
        avatar: oldAvatar || (cached && cached.avatar) || ''
      };
      store.del('nick'); store.del('avatar'); // 迁移后清除旧键，切换账户不再误读
      if (profile.nick || profile.avatar) await sbSaveProfile(); // 上传迁移
    }
    store.put('profile-' + uid, profile); // 按 uid 缓存，避免多账户串味
  } catch(e) {
    // 网络失败：用本机按 uid 缓存降级
    var c = store.get('profile-' + uid, null);
    profile = c ? { nick: c.nick || '', avatar: c.avatar || '' } : { nick: store.get('nick', ''), avatar: store.get('avatar', '') };
  }
}
// 保存当前账户资料到云端 + 本地缓存
async function sbSaveProfile() {
  var uid = myUid();
  if (uid) store.put('profile-' + uid, profile); // 只写按 uid 隔离的缓存，不再写旧全局键
  if (!SUPA_READY || !uid) return;
  try {
    await supaFetch('/rest/v1/profiles', {
      method: 'POST', auth: true,
      headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: uid, nick: profile.nick, avatar: profile.avatar, updated_at: new Date().toISOString() })
    });
  } catch(e) { console.error('保存用户资料失败', e); }
}

// ---- 数据：静态公版书 + Supabase 用户书 ----
var PUBLIC_BOOKS = Array.isArray(window.__NOVELS__) ? window.__NOVELS__ : [];
var USER_BOOKS = [];
var BOOKS = [];
function rebuildBooks() { BOOKS = PUBLIC_BOOKS.concat(USER_BOOKS, LOCAL_BOOKS); }

// 书城「随便看看」随机 6 本（公版优先，不足补用户书）；「最新发布」最近 7 天内的 6 本
var CITY_REROLL_N = 6;
var LATEST_DAYS = 7;
var cityPublicPick = null;
var cityLatestPick = null;
function shuffleIds(arr) {
  var ids = arr.slice();
  for (var i = ids.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var tmp = ids[i]; ids[i] = ids[j]; ids[j] = tmp;
  }
  return ids;
}
function avoidPrevious(ids, avoid, n) {
  if (avoid && avoid.length) {
    var fresh = ids.filter(function(id){ return avoid.indexOf(id) < 0; });
    if (fresh.length >= Math.min(n, ids.length)) ids = fresh.concat(ids.filter(function(id){ return avoid.indexOf(id) >= 0; }));
  }
  return ids.slice(0, n);
}
function hasChapters(b) { return (b && b.chapterCount > 0) || visibleChapters(b).length > 0; }
function pickPublicCity(avoid) {
  // 公版书优先，不足 6 本时用用户书补齐（保证测试/小书库也有内容）
  var pub = shuffleIds(PUBLIC_BOOKS.filter(hasChapters).map(function(b){ return b.id; }));
  var usr = shuffleIds(USER_BOOKS.filter(function(b){ return visibleChapters(b).length > 0; }).map(function(b){ return b.id; }));
  cityPublicPick = avoidPrevious(pub.concat(usr), avoid, CITY_REROLL_N);
  return cityPublicPick;
}
function latestCandidates() {
  var cutoff = Date.now() - LATEST_DAYS * 86400000;
  return shuffleIds(USER_BOOKS.filter(function(b) {
    if (!b.created_at || visibleChapters(b).length === 0) return false;
    var t = new Date(b.created_at).getTime();
    return !isNaN(t) && t >= cutoff;
  }).map(function(b){ return b.id; }));
}
function pickLatestCity(avoid) {
  cityLatestPick = avoidPrevious(latestCandidates(), avoid, CITY_REROLL_N);
  return cityLatestPick;
}

// 正文缓存：公版书按章拆在 data/books/<id>/<chId>.js 按需加载；本地导入书正文统一缓存到 yg-body-<id>
// 统一缓存体系中，公版书受 LRU 上限保护，本地书常驻（用户自己导入，不能被淘汰），且正文只存一份省空间
var BODY_CACHE_MAX = 4; // 公版书本地最多缓存 4 本正文（约 1.2MB），LRU 淘汰，避免占满 localStorage
function isLocalBookId(id) { return typeof id === 'string' && id.indexOf('local-') === 0; }
function isPublicBookId(id) { return PUBLIC_BOOKS.some(function(x){ return x.id === id; }); }
function buildAssetVer() {
  var el = document.getElementById('buildVer');
  var m = el && el.textContent.match(/-([a-f0-9]{8})$/);
  return m ? m[1] : '';
}
function applyPublicBody(b, bd) {
  if (!bd) return;
  window.__BOOK_BODIES__ = window.__BOOK_BODIES__ || {};
  var cur = window.__BOOK_BODIES__[b.id] = window.__BOOK_BODIES__[b.id] || {}; // 增量合并，按章加载不覆盖已加载章节
  Object.keys(bd).forEach(function(k){ cur[k] = bd[k]; });
  (b.chapters || []).forEach(function(c){ if (cur[c.id] !== undefined) c.body = cur[c.id]; });
}
function mergeBodyCache(bookId, chId, body) {
  var cur = store.get('body-' + bookId, null);
  if (!cur || cur.__v !== buildAssetVer()) cur = { __v: buildAssetVer() };
  cur[chId] = body;
  cachePublicBody(bookId, cur); // 合并单章进按书缓存并刷新 LRU
}
function putBodyCache(k, v) { try { localStorage.setItem('yg-' + k, JSON.stringify(v)); return true; } catch(e) { return false; } }
function cacheBody(bookId, bd, local) {
  if (!bd) return false;
  var wrapped = Object.assign({}, bd, { __v: buildAssetVer() });
  if (!putBodyCache('body-' + bookId, wrapped)) return false; // 容量不足则放弃缓存，不影响阅读
  if (!local) {
    var lru = store.get('body-lru', []).filter(function(x){ return x !== bookId && !isLocalBookId(x); });
    lru.push(bookId);
    while (lru.length > BODY_CACHE_MAX) { var old = lru.shift(); store.del('body-' + old); }
    store.put('body-lru', lru);
  }
  return true;
}
function cachePublicBody(bookId, bd) { return cacheBody(bookId, bd, false); }
function cacheLocalBody(bookId, bd) { return cacheBody(bookId, bd, true); }
// 把本地书正文从 yg-body-<id> 合并回内存章节对象（按需调用，避免启动加载全部导入书正文）
function hydrateLocalBody(bookId) {
  if (!isLocalBookId(bookId)) return true;
  var b = LOCAL_BOOKS.find(function(x){ return x.id === bookId; });
  if (!b) return true;
  var cached = store.get('body-' + bookId, null);
  if (cached) {
    (b.chapters || []).forEach(function(c){ if (cached[c.id] !== undefined) c.body = cached[c.id]; });
    return true;
  }
  // 兼容旧版本地书（正文仍在 yg-localbooks 中）：回填缓存
  var bd = {};
  (b.chapters || []).forEach(function(c){ if (c.body !== undefined) bd[c.id] = c.body; });
  return Object.keys(bd).length ? cacheLocalBody(bookId, bd) : false;
}
// 旧版本地书迁移：补齐章节 id（目录/缓存键依赖），把正文从书目迁到统一缓存
function migrateLocalBooks() {
  var changed = false;
  LOCAL_BOOKS.forEach(function(b) {
    if (!Array.isArray(b.chapters)) return;
    var hasBody = false;
    b.chapters.forEach(function(c, i) {
      if (!c.id) { c.id = 'c' + (i + 1); changed = true; }
      if (c.body !== undefined) hasBody = true;
    });
    if (hasBody) {
      var bd = {};
      b.chapters.forEach(function(c){ if (c.body !== undefined) bd[c.id] = c.body; });
      if (cacheLocalBody(b.id, bd)) {
        b.chapters.forEach(function(c){ delete c.body; });
        changed = true;
      }
    }
  });
  if (changed) store.put('localbooks', LOCAL_BOOKS);
}
var chapterBodyPromises = {};
var catalogPromises = {};
// 公版书章节目录按书懒加载：data/catalog/<id>.js（约 1~5KB/本），避免首屏 novels.js 膨胀
function ensureCatalog(bookId) {
  var b = PUBLIC_BOOKS.find(function(x){ return x.id === bookId; });
  if (!b || (b.chapters && b.chapters.length) || !b.chapterCount) return Promise.resolve(true);
  if (catalogPromises[bookId]) return catalogPromises[bookId];
  var p = new Promise(function(resolve) {
    var s = document.createElement('script');
    s.src = 'data/catalog/' + encodeURIComponent(bookId) + '.js' + (buildAssetVer() ? '?v=' + buildAssetVer() : '');
    s.onload = function() {
      var cat = window.__BOOK_CATALOGS__ && window.__BOOK_CATALOGS__[bookId];
      if (cat) b.chapters = cat;
      delete catalogPromises[bookId];
      resolve(!!cat);
    };
    s.onerror = function() { delete catalogPromises[bookId]; resolve(false); };
    document.head.appendChild(s);
  });
  catalogPromises[bookId] = p;
  return p;
}
// 按章加载公版书正文：单章约 2~24KB（整本约 400KB），打开阅读器只取当前章及前后各一章
function ensureChapterBody(bookId, chId) {
  var b = PUBLIC_BOOKS.find(function(x){ return x.id === bookId; });
  if (!b || !chId) return Promise.resolve(true);
  var ch = (b.chapters || []).find(function(x){ return x.id === chId; });
  if (!ch || ch.body !== undefined) return Promise.resolve(true); // 已在内存
  var key = bookId + '|' + chId;
  if (chapterBodyPromises[key]) return chapterBodyPromises[key];
  // 命中按书本地缓存中的该章
  var cached = store.get('body-' + bookId, null);
  if (cached && cached.__v === buildAssetVer() && cached[chId] !== undefined) {
    var one = {}; one[chId] = cached[chId];
    applyPublicBody(b, one);
    cachePublicBody(bookId, cached); // 刷新 LRU
    return Promise.resolve(true);
  }
  var p = new Promise(function(resolve) {
    var s = document.createElement('script');
    s.src = 'data/books/' + encodeURIComponent(bookId) + '/' + encodeURIComponent(chId) + '.js' + (buildAssetVer() ? '?v=' + buildAssetVer() : '');
    s.onload = function() {
      var bd = window.__BOOK_BODIES__ && window.__BOOK_BODIES__[bookId];
      if (bd && bd[chId] !== undefined) { applyPublicBody(b, bd); mergeBodyCache(bookId, chId, bd[chId]); }
      resolve(!!(bd && bd[chId] !== undefined));
    };
    s.onerror = function() { delete chapterBodyPromises[key]; resolve(false); };
    document.head.appendChild(s);
  });
  chapterBodyPromises[key] = p;
  return p;
}
function ensurePublicChapters(bookId, chIds) {
  return Promise.all((chIds || []).map(function(id){ return ensureChapterBody(bookId, id); }))
    .then(function(rs){ return rs.every(Boolean); });
}
var bookById = function(id) { return BOOKS.find(function(b){ return b.id === id; }); };
// 章节审核：旧章无 approved 字段视为已上架；草稿章不对读者显示
function chApproved(c) { return c.approved !== false && !c.draft; }
// 读者可见的章节（已上架）；公版书/本地书全部可见
function visibleChapters(b) { return (b && b.chapters ? b.chapters : []).filter(chApproved); }
// 取一本书的"读者视角"副本：章节替换为已上架章节（阅读器/目录用，作者后台用原始完整书）
function readerBook(b) {
  if (!b) return b;
  return Object.assign({}, b, { chapters: visibleChapters(b) });
}

// ---- Supabase REST 封装 ----
function supaHeaders(withAuth) {
  var h = { 'apikey': SUPA_ANON, 'Content-Type': 'application/json' };
  if (withAuth && session && session.access_token) h['Authorization'] = 'Bearer ' + session.access_token;
  return h;
}
// 单设备登录：每次登录生成随机 sid（会话标识），刷新令牌时保留原 sid
function newSid() {
  try {
    if (window.crypto && crypto.getRandomValues) {
      var a = new Uint8Array(16); crypto.getRandomValues(a);
      var s = '';
      for (var i = 0; i < a.length; i++) s += ('0' + a[i].toString(16)).slice(-2);
      return s;
    }
  } catch(e) {}
  return Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}
// 保存会话：连同 refresh_token 与过期时间一起存，供过期后续期
function setSession(d, keepSid) {
  session = {
    access_token: d.access_token,
    refresh_token: d.refresh_token || null,
    expires_at: d.expires_in ? Date.now() + d.expires_in * 1000 : null,
    user: d.user,
    sid: (keepSid && session && session.sid) ? session.sid : newSid()
  };
  store.put('session', session);
  if (typeof startSessionHeartbeat === 'function') startSessionHeartbeat();
  // 新登录（非刷新）用新 JWT 重建 Realtime 订阅；刷新令牌时 sid 不变，沿用原连接
  if (!keepSid) {
    if (typeof stopSessionRealtime === 'function') stopSessionRealtime();
    if (typeof startSessionRealtime === 'function') startSessionRealtime();
  }
}
// 用 refresh_token 换新 access_token（并发去重）
var refreshing = null;
async function refreshSession() {
  if (!session || !session.refresh_token) return false;
  if (refreshing) return refreshing;
  refreshing = (async function() {
    try {
      var d = await supaFetch('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST', auth: false,
        body: JSON.stringify({ refresh_token: session.refresh_token })
      });
      if (d && d.access_token) {
        setSession({
          access_token: d.access_token,
          refresh_token: d.refresh_token || session.refresh_token,
          expires_in: d.expires_in,
          user: d.user || session.user
        }, true); // 刷新保留原 sid，避免刷新令牌把自己误判为"异地登录"
        return true;
      }
      return false;
    } catch(e) { console.error('刷新登录状态失败', e); return false; }
    finally { refreshing = null; }
  })();
  return refreshing;
}
// fetch 网络层容错：超时 + 网络错误重试（最多 2 次）。解决跨地区/移动网络偶发 "Failed to fetch"
async function fetchWithRetry(url, opts) {
  var attempts = 0, maxAttempts = 3, lastErr = null;
  while (attempts < maxAttempts) {
    attempts++;
    var controller = null, timer = null, signal = null;
    try {
      if (typeof AbortController !== 'undefined') {
        controller = new AbortController();
        signal = controller.signal;
        timer = setTimeout(function(){ try { controller.abort(); } catch(e){} }, 20000); // 20s 超时
      }
      var merged = opts;
      if (signal) merged = Object.assign({}, opts, { signal: signal });
      var r = await fetch(url, merged);
      if (timer) clearTimeout(timer);
      return r;
    } catch(e) {
      if (timer) clearTimeout(timer);
      lastErr = e;
      // 只在网络错误（TypeError / Failed to fetch / abort）时重试；HTTP 错误不会走到这里
      var netErr = (e && e.name === 'TypeError') || /Failed to fetch|NetworkError|abort/i.test(e && e.message || '');
      if (!netErr || attempts >= maxAttempts) break;
      await new Promise(function(res){ setTimeout(res, 500 * attempts); });
    }
  }
  // 重试耗尽：抛友好错误
  throw Object.assign(new Error('网络连接失败，请检查网络后重试'), { networkError: true });
}

async function supaFetch(path, opts) {
  opts = opts || {};
  var withAuth = opts.auth !== false;
  // 请求前：token 临近过期（60 秒内）先续期，避免用到期 token
  if (withAuth && session && session.expires_at && Date.now() >= session.expires_at - 60000) {
    await refreshSession();
  }
  // 单设备登录：所有带鉴权请求（含 GET）都校验本会话是否仍是最新登录的会话
  // 5 秒节流避免高频查库；配合定时心跳，保证只读浏览的旧设备也会被及时挤下线
  // 函数不存在/网络异常时容错放行，保证向后兼容
  if (withAuth && !opts.skipSessionCheck && session) {
    if (!(await verifySingleSession())) {
      throw Object.assign(new Error('账号已在其他设备登录，请重新登录'), { authExpired: true });
    }
  }
  opts.headers = Object.assign(supaHeaders(withAuth), opts.headers || {});
  // 网络层容错：跨地区/移动网络偶发 "Failed to fetch"，带超时 + 重试（网络错误多因请求未发出，重试安全）
  var r = await fetchWithRetry(SUPA_URL + path, opts);
  // 401 且带鉴权：token 可能已过期，刷新后重试一次
  if (r.status === 401 && withAuth) {
    var ok = await refreshSession();
    if (ok) {
      opts.headers = Object.assign(supaHeaders(true), opts.headers || {});
      r = await fetchWithRetry(SUPA_URL + path, opts);
    } else {
      forceLogoutLocal(); // 彻底清理 session/profile/UI，避免残留已登录视图
      throw Object.assign(new Error('登录已过期，请重新登录'), { status: 401, authExpired: true });
    }
  }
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
  // 带登录态读取：未登录=只读到已上架书；作者=额外读到自己的待审核书；管理员=读到全部
  var rows = await supaFetch('/rest/v1/books?select=*');
  // 过滤掉 owner_id 为空的公版书（它们由静态 novels.js 提供，避免重复显示）
  USER_BOOKS = (rows || []).filter(function(b){ return !!b.owner_id; }).map(function(b){
    return {
      id: b.id, title: b.title, author: b.author, tags: b.tags || [], status: b.status,
      summary: b.summary,
      approved: b.approved === true, // 书级状态（保留作应急整本下架）
      cover: parseCover(b.cover),
      // 章节：标准化每章 approved（旧章无该字段视为已上架）
      chapters: sortChapters((typeof b.chapters === 'string' ? JSON.parse(b.chapters) : (b.chapters || [])).map(function(c){
        return Object.assign({}, c, { approved: c.approved === undefined ? true : (c.approved === true) });
      })),
      owner_id: b.owner_id, owner_name: b.owner_name || '', created_at: b.created_at || ''
    };
  });
  rebuildBooks();
  cityPublicPick = null; cityLatestPick = null; // 书库变化后重算精品/最新分区
}
// 解析封面字段：data URL / JSON 字符串 / 数组
function parseCover(c) {
  if (typeof c === 'string') {
    if (c.indexOf('data:image') === 0) return c;
    try { return JSON.parse(c); } catch(e) { return DEFAULT_COVER.slice(); }
  }
  return c || DEFAULT_COVER.slice();
}
// 只把线上书 id 同步到云端（本地书 local- 留本机）
function cloudShelfIds() { return shelfIds.filter(function(id){ return id.indexOf('local-') !== 0; }); }

// ---- 认证 ----
async function sbLoadShelf() {
  if (!SUPA_READY || !myUid()) return;
  try {
    var rows = await supaFetch('/rest/v1/shelf?user_id=eq.' + encodeURIComponent(myUid()), { auth: true });
    var cloud = rows && rows[0] ? (rows[0].book_ids || []) : [];
    // 合并云端书架到本机（去重；保留本地书）
    cloud.forEach(function(id){ if (shelfIds.indexOf(id) < 0) shelfIds.push(id); });
    store.put('shelf', shelfIds);
    // 若云端为空但本机有线上书，首次登录把本机线上书推上去
    if (!cloud.length && cloudShelfIds().length) await sbSaveShelf();
  } catch(e) { console.error('加载云书架失败', e); }
}
async function sbSaveShelf() {
  if (!SUPA_READY || !myUid()) return;
  var ids = cloudShelfIds();
  try {
    await supaFetch('/rest/v1/shelf', {
      method: 'POST', auth: true,
      headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: myUid(), book_ids: ids, updated_at: new Date().toISOString() })
    });
  } catch(e) { console.error('保存云书架失败', e); }
}

async function sbSignup(email, password) {
  return supaFetch('/auth/v1/signup', { method: 'POST', auth: false, body: JSON.stringify({ email: email, password: password }) });
}
async function sbLogin(email, password) {
  var d = await supaFetch('/auth/v1/token?grant_type=password', { method: 'POST', auth: false, body: JSON.stringify({ email: email, password: password }) });
  setSession(d);
  return d;
}
async function sbLogout() {
  try { await supaFetch('/auth/v1/logout', { method: 'POST', auth: false }); } catch(e) {}
  session = null; store.del('session');
}
// 被其他设备挤下线时的统一清理
function forceLogoutLocal() {
  stopSessionHeartbeat();
  stopSessionRealtime();
  session = null; store.del('session');
  profile = { nick: '', avatar: '' }; // 清空账户资料，避免串到下一个账户
  pruneProfileCache(); // 清理本机资料缓存，避免多账户头像累积
  isAdmin = false;
  USER_BOOKS = []; rebuildBooks();
  try { updateBellBadge(0); } catch(e) {}
  renderAuthUI(); renderAuthorBooks(); renderShelf(); renderCity();
  if (cur === 'admin' || cur === 'author') go('shelf');
}
// 登录成功后上报会话标识（覆盖同账号旧会话）。走原生请求，避免被单设备校验拦截。
async function sbClaimSession() {
  if (!SUPA_READY || !session || !session.sid || !myUid()) return;
  try {
    await fetchWithRetry(SUPA_URL + '/rest/v1/rpc/claim_session', {
      method: 'POST', headers: supaHeaders(true), body: JSON.stringify({ p_sid: session.sid })
    });
  } catch(e) { console.warn('上报会话失败', e); }
}
// 校验当前会话是否仍是最新登录的；返回 false 表示已被挤下线（内部已清理并提示）
var lastSessionCheck = 0;
var sessionKicked = false; // 防止心跳与并发请求重复弹窗
async function verifySingleSession(force) {
  if (!SUPA_READY || !session || !session.user || !session.user.id || !session.sid) return true;
  var now = Date.now();
  if (!force && now - lastSessionCheck < 5000) return true; // 5 秒节流
  lastSessionCheck = now;
  try {
    // 走 supaFetch 复用自动续期/401 处理；skipSessionCheck 避免递归校验
    var ok = await supaFetch('/rest/v1/rpc/check_session', {
      method: 'POST', auth: true, skipSessionCheck: true, body: JSON.stringify({ p_sid: session.sid })
    });
    if (typeof ok !== 'boolean') return true; // RPC 未部署/异常返回：容错放行
    if (ok === false) { onKickedOut(); return false; }
    return true;
  } catch(e) { return true; } // 网络错误放行，避免误踢
}
// 被其他设备挤下线的统一处理（心跳/请求校验/Realtime 共用）：清理 + 弹窗防重复
function onKickedOut() {
  if (sessionKicked) return;
  sessionKicked = true;
  forceLogoutLocal();
  stopSessionRealtime();
  uiDialog({ title: '账号已在其他设备登录', message: '你的账号刚刚在另一处登录，当前设备已被挤下线，请重新登录。', okText: '知道了' });
  setTimeout(function(){ sessionKicked = false; }, 3000);
}
// ---- 单设备登录心跳：即使页面静止只读，也定期校验会话，及时被新登录挤下线 ----
var sessionHeartbeat = null;
function startSessionHeartbeat() {
  if (sessionHeartbeat || !session || !session.user) return;
  sessionHeartbeat = setInterval(function(){
    if (!session || !session.user) { stopSessionHeartbeat(); return; }
    if (typeof document !== 'undefined' && document.hidden) return; // 后台标签页跳过，切回前台由 visibilitychange 立即校验
    verifySingleSession(true); // 心跳强制校验，不受节流限制
  }, 5000);
}
function stopSessionHeartbeat() {
  if (sessionHeartbeat) { clearInterval(sessionHeartbeat); sessionHeartbeat = null; }
}
// 页面切回前台时立即校验一次（手机从后台回来、电脑切标签页）
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', function(){
    if (!document.hidden && session && session.user) {
      verifySingleSession(true);
      if (!sessionRealtime) startSessionRealtime(); // 后台断线后回前台尝试重连
    }
  });
}
// ---- Realtime 触发的即时刷新（审核结果 / 新通知 / 评论 / 书架 / 资料）----
var rtNotifyTimer = null, rtBookTimer = null, rtCmtTimer = null, rtShelfTimer = null, rtProfileTimer = null, rtReportTimer = null;
function onRealtimeNotify(rec) {
  ensureUserProfiles();
  // 轻提示新通知标题（避免与多次连续通知刷屏，简单节流）
  if (rec && rec.title) toast('🔔 ' + rec.title);
  if (rtNotifyTimer) clearTimeout(rtNotifyTimer);
  rtNotifyTimer = setTimeout(function(){ rtNotifyTimer = null; loadNotifications(); }, 200);
}
function onRealtimeBookUpdate() {
  // 管理员审核后 books 变更 + notifications INSERT 常同时到来，防抖合并刷新
  if (rtBookTimer) clearTimeout(rtBookTimer);
  rtBookTimer = setTimeout(function(){
    rtBookTimer = null;
    if (!session || !session.user) return;
    sbLoadBooks().then(function(){
      renderAuthUI(); renderAuthorBooks(); renderShelf(); renderCity(); renderDeskUser();
      if (cur === 'admin' && isAdmin) renderAdmin();
      loadNotifications(); // 顺带刷新审核结果通知
    }).catch(function(e){ console.error('实时刷新书籍失败', e); });
  }, 300);
}
// 评论变更（新评论/审核通过/下架/删除/点赞）：按当前页面刷新对应视图
function onRealtimeCommentChange() {
  if (rtCmtTimer) clearTimeout(rtCmtTimer);
  rtCmtTimer = setTimeout(function(){
    rtCmtTimer = null;
    if (!session || !session.user) return;
    if (cur === 'admin' && isAdmin && adminFilter === 'comments') renderAdminComments($('#adminList'));
    if (cur === 'book' && $('#bookMeta') && $('#bookMeta').getAttribute('data-id')) renderBookCmt();
    if (cur === 'reader' && state.book) decorateComments(state.book.id);
    if ($('#cmtBox') && $('#cmtBox').style.display !== 'none' && cmtCtx.bookId) afterCommentChange();
    refreshLikeButtons(); // 点赞数即时更新
  }, 300);
}
// 举报变更（新举报/处理结果）：管理员即时刷新举报管理
function onRealtimeReportChange() {
  if (rtReportTimer) clearTimeout(rtReportTimer);
  rtReportTimer = setTimeout(function(){
    rtReportTimer = null;
    if (cur === 'admin' && isAdmin && adminFilter === 'reports') renderAdminReports($('#adminList'));
  }, 300);
}
// 书架云同步变更（同账号另一设备收藏/移出）
function onRealtimeShelfChange() {
  if (rtShelfTimer) clearTimeout(rtShelfTimer);
  rtShelfTimer = setTimeout(function(){
    rtShelfTimer = null;
    if (!session || !session.user) return;
    // 云端书架是权威列表：先按云端重建本机线上书收藏，再重渲染
    supaFetch('/rest/v1/shelf?user_id=eq.' + encodeURIComponent(myUid()), { auth: true })
      .then(function(rows){
        var cloud = rows && rows[0] ? (rows[0].book_ids || []) : [];
        var locals = shelfIds.filter(function(id){ return id.indexOf('local-') === 0; });
        shelfIds = locals.concat(cloud.filter(function(id){ return locals.indexOf(id) < 0; }));
        store.put('shelf', shelfIds);
        renderShelf(); renderCity();
      }).catch(function(e){ console.error('实时刷新书架失败', e); });
  }, 300);
}
// 资料变更（同账号另一设备改昵称/头像）
function onRealtimeProfileChange() {
  if (rtProfileTimer) clearTimeout(rtProfileTimer);
  rtProfileTimer = setTimeout(function(){
    rtProfileTimer = null;
    if (!session || !session.user) return;
    loadUserProfiles();
    sbLoadProfile().then(function(){
      renderAuthUI(); renderDeskUser(); renderAuthorBooks(); renderShelf(); renderCity();
      if (cur === 'book' && $('#bookMeta') && $('#bookMeta').getAttribute('data-id')) openBook($('#bookMeta').getAttribute('data-id'));
    }).catch(function(e){ console.error('实时刷新资料失败', e); });
  }, 300);
}
// ---- Realtime：订阅本人会话/通知/书籍变更，即时挤下线 + 即时收通知与审核结果（心跳轮询作兜底）----
var sessionRealtime = null; // { ws, hb, retry, closed }
function stopSessionRealtime() {
  var rt = sessionRealtime; sessionRealtime = null;
  if (!rt) return;
  rt.closed = true;
  if (rt.hb) clearInterval(rt.hb);
  try { if (rt.ws) { rt.ws.onclose = null; rt.ws.onmessage = null; rt.ws.close(); } } catch(e) {}
}
function startSessionRealtime() {
  if (!SUPA_READY || !session || !session.user || !session.sid || !session.access_token) return;
  if (sessionRealtime) return;
  if (typeof WebSocket === 'undefined') return; // 老浏览器不支持则纯靠心跳
  var uid = session.user.id, sid = session.sid, token = session.access_token;
  var wsUrl = SUPA_URL.replace(/^http/, 'ws') + '/realtime/v1/websocket?apikey=' + encodeURIComponent(SUPA_ANON) + '&vsn=1.0.0';
  var rt = { ws: null, hb: null, retry: 0, closed: false, isAdmin: isAdmin };
  sessionRealtime = rt;
  var ws;
  try { ws = new WebSocket(wsUrl); } catch(e) { sessionRealtime = null; return; }
  rt.ws = ws;
  ws.onopen = function() {
    rt.retry = 0;
    // 带用户 JWT 订阅相关表的变更（RLS 保证只读有权访问的行）：
    //   user_sessions UPDATE → 挤下线；notifications INSERT → 新通知；
    //   books → 普通用户本人 UPDATE + 全表已上架 UPDATE（书城新书上架）；管理员全表 INSERT/UPDATE
    //   comments → 管理员全表 *（收新待审核评论）；普通用户 approved=true 的 * + 本人 *（审核/点赞/删除）
    //   shelf / profiles → 本人 *（书架云同步 / 资料变更）
    var bookChanges = isAdmin
      ? [ { event: 'INSERT', schema: 'public', table: 'books' },
          { event: 'UPDATE', schema: 'public', table: 'books' } ]
      : [ { event: 'UPDATE', schema: 'public', table: 'books', filter: 'owner_id=eq.' + uid },
          { event: 'UPDATE', schema: 'public', table: 'books', filter: 'approved=eq.true' } ];
    var cmtChanges = isAdmin
      ? [ { event: '*', schema: 'public', table: 'comments' } ]
      : [ { event: '*', schema: 'public', table: 'comments', filter: 'approved=eq.true' },
          { event: '*', schema: 'public', table: 'comments', filter: 'user_id=eq.' + uid } ];
    var rptChanges = isAdmin ? [ { event: '*', schema: 'public', table: 'reports' } ] : [];
    var changes = [
      { event: 'UPDATE', schema: 'public', table: 'user_sessions', filter: 'user_id=eq.' + uid },
      { event: 'INSERT', schema: 'public', table: 'notifications', filter: 'user_id=eq.' + uid },
      { event: '*', schema: 'public', table: 'shelf', filter: 'user_id=eq.' + uid },
      { event: '*', schema: 'public', table: 'profiles', filter: 'user_id=eq.' + uid }
    ].concat(bookChanges, cmtChanges, rptChanges);
    ws.send(JSON.stringify({
      topic: 'realtime:session', event: 'phx_join', ref: '1',
      payload: { access_token: session ? session.access_token : token, config: { postgres_changes: changes } }
    }));
    // Phoenix 心跳保活（每 25s）
    rt.hb = setInterval(function(){
      if (ws.readyState === 1) { try { ws.send(JSON.stringify({ topic: 'phx', event: 'heartbeat', payload: {}, ref: 'hb' })); } catch(e){} }
    }, 25000);
  };
  ws.onmessage = function(ev) {
    var m; try { m = JSON.parse(ev.data); } catch(e) { return; }
    if (m.event !== 'postgres_changes' || !m.payload || !m.payload.data || !m.payload.data.record) return;
    var d = m.payload.data, rec = d.record, tbl = d.table;
    if (tbl === 'user_sessions') {
      // 服务端 sid 已变（不是本设备的 sid）→ 立即挤下线
      if (rec.sid && session && session.sid && rec.sid !== session.sid && rec.user_id === uid) onKickedOut();
    } else if (tbl === 'notifications') {
      // 收到新通知：即时刷新角标/列表，并轻提示（审核/评论/点赞等）
      if (rec.user_id === uid) {
        onRealtimeNotify(rec);
      }
    } else if (tbl === 'books') {
      // 本人书籍被审核 / 书城新书上架 / 管理员收到其他作者新发布章节：即时刷新
      if (isAdmin || rec.owner_id === uid || rec.approved === true) onRealtimeBookUpdate();
    } else if (tbl === 'comments') {
      onRealtimeCommentChange();
    } else if (tbl === 'shelf') {
      if (rec.user_id === uid) onRealtimeShelfChange();
    } else if (tbl === 'profiles') {
      if (rec.user_id === uid) onRealtimeProfileChange();
    } else if (tbl === 'reports') {
      if (isAdmin) onRealtimeReportChange();
    }
  };
  ws.onclose = function() {
    if (rt.closed || !session || !session.user) return;
    if (rt.hb) { clearInterval(rt.hb); rt.hb = null; }
    sessionRealtime = null;
    // 后台不重连；前台指数退避重连（最多 4 次，1s/2s/4s/8s）
    if (typeof document !== 'undefined' && document.hidden) return;
    if (rt.retry >= 4) return;
    var delay = 1000 * Math.pow(2, rt.retry++);
    setTimeout(function(){ if (session && session.user && !sessionRealtime) startSessionRealtime(); }, delay);
  };
  ws.onerror = function(){}; // onclose 负责重连，避免未捕获报错
}
function requireLogin() {
  if (!SUPA_READY) { toast('站点尚未配置数据库（Supabase），请联系管理员'); return false; }
  if (!me()) { toast('请先登录'); return false; }
  return true;
}

// ---- 导航 ----
var pages = { shelf: $('#p-shelf'), city: $('#p-city'), book: $('#p-book'), reader: $('#reader'), author: $('#p-author'), admin: $('#p-admin') };
var cur = 'shelf';
var prevList = 'city'; // 最近所在的列表页（书架/书城），供返回键回退到来源页
function go(name) {
  if (name === 'shelf' || name === 'city') prevList = name;
  cur = name;
  document.body.classList.toggle('reading', name === 'reader'); // 阅读器禁用浏览器 overscroll 下拉刷新
  for (var k in pages) pages[k].classList.toggle('on', k === name);
  $('#back').hidden = name === 'shelf' || name === 'city';
  $('#topTitle').textContent = ({ shelf: '兔子', city: '书城', book: '', reader: '', author: '用户中心', admin: '管理后台' })[name];
  var adminTab = isAdmin ? '<a href="#admin" class="' + (name === 'admin' ? 'on' : '') + '">管理</a>' : '';
  var tabs = '<div class="navtabs">' +
    '<a href="#shelf" class="' + (name === 'shelf' ? 'on' : '') + '">书架</a>' +
    '<a href="#city" class="' + (name === 'city' ? 'on' : '') + '">书城</a>' +
    '<a href="#author" class="' + (name === 'author' ? 'on' : '') + '">用户</a>' +
    adminTab + '</div>';
  $('#topRight').innerHTML = (name === 'shelf' || name === 'city' || name === 'author' || (isAdmin && name === 'admin')) ? tabs : '';
  // 桌面导航高亮
  var dn = $('#deskNav');
  if (dn) dn.querySelectorAll('[data-nav]').forEach(function(a) {
    a.classList.toggle('on', a.getAttribute('data-nav') === name);
  });
  // 桌面左侧栏高亮（书架/书城/作者中心）
  var dside = $('#deskSide');
  if (dside) dside.querySelectorAll('[data-side]').forEach(function(a) {
    a.classList.toggle('on', a.getAttribute('data-side') === name);
  });
  renderDeskUser();
  window.scrollTo(0, 0);
}
// 桌面端右上角用户区：未登录显示登录/注册，已登录显示笔名
function renderDeskUser() {
  var box = $('#deskUser'); if (!box) return;
  var adminLink = isAdmin ? ' · <a href="#admin">管理后台</a>' : '';
  if (me()) {
    var nick = displayName();
    box.innerHTML = '<span class="du-nick">' + avatarHtml(22, 'ava-inline') + esc(nick) + '</span>' + ' · <a href="#author">用户中心</a>' + adminLink;
  } else {
    box.innerHTML = '<a href="#author">登录 / 注册</a>';
  }
  var dn = $('#deskAdminNav'); if (dn) dn.style.display = isAdmin ? '' : 'none';
}
$('#back').onclick = function() { location.hash = cur === 'reader' ? '#book' : ('#' + prevList); };
function route() {
  var rec = parseRecoveryHash();
  if (rec) { openResetModal(rec); return; } // 找回密码链接（含已打开页面粘贴链接的场景）：弹改密框，不走页面路由
  // 不因 BOOKS 为空而拦截导航：切页本身不依赖书库数据，各 open* 函数已自行判空。
  // 若书库尚未加载就访问了具体书/阅读器深链，等 sbLoadBooks 完成后会补走一次 route()。
  var h = location.hash;
  if (h === '#author') openAuthor();
  else if (h === '#admin') openAdmin();
  else if (h === '#city') openCity();
  else if (h.indexOf('#read/') === 0) openContinue(h.slice(6));
  else if (h.indexOf('#book/') === 0) openBook(h.slice(6));
  else if (h.indexOf('#reader/') === 0) { var p = h.split('/'); openReader(p[1], p[2]); }
  else go(h.slice(1) || 'city');
}
addEventListener('hashchange', route);

// ---- 书卡公共渲染 ----
function bookCard(b, mode) {
  // 书城/书架书卡只显示封面+书名；书城点书进详情页，书架点书直接阅读
  var href = mode === 'city' ? '#book/' + esc(b.id) : '#read/' + esc(b.id);
  return '<div class="book"' + (mode === 'shelf' ? ' data-shelf-card="' + esc(b.id) + '"' : '') + '><a href="' + href + '">' +
    '<div class="cover" style="' + cover(b) + '">' + esc(b.title) + '</div>' +
    '</a>' +
    (mode === 'shelf' ? '<button class="book-more" data-book-set="' + esc(b.id) + '" title="书籍设置" aria-label="书籍设置">⋯</button>' : '') +
    '</div>';
}

// ---- 书架（我的收藏）----
function renderShelf() {
  var list = shelfIds.map(bookById).filter(function(b){ return !!b; });
  $('#shelf').innerHTML = list.map(function(b){ return bookCard(b, 'shelf'); }).join('');
  $('#shelfEmpty').style.display = list.length ? 'none' : 'block';
  $('#shelf').style.display = list.length ? 'grid' : 'none';
  var dc = $('#deskShelfCount'); if (dc) dc.textContent = list.length;
  var dt = $('#deskBookTotal'); if (dt) dt.textContent = BOOKS.length;
  renderContinueCard(list);
}
// 书架顶部「继续阅读」卡片：取有阅读进度且有已上架章节的书
var continueCatTried = {};
function renderContinueCard(list) {
  var card = $('#continueCard'); if (!card) return;
  var pick = null, pct = 0;
  for (var i = 0; i < list.length; i++) {
    var b = list[i], p = progress[b.id];
    if (!p || !p.chId || !hasChapters(b)) continue;
    var vis = visibleChapters(b);
    if (!vis.length) { // 目录未加载的公版书：加载后重绘一次（每本只尝试一次，防加载失败循环）
      (function(bid){
        if (continueCatTried[bid]) return;
        continueCatTried[bid] = true;
        ensureCatalog(bid).then(function(){ renderContinueCard(list); });
      })(b.id);
      continue;
    }
    var idx = vis.findIndex(function(c){ return c.id === p.chId; });
    if (idx < 0) idx = 0;
    pick = b; pct = Math.round((idx + 1) / vis.length * 100);
    break;
  }
  if (!pick) { card.style.display = 'none'; return; }
  var idx2 = visibleChapters(pick).findIndex(function(c){ return c.id === progress[pick.id].chId; });
  var ch = visibleChapters(pick)[idx2 < 0 ? 0 : idx2];
  $('#ccTitle').textContent = '继续读《' + pick.title + '》';
  $('#ccMeta').textContent = '第 ' + (idx2 + 1) + ' 章' + (ch && ch.title ? ' · ' + ch.title : '');
  $('#ccBar').style.width = pct + '%';
  card.style.display = 'flex';
  card.onclick = function(){ openContinue(pick.id); }; // 点卡片任意处接着读
}
function addToShelf(id) {
  if (shelfIds.indexOf(id) < 0) { shelfIds.push(id); store.put('shelf', shelfIds); sbSaveShelf(); }
  renderShelf(); renderCity();
}
function removeFromShelf(id) {
  shelfIds = shelfIds.filter(function(x){ return x !== id; });
  store.put('shelf', shelfIds);
  sbSaveShelf();
  var b = bookById(id);
  if (b && b.local) removeLocalBook(id);
  renderShelf(); renderCity();
}

// ---- 书城（随便看看 + 最新发布上下分区 + 搜索）----
var cityQuery = '';
function openCity() { go('city'); renderCity(); }
function renderCity() {
  var q = cityQuery.trim().toLowerCase();
  if (!cityPublicPick) pickPublicCity();
  if (!cityLatestPick) pickLatestCity();
  var featSec = $('#cityFeaturedSec'), latestSec = $('#cityLatestSec');
  var featHead = featSec ? featSec.querySelector('.city-sec-head') : null;
  var sx = $('#searchX'); if (sx) sx.style.display = (searchEl && searchEl.value) ? 'block' : 'none';
  var cc = $('#deskCityCount'); if (cc) cc.textContent = (PUBLIC_BOOKS.concat(USER_BOOKS).filter(function(b){ return hasChapters(b); })).length;

  if (q) {
    // 搜索结果：#cityGrid 在 #cityFeaturedSec 内，故只隐藏其标题栏，保留网格可见；「最新发布」整块隐藏
    if (featSec) featSec.style.display = 'block';
    if (featHead) featHead.style.display = 'none';
    if (latestSec) latestSec.style.display = 'none';
    var res = PUBLIC_BOOKS.concat(USER_BOOKS).filter(function(b) {
      if (!hasChapters(b)) return false;
      var hay = [b.title, b.author, b.summary, (b.tags || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    $('#cityGrid').innerHTML = res.map(function(b){ return bookCard(b, 'city'); }).join('');
    $('#cityGrid').style.display = res.length ? 'grid' : 'none';
    $('#cityEmpty').style.display = res.length ? 'none' : 'block';
    $('#cityEmpty').innerHTML = '没有找到匹配「' + esc(cityQuery) + '」的小说<br><span class="sub">试试换个关键词，或清空搜索看全部推荐</span>';
    return;
  }

  // 无搜索：随便看看 + 最新发布上下分区
  if (featSec) featSec.style.display = 'block';
  if (featHead) featHead.style.display = 'flex';
  if (latestSec) latestSec.style.display = 'block';
  $('#cityEmpty').style.display = 'none';
  var byId = {};
  BOOKS.forEach(function(b){ byId[b.id] = b; });
  var feat = cityPublicPick.map(function(id){ return byId[id]; }).filter(function(b){ return b && hasChapters(b); });
  $('#cityGrid').innerHTML = feat.map(function(b){ return bookCard(b, 'city'); }).join('');
  $('#cityGrid').style.display = feat.length ? 'grid' : 'none';
  var rr = $('#cityReroll');
  if (rr) rr.style.display = (PUBLIC_BOOKS.concat(USER_BOOKS).filter(hasChapters).length > CITY_REROLL_N) ? '' : 'none';

  var latest = cityLatestPick.map(function(id){ return byId[id]; }).filter(function(b){ return b && hasChapters(b); });
  $('#cityLatestGrid').innerHTML = latest.map(function(b){ return bookCard(b, 'city'); }).join('');
  $('#cityLatestGrid').style.display = latest.length ? 'grid' : 'none';
  var le = $('#latestEmpty'); if (le) le.style.display = latest.length ? 'none' : 'block';
  var lr = $('#latestReroll'); if (lr) lr.style.display = latestCandidates().length > 0 ? '' : 'none';
}
// 书卡按钮事件委托（加入/移出书架），避免与 <a> 跳转冲突
// 书架书卡设置面板：详情 / 举报 / 移出书架
var sheetBookId = null;
function openBookActions(id) {
  sheetBookId = id;
  var b = bookById(id);
  var local = isLocalBookId(id);
  var title = $('#baBookTitle'); if (title) title.textContent = b ? b.title : '书籍设置';
  // 本地书只保留「移出书架」，隐藏详情/举报等联网功能
  var d = $('#baDetail'); if (d) d.style.display = local ? 'none' : '';
  var rp = $('#baReport'); if (rp) rp.style.display = local ? 'none' : '';
  var m = $('#bookActionsMask'); if (m) m.style.display = 'block';
  var s = $('#bookActions'); if (s) s.style.display = 'flex';
}
function closeBookActions() {
  var m = $('#bookActionsMask'); if (m) m.style.display = 'none';
  var s = $('#bookActions'); if (s) s.style.display = 'none';
  sheetBookId = null;
}
// 书架书卡右上角「⋯」按钮点击弹出设置面板
function bindShelfActions(container) {
  if (!container) return;
  container.addEventListener('click', function(e) {
    var btn = e.target.closest('[data-book-set]');
    if (!btn) return;
    e.preventDefault(); e.stopPropagation();
    openBookActions(btn.getAttribute('data-book-set'));
  });
  // 兜底拦截原生长按菜单，避免误长按时弹出浏览器工具卡
  container.addEventListener('contextmenu', function(e) {
    if (e.target.closest('[data-shelf-card]')) e.preventDefault();
  });
}
bindShelfActions($('#shelf'));
// 选项卡按钮绑定（静态 DOM，绑定一次）
(function(){
  var m = $('#bookActionsMask'); if (m) m.onclick = closeBookActions;
  var d = $('#baDetail'); if (d) d.onclick = function(){ var id = sheetBookId; closeBookActions(); if (id) openBook(id); };
  var r = $('#baRemove'); if (r) r.onclick = function(){ var id = sheetBookId; closeBookActions(); if (id) removeFromShelf(id); };
  var rp = $('#baReport'); if (rp) rp.onclick = function(){ var id = sheetBookId; closeBookActions(); if (id) openReportModal(id); };
  var c = $('#baCancel'); if (c) c.onclick = closeBookActions;
})();
// 书架页的导入入口（给自己看）
var shelfImpBtn = $('#shelfImportBtn');
var shelfImpFile = $('#shelfImportFile');
if (shelfImpBtn && shelfImpFile) {
  shelfImpBtn.onclick = function(){ shelfImpFile.click(); };
  shelfImpFile.onchange = handleImportFile;
}
// 搜索框：输入不即时过滤，点「搜索」按钮或回车后才执行搜索
var searchEl = $('#searchInput');
function citySearchNow() {
  cityQuery = searchEl ? searchEl.value.trim() : '';
  if (deskSearch) deskSearch.value = cityQuery;
  renderCity();
}
if (searchEl) {
  searchEl.addEventListener('keydown', function(e) { if (e.key === 'Enter') citySearchNow(); });
  searchEl.addEventListener('input', function() {
    var sx = $('#searchX'); if (sx) sx.style.display = searchEl.value ? 'block' : 'none';
  });
}
var searchX = $('#searchX');
if (searchX) searchX.onclick = function() {
  if (searchEl) searchEl.value = '';
  if (deskSearch) deskSearch.value = '';
  cityQuery = '';
  renderCity();
};
var searchClear = $('#searchClear'); // "搜索"按钮
if (searchClear) searchClear.onclick = citySearchNow;
var cityRerollBtn = $('#cityReroll');
if (cityRerollBtn) cityRerollBtn.onclick = function() {
  withBtnLoading(this, '换一批…', function() {
    pickPublicCity(cityPublicPick || []);
    renderCity();
  });
};
var latestRerollBtn = $('#latestReroll');
if (latestRerollBtn) latestRerollBtn.onclick = function() {
  withBtnLoading(this, '换一批…', function() {
    pickLatestCity(cityLatestPick || []);
    renderCity();
  });
};
// 桌面搜索框：点「搜索」按钮或回车后才跳书城并执行搜索，同步手机搜索框
var deskSearch = $('#deskSearch');
function deskSearchNow() {
  cityQuery = deskSearch ? deskSearch.value.trim() : '';
  if (searchEl) searchEl.value = cityQuery;
  if (cur !== 'city') location.hash = '#city'; else renderCity();
}
if (deskSearch) deskSearch.addEventListener('keydown', function(e) { if (e.key === 'Enter') deskSearchNow(); });
var deskSearchGo = $('#deskSearchGo');
if (deskSearchGo) deskSearchGo.onclick = deskSearchNow;
function bookDetailActs(b) {
  var inShelf = shelfIds.indexOf(b.id) >= 0;
  return '<div class="book-detail-acts">' +
    '<button class="btn" id="bookStartRead">📖 开始阅读</button>' +
    (inShelf
      ? '<button class="btn ghost" id="bookShelfBtn" data-in="1">✓ 已在书架 · 移出</button>'
      : '<button class="btn ghost" id="bookShelfBtn" data-in="0">＋ 加入书架</button>') +
    '<button class="btn ghost" id="bookReportBtn" style="flex:0 0 auto;min-width:0;padding:11px 14px">🚩 举报</button>' +
    '</div>';
}
async function openBook(id) {
  await ensureCatalog(id);
  var b = bookById(id);
  if (!b) return go('shelf');
  if (isLocalBookId(id)) return openContinue(id); // 本地书只保留基本阅读，不进详情页（无书评/举报）
  $('#topTitle').textContent = b.title;
  var p = progress[id];
  $('#bookMeta').innerHTML =
    '<div class="cover" style="' + cover(b) + '">' + esc(b.title) + '</div>' +
    '<div class="info"><h1>' + esc(b.title) + '</h1>' +
      '<div class="sub">' + userAvatarTag(b.owner_id, b.author, 22) + ' · ' + esc(b.status) + '</div>' +
      '<p class="sub" style="margin:8px 0">' + esc(b.summary) + '</p>' +
      '<div class="tags">' + (b.tags || []).map(function(t){ return '<span>' + esc(t) + '</span>'; }).join('') + '</div>' +
      bookDetailActs(b) +
    '</div>';
  $('#bookMeta').setAttribute('data-id', b.id);
  $('#toc').innerHTML = sortChapters(visibleChapters(b)).map(function(c) {
    return '<a href="#reader/' + esc(b.id) + '/' + esc(c.id) + '"><span>' + esc(c.title) + '</span><span class="sub">' + c.words + ' 字</span></a>';
  }).join('');
  var sec = $('#bookCmtSection'); if (sec) sec.setAttribute('data-book', b.id);
  var sr = $('#bookStartRead'); if (sr) sr.onclick = function(){ openContinue(b.id); };
  var bs = $('#bookShelfBtn'); if (bs) bs.onclick = function(){
    if (bs.getAttribute('data-in') === '1') removeFromShelf(b.id); else addToShelf(b.id);
    openBook(b.id); // 重渲染按钮状态
  };
  var rb = $('#bookReportBtn'); if (rb) rb.onclick = function(){ openReportModal(b.id); };
  go('book');
  cmtCtx = { type: 'book', bookId: b.id, chapterId: null, para: null };
  renderBookCmt();
}

// ---- 阅读器 ----
var state = { book: null, ch: null, para: 0, readMode: store.get('readmode', 'scroll') };
// 从书架/书城点书直接进入阅读：从上次读到的章节继续，没读过就从第一章
async function openContinue(bookId) {
  await ensureCatalog(bookId);
  var b = readerBook(bookById(bookId));
  if (!b || !(b.chapters || []).length) return toast('这本书还没有已上架的章节');
  var p = progress[bookId];
  var chId = (p && b.chapters.some(function(c){ return c.id === p.chId; })) ? p.chId : b.chapters[0].id;
  openReader(bookId, chId);
}
// 填充功能卡顶部书籍信息（封面/书名/作者）+ 书评数
function fillReaderBookInfo(b) {
  var cv = $('#rpBkCover'); if (cv) { cv.style.cssText = cover(b); cv.textContent = b.title.slice(0, 2); }
  var bt = $('#rpBkTitle'); if (bt) bt.textContent = b.title;
  var au = $('#rpBkAuthor'); if (au) au.innerHTML = userAvatarTag(b.owner_id, b.author || b.owner_name || '', 18);
  var ce = $('#rpCmtEntry'); if (ce) ce.style.display = isLocalBookId(b.id) ? 'none' : '';
  if (!isLocalBookId(b.id)) loadCommentCount(b.id, null, null, '#rpCmtCnt');
}
async function openReader(bookId, chId, preview) {
  await ensureCatalog(bookId);
  // 本地导入书正文从统一缓存按需合并回章节对象
  if (isLocalBookId(bookId)) hydrateLocalBody(bookId);
  // 公版书正文按章按需加载：只取当前章及前后各一章（renderSheet 预渲染 3 章），首开从 400KB 降到约 40~60KB
  var pub = PUBLIC_BOOKS.find(function(x){ return x.id === bookId; });
  if (pub) {
    var chs = pub.chapters || [];
    var ci = chs.findIndex(function(x){ return x.id === chId; });
    var need = [chId];
    if (ci > 0) need.push(chs[ci - 1].id);
    if (ci >= 0 && ci < chs.length - 1) need.push(chs[ci + 1].id);
    var missing = need.filter(function(id){ var c = chs.find(function(x){ return x.id === id; }); return c && c.body === undefined; });
    if (missing.length) {
      var sheet = $('#sheet');
      if (sheet) sheet.innerHTML = '<div class="sub" style="padding:40px 0;text-align:center">正在加载正文…</div>';
      var ok = await ensurePublicChapters(bookId, missing);
      if (!ok) {
        if (sheet) sheet.innerHTML = '<div style="padding:40px 20px;text-align:center"><div class="sub">正文加载失败，请检查网络后重试</div><button class="btn" id="bodyRetry" style="margin-top:14px">重新加载</button></div>';
        var rb = $('#bodyRetry'); if (rb) rb.onclick = function(){ openReader(bookId, chId, preview); };
        return;
      }
    }
  }
  // preview=true（作者预览自己的待审核章）时用完整章节，否则读者视角只看已上架章
  var b = preview ? bookById(bookId) : readerBook(bookById(bookId));
  var c = b && b.chapters.find(function(x){ return x.id === chId; });
  if (!c) return;
  state = { book: b, ch: c, para: obj(progress[bookId]).chId === chId ? val(obj(progress[bookId]).para, 0) : 0, readMode: store.get('readmode', 'scroll') };
  // 阅读过的书自动加入书架（addToShelf 内部去重并同步云端）
  if (shelfIds.indexOf(bookId) < 0) addToShelf(bookId);
  fillReaderBookInfo(b);
  if ($('#reader').classList.contains('panel-on')) closePanel();
  renderSheet();
  syncHash(); // 从书详情页按钮进阅读器时同步 hash（a href 进入时 hash 已正确）
  go('reader');
}
// 章节正文未就绪时：渲染占位并异步按章加载后回填（滚动切章 donc 无需改异步，避免打断连续滚动）
function ensureSegBody(ch) {
  if (!state.book || !ch || !isPublicBookId(state.book.id) || ch.body !== undefined) return;
  var bid = state.book.id, cid = ch.id;
  ensureChapterBody(bid, cid).then(function(ok){
    var seg = $('#sheet').querySelector('.ch-seg[data-ch="' + cid + '"]');
    if (!seg) return;
    if (!ok) {
      seg.innerHTML = '<div class="sub" style="text-align:center;padding:30px 0">正文加载失败</div><button class="btn" id="bodyRetry" style="display:block;margin:0 auto">重新加载</button>';
      var rb = $('#bodyRetry'); if (rb) rb.onclick = function(){ openReader(bid, cid); };
      return;
    }
    seg.outerHTML = chapterSegHtml(ch);
  });
}
// 生成单个章节的 DOM 段（data-ch 用来在滚动时识别当前章）
function chapterSegHtml(ch) {
  var draft = drafts[state.book.id] && drafts[state.book.id][ch.id];
  var c = draft ? { title: draft.title, body: draft.body } : ch;
  if (c.body === undefined) {
    setTimeout(function(){ ensureSegBody(ch); }, 0); // 插入 DOM 后再回填，避免在 insertAdjacentHTML 途中替换
    return '<div class="ch-seg" data-ch="' + esc(ch.id) + '"><h3>' + esc(c.title) + '</h3><div class="sub" style="text-align:center;padding:30px 0">正在加载正文…</div></div>';
  }
  var paras = c.body.split('\n');
  var localBook = isLocalBookId(state.book.id);
  var segHtml = '<div class="ch-seg" data-ch="' + esc(ch.id) + '">' +
    '<h3>' + esc(c.title) + '</h3>' +
    paras.map(function(p, i){
      var bubble = localBook ? '' : (function(){
        var n = paraCmtCount(ch.id, i);
        return '<span class="para-bubble' + (n > 0 ? '' : ' zero') + '" data-para="' + i + '" title="段评">' + (n > 0 ? '💬' + n : '＋') + '</span>';
      })();
      return '<p data-i="' + i + '">' + (esc(p) || '&nbsp;') + bubble + '</p>';
    }).join('') +
    '</div>';
  return segHtml;
}
// 以当前章为中心，预渲染前后各一章到连续滚动容器（滚动时再按需 append/prepend，不做整章替换）
function renderSheet() {
  var el = $('#sheet');
  var chapters = state.book.chapters;
  var idx = chapters.findIndex(function(c){ return c.id === state.ch.id; });
  var start = Math.max(0, idx - 1), end = Math.min(chapters.length - 1, idx + 1);
  var html = '';
  for (var k = start; k <= end; k++) html += chapterSegHtml(chapters[k]);
  el.innerHTML = html;
  el.style.fontSize = val(state.font, 17) + 'px';
  el.style.lineHeight = val(state.line, 1.9);
  el.scrollTop = 0;
  // 续读：定位到当前章的目标段落
  var seg = el.querySelector('.ch-seg[data-ch="' + state.ch.id + '"]');
  var target = seg && seg.querySelectorAll('p')[state.para];
  if (target) scrollToStart(target);
  else if (seg) scrollToStart(seg);
  updateReaderChrome();
  renderToc();
  decorateComments(state.book.id); // 刷新段评气泡
}
// 更新进度条/标题/进度文字（滚动时只更新这些，不动正文 DOM）
function updateReaderChrome() {
  var idx = state.book.chapters.findIndex(function(c){ return c.id === state.ch.id; });
  var total = state.book.chapters.length;
  var pct = Math.round((idx + 1) / total * 100);
  $('#prog').style.width = pct + '%';
  var rpp = $('#rpProgressText'); if (rpp) rpp.textContent = (idx + 1) + ' / ' + total + ' 章 · ' + pct + '%';
  // 顶部常驻章节条：当前第几章 + 章节名
  var cb = $('#chapterBarText');
  if (cb) cb.textContent = '第 ' + (idx + 1) + ' / ' + total + ' 章 · ' + (state.ch.title || '');
  progress[state.book.id] = { chId: state.ch.id, para: state.para };
  store.put('progress', progress);
}
var pad = $('#reader .pad');
if (pad) pad.addEventListener('click', function(e) {
  if (e.target.closest('.rtools')) return;
  var r = e.currentTarget.getBoundingClientRect();
  var y = (e.clientY - r.top) / r.height;
  if (y < 0.35) prevPara();       // 上 1/3：上一段（章首则上一章）
  else if (y > 0.65) nextPara();  // 下 1/3：下一段（章尾自动下一章由滚动/nextPara 处理）
  else togglePanel();             // 中间 1/3：弹出功能卡
});
// 无限滚动：相邻章节已在容器中，滚到边界前按需 append/prepend，全程不替换正文 DOM
var sheetEl = $('#sheet');
var scrollTick = false;
if (sheetEl) sheetEl.addEventListener('scroll', function() {
  if (!state.book) return;
  if (scrollTick) return; // 用 rAF 节流，避免滚动事件里频繁查 DOM
  scrollTick = true;
  (window.requestAnimationFrame || function(f){ setTimeout(f, 16); })(function() {
    scrollTick = false;
    if (!state.book) return;
    var el = sheetEl;
    var chapters = state.book.chapters;
    var top = el.getBoundingClientRect().top;
    // 1) 当前章/段 = 屏幕顶部可见的 p 所属章节
    var ps = el.querySelectorAll('.ch-seg p');
    var curSeg = null, curPara = 0;
    for (var i = 0; i < ps.length; i++) {
      if (ps[i].getBoundingClientRect().top - top > 8) break;
      curSeg = ps[i].parentNode; curPara = Number(ps[i].getAttribute('data-i')) || 0;
    }
    if (curSeg) {
      var cid = curSeg.getAttribute('data-ch');
      if (cid !== state.ch.id || curPara !== state.para) {
        var c = chapters.find(function(x){ return x.id === cid; });
        if (c) {
          state.ch = c; state.para = curPara;
          updateReaderChrome();
          syncHash();
          markTocCur();
        }
      }
    }
    // 2) 接近底部 → 追加下一章（提前 1.5 屏，滚到时已就绪）
    var segs = el.querySelectorAll('.ch-seg');
    if (!segs.length) return;
    var lastId = segs[segs.length - 1].getAttribute('data-ch');
    var lastIdx = chapters.findIndex(function(c){ return c.id === lastId; });
    if (el.scrollTop + el.clientHeight * 2.5 >= el.scrollHeight && lastIdx < chapters.length - 1) {
      el.insertAdjacentHTML('beforeend', chapterSegHtml(chapters[lastIdx + 1]));
    }
    // 3) 接近顶部 → 顶部插入上一章，并把滚动位置下移新增高度（视觉不跳动）
    var firstId = segs[0].getAttribute('data-ch');
    var firstIdx = chapters.findIndex(function(c){ return c.id === firstId; });
    if (el.scrollTop <= el.clientHeight * 1.5 && firstIdx > 0) {
      var prevH = el.scrollHeight, prevTop = el.scrollTop;
      el.insertAdjacentHTML('afterbegin', chapterSegHtml(chapters[firstIdx - 1]));
      el.scrollTop = prevTop + (el.scrollHeight - prevH);
    }
  });
});
// 触摸：只在整本书的第一章顶部下拉时拦截默认，防止浏览器下拉刷新；章节边界已由上面的连续滚动自然处理
var touchStartY = 0;
if (sheetEl) {
  sheetEl.addEventListener('touchstart', function(e) {
    touchStartY = e.touches[0].clientY;
  }, { passive: true });
  sheetEl.addEventListener('touchmove', function(e) {
    if (!state.book) return;
    var el = sheetEl;
    var dy = e.touches[0].clientY - touchStartY;
    var segs = el.querySelectorAll('.ch-seg');
    var atFirst = segs.length && segs[0].getAttribute('data-ch') === state.book.chapters[0].id;
    // 已在第一章且滚到内容顶部仍下拉 → 阻止整页下拉刷新
    if (atFirst && el.scrollTop <= 2 && dy > 0 && e.cancelable) e.preventDefault();
  }, { passive: false });
}
function syncHash() {
  try { history.replaceState(null, '', '#reader/' + encodeURIComponent(state.book.id) + '/' + encodeURIComponent(state.ch.id)); } catch(e) {}
}
function markTocCur() {
  var box = $('#rpToc'); if (!box) return;
  box.querySelectorAll('[data-ch]').forEach(function(a) {
    a.classList.toggle('cur', a.getAttribute('data-ch') === state.ch.id);
  });
}
function nextPara() {
  var el = $('#sheet');
  var ps = [].slice.call(el.querySelectorAll('.ch-seg p'));
  if (!ps.length) return;
  var at = 0;
  for (var i = 0; i < ps.length; i++) { if (ps[i].getBoundingClientRect().top > 60) { at = i; break; } at = i; }
  var next = at + 1 < ps.length ? ps[at + 1] : null;
  if (!next) {
    // 容器已到最末段：若还有下一章就追加并滚过去，否则不动
    var segs = el.querySelectorAll('.ch-seg');
    var lastIdx = state.book.chapters.findIndex(function(c){ return c.id === segs[segs.length-1].getAttribute('data-ch'); });
    if (lastIdx < state.book.chapters.length - 1) {
      el.insertAdjacentHTML('beforeend', chapterSegHtml(state.book.chapters[lastIdx + 1]));
      next = el.querySelectorAll('.ch-seg p')[ps.length];
    }
  }
  if (next) { scrollToStart(next); updateFromScroll(); }
}
function prevPara() {
  var el = $('#sheet');
  var ps = [].slice.call(el.querySelectorAll('.ch-seg p'));
  if (!ps.length) return;
  var at = 0;
  for (var i = 0; i < ps.length; i++) { if (ps[i].getBoundingClientRect().top > 60) { at = i; break; } at = i; }
  var prev = at > 0 ? ps[at - 1] : null;
  if (!prev) {
    var segs = el.querySelectorAll('.ch-seg');
    var firstIdx = state.book.chapters.findIndex(function(c){ return c.id === segs[0].getAttribute('data-ch'); });
    if (firstIdx > 0) {
      var oldH = el.scrollHeight, oldT = el.scrollTop;
      el.insertAdjacentHTML('afterbegin', chapterSegHtml(state.book.chapters[firstIdx - 1]));
      el.scrollTop = oldT + (el.scrollHeight - oldH);
      prev = el.querySelectorAll('.ch-seg p')[0];
    }
  }
  if (prev) { scrollToStart(prev); updateFromScroll(); }
}
// 从当前滚动位置刷新 state.ch / state.para（供点屏翻页后立即同步）
function updateFromScroll() {
  var el = $('#sheet');
  var top = el.getBoundingClientRect().top;
  var ps = el.querySelectorAll('.ch-seg p');
  for (var i = 0; i < ps.length; i++) {
    var r = ps[i].getBoundingClientRect().top - top;
    if (r > 8) break;
    var cid = ps[i].parentNode.getAttribute('data-ch');
    var c = state.book.chapters.find(function(x){ return x.id === cid; });
    if (c) { state.ch = c; state.para = Number(ps[i].getAttribute('data-i')) || 0; }
  }
  updateReaderChrome(); syncHash(); markTocCur();
}
// 切章：目标章已在容器里就滚动过去（无缝）；否则以目标章为中心重建一次（主动选章，偶发）
function switchChapter(d, chId) {
  if (!state.book) return;
  var chapters = state.book.chapters;
  var idx = chId ? chapters.findIndex(function(c){ return c.id === chId; })
                 : chapters.findIndex(function(c){ return c.id === state.ch.id; }) + d;
  if (idx < 0 || idx >= chapters.length) return;
  var target = chapters[idx];
  var seg = $('#sheet').querySelector('.ch-seg[data-ch="' + target.id + '"]');
  if (seg) {
    scrollToStart(seg);
    updateFromScroll();
  } else {
    state.ch = target; state.para = d < 0 ? Math.max(0, (target.body || '').split('\n').length - 3) : 0;
    renderSheet();
  }
  closePanel();
}
function goChapter(d) { switchChapter(d); }

// ---- 功能卡 ----
function renderToc() {
  var box = $('#rpTocList');
  if (!box || !state.book) return;
  box.innerHTML = sortChapters(state.book.chapters).map(function(c, i) {
    var cur = c.id === state.ch.id ? ' cur' : '';
    return '<a href="#reader/' + esc(state.book.id) + '/' + esc(c.id) + '" class="' + cur.trim() + '" data-ch="' + esc(c.id) + '">' + (i + 1) + '. ' + esc(c.title) + '</a>';
  }).join('');
  box.querySelectorAll('[data-ch]').forEach(function(a) {
    a.onclick = function(e) { e.preventDefault(); closePanel(); var id = a.getAttribute('data-ch'); if (id !== state.ch.id) switchChapter(0, id); };
  });
}
function panelShowMain() {
  var m = $('#rpMain'), s = $('#rpSettingsView');
  if (m) m.style.display = 'flex';
  if (s) s.style.display = 'none';
}
function panelShowSettings() {
  var m = $('#rpMain'), s = $('#rpSettingsView');
  if (m) m.style.display = 'none';
  if (s) s.style.display = 'flex';
  syncSettingLabels();
}
function syncSettingLabels() {
  var fv = $('#rpFontVal'); if (fv) fv.textContent = val(state.font, 17);
  var lv = $('#rpLineVal'); if (lv) lv.textContent = val(state.line, 1.9);
  var mb = $('#rpMode'); if (mb) mb.textContent = state.readMode === 'scroll' ? '滑屏连读' : '点屏翻页';
  var pb = $('#rpParaToggle'); if (pb) pb.textContent = showPara ? '显示' : '隐藏';
  var nb = $('#rpNight'); if (nb) nb.textContent = document.body.classList.contains('dark') ? '日间模式' : '夜间模式';
}
// 段评气泡显示开关
var showPara = store.get('showpara', true);
function applyParaSetting() {
  document.body.classList.toggle('hide-para', !showPara);
  var pb = $('#rpParaToggle'); if (pb) pb.textContent = showPara ? '显示' : '隐藏';
}
function openPanel() {
  $('#reader').classList.add('panel-on');
  panelShowMain();
  var toc = $('#rpToc'); if (toc) toc.style.display = 'none';
  var tt = $('#rpTocToggle'); if (tt) tt.classList.remove('on');
  syncSettingLabels();
  renderToc();
}
function closePanel() { $('#reader').classList.remove('panel-on'); }
function togglePanel() { if ($('#reader').classList.contains('panel-on')) closePanel(); else openPanel(); }
$('#panelMask').onclick = closePanel;
$('#readerBack').onclick = function() { closePanel(); location.hash = '#shelf'; };
var chapterBar = $('#chapterBar');
if (chapterBar) chapterBar.onclick = function() { openPanel(); };
$('#rpPrevCh').onclick = function() { goChapter(-1); };
$('#rpNextCh').onclick = function() { goChapter(1); };
// 目录折叠（☰ 图标，展开的目录列表在按钮行上方）
var rpTocToggle = $('#rpTocToggle');
if (rpTocToggle) rpTocToggle.onclick = function() {
  var toc = $('#rpToc');
  if (!toc) return;
  var open = toc.style.display !== 'block';
  toc.style.display = open ? 'block' : 'none';
  rpTocToggle.classList.toggle('on', open);
};
// 设置视图切换
var rpSettings = $('#rpSettings'); if (rpSettings) rpSettings.onclick = panelShowSettings;
var rpSettingsBack = $('#rpSettingsBack'); if (rpSettingsBack) rpSettingsBack.onclick = panelShowMain;
// 设置项
$('#rpMode').onclick = function() {
  state.readMode = state.readMode === 'scroll' ? 'tap' : 'scroll';
  store.put('readmode', state.readMode);
  syncSettingLabels();
};
$('#rpNight').onclick = function() { document.body.classList.toggle('dark'); syncSettingLabels(); };
$('#rpRemoveShelf').onclick = async function() {
  if (!state.book) return;
  if (!await uiConfirm('确定把《' + state.book.title + '》移出书架？')) return;
  var bid = state.book.id;
  removeFromShelf(bid);
  closePanel();
  go('shelf');
};
$('#rpParaToggle').onclick = function() { showPara = !showPara; store.put('showpara', showPara); applyParaSetting(); };
$('#rpFontDown').onclick = function() { state.font = Math.max(14, val(state.font, 17) - 1); $('#sheet').style.fontSize = state.font + 'px'; syncSettingLabels(); };
$('#rpFontUp').onclick = function() { state.font = Math.min(24, val(state.font, 17) + 1); $('#sheet').style.fontSize = state.font + 'px'; syncSettingLabels(); };
$('#rpLineDown').onclick = function() { state.line = Math.max(1.4, +(val(state.line, 1.9) - 0.1).toFixed(1)); $('#sheet').style.lineHeight = state.line; syncSettingLabels(); };
$('#rpLineUp').onclick = function() { state.line = Math.min(2.6, +(val(state.line, 1.9) + 0.1).toFixed(1)); $('#sheet').style.lineHeight = state.line; syncSettingLabels(); };

// ---- 评论（书评 / 章评 / 段评）—— 模仿起点/番茄 ----
var cmtCtx = { type: 'book', bookId: null, chapterId: null, para: null };
var cmtCache = { bookId: null, rows: [], byChapter: {}, byPara: {} };
var myLikes = {}; // 当前用户已点赞的评论 id 集合

// 评论查询是否带登录态：登录时带（RLS 放行"已通过/自己/管理员"），匿名只看已通过
function cmtAuth() { return me() ? true : false; }
function cmtQuery(bookId, chapterId, para) {
  var q = '/rest/v1/comments?book_id=eq.' + encodeURIComponent(bookId) + '&select=*&order=created_at.asc';
  if (chapterId === null || chapterId === undefined) q += '&chapter_id=is.null&para=is.null';
  else {
    q += '&chapter_id=eq.' + encodeURIComponent(chapterId);
    if (para === null || para === undefined) q += '&para=is.null';
    else q += '&para=eq.' + para;
  }
  return q;
}
// 加载当前用户已点赞的评论（用于点赞按钮高亮）
async function loadMyLikes(cb) {
  if (!SUPA_READY || !myUid()) { myLikes = {}; if (cb) cb(); return; }
  try {
    var rows = await supaFetch('/rest/v1/comment_likes?user_id=eq.' + encodeURIComponent(myUid()) + '&select=comment_id', { auth: true });
    myLikes = {};
    (rows || []).forEach(function(r){ myLikes[r.comment_id] = true; });
  } catch(e) { myLikes = {}; }
  if (cb) cb();
}
// 只更新已渲染点赞按钮的高亮/数字（不重新生成列表，避免渲染循环）
function refreshLikeButtons() {
  document.querySelectorAll('.cmt-like[data-like]').forEach(function(btn){
    var id = btn.getAttribute('data-like');
    var liked = !!myLikes[id];
    btn.classList.toggle('liked', liked);
    var m = btn.textContent.match(/\d+/);
    var n = m ? m[0] : '0';
    btn.textContent = (liked ? '👍' : '👍︎') + ' ' + n;
  });
}
// 段评数 / 章评数（从缓存读，供 chapterSegHtml 用）
function paraCmtCount(chId, para) { return (cmtCache.byPara[chId + ':' + para] || []).length; }
// 一次加载整本书的评论，建立索引（段评）
async function loadCmtCache(bookId) {
  if (!SUPA_READY) return;
  try {
    var rows = await supaFetch('/rest/v1/comments?book_id=eq.' + encodeURIComponent(bookId) + '&select=*&order=created_at.asc', { auth: cmtAuth() });
    cmtCache = { bookId: bookId, rows: rows || [], byChapter: {}, byPara: {} };
    loadMyLikes(function(){ refreshLikeButtons(); }); // 只更新已渲染的点赞按钮，不整体重渲染（避免循环）
    (rows || []).forEach(function(r) {
      if (!r.chapter_id) return;
      if (r.para === null || r.para === undefined) {
        (cmtCache.byChapter[r.chapter_id] = cmtCache.byChapter[r.chapter_id] || []).push(r);
      } else {
        var k = r.chapter_id + ':' + r.para;
        (cmtCache.byPara[k] = cmtCache.byPara[k] || []).push(r);
      }
    });
  } catch(e) { cmtCache = { bookId: bookId, rows: [], byChapter: {}, byPara: {} }; }
}
// 渲染完正文后：加载评论缓存并刷新气泡/章末区
async function decorateComments(bookId) {
  if (isLocalBookId(bookId)) return;
  await loadCmtCache(bookId);
  $('#sheet').querySelectorAll('.ch-seg').forEach(function(seg) {
    var chId = seg.getAttribute('data-ch');
    // 段评气泡
    seg.querySelectorAll('p[data-i]').forEach(function(p) {
      var i = p.getAttribute('data-i');
      var old = p.querySelector('.para-bubble'); if (old) old.remove();
      var n = paraCmtCount(chId, i);
      var b = document.createElement('span');
      b.className = 'para-bubble' + (n > 0 ? '' : ' zero'); b.setAttribute('data-para', i); b.title = '段评';
      b.textContent = n > 0 ? ('💬' + n) : '＋';
      p.appendChild(b);
    });
  });
}
// 加载书评计数到书页按钮
async function loadCommentCount(bookId, chapterId, para, sel) {
  if (isLocalBookId(bookId)) return;
  var el = typeof sel === 'string' ? $(sel) : sel;
  if (!el || !SUPA_READY) return;
  try {
    var rows = await supaFetch(cmtQuery(bookId, chapterId, para), { auth: cmtAuth() });
    el.textContent = '(' + (rows ? rows.length : 0) + ')';
  } catch(e) { el.textContent = ''; }
}
// 打开评论弹层（段评/章评）
function openComment(type, bookId, chapterId, para) {
  if (isLocalBookId(bookId)) return; // 本地书不支持评论
  ensureUserProfiles();
  if (!SUPA_READY) return toast('站点未配置数据库，评论暂不可用');
  cmtCtx = { type: type, bookId: bookId, chapterId: chapterId, para: para };
  var b = bookById(bookId);
  var title = '书评 · ' + (b ? b.title : '');
  if (type === 'para') title = '段评 · 第 ' + (para + 1) + ' 段';
  $('#cmtTitle').textContent = title;
  $('#cmtMask').style.display = 'block';
  $('#cmtBox').style.display = 'flex';
  $('#cmtInput').value = '';
  var hint = $('#cmtHint');
  if (hint) hint.textContent = me() ? ('以 ' + displayName() + ' 身份发表') : '请先登录后再发表评论';
  renderComments();
}
function closeComment() { $('#cmtMask').style.display = 'none'; $('#cmtBox').style.display = 'none'; }
function commentItemHtml(r) {
  var own = me() && r.user_id === myUid();
  var name = r.user_name || '读者';
  var time = r.created_at ? new Date(r.created_at).toLocaleString('zh-CN', { month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : '';
  var pending = r.approved === false ? '<span class="cmt-pending">待审核</span>' : '';
  var liked = !!myLikes[r.id];
  var likeBtn = '<button class="cmt-like' + (liked ? ' liked' : '') + '" data-like="' + esc(r.id) + '">' + (liked ? '👍' : '👍︎') + ' ' + (r.likes || 0) + '</button>';
  var avHtml = avatarForUser(r.user_id, name, 28, 'cmt-av');
  return '<div class="cmt-item"><div class="cmt-meta">' +
    avHtml +
    '<span class="cmt-name">' + esc(name) + '</span><span class="cmt-time">' + esc(time) + '</span>' + pending +
    (own ? '<button class="cmt-del" data-del="' + esc(r.id) + '">删除</button>' : '') +
    '</div><div class="cmt-text">' + esc(r.content) + '</div>' + likeBtn + '</div>';
}
async function renderComments() {
  var box = $('#cmtList'); if (!box) return;
  box.innerHTML = '<p class="cmt-empty">加载中…</p>';
  try {
    var rows = null;
    if (cmtCtx.type === 'book') rows = cmtCache.bookId === cmtCtx.bookId ? cmtCache.rows.filter(function(r){ return !r.chapter_id; }) : null;
    if (!rows) rows = await supaFetch(cmtQuery(cmtCtx.bookId, cmtCtx.chapterId, cmtCtx.para), { auth: cmtAuth() });
    if (!rows || !rows.length) { box.innerHTML = '<p class="cmt-empty">还没有评论，来抢沙发吧～</p>'; return; }
    box.innerHTML = rows.map(commentItemHtml).join('');
    bindCmtItemEvents(box);
  } catch(e) { box.innerHTML = '<p class="cmt-empty">评论加载失败：' + esc(e.message) + '</p>'; }
}
function bindCmtItemEvents(box) {
  box.querySelectorAll('[data-del]').forEach(function(btn){ btn.onclick = function(){ withBtnLoading(this, '删除中…', function(){ return deleteComment(btn.getAttribute('data-del')); }); }; });
  box.querySelectorAll('[data-like]').forEach(function(btn){
    btn.onclick = function(){
      if (!requireLogin()) return;
      var id = btn.getAttribute('data-like');
      btn.disabled = true;
      supaFetch('/rest/v1/rpc/toggle_comment_like', { method:'POST', auth:true, body: JSON.stringify({ p_id: id }) })
        .then(function(res){
          var liked = !!(res && res.liked), likes = res && typeof res.likes === 'number' ? res.likes : 0;
          if (liked) myLikes[id] = true; else delete myLikes[id];
          btn.classList.toggle('liked', liked);
          btn.textContent = (liked ? '👍' : '👍︎') + ' ' + likes;
        })
        .catch(function(e){ toast('操作失败：' + e.message); })
        .finally(function(){ btn.disabled = false; });
    };
  });
}
function afterCommentChange() {
  if (isLocalBookId(cmtCtx.bookId)) return;
  loadCmtCache(cmtCtx.bookId).then(function(){
    renderComments();
    if (cur === 'reader') decorateComments(cmtCtx.bookId);
    if (cur === 'book') renderBookCmt();
    loadCommentCount(cmtCtx.bookId, null, null, '#bookCmtCount');
  });
}
async function postComment() {
  if (!requireLogin()) return;
  var input = $('#cmtInput');
  var content = input.value.trim();
  if (!content) return toast('评论内容不能为空');
  try {
    await supaFetch('/rest/v1/comments', {
      method: 'POST', auth: true, headers: { 'Prefer': 'return=representation' },
      body: JSON.stringify({
        book_id: cmtCtx.bookId, chapter_id: cmtCtx.chapterId, para: cmtCtx.para,
        user_id: myUid(), user_name: displayName(), content: content
      })
    });
    input.value = '';
    afterCommentChange();
    toast('评论已发表，待管理员审核通过后显示。');
  } catch(e) { toast('发表失败：' + e.message); }
}
async function deleteComment(id) {
  if (!await uiConfirm('删除这条评论？')) return;
  try {
    await supaFetch('/rest/v1/comments?id=eq.' + encodeURIComponent(id), { method: 'DELETE', auth: true });
    afterCommentChange();
  } catch(e) { toast('删除失败：' + e.message); }
}
// 书详情页内嵌书评区（起点/番茄式：列表 + 发表框）
async function renderBookCmt() {
  var box = $('#bookCmtSection'); if (!box) return;
  var bid = box.getAttribute('data-book');
  if (isLocalBookId(bid)) { box.innerHTML = ''; return; }
  await loadCmtCache(bid);
  var mine = cmtCache.rows.filter(function(r){ return !r.chapter_id; });
  var html = '<h3 style="margin:0 0 10px;font-size:16px">书评 <span class="sub" style="font-weight:400">(' + mine.length + ')</span></h3>';
  if (!me()) html += '<p class="sub">登录后发表书评</p>';
  else html += '<div class="bookcmt-post"><textarea id="bookCmtInput" placeholder="说说你对这本书的看法…"></textarea><button class="btn" id="bookCmtPost" style="margin-top:6px">发表书评</button></div>';
  html += '<div class="bookcmt-list">' + (mine.length ? mine.map(commentItemHtml).join('') : '<p class="cmt-empty">还没有书评，来抢沙发吧～</p>') + '</div>';
  box.innerHTML = html;
  var bp = $('#bookCmtPost'); if (bp) bp.onclick = function(){
    withBtnLoading(this, '发表中…', async function(){
      if (!requireLogin()) return;
      var v = $('#bookCmtInput').value.trim(); if (!v) return toast('内容不能为空');
      var bid = cmtCtx.bookId || box.getAttribute('data-book');
      await supaFetch('/rest/v1/comments', { method:'POST', auth:true, headers:{'Prefer':'return=representation'},
        body: JSON.stringify({ book_id: bid, chapter_id:null, para:null, user_id:myUid(), user_name:displayName(), content:v }) });
      $('#bookCmtInput').value=''; cmtCtx={type:'book',bookId:bid,chapterId:null,para:null}; afterCommentChange();
      toast('评论已发表，待管理员审核通过后显示。');
    });
  };
  bindCmtItemEvents(box);
}
(function bindCommentUI(){
  var mask = $('#cmtMask'); if (mask) mask.onclick = closeComment;
  var close = $('#cmtClose'); if (close) close.onclick = closeComment;
  var post = $('#cmtPost'); if (post) post.onclick = function(){ withBtnLoading(this, '发表中…', postComment); };
  var rbc = $('#rpCmtEntry'); if (rbc) rbc.onclick = function(){ if (state.book) openComment('book', state.book.id, null, null); };
  // 段评气泡：正文里点击（事件委托）
  if (sheetEl) sheetEl.addEventListener('click', function(e){
    var bub = e.target.closest('.para-bubble');
    if (bub && state.book) {
      e.preventDefault(); e.stopPropagation();
      var seg = bub.closest('.ch-seg');
      openComment('para', state.book.id, seg.getAttribute('data-ch'), Number(bub.getAttribute('data-para'))||0);
    }
  }, true);
})();

// ---- 管理员审核后台 ----
function openAdmin() {
  go('admin');
  // 管理员身份可能尚未检测完成（页面刚加载），检测完成后由 boot/doLogin 链触发 renderAdmin。
  if (isAdmin) renderAdmin();
  else if (!SUPA_READY || (!me())) { toast('请先以管理员账号登录'); go('shelf'); }
}
// 记录每本书折叠状态（按 tab 区分键；默认展开，可手动折叠）
var adminFold = {};
var adminFilter = 'pending'; // 默认展示待审核书籍；可切 'approved'
var adminQuery = '';
// 章节是否"正在等待审核"：approved=false 且未被驳回（已驳回的章节已处理过，不再等待审核）
function chAwaitingReview(c) { return c.approved === false && !c.rejected; }
function renderAdmin() {
  ensureUserProfiles();
  var box = $('#adminList'); if (!box) return;
  // tab 高亮（所有分支通用）
  document.querySelectorAll('.adm-tab').forEach(function(t){ t.classList.toggle('on', t.getAttribute('data-filter') === adminFilter); });
  var allBooks = USER_BOOKS.slice();
  var pending = 0;
  allBooks.forEach(function(b){ (b.chapters || []).forEach(function(c){ if (chAwaitingReview(c)) pending++; }); });
  var pc = $('#adminPendingCount'); if (pc) pc.textContent = pending;
  if (adminFilter === 'comments') { renderAdminComments(box); return; }
  if (adminFilter === 'reports') { renderAdminReports(box); return; }
  // 筛选：按「章节」分组，已驳回章节（同草稿）不出现在管理后台
  //   待审核 tab：只列正在等待审核的章节；已审核 tab：只列已上架章节
  //   同一本书可能同时出现在两个 tab，各自只显示对应状态的章节
  var q = adminQuery.trim().toLowerCase();
  var books = [];
  allBooks.forEach(function(b) {
    var allChs = sortChapters(b.chapters || []);
    if (!allChs.length) return;
    var chs = allChs.filter(function(c){
      if (adminFilter === 'pending') return chAwaitingReview(c);
      if (adminFilter === 'approved') return c.approved !== false; // 已上架，排除已驳回
      return false;
    });
    if (!chs.length) return;
    if (q) {
      var hay = [b.title, b.author, b.owner_name].concat(chs.map(function(c){ return c.title; })).join(' ').toLowerCase();
      if (hay.indexOf(q) < 0) return;
    }
    books.push({ b: b, chs: chs });
  });
  if (!allBooks.some(function(b){ return (b.chapters || []).length; })) { box.innerHTML = '<p class="sub">还没有用户发布的章节。</p>'; return; }
  if (!books.length) {
    box.innerHTML = '<p class="sub">' + (q ? '没有匹配的书籍。' : (adminFilter === 'pending' ? '没有待审核的书籍，全部已审核。' : '还没有已审核的书籍。')) + '</p>';
    return;
  }
  var html = '';
  books.forEach(function(item) {
    var b = item.b, chs = item.chs;
    // 折叠状态按 tab 区分，避免同一本书在两个 tab 互相影响；默认都展开，切换 tab 即可见对应章节
    var foldKey = adminFilter + '|' + b.id;
    if (adminFold[foldKey] === undefined) adminFold[foldKey] = true;
    var open = adminFold[foldKey];
    html += '<div class="adm-book" style="margin-top:12px;border:1px solid var(--line);border-radius:10px;overflow:hidden">' +
      '<div class="adm-book-head" style="display:flex;align-items:center;gap:8px;padding:10px 12px;background:var(--card)">' +
      '<div class="adm-fold-zone" data-fold="' + esc(b.id) + '" style="flex:1;min-width:0;display:flex;align-items:center;gap:10px;cursor:pointer;color:var(--ink)">' +
      '<div class="adm-cover" style="' + cover(b) + ';width:36px;height:50px;border-radius:5px;flex:none;color:#fff;font-size:12px;display:flex;align-items:center;justify-content:center">' + esc(b.title.slice(0,2)) + '</div>' +
      '<div style="flex:1;min-width:0"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b>' + esc(b.title) + '</b>' +
      (adminFilter === 'pending'
        ? '<span class="adm-badge off">' + chs.length + ' 待审核</span>'
        : '<span class="adm-badge on">' + chs.length + ' 已审</span>') + '</div>' +
      '<div class="sub">' + userAvatarTag(b.owner_id, b.author, 18) + ' · ' + chs.length + ' 章</div></div>' +
      '<span class="adm-fold-arrow" style="color:var(--dim);transition:transform .2s;transform:rotate(' + (open ? '180' : '0') + 'deg)">▾</span>' +
      '</div>' +
      '<div style="display:flex;gap:6px;flex:none">' +
      (adminFilter === 'pending' ? '<button class="btn ghost danger" data-rejectall="' + esc(b.id) + '" style="padding:7px 10px;font-size:12px">全部驳回</button>' : '') +
      '<button class="btn ghost danger" data-downbook="' + esc(b.id) + '" style="padding:7px 10px;font-size:12px">下架整本</button>' +
      '</div>' +
      '</div>' +
      '<div class="adm-book-body" data-body="' + esc(b.id) + '" style="display:' + (open ? 'block' : 'none') + '">';
    chs.forEach(function(c) {
      var badge = c.approved === false
        ? (c.rejected
            ? '<span class="adm-badge reject">已驳回</span>'
            : '<span class="adm-badge off">待审核</span>')
        : '<span class="adm-badge on">已上架</span>';
      var act = c.approved === false
        ? '<button class="btn adm-btn" data-on="' + esc(b.id) + '|' + esc(c.id) + '" style="flex:none;padding:7px 12px">通过</button>' +
          (c.rejected ? '' : '<button class="btn ghost danger adm-btn" data-reject="' + esc(b.id) + '|' + esc(c.id) + '" style="flex:none;padding:7px 12px">驳回</button>')
        : '<button class="btn ghost adm-btn" data-off="' + esc(b.id) + '|' + esc(c.id) + '" style="flex:none;padding:7px 12px">下架</button>';
      var reason = (c.approved === false && c.rejected && c.reject_reason)
        ? '<div class="sub" style="color:#c0392b;margin-top:3px">驳回理由：' + esc(c.reject_reason) + '</div>' : '';
      html += '<div class="adm-row" style="display:flex;align-items:center;gap:8px;border-top:1px solid var(--line);padding:10px 12px">' +
        '<div style="flex:1;min-width:0"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b style="font-size:13px">' + esc(c.title) + '</b>' + badge + '</div>' +
        '<div class="sub">' + val(c.words, (c.body || '').length) + ' 字</div>' + reason + '</div>' +
        '<button class="btn ghost adm-review" data-review="' + esc(b.id) + '|' + esc(c.id) + '" style="flex:none;padding:7px 12px">审阅</button>' +
        '<div style="display:flex;gap:6px">' + act + '</div></div>';
    });
    html += '</div></div>';
  });
  box.innerHTML = html;
  // 折叠（按 tab 区分键）
  box.querySelectorAll('[data-fold]').forEach(function(btn){
    btn.onclick = function() {
      var id = btn.getAttribute('data-fold');
      var fk = adminFilter + '|' + id;
      adminFold[fk] = !adminFold[fk];
      var body = box.querySelector('[data-body="' + id + '"]');
      var arrow = btn.querySelector('.adm-fold-arrow');
      if (body) body.style.display = adminFold[fk] ? 'block' : 'none';
      if (arrow) arrow.style.transform = 'rotate(' + (adminFold[fk] ? '180' : '0') + 'deg)';
    };
  });
  bindAdminReview(box);
  box.querySelectorAll('[data-downbook]').forEach(function(btn){ btn.onclick = function(){ withBtnLoading(this, '下架中…', function(){ return downBookWhole(btn.getAttribute('data-downbook')); }); }; });
  box.querySelectorAll('[data-rejectall]').forEach(function(btn){ btn.onclick = function(){ withBtnLoading(this, '驳回中…', function(){ return rejectBookPending(btn.getAttribute('data-rejectall')); }); }; });
}
function splitKey(s) { var i = String(s).indexOf('|'); return [s.slice(0, i), s.slice(i + 1)]; }

// ---- 通知中心 ----
// 视觉高亮集合：openNotify 打开时数据库已立即全标已读，但把当时未读的 id 记在这里，
// 仅让本次打开保留高亮背景（.nt-highlight）；红点/未读标签/分组归属按真实 is_read 立即变已读，
// 下次打开清空集合即高亮消失。
var notifyVisualUnread = {};
var notifyRowsCache = [];
function notifyItemHtml(n) {
  var time = n.created_at ? new Date(n.created_at).toLocaleString('zh-CN', { month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : '';
  var noJump = /^(chapter_on|book_on|chapter_off|book_off|chapter_reject)$/.test(n.type || '');
  var link = noJump ? '' : (n.link || '');
  // 已读通知的 30 天删除倒计时（按真实 read_at，打开即已读后即开始倒计时）
  var countdown = '';
  if (n.is_read && n.read_at) {
    var del = new Date(new Date(n.read_at).getTime() + 30 * 86400000);
    var days = Math.max(0, Math.ceil((del.getTime() - Date.now()) / 86400000));
    countdown = '<span class="nt-countdown">' + days + ' 天后删除</span>';
  }
  var unread = !n.is_read; // 红点/未读标签/分组/淡化全按真实已读状态
  var cls = 'notify-item ' + (unread ? 'unread' : 'read') + (notifyVisualUnread[n.id] ? ' nt-highlight' : '');
  var actorHtml = '';
  var actor = n.actor_id && userProfiles[n.actor_id];
  var actorName = actor ? (actor.nick || '读者') : (n.actor_id === myUid() ? displayName() : '');
  if (n.actor_id) actorHtml = '<div class="nt-actor">' + userAvatarTag(n.actor_id, actorName, 20) + '</div>';
  return '<div class="' + cls + '" data-notify="' + esc(n.id) + '" data-link="' + esc(link) + '">' +
    actorHtml +
    '<div class="nt-title">' + (unread ? '<span class="nt-dot"></span>' : '') + esc(n.title || '通知') + (unread ? '<span class="nt-unread-tag">未读</span>' : '') + '</div>' +
    '<div class="nt-body">' + esc(n.body || '') + '</div>' +
    '<div class="nt-time">' + esc(time) + countdown + '</div></div>';
}
function bindNotifyItems(box) {
  box.querySelectorAll('[data-notify]').forEach(function(item){
    item.onclick = function(){
      var id = item.getAttribute('data-notify'), link = item.getAttribute('data-link');
      var n = notifyRowsCache.find(function(x){ return x.id === id; });
      if (n && !n.is_read) {
        // 真实未读：标已读并记录 read_at
        supaFetch('/rest/v1/rpc/mark_notification_read', { method:'POST', auth:true, body: JSON.stringify({ p_id: id }) })
          .then(function(){
            n.is_read = true; n.read_at = new Date().toISOString();
            var cnt = notifyRowsCache.filter(function(x){ return !x.is_read; }).length;
            renderNotifications(notifyRowsCache);
            updateBellBadge(cnt);
          }).catch(function(){});
      } else if (notifyVisualUnread[id]) {
        // 仅高亮（数据库已读）：点击取消该条高亮，不动角标
        delete notifyVisualUnread[id];
        renderNotifications(notifyRowsCache);
      }
      if (link) goLink(link);
    };
  });
}
function renderNotifications(rows) {
  var box = $('#notifyList'); if (!box) return;
  notifyRowsCache = rows || [];
  // 未读置顶、已读不折叠全部列出，按真实 is_read 分组（高亮仅作背景提示，不影响分类）
  var unread = notifyRowsCache.filter(function(n){ return !n.is_read; });
  var read = notifyRowsCache.filter(function(n){ return !!n.is_read; });
  var clearBtn = $('#notifyClearRead');
  if (clearBtn) clearBtn.style.display = read.length ? '' : 'none'; // 仅有已读通知时显示「删除已读」
  if (!notifyRowsCache.length) { box.innerHTML = '<p class="notify-empty">暂无通知</p>'; return; }
  var html = '';
  if (unread.length) {
    html += '<div class="nt-group-label nt-group-unread">未读 (' + unread.length + ')</div>';
    html += unread.map(notifyItemHtml).join('');
  }
  if (read.length) {
    html += '<div class="nt-group-label nt-group-read">已读 (' + read.length + ')</div>';
    html += read.map(notifyItemHtml).join('');
  }
  box.innerHTML = html;
  bindNotifyItems(box);
}
async function loadNotifications() {
  if (!SUPA_READY || !me()) { updateBellBadge(0); return []; }
  try {
    try { await supaFetch('/rest/v1/rpc/cleanup_old_notifications', { method:'POST', auth:true, body: JSON.stringify({}) }); } catch(e){}
    var rows = await supaFetch('/rest/v1/notifications?select=*&order=created_at.desc&limit=50', { auth: true });
    var unread = (rows || []).filter(function(n){ return !n.is_read; }).length;
    updateBellBadge(unread);
    renderNotifications(rows || []);
    return rows || [];
  } catch(e) { updateBellBadge(0); return []; }
}
function updateBellBadge(n) {
  ['bellBadge','bellBadgeDesk'].forEach(function(id){
    var el = document.getElementById(id); if (!el) return;
    if (n > 0) { el.textContent = n > 99 ? '99+' : n; el.classList.add('show'); }
    else { el.textContent = ''; el.classList.remove('show'); }
  });
}
function goLink(link) {
  if (!link) return;
  closeNotify();
  location.hash = link;
}
async function openNotify() {
  ensureUserProfiles();
  $('#notifyMask').style.display = 'block'; $('#notifyBox').style.display = 'flex';
  notifyVisualUnread = {}; // 每次打开重置视觉高亮集合
  if (SUPA_READY && me()) {
    // 先拉当前真实状态，记录打开瞬间的未读 id（本次仍保留未读视觉效果）
    var rows = await loadNotifications();
    (rows || []).forEach(function(n){ if (!n.is_read) notifyVisualUnread[n.id] = true; });
    // 数据库立即全部标已读、角标清零、read_at 开始 30 天倒计时
    try { await supaFetch('/rest/v1/rpc/mark_all_notifications_read', { method:'POST', auth:true, body: JSON.stringify({}) }); } catch(e){}
    updateBellBadge(0);
    var now = new Date().toISOString();
    (rows || []).forEach(function(n){ if (notifyVisualUnread[n.id]) { n.is_read = true; n.read_at = now; } });
    renderNotifications(rows || []); // 视觉高亮靠 notifyVisualUnread 保留，数据已是已读
  } else {
    loadNotifications();
  }
}
function closeNotify() { notifyVisualUnread = {}; $('#notifyMask').style.display = 'none'; $('#notifyBox').style.display = 'none'; }
// 一键删除当前用户全部已读通知
async function deleteReadNotifications() {
  var readCnt = notifyRowsCache.filter(function(n){ return !!n.is_read; }).length;
  if (!readCnt) return toast('没有已读通知可删除');
  if (!await uiConfirm('删除全部 ' + readCnt + ' 条已读通知？此操作不可恢复。')) return;
  try {
    await supaFetch('/rest/v1/rpc/delete_read_notifications', { method:'POST', auth:true, body: JSON.stringify({}) });
    notifyVisualUnread = {};
    await loadNotifications();
    toast('已删除 ' + readCnt + ' 条已读通知');
  } catch(e) { toast('删除失败：' + e.message); }
}
(function bindNotify(){
  ['bellBtn','bellBtnDesk'].forEach(function(id){
    var el = document.getElementById(id); if (el) el.onclick = openNotify;
  });
  var m = $('#notifyMask'); if (m) m.onclick = closeNotify;
  var c = $('#notifyClose'); if (c) c.onclick = closeNotify;
  var cr = $('#notifyClearRead'); if (cr) cr.onclick = function(){ withBtnLoading(this, '删除中…', deleteReadNotifications); };
})();

// ---- 评论管理：分待审核/已审核，审核通过/下架/删除 ----
var cmtFilter = 'pending'; // 评论管理默认显示待审核
async function renderAdminComments(box) {
  box.innerHTML = '<p class="sub">加载评论…</p>';
  try {
    var rows = await supaFetch('/rest/v1/comments?select=*&order=created_at.desc', { auth: true });
    // 段评原文需要正文：按章加载涉及到的公版书章节（用户书正文本就在内存）
    var needChs = [], needBooks = [];
    (rows || []).forEach(function(r){
      if (r.para === null || r.para === undefined || !r.chapter_id) return;
      if (isPublicBookId(r.book_id)) {
        var key = r.book_id + '|' + r.chapter_id;
        if (needChs.indexOf(key) < 0) needChs.push(key);
        if (needBooks.indexOf(r.book_id) < 0) needBooks.push(r.book_id);
      }
    });
    if (needBooks.length) await Promise.all(needBooks.map(ensureCatalog));
    if (needChs.length) {
      await Promise.all(needChs.map(function(k){ var p = k.split('|'); return ensureChapterBody(p[0], p[1]); }));
    }
    var q = adminQuery.trim().toLowerCase();
    var pendingCnt = (rows || []).filter(function(r){ return r.approved === false; }).length;
    var approvedCnt = (rows || []).length - pendingCnt;
    var pc = $('#adminPendingCount'); if (pc) pc.textContent = pendingCnt;
    // 二级 tab：待审核 / 已审核
    var tabsHtml = '<div class="adm-tabs cmt-tabs" style="margin:4px 0 10px">' +
      '<button class="adm-tab' + (cmtFilter === 'pending' ? ' on' : '') + '" data-cmt-filter="pending">待审核 (' + pendingCnt + ')</button>' +
      '<button class="adm-tab' + (cmtFilter === 'approved' ? ' on' : '') + '" data-cmt-filter="approved">已审核 (' + approvedCnt + ')</button></div>';
    var list = (rows || []).filter(function(r){
      if (cmtFilter === 'pending' && r.approved !== false) return false;
      if (cmtFilter === 'approved' && r.approved === false) return false;
      if (!q) return true;
      var b = bookById(r.book_id);
      var hay = [r.content, r.user_name, b ? b.title : '', r.book_id].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    if (!list.length) {
      box.innerHTML = tabsHtml + '<p class="sub">' + (q ? '没有匹配的评论。' : (cmtFilter === 'pending' ? '没有待审核的评论，全部已审核。' : '还没有已审核的评论。')) + '</p>';
      bindCmtTabs(box);
      return;
    }
    var html = '';
    list.forEach(function(r) {
      var b = bookById(r.book_id);
      var approved = r.approved !== false;
      var badge = approved ? '<span class="adm-badge on">已通过</span>' : '<span class="adm-badge off">待审核</span>';
      var type = !r.chapter_id ? '书评' : (r.para === null || r.para === undefined ? '章评' : '段评');
      var time = r.created_at ? new Date(r.created_at).toLocaleString('zh-CN', { month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : '';
      var act = approved
        ? '<button class="btn ghost adm-btn" data-cmt-off="' + esc(r.id) + '" style="flex:none;padding:6px 10px">下架</button>'
        : '<button class="btn adm-btn" data-cmt-on="' + esc(r.id) + '" style="flex:none;padding:6px 10px">通过</button>';
      // 段评：取对应段落原文，方便审核时对照
      var origHtml = '';
      if (r.para !== null && r.para !== undefined && b && r.chapter_id) {
        var ch = (b.chapters || []).find(function(x){ return x.id === r.chapter_id; });
        if (ch && ch.body) {
          var paras = ch.body.split('\n');
          var orig = paras[r.para] || '';
          if (orig) origHtml = '<div class="cmt-original">原文：' + esc(orig.length > 120 ? orig.slice(0, 120) + '…' : orig) + '</div>';
        }
      }
      html += '<div class="adm-row" style="border:1px solid var(--line);border-radius:9px;padding:11px 12px;margin-top:8px">' +
        '<div style="flex:1;min-width:0">' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b style="font-size:13px">' + esc(b ? b.title : r.book_id) + '</b>' + badge + '<span class="adm-badge">' + type + '</span></div>' +
        '<div class="sub">' + userAvatarTag(r.user_id, r.user_name || '读者', 18) + ' · ' + esc(time) + ' · 👍' + (r.likes || 0) + '</div>' +
        origHtml +
        '<div style="font-size:13px;line-height:1.6;margin-top:6px;word-break:break-word">' + esc(r.content) + '</div></div>' +
        '<div style="display:flex;gap:6px;margin-top:8px">' + act +
        '<button class="btn ghost danger" data-cmt-del="' + esc(r.id) + '" style="flex:none;padding:6px 10px">删除</button></div></div>';
    });
    box.innerHTML = tabsHtml + html;
    bindCmtTabs(box);
    box.querySelectorAll('[data-cmt-on]').forEach(function(btn){ btn.onclick = function(){ withBtnLoading(this, '通过中…', function(){ return adminReviewComment(btn.getAttribute('data-cmt-on'), true); }); }; });
    box.querySelectorAll('[data-cmt-off]').forEach(function(btn){ btn.onclick = function(){ withBtnLoading(this, '下架中…', function(){ return adminReviewComment(btn.getAttribute('data-cmt-off'), false); }); }; });
    box.querySelectorAll('[data-cmt-del]').forEach(function(btn){ btn.onclick = function(){ withBtnLoading(this, '删除中…', function(){ return adminDeleteComment(btn.getAttribute('data-cmt-del')); }); }; });
  } catch(e) { box.innerHTML = '<p class="sub">评论加载失败：' + esc(e.message) + '</p>'; }
}
async function adminReviewComment(id, approved) {
  if (!await uiConfirm('确定要' + (approved ? '通过' : '下架') + '这条评论？')) return;
  try {
    await supaFetch('/rest/v1/rpc/set_comment_approved', { method:'POST', auth:true, body: JSON.stringify({ p_id: id, p_approved: approved }) });
    renderAdminComments($('#adminList'));
  } catch(e) { toast('操作失败：' + e.message); }
}
async function adminDeleteComment(id) {
  if (!await uiConfirm('确定删除这条评论？此操作不可恢复。')) return;
  try {
    await supaFetch('/rest/v1/rpc/admin_delete_comment', { method:'POST', auth:true, body: JSON.stringify({ p_id: id }) });
    renderAdminComments($('#adminList'));
  } catch(e) { toast('操作失败：' + e.message); }
}
function bindCmtTabs(box) {
  box.querySelectorAll('[data-cmt-filter]').forEach(function(t){
    t.onclick = function(){ cmtFilter = t.getAttribute('data-cmt-filter'); renderAdminComments(box); };
  });
}

// ---- 书籍/章节举报（读者提交 → 管理员处理 → 站内通知）----
var REPORT_REASONS = ['侵权', '辱骂', '暴力', '违法', '色情低俗', '垃圾广告', '诈骗', '其他'];
var reportCtx = { bookId: null, chapters: [] };
async function openReportModal(bookId) {
  if (isLocalBookId(bookId)) return; // 本地书不支持举报
  if (!requireLogin()) return;
  await ensureCatalog(bookId);
  var b = bookById(bookId); if (!b) return;
  reportCtx = { bookId: bookId, chapters: sortChapters(visibleChapters(b)) };
  var body = $('#reportBody'); if (!body) return;
  body.innerHTML = '<div class="rp-field"><div class="rp-label">举报《' + esc(b.title) + '》</div>' +
    '<div class="rp-radios">' +
      '<label><input type="radio" name="rpTarget" value="" checked> 整本书</label>' +
      '<label><input type="radio" name="rpTarget" value="ch"> 指定章节</label>' +
    '</div>' +
    '<select id="rpChapter" class="rp-select" style="display:none">' +
      reportCtx.chapters.map(function(c){ return '<option value="' + esc(c.id) + '">' + esc(c.title) + '</option>'; }).join('') +
    '</select></div>' +
    '<div class="rp-field"><div class="rp-label">举报原因（可多选）</div><div class="rp-reasons" id="rpReasons">' +
      REPORT_REASONS.map(function(r){ return '<label class="rp-reason"><input type="checkbox" value="' + esc(r) + '">' + esc(r) + '</label>'; }).join('') +
    '</div></div>' +
    '<div class="rp-field"><div class="rp-label">补充说明（选填）</div>' +
      '<textarea id="rpDetail" class="rp-detail" placeholder="请描述具体问题，便于管理员核实"></textarea></div>' +
    '<button class="btn rp-submit" id="rpSubmit">提交举报</button>' +
    '<p class="pub-note" style="margin-top:10px">举报将提交给管理员核实处理，处理结果会通过站内通知告知你。</p>';
  body.querySelectorAll('input[name="rpTarget"]').forEach(function(r){
    r.onchange = function(){ $('#rpChapter').style.display = (r.value === 'ch' && r.checked) ? 'block' : 'none'; };
  });
  body.querySelectorAll('#rpReasons input').forEach(function(cb){
    cb.onchange = function(){ cb.parentNode.classList.toggle('on', cb.checked); };
  });
  $('#rpSubmit').onclick = function(){ withBtnLoading(this, '提交中…', submitReport); };
  $('#reportMask').style.display = 'block'; $('#reportModal').style.display = 'block';
}
function closeReportModal() { $('#reportMask').style.display = 'none'; $('#reportModal').style.display = 'none'; }
(function bindReportModal(){
  var m = $('#reportMask'), c = $('#reportClose');
  if (m) m.onclick = closeReportModal;
  if (c) c.onclick = closeReportModal;
})();
async function submitReport() {
  var t = document.querySelector('#reportBody input[name="rpTarget"]:checked');
  var chapterId = (t && t.value === 'ch') ? $('#rpChapter').value : null;
  var reasons = [];
  document.querySelectorAll('#rpReasons input:checked').forEach(function(cb){ reasons.push(cb.value); });
  if (!reasons.length) return toast('请至少选择一个举报原因');
  var detail = ($('#rpDetail').value || '').trim();
  try {
    await supaFetch('/rest/v1/rpc/submit_report', {
      method: 'POST', auth: true,
      body: JSON.stringify({ p_book: reportCtx.bookId, p_chapter: chapterId, p_reasons: reasons, p_detail: detail })
    });
    closeReportModal();
    toast('举报已提交，处理结果会通过站内通知告知你');
    loadNotifications();
  } catch(e) { toast('提交失败：' + e.message); }
}
var reportFilter = 'pending'; // 举报管理二级 tab：pending / handled
async function renderAdminReports(box) {
  box.innerHTML = '<p class="sub">加载举报…</p>';
  try {
    var rows = await supaFetch('/rest/v1/reports?select=*&order=created_at.desc', { auth: true });
    rows = rows || [];
    var pendingCnt = rows.filter(function(r){ return r.status === 'pending'; }).length;
    var handledCnt = rows.length - pendingCnt;
    var tabsHtml = '<div class="adm-tabs" style="margin:4px 0 10px">' +
      '<button class="adm-tab' + (reportFilter === 'pending' ? ' on' : '') + '" data-rpt-filter="pending">待处理 (' + pendingCnt + ')</button>' +
      '<button class="adm-tab' + (reportFilter === 'handled' ? ' on' : '') + '" data-rpt-filter="handled">已处理 (' + handledCnt + ')</button></div>';
    var list = rows.filter(function(r){ return reportFilter === 'pending' ? r.status === 'pending' : r.status !== 'pending'; });
    var q = adminQuery.trim().toLowerCase();
    if (q) list = list.filter(function(r){
      var b = bookById(r.book_id);
      return [r.detail, (r.reasons || []).join(' '), b ? b.title : '', r.book_id].join(' ').toLowerCase().indexOf(q) >= 0;
    });
    if (!list.length) { box.innerHTML = tabsHtml + '<p class="sub">' + (reportFilter === 'pending' ? '暂无待处理的举报。' : '暂无已处理的举报。') + '</p>'; bindRptTabs(box); return; }
    var statusName = { pending: '待处理', taken_down: '已下架', rejected: '已驳回' };
    box.innerHTML = tabsHtml + list.map(function(r){
      var b = bookById(r.book_id);
      var chTitle = '';
      if (r.chapter_id) {
        var ch = (b && b.chapters || []).find(function(c){ return c.id === r.chapter_id; });
        chTitle = ch ? ch.title : r.chapter_id;
      }
      var time = r.created_at ? new Date(r.created_at).toLocaleString('zh-CN', { month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : '';
      var html = '<div class="rp-admin-item">' +
        '<div><b>' + esc(b ? b.title : r.book_id) + '</b>' + (r.chapter_id ? ' · 章节《' + esc(chTitle) + '》' : ' · 整本书') +
          ' <span class="adm-badge ' + (r.status === 'pending' ? 'off' : (r.status === 'taken_down' ? 'reject' : 'on')) + '">' + (statusName[r.status] || esc(r.status)) + '</span></div>' +
        '<div class="rp-meta">' + userAvatarTag(r.reporter_id, (userProfiles[r.reporter_id] && userProfiles[r.reporter_id].nick) || '举报人', 18) + ' · 原因：' + esc((r.reasons || []).join('、')) + ' · ' + esc(time) + '</div>' +
        (r.detail ? '<div class="rp-meta">说明：' + esc(r.detail) + '</div>' : '');
      if (r.status === 'pending') {
        html += '<div class="rp-admin-btns">' +
          '<button class="btn ghost danger" data-rpt-act="taken_down" data-rpt-id="' + esc(r.id) + '">下架</button>' +
          '<button class="btn ghost" data-rpt-act="rejected" data-rpt-id="' + esc(r.id) + '">驳回</button></div>';
      } else {
        html += '<div class="rp-meta">处理说明：' + esc(r.handle_note || '（无）') + '</div>';
      }
      return html + '</div>';
    }).join('');
    bindRptTabs(box);
    box.querySelectorAll('[data-rpt-act]').forEach(function(btn){
      btn.onclick = function(){ withBtnLoading(this, '处理中…', function(){ return adminHandleReport(btn.getAttribute('data-rpt-id'), btn.getAttribute('data-rpt-act')); }); };
    });
  } catch(e) { box.innerHTML = '<p class="sub">举报加载失败：' + esc(e.message) + '</p>'; }
}
function bindRptTabs(box) {
  box.querySelectorAll('[data-rpt-filter]').forEach(function(t){
    t.onclick = function(){ reportFilter = t.getAttribute('data-rpt-filter'); renderAdminReports(box); };
  });
}
async function adminHandleReport(id, status) {
  var label = { taken_down: '下架', rejected: '驳回' }[status] || '处理';
  var note = await uiPrompt('处理说明（选填，将随站内通知告知举报人）', '');
  if (note === null) return;
  try {
    await supaFetch('/rest/v1/rpc/handle_report', { method:'POST', auth:true, body: JSON.stringify({ p_id: id, p_status: status, p_note: note }) });
    await sbLoadBooks();
    renderAdmin(); renderCity(); renderShelf();
    toast('举报已' + label + '，已通知举报人');
  } catch(e) { toast('操作失败：' + e.message); }
}

// 整本下架：把该书所有章节设为已下架（读者不可见），管理员专用
async function downBookWhole(bookId) {
  var b = bookById(bookId);
  var name = b ? b.title : '这本书';
  if (!await uiConfirm('确定要整本下架《' + name + '》？该书所有章节将下架，读者无法再看到。')) return;
  try {
    await supaFetch('/rest/v1/rpc/set_book_all_chapters', {
      method: 'POST', auth: true,
      body: JSON.stringify({ p_book: bookId, p_approved: false })
    });
    await sbLoadBooks();
    renderAdmin(); renderCity(); renderShelf();
    toast('《' + name + '》已整本下架。');
  } catch(e) { toast('操作失败：' + e.message); }
}

// ---- 章节审阅弹层：读正文 → 直接通过/下架，可翻章连续审核 ----
var reviewCtx = { list: [], idx: 0 };
function bindAdminReview(box) {
  box.querySelectorAll('[data-on]').forEach(function(btn){ btn.onclick = function(){ var p = splitKey(btn.getAttribute('data-on')); withBtnLoading(this, '通过中…', function(){ return reviewChapter(p[0], p[1], true); }); }; });
  box.querySelectorAll('[data-off]').forEach(function(btn){ btn.onclick = function(){ var p = splitKey(btn.getAttribute('data-off')); withBtnLoading(this, '下架中…', function(){ return reviewChapter(p[0], p[1], false); }); }; });
  box.querySelectorAll('[data-reject]').forEach(function(btn){ btn.onclick = function(){ var p = splitKey(btn.getAttribute('data-reject')); withBtnLoading(this, '驳回中…', function(){ return rejectChapter(p[0], p[1]); }); }; });
  box.querySelectorAll('[data-review]').forEach(function(btn){ btn.onclick = function(){ var p = splitKey(btn.getAttribute('data-review')); openReview(p[0], p[1]); }; });
}
// 收集所有用户书章节作为审阅序列（按书分组顺序 + 章节序号），方便上下翻章；已驳回章节不出现在管理后台
function reviewList() {
  var list = [];
  USER_BOOKS.slice().forEach(function(b) {
    sortChapters(b.chapters || []).forEach(function(c) {
      if (c.approved === false && c.rejected) return; // 已驳回同草稿，不进入审阅序列
      list.push({ book: b.id, ch: c.id });
    });
  });
  return list;
}
function openReview(bookId, chId) {
  var list = reviewList();
  var idx = list.findIndex(function(x){ return x.book === bookId && x.ch === chId; });
  reviewCtx = { list: list, idx: idx < 0 ? 0 : idx };
  renderReview();
  $('#reviewMask').style.display = 'block';
  $('#reviewBox').style.display = 'flex';
}
function closeReview() { $('#reviewMask').style.display = 'none'; $('#reviewBox').style.display = 'none'; }
function renderReview() {
  var x = reviewCtx.list[reviewCtx.idx];
  var b = x && bookById(x.book);
  var c = b && (b.chapters || []).find(function(k){ return k.id === x.ch; });
  if (!b || !c) { closeReview(); return; }
  var approved = c.approved !== false;
  $('#revBook').textContent = b.title + ' · ' + b.author;
  $('#revTitle').textContent = c.title;
  $('#revMeta').textContent = '第 ' + (reviewCtx.idx + 1) + ' / ' + reviewCtx.list.length + ' 章 · ' + val(c.words, (c.body || '').length) + ' 字';
  $('#revBody').textContent = c.body || '';
  $('#revBody').style.fontSize = val(state.font, 17) + 'px';
  var badge = $('#revBadge');
  badge.textContent = approved ? '已上架' : (c.rejected ? '已驳回' : '待审核');
  badge.className = 'adm-badge ' + (approved ? 'on' : (c.rejected ? 'reject' : 'off'));
  var on = $('#revApprove'), off = $('#revTakeDown'), rj = $('#revReject');
  on.textContent = '通过上架';
  on.style.display = approved ? 'none' : ''; // 已上架章节不再显示"重新通过"（无实质作用）
  off.style.display = approved ? '' : 'none';
  if (rj) rj.style.display = approved ? 'none' : '';
  $('#revPrev').disabled = reviewCtx.idx <= 0;
  $('#revNext').disabled = reviewCtx.idx >= reviewCtx.list.length - 1;
  $('#reviewBox').scrollTop = 0;
  var body = $('#revBody'); if (body) body.scrollTop = 0;
}
async function reviewChapter(bookId, chId, approved) {
  var b = bookById(bookId);
  var c = b && (b.chapters || []).find(function(x){ return x.id === chId; });
  var name = c ? c.title : '这一章';
  if (!await uiConfirm('确定要将《' + name + '》' + (approved ? '审核通过并上架？读者可见。' : '下架？读者将无法看到。'))) return;
  try {
    await supaFetch('/rest/v1/rpc/set_chapter_approved', {
      method: 'POST', auth: true,
      body: JSON.stringify({ p_book: bookId, p_ch: chId, p_approved: approved })
    });
    await sbLoadBooks();
    renderAdmin(); renderCity(); renderShelf();
    toast('《' + name + '》已' + (approved ? '上架' : '下架') + '。');
  } catch(e) { toast('操作失败：' + e.message); }
}
// 驳回章节（审核不通过）：可填理由，作者会收到通知
async function rejectChapter(bookId, chId) {
  var b = bookById(bookId);
  var c = b && (b.chapters || []).find(function(x){ return x.id === chId; });
  var name = c ? c.title : '这一章';
  var reason = (await uiPrompt('驳回《' + name + '》的理由（可留空，将提示作者修改后重新提交）：') || '').trim();
  try {
    await supaFetch('/rest/v1/rpc/reject_chapter', {
      method: 'POST', auth: true,
      body: JSON.stringify({ p_book: bookId, p_ch: chId, p_reason: reason })
    });
    await sbLoadBooks();
    renderAdmin();
    // 审阅弹层若开着：重建序列排除刚驳回的章节，跳到下一章（无章可审则关闭）
    if ($('#reviewBox') && $('#reviewBox').style.display !== 'none') {
      var list = reviewList();
      reviewCtx.list = list;
      reviewCtx.idx = Math.min(reviewCtx.idx, list.length - 1);
      if (list.length) renderReview(); else closeReview();
    }
    toast('《' + name + '》已驳回，作者会收到审核未通过通知。');
  } catch(e) { toast('操作失败：' + e.message); }
}
// 一键驳回本书全部「正在等待审核」章节（与下架整本同样按书粒度）
async function rejectBookPending(bookId) {
  var b = bookById(bookId);
  var cnt = b ? (b.chapters || []).filter(chAwaitingReview).length : 0;
  if (!cnt) return toast('这本书没有待审核的章节');
  // 输入统一理由（留空则默认提示修改后重新提交）；点取消则不执行
  var input = await uiDialog({ title: '全部驳回', message: '将《' + b.title + '》的 ' + cnt + ' 章待审核内容驳回，作者会收到审核未通过通知。可填统一驳回理由（留空亦可）：', input: true, defaultValue: '', okText: '全部驳回', cancelText: '取消' });
  if (input === null) return;
  var reason = input.trim();
  try {
    var n = await supaFetch('/rest/v1/rpc/reject_book_pending', {
      method: 'POST', auth: true, body: JSON.stringify({ p_book: bookId, p_reason: reason })
    });
    await sbLoadBooks();
    renderAdmin(); renderCity(); renderShelf();
    if ($('#reviewBox') && $('#reviewBox').style.display !== 'none') renderReview();
    toast('已驳回《' + b.title + '》' + (typeof n === 'number' ? n : cnt) + ' 章，作者已收到通知。');
  } catch(e) { toast('操作失败：' + e.message); }
}
// 审阅弹层里的审核操作：调 RPC 后刷新列表 + 弹层状态
async function reviewCurrent(approved) {
  var x = reviewCtx.list[reviewCtx.idx];
  if (!x) return;
  var b = bookById(x.book);
  var c = b && (b.chapters || []).find(function(k){ return k.id === x.ch; });
  var name = c ? c.title : '这一章';
  if (!await uiConfirm('确定要将《' + name + '》' + (approved ? '审核通过并上架？读者可见。' : '下架？读者将无法看到。'))) return;
  try {
    await supaFetch('/rest/v1/rpc/set_chapter_approved', {
      method: 'POST', auth: true,
      body: JSON.stringify({ p_book: x.book, p_ch: x.ch, p_approved: approved })
    });
    await sbLoadBooks();
    renderAdmin(); renderCity(); renderShelf();
    renderReview(); // 刷新弹层徽标/按钮
  } catch(e) { toast('操作失败：' + e.message); }
}
// 审阅弹层事件（静态结构，绑定一次）
(function bindReviewUI(){
  var mask = $('#reviewMask'), box = $('#reviewBox');
  if (!mask || !box) return;
  mask.onclick = closeReview;
  var close = $('#revClose'); if (close) close.onclick = closeReview;
  var prev = $('#revPrev'); if (prev) prev.onclick = function(){ if (reviewCtx.idx > 0) { reviewCtx.idx--; renderReview(); } };
  var next = $('#revNext'); if (next) next.onclick = function(){ if (reviewCtx.idx < reviewCtx.list.length - 1) { reviewCtx.idx++; renderReview(); } };
  var on = $('#revApprove'); if (on) on.onclick = function(){ withBtnLoading(this, '通过中…', function(){ return reviewCurrent(true); }); };
  var off = $('#revTakeDown'); if (off) off.onclick = function(){ withBtnLoading(this, '下架中…', function(){ return reviewCurrent(false); }); };
  var rj = $('#revReject'); if (rj) rj.onclick = function(){
    var x = reviewCtx.list[reviewCtx.idx];
    if (x) withBtnLoading(this, '驳回中…', function(){ return rejectChapter(x.book, x.ch); });
  };
  var fs = $('#revFontUp'), fd = $('#revFontDown');
  if (fs) fs.onclick = function(){ state.font = Math.min(26, val(state.font,17)+1); $('#revBody').style.fontSize = state.font+'px'; };
  if (fd) fd.onclick = function(){ state.font = Math.max(14, val(state.font,17)-1); $('#revBody').style.fontSize = state.font+'px'; };
  // 管理后台筛选：待审核/已审核切换 + 搜索
  document.querySelectorAll('.adm-tab').forEach(function(t){
    t.onclick = function(){ adminFilter = t.getAttribute('data-filter'); renderAdmin(); };
  });
  var as = $('#adminSearch');
  if (as) as.addEventListener('input', function(){ adminQuery = as.value; renderAdmin(); });
})();

// ---- 作者后台 ----
var aBook = null, editingId = null, editingPublished = false;
function renderAuthUI() {
  var box = $('#authBox');
  if (!box) return;
  if (!me()) {
    box.innerHTML = '<div class="pc-guest">' +
      '<div class="pc-guest-avatar">👤</div>' +
      '<div class="pc-guest-title">欢迎来到兔子小说</div>' +
      '<div class="authrow"><input id="authEmail" type="email" placeholder="邮箱"><input id="authPass" type="password" placeholder="密码"></div>' +
      '<div class="pc-auth-btns"><button class="btn" id="btnLogin">登录</button><button class="btn ghost" id="btnSignup">注册</button></div>' +
      '<button class="auth-mini-link" id="btnForgot">忘记密码？</button>' +
      '</div>';
    $('#btnLogin').onclick = function(){ withBtnLoading(this, '登录中…', doLogin); };
    $('#btnSignup').onclick = function(){ withBtnLoading(this, '注册中…', doSignup); };
    $('#btnForgot').onclick = openForgotModal;
  } else {
    var nick = displayName(), email = me().email || '';
    box.innerHTML = '<div class="pc-user">' +
      '<button class="pc-avatar-btn" id="pcAvatarBtn" title="点击设置头像">' + avatarHtml(52, 'pc-avatar') + '<span class="pc-avatar-cam">📷</span></button>' +
      '<div class="pc-user-info"><div class="pc-nick">' + esc(nick) + '<button class="pc-edit" id="pcEditName" title="修改昵称">✎</button></div><div class="pc-email">' + esc(email) + '</div></div>' +
      '<button class="btn ghost pc-logout" id="btnLogout">退出</button>' +
      '</div>';
    $('#btnLogout').onclick = function(){ withBtnLoading(this, '退出中…', doLogout); };
    $('#pcAvatarBtn').onclick = function(){ var f = $('#avatarFile'); if (f) f.click(); };
    $('#pcEditName').onclick = openNickModal;
  }
}
// 头像：正方形压缩存本地
function compressAvatar(file, cb) {
  var reader = new FileReader();
  reader.onload = function() {
    var img = new Image();
    img.onload = function() {
      var size = 160, w = img.width, h = img.height;
      var s = Math.min(w, h), sx = (w - s) / 2, sy = (h - s) / 2;
      var canvas = document.createElement('canvas');
      canvas.width = size; canvas.height = size;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(img, sx, sy, s, s, 0, 0, size, size);
      cb(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = function(){ toast('图片读取失败'); };
    img.src = reader.result;
  };
  reader.onerror = function(){ toast('图片读取失败'); };
  reader.readAsDataURL(file);
}
function bindAvatarInput() {
  var f = $('#avatarFile'); if (!f || f._bound) return;
  f._bound = true;
  f.onchange = function(e) {
    var file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    compressAvatar(file, function(dataUrl) {
      profile.avatar = dataUrl;
      sbSaveProfile(); // 按账户同步到云端，其他浏览器登录后可见
      renderAuthUI(); renderDeskUser(); renderShelf(); renderCity(); renderAuthorBooks();
      if (cur === 'book') openBook($('#bookMeta').getAttribute('data-id') || '');
      toast('头像已设置');
    });
  };
}
// 昵称弹窗
function openNickModal() {
  var m = $('#nickMask'); if (!m) return;
  $('#nickInputModal').value = displayName();
  m.style.display = 'block';
  $('#nickModal').style.display = 'block';
}
function closeNickModal() { $('#nickMask').style.display = 'none'; $('#nickModal').style.display = 'none'; }
async function saveNickName() {
  var v = ($('#nickInputModal').value || '').trim();
  if (!v) return toast('昵称不能为空');
  var old = displayName();
  profile.nick = v;
  sbSaveProfile(); // 按账户同步到云端，其他浏览器登录后可见
  // 同步更新当前用户所有已发布书籍的作者名（数据库 + 本地内存）
  try {
    var mine = USER_BOOKS.filter(function(b){ return b.owner_id === myUid() && b.author === old; });
    for (var i = 0; i < mine.length; i++) {
      try {
        await supaFetch('/rest/v1/books?id=eq.' + encodeURIComponent(mine[i].id) + '&owner_id=eq.' + encodeURIComponent(myUid()), {
          method: 'PATCH', headers: { 'Prefer': 'return=minimal' }, body: JSON.stringify({ author: v })
        });
      } catch(e){}
      mine[i].author = v; // 本地内存同步
    }
    await sbLoadBooks();
  } catch(e){}
  closeNickModal();
  renderAuthUI(); renderDeskUser(); renderAuthorBooks(); renderShelf(); renderCity();
  if (cur === 'book' && $('#bookMeta').getAttribute('data-id')) openBook($('#bookMeta').getAttribute('data-id'));
  toast('昵称已保存，你的作品作者名已同步更新');
}
(function bindNickUI(){
  bindAvatarInput();
  var m = $('#nickMask'); if (m) m.onclick = closeNickModal;
  var c = $('#nickClose'); if (c) c.onclick = closeNickModal;
  var s = $('#nickSave'); if (s) s.onclick = function(){ withBtnLoading(this, '保存中…', saveNickName); };
})();

async function doLogin() {
  var email = $('#authEmail').value.trim(), pass = $('#authPass').value;
  if (!email || !pass) return toast('请填邮箱和密码');
  try {
    await sbLogin(email, pass);
    await sbClaimSession(); // 上报本次会话，挤掉该账号在其他设备的登录
    await sbLoadProfile(); // 按账户加载昵称/头像
    await sbLoadBooks();
    await sbLoadShelf();
    await sbCheckAdmin();
    renderAuthUI(); renderAuthorBooks(); renderShelf(); renderCity();
    loadNotifications();
    if (cur === 'admin') { if (isAdmin) { go('admin'); renderAdmin(); } else go('shelf'); }
    else go(cur); // 重新走导航，刷新管理入口
    toast('登录成功');
  } catch(e) { toast('登录失败：' + e.message); }
}
async function doSignup() {
  var email = $('#authEmail').value.trim(), pass = $('#authPass').value;
  if (!email || !pass) return toast('请填邮箱和密码');
  if (!/^\S+@\S+\.\S+$/.test(email)) return toast('邮箱格式不正确');
  if (pass.length < 6) return toast('密码至少 6 位');
  try {
    var d = await sbSignup(email, pass);
    if (d && d.access_token) {
      setSession(d);
      await sbClaimSession();
      await sbLoadProfile(); // 按账户加载昵称/头像
      await sbLoadBooks();
      await sbLoadShelf();
      await sbCheckAdmin();
      renderAuthUI(); renderAuthorBooks(); renderShelf(); renderCity();
      loadNotifications();
      go(cur);
      toast('注册成功，已自动登录');
    } else {
      // 已开启邮箱验证：必须点邮件里的验证链接后才能登录
      var r = await uiDialog({
        title: '注册成功，请验证邮箱',
        message: '验证邮件已发送到 ' + email + '，请去邮箱点击验证链接后再登录。没收到可点「重发验证邮件」。',
        okText: '知道了', cancelText: '重发验证邮件'
      });
      if (r === null) {
        try {
          await sbResend(email, 'signup');
          toast('验证邮件已重新发送，请查收');
        } catch(e2) { toast('重发失败：' + (e2.message || '')); }
      }
    }
  } catch(e) {
    var msg = (e && e.message) || '';
    if (/already registered|already exists|user already|registered/i.test(msg)) {
      toast('该邮箱已注册，请直接登录；忘记密码可点「忘记密码」找回');
    } else {
      toast('注册失败：' + msg);
    }
  }
}
async function doLogout() {
  stopSessionHeartbeat();
  stopSessionRealtime();
  await sbLogout();
  profile = { nick: '', avatar: '' }; // 清空账户资料
  pruneProfileCache(); // 清理本机资料缓存
  isAdmin = false;
  USER_BOOKS = []; rebuildBooks();
  updateBellBadge(0);
  renderAuthUI(); renderAuthorBooks(); renderShelf(); renderCity();
  go(cur === 'admin' ? 'city' : cur);
  toast('已退出');
}

// ---- 注册验证 / 找回密码 ----
async function sbResend(email, type) {
  return supaFetch('/auth/v1/resend', { method: 'POST', auth: false,
    body: JSON.stringify({ email: email, type: type || 'signup' }) });
}
async function sbRecover(email) {
  return supaFetch('/auth/v1/recover', { method: 'POST', auth: false,
    body: JSON.stringify({ email: email }) });
}
// 找回密码邮件跳回本站时，token 以 hash 形式带回，需先解析出来再走正常路由
function parseRecoveryHash() {
  var h = location.hash || '';
  if (h.indexOf('access_token=') < 0 || h.indexOf('type=recovery') < 0) return null;
  var p = {};
  h.replace(/^#/, '').split('&').forEach(function(kv) {
    var i = kv.indexOf('=');
    if (i > 0) { try { p[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1)); } catch(e) {} }
  });
  if (!p.access_token) return null;
  return { access_token: p.access_token, refresh_token: p.refresh_token || '', expires_in: parseInt(p.expires_in, 10) || 3600 };
}
var pendingRecovery = null;
function openResetModal(rec) {
  pendingRecovery = rec || pendingRecovery;
  var m = $('#resetMask'); if (!m) return;
  $('#resetPass').value = ''; $('#resetPass2').value = '';
  m.style.display = 'block'; $('#resetModal').style.display = 'block';
}
function closeResetModal() {
  var m = $('#resetMask'); if (m) m.style.display = 'none';
  var b = $('#resetModal'); if (b) b.style.display = 'none';
}
async function doResetPassword() {
  var p1 = $('#resetPass').value, p2 = $('#resetPass2').value;
  if (!p1 || p1.length < 6) return toast('新密码至少 6 位');
  if (p1 !== p2) return toast('两次输入的密码不一致');
  if (!pendingRecovery) return toast('重置链接已失效，请重新申请找回密码');
  // 用邮件里的 token 建立临时会话（跳过单设备校验），再更新密码
  setSession({ access_token: pendingRecovery.access_token, refresh_token: pendingRecovery.refresh_token,
    expires_in: pendingRecovery.expires_in, user: { id: '', email: '' } });
  try {
    await supaFetch('/auth/v1/user', { method: 'PUT', auth: true, skipSessionCheck: true,
      body: JSON.stringify({ password: p1 }) });
    pendingRecovery = null;
    session = null; store.del('session');
    try { history.replaceState(null, '', location.pathname + location.search); }
    catch(e) { location.hash = ''; }
    closeResetModal();
    toast('密码已修改，请用新密码登录');
    renderAuthUI(); go('shelf');
  } catch(e) {
    session = null; store.del('session');
    toast('修改失败：' + ((e && e.message) || '链接已失效') + '，请重新申请找回密码');
  }
}
function openForgotModal() {
  var m = $('#forgotMask'); if (!m) return;
  var emailInput = $('#authEmail');
  $('#forgotEmail').value = emailInput ? emailInput.value.trim() : '';
  m.style.display = 'block'; $('#forgotModal').style.display = 'block';
}
function closeForgotModal() {
  var m = $('#forgotMask'); if (m) m.style.display = 'none';
  var b = $('#forgotModal'); if (b) b.style.display = 'none';
}
async function doForgotPassword() {
  var email = $('#forgotEmail').value.trim();
  if (!email) return toast('请填注册邮箱');
  if (!/^\S+@\S+\.\S+$/.test(email)) return toast('邮箱格式不正确');
  try {
    await sbRecover(email);
    closeForgotModal();
    toast('重置密码邮件已发送，请查收邮箱并按提示操作');
  } catch(e) { toast('发送失败：' + ((e && e.message) || '')); }
}
(function bindAccountUI(){
  var fm = $('#forgotMask'), fc = $('#forgotClose'), fs = $('#forgotSend');
  if (fm) fm.onclick = closeForgotModal;
  if (fc) fc.onclick = closeForgotModal;
  if (fs) fs.onclick = function(){ withBtnLoading(this, '发送中…', doForgotPassword); };
  var fe = $('#forgotEmail');
  if (fe) fe.addEventListener('keydown', function(e){ if (e.key === 'Enter') doForgotPassword(); });
  var rm = $('#resetMask'), rc = $('#resetClose'), rs = $('#resetSave');
  if (rm) rm.onclick = closeResetModal;
  if (rc) rc.onclick = closeResetModal;
  if (rs) rs.onclick = function(){ withBtnLoading(this, '保存中…', doResetPassword); };
  var rp = $('#resetPass2');
  if (rp) rp.addEventListener('keydown', function(e){ if (e.key === 'Enter') doResetPassword(); });
})();
function myBooks() {
  var uid = myUid();
  return USER_BOOKS.filter(function(b){ return uid && b.owner_id === uid; });
}
// 书的实际审核状态：按章节判断（书级 approved 只作应急整本下架，不代表日常状态）
function bookApproval(b) {
  var chs = b.chapters || [];
  if (!chs.length) return { total: 0, approved: 0, pending: 0, rejected: 0, status: 'empty' };
  var approved = chs.filter(function(c){ return c.approved !== false; }).length;
  var pending = chs.filter(chAwaitingReview).length; // 仅"正在等待审核"，已驳回不算待审核
  var rejected = chs.filter(function(c){ return c.approved === false && c.rejected; }).length;
  var status = pending ? 'pending' : (rejected ? 'rejected' : 'approved');
  return { total: chs.length, approved: approved, pending: pending, rejected: rejected, status: status };
}
function renderAuthorBooks() {
  var mine = myBooks();
  var list = mine.length
    ? mine.map(function(b) {
        var ds = obj(drafts[b.id]);
        var n = Object.keys(ds).length;
        var st = bookApproval(b);
        var badge = st.status === 'approved'
          ? '<span class="adm-badge on">已上架</span>'
          : (st.status === 'pending'
            ? '<span class="adm-badge off">' + st.pending + ' 章待审核</span>' + (st.rejected ? '<span class="adm-badge reject" style="margin-left:6px">' + st.rejected + ' 章已驳回</span>' : '')
            : (st.status === 'rejected'
              ? '<span class="adm-badge reject">' + st.rejected + ' 章已驳回</span>'
              : '<span class="adm-badge">暂无章节</span>'));
        return '<div style="display:flex;justify-content:space-between;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-top:10px">' +
          '<div><div style="display:flex;align-items:center;gap:8px"><b>' + esc(b.title) + '</b>' + badge + '</div><div class="sub">共 ' + (b.chapters || []).length + ' 章 · ' + n + ' 篇草稿</div></div>' +
          '<button class="btn ghost" style="flex:none;padding:8px 16px" data-book="' + esc(b.id) + '">管理章节</button></div>';
      }).join('')
    : '<p class="sub" style="margin-top:14px">' + (me() ? '你还没有书，在下方创建一本即可开始写作。' : '登录后即可创建和管理自己的书。') + '</p>';
  $('#authorBooks').innerHTML = list +
    (me() ? '<button class="btn ghost" id="toggleNewBook" style="width:100%;margin-top:14px">＋ 创建新书</button>' : '');
  $('#authorBooks').querySelectorAll('[data-book]').forEach(function(btn){ btn.onclick = function(){ openAuthorBook(btn.getAttribute('data-book')); }; });
  var tnb = $('#toggleNewBook');
  if (tnb) tnb.onclick = openNewBookModal;
  if (me()) initNewBookForm();
}
// ---- 免责声明（作者全权负责版权，平台仅提供信息存储/展示服务）----
var DISCLAIMER_HTML = '<p>生效日期：2026-12-23</p>' +
  '<h4>一、服务定位</h4><p>本站仅提供信息存储空间与作品展示服务，不做编辑推荐、不参与收益分成、不代理作者对外维权、不承诺维权结果。作者自行上传、发布、管理作品，并全权负责作品的版权合法性。</p>' +
  '<h4>二、作者责任</h4><p>作者应保证所上传作品为本人原创，或已依法取得著作权人完整、有效的授权，不侵犯任何第三方的著作权、名誉权、肖像权及其他合法权益。因上传内容产生的一切版权及法律责任由上传者自行承担，与本站无关。</p>' +
  '<h4>三、平台不担责范围</h4><p>平台不代为存证、不代发律师函、不承诺维权成功；作者如需维权，请自行取证并向侵权方或相关平台主张权利。因使用本站服务产生的任何争议或损失，由作者与相关方自行解决，平台不承担赔偿责任。</p>' +
  '<h4>四、通知与处置</h4><p>平台接到权利人有效侵权通知后依法及时处理（删除、下架等）；对涉嫌违法违规的内容，平台有权不经通知直接删除、下架并封停相关账号。</p>' +
  '<h4>五、其他</h4><p>本声明不构成法律意见，具体以适用法律为准。继续上传或发布作品即视为你已阅读并接受本免责声明。</p>';
function openAgreeModal() {
  var t = $('#agreeText'); if (t && !t.innerHTML) t.innerHTML = DISCLAIMER_HTML;
  var m = $('#agreeMask'), b = $('#agreeModal');
  if (m) m.style.display = 'block'; if (b) b.style.display = 'block';
}
function closeAgreeModal() {
  var m = $('#agreeMask'), b = $('#agreeModal');
  if (m) m.style.display = 'none'; if (b) b.style.display = 'none';
}
(function initCopyrightUI(){
  var am = $('#agreeMask'), ac = $('#agreeClose');
  if (am) am.onclick = closeAgreeModal;
  if (ac) ac.onclick = closeAgreeModal;
})();
// 创建书弹窗：表单只初始化一次，每次打开重置字段
var nbInited = false;
function initNewBookForm() {
  if (nbInited) return;
  var form = $('#newBookForm'); if (!form) return;
  form.innerHTML = '<div class="bookform">' +
    '<input id="newBookTitle" placeholder="书名">' +
    '<textarea id="newBookSummary" placeholder="简介：用一两句话介绍你的书，吸引读者"></textarea>' +
    '<input id="newBookTags" placeholder="标签：用逗号分隔，如 玄幻,热血,升级">' +
    '<div class="hint">标签用中文或英文逗号分隔，最多 6 个</div>' +
    coverPickerHtml('nbCover', DEFAULT_COVER) +
    '<label class="agree-row"><input type="checkbox" id="nbAgree"><span>我已阅读并了解<a class="agree-link" id="nbAgreeLink">《免责声明》</a>，作品为本人原创或已获合法授权，因上传内容产生的一切侵权责任由本人自行承担。</span></label>' +
    '<div class="hint">新书发布后需管理员审核通过才会在书城显示，创建后为「待审核」状态。</div>' +
    '<button class="btn" id="makeBook" style="width:100%" disabled>创建</button>' +
    '</div>';
  bindCoverPicker('nbCover');
  var ag = $('#nbAgree'), mk = $('#makeBook');
  if (ag && mk) ag.onchange = function(){ mk.disabled = !ag.checked; };
  if (mk) mk.onclick = function(){ withBtnLoading(this, '创建中…', makeBook); };
  var al = $('#nbAgreeLink'); if (al) al.onclick = function(e){ e.preventDefault(); e.stopPropagation(); openAgreeModal(); };
  nbInited = true;
}
function openNewBookModal() {
  initNewBookForm();
  // 每次打开重置表单（含按钮状态：上次创建成功后按钮停留在 disabled）
  var t = $('#newBookTitle'), s = $('#newBookSummary'), tg = $('#newBookTags'), ag = $('#nbAgree');
  if (t) t.value = ''; if (s) s.value = ''; if (tg) tg.value = '';
  if (ag) ag.checked = false;
  var mk = $('#makeBook'); if (mk) { mk.disabled = true; mk.textContent = '创建'; }
  var nd = $('#nbCoverData'); if (nd) nd.value = DEFAULT_COVER;
  $('#nbMask').style.display = 'block';
  $('#nbModal').style.display = 'block';
}
function closeNewBookModal() { $('#nbMask').style.display = 'none'; $('#nbModal').style.display = 'none'; }
(function bindNewBookModal(){
  var m = $('#nbMask'); if (m) m.onclick = closeNewBookModal;
  var c = $('#nbClose'); if (c) c.onclick = closeNewBookModal;
})();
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
// ---- 文件导入：章节识别 ----
// 判断一行是否是章节标题（独占行、较短、以章节记号开头）
function chapterHeading(line) {
  var s = String(line || '').trim();
  if (!s || s.length > 40) return null;
  // 第X章/回/节/卷/部/篇/集，中文或阿拉伯数字，后面可有标题文字（限常见字符）
  if (/^第\s*[0-9零〇一二三四五六七八九十百千]+\s*[章回节卷部篇集]/.test(s)) return s;
  // Chapter N / CHAPTER 一
  if (/^chapter\s+[0-9零〇一二三四五六七八九十百千]+/i.test(s)) return s;
  // 行首编号：1. 标题 / 001 标题 / 1、标题 / 1 标题
  if (/^\d{1,4}\s*[.．、)）]\s*\S/.test(s)) return s;
  return null;
}
// 把正文行数组切成章节；识别不到标题则整本当一章
function chaptersFromLines(lines, fallbackTitle) {
  var chapters = [];
  var curTitle = null, curLines = [], found = false;
  function flush() {
    var body = curLines.join('\n').replace(/^\s+|\s+$/g, '');
    if (body) {
      chapters.push({
        title: curTitle || ('第 ' + (chapters.length + 1) + ' 章'),
        body: body,
        words: body.replace(/\s/g, '').length,
        draft: false
      });
    }
    curLines = [];
  }
  for (var i = 0; i < lines.length; i++) {
    var h = chapterHeading(lines[i]);
    if (h) { flush(); curTitle = h.trim(); found = true; }
    else curLines.push(lines[i]);
  }
  flush();
  if (!found) {
    // 整本当一章
    var all = lines.join('\n').replace(/^\s+|\s+$/g, '');
    chapters = all ? [{ title: fallbackTitle || '第 1 章', body: all, words: all.replace(/\s/g, '').length, draft: false }] : [];
  }
  return chapters;
}
// 从 TXT 文本解析章节；返回 {title, summary, chapters}
function parseTxt(text, filename) {
  var clean = String(text || '').replace(/^\uFEFF/, ''); // 去 BOM
  var lines = clean.split(/\r?\n/);
  var chapters = chaptersFromLines(lines, null);
  // 书名：优先文件名（去扩展名和常见后缀），否则正文首个短行
  var title = String(filename || '').replace(/\.(txt|text)$/i, '').replace(/[_\-](完本|完结|全集|全本)$/g, '').trim();
  if (!title) {
    for (var i = 0; i < lines.length && i < 15; i++) {
      var s = lines[i].trim();
      if (s && s.length <= 20 && !chapterHeading(s)) { title = s; break; }
    }
  }
  title = title || '导入的小说';
  // 简介：正文开头一段（非章节标题、非空），最多 120 字
  var summary = '';
  for (var j = 0; j < lines.length && j < 30; j++) {
    var t = lines[j].trim();
    if (t.length >= 15 && !chapterHeading(t)) { summary = t.slice(0, 120); break; }
  }
  return { title: title, summary: summary, chapters: chapters };
}
// JSZip 按需加载：只在导入 EPUB 时才注入脚本，首屏省 96KB 下载
var jsZipPromise = null;
function ensureJsZip() {
  if (typeof JSZip !== 'undefined') return Promise.resolve();
  if (jsZipPromise) return jsZipPromise;
  jsZipPromise = new Promise(function(resolve, reject) {
    var tag = document.getElementById('jszipLazy');
    var src = tag ? tag.getAttribute('src') : 'vendor/jszip.min.js';
    var s = document.createElement('script');
    s.src = src;
    s.onload = function(){ if (typeof JSZip !== 'undefined') resolve(); else { jsZipPromise = null; reject(new Error('EPUB 解压组件加载失败')); } };
    s.onerror = function(){ jsZipPromise = null; reject(new Error('EPUB 解压组件加载失败，请检查网络')); };
    document.head.appendChild(s);
  });
  return jsZipPromise;
}
// 从 EPUB 文件解析章节（返回 Promise）
async function parseEpub(file) {
  await ensureJsZip();
  var zip = await JSZip.loadAsync(file);
  function findFile(regex) {
    var keys = Object.keys(zip.files);
    for (var i = 0; i < keys.length; i++) if (regex.test(keys[i])) return keys[i];
    return null;
  }
  // 找 OPF
  var containerName = findFile(/META-INF\/container\.xml$/i);
  var opfName = null;
  if (containerName) {
    var container = await zip.file(containerName).async('string');
    var m = container.match(/full-path=["']([^"']+\.opf)["']/i);
    if (m) opfName = m[1];
  }
  if (!opfName) opfName = findFile(/\.opf$/i);
  if (!opfName) throw new Error('EPUB 缺少目录文件（opf），无法解析');
  var opf = await zip.file(opfName).async('string');
  // 书名 / 简介
  var titleM = opf.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i);
  var title = titleM ? titleM[1].replace(/<[^>]+>/g, '').trim() : (String(file.name || '').replace(/\.epub$/i, '') || '导入的小说');
  var descM = opf.match(/<dc:description[^>]*>([\s\S]*?)<\/dc:description>/i);
  var summary = descM ? descM[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  // manifest: id -> href
  var manifest = {};
  var manifestM = opf.match(/<manifest[\s\S]*?<\/manifest>/i);
  if (manifestM) {
    var re = /<item[^>]*id=["']([^"']+)["'][^>]*href=["']([^"']+)["'][^>]*>/gi;
    var mm;
    while ((mm = re.exec(manifestM[0]))) manifest[mm[1]] = mm[2];
  }
  // spine 顺序
  var spine = [];
  var spineM = opf.match(/<spine[\s\S]*?<\/spine>/i);
  if (spineM) {
    var re2 = /<itemref[^>]*idref=["']([^"']+)["']/gi;
    var m2;
    while ((m2 = re2.exec(spineM[0]))) if (manifest[m2[1]]) spine.push(manifest[m2[1]]);
  }
  if (!spine.length) {
    // 没有 spine：取所有 html/xhtml
    Object.keys(manifest).forEach(function(id){ if (/\.(x?html|htm)$/i.test(manifest[id])) spine.push(manifest[id]); });
  }
  var baseDir = opfName.replace(/[^/]*$/, '');
  function resolvePath(href) {
    try { return decodeURIComponent(baseDir + href.replace(/^\.\//, '')); }
    catch(e) { return baseDir + href; }
  }
  var chapters = [];
  for (var i = 0; i < spine.length; i++) {
    var name = resolvePath(spine[i]);
    var zipFile = zip.file(name);
    if (!zipFile) continue;
    var html = await zipFile.async('string');
    // 去掉 script/style
    html = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
    // 标题：h1/h2/title
    var hM = html.match(/<(h1|h2|title)[^>]*>([\s\S]*?)<\/\1>/i);
    var chTitle = hM ? hM[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() : '';
    // 正文：把 p/div/br 转成换行，再去标签
    var bodyHtml = html.replace(/<\/?(p|div|br|h[1-6]|li)[^>]*>/gi, '\n');
    var body = bodyHtml.replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&#39;/g, "'").replace(/&quot;/g, '"')
      .split('\n').map(function(x){ return x.trim(); }).filter(Boolean).join('\n').trim();
    if (!body) continue;
    chapters.push({
      title: chTitle || ('第 ' + (chapters.length + 1) + ' 章'),
      body: body,
      words: body.replace(/\s/g, '').length,
      draft: false
    });
  }
  return { title: title, summary: summary, chapters: chapters };
}

// ---- 导入预览与发布 ----
var importDraft = null;
async function handleImportFile(e) {
  var file = e.target.files && e.target.files[0];
  e.target.value = ''; // 允许重复选同一文件
  if (!file) return;
  var name = file.name || '';
  var isEpub = /\.epub$/i.test(name);
  var isTxt = /\.txt$/i.test(name);
  if (!isEpub && !isTxt) return toast('仅支持 .txt 或 .epub 文件');
  var btn = $('#importBtn');
  if (btn) { btn.disabled = true; btn.textContent = '解析中…'; }
  try {
    var parsed;
    if (isEpub) parsed = await parseEpub(file);
    else {
      var text = await readFileAsText(file);
      parsed = parseTxt(text, name);
    }
    if (!parsed.chapters.length) throw new Error('没有解析到任何章节内容');
    importDraft = {
      title: parsed.title || '导入的小说',
      summary: parsed.summary || '',
      tags: ['原创'],
      chapters: parsed.chapters
    };
    showImportPreview();
  } catch(err) {
    toast('解析失败：' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '📥 导入 TXT / EPUB 到书架'; }
  }
}
function readFileAsText(file) {
  return new Promise(function(resolve, reject) {
    var reader = new FileReader();
    reader.onload = function(){ resolve(reader.result); };
    reader.onerror = function(){ reject(new Error('文件读取失败')); };
    var enc = 'UTF-8';
    reader.readAsText(file, enc);
  });
}
function showImportPreview() {
  go('author'); // 预览面板在作者后台页内，先切过去
  $('#authorBooks').style.display = 'none';
  $('#authorChapters').style.display = 'none';
  $('#editor').style.display = 'none';
  var v = $('#importView');
  v.style.display = 'block';
  v.style.marginTop = '0';
  var totalWords = importDraft.chapters.reduce(function(s, c){ return s + c.words; }, 0);
  v.innerHTML = '<div class="import-preview">' +
    '<div class="ip-head"><div class="ip-ico">📥</div><div>' +
      '<h2>导入预览</h2>' +
      '<p class="sub">已识别 ' + importDraft.chapters.length + ' 章 · 共 ' + totalWords + ' 字，仅保存在这台设备</p>' +
    '</div></div>' +
    '<div class="ip-main">' +
      '<div class="ip-cover">' + coverPickerHtml('impCover', importDraft.cover || DEFAULT_COVER) + '</div>' +
      '<div class="ip-fields">' +
        '<label>书名<input id="impTitle" placeholder="书名" value="' + esc(importDraft.title) + '"></label>' +
        '<label>标签<input id="impTags" placeholder="标签（逗号分隔）" value="' + esc(importDraft.tags.join(',')) + '"></label>' +
        '<label>简介<textarea id="impSummary" placeholder="简介">' + esc(importDraft.summary) + '</textarea></label>' +
      '</div>' +
    '</div>' +
    '<div class="ip-chapters">' +
      '<div class="ip-ch-head"><span>章节目录</span><span>共 ' + importDraft.chapters.length + ' 章 · 可上下滚动</span></div>' +
      '<div class="ch-list">' + importDraft.chapters.map(function(c, i) {
        return '<div><span class="cn">' + (i + 1) + '.</span><span class="ct">' + esc(c.title) + '</span><span class="cw">' + c.words + ' 字</span></div>';
      }).join('') + '</div>' +
    '</div>' +
    '<div class="ip-bar"><button class="btn ghost" id="impCancel">取消</button>' +
    '<button class="btn" id="impSaveLocal">加入我的书架</button></div>' +
    '<p class="ip-note">这本书只保存在这台设备、只给你自己看，不会出现在书城，也不会发布到网站。识别不准可在上方修改书名/简介/标签。</p>' +
    '</div>';
  bindCoverPicker('impCover');
  $('#impCancel').onclick = closeImportPreview;
  $('#impSaveLocal').onclick = saveImportedBook;
}
function closeImportPreview() {
  $('#importView').style.display = 'none';
  $('#authorBooks').style.display = 'block';
  importDraft = null;
  go('shelf'); // 导入是给自己看，取消/完成后回到书架
}
function saveImportedBook() {
  importDraft.title = $('#impTitle').value.trim() || '导入的小说';
  importDraft.summary = $('#impSummary').value.trim();
  importDraft.tags = parseTags($('#impTags').value);
  if (!importDraft.tags.length) importDraft.tags = ['原创'];
  // 本地书用 local- 前缀 id，避免与线上书冲突；只存本机，不进 Supabase
  // 正文统一存进 yg-body-<id> 缓存（常驻、不参与公版书 LRU 淘汰），书目里只留章节目录，避免重复占用空间
  importDraft.chapters.forEach(function(c, i) { if (!c.id) c.id = 'c' + (i + 1); });
  var bodyMap = {};
  var chapters = importDraft.chapters.map(function(c) {
    bodyMap[c.id] = c.body;
    return { id: c.id, title: c.title, words: c.words };
  });
  var book = {
    id: 'local-' + Date.now(), title: importDraft.title,
    author: importDraft.author || '本机导入', tags: importDraft.tags,
    status: '本地书', summary: importDraft.summary || '（暂无简介）',
    cover: readCoverPicker('impCover'), chapters: chapters,
    local: true
  };
  // 先写正文缓存，成功才剥离书目里的正文；写入失败则保留正文兜底，避免丢数据
  if (!cacheLocalBody(book.id, bodyMap)) book.chapters = importDraft.chapters;
  LOCAL_BOOKS.push(book);
  store.put('localbooks', LOCAL_BOOKS);
  if (shelfIds.indexOf(book.id) < 0) shelfIds.push(book.id);
  store.put('shelf', shelfIds);
  rebuildBooks();
  toast('《' + book.title + '》已加入你的书架！共 ' + book.chapters.length + ' 章，只你能看到。');
  closeImportPreview();
  renderAuthorBooks(); renderShelf(); renderCity();
}
// 从书架移除本地书时，同时从本机书库与正文缓存删除（释放空间）
function removeLocalBook(id) {
  LOCAL_BOOKS = LOCAL_BOOKS.filter(function(b){ return b.id !== id; });
  store.put('localbooks', LOCAL_BOOKS);
  store.del('body-' + id);
  rebuildBooks();
}

async function makeBook() {
  if (!requireLogin()) return;
  var ag = $('#nbAgree');
  if (!ag || !ag.checked) return toast('请先阅读并勾选《免责声明》');
  var title = $('#newBookTitle').value.trim();
  if (!title) return toast('请填书名');
  var summary = $('#newBookSummary').value.trim();
  var tags = parseTags($('#newBookTags').value);
  if (!tags.length) tags = ['原创'];
  var rec = {
    id: 'b' + Date.now(), title: title, author: displayName(), tags: tags, status: '连载中',
    summary: summary || '（暂无简介）', cover: readCoverPicker('nbCover'), chapters: [], owner_id: myUid(), owner_name: displayName()
  };
  try {
    await supaFetch('/rest/v1/books', { method: 'POST', auth: true, headers: { 'Prefer': 'return=representation' }, body: JSON.stringify(rec) });
    await sbLoadBooks();
    closeNewBookModal();
    toast('新书已创建！现在可以为它写章节了。');
    renderAuthorBooks(); renderShelf(); renderCity();
  } catch(e) {
    toast('创建失败：' + e.message);
  }
}
async function unpublishBook() {
  if (!me()) return toast('请先登录');
  if (!aBook || aBook.owner_id !== myUid()) return toast('只能下架自己的书');
  if (!await uiConfirm('确定下架《' + aBook.title + '》？所有章节会从书库移除，本机草稿也会清除。')) return;
  try {
    await supaFetch('/rest/v1/books?id=eq.' + encodeURIComponent(aBook.id), { method: 'DELETE', auth: true });
    var bookId = aBook.id;
    delete drafts[bookId]; removeBookDrafts(bookId);
    delete progress[bookId]; store.put('progress', progress);
    await sbLoadBooks();
    toast('《' + aBook.title + '》已下架。');
    $('#authorChapters').style.display = 'none';
    $('#authorBooks').style.display = 'block';
    renderAuthorBooks(); renderShelf(); renderCity();
  } catch(e) { toast('下架失败：' + e.message); }
}
// 编辑书籍信息：书名/简介/标签/状态
function editBookInfo() {
  if (!aBook || aBook.owner_id !== myUid()) return toast('只能编辑自己的书');
  $('#authorChapters').style.display = 'none';
  $('#editor').style.display = 'block';
  $('#editor').innerHTML = '<h2>编辑书籍信息</h2>' +
    '<input id="biTitle" placeholder="书名" value="' + esc(aBook.title) + '">' +
    '<textarea id="biSummary" placeholder="简介：用一两句话介绍你的书">' + esc(aBook.summary) + '</textarea>' +
    '<input id="biTags" placeholder="标签：用逗号分隔，如 玄幻,热血,升级" value="' + esc((aBook.tags || []).join(',')) + '">' +
    '<input id="biStatus" placeholder="状态（如 连载中 / 已完结）" value="' + esc(aBook.status) + '">' +
    coverPickerHtml('biCover', aBook.cover) +
    '<div class="bar"><button class="btn ghost" id="biCancel">取消</button><button class="btn" id="biSave">保存</button></div>' +
    '<p class="pub-note">标签用中文或英文逗号分隔，最多 6 个。保存后所有人可见。</p>';
  // 简介用 textarea 需要单独高度
  var ta = $('#biSummary');
  if (ta) { ta.style.height = '110px'; }
  $('#biCancel').onclick = function() { $('#editor').style.display = 'none'; $('#authorChapters').style.display = 'block'; renderAuthorChapters(); };
  $('#biSave').onclick = function(){ withBtnLoading(this, '保存中…', saveBookInfo); };
  bindCoverPicker('biCover');
}
async function saveBookInfo() {
  if (!aBook || aBook.owner_id !== myUid()) return toast('只能编辑自己的书');
  var title = $('#biTitle').value.trim();
  if (!title) return toast('书名不能为空');
  var summary = $('#biSummary').value.trim();
  var tags = parseTags($('#biTags').value);
  if (!tags.length) tags = ['原创'];
  var status = $('#biStatus').value.trim() || '连载中';
  try {
    await supaFetch('/rest/v1/books?id=eq.' + encodeURIComponent(aBook.id), {
      method: 'PATCH', auth: true, headers: { 'Prefer': 'return=representation' },
      body: JSON.stringify({ title: title, summary: summary, tags: tags, status: status, cover: readCoverPicker('biCover'), updated_at: new Date().toISOString() })
    });
    await sbLoadBooks();
    aBook = bookById(aBook.id); // 刷新内存中的书
    toast('书籍信息已保存。');
    $('#editor').style.display = 'none';
    $('#authorChapters').style.display = 'block';
    renderAuthorChapters(); renderAuthorBooks(); renderShelf(); renderCity();
  } catch(e) {
    toast('保存失败：' + e.message);
  }
}
function openAuthorBook(id) {
  aBook = bookById(id);
  if (!aBook || aBook.owner_id !== myUid()) return toast('只能管理自己的书');
  $('#authorBooks').style.display = 'none';
  $('#authorChapters').style.display = 'block';
  renderAuthorChapters();
}
function renderAuthorChapters() {
  var ds = obj(drafts[aBook.id]);
  var onlineIds = {};
  (aBook.chapters || []).forEach(function(c){ onlineIds[c.id] = true; });
  // 线上章节：若有对应草稿，标记 hasDraft（草稿内容会覆盖显示，但列表仍是这一章）
  var list = sortChapters(
    (aBook.chapters || []).map(function(c){
      var hasDraft = !!ds[c.id];
      return { id: c.id, title: hasDraft ? ds[c.id].title : c.title, words: hasDraft ? (ds[c.id].body || '').length : c.words, mine: true, draft: false, hasDraft: hasDraft, approved: c.approved !== false, rejected: !!c.rejected, reject_reason: c.reject_reason || '' };
    })
    // 独立草稿（id 不在线上章节里）
    .concat(Object.keys(ds).filter(function(id){ return !onlineIds[id]; }).map(function(id){ var d = ds[id]; return { id: id, title: d.title, words: (d.body || '').length, mine: true, draft: true }; }))
  );
  $('#authorChapters').innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px">' +
      '<h2 style="margin:0">' + esc(aBook.title) + '</h2>' +
      '<div style="display:flex;gap:6px"><button class="btn ghost" style="flex:none;padding:8px 12px" id="aBack">返回</button>' +
      '<button class="btn ghost" style="flex:none;padding:8px 12px" id="aEditInfo">编辑信息</button>' +
      '<button class="btn ghost danger" style="flex:none;padding:8px 12px" id="aUnpub">下架</button></div></div>' +
    list.map(function(c) {
      var badge = c.draft ? '' : (c.approved
        ? '<span class="adm-badge on">已上架</span>'
        : (c.rejected ? '<span class="adm-badge reject">已驳回</span>' : '<span class="adm-badge off">待审核</span>'));
      var reason = (!c.draft && c.rejected && c.reject_reason)
        ? '<div class="sub" style="color:#c0392b;margin-top:3px">驳回理由：' + esc(c.reject_reason) + '</div>' : '';
      return '<div style="display:flex;justify-content:space-between;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-top:8px">' +
        '<div><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b>' + esc(c.title) + '</b>' + badge + (c.draft ? '<span class="draft-tag">草稿</span>' : '') + (c.hasDraft ? '<span class="draft-tag">有未发布修改</span>' : '') + '</div><div class="sub">' + c.words + ' 字</div>' + reason + '</div>' +
        '<div style="display:flex;gap:6px">' +
          '<button class="btn ghost" style="flex:none;padding:7px 12px" data-edit="' + esc(c.id) + '">改</button>' +
          (!c.draft ? '<button class="btn ghost" style="flex:none;padding:7px 12px" data-read="' + esc(c.id) + '">看</button>' : '') +
          '<button class="btn ghost danger" style="flex:none;padding:7px 12px" data-del="' + esc(c.id) + '" data-draft="' + (c.draft ? '1' : '0') + '">删</button>' +
        '</div></div>';
    }).join('') +
    '<button class="newbook" id="newCh">＋ 写新章节</button>';
  $('#aBack').onclick = function() { $('#authorBooks').style.display = 'block'; $('#authorChapters').style.display = 'none'; };
  $('#aEditInfo').onclick = editBookInfo;
  $('#aUnpub').onclick = function(){ withBtnLoading(this, '下架中…', unpublishBook); };
  $('#authorChapters').querySelectorAll('[data-edit]').forEach(function(b) {
    b.onclick = function() { editChapter(b.getAttribute('data-edit')); };
  });
  $('#authorChapters').querySelectorAll('[data-read]').forEach(function(b) {
    b.onclick = function() { openReader(aBook.id, b.getAttribute('data-read'), true); }; // 作者预览待审核章
  });
  $('#authorChapters').querySelectorAll('[data-del]').forEach(function(b) {
    b.onclick = function() {
      var id = b.getAttribute('data-del');
      if (b.getAttribute('data-draft') === '1') {
        // 草稿：只删本机
        delete drafts[aBook.id][id]; removeDraftEntry(aBook.id, id); renderAuthorChapters();
      } else {
        deletePublishedChapter(id);
      }
    };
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
    (!chId ? '<div style="display:flex;gap:8px;margin-bottom:10px"><button class="btn ghost" id="chUploadBtn" style="flex:none;padding:8px 12px">📥 上传 TXT 按章拆分</button><input type="file" id="chUploadFile" accept=".txt,text/plain" style="display:none"></div>' : '') +
    '<input id="chTitle" placeholder="章节标题（如：第 1 章　开局）" value="' + (existing ? esc(existing.title) : '') + '">' +
    '<textarea id="chBody" placeholder="正文…">' + (existing ? esc(existing.body) : '') + '</textarea>' +
    '<div class="bar"><button class="btn ghost" id="chCancel">放弃</button>' +
    '<button class="btn ghost" id="chSave">存草稿</button>' +
    '<button class="btn" id="chPublish">发布</button></div>' +
    '<p class="pub-note">「存草稿」只留在本机、不对外；「发布」提交到线上（所有人可见）。已发布章节改完可先存草稿，确认后再发布覆盖。上传 TXT 可按「第X章/回/节」等标题自动拆成独立章节。</p>';
  $('#chCancel').onclick = function() { $('#editor').style.display = 'none'; $('#authorChapters').style.display = 'block'; renderAuthorChapters(); };
  $('#chSave').onclick = function() { withBtnLoading(this, '保存中…', function(){ return saveChapter(true); }); };
  $('#chPublish').onclick = function() { withBtnLoading(this, '发布中…', function(){ return saveChapter(false); }); };
  var ub = $('#chUploadBtn'), uf = $('#chUploadFile');
  if (ub && uf) { ub.onclick = function(){ uf.click(); }; uf.onchange = handleChapterUploadFile; }
}
// ---- 写新章节：上传 TXT 按章拆分成独立章节 ----
var splitChapters = null;
async function handleChapterUploadFile(e) {
  var file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    var text = await readFileAsText(file);
    var lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
    var chs = chaptersFromLines(lines, '第 1 章').filter(function(c){ return c.body && c.body.trim(); });
    if (!chs.length) return toast('没有识别到正文内容');
    splitChapters = chs;
    showChapterSplitPreview(chs, file.name || '上传文件');
  } catch(err) { toast('读取失败：' + err.message); }
}
function showChapterSplitPreview(chs, fileName) {
  var total = chs.reduce(function(s, c){ return s + c.words; }, 0);
  $('#editor').innerHTML = '<div class="import-preview">' +
    '<h2>上传分章预览</h2>' +
    '<p class="sub">《' + esc(fileName) + '》识别到 ' + chs.length + ' 章 · 共 ' + total + ' 字。每章将保存为独立章节。</p>' +
    '<div class="ip-chapters"><div class="ip-ch-head"><span>章节目录</span><span>共 ' + chs.length + ' 章</span></div>' +
    '<div class="ch-list">' + chs.slice(0, 100).map(function(c, i) {
      return '<div><span class="cn">' + (i + 1) + '.</span><span class="ct">' + esc(c.title) + '</span><span class="cw">' + c.words + ' 字</span></div>';
    }).join('') + '</div></div>' +
    (chs.length > 100 ? '<p class="sub">仅展示前 100 章，保存时会写入全部 ' + chs.length + ' 章。</p>' : '') +
    '<div class="ip-bar"><button class="btn ghost" id="chupCancel">取消</button>' +
    '<button class="btn ghost" id="chupDraft">全部存草稿</button>' +
    '<button class="btn" id="chupPublish">全部发布</button></div>' +
    '<p class="ip-note">「全部存草稿」只留在本机；「全部发布」提交到线上，每章需管理员审核通过后读者可见。</p>' +
    '</div>';
  $('#chupCancel').onclick = function() { splitChapters = null; $('#editor').style.display = 'none'; $('#authorChapters').style.display = 'block'; renderAuthorChapters(); };
  $('#chupDraft').onclick = function() { withBtnLoading(this, '保存中…', function(){ return saveSplitChapters(true); }); };
  $('#chupPublish').onclick = function() { withBtnLoading(this, '发布中…', function(){ return saveSplitChapters(false); }); };
}
// 单批正文上限（字符）：控制单次 PATCH 体积，避免大请求超时或触发服务端限制
var CHUP_BATCH_CHARS = 20000;
// 分批追加章节到线上：逐批串行 PATCH，失败时保留剩余章节可续传
async function patchChaptersBatch(newEntries, onProgress) {
  var done = 0, total = newEntries.length, stamp = Date.now();
  while (done < total) {
    var batch = [], chars = 0;
    while (done + batch.length < total) {
      var c = newEntries[done + batch.length];
      var sz = (c.body || '').length;
      if (batch.length && chars + sz > CHUP_BATCH_CHARS) break;
      batch.push(c); chars += sz;
    }
    // 每批基于最新线上章节追加，避免覆盖前一批或他人改动
    await sbLoadBooks();
    var base = bookById(aBook.id);
    var chapters = JSON.parse(JSON.stringify((base && base.chapters) || []));
    batch.forEach(function(c, i){
      chapters.push({ id: 'up' + stamp + '-' + (done + i + 1), title: c.title, body: c.body, words: c.body.length, draft: false, approved: false });
    });
    chapters = sortChapters(chapters);
    await supaFetch('/rest/v1/books?id=eq.' + encodeURIComponent(aBook.id), {
      method: 'PATCH', auth: true, headers: { 'Prefer': 'return=minimal' },
      body: JSON.stringify({ chapters: chapters, updated_at: new Date().toISOString() })
    });
    done += batch.length;
    if (onProgress) onProgress(done, total);
  }
  return done;
}
async function saveSplitChapters(draft) {
  if (!aBook || aBook.owner_id !== myUid() || !splitChapters) return;
  var chs = splitChapters, stamp = Date.now();
  if (draft) {
    drafts[aBook.id] = obj(drafts[aBook.id]);
    var saved = 0;
    chs.forEach(function(c, i){
      var cid = 'up' + stamp + '-' + (i + 1);
      if (saveDraftEntry(aBook.id, cid, { title: c.title, body: c.body, draft: true })) {
        drafts[aBook.id][cid] = { title: c.title, body: c.body, draft: true };
        saved++;
      }
    });
    if (saved < chs.length) toast('本机空间不足，仅存入 ' + saved + '/' + chs.length + ' 章草稿，建议直接发布或清理本机存储。');
    else toast('已存入 ' + chs.length + ' 章草稿（仅本机）');
    splitChapters = null;
    $('#editor').style.display = 'none'; $('#authorChapters').style.display = 'block'; renderAuthorChapters();
    return;
  }
  if (!requireLogin()) return;
  var done = 0;
  try {
    done = await patchChaptersBatch(chs, function(d, t){
      var pb = $('#chupPublish'); if (pb) pb.textContent = '发布中… ' + d + '/' + t;
    });
    await sbLoadBooks();
    aBook = bookById(aBook.id);
    toast('已发布 ' + done + ' 章，待管理员审核通过后读者可见。');
    splitChapters = null;
    $('#editor').style.display = 'none'; $('#authorChapters').style.display = 'block'; renderAuthorChapters(); renderShelf(); renderCity();
  } catch(e) {
    // 已成功的批次保留在线上，剩余未发布章节留在 splitChapters 供续传
    splitChapters = chs.slice(done);
    if (done > 0) {
      toast('已发布 ' + done + '/' + chs.length + ' 章，剩余 ' + splitChapters.length + ' 章失败（' + e.message + '），可点「继续发布剩余」。');
      showChapterSplitPreview(splitChapters, '剩余未发布章节（' + done + '/' + chs.length + ' 已发布）');
      var pb2 = $('#chupPublish'); if (pb2) pb2.textContent = '继续发布剩余 ' + splitChapters.length + ' 章';
    } else {
      toast('发布失败：' + e.message);
    }
  }
}
async function saveChapter(draft) {
  if (!aBook || aBook.owner_id !== myUid()) return toast('只能编辑自己书里的章节');
  var title = $('#chTitle').value.trim(), body = $('#chBody').value;
  if (!title || !body.trim()) return toast('标题和正文都要有');
  var id = val(editingId, 'ch' + Date.now());
  if (draft) {
    drafts[aBook.id] = obj(drafts[aBook.id]);
    if (!saveDraftEntry(aBook.id, id, { title: title, body: body, draft: true })) return; // 写入失败已提示，不记入内存
    drafts[aBook.id][id] = { title: title, body: body, draft: true };
    toast('草稿已存（本机）');
    $('#editor').style.display = 'none'; $('#authorChapters').style.display = 'block'; renderAuthorChapters();
    return;
  }
  if (!requireLogin()) return;
  var chapters = JSON.parse(JSON.stringify(aBook.chapters || []));
  var i = chapters.findIndex(function(c){ return c.id === id; });
  // 每次发布/修改内容都重新进入待审核（含编辑已上架章节）——需管理员重新审核后才对读者可见
  var entry = { id: id, title: title, body: body, words: body.length, draft: false, approved: false };
  if (i >= 0) chapters[i] = entry; else chapters.push(entry);
  chapters = sortChapters(chapters); // 按章节序号存储，阅读器翻章顺序也一致
  try {
    await supaFetch('/rest/v1/books?id=eq.' + encodeURIComponent(aBook.id), {
      method: 'PATCH', auth: true, headers: { 'Prefer': 'return=representation' },
      body: JSON.stringify({ chapters: chapters, updated_at: new Date().toISOString() })
    });
    if (drafts[aBook.id]) { delete drafts[aBook.id][id]; removeDraftEntry(aBook.id, id); }
    await sbLoadBooks();
    aBook = bookById(aBook.id); // 刷新内存引用，确保列表显示最新内容
    toast(editingPublished ? '章节已更新并重新提交审核，通过后读者可见。' : '章节已提交，待管理员审核通过后读者可见。');
    $('#editor').style.display = 'none'; $('#authorChapters').style.display = 'block'; renderAuthorChapters(); renderShelf(); renderCity();
  } catch(e) {
    toast('发布失败：' + e.message);
  }
}
// 删除已发布章节：本地书改本机数据，线上书 PATCH chapters 移除
async function deletePublishedChapter(chId) {
  if (!aBook) return;
  var ch = (aBook.chapters || []).find(function(c){ return c.id === chId; });
  if (!ch) return;
  if (!await uiConfirm('确定删除章节《' + ch.title + '》？删除后无法恢复。')) return;
  var chapters = (aBook.chapters || []).filter(function(c){ return c.id !== chId; });
  if (aBook.local) {
    // 本地书
    var lb = LOCAL_BOOKS.find(function(b){ return b.id === aBook.id; });
    if (lb) {
      lb.chapters = chapters;
      var bd = store.get('body-' + lb.id, null);
      if (bd) { delete bd[chId]; cacheLocalBody(lb.id, bd); }
      store.put('localbooks', LOCAL_BOOKS); rebuildBooks(); aBook = bookById(aBook.id);
    }
    toast('章节已删除。');
    renderAuthorChapters(); renderShelf();
    return;
  }
  if (!requireLogin() || aBook.owner_id !== myUid()) return toast('只能删除自己书里的章节');
  try {
    await supaFetch('/rest/v1/books?id=eq.' + encodeURIComponent(aBook.id), {
      method: 'PATCH', auth: true, headers: { 'Prefer': 'return=representation' },
      body: JSON.stringify({ chapters: chapters, updated_at: new Date().toISOString() })
    });
    // 清掉本机可能存在的对应草稿/进度
    if (drafts[aBook.id]) { delete drafts[aBook.id][chId]; removeDraftEntry(aBook.id, chId); }
    if (progress[aBook.id] && progress[aBook.id].chId === chId) { delete progress[aBook.id]; store.put('progress', progress); }
    await sbLoadBooks();
    aBook = bookById(aBook.id);
    toast('章节已删除。');
    renderAuthorChapters(); renderShelf(); renderCity();
  } catch(e) { toast('删除失败：' + e.message); }
}
function openAuthor() {
  go('author');
  // 重置作者后台视图：始终先回到书列表（之前可能停在章节列表/编辑器）
  $('#authorBooks').style.display = 'block';
  $('#authorChapters').style.display = 'none';
  $('#editor').style.display = 'none';
  if ($('#importView')) $('#importView').style.display = 'none';
  renderAuthUI();
  renderAuthorBooks();
}

// ---- boot ----
function boot() {
  window.__APP_OK__ = true;
  applyParaSetting();
  if (!PUBLIC_BOOKS.length && !SUPA_READY) {
    $('#shelf').innerHTML = '<p class="sub" style="padding:20px">书库加载失败，请下拉刷新重试。</p>';
    return;
  }
  rebuildBooks();
  renderShelf();
  renderCity();
  // 找回密码邮件跳回：先解析 token 并弹出改密框，不让 hash 被当成页面路由
  var rec = parseRecoveryHash();
  if (rec) { renderAuthUI(); openResetModal(rec); return; }
  if (SUPA_READY) {
    // 老会话补齐 sid（升级到单设备登录体系），需在校验前完成
    if (session && session.user && !session.sid) { session.sid = newSid(); store.put('session', session); }
    // 首屏只并行等待必需的书库/书架/资料/管理员判定；头像字典与通知延后错峰，减少首屏请求争抢带宽
    Promise.all([
      sbLoadProfile().catch(function(e){ console.error('加载资料失败', e); }),
      sbLoadBooks().catch(function(e){ console.error('加载用户书失败', e); }),
      sbLoadShelf().catch(function(e){ console.error('加载书架失败', e); }),
      sbCheckAdmin().catch(function(e){ console.error('检测管理员失败', e); })
    ]).then(function(){
      renderShelf(); renderCity(); renderDeskUser(); renderAuthUI();
      // 非关键请求错峰：先让首屏可交互，再空闲加载全站头像字典与通知
      var defer = window.requestIdleCallback || function(f){ setTimeout(f, 300); };
      defer(function(){ ensureUserProfiles(); loadNotifications(); });
      if (cur === 'author') renderAuthorBooks();
      // 直接访问 #admin：检测完成后，管理员渲染列表，非管理员踢回书架
      if (cur === 'admin') { if (isAdmin) renderAdmin(); else go('shelf'); }
      // 书库刚就绪：若 hash 指向具体书/阅读器（打开时 BOOKS 尚为空导致未展开），补走一次路由
      var h = location.hash;
      if (h.indexOf('#book/') === 0 || h.indexOf('#read/') === 0 || h.indexOf('#reader/') === 0) route();
      // 校验是否已被挤下线；通过则启动心跳与 Realtime
      if (session && session.user) {
        verifySingleSession(true).then(function(ok){ if (ok && session && session.user) { startSessionHeartbeat(); startSessionRealtime(); } });
      }
    });
  }
  if (location.hash) route(); else go('city');
}
boot();
