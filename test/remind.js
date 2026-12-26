// 提醒程式：用假的 gh 和本機的 git 儲存庫測，不碰真的紀錄
const fs = require('fs'), os = require('os'), path = require('path'), A = require('assert'), { spawnSync, execSync } = require('child_process');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-test-')), S = path.join(__dirname, '../reminder/remind.js');
const PLAN = { breakfast: { trigger_id: 'tb', at: '08:50', on: true }, lunch: { trigger_id: 'tl', at: '12:50', on: true }, dinner: { trigger_id: 'td', at: '19:50', on: true } };
fs.writeFileSync(T + '/gh', `#!/usr/bin/env node
const d = JSON.parse(require('fs').readFileSync(__dirname + '/gh.json')), k = process.argv[3].replace('repos/yy2525-maker/MMM1-data', '');
if (d.fail) { console.error(d.fail); process.exit(1); }
const v = k === '' ? (d.noaccess ? null : { private: true }) : d.noaccess ? null : d[k.replace('/contents/', '')];
if (v == null) { console.log('{"message":"Not Found","status":"404"}'); console.error('gh: Not Found (HTTP 404)'); process.exit(1); }
console.log(JSON.stringify(v));
`, { mode: 0o755 });
const run = (args, now, gh, env) => {
  fs.writeFileSync(T + '/gh.json', JSON.stringify({ 'reminder.json': PLAN, ...gh }));
  const r = spawnSync('node', [S, ...args], { encoding: 'utf8', env: { ...process.env, JZ_GH: T + '/gh', JZ_NOW: now, JZ_URL: T + '/data.git', ...env } }); A.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout);
};
const e = (cat, amt, d = '2026-12-25') => ({ d, cat, amt, x: 0 }), m = (...l) => ({ 'months/2026-12.json': { e: Object.fromEntries(l.map((x, i) => ['a' + i, x])) } }), rem = x => ({ ...m(), 'prefs.json': { rem: x } });
const NOON = '2026-12-25T04:50:20Z', EVE = '2026-12-25T11:50:20Z', budget = { 'prefs.json': { budget: { total: 1000, by: [] } } };

