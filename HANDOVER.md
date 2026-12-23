# 兔子 · 交接文档

## 这是什么

对标番茄小说的在线小说平台：手机浏览器打开即用。**线上：https://yingbangbang.cn**（GitHub Pages，仓库 tanzhiping/novel-site，main 分支根目录）。

## 架构（2026-12 重大改造）

前端纯静态（GitHub Pages），**数据层用 Supabase**（账号 + Postgres + RLS）。
- **公版书 + 正文按需加载 + 随机推荐（2026-12）**：`data/novels.js` 的 `window.__NOVELS__` 与 `data/novels.json` 含 12 本公版古典名著节选（四大名著各 20 回 + 封神演义/聊斋志异/儒林外史/三言二拍，共 184 章约 125 万字）的**元信息 + 章节目录（不含 body，仅 23KB）**；每本正文按书拆在 `data/books/<id>.js`（`window.__BOOK_BODIES__[bookId] = {chId: body}`，共约 3.75MB）。来源：开源整理仓库 `x-itg/guwen`（公有领域，繁转简 OpenCC t2s、清洗 HTML），每本配简介、双色封面、tags，status「节选」、owner「public」。`renderCity()` 无搜索时公版书随机取 6 本（`CITY_REROLL_N`），加「换一批 ↻」按钮 `#cityReroll`（`pickPublicCity` 避开上一批；提示文案已按用户要求删除，仅保留按钮右对齐）；**搜索时命中全部 12 本**。正文按需加载：`ensurePublicBody(bookId)` 动态注入 `<script src="data/books/<id>.js?v=构建hash">`（用 script 而非 fetch 以防老 WebView 卡死），`onload` 合并 body 到章节并缓存 `bookBodyLoaded`/`bookBodyPromises`；`openReader()` 改 async、渲染前 await 加载并显示「正在加载正文…」，失败 toast；管理后台段评原文 `renderAdminComments()` 也按需加载涉及公版书正文。公版书章节无 `approved` 字段视为已上架、免审核即显示。首屏静态 JS 从 3.77MB 降到 23KB，实测 boot 136ms、书城导航 13ms。⚠️ 三套主测试把 `data/novels.js` 路由覆盖为空数组隔离真实书库；`tools/books-test.mjs` 专测真实书库（10 项：元信息轻量/12 正文文件/启动不加载正文/随机 6 本/换一批/搜索全部/按需加载单本/阅读正文）。
- **用户书**：存 Supabase `books` 表，注册登录即可写作，发布/下架走 REST API，**RLS 在服务端强制只能改自己的书**。
- **彻底去掉了 GitHub token**：以前让作者填 token 是错误设计（普通用户不会用、且 token 有整库写权限不安全）。现在是标准的"注册登录"模式。

## 文件结构

```
novel-site/
├── index.html            # 全部 UI（响应式双布局：手机移动式 + 桌面高端式；原生 CSS 暗色模式）
├── app.js                # 全部逻辑（ES5 兼容写法；Supabase Auth + REST；hash 路由）
├── config.js             # Supabase 配置：URL + anon key
├── data/novels.json      # 公版书规范数据（生成 novels.js 用）
├── data/novels.js        # 公版书同步加载版（window.__NOVELS__）
├── vendor/jszip.min.js   # JSZip 3.10.1（EPUB 解压用，本地化避免 CDN 依赖）
├── supabase/schema.sql   # 数据库表 + RLS 策略（在 Supabase SQL Editor 执行）
├── supabase/admin.sql    # 管理员审核权限（章节审核 + admins 表）
├── supabase/comments.sql # 三级评论表（书评/章评/段评）+ RLS
├── supabase/features.sql # 点赞(每人一次可取消)+评论审核+通知（在 admin.sql/comments.sql 之后执行）
├── supabase/seed.sql     # 公版书初始数据（schema 之后执行）
├── tools/version.mjs     # 自动版本号：按内容 hash 打 ?v=，并写构建号到页面（部署前跑）
├── tools/smoke.mjs       # 主无头测试（295 项，mock Supabase API，手机视口，含章节级审核+三级评论+账号验证/找回密码/单设备登录+资料跨账户同步+搜索+按钮loading+Realtime全表即时同步+启动导航性能+待审核过滤+通知展示+全部驳回+长按拦截原生菜单）
├── tools/books-test.mjs  # 真实静态公版书库测试（10 项：元信息轻量/按需正文/随机6本/换一批/搜索全部/阅读正文）
├── data/books/           # 12 本公版书正文（按书独立文件，点开阅读时按需加载）
├── tools/import-test.mjs # 导入功能测试（自包含 TXT/EPUB 样本）
└── tools/desk-test.mjs   # 响应式双 UI 测试（手机+桌面视口切换）
```

## 部署 / 配置（关键）

1. **建 Supabase 项目**（免费）：https://supabase.com → New project。
2. **执行 SQL**：SQL Editor 里按序跑 `supabase/schema.sql` → `admin.sql` → `comments.sql` → `features.sql` → `auth.sql`（账号体系）→ **`profiles.sql`（用户资料，本次新增）**。全部幂等，可重复执行，不影响已有数据。
3. **填配置**：把 `config.js` 两行改成项目 URL 和 anon key（Project Settings → API 里拿）。anon key 是公开的，放前端安全由 RLS 保证。
4. **邮箱验证 / 找回密码（本次新增，需控制台配置）**：
   - Authentication → Providers → Email → 打开 **Confirm email**（开启后注册需点邮件验证链接才能登录；一个邮箱只能注册一个账号由 Supabase 天然保证，email 唯一）。
   - Authentication → URL Configuration → **Site URL** 设为 `https://你的域名`，**Redirect URLs** 增加 `https://你的域名/**`（否则找回密码邮件链接跳不回本站）。
   - 前端：注册后提示去邮箱验证并可点「重发验证邮件」；登录卡片下方「忘记密码？」弹窗输入邮箱发重置邮件；邮件链接带 token 跳回后自动弹「设置新密码」。
   - 单设备登录：登录后上报随机 sid 存 `user_sessions`（新登录覆盖旧 sid）。**所有带鉴权请求（含 GET）都调 `check_session` 校验（5 秒节流）+ 5 秒定时心跳 + 切回前台立即校验**，任一校验发现 sid 不匹配即 `forceLogoutLocal()` 强制退出并弹窗「账号已在其他设备登录」，停心跳（后登录挤掉先登录）。Supabase 原生 `sessions_single_per_user` 仅 Pro 版可用（本项目免费版，402），故完全靠前端心跳实现。未执行 auth.sql 时该校验容错放行，不影响使用。
5. **打版本号（每次改完前端必做）**：`node tools/version.mjs`。它按各资源内容 hash 自动更新 index.html 里的 `?v=`，并把构建号写进页面底部。文件改了 hash 就变（强制浏览器拉新），没改就不变（继续用缓存）——**不用再手动改版本号、用户也不用清缓存**。
6. **上线**：`git add -A && git commit && git push`，Pages 1–2 分钟生效。

> 版本机制：`tools/version.mjs` 对 vendor/jszip.min.js、config.js、data/novels.js、app.js 逐个算 SHA-256 前 10 位作 `?v=`；构建号=时间戳+全部 hash 的摘要。幂等：文件不变则 hash 不变。

## 数据格式

