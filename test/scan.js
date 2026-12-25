// 掃描發票（照片和模擬相機）、幫別人付。test/fixtures/ 裡的發票是編出來的
const { chromium } = require('playwright'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), A = require('assert'), L = require('../logic.js');
const dir = path.join(__dirname, '..'), out = process.env.SHOTS || '/tmp/jz-shots', mime = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
fs.mkdirSync(out, { recursive: true });

// ---- 解讀 QR Code 內容 ----
const B = s => new Uint8Array(Buffer.from(s)), head = (inv, date, amt) => inv + date + '1234' + '00000000' + amt.toString(16).padStart(8, '0') + '00000000' + '99999999' + 'ABCDEFGHIJKLMNOPQRSTUV==';
let r = L.parseQr([B(head('AB12345678', '1151225', 230) + ':**********:2:3:1:便當:1:150:紅茶:2:25'), B('**:滷蛋:2:15')]);
A.deepEqual(r, { inv: 'AB12345678', d: '2026-12-25', amt: 230, seller: '99999999', items: [{ n: '便當', a: 150 }, { n: '紅茶', a: 50 }, { n: '滷蛋', a: 30 }], count: 3 });
A.equal(L.parseQr([B('**:滷蛋:2:15'), B(head('AB12345678', '1151225', 230) + ':**********:1:1:1:便當:1:150:')]).items.length, 2);
A.deepEqual(L.parseQr([B(head('AB12345678', '1151225', 60) + ':**********:1:1:2:' + Buffer.from('奶茶').toString('base64') + ':2:30')]).items, [{ n: '奶茶', a: 60 }]);
A.deepEqual(L.parseQr([B(head('AB12345678', '1151225', 60) + ':**********:1:1:2:' + Buffer.from('奶茶:2:30').toString('base64'))]).items, [{ n: '奶茶', a: 60 }]);
for (const bad of ['https://example.com', '**:滷蛋:2:15', head('AB12345678', '1151399', 1), '']) A.equal(L.parseQr([B(bad)]), null);
// 幫別人付不算我的花費
A.equal(L.mine({ amt: 600, other: 400 }), 200); A.equal(L.mine({ amt: 100 }), 100); A.equal(L.mine({ amt: 100, other: 500 }), 0);
const st = L.stats([{ d: '2026-12-25', cat: 'lunch', amt: 600, other: 400 }, { d: '2026-12-25', cat: 'dinner', amt: 90, other: 90 }], 'month', 0, '2026-12-25');
A.deepEqual([st.sum, st.byDay['2026-12-25'], st.cats.length], [200, 200, 1]);
A.equal(L.budget({ total: 1000 }, [{ d: '2026-12-25', cat: 'lunch', amt: 600, other: 400 }], [], '2026-12-25').total.left, 800);

http.createServer((q, s) => { const f = path.join(dir, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': mime[path.extname(f)] || 'text/plain' }); s.end(fs.readFileSync(f)); }).listen(8137);
const NOW = new Date('2026-12-25T15:30:00+08:00'), URL_ = 'http://localhost:8137/', errs = [];
const open = async (br, o = {}) => { const c = await br.newContext({ timezoneId: 'Asia/Taipei', locale: 'zh-TW', deviceScaleFactor: 2, serviceWorkers: 'block', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, ...o }), p = await c.newPage(); p.on('pageerror', x => errs.push(x.stack)); p.on('console', m => m.type() === 'error' && errs.push(m.text())); await p.clock.setFixedTime(NOW); await p.goto(URL_); return p; };
const ents = p => p.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('jz:m:')).flatMap(k => Object.values(JSON.parse(localStorage[k]))).filter(e => !e.x));
const until = async (f, what) => { const t = Date.now(); for (;;) { if (await f().catch(() => 0)) return; if (Date.now() - t > 20000) throw new Error('等不到 ' + what); await new Promise(x => setTimeout(x, 80)); } };

// 模擬相機：把發票圖片做成影片
async function video(br, png) {
  const p = await br.newPage(); await p.goto('about:blank');
  const px = await p.evaluate(async src => { const i = new Image(); i.src = src; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); const d = g.getImageData(0, 0, i.width, i.height).data; const y = []; for (let k = 0; k < d.length; k += 4) y.push(Math.round(.299 * d[k] + .587 * d[k + 1] + .114 * d[k + 2])); return { w: i.width, h: i.height, y }; }, 'data:image/png;base64,' + fs.readFileSync(png).toString('base64'));
  await p.close();
  const f = path.join(os.tmpdir(), 'jz-cam.y4m'), frame = Buffer.concat([Buffer.from('FRAME\n'), Buffer.from(px.y), Buffer.alloc(px.w * px.h / 2, 128)]);
  fs.writeFileSync(f, Buffer.concat([Buffer.from(`YUV4MPEG2 W${px.w} H${px.h} F10:1 Ip A1:1 C420jpeg\n`), ...Array(5).fill(frame)])); return f;
}

