// 一起生活：發布用打包（esbuild）
//
// 用法（在 tools/ 資料夾）：npm install && node build.mjs
// - js/ui/app.js → assets/app-[雜湊].js（壓縮、分割）；supabase-js、QR code 改用 npm 套件打包，不從外部 CDN 下載
// - css/styles.css → assets/styles-[雜湊].css（自動補上 iPhone Safari 需要的前綴）
// - 更新 index.html 引用的檔名；產生 sw.js（離線用的 Service Worker）
// - assets/ 只保留這次與上一次打包的檔案（讓還開著舊版的手機不會讀不到檔案），更舊的刪掉
import * as esbuild from 'esbuild';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(toolsDir, '..');
const require = createRequire(import.meta.url);
const CDN = /^https:\/\/cdn\.jsdelivr\.net\/npm\/((?:@[^/]+\/)?[^/@]+)@([\d.]+)\/\+esm$/;

const cdnToNpm = {
  name: 'cdn-to-npm',
  setup(b) {
    b.onResolve({ filter: /^https:\/\/cdn\.jsdelivr\.net\// }, async (args) => {
      const m = CDN.exec(args.path);
      if (!m) throw new Error(`看不懂這個外部元件的網址：${args.path}`);
      const [, name, version] = m;
      const pkg = require(`${name}/package.json`);
      if (pkg.version !== version) throw new Error(`${name} 版本不符：程式要 ${version}，tools/ 安裝的是 ${pkg.version}`);
      const r = await b.resolve(name, { kind: args.kind, resolveDir: toolsDir }); // 依 exports 選 ESM 版本
      return r.errors.length ? { errors: r.errors } : { path: r.path };
    });
    // 原始碼的 import 帶有 ?v=版本號（不打包直接執行時用來避開快取），打包時去掉
    b.onResolve({ filter: /\?v=/ }, (args) => ({ path: path.resolve(args.resolveDir, args.path.replace(/\?v=.*$/, '')) }));
  },
};

const outdir = path.join(site, 'assets');
const manifestFile = path.join(toolsDir, 'build-manifest.json');
const last = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : { files: [] };

const result = await esbuild.build({
  entryPoints: { app: path.join(site, 'js/ui/app.js'), styles: path.join(site, 'css/styles.css') },
  bundle: true, splitting: true, format: 'esm', minify: true, charset: 'utf8', legalComments: 'none',
  target: ['safari16', 'chrome100', 'firefox100'],
  outdir, entryNames: '[name]-[hash]', chunkNames: 'chunk-[hash]', metafile: true,
  plugins: [cdnToNpm], logLevel: 'warning',
});
const outputs = Object.entries(result.metafile.outputs).map(([f, o]) => ({ file: path.basename(f), ...o }));
const app = outputs.find((o) => o.entryPoint?.endsWith('js/ui/app.js'));
const css = outputs.find((o) => o.file.startsWith('styles-') && o.file.endsWith('.css'));
const chunks = outputs.filter((o) => o.file.startsWith('chunk-') && o.file.endsWith('.js')).map((o) => o.file);
// 只有按下「在其他裝置登入」才用得到的 QR code：不放進一開始的預載，但照樣存進手機（離線清單）
const lazy = new Set(outputs.filter((o) => Object.keys(o.inputs).some((f) => f.includes('/qrcode-generator/'))).map((o) => o.file));
const preload = chunks.filter((f) => !lazy.has(f));

// index.html：換成這次的檔名；其他 chunk 都先預載（supabase 是動態載入，但雲端模式一打開就要用）
let index = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
const swap = (re, to) => { if (!re.test(index)) throw new Error(`index.html 找不到 ${re}`); index = index.replace(re, to); };
swap(/<link rel="stylesheet" href="assets\/styles-[^"]+\.css">/, `<link rel="stylesheet" href="assets/${css.file}">`);
swap(/(\s*<link rel="modulepreload" href="assets\/[^"]+">)+/, preload.map((f) => `\n  <link rel="modulepreload" href="assets/${f}">`).join(''));
swap(/<script type="module" src="assets\/app-[^"]+\.js"><\/script>/, `<script type="module" src="assets/${app.file}"></script>`);
fs.writeFileSync(path.join(site, 'index.html'), index);

// sw.js：預先存進手機的檔案清單；清單或首頁內容一變，版本號就跟著變
const files = [app.file, css.file, ...chunks];
const precache = ['./', 'manifest.webmanifest', ...fs.readdirSync(path.join(site, 'icons')).map((f) => `icons/${f}`), ...files.map((f) => `assets/${f}`)];
const swTemplate = fs.readFileSync(path.join(toolsDir, 'sw.src.js'), 'utf8');
const version = crypto.createHash('sha256').update(index).update(precache.join('\n')).update(swTemplate).digest('hex').slice(0, 10);
const sw = swTemplate
  .replace(/^\/\/ 這個檔案是範本：.*\n/m, '// 這個檔案由 tools/build.mjs 產生，請勿直接修改（要改請改 tools/sw.src.js）\n')
  .replace("'__VERSION__'", JSON.stringify(version))
  .replace('__PRECACHE__', JSON.stringify(precache))
  .replace("'__APP__'", JSON.stringify(`assets/${app.file}`));
if (/__[A-Z]+__/.test(sw)) throw new Error('sw.js 還有沒填入的欄位');
fs.writeFileSync(path.join(site, 'sw.js'), sw);

// 清掉兩次以前的舊檔
const keep = new Set([...files, ...(last.files || [])]);
for (const f of fs.readdirSync(outdir)) if (!keep.has(f)) { fs.rmSync(path.join(outdir, f)); console.log(`刪除舊檔 assets/${f}`); }
fs.writeFileSync(manifestFile, `${JSON.stringify({ version, files }, null, 2)}\n`);
for (const o of outputs) console.log(`assets/${o.file.padEnd(24)} ${(o.bytes / 1024).toFixed(1).padStart(7)} KB`);
console.log(`sw.js 版本 ${version}`);
