# 养鬼阁 · 交接文档（给 Codex / 任何接手者）

## 这是什么

对标番茄小说的个人小说平台：手机浏览器打开即用，纯静态站（无构建、无依赖、无后端）。
**线上：https://yingbangbang.cn**（GitHub Pages，仓库 tanzhiping/novel-site，main 分支根目录）

## 文件结构

```
novel-site/
├── index.html      # 全部 UI（书架/书页/阅读器/作者后台四个页面，原生 CSS 暗色模式）
├── app.js          # 全部逻辑（ES module，hash 路由：#shelf / #book/:id / #reader/:bookId/:chId / #author）
├── data/novels.json  # 书库数据（唯一需要"发布"才能更新的东西）
└── tools/smoke.mjs  # 无头冒烟测试（10 项，playwright-core + 本机 chromium）
```

## 核心数据格式

- **书库**：`data/novels.json` = 书数组。每本书：`{id, title, author, tags[], status, summary, cover: [色1, 色2], chapters[]}`，章节 `{id, title, words, draft, body}`。
- **草稿**：作者后台写的内容存浏览器 localStorage（key `yg-drafts`），不上服务器。
- **发布流程（当前）**：作者后台点"发布"→ 下载 `novels-patch.json`（格式 `{"published": {书id: {章节id: {title, body, words, draft:false}}}}`）→ 发给 AI/Agent → **手动合并进 novels.json** → git push → Pages 自动重建上线。
- **阅读进度**：localStorage `yg-progress` = `{书id: {chId, para}}`。

## 部署流程

```sh
cd novel-site
git add -A && git commit -m "改了什么" && git push   # Pages 1-2 分钟生效
# 本地预览：python3 -m http.server 5577
# 跑测试：CHROME=~/.cache/ms-playwright/chromium-1148/chrome-linux/chrome node tools/smoke.mjs
```

GitHub token 在本机对话历史里（ghp_ntP...，含 repo/pages 权限；small-magic 仓库已删，域名已绑 novel-site）。

## 已实现

- 书架（封面渐变、进度百分比）、书页（目录、草稿徽标）
- 阅读器：沉浸纸色、点右屏前进/左屏后退、夜间模式、字号、章节切换、顶部进度条、进度记忆
- 作者后台：选书 → 章节列表（线上章"看"、草稿"改/删"）→ 写章（标题+正文）→ 存草稿 / 发布（下载 patch）
- 演示书《别人修仙我养鬼》前三章（素材来自工作区网文项目的大纲/设定，正文为演示稿）

## 常见坑（都踩过）

1. `app.js` 是 `<script type="module">`——顶层 await fetch 依赖这个
2. 模板字符串里 `list.map(...)` 必须以 `).join('')` 收尾，漏 `)` 报 "missing ) after argument list"
3. hash 深链接（#reader/...）要在 hashchange 里显式路由，别只靠点击流
4. 浏览器测试要 `--viewport` + `hasTouch`，且注意 playwright-core 是 CJS，要用 `import pkg from ...; const {chromium}=pkg`

## 可做的下一步（按价值排序）

1. **发布流程自动化**：patch 文件直接 POST 到一个免费端点（如 GitHub Actions + 一个小 workflow 自动合并 push），作者后台发布即上线，不用经过人
2. 书库扩充：从 `别人修仙我养鬼` 工作区真实大纲/细纲导入更多章节
3. 写作工具增强：字数统计实时显示、章节排序、草稿导出整本
4. 读者侧：书签/批注、最近阅读列表、字号/行距记忆
5. 新书创建落盘（现在只 alert 演示）
6. PWA 化（manifest + sw，参照之前 small-magic 的做法，注意大文件别缓存）
7. 首页改成发现页（分类、榜单感）

## 测试

```sh
cd novel-site && python3 -m http.server 5577 &
CHROME="$HOME/.cache/ms-playwright/chromium-1148/chrome-linux/chrome" node tools/smoke.mjs
# 期望：10 项 PASS，errors: none
```