- **books 表字段**：`id,title,author,tags(text[]),status,summary,cover(jsonb),chapters(jsonb),owner_id(uuid),owner_name,created_at,updated_at`。
  - `owner_id` = 作者 uid（auth.users.id）；公版书为 NULL（RLS 下无人能改）。
  - 章节 `[{id,title,words,draft,body}]`。
- **草稿**：本机 localStorage `yg-drafts`（不上服务器）。
- **书架收藏**：localStorage `yg-shelf` = `[书id,...]`。书架只显示这里收藏的书；书城点"加入书架"/"移出书架"维护它。
- **本地导入书**：localStorage `yg-localbooks` = `[书对象,...]`（id 前缀 `local-`）。只本机可读，不进书城/Supabase；`rebuildBooks()` 把它并入 BOOKS 供 `bookById` 阅读；`renderCity()` 排除它。
- **会话**：localStorage `yg-session` = `{access_token, refresh_token, expires_at, sid, user:{id,email}}`。`sid` 是单设备登录的会话标识，每次登录重新生成并上报服务端。
- **阅读进度**：localStorage `yg-progress`。

## 权限模型（RLS，服务端强制）

- SELECT：所有人可读所有书。
- INSERT/UPDATE/DELETE：`auth.uid() = owner_id`，只能操作自己的书。
- 前端 `myBooks()` 只列 owner_id == 当前 uid 的书；作者后台只显示自己的书。
- **这是真正的权限隔离**（不像以前的本地匿名身份/token 方案是演示级）。

## 已实现

- **书城**（`#city`）：展示全部小说（公版+用户发布），搜索按书名/作者/标签/简介过滤（点「搜索」按钮或回车才执行，输入不即时过滤）
- **书架收藏制 + 云同步**：书架只显示用户从书城加入的书（localStorage `yg-shelf`）；书城可加入、书架可移出；**发布的书默认不进书架，只在作者后台显示**。登录用户书架同步到 Supabase `shelf` 表（按 user_id，见 schema.sql 第8节），任意设备登录都是自己的书；本地书 `local-` 前缀不同步、只留本机
- 书架（封面渐变、进度）、书页（目录、草稿徽标）
- **书架/书城点书直接进阅读**（`#read/:bookId` → `openContinue()` 按 progress 从上次章节继续，没读过从第一章）
- **阅读器（番茄式）**：沉浸纸色、进度条、**顶部常驻章节条** `#chapterBar`（"第 X / Y 章 · 章节名"，全宽横条 top2/高30/渐变背景，点击弹出功能卡选章，随滚动更新；曾短暂改过居中小胶囊但用户要求恢复全宽）、**续读**（从上次段落继续）；正文顶部 padding 34px（桌面48）；**正文里重复的章节标题 h3 已 `display:none` 删除**（顶部章节条已显示章节名，避免那块多余空白带，用户要求"直接删除那个空白"）**点屏三分区**——上1/3上一段（自动 prepend 上一章）、中间1/3弹出功能卡、下1/3下一段（自动 append 下一章）；**双阅读模式**（默认滑屏连读 `scroll`，`tap`：点屏翻段，模式存 `yg-readmode`）
  - **无限滚动（2026-12 终极去卡顿）**：`#sheet` 是连续容器，以当前章为中心预渲染前后各一章（`.ch-seg[data-ch]`）；滚动接近底部 `insertAdjacentHTML('beforeend',下一章)`、接近顶部 `afterbegin(上一章)` 并把 `scrollTop` 下移新增高度（视觉不跳）。全程**不替换正文 DOM**，跨章零卡顿。滚动用 rAF 节流，按屏幕顶部可见 `p` 的父 `.ch-seg[data-ch]` 更新 `state.ch/para` + `history.replaceState` 同步地址栏 + `markTocCur()` 更新目录高亮（只更新 chrome，不动正文）
  - `switchChapter()`：目标章已在容器就 `scrollIntoView` 无缝跳过去；否则（主动选章跨多章）以目标章为中心重建一次。`nextPara/prevPara` 点屏翻段到容器边界时也会按需 append/prepend
  - 阅读器给 body 加 `reading` class + `.sheet` 设 `overscroll-behavior:contain`；touchmove 只在"第一章顶部下拉"时 `preventDefault` 阻止浏览器下拉刷新（章节边界已由连续滚动自然处理，无需手势切章）
  - ⚠️ 潜在优化：DOM 会随阅读累积已读章节（实测9章全加载）；几百章超长书可加窗口裁剪（保留当前章±4章），当前未做以免引入滚动位置计算复杂度
