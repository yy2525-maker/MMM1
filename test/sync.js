const { chromium } = require('playwright'), fs = require('fs'), path = require('path'), http = require('http'), A = require('assert'), fake = require('./gh.js');
const dir = require('path').join(__dirname, '..'), out = process.env.SHOTS || '/tmp/jz-shots', PORT = 8130;
fs.mkdirSync(out, { recursive: true });
const mime = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
http.createServer((q, r) => { const f = path.join(dir, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': mime[path.extname(f)] || 'text/plain' }); r.end(fs.readFileSync(f)); }).listen(PORT);
const G = fake('localhost/MMM1-data'), K = n => 'github_pat_' + n + 'x'.repeat(30), only = process.argv[2];
Object.assign(G.tokens, { [K('A')]: { write: 1 }, [K('B')]: { write: 1 }, [K('RO')]: {}, [K('WIDE')]: { write: 1, more: ['localhost/secret'] }, [K('NONE')]: { none: 1 } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, what, ms = 12000) => { const t = Date.now(); for (;;) { let v; try { v = await f(); } catch (e) { v = 0; } if (v) return v; if (Date.now() - t > ms) throw new Error('等不到：' + what); await sleep(60); } };
(async () => {
  const br = await chromium.launch({ args: ['--no-sandbox'] }), errs = [], hosts = new Set();
  const dev = async (o, name) => { const c = await br.newContext({ timezoneId: 'Asia/Taipei', locale: 'zh-TW', deviceScaleFactor: 2, serviceWorkers: 'block', ...o }); await G.attach(c); const p = await c.newPage(); p.on('pageerror', e => errs.push(name + ' ' + e.stack)); p.on('console', m => m.type() === 'error' && !/ERR_|Failed to load/.test(m.text()) && errs.push(name + ' ' + m.text())); p.on('request', r => hosts.add(new URL(r.url()).host)); await p.goto(`http://localhost:${PORT}/`); p.c = c; p.T = s => p.locator(s).innerText(); return p; };
  const say = async (p, t, amt) => { await p.click('[data-tab=today]'); await p.fill('#quick', t); await p.fill('#n-amt', String(amt)); await p.click('#say .solid'); await until(async () => (await p.T('#toast-t')).includes(t), '記下 ' + t); };
  const link = async (p, k) => { await p.fill('#ln-key', k); await p.click('#ln-go'); await until(async () => !(await p.locator('#ln-go').isDisabled().catch(() => false)), '檢查完'); };
  const poke = p => p.evaluate(() => Backend.sync()), names = async () => G.live().map(([, e]) => e.note).sort().join();
  const a = await dev({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, 'A'), step = s => console.log('ok', s);

  await say(a, '蛋餅', 45); await say(a, '便當', 100); await a.screenshot({ path: out + '/s1-local.png' });
  A.match(await a.T('#alert-today'), /只存在這台裝置/); A.equal(G.log.length, 0);
  await a.click('#alert-today [data-link]'); await a.screenshot({ path: out + '/s2-link.png' });
  A.match(await a.getAttribute('#ln-new', 'href'), /^https:\/\/github\.com\/settings\/personal-access-tokens\/new\?name=jizhang-pc-\d{4}-\d{4}&.*target_name=localhost&expires_in=366&contents=write$/);
  for (const [k, re] of [['ghp_abc', /github_pat_ 開頭/], [K('BAD'), /不認得/], [K('NONE'), /看不到 MMM1-data/], [K('WIDE'), /其他私人儲存庫/], [K('RO'), /只能看、不能存/]]) { await link(a, k); A.match(await a.T('#ln-err'), re); A.equal(await a.evaluate(() => localStorage.getItem('jz:key')), null); }
  G.private = false; await link(a, K('A')); A.match(await a.T('#ln-err'), /公開/); await a.screenshot({ path: out + '/s3-linkerr.png' }); G.private = true; A.deepEqual(Object.keys(G.files), []); step('壞金鑰都擋下來，倉庫沒有被動到');
  await link(a, K('A')); await until(() => G.live().length === 2, '兩筆上傳'); A.equal(await names(), '便當,蛋餅'); A.match(await a.T('#toast-t'), /連接好了/); A.ok(G.files['README.md']); await until(async () => !(await a.T('#alert-today')), '提示消失'); step('空倉庫第一次連接，之前記的都上去了');

  const b = await dev({ viewport: { width: 1280, height: 800 } }, 'B');
  await b.click('#open-set'); A.match(await b.T('#st-sync'), /只存在這台裝置/); await b.click('#st-link'); await link(b, K('B')); await until(async () => (await b.T('#today-list')).includes('蛋餅'), 'B 看到 A 的'); step('第二台連接後看到第一台的紀錄');
  await Promise.all([say(a, '手機咖啡', 60), say(b, '電腦紅茶', 30)]); await until(() => G.live().length === 4, '同時記'); await poke(a); await poke(b); await until(async () => (await a.T('#today-list')).includes('電腦紅茶') && (await b.T('#today-list')).includes('手機咖啡'), '互相看到'); step('兩台同時記，兩筆都在');

  a.c.__offline = true; await say(a, '斷網飯糰', 35); await say(a, '斷網豆漿', 25); await until(async () => (await a.T('#alert-today')).includes('2 筆先存在這台裝置'), '離線提示'); await a.screenshot({ path: out + '/s4-offline.png' }); A.equal(G.live().length, 4);
  await a.reload(); await until(async () => (await a.T('#today-list')).includes('斷網豆漿'), '重開還在'); await say(b, '電腦麵包', 40); await until(() => G.live().length === 5, 'B 照常'); a.c.__offline = false; await poke(a); await until(() => G.live().length === 7, '補上傳'); A.match(await a.T('#today-list'), /電腦麵包/); step('斷網記的重開還在，連上後補傳，沒有蓋掉別台的');

  const row = p => p.locator('#today-list .row', { hasText: '便當' }); await row(a).click(); await a.fill('#f-amt', '120'); await a.click('#f-save'); await until(() => G.live().some(([, e]) => e.note === '便當' && e.amt === 120), '改金額'); await poke(b); await until(async () => (await b.T('#today-list')).includes('$120'), 'B 看到改'); await row(b).click(); await b.click('#f-del'); await until(() => G.live().length === 6, '刪除'); await poke(a); await until(async () => !(await a.T('#today-list')).includes('便當'), 'A 看到刪'); step('改和刪都會同步');
  await b.click('#toast-b').catch(() => { }); await until(() => G.live().length === 7, '復原'); await poke(a); await until(async () => (await a.T('#today-list')).includes('便當'), 'A 看到復原'); step('復原也會同步');

  G.lag = 4000; for (let i = 0; i < 3; i++) { await say(a, '快' + i, 10 + i); await sleep(500); await poke(a); A.match(await a.T('#today-list'), new RegExp('快' + i)); } await until(() => G.live().length === 10, '連續三筆', 25000); await poke(a); A.match(await a.T('#today-list'), /快0/); G.lag = 0; await sleep(4100); await poke(b); await until(async () => (await b.T('#today-list')).includes('快2'), 'B 看到'); step('GitHub 清單慢半拍時，畫面不會倒退');

  delete G.tokens[K('A')]; await say(a, '失效後的', 50); await until(async () => (await a.T('#alert-today')).includes('金鑰失效'), '失效提示'); await a.screenshot({ path: out + '/s5-expired.png' }); G.tokens[K('A2')] = { write: 1 }; await a.click('#alert-today [data-link]'); await link(a, K('A2')); await until(() => G.live().length === 11, '換金鑰後補傳'); step('金鑰失效期間記的，換一把後補傳');

  await b.click('[data-tab=today]'); await b.click('#open-set'); await b.fill('#st-total', '20000'); await b.click('#setd [data-close]'); await until(() => G.files['prefs.json'] && G.json('prefs.json').budget?.total === 20000, '預算上傳'); await poke(a); await until(async () => (await a.T('#budget')).includes('還能花'), 'A 看到預算'); A.deepEqual(G.json('prefs.json').cats, []); step('預算同步');

  G.private = false; const n0 = G.commits; await a.reload(); await until(async () => (await a.T('#alert-today')).includes('公開'), '公開警告'); await say(a, '不可上傳', 5); await sleep(1500); A.equal(G.commits, n0); G.private = true; await a.click('#alert-today [data-sync]'); await until(() => G.live().length === 12, '改回私人後補傳'); step('倉庫變公開就停止上傳');
  const mp = Object.keys(G.files).find(p => p.startsWith('months/')), good = G.blobs[G.files[mp]]; G.set(mp, good.slice(0, 40)); const n1 = G.commits; await say(a, '壞檔時', 6); await until(async () => (await a.T('#alert-today')).includes('讀不懂'), '壞檔提示'); await sleep(1200); A.equal(G.commits, n1); G.set(mp, good); await a.click('#alert-today [data-sync]'); await until(() => G.live().length === 13, '修好後補傳'); step('檔案壞掉時不會蓋過去');

  // 新裝置先單機用過（含每月固定、預算），再連上去
  const c = await dev({ viewport: { width: 320, height: 600 } }, 'C'); await c.evaluate(() => { const id = 'fx-rent-2026-12'; localStorage.setItem('jz:m:2026-12', JSON.stringify({ [id]: { d: '2026-12-05', t: '', amt: 1, cat: 'home', place: '', note: '本機', inv: '', items: '', ok: [], b: '', fx: 'rent', c: 1, x: 0 }, only: { d: '2026-12-06', t: '', amt: 2, cat: 'other', place: '', note: '只有本機', inv: '', items: '', ok: [], b: '', fx: '', c: 1, x: 0 } })); localStorage.setItem('jz:prefs', JSON.stringify({ cats: [{ id: 'cpet', name: '寵物' }], budget: { total: 1, by: [] } })); });
  const jm = G.json(mp); jm.e['fx-rent-2026-12'] = { ...Object.values(jm.e)[0], note: '倉庫的', amt: 9000, d: '2026-12-05', x: 0 }; G.set(mp, JSON.stringify(jm)); await c.reload(); await c.click('#alert-today [data-link]'); await c.screenshot({ path: out + '/s6-link320.png' }); await link(c, K('B')); await until(() => G.live().some(([, e]) => e.note === '只有本機') && G.json('prefs.json').cats.length === 1, 'C 併進去');
  A.equal(G.json(mp).e['fx-rent-2026-12'].amt, 9000); A.equal(G.json('prefs.json').budget.total, 20000); step('先單機用過再連接：補上缺的，不蓋掉倉庫的');
  await c.click('#open-set'); await c.screenshot({ path: out + '/s7-set320.png' }); A.ok(await c.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await c.click('#st-out'); await c.click('#st-out'); await until(async () => (await c.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('jz:')).length)) === 0, '登出清空'); A.ok(G.live().length > 10); step('登出只清這台裝置');

  const dump = JSON.stringify(G.blobs) + G.log.map(l => l.body || '').join(''); A.ok(!dump.includes('github_pat_')); step('金鑰沒有寫進倉庫'); console.log('連線過的網站', [...hosts].join(' '), 'commits', G.commits); A.ok(errs.length === 0, errs.join('\n'));
  console.log('done'); process.exit(0);
})().catch(e => { console.error(String(e.stack).slice(0, 1500)); process.exit(1); });