(async () => {
  const br = await chromium.launch({ args: ['--no-sandbox'] }), p = await open(br), fx = n => path.join(__dirname, 'fixtures', n);
  await p.click('[data-tab=import]'); A.match(await p.innerText('#v-import'), /掃描發票/); await p.screenshot({ path: out + '/s1-scan.png' });
  // 照片
  await p.setInputFiles('#shot', fx('utf8.png')); await until(() => p.locator('#sheet').evaluate(x => x.open), '照片讀到');
  A.equal(await p.inputValue('#f-amt'), '230'); A.equal(await p.inputValue('#f-date'), '2026-12-25'); A.equal(await p.inputValue('#f-note'), '便當、紅茶、滷蛋'); A.match(await p.innerText('#f-inv'), /AB12345678[\s\S]*紅茶 \$50/); A.equal(await p.inputValue('#f-place'), '');
  await p.screenshot({ path: out + '/s2-sheet.png' }); await p.fill('#f-place', '巷口便當'); await p.click('#f-cats label:has-text("午餐")'); await p.click('#f-save');
  await until(async () => (await ents(p)).length === 1, '存好'); let [e] = await ents(p); A.deepEqual([e.inv, e.seller, e.amt, e.place, e.cat], ['AB12345678', '99999999', 230, '巷口便當', 'lunch']); A.match(e.items, /滷蛋 \$30/); A.match(await p.innerText('#scan-say'), /下一張/);
  // 同一張再掃：不會記兩次
  await p.setInputFiles('#shot', fx('utf8.png')); await until(() => p.locator('#sheet').evaluate(x => x.open), '重複'); A.match(await p.innerText('#sh-title'), /修改/); A.match(await p.innerText('#scan-say'), /已經記過了/); await p.click('#sheet [data-close]'); A.equal((await ents(p)).length, 1);
  // Big5 的發票，同一家店自動帶出店名；和手動記的很像會提醒
  await p.click('[data-tab=today]'); await p.fill('#quick', '蛋餅'); await p.fill('#n-amt', '85'); await p.click('#say .solid'); await until(async () => (await ents(p)).length === 2, '手動');
  await p.click('[data-tab=import]'); await p.setInputFiles('#shot', fx('big5.png')); await until(() => p.locator('#sheet').evaluate(x => x.open), 'big5');
  A.equal(await p.inputValue('#f-note'), '蛋餅'); A.equal(await p.inputValue('#f-place'), '巷口便當'); A.equal(await p.inputValue('#f-date'), '2026-12-24'); A.match(await p.innerText('#f-inv'), /很像/); await p.click('#sheet [data-close]');
  // 不是發票的照片
  const blank = path.join(os.tmpdir(), 'jz-blank.png'); fs.writeFileSync(blank, fs.readFileSync(path.join(dir, 'icons/icon-192.png'))); await p.setInputFiles('#shot', blank); await until(async () => /找不到 QR Code/.test(await p.innerText('#scan-say')), '空白照片');
  // CSV 還在
  await p.click('#csv > summary'); A.ok(await p.locator('#file').count()); await p.screenshot({ path: out + '/s3-csv.png' });

  // ---- 幫別人付 ----
  await p.click('[data-tab=today]'); await p.fill('#quick', '火鍋'); await p.fill('#n-amt', '600'); await p.check('#n-other'); await p.fill('#n-who', '小明'); await p.screenshot({ path: out + '/o1-home.png' }); await p.click('#say .solid');
  await until(async () => (await ents(p)).length === 3, '代墊'); e = (await ents(p)).find(x => x.note === '火鍋'); A.deepEqual([e.other, e.who, e.got], [600, '小明', '']); A.ok(!(await p.isChecked('#n-other')));
  A.equal(await p.innerText('#today-sum'), '$315'); A.match(await p.innerText('#owe-top'), /\$600/); A.match(await p.innerText('#today-list'), /幫小明付・還沒還[\s\S]*我的 \$0/);
  // 改成只幫一部分
  await p.locator('#today-list .row', { hasText: '火鍋' }).click(); A.ok(await p.isChecked('#f-other-on')); A.equal(await p.inputValue('#f-other'), ''); await p.fill('#f-other', '700'); await p.click('#f-save'); A.match(await p.innerText('#toast-t'), /不能比總額多/); await p.fill('#f-other', '400'); await p.screenshot({ path: out + '/o2-sheet.png' }); await p.click('#f-save');
  await until(async () => (await p.innerText('#today-sum')) === '$515', '部分'); A.match(await p.innerText('#owe-top'), /\$400/);
  await p.click('#owe-top button'); A.match(await p.innerText('#owed'), /別人還欠你 \$400（1 人）[\s\S]*小明 欠 \$400[\s\S]*一共幫付過 \$400/); A.match(await p.innerText('#m-inc'), /另外幫別人付 \$400/); await p.screenshot({ path: out + '/o3-owed.png' });
  await p.click('[data-got]'); await until(async () => (await ents(p)).find(x => x.note === '火鍋').got === '2026-12-25', '收到'); A.match(await p.innerText('#owed'), /幫別人付的都收回了/); A.match(await p.innerText('#days'), /幫小明付・已收回/);
  await p.click('#toast-b'); await until(async () => /\$400/.test(await p.innerText('#owed')), '復原');
  // ---- 常用人和按人統整 ----
  await p.click('[data-tab=today]');
  const pay = async (what, amt, who) => { await p.fill('#quick', what); await p.fill('#n-amt', amt); await p.check('#n-other'); if (who === null) await p.click('#n-whos [data-who="小明"]'); else await p.fill('#n-who', who); await p.click('#say .solid'); await until(async () => (await ents(p)).some(x => x.note === what), what); };
  await p.check('#n-other'); A.deepEqual(await p.locator('#n-whos button').allInnerTexts(), ['小明']); await p.uncheck('#n-other'); A.ok(!(await p.locator('#n-whos').isVisible()));
  await pay('珍奶', '60', null); await pay('雞排', '90', '阿華'); A.equal((await ents(p)).find(x => x.note === '珍奶').who, '小明');
  await p.check('#n-other'); A.deepEqual(await p.locator('#n-whos button').allInnerTexts(), ['小明', '阿華']); await p.screenshot({ path: out + '/o4-chips.png' }); await p.uncheck('#n-other');
  await p.click('#owe-top button'); let t = await p.innerText('#owed'); A.match(t, /\$550（2 人）[\s\S]*小明 欠 \$460[\s\S]*阿華 欠 \$90/);
  const xm = p.locator('#owed details.who[data-name="小明"]'); if (!await xm.evaluate(x => x.open)) await xm.locator('summary').click(); A.match(await p.innerText('#owed'), /2 筆都收到了/); A.match(await p.innerText('#owed'), /一共幫付過 \$460/); await p.screenshot({ path: out + '/o5-people.png' });
  await p.click('[data-gotall="小明"]'); await until(async () => (await ents(p)).filter(x => x.who === '小明' && x.got).length === 2, '小明收清'); t = await p.innerText('#owed'); A.match(t, /\$90（1 人）/); A.match(t, /小明\s*都還清了，一共幫付過 \$460/); A.match(await p.innerText('#toast-t'), /收到 小明還的 \$460/);
  await p.click('#toast-b'); await until(async () => /\$550/.test(await p.innerText('#owed')), '復原'); A.ok(await p.locator('#owed details.who[data-name="小明"]').evaluate(x => x.open), '展開的還是展開');
  // 設定：新增、移除常用人
  await p.click('[data-tab=today]'); await p.click('#open-set'); A.match(await p.innerText('#st-people'), /小明\s*還欠 \$460[\s\S]*阿華/);
  await p.fill('#st-who', '媽媽'); await p.click('#st-who-go'); await p.click('[data-unperson="阿華"]'); await p.locator('#st-people').scrollIntoViewIfNeeded(); await p.screenshot({ path: out + '/o6-set.png' });
  A.deepEqual(await p.evaluate(() => JSON.parse(localStorage['jz:prefs']).people), ['小明', '媽媽']); await p.click('#setd [data-close]');
  await pay('滷味', '50', '阿美'); A.deepEqual(await p.evaluate(() => JSON.parse(localStorage['jz:prefs']).people), ['小明', '媽媽', '阿美']);
  A.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  for (const n of ['珍奶', '雞排', '滷味']) { await p.locator('#today-list .row', { has: p.locator('strong', { hasText: new RegExp('^' + n + '$') }) }).click(); await p.click('#f-del'); await until(async () => !(await ents(p)).some(x => x.note === n), '刪' + n); }
  // 分析和匯出
  await p.click('[data-tab=stats]'); A.match(await p.innerText('#notes'), /另外幫別人付了 \$400/); A.equal(await p.innerText('#p-sum'), '$515');
  await p.click('[data-tab=today]'); await p.click('#open-set'); const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#export')]); const csv = fs.readFileSync(await dl.path(), 'utf8'); A.match(csv, /"幫別人付","幫誰","收回日期"/); A.match(csv, /"400","小明",""/);
  await br.close();

  // ---- 相機 ----
  const cam = await chromium.launch({ args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const y4m = await video(cam, fx('utf8.png')); await cam.close();
  const br2 = await chromium.launch({ args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + y4m] }), q = await open(br2, { permissions: ['camera'] });
  await q.click('[data-tab=import]'); await q.click('#cam-go'); await until(() => q.locator('#sheet').evaluate(x => x.open), '相機讀到'); A.equal(await q.inputValue('#f-amt'), '230'); A.equal(await q.inputValue('#f-note'), '便當、紅茶、滷蛋'); A.ok(await q.evaluate(() => document.getElementById('cam').hidden && !document.getElementById('cam-v').srcObject));
  await br2.close();
  // 相機沒開放
  const br3 = await chromium.launch({ args: ['--no-sandbox'] }), n = await open(br3, { viewport: { width: 320, height: 640 }, colorScheme: 'dark' }); await n.click('[data-tab=import]'); await n.evaluate(() => navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError'))); await n.click('#cam-go'); await until(async () => /相機打不開/.test(await n.innerText('#scan-say')), '沒相機'); A.ok(await n.locator('#cam-go').isVisible()); A.ok(await n.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await n.screenshot({ path: out + '/s4-320.png' });
  await n.click('[data-tab=today]'); await n.check('#n-other'); A.ok(await n.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await br3.close();
  fs.rmSync(y4m); fs.rmSync(blank);
  console.log('scan ok', errs); process.exit(errs.length ? 1 : 0);
})().catch(x => { console.error(String(x.stack).slice(0, 1200), errs.slice(0, 3)); process.exit(1); });
