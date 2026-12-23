// 自动版本号：按文件内容 hash 给静态资源打 ?v=，并在页面写入构建号。
// 用法：node tools/version.mjs
// 效果：文件改了 → hash 变 → 浏览器强制拉新；文件没改 → hash 不变 → 继续用缓存。
// 以后每次改完前端代码、部署前跑一次即可，不用手动改版本号、不用清浏览器缓存。
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(new URL('../index.html', import.meta.url)));
const htmlPath = path.join(root, 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');

// 需要打版本号的静态资源（相对站点根目录）
const assets = [
  'vendor/jszip.min.js',
  'config.js',
  'data/novels.js',
  'app.js',
];

const hashOf = (p) => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, p))).digest('hex').slice(0, 10);
const hashes = {};
for (const a of assets) {
  hashes[a] = hashOf(a);
  // 替换 src="路径?v=任意" 为 src="路径?v=<hash>"
  const escaped = a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(src="${escaped}\\?v=)[^"]*(")`, 'g');
  html = html.replace(re, `$1${hashes[a]}$2`);
}

// 构建号：时间 + 全部 hash 的短摘要
// 摘要由内容决定；时间戳只在内容变化时更新，文件没改则完全幂等（不产生无意义 diff）。
// 关键：把 index.html 自身内容也纳入摘要（去掉 buildVer 行避免循环），
// 否则只改 index.html 的 CSS/脚本时构建号不变，会导致"自动版本检测"误判为无新版、用户看不到改动。
const htmlCore = html.replace(/<div class="buildver"[^>]*id="buildVer"[^>]*>[\s\S]*?<\/div>/, '<div class="buildver" id="buildVer"></div>');
const htmlHash = crypto.createHash('sha256').update(htmlCore).digest('hex').slice(0, 10);
hashes['__index__'] = htmlHash;
const combined = crypto.createHash('sha256').update(Object.values(hashes).join('')).digest('hex').slice(0, 8);
const existing = html.match(/id="buildVer"[^>]*>版本\s*([\d.]+-[a-f0-9]+)</);
let stamp;
if (existing && existing[1].endsWith('-' + combined)) {
  stamp = existing[1].slice(0, existing[1].lastIndexOf('-') + 1); // 复用旧时间戳
} else {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.${pad(now.getHours())}${pad(now.getMinutes())}-`;
}
const build = `${stamp}${combined}`;

// 写入页面底部版本号（替换占位或插入）
const verHtml = `<div class="buildver" id="buildVer">版本 ${build}</div>`;
if (/<div class="buildver"[^>]*id="buildVer"[^>]*>[\s\S]*?<\/div>/.test(html)) {
  html = html.replace(/<div class="buildver"[^>]*id="buildVer"[^>]*>[\s\S]*?<\/div>/, verHtml);
} else {
  html = html.replace('</div>\n\n<script src="vendor/', '</div>\n' + verHtml + '\n\n<script src="vendor/');
}

fs.writeFileSync(htmlPath, html, 'utf8');
// 轻量版本文件：自动版本检测只拉这一个几十字节的文件，不再拉整页 HTML
fs.writeFileSync(path.join(root, 'version.txt'), build, 'utf8');
console.log('版本号已更新：');
for (const [a, h] of Object.entries(hashes)) if (a !== '__index__') console.log(`  ${a} -> ?v=${h}`);
console.log(`  index.html 内容hash：${htmlHash}`);
console.log(`构建号：${build}`);