let r = run(['check', 'lunch'], NOON, m(e('breakfast', 50))); A.match(r.message, /^每天 12:50 提醒：午餐還沒記。https/); A.deepEqual(r.changes, []);
A.equal(run(['check', 'lunch'], NOON, m(e('lunch', 50))).message, '');
A.match(run(['check', 'dinner'], EVE, { ...m(e('lunch', 850)), ...budget }).message, /早餐、晚餐還沒記。這個月總預算快到上限，還剩 NT\$150。/);
A.match(run(['check', 'dinner'], EVE, { ...m(e('lunch', 1200)), ...budget }).message, /已經超過 NT\$200/);
// 改時間、關掉
r = run(['check', 'sync'], '2026-12-24T20:17:00Z', rem({ lunch: { at: '12:15', on: true }, breakfast: { at: '08:50', on: false } })); A.equal(r.message, '');
A.deepEqual(r.changes, [{ trigger_id: 'tb', name: '早餐記帳提醒', cron_expression: 'CRON_TZ=Asia/Taipei 50 8 * * *', enabled: false }, { trigger_id: 'tl', name: '午餐記帳提醒', cron_expression: 'CRON_TZ=Asia/Taipei 15 12 * * *', enabled: true }]);
r = run(['check', 'lunch'], NOON, rem({ lunch: { at: '13:30', on: true } })); A.equal(r.message, ''); A.equal(r.changes.length, 1);
A.match(run(['check', 'lunch'], NOON, rem({ lunch: { at: '12:15', on: true } })).message, /^每天 12:15 提醒/);
r = run(['check', 'lunch'], NOON, rem({ lunch: { at: '12:50', on: false } })); A.equal(r.message, ''); A.equal(r.changes[0].enabled, false);
A.deepEqual(run(['check', 'sync'], NOON, rem({ lunch: { at: '; rm', on: true } })).changes, []);
// 半夜的晚餐算前一天；排程早幾秒到也算
A.match(run(['check', 'dinner'], '2026-12-25T16:30:05Z', rem({ dinner: { at: '00:30', on: true } })).message, /每天 00:30 提醒：早餐、午餐、晚餐還沒記/);
A.match(run(['check', 'lunch'], '2026-12-25T04:49:58Z', m()).message, /午餐/);
// 讀不到：照樣提醒這一餐，不改排程
for (const g of [{ fail: 'gh: Bad credentials (HTTP 401)' }, { noaccess: 1 }]) {
  r = run(['check', 'lunch'], NOON, g); A.match(r.message, /讀不到你的紀錄，如果午餐還沒記/); A.deepEqual(r.changes, []); A.ok(r.error);
  r = run(['check', 'sync'], NOON, g); A.equal(r.message, ''); A.deepEqual(r.changes, []);
}
r = run(['check', 'lunch'], NOON, { ...m(), 'reminder.json': null }); A.match(r.message, /午餐還沒記/); A.deepEqual(r.changes, []); A.ok(r.error);
// applied 只改 reminder.json，紀錄原封不動，暫存資料夾會清掉
const sh = c => execSync(c, { cwd: T, encoding: 'utf8' }), rec = '{"e":{"a":{"amt":1}}}\n';
sh('git init -q --bare -b main data.git && git clone -q data.git w 2>/dev/null && mkdir w/months'); fs.writeFileSync(T + '/w/months/2026-12.json', rec); fs.writeFileSync(T + '/w/reminder.json', JSON.stringify(PLAN));
sh('cd w && git checkout -q -B main && git add -A && git -c user.name=t -c user.email=t@example.com commit -q -m x && git push -q origin main'); fs.mkdirSync(T + '/tmp');
r = run(['applied'], NOON, rem({ lunch: { at: '12:15', on: false } }), { TMPDIR: T + '/tmp' }); A.deepEqual(r.saved.lunch, { trigger_id: 'tl', at: '12:15', on: false });
A.deepEqual(JSON.parse(sh('git -C data.git show main:reminder.json')), r.saved); A.equal(sh('git -C data.git show main:months/2026-12.json'), rec); A.equal(sh('git -C data.git diff --name-only main~1 main').trim(), 'reminder.json'); A.deepEqual(fs.readdirSync(T + '/tmp'), []);
run(['applied'], NOON, rem({ lunch: { at: '12:15', on: false } })); A.equal(sh('git -C data.git rev-list --count main').trim(), '2');
// 有開手機通知：有話要說時碰一下 push/go，讓 GitHub 傳；沒話說、沒人開通知就不碰
const pushOn = { 'push/subs': [{ name: 'a.json' }] }, count = () => +sh('git -C data.git rev-list --count main');
run(['check', 'lunch'], NOON, { ...m(e('lunch', 50)), ...pushOn }); run(['check', 'lunch'], NOON, m()); A.equal(count(), 2);
r = run(['check', 'lunch'], NOON, { ...m(), ...pushOn }, { TMPDIR: T + '/tmp' }); A.match(r.message, /午餐還沒記/); A.ok(!r.error, r.error); A.equal(count(), 3); A.equal(sh('git -C data.git diff --name-only main~1 main').trim(), 'push/go'); A.equal(sh('git -C data.git show main:months/2026-12.json'), rec); A.deepEqual(fs.readdirSync(T + '/tmp'), []);
r = run(['check', 'lunch'], NOON, { ...m(), ...pushOn }, { JZ_URL: T + '/nowhere.git' }); A.match(r.message, /午餐還沒記/, '叫不到手機通知，這邊照樣提醒'); A.match(r.error, /手機通知/);
// 欠款：只在當天最後一次提醒說，幾個月前的也算；沒到天數、關掉、已經還的不說
const owes = { 'months': [{ name: '2026-11.json' }, { name: '2026-12.json' }], 'months/2026-11.json': { e: { o: { d: '2026-11-25', cat: 'lunch', amt: 550, other: 550, who: '小明', x: 0 } } }, ...m({ ...e('food', 300, '2026-12-23'), other: 90, who: '阿華' }, e('breakfast', 1), e('lunch', 1), e('dinner', 1)) };
A.equal(run(['check', 'dinner'], EVE, owes).message, '每天 19:50 提醒：小明欠你 NT$550（30 天）。https://yy2525-maker.github.io/MMM1/');
A.equal(run(['check', 'lunch'], NOON, owes).message, '');
A.equal(run(['check', 'dinner'], EVE, { ...owes, 'prefs.json': { owe: { on: false } } }).message, '');
A.match(run(['check', 'dinner'], EVE, { ...owes, 'prefs.json': { owe: { days: 30 } } }).message, /小明/);
// 每月總結：1 號早上傳上個月。代墊的部分和收入不算，到期還沒記上的每月固定要算
const NEW = '2027-01-01T02:07:00Z', mon = (ym, ...l) => ({ [`months/${ym}.json`]: { e: Object.fromEntries(l.map((x, i) => [ym + i, x])) } });
const dec = mon('2026-12', e('lunch', 300), e('dinner', 1000, '2026-12-31'), { ...e('food', 900), other: 600, who: '小明' }, e('salary', 50000), { ...e('shop', 999), x: 1 });
const nov = mon('2026-11', e('lunch', 2000, '2026-11-03'));
A.equal(run(['month'], NEW, { ...dec, ...nov }).message, '**12 月總結**\n\n- 花費 NT$1,600（比 11 月少 NT$400）\n- 最多：晚餐 NT$1,000、午餐 NT$300、其他餐飲 NT$300\n\nhttps://yy2525-maker.github.io/MMM1/');
A.ok(!run(['month'], NEW, dec).message.includes('11 月'));
A.match(run(['month'], NEW, { ...dec, 'prefs.json': { fixed: [{ id: 'r', amt: 9000, cat: 'home', day: 5, from: '2026-12' }] } }).message, /花費 NT\$10,600\n- 最多：居家帳單 NT\$9,000、/);
A.match(run(['month'], NEW, {}).message, /^12 月沒有記帳紀錄。/);
A.match(run(['month'], '2026-12-31T16:30:00Z', dec).message, /12 月總結/); // 台北時間已經 1 號
r = run(['month'], NEW, { noaccess: 1 }); A.match(r.message, /12 月總結這次讀不到紀錄/); A.ok(r.error);
fs.rmSync(T, { recursive: true }); console.log('remind ok');
