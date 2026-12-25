// 離線打開、換新版
const { chromium } = require('playwright'), fs = require('fs'), path = require('path'), http = require('http'), A = require('assert'), { execSync } = require('child_process');
const dir = fs.mkdtempSync('/tmp/pwa-'); execSync(`cp -R ${__dirname}/../. ${dir}/ && cd ${dir} && node stamp.mjs`);
const mime = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
let up = true; http.createServer((q, r) => { if (!up) return r.destroy(); const u = q.url.split('?')[0].replace(/^\/jizhang/, ''), f = path.join(dir, u === '/' ? 'index.html' : u); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': mime[path.extname(f)] || 'text/plain', 'cache-control': 'max-age=600' }); r.end(fs.readFileSync(f)); }).listen(8131);
(async () => {
  const br = await chromium.launch({ args: ['--no-sandbox'] }), c = await br.newContext({ viewport: { width: 390, height: 844 } }), p = await c.newPage(), errs = []; p.on('pageerror', e => errs.push(e.stack)); p.on('console', m => m.type() === 'error' && !/ERR_|Failed to load/.test(m.text()) && errs.push(m.text()));
  const url = 'http://localhost:8131/jizhang/', idle = ms => new Promise(r => setTimeout(r, ms));
  await p.goto(url); await p.waitForFunction(() => navigator.serviceWorker.controller); await p.fill('#quick', '便當'); await p.fill('#n-amt', '100'); await p.click('#say .solid');
  up = false; await p.reload(); await p.waitForSelector('#today-list .row'); A.match(await p.innerText('#today-list'), /便當/); console.log('ok 伺服器關掉也打得開');
  up = true; fs.appendFileSync(dir + '/app.js', '\nself.NEWVER = 1;\n'); execSync('node stamp.mjs', { cwd: dir }); await p.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update())); await p.waitForFunction(() => document.getElementById('toast-t').textContent.includes('新版本') && !document.getElementById('toast').hidden); A.equal(await p.innerText('#toast-b'), '更新'); await p.click('#toast-b'); await p.waitForFunction(() => self.NEWVER === 1); A.match(await p.innerText('#today-list'), /便當/); console.log('ok 有新版會問，按更新就換，紀錄還在', (await p.evaluate(() => caches.keys())).length);
  const m = await p.evaluate(async () => { const x = await (await fetch('manifest.webmanifest')).json(); return Promise.all(x.icons.map(async i => (await fetch(i.src)).status)); }); console.log('icons', m.join(), 'errors', errs); process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(String(e.stack).slice(0, 900)); process.exit(1); });
