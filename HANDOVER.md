# 养鬼阁 · 交接文档（给 Codex / 任何接手者）

## 这是什么

对标番茄小说的在线小说平台：手机浏览器打开即用，纯静态站（无构建、无依赖、无后端）。
**线上：https://yingbangbang.cn**（GitHub Pages，仓库 tanzhiping/novel-site，main 分支根目录）
书库为 5 部公版经典（阿Q正传/浮生六记/喻世明言/儒林外史/老残游记，Gutenberg 源繁转简）；演示书《别人修仙我养鬼》已删除。
已支持多用户"本地匿名身份"：每人可创建/发布/下架自己的书，公版书只读。权限为演示级（见下）。

## 文件结构

```
novel-site/
├── index.html      # 全部 UI（书架/书页/阅读器/作者后台四个页面，原生 CSS 暗色模式）
├── app.js          # 全部逻辑（ES module，hash 路由：#shelf / #book/:id / #reader/:bookId/:chId / #author）
├── data/novels.json  # 书库数据（唯一需要"发布"才能更新的东西，约 540KB）
└── tools/smoke.mjs  # 无头冒烟测试（25 项，playwright-core + 本机 chromium）
```

## 核心数据格式

- **书库（两份，必须同步）**：`data/novels.json`（规范数据）+ `data/novels.js`（`window.__NOVELS__ = [...]`，页面同步加载用，规避微信 WebView fetch 卡死）。每本书：`{id, title, author, tags[], status, summary, cover: [色1, 色2], owner, ownerName, chapters[]}`，章节 `{id, title, words, draft, body}`。改书库务必两份都更新。
  - `owner`：书主的用户 id。公版书为 `'public'`（所有人可读、普通用户不可改）；用户创建的新书 owner=该用户的 `yg-uid`。
- **身份（本地匿名，演示级）**：`yg-uid` = 浏览器随机 id（`u-xxxx`），`yg-nick` = 笔名。**纯前端、可被有心人伪造**——真正隔离须服务端。
- **草稿**：作者后台写的内容存浏览器 localStorage（key `yg-drafts`），不上服务器。
- **发布流程（已自动化，2026-12）**：作者后台顶部填一次 GitHub token（localStorage key `yg-token`，**只存本机、不进源码**）→ 点"发布"→ 前端用 GitHub Contents API 读 `data/novels.json`(取 sha) → 本地合并 → PUT 提交 → Pages 1–2 分钟上线 → 本机草稿清除。未配 token 时回退下载 `novels-patch.json` 兜底。
  - **统一提交函数 `commitBooks(books, message, fallbackPatch)`**：读 sha → PUT 整份 books 数组。发布章节、新建书、下架书都走它。
  - `mergePatch` / `makeBook` / `unpublishBook` 均校验 `owner === 当前用户`，公版书（`owner='public'`）不会被普通用户改动。
  - token 权限：classic 勾 `repo`，或 fine-grained 给本仓库 Contents 读写。纯前端，无后端/无 Actions/无 token 落库。
- **阅读进度**：localStorage `yg-progress` = `{书id: {chId, para}}`。

## 部署流程

```sh
cd novel-site
git add -A && git commit -m "改了什么" && git push   # Pages 1-2 分钟生效
# 本地预览：python3 -m http.server 5577
# 跑测试：CHROME=/usr/bin/chromium node tools/smoke.mjs（chromium 路径见文末测试节）
```

发布用 token 由每个作者在浏览器后台自行配置（存各自 localStorage，不入库）。域名已绑 novel-site；small-magic 仓库已删。做仓库级改动（如改代码）需一个含 repo 权限的 token，向项目所有者索取。

## 已实现

- 书架（封面渐变、进度百分比、"我的"徽标）、书页（目录、草稿徽标）
- 阅读器：沉浸纸色、点右屏前进/左屏后退、夜间模式、字号、章节切换、顶部进度条、进度记忆
- **书库**：5 部公版经典全文（Gutenberg 繁转简，约 540KB），演示书已删除
- **多用户（本地匿名身份）**：每人独立 uid/笔名，作者后台只列自己的书；可创建书、发布章节、下架整本书，均校验 owner；公版书只读
- **自动发布**：填一次 token（存本机），发布/新建/下架都直接提交到线上；无 token 回退下载 patch。纯前端 Contents API，无后端
- 作者后台：身份卡 + 笔名设置 + token 配置 + 章节列表（线上章可改、草稿改/删）→ 写章 → 存草稿 / 发布 / 下架整本

## 常见坑（都踩过）

