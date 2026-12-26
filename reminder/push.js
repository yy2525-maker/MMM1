'use strict';
// 在私人儲存庫的 GitHub Actions 裡跑：node push.js <紀錄儲存庫的資料夾>
// 新開通知的手機先收一則「通知開好了」；提醒時間到了、還有東西要說，就傳給每一支手機。
//   push/subs/*.json  網頁寫的，每台裝置一個      push/vapid.json  送通知用的金鑰
//   push/state.json   這支程式寫的：打過招呼的、失效的、今天傳過哪幾餐
const fs = require('fs'), path = require('path'), crypto = require('crypto'), L = require('../logic.js'), W = require('./webpush.js');
const SITE = 'https://yy2525-maker.github.io/MMM1/';
const LATE = 3 * 36e5; // 晚超過三小時的提醒就不傳了

const read = (f, other) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return other; throw e; } };
const list = d => { try { return fs.readdirSync(d).filter(f => f.endsWith('.json')).sort(); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };

async function run(dir, now = new Date()) {
  const at = (...p) => path.join(dir, ...p), stateFile = at('push', 'state.json');
  const state = { hello: [], dead: [], day: '', sent: [], ...read(stateFile, {}) }, before = JSON.stringify(state), results = [];
  const subs = list(at('push', 'subs')).map(f => read(at('push', 'subs', f))).filter(s => s?.endpoint && s.keys)
    .map(s => ({ ...s, id: crypto.createHash('sha256').update(s.endpoint).digest('hex').slice(0, 16) })).filter(s => !state.dead.includes(s.id));
  if (!subs.length) return { results };
  const vapid = read(at('push', 'vapid.json'));
  const deliver = async (s, message) => {
    let r; try { r = await W.send(s, message, vapid, SITE); } catch (e) { r = { status: 0, text: String(e.cause?.code || e.message).slice(0, 200) }; }
    results.push(r.status);
    if (r.status === 404 || r.status === 410) state.dead.push(s.id);
    if (r.status >= 300 || !r.status) state.error = `${r.status} ${r.text}`;
    return r.status >= 200 && r.status < 300;
  };

  for (const s of subs) if (!state.hello.includes(s.id) && await deliver(s, { title: '通知開好了', body: '沒記帳會提醒你', tag: 'hello' })) { state.hello.push(s.id); delete state.error; }

  const day = new Date(+now + 4 * 36e5).toISOString().slice(0, 10); // 台北時間減 4 小時：半夜的提醒算前一天
  if (state.day !== day) Object.assign(state, { day, sent: [] });
  const prefs = read(at('prefs.json'), {}), months = Object.fromEntries(list(at('months')).map(f => [f.slice(0, 7), read(at('months', f)).e || {}]));
  for (const r of L.reminders(prefs)) {
    const due = Date.parse(`${r.at < '04:00' ? L.addDays(day, 1) : day}T${r.at}:00+08:00`), late = +now + 6e4 - due; // 寬限一分鐘
    if (!r.on || late < 0 || late > LATE || state.sent.includes(r.id)) continue;
    const info = L.remind(months, prefs, day, r.id), say = L.sayOwed(info).concat(L.sayBudget(info));
    if (info.missing.length || say.length) {
      const message = { title: info.missing.length ? `${info.missing.join('、')}還沒記` : '記帳提醒', body: say.join('') || '點一下記帳', tag: 'meal' };
      let ok = false; for (const s of subs) if (!state.dead.includes(s.id)) ok = await deliver(s, message) || ok;
      if (!ok) continue; // 一支都沒傳到，下次再試
      delete state.error;
    }
    state.sent.push(r.id);
  }

  if (results.length) state.last = { at: now.toISOString(), results };
  if (JSON.stringify(state) !== before) { fs.mkdirSync(at('push'), { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(state, null, 1) + '\n'); }
  return { results, error: state.error };
}

module.exports = { run };
if (require.main === module) run(process.argv[2] || '.', process.env.JZ_NOW ? new Date(process.env.JZ_NOW) : new Date())
  .then(r => console.log(`送出 ${r.results.length} 則：${r.results.join(' ') || '沒有要傳的'}${r.error ? `（${r.error}）` : ''}`), e => { console.error(e.message); process.exit(1); });
