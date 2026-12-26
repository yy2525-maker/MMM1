// 三餐提醒和每月總結用，由 Claude 的排程執行。這裡沒有任何紀錄：紀錄、提醒時間和排程狀態都在私人儲存庫，用的時候才讀，不留檔。
//   node remind.js check <breakfast|lunch|dinner|sync>  印出要說的話 message，和要改的排程 changes
//   node remind.js applied                              排程改好之後執行，把現在的時間記到私人儲存庫的 reminder.json
//   node remind.js month                                印出上個月的總結 message
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process'), L = require('../logic.js');
const REPO = process.env.JZ_REPO || 'yy2525-maker/MMM1-data', URL = process.env.JZ_URL || `https://github.com/${REPO}`, SITE = 'https://yy2525-maker.github.io/MMM1/';
const PLAN = 'reminder.json'; // { breakfast: { trigger_id, at, on }, … }：每個排程的編號和現在套用的時間
const NAMES = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐' }, late = at => (at < '04:00' ? '3' : '1') + at;
const cron = at => `CRON_TZ=Asia/Taipei ${+at.slice(3)} ${+at.slice(0, 2)} * * *`;

function api(p) { // 讀不到就丟錯，沒有這個檔案回 null
  const r = spawnSync(process.env.JZ_GH || 'gh', ['api', p, '-H', 'Accept: application/vnd.github.raw+json'], { encoding: 'utf8', timeout: 30000 });
  if (r.status === 0) return JSON.parse(r.stdout);
  if (/404|Not Found/.test(r.stdout + r.stderr)) return null;
  throw new Error((r.stderr || r.stdout || String(r.error)).trim().slice(0, 300));
}
const everyMonth = () => (api(`repos/${REPO}/contents/months`) || []).map(f => f.name.slice(0, 7)).filter(ym => /^\d{4}-\d\d$/.test(ym));
function load(day, which) { // which：要讀哪幾個月，給函式就看設定決定，沒給只讀這個月
  if (!api(`repos/${REPO}`)) throw new Error('看不到儲存庫，可能是權限'); // 沒權限也是 404，不能當成沒有設定
  const file = p => api(`repos/${REPO}/contents/${p}`), prefs = file('prefs.json') || {};
  const yms = typeof which === 'function' ? which(prefs) : which || [day.slice(0, 7)];
  return { months: Object.fromEntries(yms.map(ym => [ym, file(`months/${ym}.json`)?.e || {}])), prefs, plan: file(PLAN) || {} };
}
function change(edit, message) { // 抓一份紀錄儲存庫，改一個檔案推回去
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-')), git = (...a) => { const r = spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8', timeout: 60000 }); if (r.status) throw new Error(`git ${a[0]}：${r.stderr.trim().slice(0, 300)}`); return r.stdout; };
  try {
    for (let n = 1; ; n++) { // 手機剛好也在存的話會被退回，拿最新的再來一次
      try {
        fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
        git('clone', '-q', '--depth', '1', URL, '.');
        const [file, out] = edit(dir);
        if (git('status', '--porcelain')) { git('add', file); git('-c', 'user.name=Claude', '-c', 'user.email=noreply@anthropic.com', 'commit', '-q', '-m', message); git('push', '-q', 'origin', 'HEAD'); }
        return out;
      } catch (e) { if (n === 3) throw e; }
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); } // 裡面有紀錄，用完就刪
}
const savePlan = prefs => change(dir => {
  const f = path.join(dir, PLAN), plan = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const r of L.reminders(prefs)) Object.assign(plan[r.id], { at: r.at, on: r.on });
  fs.writeFileSync(f, JSON.stringify(plan, null, 1) + '\n');
  return [PLAN, plan];
}, '套用新的提醒時間');
const poke = () => change(dir => { fs.mkdirSync(path.join(dir, 'push'), { recursive: true }); fs.writeFileSync(path.join(dir, 'push/go'), new Date().toISOString() + '\n'); return ['push/go']; }, '傳手機通知');
const money = n => 'NT$' + Math.abs(n).toLocaleString('en-US');