1. `app.js` 是 `<script type="module">`——顶层 await fetch 依赖这个
2. 模板字符串里 `list.map(...)` 必须以 `).join('')` 收尾，漏 `)` 报 "missing ) after argument list"
3. hash 深链接（#reader/...）要在 hashchange 里显式路由，别只靠点击流
4. 浏览器测试要 `--viewport` + `hasTouch`，且注意 playwright-core 是 CJS，要用 `import pkg from ...; const {chromium}=pkg`
5. **token 绝不写进源码**：公开仓库提交带 token 的文件会被 GitHub secret scanning 自动撤销；token 只存作者浏览器 localStorage (`yg-token`)
6. UTF-8 内容提交 Contents API 要 `btoa(unescape(encodeURIComponent(json)))`，否则中文乱码；PUT 必须带当前 `sha` 否则 409
7. 自动发布是 async：发布按钮要禁用+文案"发布中…"，成功后才切回章节列表并清本机草稿，失败回退下载 patch
8. 公版文本来自 Gutenberg：先去 `*** START/END OF THE PROJECT GUTENBERG EBOOK ***` 头尾，opencc `t2s` 繁转简（用系统 `/usr/bin/python3`，pyenv 3.11 没装 opencc），按 `第X章/卷/回` 切分，单章截 6000 字控体积
9. 封神演义 Gutenberg 源回目残缺（跳号），已弃用；老残游记源完整
10. 测试身份稳定：用 `page.addInitScript` 预设 `yg-uid/yg-nick/yg-token`，mock API 维护内存 books 状态，连续测创建→发布→下架
11. **线上首屏空书架坑（最终解法）**：微信 WebView 里运行时 `fetch('data/novels.json')` 可能永久 pending，导致空书架且无报错。试过顶层 await→boot 重试→script 版本号都只是缓解。最终解法：**书库改为随页面同步加载的 `data/novels.js`（`window.__NOVELS = [...]`），index.html 在 app.js 前用普通 `<script src>` 引入**，app.js 启动直接读 `window.__NOVELS`，零运行时 fetch。
    - **数据有两份必须同步**：`data/novels.json`（规范数据）与 `data/novels.js`（页面加载用）。`commitBooks()` 会用 Contents API 依次 PUT 两个文件（各取各的 sha）。新增/修改书库时务必两份都更新，否则线上书架不刷新。
    - 生成 novels.js：`node -e "const b=require('./data/novels.json');require('fs').writeFileSync('data/novels.js','window.__NOVELS__ = '+JSON.stringify(b,null,2)+';')"`
    - script 都带版本号 `?v=20261221c` 强制微信刷新缓存。
    - 验证：`waitUntil:'load'` 即可看到 5 本（同步加载，无需等 networkidle）。
12. **老安卓浏览器整脚本不执行坑（真正根因，2026-12）**：用户安卓浏览器打开只见空书架+"新建一本书"（静态 HTML），但没有书、没有"作者"入口——说明 `app.js` 从没执行。原因是浏览器不支持 `?.`/`??`（Chrome 80+）和 `type="module"`（Chrome 61+），解析脚本直接失败。修复：① 全部 `?.`→`&&` 判断、`??`→`val()` 辅助函数、`catch{}`→`catch(e)`；② `<script type="module">` 改普通 `<script>`（app.js 已无顶层 await，可作普通脚本）；③ 加 Array/Object polyfill；④ index.html 内联自检：2.5 秒后若 `window.__APP_OK__` 未设置则显示"脚本未能加载"红字提示。以后改 app.js 务必保持无 `?.`/`??`/顶层 await。

## 可做的下一步（按价值排序）

1. ~~发布流程自动化~~ **已完成**（2026-12）：前端 Contents API 直提
2. ~~书库扩充~~ **已完成**（2026-12）：5 部公版经典全文，演示书已删
3. ~~多用户发布/下架~~ **已完成**（2026-12）：本地匿名身份 + owner 校验（演示级）
4. **真正的权限隔离**（最重要缺口）：当前 uid 纯前端可伪造，任何人填自己 token 都能改整份 novels.json。须上服务端（Cloudflare Workers + KV / Supabase）做身份与存储隔离，每本书独立记录、服务端校验 owner
5. 发布并发保护：Contents API 用 sha 防覆盖，两人同时发布会 409——用户一多必然遇到，须配合上条一起解决
6. 写作工具增强：字数统计实时显示、章节排序、草稿导出整本
7. 读者侧：书签/批注、最近阅读列表、字号/行距记忆
8. 新书元数据编辑：现在新书简介固定"（简介待补）"，Tags 固定"原创"，应可编辑
9. PWA 化（manifest + sw，注意大文件别缓存）
10. 首页改成发现页（分类、榜单感）

## 测试

```sh
cd novel-site && python3 -m http.server 5577 &
CHROME="$(find ~/.cache/ms-playwright -path '*/chrome-linux*/chrome' -type f | head -1)" node tools/smoke.mjs
# 也可用系统 chromium：CHROME=/usr/bin/chromium
# 期望：25 项 PASS，errors: none（含多用户创建/发布/下架流程的 mock 测试）
# 注意：文档旧路径 chromium-1148 已失效，本机是 1248（chrome-linux64/）
```
