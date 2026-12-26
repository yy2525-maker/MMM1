// 手機通知：網頁上開關、存到儲存庫的訂閱資料、service worker 收到後跳通知。推播服務是假的，不連外面
const { chromium } = require('playwright'), fs = require('fs'), path = require('path'), http = require('http'), A = require('assert'), fake = require('./gh.js');
const dir = path.join(__dirname, '..'), out = process.env.SHOTS || '/tmp/jz-shots', mime = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
fs.mkdirSync(out, { recursive: true });
const srv = http.createServer((q, s) => { const f = path.join(dir, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': mime[path.extname(f)] || 'application/octet-stream' }); s.end(fs.readFileSync(f)); });
const G = fake('localhost/MMM1-data'), KEY = 'github_pat_' + 'k'.repeat(30); G.tokens[KEY] = { write: 1 };
const errs = [], files = () => Object.keys(G.files).filter(p => p.startsWith('push/'));
const until = async (f, what) => { const t = Date.now(); for (;;) { if (await f().catch(() => 0)) return; if (Date.now() - t > 15000) throw new Error('等不到 ' + what); await new Promise(x => setTimeout(x, 80)); } };
// 無頭瀏覽器沒有推播服務：訂閱用假的，其他照真的跑
const fakePush = () => {
  let perm = 'default'; Object.defineProperty(Notification, 'permission', { get: () => sessionStorage.perm || perm });
  Notification.requestPermission = async () => { const a = sessionStorage.answer || 'granted'; sessionStorage.perm = a; return a; };
  const make = url => ({ endpoint: url, toJSON: () => ({ endpoint: url, expirationTime: null, keys: { p256dh: 'BPub', auth: 'auth' } }), unsubscribe: async () => { delete localStorage.sub; return true; } });
  PushManager.prototype.subscribe = async function (o) { sessionStorage.opts = JSON.stringify([o.userVisibleOnly, o.applicationServerKey.length]); localStorage.sub = localStorage.sub || 'https://push.example/' + (localStorage.n = +(localStorage.n || 0) + 1); return make(localStorage.sub); };
  PushManager.prototype.getSubscription = async () => localStorage.sub ? make(localStorage.sub) : null;
};
srv.listen(8142, async () => {
  const br = await chromium.launch({ args: ['--no-sandbox'], channel: 'chromium' }); // 預設的無頭版不給通知權限
  const open = async (init, o = {}) => {
    const c = await br.newContext({ timezoneId: 'Asia/Taipei', locale: 'zh-TW', viewport: { width: 320, height: 800 }, ...o }); await G.attach(c); await c.addInitScript(init);
    const p = await c.newPage(); p.on('pageerror', x => errs.push(x.stack)); await p.goto('http://localhost:8142/'); return { c, p };
  };
  const { c, p } = await open(fakePush, { permissions: ['notifications'] }), say = () => p.innerText('#st-push-say'), btn = p.locator('#st-push-on');
  await p.click('#open-set'); A.equal(await say(), '先連接 GitHub'); A.ok(await btn.isHidden()); await p.click('#setd [data-close]');
  await p.click('#alert-today [data-link]'); await p.fill('#ln-key', KEY); await p.click('#ln-go'); await until(async () => G.files['prefs.json'] || (await p.evaluate(() => !!localStorage['jz:key'] && !document.querySelector('#link').open)), '連接');
  await p.click('#open-set'); await until(async () => await btn.isVisible(), '按鈕'); A.equal(await btn.innerText(), '開啟'); A.equal(files().length, 0);
  // 按「不允許」：什麼都不存
  await p.evaluate(() => sessionStorage.answer = 'denied'); await btn.click(); await until(async () => (await say()).includes('擋住'), '擋住'); A.equal(files().length, 0); A.ok(await btn.isHidden());
  await p.evaluate(() => { delete sessionStorage.answer; delete sessionStorage.perm; }); await p.click('#setd [data-close]'); await p.click('#open-set');
  await btn.click(); await until(async () => files().length === 1 && await btn.innerText() === '關閉', '開啟'); A.equal(await say(), '開著');
  const f = files()[0]; A.match(f, /^push\/subs\/\w{8}\.json$/); A.deepEqual(G.json(f), { endpoint: 'https://push.example/1', keys: { p256dh: 'BPub', auth: 'auth' } });
  A.deepEqual(JSON.parse(await p.evaluate(() => sessionStorage.opts)), [true, 65]);
  await btn.scrollIntoViewIfNeeded(); await p.screenshot({ path: out + '/p1-push.png' });
  // 手機換了通知地址：打開網頁時跟著更新，還是同一個檔案
  await p.evaluate(() => localStorage.sub = 'https://push.example/new'); await p.reload(); await until(async () => G.json(f).endpoint.endsWith('/new'), '更新地址'); A.equal(files().length, 1);
  // service worker 收到通知要跳出來
  const cdp = await c.newCDPSession(p); let reg; cdp.on('ServiceWorker.workerRegistrationUpdated', x => reg = x.registrations.find(r => !r.isDeleted)?.registrationId || reg); await cdp.send('ServiceWorker.enable');
  await p.evaluate(() => navigator.serviceWorker.ready); await until(async () => reg, 'sw');
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: 'http://localhost:8142', registrationId: reg, data: JSON.stringify({ title: '午餐還沒記', body: '點一下記帳', tag: 'meal' }) });
  const shown = () => p.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(n => [n.title, n.body]));
  await until(async () => (await shown()).length === 1, '跳通知'); A.deepEqual(await shown(), [['午餐還沒記', '點一下記帳']]);
  // 關掉
  await p.click('#open-set'); await until(async () => await btn.innerText() === '關閉', '還開著'); await btn.click(); await until(async () => files().length === 0 && await btn.innerText() === '開啟', '關閉'); A.ok(await p.evaluate(() => !localStorage.sub && !localStorage['jz:push']));
  // 開著的時候登出，也會關掉
  await btn.click(); await until(async () => files().length === 1, '再開'); await until(async () => (await p.evaluate(() => !JSON.parse(localStorage['jz:q'] || '{}').first)), '同步');
  await p.click('#st-out'); await p.click('#st-out'); await until(async () => files().length === 0 && await p.evaluate(() => !localStorage['jz:key']), '登出');
  // iPhone 的 Safari（還沒加到主畫面）沒有推播功能
  const i = await open(() => { delete window.PushManager; }, { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1', serviceWorkers: 'block' });
  await i.p.click('#alert-today [data-link]'); await i.p.fill('#ln-key', KEY); await i.p.click('#ln-go'); await until(async () => await i.p.evaluate(() => !!localStorage['jz:key'] && !document.querySelector('#link').open), '連接');
  await i.p.click('#open-set'); await until(async () => (await i.p.innerText('#st-push-say')).includes('加到主畫面'), 'iPhone'); A.ok(await i.p.locator('#st-push-on').isHidden());
  await br.close(); srv.close(); console.log('notify ok', errs);
});
