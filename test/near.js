// 定位選店家、欠款提醒設定。位置和店家都是假的，不連外面
const { chromium } = require('playwright'), fs = require('fs'), path = require('path'), http = require('http'), A = require('assert'), L = require('../logic.js');
const dir = path.join(__dirname, '..'), out = process.env.SHOTS || '/tmp/jz-shots', mime = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8' };
fs.mkdirSync(out, { recursive: true });

const HERE = { la: 25.033, lo: 121.5654 }, at = (name, north, value) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [HERE.lo, HERE.la + north / 111195] }, properties: { name, osm_value: value } });
const JSON_ = { features: [at('阿川牛肉麵', 60, 'restaurant'), at('清心福全', 20, 'cafe'), at('7-ELEVEN 測試門市', 40, 'convenience'), at('清心福全', 90, 'cafe'), at('很遠的店', 800, 'restaurant'), at('', 5, 'bench'), at('<b>怪店</b>', 120, 'clothes')] };
// ---- 算法 ----
A.equal(L.meters(HERE, { la: HERE.la + 100 / 111195, lo: HERE.lo }), 100);
A.deepEqual(L.places(JSON_, HERE).map(s => [s.n, s.m, s.cat]), [['清心福全', 20, 'drink'], ['7-ELEVEN 測試門市', 40, ''], ['阿川牛肉麵', 60, 'food'], ['<b>怪店</b>', 120, 'shop']]);
A.deepEqual(L.places(null, HERE), []);
A.deepEqual(L.nearMine([{ n: '遠', la: HERE.la + .01, lo: HERE.lo }, { n: '近', la: HERE.la, lo: HERE.lo, cat: 'lunch' }], HERE).map(g => g.n), ['近']);
const owe = [{ d: '2026-12-10', amt: 100, other: 100, who: '小明' }, { d: '2026-12-24', amt: 50, other: 50, who: '小明' }, { d: '2026-12-20', amt: 80, other: 80, who: '阿華' }, { d: '2026-12-01', amt: 70, other: 70, who: '小美', got: '2026-12-02' }];
A.deepEqual(L.overdue(owe, {}, '2026-12-25'), [{ who: '小明', amt: 150, days: 15 }]);
A.deepEqual(L.overdue(owe, { owe: { days: 3 } }, '2026-12-25').map(p => p.who), ['小明', '阿華']);
A.deepEqual(L.overdue(owe, { owe: { on: false } }, '2026-12-25'), []);
A.deepEqual(L.oweRule({ owe: { days: 999 } }), { on: true, days: 7 });

