// 聚餐分帳
const { chromium } = require('playwright'), fs = require('fs'), path = require('path'), http = require('http'), A = require('assert'), L = require('../logic.js');
const dir = path.join(__dirname, '..'), out = process.env.SHOTS || '/tmp/jz-shots', mime = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8', '.wasm': 'application/wasm' };
fs.mkdirSync(out, { recursive: true });

// ---- 算法 ----
const amounts = (amt, people, lines) => L.shares(amt, { people, lines }).map(x => x.a);
A.deepEqual(amounts(100, ['', '小明', '阿華'], []), [34, 33, 33]); // 零頭我出
A.deepEqual(amounts(900, ['', '小明', '阿華'], [{ a: 600, w: [] }, { a: 300, w: ['小明'] }]), [200, 500, 200]);
A.deepEqual(amounts(990, ['', '小明'], [{ a: 600, w: [''] }, { a: 300, w: ['小明'] }]), [660, 330]); // 服務費照比例
A.deepEqual(amounts(500, ['小明', '阿華'], [{ a: 500, w: ['不在名單'] }]), [250, 250]);
for (let i = 0; i < 2000; i++) {
  const n = 1 + i % 6, people = ['', 'a', 'b', 'c', 'd', 'e'].slice(0, n), lines = Array.from({ length: i % 5 }, (_, k) => ({ a: 1 + (i * 37 + k * 91) % 700, w: k % 2 ? [people[(i + k) % n]] : [] })), amt = 1 + (i * 131) % 5000, got = amounts(amt, people, lines);
  A.equal(got.reduce((a, b) => a + b, 0), amt); A.ok(got.every(v => v >= 0 && Number.isInteger(v)));
}
const e0 = { amt: 900, split: { people: ['', '小明', '阿華'], lines: [], got: { 阿華: '2026-12-25' } } };
A.deepEqual(L.debts(e0), [{ who: '小明', a: 300, got: '' }, { who: '阿華', a: 300, got: '2026-12-25' }]);
A.deepEqual(L.debts({ amt: 100, other: 40, who: '小明' }), [{ who: '小明', a: 40, got: '' }]); A.deepEqual(L.debts({ amt: 100 }), []);
A.equal(L.merge({ id: 'a', amt: 900 }, { id: 'b', amt: 900, split: e0.split }).split, e0.split); A.ok(!('split' in L.merge({ id: 'a' }, { id: 'b' })));

