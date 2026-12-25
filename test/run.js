const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http'), A = require('assert');
const dir = require('path').join(__dirname, '..'), out = process.env.SHOTS || '/tmp/jz-shots'; fs.mkdirSync(out, { recursive: true });
const srv = http.createServer((q, r) => { const f = path.join(dir, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }); r.end(fs.readFileSync(f)); }).listen(8123);
const exe = process.env.CHROME || undefined;
(async () => {
  const br = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
  const errs = [];
  const mk = async (o) => { const c = await br.newContext({ timezoneId: 'Asia/Taipei', locale: 'zh-TW', deviceScaleFactor: 2, ...o }); const p = await c.newPage(); p.on('pageerror', e => errs.push('page ' + e.stack)); p.on('console', m => m.type() === 'error' && !/ERR_|Failed to load/.test(m.text()) && errs.push(m.text())); await p.clock.install({ time: new Date('2026-12-24T12:55:00+08:00') }); await p.addInitScript(fs.readFileSync(__dirname + '/shim.js', 'utf8')); return p; };
  const p = await mk({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const shot = n => p.screenshot({ path: `${out}/${n}.png` }), T = s => p.locator(s).innerText(), tick = async (n = 150) => { await p.clock.runFor(n); await new Promise(r => setTimeout(r, 60)); };
  await p.goto('http://localhost:8123/'); await tick(300); await shot('01-empty');
  A.equal(await T('#ask'), '早餐、午餐還沒記');
  const say = async t => { await p.fill('#quick', t); await p.click('#say .solid'); await tick(); };
  await say('早餐 蛋餅 45 在 阿明早餐店'); await say('午餐 97 7-11'); await say('捷運 25');
  A.equal(await T('#today-sum'), '$167');
  for (const t of ['昨天 晚餐 火鍋 680 在海底撈', '昨天 午餐 便當 110', '12/22 晚餐 滷肉飯 95', '12/22 咖啡 60 在路易莎', '12/21 全聯 衛生紙 239', '12/18 晚餐 牛排 420', '12/16 午餐 便當 100', '12/15 房租 9000', '12/8 鞋子 1280', '12/2 電影 320', '11/20 午餐 麵 120', '11/5 房租 9000', '11/12 晚餐 壽司 560']) await say(t);
  await p.fill('#quick', '衛生紙'); await tick(); A.equal(await p.inputValue('#n-cat'), 'daily'); await p.fill('#n-amt', '９９'); A.equal(await p.inputValue('#n-amt'), '99'); await shot('02-today');
  await p.selectOption('#n-cat', 'shop'); await p.fill('#quick', '衛生紙 330'); await tick(); A.equal(await p.inputValue('#n-cat'), 'shop');
  await p.click('#say .solid'); await tick(); A.equal(await T('#today-sum'), '$266'); A.match(await T('#today-list'), /衛生紙 330\s*購物\s*\$99/); A.equal(await p.inputValue('#quick') + await p.inputValue('#n-amt'), '');
  await p.click('#toast-b'); await tick(); A.equal(await T('#today-sum'), '$167');
  await p.fill('#quick', '水餃'); await p.press('#quick', 'Enter'); A.equal(await p.evaluate(() => document.activeElement.id), 'n-amt'); await p.click('#say .solid'); await tick(); A.equal(await T('#toast-t'), '先填金額');
  await p.fill('#n-amt', '70'); await p.click('#n-more'); await tick(); A.equal(await p.inputValue('#f-note') + await p.inputValue('#f-amt'), '水餃70'); await p.fill('#f-place', '巷口'); await shot('02b-more'); await p.click('#f-save'); await tick(); A.equal(await T('#today-sum'), '$237'); A.equal(await p.inputValue('#quick'), ''); await p.click('#toast-b'); await tick();
  await p.click('#add'); await p.fill('#f-note', '捷運'); A.equal(await p.locator('#f-cats :checked').getAttribute('value'), 'transit'); await p.click('#sheet [data-close]'); 
  // 點便當盒 → 表單
  await p.click('[data-meal=dinner]'); await tick(); A.ok(await p.locator('#f-zero').isVisible());
  await shot('03-sheet'); await p.click('#f-save'); await tick(); A.ok(await p.locator('#toast').isVisible()); A.equal(await T('#toast-t'), '先填金額');
  await p.fill('#f-amt', '1a50'); A.equal(await p.inputValue('#f-amt'), '150');
  await p.click('#f-more'); await p.fill('#f-newcat', '寵物'); await p.click('#newcat-go'); await tick();
  await p.click('#f-places button >> nth=0'); await p.click('#f-save'); await tick();
  A.equal(await T('#today-sum'), '$317');
  await p.click('#toast-b'); await tick(); A.equal(await T('#today-sum'), '$167');
  await p.click('[data-meal=dinner]'); await p.click('#f-zero'); await tick(); A.match(await T('#ask'), /三餐都記好了/);
  // 編輯改月份再改回
  await p.click('[data-edit] >> nth=1'); await p.fill('#f-date', '2026-11-30'); await p.click('#f-save'); await tick();
  await p.click('#toast-b'); await tick();
  const live = () => p.evaluate(() => Object.values(__store).flatMap(d => Object.values(d.e || {})).filter(e => !e.x).length);
  A.equal(await live(), 17);
  // 匯入
  await p.click('[data-tab=import]'); await tick(); await shot('04-import'); await p.click('#csv > summary'); await tick(); // CSV 匯入收在掃描下面
  const csv = `表頭=M|載具名稱|載具號碼|發票日期|商店統編|商店店名|發票號碼|總金額|發票狀態|\n明細=D|發票號碼|小計|品項名稱|\nM|手機條碼|/ABC+123|20261224|97162640|統一超商股份有限公司台北分公司|ZZ00000050|97|開立|\nD|ZZ00000050|42.00|拿鐵熱咖啡(中)|\nD|ZZ00000050|55.00|鮪魚飯糰|\nM|手機條碼|/ABC+123|20261221|1|全聯實業股份有限公司|ZZ00000051|239|開立|\nD|ZZ00000051|239|衛生紙|\nM|手機條碼|/ABC+123|20261219|1|<img src=x onerror=alert(1)>影城|ZZ00000052|300|開立|\nD|ZZ00000052|300|電影票|\nM|手機條碼|/ABC+123|20261219|1|某店|ZZ00000053|50|作廢|\n`;
  fs.writeFileSync('/tmp/inv.csv', csv); fs.writeFileSync('/tmp/bad.csv', 'a,b\n1,2');
  await p.setInputFiles('#file', '/tmp/bad.csv'); await tick(); A.match(await T('#im-err'), /找不到發票/);
  await p.setInputFiles('#file', '/tmp/inv.csv'); await tick(); await shot('05-preview'); A.match(await T('#im-prev h2'), /3 張/);
  await p.click('#im-ok'); await tick(); await shot('06-dupes'); A.match(await T('#pairs h2'), /2 組/); A.equal(await live(), 20);
  await p.click('#toast-b'); await tick(); A.equal(await live(), 17);
  await p.click('[data-tab=import]'); await p.setInputFiles('#file', '/tmp/inv.csv'); await tick(); A.match(await T('#im-prev h2'), /3 張/); await p.click('#im-ok'); await tick();
  await p.click('[data-merge="0"]'); await tick(); A.equal(await live(), 19);
  await p.click('[data-tab=today]'); await tick(); A.equal(await T('#today-sum'), '$167'); await shot('07-today-dup');
  await p.click('[data-dup]'); await p.click('[data-keep="0"]'); await tick(); A.equal(await p.locator('#pairs h2').count(), 0); A.equal(await live(), 19);
  await p.click('[data-tab=import]'); await p.setInputFiles('#file', '/tmp/inv.csv'); await tick(); A.match(await T('#im-prev h2'), /沒有新的/); await p.click('#im-cancel');
  await p.click('[data-tab=list]'); await tick(); await shot('08-list'); await p.fill('#q', '便當'); await tick(); console.log((await T('#days')).slice(0, 60).replace(/\n/g, ' ')); await p.fill('#q', '');
  await p.click('[data-tab=stats]'); await tick(); await shot('09-week'); console.log(await T('#p-sum'), await T('#p-diff'), '|', (await T('#notes')).replace(/\n/g, ' '));
  await p.evaluate(() => document.getElementById('main').scrollTop = 600); await shot('10-week2');
  await p.click('#s-month'); await tick(); await p.click('[data-pick="2026-12-23"]'); await tick(); await shot('11-month'); console.log(await T('#p-sum'), await T('#p-diff'), '|', (await T('#notes')).replace(/\n/g, ' '));
  A.ok(await p.locator('#cal-day .row').count()); await p.click('#s-week'); await tick(); await p.click('[data-pick="2026-12-23"]'); await p.click('[data-day]'); await tick(); A.ok(await p.locator('#v-list').isVisible()); // 每週才有「看明細」，每月直接列在月曆下面
  // 存檔失敗要復原
  await p.click('[data-tab=today]'); await p.evaluate(() => window.__fail = 1); await p.fill('#quick', '午餐'); await p.fill('#n-amt', '33'); await p.click('#say .solid'); await tick(); A.equal(await T('#today-sum'), '$167'); A.equal(await p.inputValue('#quick') + await p.inputValue('#n-amt'), '午餐33'); A.match(await T('#toast-t'), /沒有存/); await p.evaluate(() => window.__fail = 0);
  await p.click('#open-set'); await tick(); await shot('12-settings'); await p.click('#export'); await tick(); console.log(await p.evaluate(() => __saved.name + ' ' + __saved.text.split('\r\n').length + ' ' + __saved.text.split('\r\n')[1]));
  await p.click('#setd [data-close]');
  // 重新整理後資料還在
  await p.reload(); await tick(400); A.equal(await T('#today-sum'), '$167');
  const db = await p.evaluate(() => JSON.stringify(__store));
  // 各尺寸有沒有左右溢出，加上深色
  for (const [n, vp, scheme] of [['w320', { width: 320, height: 568 }, 'light'], ['dark', { width: 390, height: 844 }, 'dark'], ['pc', { width: 1280, height: 800 }, 'light'], ['chat', { width: 700, height: 800 }, 'light']]) {
    const q = await mk({ viewport: vp, colorScheme: scheme }); await q.addInitScript(d => { window.__old = JSON.parse(d); }, db);
    await q.addInitScript(fs.readFileSync(__dirname + '/shim.js', 'utf8')); await q.goto('http://localhost:8123/');
    for (const t of ['today', 'list', 'stats', 'import']) { await q.click(`[data-tab=${t}]`); await q.clock.runFor(200); await new Promise(r => setTimeout(r, 50)); await q.screenshot({ path: `${out}/${n}-${t}.png` });
      const o = await q.evaluate(() => { const w = innerWidth; return [...document.querySelectorAll('main *')].filter(e => e.offsetParent && e.getBoundingClientRect().right > w + 1).slice(0, 3).map(e => e.tagName + '.' + e.className + '#' + e.id); }); if (o.length) console.log('OVERFLOW', n, t, o); }
    await q.click('#add'); await q.clock.runFor(100); await q.screenshot({ path: `${out}/${n}-sheet.png` });
  }
  console.log('errors:', errs); await br.close(); srv.close(); console.log('done');
})().catch(e => { console.error(e); process.exit(1); });