http.createServer((q, s) => { const f = path.join(dir, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': mime[path.extname(f)] || 'text/plain' }); s.end(fs.readFileSync(f)); }).listen(8141);
const errs = [], asked = [];
const until = async (f, what) => { const t = Date.now(); for (;;) { if (await f().catch(() => 0)) return; if (Date.now() - t > 15000) throw new Error('等不到 ' + what); await new Promise(x => setTimeout(x, 80)); } };

(async () => {
  const br = await chromium.launch({ args: ['--no-sandbox'] });
  let fail = false, down = false;
  const OSM = { elements: JSON_.features.map((f, i) => ({ type: i % 2 ? 'way' : 'node', tags: { name: f.properties.name, [f.properties.osm_value === 'clothes' || f.properties.osm_value === 'convenience' ? 'shop' : 'amenity']: f.properties.osm_value }, ...(i % 2 ? { center: { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] } } : { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }) })) };
  const open = async (o = {}) => {
    const c = await br.newContext({ timezoneId: 'Asia/Taipei', locale: 'zh-TW', deviceScaleFactor: 2, serviceWorkers: 'block', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['geolocation'], geolocation: { latitude: HERE.la, longitude: HERE.lo }, ...o });
    const answer = body => ({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(body) });
    await c.route('https://overpass.private.coffee/**', r => { asked.push(r.request()); return fail || down ? r.fulfill({ status: 504, headers: { 'access-control-allow-origin': '*' }, body: 'busy' }) : r.fulfill(answer(OSM)); });
    await c.route('https://photon.komoot.io/**', r => { asked.push(r.request()); return fail ? r.abort() : r.fulfill(answer(JSON_)); });
    const p = await c.newPage(); p.on('pageerror', x => errs.push(x.stack)); p.on('console', m => m.type() === 'error' && !/ERR_|Failed to load/.test(m.text()) && errs.push(m.text())); await p.clock.setFixedTime(new Date('2026-12-25T12:30:00+08:00')); await p.goto('http://localhost:8141/'); return p;
  };
  const p = await open(), ents = () => p.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('jz:m:')).flatMap(k => Object.values(JSON.parse(localStorage[k]))).filter(e => !e.x)), prefs = () => p.evaluate(() => JSON.parse(localStorage['jz:prefs'] || '{}'));
  const names = k => p.locator(`#${k}-near-list button`).evaluateAll(l => l.map(b => b.firstChild.textContent));
  A.equal(asked.length, 0, '沒按定位不會查');
  await p.fill('#quick', '中餐'); await p.fill('#n-amt', '180'); await p.click('#n-near'); await until(async () => (await names('f')).length === 4, '店家');
  A.deepEqual(await names('f'), ['清心福全', '7-ELEVEN 測試門市', '阿川牛肉麵', '<b>怪店</b>']); A.equal(await p.locator('#f-near-list b').count(), 0);
  A.equal(asked.length, 1, '第一個查得到就不問第二個'); A.equal(asked[0].method(), 'POST'); const q0 = new URLSearchParams(asked[0].postData()).get('data'); A.ok(q0.includes('(around:150,25.0330,121.5654)[name][shop]') && q0.includes('restaurant|fast_food')); A.match(asked[0].headers().referer || '', /^https?:\/\/[^/]+\/$/, '只帶網站位址');
  await p.screenshot({ path: out + '/n1-near.png' });
  await p.click('#f-near-list button >> nth=0'); A.equal(await p.inputValue('#f-place'), '清心福全'); A.equal(await p.locator('#f-cats :checked').getAttribute('value'), 'drink');
  await p.click('#f-near-list button >> nth=2'); A.equal(await p.locator('#f-cats :checked').getAttribute('value'), 'lunch');
  await p.click('#f-cats label:has-text("其他餐飲")'); await p.click('#f-near-list button >> nth=0'); A.equal(await p.locator('#f-cats :checked').getAttribute('value'), 'food', '自己選的分類不會被換掉');
  await p.click('#f-near-list button >> nth=2'); await p.click('#f-save'); await until(async () => (await ents()).length === 1, '存');
  A.equal((await ents())[0].place, '阿川牛肉麵'); await until(async () => (await prefs()).geo?.length === 1, '記住位置'); let g = (await prefs()).geo[0]; A.deepEqual([g.n, g.cat, g.lo], ['阿川牛肉麵', 'food', 121.5654]); A.ok(Math.abs(g.la - 25.0335) < 1e-6);
  // 清單沒有的店：定位後自己打，下次排最前面
  await p.click('#add'); await p.fill('#f-amt', '90'); await p.click('#f-near'); await until(async () => (await names('f')).length === 4, '第二次'); A.equal((await names('f'))[0], '阿川牛肉麵'); await p.fill('#f-place', '巷口阿婆'); await p.click('#f-save'); await until(async () => (await prefs()).geo.length === 2, '手打的也記');
  // 沒定位就不記位置
  await p.click('#add'); await p.fill('#f-amt', '30'); await p.fill('#f-place', '別家'); await p.click('#f-save'); await until(async () => (await ents()).length === 3, '第三筆'); A.equal((await prefs()).geo.length, 2);
  // 第一個查詢服務壞掉：改問第二個
  down = true; const before = asked.length; await p.click('#add'); await p.click('#f-near'); await until(async () => (await names('f')).includes('清心福全'), '備用'); const u = new URL(asked[before + 1].url()); A.deepEqual([u.hostname, u.searchParams.get('lat'), u.searchParams.get('lon'), u.searchParams.get('lang')], ['photon.komoot.io', '25.0330', '121.5654', 'default']); A.ok(u.searchParams.getAll('osm_tag').includes('shop')); await p.click('#sheet [data-close]'); down = false;
  // 兩個都壞掉：自己記過的還在
  fail = true; await p.click('#add'); await p.click('#f-near'); await until(async () => /查不到/.test(await p.innerText('#f-near-say')), '壞掉'); A.deepEqual(await names('f'), ['巷口阿婆', '阿川牛肉麵']); await p.click('#sheet [data-close]'); fail = false;
  // 分帳裡也能定位
  await p.click('#open-split'); await p.click('#sp-near'); await until(async () => (await names('sp')).length === 5, '分帳店家'); await p.click('#sp-near-list button:has-text("清心福全")'); A.equal(await p.inputValue('#sp-place'), '清心福全'); A.equal(await p.inputValue('#sp-cat'), 'drink');
  await p.fill('#sp-total', '200'); await p.click('#sp-who + .inline #sp-add').catch(() => { }); await p.fill('#sp-name', '小明'); await p.click('#sp-add'); await p.click('#sp-save'); await until(async () => (await prefs()).geo.some(x => x.n === '清心福全'), '分帳記位置');
  // 設定：欠款提醒、清除位置
  await p.click('#open-set'); A.equal(await p.inputValue('#st-owe-days'), '7'); A.ok(await p.isChecked('#st-owe-on')); A.match(await p.innerText('#st-geo-n'), /^3 個/);
  await p.selectOption('#st-owe-days', '14'); await until(async () => (await prefs()).owe?.days === 14, '天數'); await p.locator('#st-owe-on').click(); await until(async () => (await prefs()).owe.on === false, '關掉'); await p.locator('#st-owe').scrollIntoViewIfNeeded(); await p.screenshot({ path: out + '/n2-set.png' });
  await p.click('#st-geo-clear'); A.deepEqual((await prefs()).geo, []); A.ok(!(await p.locator('#st-geo').isVisible()));
  // 不給定位權限
  const q = await open({ permissions: [], viewport: { width: 320, height: 640 }, colorScheme: 'dark' }), n0 = asked.length; await q.click('#n-near'); await until(async () => /定位權限|抓不到/.test(await q.innerText('#f-near-say')), '沒權限'); A.equal(asked.length, n0);
  A.ok(await q.evaluate(() => { const b = document.getElementById('sh-body'); return b.scrollWidth <= b.clientWidth; })); await q.screenshot({ path: out + '/n3-320.png' });
  console.log('near ok', errs); await br.close(); process.exit(errs.length ? 1 : 0);
})().catch(x => { console.error(String(x.stack).slice(0, 1500), errs.slice(0, 3)); process.exit(1); });