- **功能卡**（点屏幕中间弹出，底部面板，2026-12 极简版）：**主视图** = 进度(居中) + **☰目录图标按钮**（位于上一章左侧，是 `.rp-row` 第一个按钮；点它展开限高46vh滚动列表在按钮行上方，当前章高亮，再点收起）+ 一行 4 个**纯图标按钮** ☰目录 / ‹上一章 / ›下一章 / ⚙设置（无文字，只有 `title` 提示）。**已删除**顶部"返回书架/书名/关闭"三按钮(`#rpBack/#rpClose/#rpBookTitle`)——关闭靠点遮罩，返回靠顶部章节条区域的返回箭头。**设置子视图** `#rpSettingsView`（点 ⚙ 进入，‹图标返回）= 字号/行距/阅读方式/主题。`openPanel()` 默认回主视图并收起目录；`syncSettingLabels()` 同步设置显示值；设置改动仍即时作用于 `#sheet`。⚠️ 改按钮 id 后要同步清理 app.js 里的 onclick 绑定（曾因删元素忘删绑定报错），现在无 rpClose/rpBack/rpClose2/rpTocCount/rpTocArrow 引用
- 5 部公版经典全文（Gutenberg 繁转简）
- Supabase 邮箱注册/登录/登出 + 笔名设置
- **管理员审核系统（2026-12，已改为章节级）**：先审核后上架，**粒度是每一章不是整本书**。数据库 `supabase/admin.sql`（需用户在 Supabase SQL Editor 手动执行一次）：`books` 加书级 `approved`（仅作应急整本下架，日常不用）、新建 `admins` 表（可加多个管理员）、`is_admin()` security-definer 函数、RLS 读策略「已上架/自己的/管理员」、作者 update + 管理员 update/delete 策略。**章节审核**：每章对象加 `approved` 键（旧章无键视为已上架），RPC `set_chapter_approved(p_book,p_ch,p_approved)` 管理员逐章通过/下架（SECURITY DEFINER 改 chapters JSONB 里该章 approved）；触发器 `books_guard_approved` 强化为——非管理员 PATCH chapters 时 approved 取 `原值 AND 提交值`：老章只允许 true→false（**内容修改后自动重新审核**），不能 false→true（**堵住作者自己上架**），新章强制 false。⚠️ 踩坑：必须删掉旧宽松策略 `read all/insert own/update own/delete own`（与新策略 OR 会放行一切，审核失效）。前端：`sbLoadBooks` 标准化每章 approved；`visibleChapters(b)`/`chApproved()`/`readerBook(b)`——读者端（书城卡片章节数、`renderCity` 只显示有已上架章的书、`openBook` 目录、`openContinue/openReader` 用过滤副本）只显示已上架章，作者后台 `aBook` 用完整章节；作者发布/编辑章节一律 `approved:false`（**编辑已上架章也打回待审核，需重新审核**），后台每章显示「待审核/已上架」徽标，作者可 preview 预览待审核章（`openReader(...,true)`）；管理后台 `#p-admin` 按书分组**折叠**（`adminFold` 记录展开状态，有待审核章节的书默认展开，点书名整行切换；每章有「审阅」按钮）；`renderAdmin/reviewChapter` 通过/下架调章节 RPC，待审核计数按章统计。**筛选+搜索**：`adminFilter`（pending/approved，默认 pending）、`adminQuery`；待审核书=至少一章 approved=false，已审核书=无待审核章；tab 切换 + 搜索框按书名/作者/章节标题过滤。**整本下架**：书头「下架整本」按钮 → RPC `set_book_all_chapters(p_book,p_approved)` 把该书全部章节设为下架（前端 `downBookWhole`）。**章节审阅弹层** `#reviewMask/#reviewBox`：列出全部用户章节为序列（`reviewList`），`openReview/renderReview` 显示章节标题+正文+字号调节，`revPrev/revNext` 翻章连续审核，`revApprove/revTakeDown` 调 `reviewCurrent` 直接通过/下架并刷新弹层+列表。管理员导航入口（手机 tabs + `#deskAdminNav`），`sbCheckAdmin()` 判定 `isAdmin`。说明见 `管理员设置说明.md`。⚠️ 登录/退出后必须重走 `go(cur)` 刷新手机 tabs 管理入口
- 作者后台：创建书（可填简介+标签+封面）/ 写章 / **存草稿与发布分离**（编辑器两个按钮：存草稿只留本机、发布上线；已发布章也可先存草稿再发布覆盖）/ **删除章节**（草稿删本机、已发布章 PATCH chapters 移除，列表每项都有"删"）/ 编辑书籍信息（书名/简介/标签/状态/封面）/ 下架整本，全部服务端校验 owner
- 章节按序排列：`chapterNo(title)` 提取"第N章"（支持中文/阿拉伯数字，如第十二章/第 12 章），`sortChapters()` 排序；作者列表、读者目录、存储数组都按序（无章节号的置后）
- **自定义封面（本地图片）**：通用选择器 `coverPickerHtml/bindCoverPicker/compressImage`（上传本地图片→canvas 压缩成 300×420 JPEG data URL），接入创建新书(nbCover)/编辑书籍信息(biCover)/导入本地书(impCover)；封面存 data URL 字符串，兼容旧渐变数组（`cover()`/`parseCover()` 双兼容）。作者后台已取消上传入口（导入只在书架页，给自己看）。草稿覆盖线上章时列表显示"有未发布修改"徽标
- 站名：**兔子**（改名 2026-12）；favicon 为"兔"字
- **桌面端清新卡片式 UI（2026-12）**：桌面 `@media (min-width:900px)` 配色由番茄红改清新蓝绿（`--accent:#5b8def`、`--accent2:#38c6b4`），`body{padding-left:210px}` 给左侧栏让位；新增 `#deskSide` 左侧固定分类栏（发现:书架/书城/作者中心 + 分类浏览:复用 `renderCityCats` 生成的 tags，`data-side` 高亮在 `go()` 里同步，`data-cat` 点击复用 `cityCat` 过滤）；顶栏圆形渐变 logo、导航圆角高亮、搜索框浅底；`.desk-hero` 蓝绿浅渐变；书卡圆角无边框+立体封面(`.cover::after`)+柔和阴影+hover 上浮。**网格改自适应列数** `.grid{grid-template-columns:repeat(auto-fill,minmax(200px,1fr))}`——1000px→3列/1280px→4列/1600px→5列，随浏览器宽度变化（用户明确要求）。⚠️ 因此 desk-test 旧断言"5列"已改为"≥3列"+ 宽屏列数不减少。手机端样式(另一 media 块)不受影响。
- **手机端清新卡片式 UI（2026-12）**：在 `@media (max-width:899px)` 块（放 `</style>` 前、桌面 media 之后）覆盖手机端样式，**桌面端不受影响**。配色从番茄红改清新蓝绿：`--accent:#5b8def`、浅蓝灰底 `#f6f8fc`、白卡、圆角 16px + 柔和阴影；书卡无边框圆角+渐变立体封面（`.cover::after` 渐变遮罩）；顶栏白底柔和阴影；书页/目录卡圆角阴影；空状态 `::before` 用 emoji 📚 图标。**所有图标用 CSS/字符/emoji，无图片文件**。新增 DOM：`#continueCard`（书架顶部继续阅读大卡片，由 `renderContinueCard()` 取书架里有进度的书，点整卡 `openContinue`）、`#catChips`（书城分类标签，`renderCityCats()` 从 tags 提取高频前6个 + 全部，`cityCat` 状态过滤 renderCity）。桌面端 media 里 `#continueCard/#catChips{display:none!important}` 保持桌面原样（桌面 UI 后续再定）。手机书城仍 3 列（desk-test 断言）。
- **响应式双 UI（2026-12）**：同一套 DOM，用 `@media (min-width:900px)` 切换布局。手机端：移动式（顶部 simple bar + 3列网格 + 底部功能卡）；桌面端：高端布局——顶部 sticky 导航（logo/书架·书城·作者中心/搜索/用户区 `renderDeskUser()`）、hero 渐变横幅+统计、书网格 5 列+卡片 hover、书页两栏、阅读器正文居中(max820)+右侧 380 抽屉面板（阅读时隐藏顶部导航、面板打开正文左移让位）、作者后台两栏。新增元素：`#deskHeader/.desk-nav/#deskSearch/#deskUser`、`.desk-hero`、`.mob-only`、`.desk-crumb`。**坑**：桌面端给 `.page` 设 `display:grid` 会覆盖 `.page{display:none}` 导致所有页同时显示——必须写成 `#p-author.on{display:grid}`。测试 `tools/desk-test.mjs` 覆盖两套视口
- **自动版本号**：`tools/version.mjs` 按内容 hash 给资源打 `?v=`（改了才变，破缓存），构建号写进 `#buildVer` 但 **CSS 隐藏不显示**（`display:none`，文本保留在 DOM 供自动版本检测比对），不用手动清浏览器缓存。**构建号摘要必须包含 index.html 自身**（计算时先把 buildVer 行归一化避免循环 hash），否则只改 index.html 的 CSS/脚本时构建号不变 → 自动版本检测误判无新版 → 用户看不到改动（踩过这个坑）
- **自动版本检测（2026-12）**：index.html 自检脚本里加了一段——启动 1.5s 后 `fetch('/?_cv='+Date.now(),{cache:'no-store'})` 拉最新 HTML，正则提取构建号和当前 `#buildVer` 比对，不一致就 `location.replace(...?_refresh=)` 自动刷新一次（sessionStorage `tz-autoreloaded` 防循环）。**解决"上线了但用户看到旧缓存页"**：GitHub Pages 给 HTML 设 `cache-control:max-age=600`，普通浏览器/未激活 SW 时会缓存旧 HTML，此机制兜底自动跳新版
- **评论（2026-12，最新：仅书评+段评，章评已删）**：书评/段落评（章评"本章说"已按用户要求删除）。变更：①删章评——去掉 `.ch-end` 区/`chapterCmtCount`/openComment chapter 分支；②段评气泡开关——设置页 `#rpParaToggle` 切换 `showPara`(存 `yg-showpara`)，body 加 `hide-para` class 隐藏 `.para-bubble`，`applyParaSetting()` 在 boot 初始化；③书城点书进书详情页(`#book/id`，显示书籍信息+书评)而非直接阅读——`bookCard` 的 href 按 mode：city→`#book/`、shelf→`#read/`；④功能卡封面+书评入口(`#rpBookInfo` 封面/书名/作者 + `#rpCmtEntry`)放在**展开的目录 `#rpToc` 内部顶部**（折叠时不显示，符合用户"只在折叠起来的章节卡上面显示"）——`renderToc()` 写入 `#rpTocList` 而非整个 `#rpToc` 以保留 bookinfo；`fillReaderBookInfo()` 在 openReader 填充。历史版本（章评/三级评论）实现如下供参考：数据库 `supabase/comments.sql`——`comments` 表 `book_id`、`chapter_id`(null=书评)、`para`(null=章评/书评，≥0=段评)、`user_id`、`user_name`、`content`、`likes`、`created_at`；RLS 所有人可读、登录用户插自己的/删自己的；RPC `like_comment(p_id)` 原子点赞。**交互**：段评=正文每段末尾 `.para-bubble`（起点/番茄式，0条显示"＋"、有评论显示 💬N），点气泡开评论弹层；章评=每章末 `.ch-end-btn`「本章说」按钮；书评=书页内嵌 `#bookCmtSection`（列表+发表框，非弹层）。前端 `loadCmtCache(bookId)` 一次加载整书评论建索引(byChapter/byPara)，`chapterSegHtml()` 渲染气泡+章末区，`decorateComments()` 在 renderSheet 后刷新气泡/计数；`cmtCache` 全局缓存，发表/删除后 `afterCommentChange()` 刷新缓存+重渲染正文+书评区+计数。统一弹层 `#cmtMask/#cmtBox` 用于段评/章评（`openComment/renderComments/postComment/deleteComment`，`commentItemHtml` 带头像/时间/点赞/删除）。⚠️ 用户书待审核时读者端看不到，测试章/段评需先把 mock 章节设 approved=true 并在测后还原。
- **书卡/详情页交互（2026-12 最新）**：书城和书架的书卡**只显示封面+书名+信息，无任何按钮**（移除/加入书架/书评按钮全删，`.book-acts` 不再渲染）。**书架书卡长按 450ms** 弹出选项卡 `#bookActions`（含 `#baDetail` 详情 / `#baRemove` 移出书架 / `#baCancel`），`bindShelfActions()` 用 touchstart 计时器 + `contextmenu` 拦截实现（CSS `.book` 加 `-webkit-touch-callout:none`/`user-select:none` 禁系统长按菜单，JS 监听 `contextmenu` 时 `preventDefault()` 并改弹自定义选项卡，长按触发后 capture 阶段阻止 click 跳转、`navigator.vibrate(20)` 轻震动）；`openBookActions/closeBookActions` 控制 `#bookActionsMask`。**书详情页** `#bookMeta` 内加 `bookDetailActs()`：`#bookStartRead`（开始阅读→openContinue）+ `#bookShelfBtn`（加入/移出书架，点击后 openBook 重渲染按钮状态；带 data-in 标记）。**阅读器设置子页**加 `#rpRemoveShelf`（移出书架→removeFromShelf→回书架）。**创建书表单**默认折叠：作者后台只显示 `#toggleNewBook`「＋创建新书」，点击展开 `#newBookForm`（再点收起）；测试里填新书前要先点 toggle。⚠️ `openReader()` 加了 `syncHash()`：从书详情页按钮进阅读器时地址栏 hash 会从 `#book/id` 同步为 `#reader/id/ch`（a href 进入时本就正确）；测试断言 hash 用 `indexOf('#read')===0` 兼容 `#read/`、`#reader/` 两种。
- **点赞/评论审核/通知（2026-12）**：①**点赞**——`supabase/features.sql` 建 `comment_likes`(comment_id+user_id 联合主键) + RPC `toggle_comment_like(p_id)` 返回 `{liked,likes}`（已赞则删+likes-1，未赞则插+likes+1）；前端 `myLikes` 集合(`loadMyLikes`)、点赞按钮高亮、点两次可取消，`refreshLikeButtons()` 轻量更新 DOM 避免重渲染循环。②**评论审核**——comments 加 `approved`(默认 false，历史评论已迁 true)，RLS 读策略改为「已通过/自己/管理员」，RPC `set_comment_approved`/`admin_delete_comment`；新评论默认待审核，作者可见自己待审核的(带"待审核"标记)，读者只看已通过；管理后台新增第三个 tab「评论管理」(`adminFilter==='comments'` 走 `renderAdminComments`，列出全部评论可审核/下架/删除)。③**通知**——`notifications` 表 + RLS(用户读自己的)，RPC `_notify_book_owner`（原 `notify_new_comment` 发表时通知已弃用，现改为评论审核通过后才通知，见下文「审核结果/通知即时推送」条）；`set_chapter_approved`/`set_book_all_chapters` 在 features.sql 里覆盖(加上下架通知)；前端顶栏铃铛(手机+桌面 `#bellBtn`/`#bellBtnDesk`)+未读角标、通知弹层 `#notifyBox`、全部已读、点通知跳转 link；`loadNotifications()` 在 boot/login/signup 调用，logout 清零角标。④**创建书弹窗**——作者后台只留 `#toggleNewBook` 按钮，点开全局弹窗 `#nbModal`（表单 `#newBookForm` 由 `initNewBookForm()` 幂等初始化，每次打开重置），替代原内联折叠；makeBook 成功后关闭弹窗。⚠️ 测试里未登录时 `#makeBook` 不存在(表单在弹窗且只在登录后初始化)，断言用 `#toggleNewBook`；弹窗用 `#nbModal` 的 display 判断开关。
- **用户资料卡/头像/昵称（2026-12）**：导航入口「作者」统一改名「用户」(用户中心)。资料卡 `#authBox` class 从 `tokenbox` 改 `profile-card`，未登录=圆形头像+欢迎文案+登录/注册；已登录=可点击头像(📷角标)+昵称+邮箱+退出，昵称旁 ✎ 编辑图标 `#pcEditName` → 弹窗 `#nickModal` 改昵称(替代原内联 `#nickInput`/`#saveNick`)。**头像**：`myAvatar()` 从 localStorage `yg-avatar` 读 data URL，`#avatarFile` 选图→`compressAvatar()` 正方形压缩(160px)→存本地→刷新各处；默认头像为空(空心圆，不显示首字)。辅助 `avatarHtml(size,cls)`/`myAvatarTag(name,opt)`——仅当 name===displayName() 才附我的头像(公版书作者不显示)。**头像跟随名字展示**：书卡作者、书页 meta、评论头像(自己的评论)、桌面用户区、功能卡作者、管理后台书列表都用 `myAvatarTag`/`avatarHtml`。**改名同步书籍作者名**：`saveNickName()` 改昵称后遍历 USER_BOOKS 中 owner_id=我 且 author=旧名 的书，PATCH `/books?id=eq.X&owner_id=eq.UID` 更新 author + 本地内存同步 + `sbLoadBooks()`（RLS 只允许改自己的书）。⚠️ 空头像时 `avatarHtml` 生成 `.avatar-empty` 空心圆；data URL 存 localStorage 有体积限制，头像压到 160px JPEG 0.8。
- **按钮 loading（2026-12）**：①**书城搜索（点按钮/回车才执行）**：手机 `#searchInput` 与桌面 `#deskSearch` 均不监听输入实时过滤；点「搜索」按钮（`#searchClear` / `#deskSearchGo`）或按回车才把输入设为 `cityQuery` 并 `renderCity()`（桌面若不在书城则先跳 `#city`），两框互相同步。②**按钮 loading**：新增通用 `withBtnLoading(btn, busyText, fn)`（点击禁用+显示"XX中…"，`_busy` 防重复点击，`finally` 无论成功/失败/取消确认框都复原原 innerHTML+disabled；按钮若已被重渲染脱离 DOM 则跳过复原）。接入 25 处异步按钮：登录/注册/退出、昵称保存、忘记密码发送、重置密码、创建书、章节发布/存草稿、书籍信息保存、下架整本、段评/书评发表、评论删除、管理后台评论审核/删除、章节通过/下架/驳回、审阅弹层通过/下架/驳回。移除 makeBook/saveChapter/postComment/saveBookInfo 里手写的 disabled 逻辑，统一由 withBtnLoading 管理。
- **通知展示优化 + 管理后台全部驳回（2026-12）**：①**通知去折叠+视觉区分**：移除 `notifyReadExpanded`/`#ntFoldHead`/`.nt-fold-body` 折叠逻辑，`renderNotifications` 未读置顶、已读不折叠全列出，各带分组标签（`nt-group-unread`/`nt-group-read`）；`notifyItemHtml` 未读加 `.unread`（蓝底+左侧粗蓝边框+红点+「未读」标签 `.nt-unread-tag`），已读加 `.read`（淡化 opacity .72+灰标题），保留 30 天倒计时。③**打开即已读、仅高亮背景保留一次**（2026-12 最终定稿）：`openNotify()` 打开时立即调 `mark_all_notifications_read` 把数据库全标已读（记录 `read_at`、开始 30 天倒计时）、角标清零；红点 `.nt-dot`、未读标签 `.nt-unread-tag`、「未读/已读」分组归属、`.unread/.read` 淡化全部按真实 `n.is_read` 立即生效（打开后即归入「已读」分组、无红点/未读标签）。同时用内存集合 `notifyVisualUnread` 记下打开瞬间未读的 id，仅给这些项加 `.nt-highlight`（蓝底+左蓝边框，`opacity:1` 覆盖 `.read` 淡化）保留高亮背景到下次打开；`closeNotify()` 清空集合即高亮消失。单条点击高亮项仅清除该条高亮、不动角标；`notifyRowsCache` 缓存当前行供点击重渲染。④**一键删除已读 + 关闭按钮改 ×**（2026-12）：`features.sql` 新增 `delete_read_notifications() returns int`（security definer，按 `auth.uid()` 只删本人 `is_read=true` 通知，返回删除条数）；通知弹窗头部加 `#notifyClearRead`「删除已读」（仅存在已读通知时显示），`deleteReadNotifications()` 经 `uiConfirm` 确认后调 RPC、`notifyVisualUnread={}`、`loadNotifications()` 刷新；`#notifyClose` 由「关闭」按钮改为右上角小 × 符号（`.nb-close`，24px）。②**全部驳回（按书粒度，与下架整本一致）**：`features.sql` 新增 `reject_book_pending(p_book text, p_reason text default '') returns int`（is_admin 校验，只处理指定书 chapters 中 `approved=false 且非 rejected` 的章节，设 `rejected=true`+理由，给该书作者发一条汇总 `chapter_reject` 通知，返回驳回数）；管理后台每本书头部（下架整本旁）加 `data-rejectall="<bookId>"`「全部驳回」按钮（仅该书 `pendCnt>0` 时显示），`rejectBookPending(bookId)` 用 `uiDialog` 输入统一理由（取消不执行）后调 RPC 并刷新列表/书城/书架。旧的全局 `reject_all_pending` 已废弃删除。
- **待审核列表只含"正在等待审核"章节（2026-12）**：新增 `chAwaitingReview(c) = c.approved===false && !c.rejected`（已驳回章节已处理过，不再算等待审核）。`bookHasPending()`、`#adminPendingCount`、`pendCnt` 徽标统一改用此判断：一本全是已上架/已驳回（无等待审核章）的书自动从待审核 tab 移除、归入已审核 tab（管理员仍可在已审核里查看驳回记录并重新通过）。作者后台 `bookApproval()` 也改用 `chAwaitingReview` 统计待审核数，并新增 `rejected` 统计：全驳回的书显示「N 章已驳回」而非「N 章待审核」；混合时同时显示「X 章待审核」与「Y 章已驳回」，作者仍能看到驳回状态与理由。**已驳回章节同草稿不出现在管理后台**（2026-12 最终定稿，回退「已驳回」tab）：管理后台仅「待审核 / 已审核 / 评论管理」三个 tab；`renderAdmin()` 待审核 tab 只列 `chAwaitingReview`（approved=false 且未驳回）、已审核 tab 只列 `approved !== false`（已上架），**已驳回章节（approved=false && rejected）在两个 tab 都不显示**，书头章数与徽标仅计可见章节；`reviewList()` 审阅翻章序列也排除已驳回章节，且 `rejectChapter()` 驳回后若审阅弹层开着会重建序列并跳到下一章（无章则关闭）。作者端仍显示「已驳回」徽标与理由，作者修改重新提交后作为新待审核章重新出现。折叠状态按 `adminFilter|bookId` 区分、默认展开；「全部驳回」按钮仅待审核 tab 显示。
- **修复启动卡顿/按钮无反应（2026-12）**：根因 `route()` 第 773 行 `if (!BOOKS.length) return;`——公版书已清空，启动时 BOOKS 要等 `sbLoadBooks()` 网络返回才非空，这期间点书城/用户等导航 hash 变了但不切页，看起来卡住（实测慢网络下 30s 无反应、主线程无阻塞）。修复：①去掉该拦截，切页不依赖书库，各 `openBook`/`openContinue`/`openReader` 已自带判空；②boot 加载链由串行 `sbLoadProfile→sbLoadBooks→sbLoadShelf→sbCheckAdmin` 改为 `Promise.all` 并行，缩短首屏数据就绪；③book 就绪后若 hash 指向 `#book/`/`#read/`/`#reader/` 深链则补走一次 `route()`；④老会话补 sid 移到并行发起前。实测慢网络(延迟3s)下点书城 10ms、用户 13ms 立即响应。测试加 `navigation works while BOOKS empty` 断言防回归。
- **Realtime 全表即时同步（2026-12 补齐剩余同类问题）**： publication 现含 6 表（user_sessions/notifications/books/comments/shelf/profiles），`comments` 设 `replica identity full`。前端订阅按身份：管理员 `books` INSERT/UPDATE 全表 + `comments` `*` 全表；普通用户 `books` 本人 UPDATE + `approved=eq.true` UPDATE（书城新书上架）、`comments` `approved=eq.true` `*` + 本人 `user_id` `*`；所有身份 `shelf`/`profiles` 本人 `*`。新增三个防抖刷新入口：`onRealtimeCommentChange`（管理员评论管理 / 书详情页书评 / 阅读器段评气泡 / 评论弹层 / 点赞数）、`onRealtimeShelfChange`（按云端 shelf 权威列表重建本机线上书收藏）、`onRealtimeProfileChange`（重拉资料并重渲染）。`onmessage` 的 books 分支增加 `rec.approved === true` 以支持书城新书上架即时刷新。⚠️ RLS 限制：普通用户收不到"已通过评论被下架(approved true→false)"的 UPDATE（新行不满足 RLS），此类下架需刷新；其余（新待审核评论对管理员、审核通过、点赞、删除、书城新书）均即时。
- **审核结果/通知即时推送 + 评论审核发通知（2026-12）**：修复"审核通过后收不到通知、书籍仍待审核、刷新才更新"。①**评论审核通过后才通知书作者**（用户明确要求，非发表时通知）：移除前端发表段评/书评后的 `notify_new_comment` 调用；`features.sql` 覆盖 `set_comment_approved`——审核通过、评论公开可见后给**书作者**插 `new_comment` 通知（`收到新评论` / 评论者名 + 评论了你的作品；作者自己评自己书不通知；下架不通知）。②**Realtime 订阅扩展**：`features.sql` 把 `notifications`、`books` 加入 `supabase_realtime` publication（幂等 do 块）；前端 `startSessionRealtime` 的 `phx_join` 从 1 个订阅扩为 3 个（`user_sessions` UPDATE 挤下线、`notifications` INSERT 本人、`books` UPDATE 本人 owner_id），`onmessage` 按 `d.table` 分发：通知到→`onRealtimeNotify`（toast 标题 + 200ms 防抖 `loadNotifications()` 刷角标/列表）；书籍到→`onRealtimeBookUpdate`（300ms 防抖 `sbLoadBooks()` + 重渲染作者后台/书架/书城/桌面区 + `loadNotifications()`）。RLS 依据：books 读策略含 `owner_id=auth.uid() or public.is_admin()`、notifications 含 `user_id=auth.uid()`，过滤列有 grant select。**管理员订阅升级**：`isAdmin` 时 books 订阅改为全表 `INSERT`+`UPDATE`（无 owner_id 过滤，RLS 靠 `is_admin()` 放行全部行），收其他作者新发布/更新的章节并即时刷新 `#adminList`；普通用户仍只订本人 `UPDATE`。`sbCheckAdmin()` 判出身份后若 `sessionRealtime.isAdmin !== isAdmin` 则 `stopSessionRealtime()+startSessionRealtime()` 重建订阅；`onmessage` 的 books 分支 `if (isAdmin || rec.owner_id === uid)` 触发 `onRealtimeBookUpdate()`（内含 `cur==='admin' && isAdmin` 时 `renderAdmin()`）。⚠️ 测试环境 WS 连不上 mock 域名会 onclose 重连，Realtime 断言前先 `startSessionRealtime()` 确保订阅对象在。
- **自检优化 1-8（2026-12 修复）**：①**ES5 polyfill**：补 `Object.assign` 与 `Promise.prototype.finally`（老 WebView 缺之会中断全脚本白屏）。②**心跳后台跳过**：`setInterval` 里 `document.hidden` 时 return，节省流量/电量/限流，切回前台由 `visibilitychange` 立即校验兜底。③**401 刷新失败统一清理**：`supaFetch` 401 刷新失败改调 `forceLogoutLocal()` 彻底清 profile/UI（原只清 session，残留已登录视图）。④**Realtime 即时挤下线**：`auth.sql` 把 `user_sessions` 加入 `supabase_realtime` publication + `users read own session` SELECT 策略（`grant select to authenticated`，过滤列 user_id 需 SELECT 权限否则报 invalid column）；前端 `startSessionRealtime`/`stopSessionRealtime` 用原生 WebSocket 发 `phx_join`（payload 带 `access_token` + `postgres_changes` UPDATE 过滤 `user_id=eq.uid`），收到 `new.sid !== 本地 sid` 立即 `onKickedOut()`，Phoenix 25s 心跳保活 + 断线指数退避重连(≤4次)、后台不重连；心跳轮询保留作兜底。`onKickedOut()` 统一被踢处理（清 session/profile/UI、停心跳+Realtime、弹窗防重复）。Supabase 原生 `sessions_single_per_user` 需 Pro 版（402）故用此方案。⑤**搜索改为点按钮执行**：去掉输入实时过滤/防抖跳页（打字即出结果不符合用户预期），改为点「搜索」按钮或回车才执行搜索；本次同步修正了自检 1-8 时的实时搜索实现。⑥**资料缓存清理**：`pruneProfileCache()` 在退出/被挤下线时删所有 `yg-profile-<uid>`，避免多账户头像 data URL 累积占满 localStorage。⑦**两个失效测试套件修复**：`import-test.mjs` 用 `openBookActions`+`#baRemove` 替代已删的 `[data-remove]`；`desk-test.mjs` 用「书城点书→详情页 `#bookShelfBtn`」替代已删的 `[data-add]`，两套恢复绿色（23/28 项）。⑧**schema.sql 注释**：初始化顺序改为六份（含 auth.sql/profiles.sql）。
- **单设备登录真正生效（2026-12 强化）**：原实现只在写操作校验+60 秒节流，只读浏览的旧设备不会被挤下线。改为：`supaFetch` 对所有带鉴权请求（含 GET）调 `verifySingleSession`（5 秒节流），`check_session` 改走 `supaFetch` 复用自动续期/401 处理（`skipSessionCheck` 防递归）；新增 `startSessionHeartbeat`/`stopSessionHeartbeat` 5 秒定时心跳 + `visibilitychange` 切前台立即校验，心跳用 `force=true` 绕过节流；`setSession` 启动心跳、`forceLogoutLocal`/`doLogout`/401 刷新失败停心跳；被挤下线用 `uiDialog` 弹窗「账号已在其他设备登录」并 `sessionKicked` 防重复弹。Supabase 原生 `sessions_single_per_user` 需 Pro 版（免费项目 402），故用前端心跳方案。测试 mock GET 校验、心跳自动校验、被踢强制登出+停心跳+弹窗。
- **昵称/头像按账户绑定（2026-12 新增）**：修复"同一账户不同浏览器昵称头像不一致"。原来 nick/avatar 只存 localStorage（`yg-nick`/`yg-avatar`，设备本地），改为云端 `profiles` 表（user_id 主键，nick/avatar text，RLS 所有人可读、本人可增删改为自己）。新增内存 `profile={nick,avatar}`，`displayName()`/`myAvatar()` 改读它；`sbLoadProfile()` 在登录/注册/boot 时从云端加载（网络失败降级读按 uid 缓存 `yg-profile-<uid>`，旧版本机 nick/avatar 首次登录自动迁移后清除旧键）；`sbSaveProfile()` 改昵称/头像时写云端+按 uid 缓存（不再写旧全局键，避免多账户串味）；退出/被挤下线清空 profile。跨浏览器：新设备登录后从云端恢复昵称头像；切换账户各自加载不串。测试 mock profiles GET/POST 并断言跨浏览器恢复 + 多账户隔离。
- **书城精简/通知改造（2026-12）**：①**书城去分类标签**：删除 `#catChips`（手机）和桌面侧栏分类浏览（`renderCityCats` 整个删除），`renderCity()` 移除 cityCat 过滤、只显示 USER_BOOKS。②**搜索按钮**：书城搜索框旁 `#searchClear` 文案从"清除"改"搜索"，点击（或回车）才执行搜索；输入不即时过滤（用户明确要求点搜索才出结果）；桌面 `#deskSearch` 点搜索/回车才跳书城并搜索。③**通知改造**：删除"全部已读"按钮；已读规则见「通知展示优化」条（打开即已读、视觉高亮保留一次，早期折叠/延迟标已读均已废弃）；已读通知显示"X 天后删除"倒计时(read_at+30天)；`loadNotifications()` 每次先调 `cleanup_old_notifications` 清理 30 天前已读。④**点赞通知**：`toggle_comment_like` RPC 点赞时给评论作者插 `comment_like` 类型通知(不通知自己)。⑤**段评审核带原文**：管理后台评论管理里段评项取 `book.chapters[].body.split('\n')[para]` 显示"原文：…"(`.cmt-original`)。数据库改动在 `supabase/features.sql`（notifications 加 read_at、mark_notification_read/mark_all_notifications_read/cleanup_old_notifications RPC、点赞通知）。⚠️ 审核类通知(chapter_on/book_on/off)仍不跳转书籍。
- **章节驳回（2026-12）**：管理后台待审核章节在「通过」旁新增「驳回」按钮（`data-reject`），审阅弹层也加 `#revReject`；点驳回弹 `prompt` 填理由（可空）→ RPC `reject_chapter(p_book,p_ch,p_reason)` 设 `approved=false, rejected=true, reject_reason`，通知作者 `chapter_reject`「审核未通过」(不跳转书籍)。`set_chapter_approved` 通过时用 `(chs -> i) - 'rejected' - 'reject_reason'` 清除驳回标记（⚠️ 必须给 `chs -> i` 加括号，否则 `-` 优先级高于 `->` 报 22P02）。徽标 `.adm-badge.reject`（红色"已驳回"）+ 理由显示，管理后台/审阅弹层/作者后台章节列表三处同步。作者改内容重新发布时 entry 新建不含 rejected → 自动清除驳回标记重新待审核。⚠️ `bookHasPending` 用 `approved===false`，驳回章仍计入待审核数。
- **自检优化 3-7（2026-12）**：③**存储保护**：`store.put` 捕获 `QuotaExceededError` 等写入异常，toast 提示"本机存储空间已满，请删除部分本地导入的小说或换张更小的头像"，返回 false 不崩溃。④**通知 30 天清理**：`loadNotifications()` 先调 `cleanup_old_notifications`，在 boot/登录/注册/打开通知四处触发（pg_cron 未启用，按登录触发已够用）。⑤**应用内弹窗**：统一组件 `#uiToast` + `#uiDialogMask/#uiDialog`（`toast()` 轻提示2.6s；`uiConfirm()`/`uiPrompt()` 返回 Promise，"确定/取消"，点遮罩=取消，Enter 提交），全站 63 处 `alert`→`toast`、9 处 `confirm`→`await uiConfirm`、1 处 `prompt`→`await uiPrompt`（`#rpRemoveShelf` 的 onclick 改 async）；测试同步覆盖 `window.uiConfirm`/`window.uiPrompt`。⑥**清理**：删 `tools/dbg.mjs`；修正 config.js 注释、`schema.sql` 去掉宽松读策略（只建表，读策略由 admin.sql 建立并加"四份SQL都要执行"警示）、HANDOVER 过时待办。⑦**老浏览器 CSS**：`min()`/`max()`/`clamp()` 全改为 `宽度+max-width` 传统写法，无 `inset` 残留（flex gap 因目标内核已支持且改动风险高暂留）。
- **文件导入（本地书，只给自己看）**：书架页或作者后台可上传 TXT / EPUB，浏览器里自动识别章节（第X章/回/节/卷/部、Chapter N、数字标题；EPUB 按 spine 切章），先预览（书名/简介/标签/章节列表可改）再「加入我的书架」；识别不到章节则整本当一章。书存本机 localStorage `yg-localbooks`（id 前缀 `local-`），**不进 Supabase、不进书城、只本机能读**；移出书架时一并删除本地书。文件不上传服务器，纯前端处理（EPUB 用本地 JSZip 解压）