const [, , cmd, id] = process.argv;
const now = process.env.JZ_NOW ? new Date(process.env.JZ_NOW) : new Date();
const day = new Date(+now + 4 * 36e5).toISOString().slice(0, 10); // 台北時間減 4 小時：半夜的提醒算前一天
const clock = new Date(+now + 8 * 36e5 + 6e4).toISOString().slice(11, 16); // 寬限一分鐘，免得排程早幾秒到

if (cmd === 'month') {
  const date = new Date(+now + 8 * 36e5).toISOString().slice(0, 10), m = L.addMonth(date.slice(0, 7), -1), before = L.addMonth(m, -1), label = `${+m.slice(5)} 月`, out = { message: '' };
  try {
    const data = load(date, [m, before]), s = L.monthly(data.months, data.prefs, date), diff = s.sum - s.prev;
    const vs = s.prev === null ? '' : diff ? `（比 ${+before.slice(5)} 月${diff > 0 ? '多' : '少'} ${money(diff)}）` : `（和 ${+before.slice(5)} 月一樣）`;
    const top = s.top.map(c => `${c.name} ${money(c.amt)}`).join('、');
    out.message = s.any ? `**${label}總結**\n\n- 花費 ${money(s.sum)}${vs}${top ? `\n- 最多：${top}` : ''}\n\n${SITE}` : `${label}沒有記帳紀錄。${SITE}`;
  } catch (e) { out.error = e.message; out.message = `${label}總結這次讀不到紀錄，可以到網站的「分析」看：${SITE}`; }
  console.log(JSON.stringify(out, null, 1));
} else if (cmd === 'applied') {
  console.log(JSON.stringify({ saved: savePlan(load(day).prefs) }));
} else if (cmd === 'check' && (id === 'sync' || NAMES[id])) {
  const out = { message: '', changes: [] };
  // 欠款可能是好幾個月前的，要提醒欠款時每個月都讀
  let data; try { data = load(day, p => id !== 'sync' && L.oweRule(p).on ? [...new Set([...everyMonth(), day.slice(0, 7)])] : [day.slice(0, 7)]); } catch (e) { out.error = e.message; }
  if (!data) {
    if (id !== 'sync') out.message = `${NAMES[id]}提醒：現在讀不到你的紀錄，如果${NAMES[id]}還沒記，記得補上：${SITE}`;
  } else {
    for (const r of L.reminders(data.prefs)) {
      const p = data.plan[r.id];
      if (!p) { out.error = `${PLAN} 裡沒有${r.name}的排程`; continue; }
      if (p.at !== r.at || p.on !== r.on) out.changes.push({ trigger_id: p.trigger_id, name: `${r.name}記帳提醒`, cron_expression: cron(r.at), enabled: r.on });
    }
    const r = id === 'sync' ? null : L.remind(data.months, data.prefs, day, id);
    if (r?.at && late(clock) >= late(r.at)) { // 時間改到今天晚一點的話先不說，排程改好後會再叫一次
      const say = [];
      if (r.missing.length) say.push(`${r.missing.join('、')}還沒記。`);
      say.push(...L.sayOwed(r), ...L.sayBudget(r));
      if (say.length) {
        out.message = `每天 ${r.at} 提醒：${say.join('')}${SITE}`;
        // 有開手機通知的話，順便叫 GitHub 傳（GitHub 自己的排程常常晚好幾個小時）
        try { if (api(`repos/${REPO}/contents/push/subs`)) poke(); } catch (e) { out.error = `手機通知沒叫到：${e.message}`; }
      }
    }
  }
  console.log(JSON.stringify(out, null, 1));
} else { console.error('用法：node remind.js check <breakfast|lunch|dinner|sync>、applied 或 month'); process.exit(1); }
