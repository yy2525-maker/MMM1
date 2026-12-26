'use strict';
{
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nt = n => '$' + Math.round(n).toLocaleString('en-US');
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const now = () => new Date();
  const today = () => L.ymd(now());
  const hm = () => { const d = now(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };

  const S = { whoOpen: {},
    tab: 'today', month: today().slice(0, 7), q: '', qcat: '', kind: 'week', off: 0, pick: '',
    months: {},      // { '2026-12': { id: 紀錄 } }，刪掉的留 x 記號，匯入時才知道那張發票處理過
    prefs: { cats: [] }, state: 'load', sync: { linked: false, fresh: false, err: '', pending: 0 }, im: null, edit: null, mode: '', side: 'out',
  };
  let undoFn = null, toastT = 0;

  // ---- 資料 ----
  let cache = null;
  const all = () => cache || (cache = Object.values(S.months).flatMap(m => Object.entries(m).filter(([, e]) => !e.x).map(([id, e]) => ({ ...e, id }))));
  let spendCache = null, dupCache = null;
  const spend = () => spendCache || (spendCache = all().filter(e => !L.isIncome(e)));
  const dupes = () => dupCache || (dupCache = L.findDupes(spend()));
  const cats = () => [...L.CATS, ...(S.prefs.cats || [])];
  const cat = id => cats().find(c => c.id === id) || L.INCOME.find(c => c.id === id) || { id: 'other', name: '其他' };
  // 分帳的那筆：代墊多少、幫誰、是不是都還了，都從分帳內容算出來
  const owing = e => {
    if (!e.split) return { other: Math.min(e.other || 0, e.amt), who: e.other ? e.who || '' : '', got: e.other ? e.got || '' : '' };
    const d = L.debts(e);
    return { other: d.reduce((n, x) => n + x.a, 0), who: d.map(x => x.who).join('、'), got: d.length && d.every(x => x.got) ? d.map(x => x.got).sort().pop() : '', split: e.split };
  };
  const body = e => ({ d: e.d, t: e.t || '', amt: e.amt, cat: e.cat, place: e.place || '', note: e.note || '', inv: e.inv || '', items: e.items || '', eq: L.calcNote(e.eq, e.amt), seller: e.seller || '', ...owing(e), ok: e.ok || [], b: e.b || '', fx: e.fx || '', c: e.c || Date.now(), x: 0 });

  // changes: [{ id, before, after }]，after 為 null 就是刪除。mark 2 = 復原匯入，之後可以再匯入
  async function commit(changes, mark = 1) {
    if (S.state !== 'ok') { toast('沒存到，請關掉無痕模式'); return false; }
    const by = {}, put = (m, id, v) => { (by[m] = by[m] || {})[id] = v; };
    for (const { id, before, after } of changes) {
      if (before && (!after || after.d.slice(0, 7) !== before.d.slice(0, 7))) put(before.d.slice(0, 7), id, { ...body(before), x: mark });
      if (after) put(after.d.slice(0, 7), id, body(after));
    }
    const old = S.months; S.months = { ...S.months };
    for (const m in by) S.months[m] = { ...S.months[m], ...by[m] };
    changed();
    try { for (const m in by) Backend.saveMonth(m, by[m]); return true; }
    catch (err) {
      S.months = old; changed();
      toast(err?.code === 'quota_exceeded' ? '裝置空間滿了，沒存到' : '沒存到，再試一次');
      return false;
    }
  }
  const revert = (ch, mark) => () => commit(ch.map(c => ({ id: c.id, before: c.after, after: c.before })), mark);
  function changed() { cache = spendCache = dupCache = null; render(); }

  // 設定（分類、預算、每月固定、常買）只寫有改的欄位，免得蓋掉別台裝置存的
  $('st-who-go').onclick = async () => {
    const n = $('st-who').value.trim(); if (!n) return $('st-who').focus();
    if (people().includes(n)) return toast(`${n}已經在名單裡`);
    if (await savePrefs({ people: [...people(), n] })) { $('st-who').value = ''; toast(`加入 ${n}`); }
  };
  $('st-who').onkeydown = ev => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); $('st-who-go').click(); } };
  async function savePrefs(patch) {
    if (S.state !== 'ok') { toast('沒存到，請關掉無痕模式'); return false; }
    const old = S.prefs; S.prefs = { ...old, ...patch }; changed();
    try { Backend.savePrefs(patch); return true; }
    catch { S.prefs = old; changed(); toast('沒存到，再試一次'); return false; }
  }

  // 每月固定：跟儲存庫對過最新紀錄後，把到日子的補記上去。一天只檢查一次，改了項目會再檢查
  let fixing = false, fixedDay = '';
  async function runFixed(force) {
    if (S.state !== 'ok' || !S.sync.fresh || fixing || (!force && fixedDay === today())) return;
    fixedDay = today();
    const due = L.dueFixed(S.prefs.fixed, S.months, today()); if (!due.length) return;
    const ch = due.map((e, i) => ({ id: e.id, before: null, after: { ...e, c: Date.now() + i } }));
    fixing = true; const ok = await commit(ch); fixing = false;
    if (ok) toast(due.length === 1 ? `自動記下 ${title(due[0])} ${nt(due[0].amt)}` : `自動記下 ${due.length} 筆`, revert(ch));
  }

  // 預算：回傳各項目前的狀況，記帳後拿來比對有沒有剛跨過八成或上限
  const waiting = () => L.pendingFixed(S.prefs.fixed, S.months, today());
  const bud = () => L.budget(S.prefs.budget, spend(), waiting(), today());
  const levels = () => { const b = bud(); return [...(b.total ? [{ ...b.total, name: '本月' }] : []), ...b.cats.map(c => ({ ...c, name: cat(c.id).name }))]; };
  const budText = v => v.level === 'over' ? `${v.name}超支 ${nt(-v.left)}` : `${v.name}剩 ${nt(v.left)}`;
  function crossed(before) {
    const was = new Map(before.map(v => [v.name, v.level])), l = levels().filter(v => v.level && v.level !== was.get(v.name));
    return l.length ? '。' + l.map(budText).join('，') : '';
  }

  function toast(text, undo, label = '復原') {
    (document.querySelector('dialog[open]') || document.body).append($('toast')); // 開著的視窗會蓋住外面的東西
    $('toast-t').textContent = text; undoFn = undo || null; $('toast-b').hidden = !undo; $('toast-b').textContent = label; $('toast').hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => $('toast').hidden = true, text.length > 22 ? 9000 : undo ? 7000 : 4000);
  }
  $('toast-b').onclick = () => { const f = undoFn; $('toast').hidden = true; undoFn = null; f && f(); };

  // ---- 共用畫面 ----
  const FOOD = {
    breakfast: '<path class="f" d="M14 38c-3-13 8-14 14-21 6-7 17-8 23-1 5 6 14 5 15 14 1 8-5 9-7 15-3 9-15 11-23 7-7-4-20-3-22-14z" fill="#f1ede2"/><g class="h"><circle cx="40" cy="33" r="11" fill="#ffb800"/><path d="M33 30a8 8 0 0 1 6-5" stroke="#fff3c4" stroke-width="3" fill="none" stroke-linecap="round"/></g>',
    lunch: '<path class="f" d="M32 10c4-6 12-6 16 0l20 33c4 7 0 13-8 13H20c-8 0-12-6-8-13z" fill="#f1ede2"/><g class="h"><path d="M28 38h24v18H28z" fill="#22301f"/><circle cx="40" cy="26" r="4.500" fill="#d9412a"/></g>',
    dinner: '<path class="f" d="M10 30h60c0 14-8 22-17 26H27C18 52 10 44 10 30z" fill="#d9412a"/><g class="h"><path d="M10 30h60c0 2 0 4-.5 6h-59c-.5-2-.5-4-.5-6z" fill="#ffd23f"/><path d="M50 26 66 6M57 27 72 9" stroke="#8a5a2b" stroke-width="3.500" stroke-linecap="round"/><path d="M26 22c-4-5 4-7 0-13M38 22c-4-5 4-7 0-13" stroke="#b9b1a0" stroke-width="3" fill="none" stroke-linecap="round"/></g>',
  };
  const title = e => e.place || e.note || cat(e.cat).name;
  function rowHtml(e, dup, showDay) {
    const c = cat(e.cat), sub = [showDay ? L.md(e.d) : '', e.place || e.note ? c.name : '', e.place && e.note ? e.note : '', e.inv ? '發票' : '', e.fx ? '每月固定' : ''].filter(Boolean).join('・');
    const owe = e.other > 0 ? `<span class="${e.got ? '' : 'owe'}">${e.split ? `分帳・${e.got ? '已收齊' : `${L.debts(e).filter(x => !x.got).length} 人欠你`}` : `${esc(e.who || '別人')}${e.got ? '已還你' : '欠你'}`}</span>` : '';
    const eq = L.calcNote(e.eq, e.amt); // 用加減乘除記的，金額下面留著算式
    return `<li><button class="row" data-edit="${esc(e.id)}"><span class="tag ${c.eat ? 'eat' : c.inc ? 'inc' : ''}" aria-hidden="true">${esc(c.name[0])}</span><span><strong>${esc(title(e))}</strong><em>${[dup ? '<span class="dup">疑似重複</span>' : '', owe, esc(sub)].filter(Boolean).join('・')}</em></span><span class="num ${c.inc ? 'amt-in' : 'amt-out'}">${c.inc ? '+' : ''}${nt(e.amt)}${eq ? `<small>${eq.replace(/-/g, '−').replace(/[+−×÷]/g, '<wbr>$&')}</small>` : ''}${e.other > 0 ? `<small>我的 ${nt(L.mine(e))}</small>` : ''}</span></button></li>`;
  }
  const dupIds = () => new Set(dupes().flatMap(p => [p.keep.id, p.drop.id]));
  const newest = (a, b) => (b.t || '').localeCompare(a.t || '') || (b.c || 0) - (a.c || 0);

  // ---- 今天 ----
  function question(list) {
    const h = now().getHours() + now().getMinutes() / 60, has = id => list.some(e => e.cat === id);
    const due = L.MEALS.filter(m => h >= m.from && !has(m.id));
    const sum = L.total(list);
    if (h < 5) return sum ? `今天花了 ${nt(sum)}` : '昨天記了嗎？';
    if (due.length === 1) return `${due[0].name}花了多少？`;
    if (due.length > 1) return `${due.map(m => m.name).join('、')}還沒記`;
    if (L.MEALS.every(m => has(m.id))) return '三餐都記好了';
    return '都記好了';
  }
  function rToday() {
    const t = today(), every = all().filter(e => e.d === t).sort(newest), list = every.filter(e => !L.isIncome(e)), d = L.toDate(t);
    $('date').textContent = `${d.getMonth() + 1}/${d.getDate()} 週${L.wd(t)}`;
    $('ask').textContent = S.state === 'load' ? '讀取中…' : S.state === 'off' ? '無法存檔' : question(list);
    const rem = L.reminders(S.prefs);
    $('bento').innerHTML = L.MEALS.map((m, i) => {
      const l = list.filter(e => e.cat === m.id), on = l.length > 0, sum = L.total(l);
      const small = !on ? (rem[i].on ? `${rem[i].at} 提醒` : '不提醒') : l.map(e => e.place || e.note).filter(Boolean).join('、') || (sum ? '' : l.some(e => e.other) ? '我幫人付' : '沒花錢');
      return `<button class="${on ? 'on' : 'off'}" data-meal="${m.id}" aria-label="${m.name}，${on ? nt(sum) : '還沒記'}"><svg viewBox="0 0 80 62" aria-hidden="true">${FOOD[m.id]}</svg><span>${m.name}</span><b class="num">${on ? nt(sum) : '還沒記'}</b><small>${esc(small) || '&nbsp;'}</small></button>`;
    }).join('');
    if (document.activeElement !== $('n-cat')) rHint();
    rBudget(); rFavs();
    const left = groups().reduce((n, g) => n + g.left, 0);
    $('owe-top').innerHTML = left ? `<button class="budset" data-owed>別人欠你 ${nt(left)}</button>` : '';
    rAlert();
    $('today-sum').textContent = list.length ? nt(L.total(list)) : '';
    const ds = dupIds();
    $('today-list').innerHTML = every.length ? `<ul>${every.map(e => rowHtml(e, ds.has(e.id))).join('')}</ul>` : `<p class="empty">${S.state === 'ok' ? '還沒有紀錄' : '讀取中'}</p>`;
  }
  const owedSum = l => l.reduce((n, e) => n + Math.min(e.other, e.amt), 0);
  // 常用人：打過的名字都算。在設定新增或移除過之後，照存下來的名單（prefs.people），之後打新名字會自動加進去
  const usedNames = () => [...new Set([...spend()].sort((a, b) => b.d.localeCompare(a.d) || (b.c || 0) - (a.c || 0)).flatMap(e => L.debts(e).map(x => x.who)).filter(Boolean))];
  const people = () => S.prefs.people || usedNames();
  const remember = (...who) => { const more = S.prefs.people ? who.filter(n => n && !S.prefs.people.includes(n)) : []; return more.length ? savePrefs({ people: [...S.prefs.people, ...more] }) : true; };
  const byTimes = () => { const n = {}; for (const e of spend()) for (const x of L.debts(e)) n[x.who] = (n[x.who] || 0) + 1; return [...people()].sort((a, b) => (n[b] || 0) - (n[a] || 0)); };
  const whoChips = (box, input) => $(box).innerHTML = byTimes().slice(0, 12).map(n => `<button type="button" data-who="${esc(n)}" aria-pressed="${n === $(input).value.trim()}">${esc(n)}</button>`).join('');
  // 每個人一組：還沒還的、還欠多少、一共幫他付過多少
  function groups() {
    const m = new Map();
    for (const e of spend()) for (const x of L.debts(e)) {
      const g = m.get(x.who) || { who: x.who, name: x.who || '沒寫名字', owe: [], left: 0, all: 0 };
      g.all += x.a; if (!x.got) { g.owe.push({ e, a: x.a }); g.left += x.a; } m.set(x.who, g);
    }
    for (const g of m.values()) g.owe.sort((a, b) => a.e.d.localeCompare(b.e.d));
    return [...m.values()].sort((a, b) => b.left - a.left || b.all - a.all);
  }
  function rOwed(hide) {
    const gs = hide ? [] : groups(), due = gs.filter(g => g.left), one = due.length === 1;
    const line = (g, { e, a }) => { const had = e.split ? L.ate(e.split, g.who) : ''; return `<li class="owe-row"><button data-edit="${esc(e.id)}"><strong>${nt(a)}</strong><span class="mute">${L.md(e.d)}・${esc(title(e))}${had && had !== title(e) ? `・${esc(had)}` : ''}</span></button><button class="ghost" data-got="${esc(e.id)}" data-p="${esc(g.who)}">收到了</button></li>`; };
    const person = g => !g.left ? `<li class="who-done"><strong>${esc(g.name)}</strong><span class="mute">已還清・累計 ${nt(g.all)}</span></li>` :
      `<li><details class="who" data-name="${esc(g.who)}"${(S.whoOpen[g.who] ?? one) ? ' open' : ''}><summary><span><strong>${esc(g.name)}</strong> 欠你 <b class="num">${nt(g.left)}</b><small>${g.owe.length} 筆</small></span></summary><ul>${g.owe.map(x => line(g, x)).join('')}</ul><p class="mute">累計 ${nt(g.all)}・已收 ${nt(g.all - g.left)}</p>${g.owe.length > 1 ? `<button class="solid" data-gotall="${esc(g.who)}">全部收到</button>` : ''}</details></li>`;
    const sum = due.reduce((n, g) => n + g.left, 0);
    $('owed').innerHTML = gs.length ? `<details class="all"${S.owedOpen ? ' open' : ''}><summary><span>${sum ? `別人欠你 <b class="num">${nt(sum)}</b>（${due.length} 人）` : '別人都還你了'}</span></summary><ul>${gs.map(person).join('')}</ul></details>` : '';
    const d = $('owed').firstElementChild; if (!d) return;
    d.ontoggle = ev => { if (ev.target === d) S.owedOpen = d.open; };
    for (const w of d.querySelectorAll('details.who')) w.ontoggle = () => S.whoOpen[w.dataset.name] = w.open;
  }
  async function gotAll(who) {
    const g = groups().find(x => x.who === who); if (!g?.owe.length) return;
    const ch = g.owe.map(({ e }) => ({ id: e.id, before: e, after: repaid(e, who) }));
    if (await commit(ch)) toast(`收到 ${g.name}還的 ${nt(g.left)}`, revert(ch));
  }
  const repaid = (e, who) => e.split ? { ...e, split: { ...e.split, got: { ...e.split.got, [who]: today() } } } : { ...e, got: today() };
  async function gotBack(id, who) {
    const e = spend().find(x => x.id === id), x = e && L.debts(e).find(d => d.who === who && !d.got); if (!x) return;
    const ch = [{ id, before: e, after: repaid(e, who) }];
    if (await commit(ch)) toast(`收到 ${who || '別人'}還的 ${nt(x.a)}`, revert(ch));
  }
  function rAlert() {
    const n = dupes().length;
    $('alert-today').innerHTML = S.state === 'off' ? '<p class="empty" style="margin-bottom:22px">請關掉無痕模式再打開</p>' : syncAlert() + (n ? `<button class="alert" data-dup>${n} 組疑似重複</button>` : '');
  }
  // 同步出狀況才說，平常不占位置
  const SYNC = {
    key: '金鑰失效，先存在這台裝置', repo: '金鑰看不到紀錄儲存庫，尚未上傳', write: '金鑰不能存檔，尚未上傳',
    public: '紀錄儲存庫變公開了，已停止上傳。請改回 Private', data: '有檔案讀不懂，暫停上傳。請到專案對話說一聲',
  };
  function syncAlert() {
    const s = S.sync;
    if (!s.linked) return '<button class="alert calm" data-link data-go="連接">紀錄只在這台裝置</button>';
    if (SYNC[s.err]) return `<button class="alert" ${s.err === 'data' || s.err === 'public' ? 'data-sync data-go="再試"' : 'data-link data-go="重新連接"'}>${SYNC[s.err]}</button>`;
    return s.err && s.pending ? `<p class="mute" style="margin-bottom:14px">${s.pending} 筆等網路上傳</p>` : '';
  }
  const syncText = () => { const s = S.sync; return !s.linked ? '只存在這台裝置' : SYNC[s.err] ? SYNC[s.err] : s.err ? `連不上 GitHub${s.pending ? `，${s.pending} 筆待上傳` : ''}` : s.pending ? `上傳中 ${s.pending} 筆` : s.fresh ? `已同步到 ${s.repo}` : '同步中'; };
  function rBudget() {
    const b = bud(), t = b.total, warn = b.cats.filter(c => c.level).sort((x, y) => x.left - y.left);
    const lines = warn.slice(0, 2).map(c => `<em>${esc(budText({ ...c, name: cat(c.id).name }))}</em>`).join('') + (warn.length > 2 ? `<em>另 ${warn.length - 2} 類快到上限</em>` : '');
    $('budget').innerHTML = S.state !== 'ok' ? '' : !t && !b.cats.length ? '<button class="budset" data-budget>設定預算</button>' :
      `<button class="bud ${t?.level || ''}" data-budget>${t ? `<span>${t.level === 'over' ? '本月超支' : '本月剩'}</span><b class="num">${nt(Math.abs(t.left))}</b><i><i style="width:${Math.min(100, t.pct * 100)}%"></i></i><small>預算 ${nt(t.limit)}・剩 ${b.days} 天${t.left > 0 ? `・每天 ${nt(b.perDay)}` : ''}${t.wait ? `・已扣固定 ${nt(t.wait)}` : ''}</small>` : ''}${lines || (t ? '' : '<span>預算內</span>')}</button>`;
  }
  const favs = () => L.frequent(spend(), S.prefs.favs, S.prefs.hide, today());
  function rFavs() {
    const l = favs();
    $('favs').innerHTML = l.length ? `<h2>常買</h2><div class="chips">${l.map((f, i) => `<button data-fav="${i}">${esc(f.note || f.place)} <b class="num">${nt(f.amt)}</b></button>`).join('')}</div>` : '';
  }
  async function tapFav(i) {
    const f = favs()[i]; if (!f) return;
    const was = levels(), e = { id: uid(), d: today(), t: hm(), amt: f.amt, cat: f.cat, place: f.place || '', note: f.note || '', c: Date.now() }, ch = [{ id: e.id, before: null, after: e }];
    if (await commit(ch)) toast(`記下 ${title(e)} ${nt(e.amt)}${crossed(was)}`, revert(ch));
  }
  const places = () => { const seen = new Map(); for (const e of [...spend()].sort((a, b) => b.d.localeCompare(a.d))) if (e.place) seen.set(e.place, (seen.get(e.place) || 0) + 1); return seen; };
  const dayName = d => { const n = L.dayDiff(today(), d); return n === 0 ? '今天' : n === 1 ? '昨天' : n === 2 ? '前天' : `${L.md(d)}（${L.wd(d)}）`; };
  const names = () => [...places().keys()].filter(p => p.length <= 12);
  const digits = el => { const v = el.value.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248)).replace(/[^\d]/g, ''); if (v !== el.value) el.value = v; return v; };
  // 金額可以打算式，例如 150+50×2。回傳整理過的字，用 L.calc 算
  const plus = el => { const old = el.value, v = L.tidy(old); if (v !== old) { const at = el.selectionStart - (old.length - v.length); el.value = v; if (document.activeElement === el) el.setSelectionRange(at, at); } return v; };
  for (const box of document.querySelectorAll('[data-ops]')) { // iPhone 的數字鍵盤沒有這些符號
    box.innerHTML = [['+', '＋', '加'], ['-', '－', '減'], ['×', '×', '乘'], ['÷', '÷', '除']].map(([v, t, n]) => `<button type="button" data-op="${v}" aria-label="${n}">${t}</button>`).join('');
    box.onmousedown = ev => ev.preventDefault(); // 不要讓鍵盤收起來
    box.onclick = ev => {
      const op = ev.target.dataset.op, el = $(box.dataset.ops), v = plus(el); if (!op) return;
      if (v) { el.value = v.replace(/[+\-×÷.]$/, '') + op; el.dispatchEvent(new Event('input')); }
      el.focus();
    };
  }
  function defaultCat() { const h = now().getHours() + now().getMinutes() / 60, m = L.mealAt(h); return L.MEALS.some(x => x.id === m) && !all().some(x => x.d === today() && x.cat === m) ? m : 'drink'; }
  // 「買了什麼」裡也認得日期、店名和金額，所以「昨天 便當 120」一次打完也可以。分類會先猜，選過就照選的
  let catPicked = false;
  function draft() {
    const text = $('quick').value.trim(), a = plus($('n-amt')), n = a ? L.calc(a) : 0;
    const p = L.parseQuick(`${text} ${n || ''}`, { now: now(), cats: [...cats(), ...L.INCOME], places: names() });
    if (a) { p.amt = n > 0 ? n : null; p.eq = L.calcNote(a, n); }
    p.cat = catPicked ? $('n-cat').value : text ? p.cat : defaultCat();
    if ($('n-other').checked && p.amt && !L.isIncome(p)) { p.other = p.amt; p.who = $('n-who').value.trim(); }
    return p;
  }
  const opt = (c, sel) => `<option value="${esc(c.id)}"${c.id === sel ? ' selected' : ''}>${esc(c.name)}</option>`;
  const catOpts = sel => `<optgroup label="花費">${cats().map(c => opt(c, sel)).join('')}</optgroup><optgroup label="收入">${L.INCOME.map(c => opt(c, sel)).join('')}</optgroup>`;
  function rHint() {
    const p = draft(), sel = $('n-cat'), opts = catOpts('');
    if (sel.dataset.o !== opts) { sel.innerHTML = opts; sel.dataset.o = opts; }
    if (sel.value !== p.cat) sel.value = p.cat;
    const more = [p.d !== today() ? dayName(p.d) : '', p.place, !$('n-amt').value && p.amt ? nt(p.amt) : ''].filter(Boolean);
    const add = L.isCalc($('n-amt').value) ? (p.amt ? `= ${nt(p.amt)}` : '要大於 0') : '';
    $('hint').textContent = add ? [add, ...more].join('・') : more.length ? '會記：' + more.join('・') : L.isIncome(p) ? '記成收入' : '';
    $('hint').classList.toggle('amt-in', !add && !more.length && !!L.isIncome(p));
  }
  const clearDraft = () => { $('n-ops').hidden = document.activeElement !== $('n-amt'); $('quick').value = $('n-amt').value = $('n-who').value = ''; $('n-other').checked = false; $('n-who').hidden = $('n-whos').hidden = true; catPicked = false; rHint(); };
  const rNWho = () => { const on = $('n-other').checked; $('n-who').hidden = !on; $('n-whos').hidden = !on; if (on) whoChips('n-whos', 'n-who'); };
  $('n-other').onchange = () => { rNWho(); rHint(); };
  $('n-who').oninput = () => { rNWho(); rHint(); };
  $('n-whos').onclick = ev => { const n = ev.target.dataset.who; if (n) { $('n-who').value = n; rNWho(); rHint(); } };
  $('quick').oninput = $('n-amt').oninput = rHint;
  $('n-cat').onchange = () => { catPicked = true; };
  $('n-amt').onfocus = () => $('n-ops').hidden = false; // 記完才收起來，中途收會讓下面的按鈕跳動
  $('quick').onkeydown = ev => { if (ev.key === 'Enter' && !ev.isComposing && !draft().amt) { ev.preventDefault(); $('n-amt').focus(); } };
  $('n-more').onclick = () => openSheet({ ...draft(), t: '' }, '', true);
  $('say').onsubmit = async ev => {
    ev.preventDefault();
    const p = draft();
    if (!p.amt) { $('n-amt').focus(); return toast(L.isCalc($('n-amt').value) ? '要大於 0' : '先填金額'); }
    const old = [$('quick').value, $('n-amt').value, catPicked, p.cat], wasOther = [$('n-other').checked, $('n-who').value];
    const e = { ...p, id: uid(), t: p.d === today() ? hm() : '', c: Date.now() }, ch = [{ id: e.id, before: null, after: e }];
    const was = levels(); clearDraft();
    if (await commit(ch)) { rHint(); await remember(e.who); toast(`記下 ${title(e)} ${nt(e.amt)}${crossed(was)}`, revert(ch)); }
    else { [$('quick').value, $('n-amt').value, catPicked] = old; [$('n-other').checked, $('n-who').value] = wasOther; rNWho(); rHint(); $('n-cat').value = old[3]; }
  };

  // ---- 明細 ----
  function rList() {
    const [y, m] = S.month.split('-').map(Number), text = S.q.trim();
    $('m-name').textContent = text ? '全部紀錄' : `${y} 年 ${m} 月`; $('m-prev').disabled = !!text; $('m-next').disabled = !!text || S.month >= today().slice(0, 7);
    const mon = all().filter(e => e.d.startsWith(S.month));
    const pairs = text ? [] : dupes(), out = l => L.total(l.filter(e => !L.isIncome(e))), inc = l => L.total(l.filter(L.isIncome));
    $('pairs').innerHTML = pairs.length ? `<h2>${pairs.length} 組疑似重複</h2>` + pairs.slice(0, 30).map((p, i) => `<div class="pair"><b class="num" style="font-size:20px">${nt(p.keep.amt)}</b><ul>${[p.keep, p.drop].map(e => `<li>${esc(title(e))}<small>${esc([`${L.md(e.d)}（${L.wd(e.d)}）`, cat(e.cat).name, e.place && e.note ? e.note : '', e.inv ? '發票 ' + e.inv : '手動'].filter(Boolean).join('・'))}</small></li>`).join('')}</ul><div class="two"><button class="solid" data-merge="${i}">合併</button><button class="ghost" data-keep="${i}">都留</button></div></div>`).join('') : '';
    rOwed(!!text);
    const sel = $('q-cat');
    if (document.activeElement !== sel) sel.innerHTML = `<option value="">全部分類</option>` + catOpts(S.qcat);
    const hit = (text ? L.search(all(), text, id => cat(id).name) : mon).filter(e => !S.qcat || e.cat === S.qcat);
    const show = text ? hit : mon; $('m-sum').textContent = nt(out(show)); const forOthers = owedSum(show.filter(e => e.other > 0));
    $('m-inc').innerHTML = [inc(show) ? `<span class="amt-in">收入 ${nt(inc(show))}</span>` : '', forOthers ? `我幫人付 ${nt(forOthers)}` : ''].filter(Boolean).join('　');
    const days = {}; for (const e of hit) (days[e.d] = days[e.d] || []).push(e);
    const keys = Object.keys(days).sort().reverse(), ds = dupIds(); let left = 300;
    $('days').innerHTML = keys.length ? (text || S.qcat ? `<p class="mute" style="margin-bottom:12px">${hit.length} 筆${hit.length > 1 && out(hit) && !inc(hit) ? `・平均 ${nt(out(hit) / hit.length)}` : ''}${S.qcat && !text ? `・共 ${nt(out(hit) + inc(hit))}` : ''}</p>` : '') + keys.map(d => left <= 0 ? '' : (left -= days[d].length, `<div class="day"><header><span>${d.slice(0, 4) !== today().slice(0, 4) ? d.slice(0, 4) + '/' : ''}${L.md(d)}（${L.wd(d)}）</span><span class="num">${inc(days[d]) ? `<span class="amt-in">+${nt(inc(days[d]))}</span>　` : ''}${out(days[d]) || !inc(days[d]) ? `<span class="amt-out">${nt(out(days[d]))}</span>` : ''}</span></header><ul>${days[d].sort(newest).map(e => rowHtml(e, ds.has(e.id))).join('')}</ul></div>`)).join('') : `<p class="empty">${text || S.qcat ? '找不到' : '還沒有紀錄'}</p>`;
  }
  const shiftMonth = n => { const [y, m] = S.month.split('-').map(Number); S.month = L.ymd(new Date(y, m - 1 + n, 1)).slice(0, 7); rList(); };
  $('m-prev').onclick = () => shiftMonth(-1); $('m-next').onclick = () => shiftMonth(1);
  $('q').oninput = () => { S.q = $('q').value; rList(); };
  $('q-cat').onchange = () => { S.qcat = $('q-cat').value; rList(); };
  async function resolvePair(i, same) {
    const p = dupes()[i]; if (!p) return;
    const ch = same
      ? [{ id: p.keep.id, before: p.keep, after: L.merge(p.keep, p.drop) }, { id: p.drop.id, before: p.drop, after: null }]
      : [{ id: p.keep.id, before: p.keep, after: { ...p.keep, ok: [...(p.keep.ok || []), p.drop.id] } }];
    if (await commit(ch)) toast(same ? '已合併' : '都留下了', revert(ch));
  }

  // ---- 分析 ----
  // 每月用月曆看。一列是一週，從週一開始，跟每週分析同一種算法。顏色照當月花費的排名分四級，一兩天的大筆才不會把其他天都洗白
  const short = n => n < 10000 ? Math.round(n).toLocaleString('en-US') : (n < 100000 ? (n / 10000).toFixed(1).replace('.0', '') : Math.round(n / 10000)) + '萬';
  function calHtml(s, pick) {
    const t = today(), n = {}, rank = Object.values(s.byDay).filter(v => v > 0).sort((a, b) => a - b);
    for (const e of s.cur) n[e.d] = (n[e.d] || 0) + 1;
    const level = v => v > 0 ? Math.ceil((rank.lastIndexOf(v) + 1) / rank.length * 4) : 0;
    const cell = d => {
      const v = s.byDay[d], has = d in s.byDay;
      return `<button data-pick="${d}" class="${has ? 'h' + level(v) : ''}${d === t ? ' now' : ''}${d > t ? ' later' : ''}" aria-pressed="${d === pick}" aria-label="${L.md(d)}（${L.wd(d)}）${has ? `${nt(v)}，${n[d]} 筆` : '沒有花費'}"><span>${+d.slice(8)}</span><b class="num">${has ? short(v) : ''}</b></button>`;
    };
    return `<div class="cal"><div class="wk" aria-hidden="true">${[...'一二三四五六日'].map(w => `<span>${w}</span>`).join('')}</div><div class="days">${s.days.map(cell).join('').replace('<button', `<button style="grid-column:${(L.toDate(s.a).getDay() + 6) % 7 + 1}"`)}</div></div>`;
  }
  function rStats() {
    const t = today(), s = L.stats(spend(), S.kind, S.off, t), wk = S.kind === 'week';
    $('s-week').setAttribute('aria-pressed', wk); $('s-month').setAttribute('aria-pressed', !wk);
    const name = S.off === 0 ? '這' + (wk ? '週' : '個月') : S.off === -1 ? '上' + (wk ? '週' : '個月') : '';
    const range = wk ? `${L.md(s.a)} 到 ${L.md(s.b)}` : `${s.a.slice(0, 4)} 年 ${+s.a.slice(5, 7)} 月`;
    $('p-name').textContent = name ? `${name}　${range}` : range; $('p-next').disabled = S.off >= 0;
    $('p-sum').textContent = nt(s.sum);
    const diff = s.sum - s.prevSum, prevName = wk ? '前週' : '前月';
    $('p-diff').textContent = !s.prevAny ? `日均 ${nt(s.avg)}` : `比${prevName}${s.live ? '同期' : ''}${diff === 0 ? '一樣' : (diff > 0 ? '多 ' : '少 ') + nt(Math.abs(diff))}・日均 ${nt(s.avg)}`;
    const B = S.prefs.budget || {}, lim = wk ? {} : Object.fromEntries((B.by || []).filter(x => x.amt > 0).map(x => [x.c, x.amt])), rest = B.total - s.sum;
    $('p-bud').textContent = wk || !(B.total > 0) ? '' : `${rest < 0 ? '超支' : s.live ? '預算剩' : '比預算省'} ${nt(Math.abs(rest))}`;

    const top = L.niceMax(Math.max(0, ...Object.values(s.byDay))), pick = s.days.includes(S.pick) ? S.pick : '';
    const pl = pick ? s.cur.filter(e => e.d === pick) : [], maxDay = Object.entries(s.byDay).sort((a, b) => b[1] - a[1])[0];
    if (!wk) {
      const l = pick ? all().filter(e => e.d === pick).sort(newest) : [], ds = dupIds();
      $('chart').innerHTML = calHtml(s, pick) + (pick ? `<div class="day" id="cal-day"><header><span>${L.md(pick)}（${L.wd(pick)}）</span><span class="num amt-out">${nt(L.total(pl))}</span></header>${l.length ? `<ul>${l.map(e => rowHtml(e, ds.has(e.id))).join('')}</ul>` : '<p class="empty">這天沒有紀錄</p>'}</div>` :
        `<p class="mute" style="margin-top:10px">點日期看明細</p>`);
    } else $('chart').innerHTML = !s.cur.length ? `<p class="empty">還沒有紀錄</p>` :
      `<div class="read">${pick ? `<span>${L.md(pick)}（${L.wd(pick)}）<b class="num">${nt(L.total(pl))}</b>，${pl.length} 筆</span>${pl.length ? `<button data-day="${pick}">明細</button>` : ''}` : `<span class="mute">點長條看當天</span>`}</div>
      <div class="chart"><div class="plot ${pick ? 'pick' : ''}"><u style="top:0"></u><u style="top:50%"></u>${s.days.map(d => `<button data-pick="${d}" aria-pressed="${d === pick}" aria-label="${L.md(d)} ${nt(s.byDay[d] || 0)}"><i style="height:${(s.byDay[d] || 0) / top * 100}%"></i></button>`).join('')}${s.avg > top * .04 ? `<s style="bottom:${s.avg / top * 100}%"></s>` : ''}</div>
      <div class="ticks num" aria-hidden="true"><span style="bottom:100%">${top.toLocaleString('en-US')}</span><span style="bottom:50%">${(top / 2).toLocaleString('en-US')}</span></div>
      <div class="xs" aria-hidden="true">${s.days.map(d => `<span>${L.wd(d)}</span>`).join('')}</div></div>
      <p class="mute" style="margin-top:6px">虛線＝日均 ${nt(s.avg)}</p>`;

    const big = s.cats[0]?.amt || 1;
    $('cats').innerHTML = s.cats.length ? s.cats.map(c => {
      const dv = c.amt - c.prev;
      return `<button class="cat" data-cat="${esc(c.id)}"><span>${esc(cat(c.id).name)}<small>${Math.round(c.amt / s.sum * 100)}%${s.prevAny && dv ? `・${dv > 0 ? '多' : '少'} ${nt(Math.abs(dv))}` : ''}</small>${lim[c.id] ? `<small class="${c.amt > lim[c.id] ? 'warn' : ''}" style="display:block;margin:0">${c.amt > lim[c.id] ? '超支' : '上限剩'} ${nt(Math.abs(lim[c.id] - c.amt))}</small>` : ''}</span><b class="num">${nt(c.amt)}</b><span class="t"><i style="width:${c.amt / big * 100}%"></i></span></button>`;
    }).join('') : '<p class="empty">還沒有紀錄</p>';

    $('avg').innerHTML = s.meals.some(m => m.n) ? `<h2>每餐平均</h2><div class="avg">${s.meals.map(m => `<div><span>${m.name}</span><b class="num">${m.n ? nt(m.avg) : '—'}</b><small>${m.n} 天</small></div>`).join('')}</div>` : '';

    const sv = wk ? [] : L.savings(all(), t), one = sv.find(x => x.m === s.a.slice(0, 7)), sign = n => (n < 0 ? '-' : '') + nt(Math.abs(n));
    $('save').innerHTML = wk ? '' : `<h2>存了多少</h2>` + (!sv.some(x => x.inc) ? '<p class="empty">記了收入才算得出來<br><button class="solid" data-income style="margin-top:12px">記一筆收入</button></p>' :
      (one ? `<p class="saved"><span>${one.inc ? (one.save < 0 ? '花超過收入' : `${name || range}${one.m === t.slice(0, 7) ? '目前' : ''}存下`) : `${name || range}沒記收入`}</span><b class="num">${one.inc ? nt(Math.abs(one.save)) : ''}</b></p>` : '') +
      `<table><thead><tr><th>月份</th><th>收入</th><th>花費</th><th>存下</th></tr></thead><tbody>${sv.filter(x => x.any).map(x => `<tr${x === one ? ' class="on"' : ''}><th scope="row">${x.m.slice(0, 4) !== t.slice(0, 4) ? x.m.slice(0, 4) + '/' : ''}${+x.m.slice(5)}月</th><td class="${x.inc ? 'amt-in' : ''}">${x.inc ? nt(x.inc) : '—'}</td><td class="amt-out">${nt(x.out)}</td><td><b>${x.inc ? sign(x.save) : ''}</b></td></tr>`).join('')}</tbody></table>`);

    const notes = [];
    if (s.cats.length) {
      const eat = s.cats.filter(c => cat(c.id).eat).reduce((n, c) => n + c.amt, 0);
      if (eat) notes.push(`吃喝 ${nt(eat)}（${Math.round(eat / s.sum * 100)}%）`);
      const up = s.prevAny && [...s.cats].sort((a, b) => (b.amt - b.prev) - (a.amt - a.prev))[0];
      if (up && up.amt > up.prev) notes.push(`${cat(up.id).name}多了 ${nt(up.amt - up.prev)}`);
      const total3 = L.MEALS.length * s.past;
      if (s.missed > total3 / 2) notes.push('漏記很多，僅供參考');
      else if (s.missed) notes.push(`漏記 ${s.missed} 餐`);
      const others = owedSum(s.cur.filter(e => e.other > 0));
      if (others) notes.push(`我幫人付 ${nt(others)}（不算在總額）`);
      const dn = dupes().filter(p => p.drop.d >= s.a && p.drop.d <= s.b);
      if (dn.length) notes.push(`${dn.length} 組疑似重複，可能多算 ${nt(L.total(dn.map(p => p.drop)))}`);
    }
    $('notes').innerHTML = notes.length ? `<h2>重點</h2><ul class="notes">${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
  }
  $('s-week').onclick = () => { S.kind = 'week'; S.off = 0; S.pick = ''; rStats(); };
  $('s-month').onclick = () => { S.kind = 'month'; S.off = 0; S.pick = ''; rStats(); };
  $('p-prev').onclick = () => { S.off--; S.pick = ''; rStats(); }; $('p-next').onclick = () => { S.off++; S.pick = ''; rStats(); };

  // ---- 匯入 ----
  function learned() { const m = {}; for (const e of [...all()].sort((a, b) => (a.c || 0) - (b.c || 0))) if (e.inv && e.place) m[L.shopKey(e.place)] = e.cat; return m; }
  function preview(texts) {
    const map = new Map(); let voided = 0, bad = 0, fail = 0;
    for (const t of texts) { const r = L.parseInvoices(t); if (!r) { fail++; continue; } voided += r.voided; bad += r.bad; for (const v of r.list) map.set(v.inv, v); }
    $('im-err').textContent = '';
    if (fail === texts.length) { $('im-err').textContent = '找不到發票，請選財政部的 CSV'; return; }
    const seen = new Set(Object.values(S.months).flatMap(m => Object.values(m)).filter(e => e.inv && e.x !== 2).map(e => e.inv));
    const fresh = [...map.values()].filter(v => !seen.has(v.inv)), learn = learned(), batch = uid();
    const list = fresh.map((v, i) => ({ id: batch + i.toString(36), d: v.d, t: '', amt: v.amt, cat: L.guessInvoice(v, learn), place: v.shop.replace(/股份有限公司|有限公司/, ''), note: v.items.filter(i => i.a >= 0).map(i => i.n).join('、').slice(0, 60), inv: v.inv, items: v.items.map(i => `${i.n} ${nt(i.a)}`).join('\n').slice(0, 600), b: batch, c: Date.now() + i, allow: v.allow }));
    S.im = { list, old: map.size - fresh.length, voided, bad, fail };
    rImport();
  }
  function rImport() {
    const im = S.im; $('im-start').hidden = !!im; $('im-prev').hidden = !im;
    if (!im) return;
    const ids = new Set(im.list.map(e => e.id)), dup = new Map(L.findDupes([...spend(), ...im.list]).filter(p => ids.has(p.keep.id) !== ids.has(p.drop.id)).map(p => ids.has(p.drop.id) ? [p.drop.id, p.keep] : [p.keep.id, p.drop]));
    const list = [...im.list].sort((a, b) => dup.has(b.id) - dup.has(a.id));
    const facts = [im.old && `略過 ${im.old} 張舊的`, im.voided && `略過 ${im.voided} 張作廢`, im.bad && `略過 ${im.bad} 張不完整`, im.fail && `${im.fail} 個檔案讀不出`, im.list.some(e => e.allow) && `${im.list.filter(e => e.allow).length} 張有折讓，請核對`].filter(Boolean);
    $('im-prev').innerHTML = `<h2>${im.list.length ? `${im.list.length} 張新發票・${nt(L.total(im.list))}` : '沒有新發票'}</h2><div class="sum mute">${facts.map(f => `<span>${esc(f)}</span>`).join('')}</div>
      ${dup.size ? `<p class="warn" style="margin-bottom:6px">${dup.size} 張疑似重複</p>` : ''}
      ${list.slice(0, 300).map(e => `<div class="prow"><div><strong>${esc(e.place || '沒有店名')}</strong><span class="mute">${L.md(e.d)}（${L.wd(e.d)}）${esc(e.note ? '・' + e.note.slice(0, 22) : '')}</span>${dup.has(e.id) ? `<div class="dup" style="font-size:14px">疑似重複：${esc(L.md(dup.get(e.id).d) + ' ' + title(dup.get(e.id)))}</div>` : ''}</div><div style="text-align:right"><b class="num" style="font-size:18px">${nt(e.amt)}</b><div class="sel"><select data-imcat="${esc(e.id)}" aria-label="${esc(e.place)} 的分類">${cats().map(c => `<option value="${esc(c.id)}"${c.id === e.cat ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div></div></div>`).join('')}
      ${list.length > 300 ? `<p class="mute" style="padding:12px 0">另有 ${list.length - 300} 張</p>` : ''}
      <div class="go"><button class="ghost" id="im-cancel">${im.list.length ? '取消' : '返回'}</button>${im.list.length ? `<button class="solid" id="im-ok">匯入 ${im.list.length} 張</button>` : ''}</div>`;
    $('main').scrollTop = 0;
  }
  async function readFiles(files) {
    if (!files.length) return;
    if (S.state !== 'ok') { $('im-err').textContent = '請關掉無痕模式'; return; }
    try { preview(await Promise.all([...files].map(async f => L.decode(await f.arrayBuffer())))); }
    catch { $('im-err').textContent = '讀取失敗，再選一次'; }
    $('file').value = '';
  }
  $('file').onchange = ev => readFiles(ev.target.files);
  for (const t of ['dragover', 'dragleave', 'drop']) $('drop').addEventListener(t, ev => { ev.preventDefault(); $('drop').classList.toggle('over', t === 'dragover'); if (t === 'drop') readFiles(ev.dataTransfer.files); });
  $('paste-go').onclick = () => { if (S.state !== 'ok') return $('im-err').textContent = '請關掉無痕模式'; if ($('paste').value.trim()) preview([$('paste').value]); };
  async function doImport() {
    const btn = $('im-ok'), list = S.im.list.map(({ allow, ...e }) => e), ch = list.map(e => ({ id: e.id, before: null, after: e }));
    btn.disabled = true; btn.textContent = '匯入中…';
    if (!await commit(ch)) { btn.disabled = false; btn.textContent = `匯入 ${list.length} 張`; return; }
    const mine = new Set(list.map(e => e.id)), n = dupes().filter(p => mine.has(p.keep.id) || mine.has(p.drop.id)).length;
    S.im = null; $('paste').value = ''; S.month = list.reduce((m, e) => e.d > m ? e.d : m, '').slice(0, 7); S.q = S.qcat = ''; $('q').value = '';
    rImport(); go('list');
    toast(`匯入 ${list.length} 張` + (n ? `，${n} 組疑似重複` : ''), revert(ch, 2));
  }

  // ---- 掃描發票 ----
  const say = t => { $('scan-say').textContent = t; };
  let seen = {}, since = 0;
  function stopScan() { Scan.stop(); $('cam').hidden = true; $('cam-go').hidden = false; $('cam-v').srcObject = null; }
  // 左邊那個有號碼和金額；右邊的是品項後半段，不一定同一格讀到，所以記著
  function onCodes(codes, still) {
    for (const b of codes) seen[b[0] === 42 && b[1] === 42 ? 'right' : L.parseQr([b]) ? 'left' : 'bad'] = b;
    if (!seen.left) return say(seen.right ? '左邊那個也要入鏡' : '這不是發票 QR Code');
    const r = L.parseQr([seen.left, seen.right].filter(Boolean));
    if (!still && !seen.right && r.items.length < r.count) { // 多等一下右邊那個
      since ||= Date.now();
      if (Date.now() - since < 1500) return say('右邊那個也放進來');
    }
    found(r);
  }
  function found(r) {
    stopScan(); seen = {}; since = 0;
    if (S.state !== 'ok') return say('請關掉無痕模式');
    const had = all().find(e => e.inv === r.inv);
    if (had) { say(`記過了：${L.md(had.d)} ${title(had)} ${nt(had.amt)}`); return openEntry(had); }
    const known = [...spend()].sort((a, b) => (b.c || 0) - (a.c || 0)).find(e => e.seller === r.seller && e.place);
    const goods = r.items.filter(i => i.a >= 0), place = known?.place || '';
    const e = { d: r.d, amt: r.amt || '', place, note: goods.map(i => i.n).join('、').slice(0, 60), inv: r.inv, seller: r.seller, items: r.items.map(i => `${i.n} ${nt(i.a)}`).join('\n').slice(0, 600),
      cat: known && !/超商|7-?11|全家|全聯|萊爾富|家樂福/i.test(place) ? known.cat : L.guessInvoice({ shop: place, items: r.items }, {}) };
    if (r.amt) { const p = L.findDupes([...spend(), { ...e, id: 'scan-new' }]).find(p => p.keep.id === 'scan-new' || p.drop.id === 'scan-new'); if (p) e.twin = p.keep.id === 'scan-new' ? p.drop : p.keep; }
    say('讀到了，確認後存');
    openSheet(e);
  }
  const noCam = () => say('相機打不開。請允許相機，或用「拍照或選照片」');
  $('cam-go').onclick = async () => {
    seen = {}; since = 0; say('對準兩個 QR Code');
    if (!navigator.mediaDevices?.getUserMedia) return noCam();
    $('cam').hidden = false; $('cam-go').hidden = true;
    try { await Scan.start($('cam-v'), c => onCodes(c)); }
    catch (err) { stopScan(); err.message === 'load' ? say('沒下載到，請確認網路') : noCam(); }
  };
  $('cam-stop').onclick = () => { stopScan(); say(''); };
  $('shot').onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    stopScan(); seen = {}; since = 0; say('讀取中…');
    try { const c = await Scan.photo(f); if (!c.length) say('找不到 QR Code，拍近一點'); else onCodes(c, true); }
    catch (err) { say(err.message === 'load' ? '沒下載到，請確認網路' : '照片打不開'); }
    ev.target.value = '';
  };
  document.addEventListener('visibilitychange', () => document.hidden && stopScan());

  // ---- 記一筆 ----
  // mode：'' 新的一筆、'edit' 改一筆、'fixed' 新增每月固定、'fixedit' 改每月固定
  let fromHome = false, sheetPicked = false;
  const isFixed = () => S.mode.startsWith('fix');
  const inFavs = e => (S.prefs.favs || []).some(f => L.favKey(f) === L.favKey(e));
  function openSheet(e, mode = '', home) {
    S.mode = mode; S.edit = mode === 'edit' || mode === 'fixedit' ? e : null; fromHome = !!home; sheetPicked = !!(S.edit || e.cat); S.catTouched = !!S.edit; forget('f');
    S.side = L.isIncome(e) ? 'in' : 'out';
    $('f-amt').value = L.calcNote(e.eq, e.amt) || (e.amt === 0 || e.amt ? e.amt : ''); rSum(); $('f-place').value = e.place || ''; $('f-note').value = e.note || '';
    S.pre = !S.edit && e.inv ? { inv: e.inv, items: e.items || '', seller: e.seller || '' } : null;
    $('f-other-on').checked = e.other > 0; $('f-other').value = e.other > 0 && e.other < e.amt ? e.other : ''; $('f-who').value = e.who || ''; $('f-got').checked = !!e.got; rWho();
    $('f-date').value = e.d || today(); $('f-date').max = L.addDays(today(), 366); $('f-day').value = e.day || L.toDate(today()).getDate();
    $('newcat').hidden = true; $('f-newcat').value = ''; $('f-fix').checked = false; $('f-fav').checked = mode === 'edit' && inFavs(e);
    $('f-inv').hidden = !e.inv && !e.fx; $('f-inv').innerHTML = e.inv ? `${e.twin ? `<p class="warn">疑似重複：${L.md(e.twin.d)} ${esc(title(e.twin))} ${nt(e.twin.amt)}</p>` : ''}<b>發票 ${esc(e.inv)}</b><br>${esc(e.items || '').replace(/\n/g, '<br>')}` : e.fx ? '每月固定（這裡只改這筆）' : '';
    rCats(e.cat || (S.side === 'in' ? 'salary' : defaultCat())); rPlaces(); rSheet();
    $('sheet').showModal(); $('sh-body').scrollTop = 0;
    if (!S.edit && !(e.inv && e.amt)) (home && e.amt ? $('f-place') : $('f-amt')).focus();
  }
  // 依照目前是花費或收入、一次或每月固定，決定要出現哪些欄位
  function rSheet() {
    const fx = isFixed(), inc = S.side === 'in', ed = !!S.edit;
    $('sh-title').textContent = { edit: '修改這筆', fixed: '新增每月固定', fixedit: '修改每月固定' }[S.mode] || '記一筆';
    for (const b of document.querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', b.dataset.kind === S.side);
    $('l-note').textContent = inc ? '備註' : '買了什麼'; $('f-note').placeholder = inc ? '' : fx ? '房租' : '便當';
    $('w-place').hidden = inc; $('w-date').hidden = fx; $('w-day').hidden = !fx;
    $('w-fix').hidden = fx || !!S.edit?.fx; $('w-fav').hidden = fx || inc;
    $('w-other').hidden = fx || inc; $('f-split').hidden = fx || inc; $('other-more').hidden = !$('f-other-on').checked;
    $('f-del').hidden = !ed; $('f-del').textContent = fx ? '停止自動記' : '刪除';
    $('f-zero').hidden = ed || fx || inc || !L.MEALS.some(m => m.id === pickedCat());
    $('f-save').textContent = S.mode ? '存好' : '記下';
  }
  const rWho = () => whoChips('f-whos', 'f-who');
  $('f-other-on').onchange = () => rSheet();
  $('f-whos').onclick = ev => { const n = ev.target.dataset.who; if (n) { $('f-who').value = n; rWho(); } };
  $('f-who').oninput = () => rWho();
  $('f-other').oninput = () => digits($('f-other'));
  const pickedCat = () => document.querySelector('#f-cats :checked')?.value || (S.side === 'in' ? 'income' : 'other');
  function rCats(sel) {
    $('f-cats').innerHTML = (S.side === 'in' ? L.INCOME : cats()).map(c => `<label><input type="radio" name="cat" value="${esc(c.id)}"${c.id === sel ? ' checked' : ''}>${esc(c.name)}</label>`).join('') + (S.side === 'in' ? '' : '<button type="button" id="f-more">＋ 自訂</button>');
  }
  // 先列這個分類常去的地方，再列其他最近去過的
  function rPlaces() {
    const c = pickedCat(), n = {};
    for (const e of spend()) if (e.place && e.place.length <= 14) n[e.place] = (n[e.place] || 0) + (e.cat === c ? 100 : 1);
    const l = Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 8).map(x => x[0]);
    $('f-places').innerHTML = l.map(p => `<button type="button" data-place="${esc(p)}" aria-pressed="${p === $('f-place').value}">${esc(p)}</button>`).join('');
  }
  $('f-kind').onclick = ev => {
    const k = ev.target.dataset.kind; if (!k || k === S.side) return;
    S.side = k; sheetPicked = false; rCats(k === 'in' ? 'salary' : defaultCat()); rPlaces(); rSheet();
  };
  $('f-note').oninput = () => { // 沒選過分類時，照買的東西先猜
    if (sheetPicked || S.side === 'in') return;
    const c = $('f-note').value.trim() ? L.parseQuick($('f-note').value, { now: now(), cats: cats() }).cat : defaultCat();
    if (c !== pickedCat()) { rCats(c); rPlaces(); rSheet(); }
  };
  $('f-cats').onchange = () => { sheetPicked = S.catTouched = true; rPlaces(); rSheet(); };
  $('f-cats').onclick = ev => { if (ev.target.id === 'f-more') { $('newcat').hidden = false; $('f-newcat').focus(); } };
  $('newcat-go').onclick = async () => {
    const name = $('f-newcat').value.trim(); if (!name || S.state !== 'ok') return;
    const had = cats().find(c => c.name === name), id = had ? had.id : 'c' + uid();
    if (!had && !await savePrefs({ cats: [...(S.prefs.cats || []), { id, name }] })) return;
    sheetPicked = true; rCats(id); rPlaces(); rSheet(); $('newcat').hidden = true; $('f-newcat').value = '';
  };
  $('f-newcat').onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); $('newcat-go').click(); } };
  $('f-places').onclick = ev => { const p = ev.target.dataset.place; if (p) { $('f-place').value = p; rPlaces(); } };
  $('f-place').oninput = () => rPlaces();
  $('f-yest').onclick = () => $('f-date').value = L.addDays(today(), -1);
  function rSum() { const v = plus($('f-amt')), on = L.isCalc(v), n = L.calc(v); $('f-amt').classList.toggle('long', on); $('f-sum').hidden = !on; $('f-sum').textContent = n > 0 ? `= ${nt(n)}` : '要大於 0'; }
  $('f-amt').oninput = rSum;
  const nextText = f => { const d = L.nextFixed(f, S.months, today()); return `下一次 ${d.slice(0, 4) !== today().slice(0, 4) ? d.slice(0, 4) + '/' : ''}${L.md(d)}`; };
  async function saveFixed(amt) {
    const old = S.edit, day = +$('f-day').value, cur = today().slice(0, 7), list = S.prefs.fixed || [];
    const id = old ? old.id : uid(), done = !!S.months[cur]?.[L.fixedId({ id }, cur)];
    const f = { id, amt, cat: pickedCat(), place: S.side === 'in' ? '' : $('f-place').value.trim(), note: $('f-note').value.trim(), day, from: done ? cur : L.firstMonth(day, today()) };
    if (!await savePrefs({ fixed: old ? list.map(x => x.id === id ? f : x) : [...list, f] })) return;
    $('sheet').close(); toast(`每月 ${day} 號自動記 ${title(f)}，${nextText(f)}`); await runFixed(true);
  }
  async function saveSheet(zero) {
    const amt = zero ? 0 : L.calc(plus($('f-amt'))), old = S.edit;
    if (!zero && !(amt > 0) && !(old && old.amt === 0 && amt === 0)) { $('f-amt').focus(); return toast(L.isCalc($('f-amt').value) ? '要大於 0' : '先填金額'); }
    if (isFixed()) return saveFixed(amt);
    const d = $('f-date').value || today(), was = levels(), inc = S.side === 'in';
    const on = !zero && !inc && $('f-other-on').checked, part = +digits($('f-other')) || amt;
    if (on && part > amt) { $('f-other').focus(); return toast('幫人付的超過總額'); }
    const share = { other: on ? part : 0, who: on ? $('f-who').value.trim() : '', got: on && $('f-got').checked ? old?.got || today() : '' };
    const e = { ...(old || S.pre || {}), ...share, id: old ? old.id : uid(), d, amt, eq: zero ? '' : L.calcNote($('f-amt').value, amt), cat: pickedCat(), place: zero || inc ? '' : $('f-place').value.trim(), note: zero ? '沒花錢' : $('f-note').value.trim(), t: old ? old.t : d === today() ? hm() : '', c: old ? old.c : Date.now() };
    const ch = [{ id: e.id, before: old, after: e }];
    $('f-save').disabled = true; const ok = await commit(ch); $('f-save').disabled = false;
    if (!ok) return;
    if (fromHome) clearDraft();
    // 每月固定、常買是另外存的設定，復原時一起退回
    const patch = {}, back = {}; let extra = '';
    if (!zero && $('f-fix').checked && !e.fx) {
      const day = +d.slice(8), first = L.firstMonth(day, today()), after = L.addMonth(d.slice(0, 7), 1);
      const f = { id: uid(), amt, cat: e.cat, place: e.place, note: e.note, day, from: after > first ? after : first };
      back.fixed = S.prefs.fixed || []; patch.fixed = [...back.fixed, f]; extra = `，之後每月 ${day} 號自動記`;
    }
    const fav = !zero && !inc && $('f-fav').checked, had = old && inFavs(old), rest = (S.prefs.favs || []).filter(f => L.favKey(f) !== L.favKey(e) && !(old && L.favKey(f) === L.favKey(old)));
    if (fav || had) { back.favs = S.prefs.favs || []; patch.favs = fav ? [...rest, { note: e.note, place: e.place, cat: e.cat, amt }] : rest; }
    $('sheet').close();
    if (S.pre) say('記好了');
    await remember(share.who);
    await keepGeo(e);
    if (Object.keys(patch).length && !await savePrefs(patch)) return;
    toast((old ? '改好了' : zero ? `${cat(e.cat).name}記為沒花錢` : `記下 ${title(e)} ${nt(amt)}`) + extra + crossed(was), async () => { if (await revert(ch)() && Object.keys(back).length) savePrefs(back); });
  }
  $('form').onsubmit = ev => { ev.preventDefault(); saveSheet(false); };
  $('f-zero').onclick = () => saveSheet(true);
  $('f-del').onclick = async () => {
    const e = S.edit;
    if (isFixed()) {
      const old = S.prefs.fixed || [];
      if (await savePrefs({ fixed: old.filter(f => f.id !== e.id) })) { $('sheet').close(); toast('已停止自動記', () => savePrefs({ fixed: old })); }
      return;
    }
    const ch = [{ id: e.id, before: e, after: null }]; if (await commit(ch)) { $('sheet').close(); toast('刪掉了', revert(ch)); }
  };

  // ---- 定位選店家 ----
  // loc 是這個視窗裡定到的位置 { pos, pick: 點選的店, list }；換了視窗就丟掉，晚到的結果不理
  let loc = null;
  const forget = k => { loc = null; $(k + '-near-say').textContent = ''; $(k + '-near-list').innerHTML = ''; };
  async function findNear(k) {
    const me = loc = { pos: null, pick: null, list: [] }, say = t => { $(k + '-near-say').textContent = t; };
    const show = l => { me.list = l; $(k + '-near-list').innerHTML = l.map((s, i) => `<button type="button" data-near="${i}" aria-pressed="${s.n === $(k + '-place').value}">${esc(s.n)}<small>${s.m}m</small></button>`).join(''); };
    say('定位中…'); show([]);
    try { me.pos = await Near.where(); } catch (e) { if (loc === me) say(e.message === 'denied' ? '沒有定位權限，請到手機設定允許' : '抓不到位置'); return; }
    if (loc !== me) return;
    const mine = L.nearMine(S.prefs.geo, me.pos); show(mine); say('找附近的店…');
    let found = [], failed = false;
    try { found = L.places(await Near.search(me.pos), me.pos); } catch { failed = true; }
    if (loc !== me) return;
    const all = [...mine, ...found.filter(s => !mine.some(x => x.n === s.n))].slice(0, 12);
    show(all); say(failed ? '查不到附近的店' + (mine.length ? '' : '，請自己打') : !all.length ? '附近沒找到。打一次店名，下次就有' : found.length ? '店家資料 © OpenStreetMap' : '');
  }
  // 點一家店：填店名，沒自己選過分類的話照店的種類換
  function pickNear(k, b) {
    const s = loc?.list[+b.dataset.near]; if (!s) return;
    loc.pick = s; $(k + '-place').value = s.n;
    for (const x of $(k + '-near-list').children) x.setAttribute('aria-pressed', x === b);
    const c = s.cat || L.guess(s.n);
    return ['breakfast', 'lunch', 'dinner', 'food'].includes(c) ? mealNow() : cats().some(x => x.id === c) ? c : '';
  }
  // 今天記的、有定位過的，記住這家店在哪，下次在附近就排最前面
  function keepGeo(e) {
    if (!loc?.pos || !e.place || e.d !== today()) return true;
    const at = loc.pick?.n === e.place ? loc.pick : loc.pos, spot = { n: e.place, la: +at.la.toFixed(4), lo: +at.lo.toFixed(4), cat: e.cat };
    return savePrefs({ geo: [...(S.prefs.geo || []).filter(g => !(g.n === spot.n && L.meters(g, spot) < 200)), spot].slice(-200) });
  }
  $('f-near').onclick = () => findNear('f');
  $('sp-near').onclick = () => findNear('sp');
  $('f-near-list').onclick = ev => {
    const b = ev.target.closest('[data-near]'), c = b && pickNear('f', b); if (!b) return;
    if (c && !S.catTouched && S.side === 'out') { rCats(c); rSheet(); }
    rPlaces();
  };
  $('sp-near-list').onclick = ev => { const b = ev.target.closest('[data-near]'), c = b && pickNear('sp', b); if (c && !sp.catTouched) $('sp-cat').value = c; };
  $('sp-cat').onchange = () => { sp.catTouched = true; };
  $('n-near').onclick = () => {
    openSheet({ ...draft(), t: '' }, '', true); S.catTouched = catPicked;
    document.activeElement.blur(); $('w-place').scrollIntoView({ block: 'center' }); findNear('f'); // 收起鍵盤，才看得到清單
  };
  $('st-geo-clear').onclick = async () => { if (await savePrefs({ geo: [] })) toast('清掉了'); };

  // ---- 聚餐分帳 ----
  // sp.people 是一起吃的人（'' 是我）；每個品項的 w 空著代表大家分
  let sp = null;
  const pname = n => n || '我';
  const price = v => { const n = L.calc(L.tidy(v)); return n > 0 ? n : 0; };
  const mealNow = () => L.mealAt(now().getHours() + now().getMinutes() / 60);
  const newLine = () => ({ n: '', a: '', w: [] });
  // 發票的品項是一行一個「品名 $金額」
  const itemLines = items => String(items || '').split('\n').map(x => x.match(/^(.*) \$([\d,]+)$/)).filter(m => m && price(m[2].replace(/,/g, ''))).map(m => ({ n: m[1].slice(0, 20), a: m[2].replace(/,/g, ''), w: [] }));
  const autoNote = lines => lines.map(l => l.n).filter(Boolean).join('、').slice(0, 60) || '聚餐';
  const openEntry = e => e.split ? openSplit(e, e) : openSheet(e, 'edit');
  // e 是要帶進來的內容，old 是原本存著的那筆
  function openSplit(e = {}, old = null, home = false) {
    const s = e.split;
    const lines = s ? s.lines.map(l => ({ n: l.n, a: String(l.a), w: [...l.w] })) : itemLines(e.items);
    sp = { e, old, home, people: s ? [...s.people] : ['', ...(e.other > 0 && e.who ? [e.who] : [])], extra: [], lines: lines.length ? lines : [newLine()] };
    $('sp-total').value = e.amt && e.amt !== spLines().reduce((n, l) => n + l.a, 0) ? e.amt : '';
    $('sp-name').value = ''; $('sp-place').value = e.place || ''; $('sp-date').value = e.d || today(); $('sp-date').max = L.addDays(today(), 366);
    $('sp-cat').innerHTML = cats().map(c => opt(c, e.cat && !L.isIncome(e) ? e.cat : mealNow())).join('');
    $('sp-del').hidden = !old; $('sp-save').textContent = old ? '存好' : '記下'; forget('sp');
    rSpWho(); rSpLines(); rSpOut(); $('splitd').showModal(); $('sp-body').scrollTop = 0;
  }
  function rSpWho() {
    const list = [...new Set(['', ...byTimes(), ...sp.extra, ...sp.people])];
    $('sp-who').innerHTML = list.map(n => `<button type="button" data-join="${esc(n)}" aria-pressed="${sp.people.includes(n)}">${esc(pname(n))}</button>`).join('');
  }
  const lineChips = l => sp.people.length < 2 ? '' : `<div class="chips"><button type="button" data-everyone aria-pressed="${!l.w.some(n => sp.people.includes(n))}">大家</button>${sp.people.map(n => `<button type="button" data-eat="${esc(n)}" aria-pressed="${l.w.includes(n)}">${esc(pname(n))}</button>`).join('')}</div>`;
  function rSpLines() {
    $('sp-lines').innerHTML = sp.lines.map((l, i) => `<div class="line" data-i="${i}"><input data-n value="${esc(l.n)}" maxlength="20" placeholder="品名" aria-label="品名" autocomplete="off"><input data-a value="${esc(l.a)}" inputmode="decimal" placeholder="金額" aria-label="金額" autocomplete="off"><button type="button" data-cut aria-label="刪掉這項">×</button>${lineChips(l)}</div>`).join('');
  }
  const spLines = () => sp.lines.map(l => ({ n: l.n.trim(), a: price(l.a), w: l.w.filter(n => sp.people.includes(n)) })).filter(l => l.a);
  function spState() {
    const lines = spLines(), sum = lines.reduce((n, l) => n + l.a, 0), amt = price($('sp-total').value) || sum, split = { people: [...sp.people], lines, got: {} };
    return { sum, amt, split, shares: amt && sp.people.length ? L.shares(amt, split) : [] };
  }
  function rSpOut() {
    const s = spState();
    $('sp-total').placeholder = s.sum || ''; $('sp-fee').hidden = !s.sum;
    $('sp-out').innerHTML = sp.people.some(n => n) ? s.shares.map(x => `<li><span><strong>${esc(pname(x.who))}</strong><span class="mute">${esc(L.ate(s.split, x.who))}</span></span><b class="num">${nt(x.a)}</b></li>`).join('') : '';
  }
  const rSp = () => { rSpWho(); rSpLines(); rSpOut(); };
  const join = n => { if (!sp.people.includes(n)) n ? sp.people.push(n) : sp.people.unshift(n); };
  function addName() {
    const n = $('sp-name').value.trim(); if (!n) return;
    const who = n === '我' ? '' : n; join(who); sp.extra.push(who); $('sp-name').value = ''; rSp();
  }
  $('sp-add').onclick = addName;
  $('sp-who').onclick = ev => {
    const n = ev.target.dataset.join; if (n === undefined) return;
    if (sp.people.includes(n)) { sp.people = sp.people.filter(x => x !== n); sp.extra.push(n); } else join(n);
    rSp();
  };
  $('sp-lines').oninput = ev => {
    const l = sp.lines[ev.target.closest('.line').dataset.i];
    if ('n' in ev.target.dataset) l.n = ev.target.value; else l.a = ev.target.value;
    rSpOut();
  };
  $('sp-lines').onclick = ev => {
    const b = ev.target.closest('button'); if (!b) return;
    const row = b.closest('.line'), i = +row.dataset.i, l = sp.lines[i], D = b.dataset;
    if ('cut' in D) { sp.lines.splice(i, 1); if (!sp.lines.length) sp.lines.push(newLine()); rSpLines(); }
    else {
      if ('everyone' in D) l.w = [];
      else l.w = l.w.includes(D.eat) ? l.w.filter(n => n !== D.eat) : [...l.w, D.eat];
      row.querySelector('.chips').outerHTML = lineChips(l);
    }
    rSpOut();
  };
  $('sp-more').onclick = () => { sp.lines.push(newLine()); rSpLines(); $('sp-lines').lastElementChild.querySelector('input').focus(); };
  $('sp-total').oninput = rSpOut;
  $('sp-fee').onclick = () => { $('sp-total').value = Math.round(spState().sum * 1.1); rSpOut(); };
  $('sp-form').onkeydown = ev => { // 鍵盤上的 Enter 不要直接存
    if (ev.key !== 'Enter' || ev.target.tagName !== 'INPUT') return;
    ev.preventDefault(); if (ev.target.id === 'sp-name' && !ev.isComposing) addName();
  };
  $('sp-form').onsubmit = async ev => {
    ev.preventDefault(); addName();
    const s = spState(), others = s.shares.filter(x => x.who && x.a > 0), old = sp.old, pre = sp.e;
    if (!sp.people.some(n => n)) return toast('選一起吃的人');
    if (sp.lines.some(l => l.n.trim() && !price(l.a))) return toast('有品項沒填金額');
    if (!s.amt) return toast('先填金額');
    if (!others.length) return toast('還沒分給別人');
    // 改過分帳的話，金額沒變的人維持「已還」
    const before = new Map(old?.split ? L.shares(old.amt, old.split).map(x => [x.who, x.a]) : []), got = {};
    for (const x of others) if (old?.split?.got?.[x.who] && before.get(x.who) === x.a) got[x.who] = old.split.got[x.who];
    if (old && !old.split && old.got) for (const x of others) if (x.who === old.who && x.a === old.other) got[x.who] = old.got;
    const d = $('sp-date').value || today(), note = pre.note && !(old?.split && pre.note === autoNote(old.split.lines)) ? pre.note : autoNote(s.split.lines);
    const { twin, ...rest } = pre;
    const e = { ...rest, id: old ? old.id : uid(), d, t: old ? old.t : d === today() ? hm() : '', amt: s.amt, eq: '', cat: $('sp-cat').value, place: $('sp-place').value.trim(), note, split: { ...s.split, got }, c: old ? old.c : Date.now() };
    const ch = [{ id: e.id, before: old, after: e }], was = levels(), home = sp.home;
    $('sp-save').disabled = true; const ok = await commit(ch); $('sp-save').disabled = false;
    if (!ok) return;
    if (home) clearDraft();
    if (pre.inv && !old) say('記好了');
    $('splitd').close();
    await remember(...others.map(x => x.who));
    await keepGeo(e);
    const left = others.filter(x => !got[x.who]).reduce((n, x) => n + x.a, 0);
    toast(`記下 ${title(e)}，別人欠你 ${nt(left)}` + crossed(was), revert(ch));
  };
  $('sp-copy').onclick = async () => {
    addName();
    const s = spState(); if (!sp.people.some(n => n) || !s.amt) return toast('還沒分好');
    const text = [`${$('sp-place').value.trim() || '聚餐'} ${L.md($('sp-date').value || today())} 共 ${nt(s.amt)}`, ...s.shares.map(x => { const had = L.ate(s.split, x.who); return `${pname(x.who)} ${nt(x.a)}${had ? `（${had}）` : ''}`; })].join('\n');
    try { await navigator.clipboard.writeText(text); toast('複製好了'); } catch { toast('複製失敗'); }
  };
  $('sp-del').onclick = async () => {
    const e = sp.old, ch = [{ id: e.id, before: e, after: null }];
    if (await commit(ch)) { $('splitd').close(); toast('刪掉了', revert(ch)); }
  };
  $('open-split').onclick = () => {
    const typed = $('quick').value.trim() || $('n-amt').value, p = draft();
    openSplit(typed ? { d: p.d, amt: p.amt || 0, place: p.place, note: p.note, cat: catPicked ? p.cat : mealNow(), who: p.who, other: p.other ? 1 : 0 } : {}, null, !!typed);
  };
  $('f-split').onclick = () => {
    const amt = L.calc(plus($('f-amt'))), old = S.edit, home = fromHome;
    const e = { ...(old || S.pre || {}), d: $('f-date').value || today(), amt: amt > 0 ? amt : 0, cat: pickedCat(), place: $('f-place').value.trim(), note: $('f-note').value.trim(), other: $('f-other-on').checked ? 1 : 0, who: $('f-who').value.trim() };
    const at = loc; $('sheet').close(); openSplit(e, old, home); loc = at; // 剛剛定到的位置帶過去
  };

  // ---- 設定 ----
  const PUSH_SAY = { home: '先加到主畫面，再從那裡打開', none: '這台不支援', denied: '被擋住了，到手機「設定」打開', on: '開著', off: '' };
  let pushing = false;
  function rPush() {
    const s = Notify.state(), linked = S.sync.linked, b = $('st-push-on');
    $('st-push-say').textContent = linked ? PUSH_SAY[s] : '先連接 GitHub';
    b.hidden = !linked || !(s === 'on' || s === 'off'); b.disabled = pushing; b.textContent = pushing ? '處理中' : s === 'on' ? '關閉' : '開啟';
  }
  $('st-push-on').onclick = async () => {
    const was = Notify.state(), job = was === 'on' ? Notify.off() : Notify.on(); // Notify.on 要直接從按鈕叫
    pushing = true; rPush();
    try { await job; toast(was === 'on' ? '通知關掉了' : Notify.state() === 'on' ? '開好了，一兩分鐘內會收到第一則' : '沒有開通知'); }
    catch (e) { console.error(e); toast('沒開成，再按一次'); }
    pushing = false; rPush();
  };
  function rSet() {
    rSync(); rPush();
    $('st-rem').textContent = !S.sync.linked ? '連接 GitHub 後才會提醒' : '沒記才提醒，欠款併在最後一次。改時間隔天生效';
    const fx = S.prefs.fixed || [], fl = favs();
    $('st-fixed').innerHTML = fx.map(f => `<button class="row" data-fixed="${esc(f.id)}"><span class="tag ${L.isIncome(f) ? 'inc' : ''}" aria-hidden="true">${f.day}</span><span><strong>${esc(title(f))}</strong><em>每月 ${f.day} 號，${nextText(f)}</em></span><span class="num ${L.isIncome(f) ? 'amt-in' : 'amt-out'}">${L.isIncome(f) ? '+' : ''}${nt(f.amt)}</span></button>`).join('') || '<p class="mute">房租、訂閱這類，設一次自動記</p>';
    const owes = new Map(groups().map(g => [g.who, g]));
    $('st-people').innerHTML = people().map(n => { const g = owes.get(n); return `<div class="inline" style="align-items:center"><span style="flex:1">${esc(n)} <span class="mute">${g ? g.left ? `欠你 ${nt(g.left)}` : '都還清了' : ''}</span></span><button class="warn" data-unperson="${esc(n)}" aria-label="移除 ${esc(n)}">移除</button></div>`; }).join('') || '<p class="mute">代墊時打的名字會出現在這</p>';
    $('st-favs').innerHTML = fl.map((f, i) => `<div class="inline" style="align-items:center"><span style="flex:1">${esc(f.note || f.place)} <b class="num">${nt(f.amt)}</b></span><button class="warn" data-unfav="${i}" aria-label="移除 ${esc(f.note || f.place)}">移除</button></div>`).join('') + '<p class="mute">記 3 次會自動出現</p>';
    const spots = (S.prefs.geo || []).length; $('st-geo').hidden = !spots; $('st-geo-n').textContent = `${spots} 個，存在你的紀錄裡`;
    const own = S.prefs.cats || [];
    $('st-cats').innerHTML = own.length ? own.map(c => `<div class="inline" style="align-items:center"><span style="flex:1">${esc(c.name)}</span><button class="warn" data-delcat="${esc(c.id)}">刪除</button></div>`).join('') + '<p class="mute">刪除後歸到「其他」</p>' : '<p class="mute">記帳時點「＋ 自訂」新增</p>';
  }
  function rSync() {
    const s = S.sync; $('st-sync').textContent = syncText();
    $('st-link').textContent = s.linked ? '換金鑰' : '連接 GitHub'; $('st-link').className = s.linked && !SYNC[s.err] ? 'ghost' : 'solid';
    $('st-now').hidden = $('st-out').hidden = !s.linked;
  }
  // 時間只在打開設定時畫一次，免得同步時把正在轉的時間選單關掉
  function rRem() {
    $('st-rems').innerHTML = L.reminders(S.prefs).map(r => `<div class="rem${r.on ? '' : ' no'}"><span>${r.name}</span><input type="time" data-rem="${r.id}" value="${r.at}" aria-label="${r.name}提醒時間"><label class="chk"><input type="checkbox" data-remon="${r.id}" aria-label="${r.name}要不要提醒"${r.on ? ' checked' : ''}></label></div>`).join('');
  }
  async function saveRem() {
    const old = L.reminders(S.prefs), rem = Object.fromEntries(old.map(r => [r.id, { at: document.querySelector(`[data-rem=${r.id}]`).value || r.at, on: document.querySelector(`[data-remon=${r.id}]`).checked }]));
    for (const r of old) document.querySelector(`[data-rem=${r.id}]`).closest('.rem').classList.toggle('no', !rem[r.id].on);
    if (old.every(r => r.at === rem[r.id].at && r.on === rem[r.id].on)) return;
    if (await savePrefs({ rem })) toast(S.sync.linked ? '存好了，隔天生效' : '連接 GitHub 後才提醒');
  }
  $('st-rems').onchange = saveRem;
  function rOwe() { const r = L.oweRule(S.prefs); $('st-owe-days').value = r.days; $('st-owe-on').checked = r.on; $('st-owe').classList.toggle('no', !r.on); }
  async function saveOwe() {
    const old = L.oweRule(S.prefs), owe = { on: $('st-owe-on').checked, days: +$('st-owe-days').value };
    $('st-owe').classList.toggle('no', !owe.on);
    if (owe.on === old.on && owe.days === old.days) return;
    if (await savePrefs({ owe })) toast(S.sync.linked ? '存好了' : '連接 GitHub 後才提醒');
  }
  $('st-owe').onchange = saveOwe;
  function openSet(at) {
    const b = S.prefs.budget || {}, by = Object.fromEntries((b.by || []).map(x => [x.c, x.amt]));
    $('st-total').value = b.total || ''; $('st-by').innerHTML = cats().map(c => `<label>${esc(c.name)}<input inputmode="numeric" data-lim="${esc(c.id)}" id="lim-${esc(c.id)}" placeholder="不限" value="${by[c.id] || ''}"></label>`).join('');
    $('st-more').open = !!(b.by || []).length; rRem(); rOwe(); rSet(); $('setd').showModal(); $('st-body').scrollTop = 0; if (at) $(at).focus();
  }
  async function saveBudget() {
    const b = { total: +digits($('st-total')) || 0, by: [...document.querySelectorAll('[data-lim]')].map(i => ({ c: i.dataset.lim, amt: +digits(i) || 0 })).filter(x => x.amt) };
    const old = S.prefs.budget || { total: 0, by: [] };
    if (JSON.stringify([b.total, b.by]) !== JSON.stringify([old.total || 0, old.by || []])) await savePrefs({ budget: b });
  }
  $('st-bud').onchange = saveBudget; $('st-bud').oninput = ev => digits(ev.target);
  $('setd').addEventListener('close', () => { saveBudget(); saveRem(); saveOwe(); }); // iPhone 上直接按「完成」時，欄位可能還沒觸發 change
  $('open-set').onclick = () => openSet();
  $('open-find').onclick = () => { S.qcat = ''; go('list'); $('q').focus(); };
  // iPhone 放到主畫面後不能直接下載，改叫出「分享」讓人存到檔案
  async function saveFile(name, text) {
    const f = new File([text], name, { type: 'text/csv' });
    if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [f] })) return navigator.share({ files: [f] }).catch(() => { });
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  // ---- 連接 GitHub ----
  const WHY = {
    form: '請整串複製 github_pat_ 開頭的金鑰', key: '金鑰無效或過期了',
    repo: `金鑰看不到 ${Backend.repo}，做金鑰時要選它`, public: `${Backend.repo} 是公開的，請先改成 Private`,
    broad: `金鑰看得到其他私人儲存庫，請重做一把，只選 ${Backend.repo}`, write: '金鑰不能存檔，Contents 要選 Read and write',
    net: '連不上 GitHub', limit: '太頻繁了，幾分鐘後再試',
  };
  function openLink() {
    if ($('setd').open) $('setd').close();
    const d = now(), n = v => String(v).padStart(2, '0'), where = /iPhone/.test(navigator.userAgent) ? 'iphone' : 'pc';
    $('ln-new').href = Backend.newKeyUrl(`jizhang-${where}-${n(d.getMonth() + 1)}${n(d.getDate())}-${n(d.getHours())}${n(d.getMinutes())}`);
    for (const el of document.querySelectorAll('[data-repo]')) el.textContent = Backend.repo;
    $('ln-ios').hidden = where !== 'iphone' || navigator.standalone === true;
    $('ln-key').value = ''; $('ln-err').textContent = ''; $('link').showModal(); $('ln-body').scrollTop = 0;
  }
  $('ln-form').onsubmit = async ev => {
    ev.preventDefault(); const b = $('ln-go'); $('ln-err').textContent = ''; b.disabled = true; b.textContent = '檢查中…';
    try { await Backend.link($('ln-key').value); $('ln-key').value = ''; $('link').close(); toast(S.sync.err ? syncText() : '連接好了'); }
    catch (e) { $('ln-err').textContent = WHY[e.code] || WHY.net; if (!e.code) console.error(e); }
    b.disabled = false; b.textContent = '連接';
  };
  $('st-link').onclick = openLink;
  $('st-now').onclick = async () => { await Backend.sync(); toast(syncText()); };
  $('st-out').onclick = async () => {
    const b = $('st-out'); if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '再按一次就登出'; setTimeout(() => { b.dataset.sure = ''; b.textContent = '登出'; }, 5000); return; }
    b.dataset.sure = ''; b.textContent = '登出';
    if (!S.sync.pending) await Notify.off().catch(() => { }); // 登出的裝置不再收通知
    toast(await Backend.unlink() ? '已登出，GitHub 上的紀錄還在' : '還沒上傳完，先不登出');
  };

  $('export').onclick = () => {
    const q = v => `"${String(v ?? '').replace(/"/g, '""').replace(/^([=+@-])/, "'$1")}"`;
    const rows = [['日期', '時間', '收支', '分類', '金額', '花在哪裡', '買了什麼', '發票號碼', '幫別人付', '幫誰', '收回日期', '分帳'], ...[...all()].sort((a, b) => a.d.localeCompare(b.d)).map(e => [e.d, e.t, L.isIncome(e) ? '收入' : '花費', cat(e.cat).name, e.amt, e.place, e.note, e.inv, e.other || '', e.who || '', e.got || '', e.split ? L.shares(e.amt, e.split).map(x => `${x.who || '我'} ${x.a}`).join('、') : ''])];
    saveFile(`記帳-${today()}.csv`, '\uFEFF' + rows.map(r => r.map(q).join(',')).join('\r\n'));
  };

  // ---- 換頁與點擊 ----
  function go(tab) {
    stopScan(); S.tab = tab;
    for (const t of ['today', 'list', 'stats', 'import']) $('v-' + t).hidden = t !== tab;
    for (const b of document.querySelectorAll('[data-tab]')) b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
    $('main').scrollTop = 0; render();
  }
  function render() { ({ today: rToday, list: rList, stats: rStats, import() { } })[S.tab](); if ($('setd').open) rSet(); }
  $('add').onclick = () => openSheet({});
  document.addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return; const D = b.dataset;
    if ('close' in D) b.closest('dialog').close();
    else if (D.tab) go(D.tab);
    else if (D.got) gotBack(D.got, D.p);
    else if ('gotall' in D) gotAll(D.gotall);
    else if ('unperson' in D) savePrefs({ people: people().filter(n => n !== D.unperson) });
    else if ('owed' in D) { S.owedOpen = true; S.month = today().slice(0, 7); S.q = S.qcat = ''; $('q').value = ''; go('list'); }
    else if (D.meal) { const l = all().filter(e => e.d === today() && e.cat === D.meal); l.length === 1 ? openEntry(l[0]) : openSheet({ cat: D.meal }); }
    else if (D.edit) { const e = all().find(x => x.id === D.edit); if (e) openEntry(e); }
    else if (D.fav) tapFav(+D.fav);
    else if ('budget' in D) openSet('st-total');
    else if ('income' in D) openSheet({ cat: 'salary' });
    else if ('newfixed' in D) openSheet({}, 'fixed');
    else if (D.fixed) { const f = (S.prefs.fixed || []).find(x => x.id === D.fixed); if (f) openSheet(f, 'fixedit'); }
    else if (D.unfav) { const f = favs()[+D.unfav], k = L.favKey(f); savePrefs({ favs: (S.prefs.favs || []).filter(x => L.favKey(x) !== k), hide: [...new Set([...(S.prefs.hide || []), k])].slice(-200) }); }
    else if ('link' in D) openLink();
    else if ('sync' in D) Backend.sync();
    else if ('dup' in D) go('list');
    else if (D.merge) resolvePair(+D.merge, true);
    else if (D.keep) resolvePair(+D.keep, false);
    else if (D.pick) { S.pick = S.pick === D.pick ? '' : D.pick; rStats(); document.querySelector(`[data-pick="${D.pick}"]`)?.focus({ preventScroll: true }); $('cal-day')?.scrollIntoView({ block: 'nearest' }); }
    else if (D.day) { S.month = D.day.slice(0, 7); S.q = S.qcat = ''; $('q').value = ''; go('list'); [...document.querySelectorAll('#days .day header')].find(h => h.textContent.includes(`${L.md(D.day)}（`))?.scrollIntoView({ block: 'start' }); }
    else if (D.cat) { S.qcat = D.cat; S.q = ''; $('q').value = ''; S.month = L.period(S.kind, S.off, today()).b.slice(0, 7); if (S.month > today().slice(0, 7)) S.month = today().slice(0, 7); go('list'); }
    else if (D.delcat) savePrefs({ cats: S.prefs.cats.filter(c => c.id !== D.delcat) });
    else if (b.id === 'im-cancel') { S.im = null; rImport(); }
    else if (b.id === 'im-ok') doImport();
  });
  document.addEventListener('change', ev => { const id = ev.target.dataset?.imcat; if (id) S.im.list.find(e => e.id === id).cat = ev.target.value; });
  for (const d of document.querySelectorAll('dialog:not(#splitd)')) d.addEventListener('click', ev => { if (ev.target === d) d.close(); });
  let day = today(); // 跨過午夜或從背景回來時更新
  const tick = () => { runFixed(); if (S.tab === 'today' || day !== today()) { day = today(); render(); } };
  setInterval(tick, 60000); document.addEventListener('visibilitychange', () => document.hidden || tick());

  // ---- 啟動 ----
  $('font').media = 'all'; // 字型慢慢載，不擋畫面
  let last = '';
  go('today'); rHint();
  Backend.open({
    onBlocked() { S.state = 'off'; render(); },
    onChange({ months, prefs, status }) {
      const same = last === (last = JSON.stringify([months, prefs])); S.sync = status; S.state = 'ok';
      if (!same) { S.months = months; S.prefs = prefs; changed(); } else rAlert(); // 內容沒變就只更新同步狀態，免得打斷正在點的人
      if ($('setd').open) rSet();
      runFixed();
    },
  });

  // 沒網路也能打開；網站更新後問一下再換新版
  if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then(r => document.addEventListener('visibilitychange', () => document.hidden || r.update().catch(() => { })), () => { });
    navigator.serviceWorker.addEventListener('controllerchange', () => had && toast('有新版本', () => location.reload(), '更新'));
    Notify.refresh().catch(() => { });
  }
}