## 常见坑（都踩过）

1. ES5 兼容：老安卓浏览器不支持 `?.`/`??`（Chrome 80+）、`type="module"`（Chrome 61+），会**整脚本不解析**导致空书架。app.js 保持无 `?.`/`??`/顶层 await/module，用 `val()`/`obj()` 辅助 + polyfill。index.html 有自检：2.5s 后 `window.__APP_OK__` 未置位则显示红字提示。
2. 顶层 await fetch 在微信 WebView 会永久 pending → 公版书改静态同步加载 `novels.js`。
3. 模板字符串里 `list.map(...)` 必须 `).join('')` 收尾。
4. hash 深链接（#reader/...）要在 hashchange 显式路由。
5. 浏览器测试要 `--viewport` + `hasTouch`；playwright-core 是 CJS：`import pkg from ...; const {chromium}=pkg`。
6. Supabase REST：GET/PATCH/DELETE 走 `/rest/v1/books`（`id=eq.<id>`），写要带 `apikey` + `Bearer <access_token>`，加 `Prefer: return=representation` 拿返回体。
7. 公版书同时在静态 novels.js 和 Supabase seed 里 → 前端 `sbLoadBooks()` 必须过滤 `owner_id` 为空的，否则书城重复显示。
8. 生成 novels.js：`node -e "const b=require('./data/novels.json');require('fs').writeFileSync('data/novels.js','window.__NOVELS__ = '+JSON.stringify(b,null,2)+';')"`。
9. 书卡按钮（加入/移出书架）在 `<a class="book">` 内部，用事件委托 + `e.preventDefault()` 阻止触发跳转；`bookCard(b, mode)` mode='shelf'/'city' 区分按钮文案。
10. 从书页/书城返回 `#author` 时 openAuthor 必须重置 `#authorBooks` 显示、`#authorChapters`/`#editor`/`#importView` 隐藏，否则停在旧视图。
11. 文件导入：TXT 章节标题正则 `chapterHeading()` 要求独占行且长度≤40，避免误判正文；EPUB 用 JSZip 读 `META-INF/container.xml`→OPF→spine 顺序，路径相对 OPF 目录（decodeURIComponent）；`setInputFiles` 支持内存 buffer 便于自包含测试。
12. **JWT 过期（已修 2026-12）**：Supabase access_token 默认 1 小时过期，登录必须用 `setSession()` 连 `refresh_token`+`expires_at` 一起存；`supaFetch()` 请求前 token 临近过期(60s)先 `refreshSession()`，遇 401 自动刷新重试一次，刷新失败清 session 提示重登。refresh 请求 `grant_type=refresh_token` 在 URL query 不在 body（mock 判断别写错）。
13. **封面重选**：`<input type=file>` 的 onchange 处理完必须 `e.target.value=''`，否则重复选同一文件不触发 change（用户以为"上传没反应"）。
14. **字号单位**：`style.fontSize` 必须带 `px`（如 `17+'px'`），直接赋数字浏览器忽略、字号调整静默失效。
15. **滑屏切章卡顿/下拉刷新（终极修 2026-12）**：任何"切章时替换整章 DOM"的方案（location.hash→openReader 重建、或 switchChapter 就地 innerHTML 重建）在长章节都会卡顿。**根治用无限滚动**：相邻章预渲染进同一容器，滚动到边界前 `insertAdjacentHTML` 追加/前置章节，从不替换已有正文；当前章从顶部可见 `p` 的父 `.ch-seg[data-ch]` 判定，滚动用 rAF 节流（否则 scroll 事件里频繁查 DOM 也卡）。移动端下拉刷新：body 加 `reading` class + `.sheet` 用 `overscroll-behavior:contain`，touchmove 只在第一章顶部下拉时 `preventDefault`（`{passive:false}`）。prepend 后必须把 `scrollTop` 下移新增高度，否则视觉跳动。
16. **自定义封面在书城不显示（已修 2026-12）**：`cover()`/`coverPickerHtml()` 拼进 HTML `style="..."` 属性时，CSS 里的 `url("data:image/...")` 用**双引号**会提前闭合 style 属性 → data URL 被截断成 `url(`。必须改用**单引号** `url('data:...')`（base64 不含单引号）。注意 `pv.style.cssText` 那种 JS 直接赋值不受影响。测试要验 DOM 里 `.cover` 的 style 含 `data:image/jpeg`，光验数据字段不够。
18. **小米自带浏览器正文空白（2026-12 已修）**：UC 正常但小米自带浏览器（系统 WebView 内核较老）阅读器正文不显示、其他功能正常。根因：阅读器 `.pad`/`.sheet` 用较新的 `inset:0` CSS 简写定位（Chrome 87+ 才支持），老 WebView 不认识 → 容器无法铺满、高度塌陷 → 正文不可见；而章节条/功能卡用传统 `top/left/right/bottom` 所以正常。**修复：全部 `inset:0` 换成 `top:0;right:0;bottom:0;left:0`**（共4处：pad/sheet/panel-mask/rev-mask），并把 `scrollIntoView({block:'start'})` 包一层 `scrollToStart()` 兼容降级（老浏览器只支持 boolean 参数）。⚠️ 教训：面向国内杂牌/系统浏览器，避免用太新的 CSS 属性（inset、gap 等），优先传统写法。
19. **删 DOM 元素必须同步删 JS 绑定（2026-12 审查）**：删掉 `#fontDown/#fontUp/#nightBtn/#readerTitle` 后，app.js 里残留的 `$('#fontDown').onclick=...` 会因 `$()` 返回 null 而**直接抛错、中断整个脚本**（页面全白）。删元素后务必 grep 清理对应 `.onclick`/`.addEventListener`。审查手法：`grep -oE "\$\('#[a-zA-Z0-9_-]+'\)" app.js` 提取所有静态 id，逐个验证 HTML 里是否存在。
20. **书级 approved 与章节级审核脱节（2026-12 修）**：审核改成章节级后，作者后台书列表徽标仍读**书级** `b.approved`（创建时默认 false，章节审核只改 `chapters[].approved` 不改书级字段）→ 章节全通过仍显示"待审核"。**修复：加 `bookApproval(b)` 按章节统计 approved/pending 判断徽标**（全通过=已上架、部分=「X章待审核」、无章节=暂无章节）。书级 approved 只保留作"整本下架"应急，不代表日常审核状态。另：审核通知 `_notify_book_owner` 原本排除作者自己操作，导致管理员=作者本人审核自己书收不到通知——加 `p_notify_self` 参数（审核传 true、新评论传 false），并 `drop function` 旧的5参数版本避免重载歧义。另：创建书弹窗 `#makeBook` 成功后停留 disabled，`openNewBookModal()` 每次打开要重置按钮状态，否则第二次创建点不动。
21. **未登录读者书城为空（2026-12 自检发现并修）**：章节级审核上线后，审核只改 `chapters[].approved`，但 books 的 RLS 读策略仍是 `approved = true or owner_id = auth.uid() or is_admin()`（书级字段），新书书级 `approved` 默认 false 且从不更新 → 匿名(未登录)读取返回 0 本，作者/管理员因 `owner_id=auth.uid()` 能看到所以没暴露。**修复：加 `_sync_book_approved(p_book)` 函数（有任意章 `approved!==false` 则书级 true），在 `set_chapter_approved`/`reject_chapter` 改完 chapters 后调用**；测试 mock 加 `syncApproved()` 同步。⚠️ 管理接口(PAT)无 JWT 上下文时 `auth.uid()` 为空 → `is_admin()` 为 false → 触发器 `guard_book_approved` 会把书级 approved 还原，所以补数据/调 `_sync_book_approved` 必须带 `set local request.jwt.claims = '{"sub":"<管理员uid>","role":"authenticated"}'`；真实前端管理员登录态自带 JWT 无此问题。另：新增弹层 `.cmt-mask`/`.ba-mask` 曾回归用 `inset:0`（小米老 WebView 不支持），已改回四边定位，加新覆盖层时务必避免 `inset`。
22. **GitHub Pages 构建失败导致改动不上线（2026-12）**：推送后线上构建号一直是旧的，查 `GET /repos/{owner}/{repo}/pages/builds` 发现最新提交状态 `errored`（error: "Page build failed."），而更早的提交是 `built`。根因是 Jekyll 构建过程对仓库里某些文件/目录解析失败。**修复：仓库根目录加空文件 `.nojekyll`**，让 Pages 直接静态部署、跳过 Jekyll 处理，加后构建立刻 `built`、线上秒更。⚠️ 教训：推送后必须确认线上构建号真的更新（不能只看 git push 成功）；若卡住先查 Pages builds API 状态，构建失败就加 `.nojekyll`。另：发布报 "Failed to fetch" 是浏览器网络层失败（服务端项目 ACTIVE_HEALTHY、REST 200、触发器正常），常见于跨地区/移动网络/UC 省流量代理——`supaFetch` 加 `fetchWithRetry()`（20s 超时 + 网络错误重试 2 次 + 友好提示）缓解。