http.createServer((q, s) => { const f = path.join(dir, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': mime[path.extname(f)] || 'text/plain' }); s.end(fs.readFileSync(f)); }).listen(8139);
const errs = [];
const open = async (br, o = {}) => { const c = await br.newContext({ timezoneId: 'Asia/Taipei', locale: 'zh-TW', deviceScaleFactor: 2, serviceWorkers: 'block', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'], ...o }), p = await c.newPage(); p.on('pageerror', x => errs.push(x.stack)); p.on('console', m => m.type() === 'error' && !/ERR_|Failed to load/.test(m.text()) && errs.push(m.text())); await p.clock.setFixedTime(new Date('2026-12-25T19:30:00+08:00')); await p.goto('http://localhost:8139/'); return p; };
const ents = p => p.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('jz:m:')).flatMap(k => Object.values(JSON.parse(localStorage[k]))).filter(e => !e.x));
const until = async (f, what) => { const t = Date.now(); for (;;) { if (await f().catch(() => 0)) return; if (Date.now() - t > 15000) throw new Error('等不到 ' + what); await new Promise(x => setTimeout(x, 80)); } };

(async () => {
  const br = await chromium.launch({ args: ['--no-sandbox'] }), p = await open(br);
  const line = i => p.locator('#sp-lines .line').nth(i), shown = () => p.locator('#sp-out li').evaluateAll(l => l.map(x => x.querySelector('strong').textContent + ' ' + x.querySelector('.num').textContent)), isOpen = id => p.locator(id).evaluate(x => x.open), toast = () => p.innerText('#toast-t');
  await p.click('#open-split'); A.ok(await isOpen('#splitd'));
  await p.click('#sp-save'); A.equal(await toast(), '選一起吃的人');
  for (const n of ['小明', '阿華']) { await p.fill('#sp-name', n); await p.press('#sp-name', 'Enter'); }
  A.deepEqual(await p.locator('#sp-who [aria-pressed=true]').allInnerTexts(), ['我', '小明', '阿華']);
  await p.click('#sp-save'); A.equal(await toast(), '先填金額');
  // 只填總金額：平分
  await p.fill('#sp-total', '100'); A.deepEqual(await shown(), ['我 $34', '小明 $33', '阿華 $33']); await p.fill('#sp-total', '');
  // 分品項
  await line(0).locator('[data-n]').fill('鍋底'); await line(0).locator('[data-a]').fill('600');
  await p.click('#sp-more'); await line(1).locator('[data-n]').fill('啤酒'); await line(1).locator('[data-a]').fill('150+150'); await line(1).locator('[data-eat="小明"]').click();
  A.deepEqual(await shown(), ['我 $200', '小明 $500', '阿華 $200']); A.equal(await line(1).locator('[data-everyone]').getAttribute('aria-pressed'), 'false');
  await line(1).locator('[data-everyone]').click(); A.deepEqual(await shown(), ['我 $300', '小明 $300', '阿華 $300']); await line(1).locator('[data-eat="小明"]').click();
  await p.click('#sp-fee'); A.equal(await p.inputValue('#sp-total'), '990'); A.deepEqual(await shown(), ['我 $220', '小明 $550', '阿華 $220']);
  await p.click('#sp-more'); await line(2).locator('[data-n]').fill('忘了填'); await p.click('#sp-save'); A.equal(await toast(), '有品項沒填金額'); await line(2).locator('[data-cut]').click(); A.equal(await p.locator('#sp-lines .line').count(), 2);
  await p.fill('#sp-place', '海底撈'); await p.press('#sp-place', 'Enter'); A.ok(await isOpen('#splitd'), 'Enter 不會直接存');
  await p.screenshot({ path: out + '/g1-split.png' }); await p.evaluate(() => document.getElementById('sp-body').scrollTop = 999); await p.screenshot({ path: out + '/g2-result.png' });
  await p.click('#sp-copy'); await until(async () => (await toast()) === '複製好了', '複製');
  A.equal(await p.evaluate(() => navigator.clipboard.readText()), '海底撈 12/25 共 $990\n我 $220（鍋底）\n小明 $550（鍋底、啤酒）\n阿華 $220（鍋底）');
  await p.click('#sp-save'); await until(async () => !(await isOpen('#splitd')), '存好');
  let [e] = await ents(p); A.deepEqual([e.amt, e.other, e.who, e.got, e.place, e.note, e.cat], [990, 770, '小明、阿華', '', '海底撈', '鍋底、啤酒', 'dinner']);
  A.equal(await p.innerText('#today-sum'), '$220'); A.match(await p.innerText('#owe-top'), /\$770/); A.match(await p.innerText('#today-list'), /分帳・2 人欠你[\s\S]*我的 \$220/);
  // 按人收錢
  await p.click('#owe-top button'); A.match(await p.innerText('#owed'), /\$770（2 人）[\s\S]*小明 欠你 \$550[\s\S]*阿華 欠你 \$220/);
  await p.locator('#owed details.who[data-name="小明"] > summary').click(); A.match(await p.innerText('#owed'), /\$550\s*12\/25・海底撈・鍋底、啤酒/); await p.screenshot({ path: out + '/g3-owed.png' });
  await p.click('[data-got][data-p="小明"]'); await until(async () => /\$220（1 人）/.test(await p.innerText('#owed')), '小明還了');
  [e] = await ents(p); A.deepEqual([e.split.got, e.got, e.other], [{ 小明: '2026-12-25' }, '', 770]);
  await p.locator('#owed details.who[data-name="阿華"] > summary').click().catch(() => { }); if (!await p.locator('[data-got][data-p="阿華"]').isVisible()) await p.locator('#owed details.who[data-name="阿華"] > summary').click();
  await p.click('[data-got][data-p="阿華"]'); await until(async () => (await ents(p))[0].got === '2026-12-25', '收齊'); A.match(await p.innerText('#days'), /分帳・已收齊/);
  await p.click('#toast-b'); await until(async () => (await ents(p))[0].got === '', '復原');
  // 改分帳：點紀錄打開的是分帳；金額沒變的人維持已還
  await p.locator('#days .row').click(); A.ok(await isOpen('#splitd') && !(await isOpen('#sheet'))); A.equal(await p.inputValue('#sp-total'), '990'); A.equal(await line(1).locator('[data-a]').inputValue(), '300');
  await p.click('#sp-save'); await until(async () => !(await isOpen('#splitd')), '原樣存'); [e] = await ents(p); A.deepEqual(e.split.got, { 小明: '2026-12-25' });
  await p.locator('#days .row').click(); await p.fill('#sp-total', ''); await p.click('#sp-save'); await until(async () => (await ents(p))[0].amt === 900, '改金額'); [e] = await ents(p); A.deepEqual([e.split.got, e.other], [{}, 700]);
  // 刪掉再復原
  await p.locator('#days .row').click(); await p.click('#sp-del'); await until(async () => !(await ents(p)).length, '刪'); await p.click('#toast-b'); await until(async () => (await ents(p)).length === 1, '救回'); [e] = await ents(p); A.equal(e.split.lines.length, 2);
  // 常用人自動有分帳打過的名字
  await p.click('[data-tab=today]'); await p.click('#open-set'); A.match(await p.innerText('#st-people'), /小明[\s\S]*阿華/); await p.click('#setd [data-close]');
  // 從首頁打好的內容帶進來
  await p.fill('#quick', '燒肉'); await p.fill('#n-amt', '1200'); await p.click('#open-split'); A.equal(await p.inputValue('#sp-total'), '1200'); await p.click('#sp-who [data-join="小明"]'); A.deepEqual(await shown(), ['我 $600', '小明 $600']);
  await p.click('#sp-save'); await until(async () => (await ents(p)).length === 2, '燒肉'); A.equal(await p.inputValue('#quick') + await p.inputValue('#n-amt'), ''); A.equal((await ents(p)).find(x => x.note === '燒肉').other, 600);
  // 原本一般的紀錄改成分帳，還是同一筆
  await p.fill('#quick', '拉麵'); await p.fill('#n-amt', '500'); await p.click('#say .solid'); await until(async () => (await ents(p)).length === 3, '拉麵');
  await p.locator('#today-list .row', { hasText: '拉麵' }).click(); await p.click('#f-split'); A.equal(await p.inputValue('#sp-total'), '500'); await p.click('#sp-who [data-join="阿華"]'); await p.click('#sp-save'); await until(async () => (await ents(p)).some(x => x.note === '拉麵' && x.split), '改成分帳'); A.equal((await ents(p)).length, 3);
  // 掃到的發票帶品項進來
  await p.click('[data-tab=import]'); await p.setInputFiles('#shot', path.join(__dirname, 'fixtures', 'utf8.png')); await until(() => isOpen('#sheet'), '讀發票'); await p.click('#f-split');
  A.deepEqual(await p.locator('#sp-lines [data-n]').evaluateAll(l => l.map(x => x.value)), ['便當', '紅茶', '滷蛋']); await p.click('#sp-who [data-join="小明"]'); await line(1).locator('[data-eat="小明"]').click();
  A.deepEqual(await shown(), ['我 $90', '小明 $140']); await p.click('#sp-save'); await until(async () => (await ents(p)).length === 4, '發票分帳');
  e = (await ents(p)).find(x => x.inv); A.deepEqual([e.inv, e.amt, e.other, e.seller], ['AB12345678', 230, 140, '99999999']); A.match(e.items, /滷蛋/);
  // 窄螢幕、深色
  const q = await open(br, { viewport: { width: 320, height: 640 }, colorScheme: 'dark' }); await q.click('#open-split'); for (const n of ['名字很長很長的朋友', '阿華', '小美', '大雄']) { await q.fill('#sp-name', n); await q.click('#sp-add'); }
  await q.fill('#sp-lines [data-n]', '很長很長的品項名稱測試'); await q.fill('#sp-lines [data-a]', '123456');
  A.ok(await q.evaluate(() => { const b = document.getElementById('sp-body'); return b.scrollWidth <= b.clientWidth && document.documentElement.scrollWidth <= innerWidth; }), '320 沒有橫向捲動'); await q.screenshot({ path: out + '/g4-320.png' });
  console.log('split ok', errs); await br.close(); process.exit(errs.length ? 1 : 0);
})().catch(x => { console.error(String(x.stack).slice(0, 1500), errs.slice(0, 3)); process.exit(1); });
