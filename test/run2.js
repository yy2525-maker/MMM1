const { chromium } = require('/opt/node-tools/node_modules/playwright-core');
const fs = require('fs'), path = require('path'), http = require('http'), A = require('assert');
const dir = '/home/user/jizhang', out = '/home/user/test/shots'; fs.mkdirSync(out, { recursive: true });
const srv = http.createServer((q, r) => { const f = path.join(dir, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }); r.end(fs.readFileSync(f)); }).listen(8124);
const exe = process.env.CHROME || undefined;
(async () => {
  const br = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
  const errs = [];
  const mk = async (o) => { const c = await br.newContext({ timezoneId: 'Asia/Taipei', locale: 'zh-TW', deviceScaleFactor: 2, ...o }); const p = await c.newPage(); p.on('pageerror', e => errs.push('page ' + e.stack)); p.on('console', m => m.type() === 'error' && !/ERR_|Failed to load/.test(m.text()) && errs.push(m.text())); await p.clock.install({ time: new Date('2026-12-24T12:55:00+08:00') }); await p.addInitScript(fs.readFileSync('/home/user/test/stub.js', 'utf8')); return p; };
  const p = await mk({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const shot = n => p.screenshot({ path: `${out}/${n}.png` }), T = s => p.locator(s).innerText(), tick = async (n = 150) => { await p.clock.runFor(n); await new Promise(r => setTimeout(r, 60)); };

  const old = { 'data/users/u1/lists/months/2026-12': { e: { o1: { d: '2026-12-24', t: '08:00', amt: 45, cat: 'breakfast', place: '', note: '蛋餅', inv: '', items: '', ok: [], b: '', c: 1, x: 0 }, o2: { d: '2026-12-22', t: '', amt: 45, cat: 'breakfast', place: '', note: '蛋餅', inv: '', items: '', ok: [], b: '', c: 2, x: 0 }, o3: { d: '2026-12-21', t: '', amt: 60, cat: 'drink', place: '路易莎', note: '拿鐵', inv: '', items: '', ok: [], b: '', c: 3, x: 0 } } },
    'data/users/u1/lists/months/2026-11': { e: { o4: { d: '2026-11-20', t: '', amt: 60, cat: 'drink', place: '路易莎', note: '拿鐵', inv: '', items: '', ok: [], b: '', c: 4, x: 0 }, o5: { d: '2026-11-05', t: '', amt: 18000, cat: 'home', place: '', note: '房租', inv: '', items: '', ok: [], b: '', c: 5, x: 0 } } },
    'data/users/u1/prefs': { cats: [{ id: 'cpet', name: '寵物' }] } };
  await p.addInitScript(d => localStorage.getItem('__db') || localStorage.setItem('__db', d), JSON.stringify(old)); await p.addInitScript(fs.readFileSync('/home/user/test/stub.js', 'utf8'));
  await p.goto('http://localhost:8124/'); await tick(300);
  const ent = () => p.evaluate(() => Object.values(__store).flatMap(d => Object.entries(d.e || {}).map(([id, e]) => ({ id, ...e }))).filter(e => !e.x)), prefs = () => p.evaluate(() => __store['data/users/u1/prefs']);
  A.equal(await T('#today-sum'), '$45'); A.equal((await ent()).length, 5); A.match(await T('#budget'), /設定每月預算/);
  // 預算
  await p.click('[data-budget]'); await tick(); await p.fill('#st-total', '20000'); await p.click('#st-more summary'); await p.fill('#lim-drink', '１５０'); await p.locator('#lim-drink').blur(); await tick();
  await shot('n1-settings'); await p.click('#setd [data-close]'); await tick();
  A.deepEqual((await prefs()).budget, { total: 20000, by: [{ c: 'drink', amt: 150 }] }); A.equal((await prefs()).cats.length, 1);
  A.match(await T('#budget'), /這個月還能花\s*\$19,850/); 
  // 記飲料跨過八成
  await p.fill('#quick', '紅茶'); await p.fill('#n-amt', '65'); await p.click('#say .solid'); await tick(); A.match(await T('#toast-t'), /飲料點心只剩 \$25 可以花/); A.match(await T('#budget'), /飲料點心只剩 \$25/); await shot('n2-near');
  await p.fill('#quick', '奶茶'); await p.fill('#n-amt', '55'); await p.click('#say .solid'); await tick(); A.match(await T('#toast-t'), /飲料點心超過預算 \$30/);
  // 每月固定：設定頁新增，今天以前的從下個月；今天的馬上記
  await p.click('#open-set'); await p.click('[data-newfixed]'); await tick(); A.ok(!await p.locator('#w-date').isVisible()); await p.fill('#f-amt', '18000'); await p.fill('#f-note', '房租'); A.equal(await p.locator('#f-cats :checked').getAttribute('value'), 'home'); await p.selectOption('#f-day', '5'); await shot('n3-fixed'); await p.click('#f-save'); await tick(); A.match(await T('#toast-t'), /每月 5 號自動記 房租，下一次 2027\/1\/5/); A.equal((await ent()).filter(e => e.fx).length, 0);
  await p.click('[data-newfixed]'); await p.fill('#f-amt', '499'); await p.fill('#f-note', '電話費'); await p.selectOption('#f-day', '28'); await p.click('#f-save'); await tick();
  await p.click('[data-newfixed]'); await p.click('[data-kind=in]'); await p.fill('#f-amt', '52000'); await p.selectOption('#f-day', '24'); await p.click('#f-save'); await tick(300); A.match(await T('#toast-t'), /自動記下 薪水 \$52,000/); await shot('n4-setlist');
  let fx = (await ent()).filter(e => e.fx); A.equal(fx.length, 1); A.equal(fx[0].cat, 'salary'); 
  await p.click('#setd [data-close]'); await tick(); A.match(await T('#budget'), /固定支出 \$499/); A.equal(await T('#today-sum'), '$165'); A.match(await T('#today-list'), /\+\$52,000/); A.equal(await p.locator('#alert-today .alert').count(), 0);
  // 重新打開不會重複記；跨到 12/28 會自動記電話費；刪掉後不會補回來
  await p.reload(); await tick(400); A.equal((await ent()).filter(e => e.fx).length, 1);
  await p.clock.setSystemTime(new Date('2027-01-06T09:00:00+08:00')); await p.reload(); await tick(400); fx = (await ent()).filter(e => e.fx).map(e => e.d + e.cat).sort(); A.deepEqual(fx, ['2026-12-24salary', '2026-12-28home', '2027-01-05home']); A.match(await T('#toast-t'), /自動記下 2 筆/);
  await p.click('[data-tab=list]'); await tick(); await p.click('[data-edit^=fx-]'); await tick(); A.ok(!await p.locator('#w-fix').isVisible()); await p.click('#f-del'); await tick(); await p.reload(); await tick(400); A.equal((await ent()).filter(e => e.fx).length, 2);
  await p.clock.setSystemTime(new Date('2026-12-24T12:55:00+08:00')); await p.reload(); await tick(400); A.equal((await ent()).filter(e => e.fx).length, 2);
  // 常買：記三次自動出現、按一下、移除、手動放入
  A.equal(await p.locator('[data-fav]').count(), 0); await p.fill('#quick', '昨天 早餐 蛋餅'); await p.fill('#n-amt', '45'); await p.click('#say .solid'); await tick(); A.equal(await T('[data-fav]'), '蛋餅 $45'); const n0 = (await ent()).length; await p.click('[data-fav]'); await tick(); A.equal((await ent()).length, n0 + 1); await p.click('#toast-b'); await tick(); A.equal((await ent()).length, n0);
  await p.click('#add'); await p.fill('#f-note', '美式'); await p.fill('#f-amt', '50'); await p.check('#f-fav'); await p.check('#f-fix'); await p.evaluate(() => document.getElementById('sh-body').scrollTop = 999); await shot('n5-toggles'); await p.click('#f-save'); await tick(); A.match(await T('#toast-t'), /之後每月 24 號自動記/); A.equal(await p.locator('[data-fav]').count(), 2); let q = await prefs(); A.equal(q.fixed.length, 4); A.equal(q.fixed[3].from, '2027-01'); await shot('n6-home');
  await p.click('#toast-b'); await tick(200); q = await prefs(); A.equal(q.fixed.length, 3); A.equal(q.favs.length, 0); A.equal((await ent()).length, n0);
  await p.click('#open-set'); await p.click('[data-unfav="0"]'); await tick(); A.equal(await p.locator('[data-unfav]').count(), 0); 
  await p.click('[data-fixed] >> nth=0'); await tick(); A.equal(await p.inputValue('#f-amt'), '18000'); await p.fill('#f-amt', '19000'); await p.click('#f-save'); await tick(); q = await prefs(); A.equal(q.fixed[0].amt, 19000); A.equal(q.fixed[0].from, '2027-01'); A.equal(q.fixed.length, 3);
  await p.click('[data-fixed] >> nth=1'); await p.click('#f-del'); await tick(); A.equal((await prefs()).fixed.length, 2); await p.click('#toast-b'); await tick(); A.equal((await prefs()).fixed.length, 3); await p.click('#setd [data-close]');
  // 收入
  await p.fill('#quick', '年終 30000'); await tick(); A.equal(await T('#hint'), '會一起記：$30,000'); A.equal(await p.inputValue('#n-cat'), 'bonus'); await p.fill('#quick', '');
  await p.click('[data-tab=stats]'); await p.click('#s-month'); await tick(); await p.evaluate(() => document.getElementById('save').scrollIntoView()); await shot('n7-save'); console.log((await T('#save')).replace(/\s+/g, ' '), '|', await T('#p-sum'), await T('#p-bud')); await p.evaluate(() => document.getElementById('main').scrollTop = 0); await shot('n8-month'); A.match(await T('#cats'), /上限 \$150，超過/); A.ok(!/薪水/.test(await T('#cats')));
  // 搜尋
  await p.click('[data-tab=today]'); await p.click('#open-find'); await tick(); await p.fill('#q', '路易莎'); await tick(); A.match(await T('#days'), /找到 2 筆/); A.equal(await T('#m-sum'), '$120'); await shot('n9-search'); await p.fill('#q', '11月 房租'); await tick(); A.match(await T('#days'), /找到 1 筆/); await p.fill('#q', '沒這家'); await tick(); A.match(await T('#days'), /找不到/); await p.fill('#q', ''); await tick(); await shot('n10-list');
  // 設定存不進去要復原
  await p.evaluate(() => window.__fail = 1); await p.click('[data-tab=today]'); await p.click('#open-set'); await p.fill('#st-total', '5'); await p.locator('#st-total').blur(); await tick(); A.match(await T('#toast-t'), /設定沒有存成功/); await p.evaluate(() => window.__fail = 0); await p.click('#setd [data-close]'); await tick();
  A.equal((await ent()).filter(e => /^o\d$/.test(e.id)).length, 5);
  const db = await p.evaluate(() => localStorage.getItem('__db'));
  // 各尺寸有沒有左右溢出，加上深色
  for (const [n, vp, scheme] of [['w320', { width: 320, height: 568 }, 'light'], ['dark', { width: 390, height: 844 }, 'dark'], ['pc', { width: 1280, height: 800 }, 'light'], ['chat', { width: 700, height: 800 }, 'light']]) {
    const q = await mk({ viewport: vp, colorScheme: scheme }); await q.addInitScript(d => localStorage.getItem('__db') || localStorage.setItem('__db', d), db);
    await q.addInitScript(fs.readFileSync('/home/user/test/stub.js', 'utf8')); await q.goto('http://localhost:8124/');
    for (const t of ['today', 'list', 'stats', 'import']) { await q.click(`[data-tab=${t}]`); await q.clock.runFor(200); await new Promise(r => setTimeout(r, 50)); await q.screenshot({ path: `${out}/N${n}-${t}.png` });
      const o = await q.evaluate(() => { const w = innerWidth; return [...document.querySelectorAll('main *')].filter(e => e.offsetParent && e.getBoundingClientRect().right > w + 1).slice(0, 3).map(e => e.tagName + '.' + e.className + '#' + e.id); }); if (o.length) console.log('OVERFLOW', n, t, o); }
    await q.click('#add'); await q.clock.runFor(100); await q.screenshot({ path: `${out}/N${n}-sheet.png` });
  }
  console.log('errors:', errs); await br.close(); srv.close(); console.log('done');
})().catch(e => { console.error(e); process.exit(1); });