## 可做的下一步（按价值排序）

1. ~~填入 Supabase 配置并执行 SQL~~ **已完成**（config.js 已填真实 URL/publishable key；schema.sql + admin.sql + comments.sql + features.sql + auth.sql 均已在 Supabase 执行，含章节审核/管理员权限/点赞/评论审核/通知/账号体系）。auth.sql、profiles.sql 与控制台 Confirm email/Redirect URL 均已于 2026-12-23 上线执行。
2. ~~新书元数据编辑~~ **已完成**：新建书可填简介+标签（逗号分隔，最多6个）；已有书在章节列表点"编辑信息"可改书名/简介/标签/状态，PATCH 校验 owner
3. 写作工具增强：字数统计实时、草稿导出整本（章节排序已完成）
4. 读者侧：书签/批注、最近阅读、字号/行距记忆
5. ~~首页改成发现页~~ **已放弃**（用户已要求删除书城分类标签与公版书，保持简洁书城）
7. ~~邮箱验证流程 / 找回密码 UI~~ **已完成（2026-12）**：Confirm email 验证提示+重发、忘记密码发重置邮件、邮件跳回解析 token 弹改密框；单设备登录（一个账号只在一处登录）；一个邮箱一个账号由 Supabase 天然保证。代码已就绪，**线上需执行 auth.sql 并在控制台开启 Confirm email + 配 Redirect URLs**。待办清单第 1 项的 SQL 序列现为五份（含 auth.sql）。

## 测试

```sh
cd novel-site && python3 -m http.server 5577 &
CHROME=/usr/bin/chromium node tools/smoke.mjs
# 期望：295 项 PASS，errors: none（mock 了 Supabase Auth + REST，无需真实后端）
CHROME=/usr/bin/chromium node tools/import-test.mjs
# 期望：23 项 PASS，errors: none（TXT/EPUB 导入分章→预览→加入书架，长按选项卡移出，不发布，自包含样本）
CHROME=/usr/bin/chromium node tools/desk-test.mjs
# 期望：28 项 PASS，errors: none（手机390/桌面1280视口切换，验证两套布局）
CHROME=/usr/bin/chromium node tools/books-test.mjs
# 期望：10 项 PASS，errors: none（真实书库元信息轻量/按需正文/随机6本/换一批/搜索全部/阅读正文）
```
