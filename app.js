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
  const body = e => ({ d: e.d, t: e.t || '', amt: e.amt, cat: e.cat, place: e.place || '', note: e.note || '', inv: e.inv || '', items: e.items || '', eq: L.calcNote(e.eq, e.amt), seller: e.seller || '', other: Math.min(e.other || 0, e.amt), who: e.other ? e.who || '' : '', got: e.other ? e.got || '' : '', ok: e.ok || [], b: e.b || '', fx: e.fx || '', c: e.c || Date.now(), x: 0 });

  // changes: [{ id, before, after }]，after 為 null 就是刪除。mark 2 = 復原匯入，之後可以再匯入
  async function commit(changes, mark = 1) {
    if (S.state !== 'ok') { toast('這台裝置不能存資料，這筆沒有存'); return false; }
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
      toast(err?.code === 'quota_exceeded' ? '這台裝置的儲存空間滿了，這次沒有存' : '沒有存成功，請再試一次');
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
    if (S.state !== 'ok') { toast('這台裝置不能存資料，設定沒有存'); return false; }
    const old = S.prefs; S.prefs = { ...old, ...patch }; changed();
    try { Backend.savePrefs(patch); return true; }
    catch { S.prefs = old; changed(); toast('設定沒有存成功，請再試一次'); return false; }
  }

  // 每月固定：跟儲存庫對過最新紀錄後，把到日子的補記上去。一天只檢查一次，改了項目會再檢查
  let fixing = false, fixedDay = '';
  async function runFixed(force) {
    if (S.state !== 'ok' || !S.sync.fresh || fixing || (!force && fixedDay === today())) return;
    fixedDay = today();
    const due = L.dueFixed(S.prefs.fixed, S.months, today()); if (!due.length) return;
    const ch = due.map((e, i) => ({ id: e.id, before: null, after: { ...e, c: Date.now() + i } }));
    fixing = true; const ok = await commit(ch); fixing = false;
    if (ok) toast(due.length === 1 ? `自動記下 ${title(due[0])} ${nt(due[0].amt)}` : `自動記下 ${due.length} 筆每月固定`, revert(ch));
  }

  // 預算：回傳各項目前的狀況，記帳後拿來比對有沒有剛跨過八成或上限
  const waiting = () => L.pendingFixed(S.prefs.fixed, S.months, today());
  const bud = () => L.budget(S.prefs.budget, spend(), waiting(), today());
  const levels = () => { const b = bud(); return [...(b.total ? [{ ...b.total, name: '這個月' }] : []), ...b.cats.map(c => ({ ...c, name: cat(c.id).name }))]; };
  const budText = v => v.level === 'over' ? `${v.name}超過預算 ${nt(-v.left)}` : `${v.name}只剩 ${nt(v.left)} 可以花`;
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
    const owe = e.other > 0 ? `<span class="${e.got ? '' : 'owe'}">幫${esc(e.who || '別人')}付・${e.got ? '已收回' : '還沒還'}</span>` : '';
    const eq = L.calcNote(e.eq, e.amt); // 用加減乘除記的，金額下面留著算式
    return `<li><button class="row" data-edit="${esc(e.id)}"><span class="tag ${c.eat ? 'eat' : c.inc ? 'inc' : ''}" aria-hidden="true">${esc(c.name[0])}</span><span><strong>${esc(title(e))}</strong><em>${[dup ? '<span class="dup">疑似重複</span>' : '', owe, esc(sub)].filter(Boolean).join('・')}</em></span><span class="num">${c.inc ? '+' : ''}${nt(e.amt)}${eq ? `<small>${eq.replace(/-/g, '−').replace(/[+−×÷]/g, '<wbr>$&')}</small>` : ''}${e.other > 0 ? `<small>我的 ${nt(L.mine(e))}</small>` : ''}</span></button></li>`;
  }
  const dupIds = () => new Set(dupes().flatMap(p => [p.keep.id, p.drop.id]));
  const newest = (a, b) => (b.t || '').localeCompare(a.t || '') || (b.c || 0) - (a.c || 0);

  // ---- 今天 ----
  function question(list) {
    const h = now().getHours() + now().getMinutes() / 60, has = id => list.some(e => e.cat === id);
    const due = L.MEALS.filter(m => h >= m.from && !has(m.id));
    const sum = L.total(list);
    if (h < 5) return sum ? `今天花了 ${nt(sum)}` : '還有昨天的沒記嗎？';
    if (due.length === 1) return `${due[0].name}花了多少？`;
    if (due.length > 1) return `${due.map(m => m.name).join('、')}還沒記`;
    if (L.MEALS.every(m => has(m.id))) return `三餐都記好了，今天 ${nt(sum)}`;
    return sum ? `都記好了，目前 ${nt(sum)}` : '都記好了';
  }
  function rToday() {
    const t = today(), every = all().filter(e => e.d === t).sort(newest), list = every.filter(e => !L.isIncome(e)), d = L.toDate(t);
    $('date').textContent = `${d.getMonth() + 1}/${d.getDate()} 週${L.wd(t)}`;
    $('ask').textContent = S.state === 'load' ? '正在拿你的紀錄…' : S.state === 'off' ? '現在沒辦法存檔' : question(list);
    const rem = L.reminders(S.prefs);
    $('bento').innerHTML = L.MEALS.map((m, i) => {
      const l = list.filter(e => e.cat === m.id), on = l.length > 0, sum = L.total(l);
      const small = !on ? (rem[i].on ? `${rem[i].at} 提醒` : '不提醒') : l.map(e => e.place || e.note).filter(Boolean).join('、') || (sum ? '' : l.some(e => e.other) ? '幫別人付' : '沒花錢');
      return `<button class="${on ? 'on' : 'off'}" data-meal="${m.id}" aria-label="${m.name}，${on ? nt(sum) : '還沒記'}"><svg viewBox="0 0 80 62" aria-hidden="true">${FOOD[m.id]}</svg><span>${m.name}</span><b class="num">${on ? nt(sum) : '還沒記'}</b><small>${esc(small) || '&nbsp;'}</small></button>`;
    }).join('');
    if (document.activeElement !== $('n-cat')) rHint();
    rBudget(); rFavs();
    const due = owed();
    $('owe-top').innerHTML = due.length ? `<button class="budset" data-owed>別人還欠你 ${nt(owedSum(due))}</button>` : '';
    rAlert();
    $('today-sum').textContent = list.length ? nt(L.total(list)) : '';
    const ds = dupIds();
    $('today-list').innerHTML = every.length ? `<ul>${every.map(e => rowHtml(e, ds.has(e.id))).join('')}</ul>` : `<p class="empty">${S.state === 'ok' ? '記下第一筆之後會列在這裡' : '讀取中'}</p>`;
  }
  // 幫別人付、還沒收回的
  const owed = () => spend().filter(e => e.other > 0 && !e.got).sort((a, b) => a.d.localeCompare(b.d));
  const owedSum = l => l.reduce((n, e) => n + Math.min(e.other, e.amt), 0);
  // 常用人：打過的名字都算。在設定新增或移除過之後，照存下來的名單（prefs.people），之後打新名字會自動加進去
  const usedNames = () => [...new Set(spend().filter(e => e.who).sort((a, b) => b.d.localeCompare(a.d) || (b.c || 0) - (a.c || 0)).map(e => e.who))];
  const people = () => S.prefs.people || usedNames();
  const remember = who => who && S.prefs.people && !S.prefs.people.includes(who) ? savePrefs({ people: [...S.prefs.people, who] }) : true;
  const byTimes = () => { const n = {}; for (const e of spend()) if (e.who) n[e.who] = (n[e.who] || 0) + 1; return [...people()].sort((a, b) => (n[b] || 0) - (n[a] || 0)); };
  const whoChips = (box, input) => $(box).innerHTML = byTimes().slice(0, 12).map(n => `<button type="button" data-who="${esc(n)}" aria-pressed="${n === $(input).value.trim()}">${esc(n)}</button>`).join('');
  // 每個人一組：還沒還的、還欠多少、一共幫他付過多少
  function groups() {
    const m = new Map();
    for (const e of spend()) {
      if (!(e.other > 0)) continue;
      const k = e.who || '', g = m.get(k) || { who: k, name: k || '沒寫名字', owe: [], left: 0, all: 0 }, a = Math.min(e.other, e.amt);
      g.all += a; if (!e.got) { g.owe.push(e); g.left += a; } m.set(k, g);
    }
    for (const g of m.values()) g.owe.sort((a, b) => a.d.localeCompare(b.d));
    return [...m.values()].sort((a, b) => b.left - a.left || b.all - a.all);
  }
  function rOwed(hide) {
    const gs = hide ? [] : groups(), due = gs.filter(g => g.left), one = due.length === 1;
    const line = e => `<li class="owe-row"><button data-edit="${esc(e.id)}"><strong>${nt(Math.min(e.other, e.amt))}</strong><span class="mute">${L.md(e.d)}・${esc(title(e))}</span></button><button class="ghost" data-got="${esc(e.id)}">收到了</button></li>`;
    const person = g => !g.left ? `<li class="who-done"><strong>${esc(g.name)}</strong><span class="mute">都還清了，一共幫付過 ${nt(g.all)}</span></li>` :
      `<li><details class="who" data-name="${esc(g.who)}"${(S.whoOpen[g.who] ?? one) ? ' open' : ''}><summary><span><strong>${esc(g.name)}</strong> 欠 <b class="num">${nt(g.left)}</b><small>${g.owe.length} 筆</small></span></summary><ul>${g.owe.map(line).join('')}</ul><p class="mute">一共幫付過 ${nt(g.all)}，已收回 ${nt(g.all - g.left)}</p>${g.owe.length > 1 ? `<button class="solid" data-gotall="${esc(g.who)}">${g.owe.length} 筆都收到了</button>` : ''}</details></li>`;
    const sum = due.reduce((n, g) => n + g.left, 0);
    $('owed').innerHTML = gs.length ? `<details class="all"${S.owedOpen ? ' open' : ''}><summary><span>${sum ? `別人還欠你 <b class="num">${nt(sum)}</b>（${due.length} 人）` : '幫別人付的都收回了'}</span></summary><ul>${gs.map(person).join('')}</ul></details>` : '';
    const d = $('owed').firstElementChild; if (!d) return;
    d.ontoggle = ev => { if (ev.target === d) S.owedOpen = d.open; };
    for (const w of d.querySelectorAll('details.who')) w.ontoggle = () => S.whoOpen[w.dataset.name] = w.open;
  }
  async function gotAll(who) {
    const g = groups().find(x => x.who === who); if (!g?.owe.length) return;
    const ch = g.owe.map(e => ({ id: e.id, before: e, after: { ...e, got: today() } }));
    if (await commit(ch)) toast(`收到 ${g.name}還的 ${nt(g.left)}`, revert(ch));
  }
  async function gotBack(id) {
    const e = spend().find(x => x.id === id); if (!e) return;
    const ch = [{ id, before: e, after: { ...e, got: today() } }];
    if (await commit(ch)) toast(`收到 ${e.who || '別人'}還的 ${nt(Math.min(e.other, e.amt))}`, revert(ch));
  }
  function rAlert() {
    const n = dupes().length;
    $('alert-today').innerHTML = S.state === 'off' ? '<p class="empty" style="margin-bottom:22px">瀏覽器不讓這一頁存資料。請關掉無痕模式，再重新打開。</p>' : syncAlert() + (n ? `<button class="alert" data-dup>有 ${n} 組紀錄疑似重複</button>` : '');
  }
  // 同步出狀況才說，平常不占位置
  const SYNC = {
    key: '金鑰失效了，新的紀錄先存在這台裝置。', repo: '金鑰看不到你的紀錄儲存庫，還沒上傳。', write: '金鑰只能看、不能存，還沒上傳。',
    public: '紀錄儲存庫被設成公開了，已經停止上傳。請到 GitHub 改回 Private。', data: '儲存庫裡有檔案讀不懂，先不上傳，免得蓋掉。請到專案對話說一聲。',
  };
  function syncAlert() {
    const s = S.sync;
    if (!s.linked) return '<button class="alert calm" data-link data-go="連接">紀錄只存在這台裝置，連接 GitHub 才會同步</button>';
    if (SYNC[s.err]) return `<button class="alert" ${s.err === 'data' || s.err === 'public' ? 'data-sync data-go="再試"' : 'data-link data-go="重新連接"'}>${SYNC[s.err]}</button>`;
    return s.err && s.pending ? `<p class="mute" style="margin-bottom:14px">${s.pending} 筆先存在這台裝置，連上網路會自動上傳</p>` : '';
  }
  const syncText = () => { const s = S.sync; return !s.linked ? '現在紀錄只存在這台裝置。連接你的 GitHub 私人儲存庫，手機和電腦就會同步。' : SYNC[s.err] ? SYNC[s.err] : s.err ? `連不上 GitHub，${s.pending ? `還有 ${s.pending} 筆等著上傳` : '看到的可能不是最新的'}。` : s.pending ? `正在上傳 ${s.pending} 筆。` : s.fresh ? `已同步到 ${s.repo}。` : '正在同步。'; };
  function rBudget() {
    const b = bud(), t = b.total, warn = b.cats.filter(c => c.level).sort((x, y) => x.left - y.left);
    const lines = warn.slice(0, 2).map(c => `<em>${esc(budText({ ...c, name: cat(c.id).name }))}</em>`).join('') + (warn.length > 2 ? `<em>還有 ${warn.length - 2} 個分類也快到上限</em>` : '');
    $('budget').innerHTML = S.state !== 'ok' ? '' : !t && !b.cats.length ? '<button class="budset" data-budget>設定每月預算，看還能花多少</button>' :
      `<button class="bud ${t?.level || ''}" data-budget>${t ? `<span>${t.level === 'over' ? '這個月超過預算' : '這個月還能花'}</span><b class="num">${nt(Math.abs(t.left))}</b><i><i style="width:${Math.min(100, t.pct * 100)}%"></i></i><small>預算 ${nt(t.limit)}，剩 ${b.days} 天${t.left > 0 ? `，每天約 ${nt(b.perDay)}` : ''}${t.wait ? `。已先扣掉還沒到的固定支出 ${nt(t.wait)}` : ''}</small>` : ''}${lines || (t ? '' : '<span>各分類都在預算內</span>')}</button>`;
  }
  const favs = () => L.frequent(spend(), S.prefs.favs, S.prefs.hide, today());
  function rFavs() {
    const l = favs();
    $('favs').innerHTML = l.length ? `<h2>常買的，按一下就記好</h2><div class="chips">${l.map((f, i) => `<button data-fav="${i}">${esc(f.note || f.place)} <b class="num">${nt(f.amt)}</b></button>`).join('')}</div>` : '';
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
    const add = L.isCalc($('n-amt').value) ? (p.amt ? `算出來 ${nt(p.amt)}` : '算出來要大於 0') : '';
    $('hint').textContent = add ? add + (more.length ? '，會一起記：' + more.join('・') : '') : more.length ? '會一起記：' + more.join('・') : L.isIncome(p) ? '這筆會記成收入' : '沒有發票的店也能記';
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
    if (!p.amt) { $('n-amt').focus(); return toast(L.isCalc($('n-amt').value) ? '算出來要大於 0' : '先填金額'); }
    const old = [$('quick').value, $('n-amt').value, catPicked, p.cat], wasOther = [$('n-other').checked, $('n-who').value];
    const e = { ...p, id: uid(), t: p.d === today() ? hm() : '', c: Date.now() }, ch = [{ id: e.id, before: null, after: e }];
    const was = levels(); clearDraft();
    if (await commit(ch)) { rHint(); await remember(e.who); toast(`記下 ${title(e)} ${nt(e.amt)}${crossed(was)}`, revert(ch)); }
    else { [$('quick').value, $('n-amt').value, catPicked] = old; [$('n-other').checked, $('n-who').value] = wasOther; rNWho(); rHint(); $('n-cat').value = old[3]; }
  };

  // ---- 明細 ----
  function rList() {
    const [y, m] = S.month.split('-').map(Number), text = S.q.trim();
    $('m-name').textContent = text ? '搜尋全部紀錄' : `${y} 年 ${m} 月`; $('m-prev').disabled = !!text; $('m-next').disabled = !!text || S.month >= today().slice(0, 7);
    const mon = all().filter(e => e.d.startsWith(S.month));
    const pairs = text ? [] : dupes(), out = l => L.total(l.filter(e => !L.isIncome(e))), inc = l => L.total(l.filter(L.isIncome));
    $('pairs').innerHTML = pairs.length ? `<h2>這 ${pairs.length} 組可能是同一筆</h2>` + pairs.slice(0, 30).map((p, i) => `<div class="pair"><b class="num" style="font-size:20px">${nt(p.keep.amt)}</b><ul>${[p.keep, p.drop].map(e => `<li>${esc(title(e))}<small>${esc([`${L.md(e.d)}（${L.wd(e.d)}）`, cat(e.cat).name, e.place && e.note ? e.note : '', e.inv ? '雲端發票 ' + e.inv : '自己記的'].filter(Boolean).join('・'))}</small></li>`).join('')}</ul><div class="two"><button class="solid" data-merge="${i}">同一筆，合併</button><button class="ghost" data-keep="${i}">不同筆，都留</button></div></div>`).join('') : '';
    rOwed(!!text);
    const sel = $('q-cat');
    if (document.activeElement !== sel) sel.innerHTML = `<option value="">全部分類</option>` + catOpts(S.qcat);
    const hit = (text ? L.search(all(), text, id => cat(id).name) : mon).filter(e => !S.qcat || e.cat === S.qcat);
    const show = text ? hit : mon; $('m-sum').textContent = nt(out(show)); const forOthers = owedSum(show.filter(e => e.other > 0));
    $('m-inc').textContent = [inc(show) ? `收入 ${nt(inc(show))}` : '', forOthers ? `另外幫別人付 ${nt(forOthers)}` : ''].filter(Boolean).join('　');
    const days = {}; for (const e of hit) (days[e.d] = days[e.d] || []).push(e);
    const keys = Object.keys(days).sort().reverse(), ds = dupIds(); let left = 300;
    $('days').innerHTML = keys.length ? (text || S.qcat ? `<p class="mute" style="margin-bottom:12px">找到 ${hit.length} 筆${hit.length > 1 && out(hit) && !inc(hit) ? `，平均一筆 ${nt(out(hit) / hit.length)}` : ''}${S.qcat && !text ? `，共 ${nt(out(hit) + inc(hit))}` : ''}</p>` : '') + keys.map(d => left <= 0 ? '' : (left -= days[d].length, `<div class="day"><header><span>${d.slice(0, 4) !== today().slice(0, 4) ? d.slice(0, 4) + '/' : ''}${L.md(d)}（${L.wd(d)}）</span><span class="num">${nt(out(days[d]))}</span></header><ul>${days[d].sort(newest).map(e => rowHtml(e, ds.has(e.id))).join('')}</ul></div>`)).join('') : `<p class="empty">${text || S.qcat ? text ? '找不到符合的紀錄。可以搜店名、品項、分類、金額，或「11月 咖啡」' : '沒有符合的紀錄' : '這個月還沒有紀錄'}</p>`;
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
    if (await commit(ch)) toast(same ? '合併成一筆了' : '兩筆都留著', revert(ch));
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
    const unit = wk ? '週' : '月', name = S.off === 0 ? '這' + (wk ? '週' : '個月') : S.off === -1 ? '上' + (wk ? '週' : '個月') : '';
    const range = wk ? `${L.md(s.a)} 到 ${L.md(s.b)}` : `${s.a.slice(0, 4)} 年 ${+s.a.slice(5, 7)} 月`;
    $('p-name').textContent = name ? `${name}　${range}` : range; $('p-next').disabled = S.off >= 0;
    $('p-sum').textContent = nt(s.sum);
    const diff = s.sum - s.prevSum, prevName = wk ? '前一週' : '前一個月';
    $('p-diff').textContent = !s.prevAny ? `平均每天 ${nt(s.avg)}` : `比${prevName}${s.live ? '同期' : ''}${diff === 0 ? '一樣多' : (diff > 0 ? '多 ' : '少 ') + nt(Math.abs(diff))}，平均每天 ${nt(s.avg)}`;
    const B = S.prefs.budget || {}, lim = wk ? {} : Object.fromEntries((B.by || []).filter(x => x.amt > 0).map(x => [x.c, x.amt])), rest = B.total - s.sum;
    $('p-bud').textContent = wk || !(B.total > 0) ? '' : `每月預算 ${nt(B.total)}，${rest < 0 ? '超過 ' : s.live ? '還沒花 ' : '省下 '}${nt(Math.abs(rest))}`;

    const top = L.niceMax(Math.max(0, ...Object.values(s.byDay))), pick = s.days.includes(S.pick) ? S.pick : '';
    const pl = pick ? s.cur.filter(e => e.d === pick) : [], maxDay = Object.entries(s.byDay).sort((a, b) => b[1] - a[1])[0];
    if (!wk) {
      const l = pick ? all().filter(e => e.d === pick).sort(newest) : [], ds = dupIds();
      $('chart').innerHTML = calHtml(s, pick) + (pick ? `<div class="day" id="cal-day"><header><span>${L.md(pick)}（${L.wd(pick)}）</span><span class="num">${nt(L.total(pl))}</span></header>${l.length ? `<ul>${l.map(e => rowHtml(e, ds.has(e.id))).join('')}</ul>` : '<p class="empty">這天沒有紀錄</p>'}</div>` :
        `<p class="mute" style="margin-top:10px">${maxDay?.[1] > 0 ? `最多的是 ${L.md(maxDay[0])}（${L.wd(maxDay[0])}）${nt(maxDay[1])}，顏色越深花越多。` : ''}點一天看那天的明細。</p>`);
    } else $('chart').innerHTML = !s.cur.length ? `<p class="empty">這段時間還沒有紀錄</p>` :
      `<div class="read">${pick ? `<span>${L.md(pick)}（${L.wd(pick)}）<b class="num">${nt(L.total(pl))}</b>，${pl.length} 筆</span>${pl.length ? `<button data-day="${pick}">看明細</button>` : ''}` : `<span class="mute">最多的是 ${L.md(maxDay[0])}（${L.wd(maxDay[0])}）${nt(maxDay[1])}。點長條看當天</span>`}</div>
      <div class="chart"><div class="plot ${pick ? 'pick' : ''}"><u style="top:0"></u><u style="top:50%"></u>${s.days.map(d => `<button data-pick="${d}" aria-pressed="${d === pick}" aria-label="${L.md(d)} ${nt(s.byDay[d] || 0)}"><i style="height:${(s.byDay[d] || 0) / top * 100}%"></i></button>`).join('')}${s.avg > top * .04 ? `<s style="bottom:${s.avg / top * 100}%"></s>` : ''}</div>
      <div class="ticks num" aria-hidden="true"><span style="bottom:100%">${top.toLocaleString('en-US')}</span><span style="bottom:50%">${(top / 2).toLocaleString('en-US')}</span></div>
      <div class="xs" aria-hidden="true">${s.days.map(d => `<span>${L.wd(d)}</span>`).join('')}</div></div>
      <p class="mute" style="margin-top:6px">虛線是平均每天 ${nt(s.avg)}</p>`;

    const big = s.cats[0]?.amt || 1;
    $('cats').innerHTML = s.cats.length ? s.cats.map(c => {
      const dv = c.amt - c.prev;
      return `<button class="cat" data-cat="${esc(c.id)}"><span>${esc(cat(c.id).name)}<small>${Math.round(c.amt / s.sum * 100)}%${s.prevAny && dv ? `，${dv > 0 ? '多' : '少'} ${nt(Math.abs(dv))}` : ''}</small>${lim[c.id] ? `<small class="${c.amt > lim[c.id] ? 'warn' : ''}" style="display:block;margin:0">上限 ${nt(lim[c.id])}，${c.amt > lim[c.id] ? '超過' : '剩'} ${nt(Math.abs(lim[c.id] - c.amt))}</small>` : ''}</span><b class="num">${nt(c.amt)}</b><span class="t"><i style="width:${c.amt / big * 100}%"></i></span></button>`;
    }).join('') : '<p class="empty">記幾筆之後，這裡會列出錢花在哪</p>';

    $('avg').innerHTML = s.meals.some(m => m.n) ? `<h2>一餐平均多少</h2><div class="avg">${s.meals.map(m => `<div><span>${m.name}</span><b class="num">${m.n ? nt(m.avg) : '沒有'}</b><small>${m.n} 天有花</small></div>`).join('')}</div>` : '';

    const sv = wk ? [] : L.savings(all(), t), one = sv.find(x => x.m === s.a.slice(0, 7)), sign = n => (n < 0 ? '-' : '') + nt(Math.abs(n));
    $('save').innerHTML = wk ? '' : `<h2>每個月存下多少</h2>` + (!sv.some(x => x.inc) ? '<p class="empty">記下薪水之類的收入，就會算出每個月存下多少。<br><button class="solid" data-income style="margin-top:12px">記一筆收入</button></p>' :
      (one ? `<p class="saved"><span>${one.inc ? (one.save < 0 ? '花的比收入多' : `${name || range}${one.m === t.slice(0, 7) ? '目前' : ''}存下`) : `${name || range}還沒記收入`}</span><b class="num">${one.inc ? nt(Math.abs(one.save)) : ''}</b></p>` : '') +
      `<table><thead><tr><th>月份</th><th>收入</th><th>花費</th><th>存下</th></tr></thead><tbody>${sv.filter(x => x.any).map(x => `<tr${x === one ? ' class="on"' : ''}><th scope="row">${x.m.slice(0, 4) !== t.slice(0, 4) ? x.m.slice(0, 4) + '/' : ''}${+x.m.slice(5)}月</th><td>${x.inc ? nt(x.inc) : '沒記'}</td><td>${nt(x.out)}</td><td><b>${x.inc ? sign(x.save) : ''}</b></td></tr>`).join('')}</tbody></table>`);

    const notes = [];
    if (s.cats.length) {
      const eat = s.cats.filter(c => cat(c.id).eat).reduce((n, c) => n + c.amt, 0);
      if (eat) notes.push(`吃吃喝喝一共 ${nt(eat)}，占 ${Math.round(eat / s.sum * 100)}%。`);
      const up = s.prevAny && [...s.cats].sort((a, b) => (b.amt - b.prev) - (a.amt - a.prev))[0];
      if (up && up.amt > up.prev) notes.push(`增加最多的是${cat(up.id).name}，比${prevName}${s.live ? '同期' : ''}多 ${nt(up.amt - up.prev)}。`);
      const total3 = L.MEALS.length * s.past;
      if (s.missed > total3 / 2) notes.push('這段時間沒記的餐比有記的多，數字先當參考就好。');
      else if (s.missed) notes.push(`${s.live ? '到昨天為止' : `這${wk ? '一週' : '個月'}`}有 ${s.missed} 餐沒有記，實際花費可能更高。`);
      const others = owedSum(s.cur.filter(e => e.other > 0));
      if (others) notes.push(`另外幫別人付了 ${nt(others)}，不算在上面的金額裡。`);
      const dn = dupes().filter(p => p.drop.d >= s.a && p.drop.d <= s.b);
      if (dn.length) notes.push(`有 ${dn.length} 組疑似重複還沒處理，總額可能多算 ${nt(L.total(dn.map(p => p.drop)))}。`);
    }
    $('notes').innerHTML = notes.length ? `<h2>這${unit === '週' ? '一週' : '個月'}的重點</h2><ul class="notes">${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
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
    if (fail === texts.length) { $('im-err').textContent = '這個檔案裡找不到發票。請選財政部寄來的「消費發票彙整通知」CSV，或含有「發票號碼、發票日期、金額」欄位的檔案。'; return; }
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
    const facts = [im.old && `${im.old} 張之前匯入過，已略過`, im.voided && `${im.voided} 張作廢或金額為 0，已略過`, im.bad && `${im.bad} 張資料不完整，已略過`, im.fail && `${im.fail} 個檔案讀不出發票`, im.list.some(e => e.allow) && `${im.list.filter(e => e.allow).length} 張有折讓，請核對金額`].filter(Boolean);
    $('im-prev').innerHTML = `<h2>${im.list.length ? `找到 ${im.list.length} 張新發票，共 ${nt(L.total(im.list))}` : '沒有新的發票要匯入'}</h2><div class="sum mute">${facts.map(f => `<span>${esc(f)}</span>`).join('')}</div>
      ${dup.size ? `<p class="warn" style="margin-bottom:6px">${dup.size} 張和你記過的很像，匯入後可以合併</p>` : ''}
      ${list.slice(0, 300).map(e => `<div class="prow"><div><strong>${esc(e.place || '沒有店名')}</strong><span class="mute">${L.md(e.d)}（${L.wd(e.d)}）${esc(e.note ? '・' + e.note.slice(0, 22) : '')}</span>${dup.has(e.id) ? `<div class="dup" style="font-size:14px">疑似重複：${esc(L.md(dup.get(e.id).d) + ' ' + title(dup.get(e.id)))}</div>` : ''}</div><div style="text-align:right"><b class="num" style="font-size:18px">${nt(e.amt)}</b><div class="sel"><select data-imcat="${esc(e.id)}" aria-label="${esc(e.place)} 的分類">${cats().map(c => `<option value="${esc(c.id)}"${c.id === e.cat ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div></div></div>`).join('')}
      ${list.length > 300 ? `<p class="mute" style="padding:12px 0">另外 ${list.length - 300} 張也會一起匯入</p>` : ''}
      <div class="go"><button class="ghost" id="im-cancel">${im.list.length ? '取消' : '回上一頁'}</button>${im.list.length ? `<button class="solid" id="im-ok">匯入 ${im.list.length} 張</button>` : ''}</div>`;
    $('main').scrollTop = 0;
  }
  async function readFiles(files) {
    if (!files.length) return;
    if (S.state !== 'ok') { $('im-err').textContent = '這台裝置不能存資料，請關掉無痕模式再試。'; return; }
    try { preview(await Promise.all([...files].map(async f => L.decode(await f.arrayBuffer())))); }
    catch { $('im-err').textContent = '檔案讀取失敗，請再選一次。'; }
    $('file').value = '';
  }
  $('file').onchange = ev => readFiles(ev.target.files);
  for (const t of ['dragover', 'dragleave', 'drop']) $('drop').addEventListener(t, ev => { ev.preventDefault(); $('drop').classList.toggle('over', t === 'dragover'); if (t === 'drop') readFiles(ev.dataTransfer.files); });
  $('paste-go').onclick = () => { if (S.state !== 'ok') return $('im-err').textContent = '這台裝置不能存資料，請關掉無痕模式再試。'; if ($('paste').value.trim()) preview([$('paste').value]); };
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
    if (!seen.left) return say(seen.right ? '這是右邊那一個，左邊的也要拍進去。' : '這不是發票的 QR Code。要掃的是電子發票上左右兩個方塊。');
    const r = L.parseQr([seen.left, seen.right].filter(Boolean));
    if (!still && !seen.right && r.items.length < r.count) { // 多等一下右邊那個
      since ||= Date.now();
      if (Date.now() - since < 1500) return say('讀到了。右邊那個也放進畫面，品項會比較完整。');
    }
    found(r);
  }
  function found(r) {
    stopScan(); seen = {}; since = 0;
    if (S.state !== 'ok') return say('這台裝置不能存資料，請關掉無痕模式再試。');
    const had = all().find(e => e.inv === r.inv);
    if (had) { say(`這張 ${r.inv} 已經記過了：${L.md(had.d)} ${title(had)} ${nt(had.amt)}。`); return openSheet(had, 'edit'); }
    const known = [...spend()].sort((a, b) => (b.c || 0) - (a.c || 0)).find(e => e.seller === r.seller && e.place);
    const goods = r.items.filter(i => i.a >= 0), place = known?.place || '';
    const e = { d: r.d, amt: r.amt || '', place, note: goods.map(i => i.n).join('、').slice(0, 60), inv: r.inv, seller: r.seller, items: r.items.map(i => `${i.n} ${nt(i.a)}`).join('\n').slice(0, 600),
      cat: known && !/超商|7-?11|全家|全聯|萊爾富|家樂福/i.test(place) ? known.cat : L.guessInvoice({ shop: place, items: r.items }, {}) };
    if (r.amt) { const p = L.findDupes([...spend(), { ...e, id: 'scan-new' }]).find(p => p.keep.id === 'scan-new' || p.drop.id === 'scan-new'); if (p) e.twin = p.keep.id === 'scan-new' ? p.drop : p.keep; }
    say(`讀到 ${r.inv}，核對一下再存。`);
    openSheet(e);
  }
  const noCam = () => say('相機打不開。請到 iPhone 的設定允許這個網站使用相機，或改用上面的「拍照或選照片」。');
  $('cam-go').onclick = async () => {
    seen = {}; since = 0; say('把發票上兩個 QR Code 放進畫面。');
    if (!navigator.mediaDevices?.getUserMedia) return noCam();
    $('cam').hidden = false; $('cam-go').hidden = true;
    try { await Scan.start($('cam-v'), c => onCodes(c)); }
    catch (err) { stopScan(); err.message === 'load' ? say('掃描的程式沒下載到，請確認有網路後再試。') : noCam(); }
  };
  $('cam-stop').onclick = () => { stopScan(); say(''); };
  $('shot').onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    stopScan(); seen = {}; since = 0; say('讀取中…');
    try { const c = await Scan.photo(f); if (!c.length) say('照片裡找不到 QR Code。靠近一點、拍清楚一點再試一次。'); else onCodes(c, true); }
    catch (err) { say(err.message === 'load' ? '掃描的程式沒下載到，請確認有網路後再試。' : '這張照片打不開，請換一張。'); }
    ev.target.value = '';
  };
  document.addEventListener('visibilitychange', () => document.hidden && stopScan());

  // ---- 記一筆 ----
  // mode：'' 新的一筆、'edit' 改一筆、'fixed' 新增每月固定、'fixedit' 改每月固定
  let fromHome = false, sheetPicked = false;
  const isFixed = () => S.mode.startsWith('fix');
  const inFavs = e => (S.prefs.favs || []).some(f => L.favKey(f) === L.favKey(e));
  function openSheet(e, mode = '', home) {
    S.mode = mode; S.edit = mode === 'edit' || mode === 'fixedit' ? e : null; fromHome = !!home; sheetPicked = !!(S.edit || e.cat);
    S.side = L.isIncome(e) ? 'in' : 'out';
    $('f-amt').value = L.calcNote(e.eq, e.amt) || (e.amt === 0 || e.amt ? e.amt : ''); rSum(); $('f-place').value = e.place || ''; $('f-note').value = e.note || '';
    S.pre = !S.edit && e.inv ? { inv: e.inv, items: e.items || '', seller: e.seller || '' } : null;
    $('f-other-on').checked = e.other > 0; $('f-other').value = e.other > 0 && e.other < e.amt ? e.other : ''; $('f-who').value = e.who || ''; $('f-got').checked = !!e.got; rWho();
    $('f-date').value = e.d || today(); $('f-date').max = L.addDays(today(), 366); $('f-day').value = e.day || L.toDate(today()).getDate();
    $('newcat').hidden = true; $('f-newcat').value = ''; $('f-fix').checked = false; $('f-fav').checked = mode === 'edit' && inFavs(e);
    $('f-inv').hidden = !e.inv && !e.fx; $('f-inv').innerHTML = e.inv ? `${e.twin ? `<p class="warn">和 ${L.md(e.twin.d)}「${esc(title(e.twin))}」${nt(e.twin.amt)} 很像。如果是同一筆，存好後到「明細」按合併。</p>` : ''}<b>發票 ${esc(e.inv)}</b><br>${esc(e.items || '').replace(/\n/g, '<br>')}` : e.fx ? '這筆是每月固定自動記的。這裡只改這一筆，之後的金額到「設定」改。' : '';
    rCats(e.cat || (S.side === 'in' ? 'salary' : defaultCat())); rPlaces(); rSheet();
    $('sheet').showModal(); $('sh-body').scrollTop = 0;
    if (!S.edit && !(e.inv && e.amt)) (home && e.amt ? $('f-place') : $('f-amt')).focus();
  }
  // 依照目前是花費或收入、一次或每月固定，決定要出現哪些欄位
  function rSheet() {
    const fx = isFixed(), inc = S.side === 'in', ed = !!S.edit;
    $('sh-title').textContent = { edit: '修改這筆', fixed: '新增每月固定', fixedit: '修改每月固定' }[S.mode] || '記一筆';
    for (const b of document.querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', b.dataset.kind === S.side);
    $('l-note').textContent = inc ? '備註' : '買了什麼'; $('f-note').placeholder = inc ? '可以不填' : fx ? '例如 房租、電話費' : '例如 便當、衛生紙';
    $('w-place').hidden = inc; $('w-date').hidden = fx; $('w-day').hidden = !fx;
    $('w-fix').hidden = fx || !!S.edit?.fx; $('w-fav').hidden = fx || inc;
    $('w-other').hidden = fx || inc; $('other-more').hidden = !$('f-other-on').checked;
    $('f-del').hidden = !ed; $('f-del').textContent = fx ? '停止自動記' : '刪除';
    $('f-zero').hidden = ed || fx || inc || !L.MEALS.some(m => m.id === pickedCat());
    $('f-save').textContent = S.mode ? '存好' : '記下來';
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
  $('f-cats').onchange = () => { sheetPicked = true; rPlaces(); rSheet(); };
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
  function rSum() { const v = plus($('f-amt')), on = L.isCalc(v), n = L.calc(v); $('f-amt').classList.toggle('long', on); $('f-sum').hidden = !on; $('f-sum').textContent = n > 0 ? `算出來 ${nt(n)}` : '算出來要大於 0'; }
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
    if (!zero && !(amt > 0) && !(old && old.amt === 0 && amt === 0)) { $('f-amt').focus(); return toast(L.isCalc($('f-amt').value) ? '算出來要大於 0' : '先填金額'); }
    if (isFixed()) return saveFixed(amt);
    const d = $('f-date').value || today(), was = levels(), inc = S.side === 'in';
    const on = !zero && !inc && $('f-other-on').checked, part = +digits($('f-other')) || amt;
    if (on && part > amt) { $('f-other').focus(); return toast('幫別人付的不能比總額多'); }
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
    if (S.pre) say('記好了，可以掃下一張。');
    await remember(share.who);
    if (Object.keys(patch).length && !await savePrefs(patch)) return;
    toast((old ? '改好了' : zero ? `${cat(e.cat).name}記為沒花錢` : `記下 ${title(e)} ${nt(amt)}`) + extra + crossed(was), async () => { if (await revert(ch)() && Object.keys(back).length) savePrefs(back); });
  }
  $('form').onsubmit = ev => { ev.preventDefault(); saveSheet(false); };
  $('f-zero').onclick = () => saveSheet(true);
  $('f-del').onclick = async () => {
    const e = S.edit;
    if (isFixed()) {
      const old = S.prefs.fixed || [];
      if (await savePrefs({ fixed: old.filter(f => f.id !== e.id) })) { $('sheet').close(); toast('之後不再自動記，已經記的都留著', () => savePrefs({ fixed: old })); }
      return;
    }
    const ch = [{ id: e.id, before: e, after: null }]; if (await commit(ch)) { $('sheet').close(); toast('刪掉了', revert(ch)); }
  };

  // ---- 設定 ----
  function rSet() {
    rSync();
    $('st-rem').textContent = !S.sync.linked ? '要先連接 GitHub，提醒才知道你哪一餐還沒記。' : '時間到了那一餐還沒記，Claude 才會提醒你。預算快用完時，當天最後一次提醒也會說。改時間最慢隔天生效，想今天就生效，到專案對話說一聲。';
    const fx = S.prefs.fixed || [], fl = favs();
    $('st-fixed').innerHTML = fx.map(f => `<button class="row" data-fixed="${esc(f.id)}"><span class="tag ${L.isIncome(f) ? 'inc' : ''}" aria-hidden="true">${f.day}</span><span><strong>${esc(title(f))}</strong><em>每月 ${f.day} 號，${nextText(f)}</em></span><span class="num">${L.isIncome(f) ? '+' : ''}${nt(f.amt)}</span></button>`).join('') || '<p>房租、電話費、訂閱、薪水這類每個月一樣的，設定一次就會自動記。</p>';
    const owes = new Map(groups().map(g => [g.who, g]));
    $('st-people').innerHTML = people().map(n => { const g = owes.get(n); return `<div class="inline" style="align-items:center"><span style="flex:1">${esc(n)} <span class="mute">${g ? g.left ? `還欠 ${nt(g.left)}` : '都還清了' : ''}</span></span><button class="warn" data-unperson="${esc(n)}" aria-label="移除 ${esc(n)}">移除</button></div>`; }).join('') || '<p class="mute">幫別人付的時候打過名字，就會自動出現在這裡。</p>';
    $('st-favs').innerHTML = fl.map((f, i) => `<div class="inline" style="align-items:center"><span style="flex:1">${esc(f.note || f.place)} <b class="num">${nt(f.amt)}</b></span><button class="warn" data-unfav="${i}" aria-label="移除 ${esc(f.note || f.place)}">移除</button></div>`).join('') + '<p class="mute">同樣的東西、同樣的金額記過 3 次會自動出現。也可以在記帳時打開「放到常買」。</p>';
    const own = S.prefs.cats || [];
    $('st-cats').innerHTML = own.length ? own.map(c => `<div class="inline" style="align-items:center"><span style="flex:1">${esc(c.name)}</span><button class="warn" data-delcat="${esc(c.id)}">刪除</button></div>`).join('') + '<p class="mute">刪除後，原本的紀錄會歸到「其他」。</p>' : '<p>記一筆的時候，點分類最後面的「＋ 自訂」就能新增。</p>';
  }
  function rSync() {
    const s = S.sync; $('st-sync').textContent = syncText();
    $('st-link').textContent = s.linked ? '換一把金鑰' : '連接 GitHub'; $('st-link').className = s.linked && !SYNC[s.err] ? 'ghost' : 'solid';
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
    if (await savePrefs({ rem })) toast(S.sync.linked ? '存好了，最慢隔天開始照新的時間提醒' : '存好了，連接 GitHub 後才會提醒');
  }
  $('st-rems').onchange = saveRem;
  function openSet(at) {
    const b = S.prefs.budget || {}, by = Object.fromEntries((b.by || []).map(x => [x.c, x.amt]));
    $('st-total').value = b.total || ''; $('st-by').innerHTML = cats().map(c => `<label>${esc(c.name)}<input inputmode="numeric" data-lim="${esc(c.id)}" id="lim-${esc(c.id)}" placeholder="不限" value="${by[c.id] || ''}"></label>`).join('');
    $('st-more').open = !!(b.by || []).length; rRem(); rSet(); $('setd').showModal(); $('st-body').scrollTop = 0; if (at) $(at).focus();
  }
  async function saveBudget() {
    const b = { total: +digits($('st-total')) || 0, by: [...document.querySelectorAll('[data-lim]')].map(i => ({ c: i.dataset.lim, amt: +digits(i) || 0 })).filter(x => x.amt) };
    const old = S.prefs.budget || { total: 0, by: [] };
    if (JSON.stringify([b.total, b.by]) !== JSON.stringify([old.total || 0, old.by || []])) await savePrefs({ budget: b });
  }
  $('st-bud').onchange = saveBudget; $('st-bud').oninput = ev => digits(ev.target);
  $('setd').addEventListener('close', () => { saveBudget(); saveRem(); }); // iPhone 上直接按「完成」時，欄位可能還沒觸發 change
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
    form: '這不像剛剛做的金鑰。金鑰是 github_pat_ 開頭的一長串，請整串複製。', key: 'GitHub 不認得這把金鑰，可能少複製了幾個字，或是已經過期。',
    repo: `這把金鑰看不到 ${Backend.repo}。做金鑰時，第 2 步要選到 ${Backend.repo}。`, public: `${Backend.repo} 現在是公開的，別人看得到。請先到 GitHub 把它改成 Private。`,
    broad: `這把金鑰還能看到其他私人儲存庫。請重做一把，只選 ${Backend.repo}。`, write: '這把金鑰只能看、不能存。做金鑰時，Contents 要選 Read and write。',
    net: '連不上 GitHub，請確認網路後再試一次。', limit: 'GitHub 說太頻繁了，請過幾分鐘再試。',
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
    try { await Backend.link($('ln-key').value); $('ln-key').value = ''; $('link').close(); toast(S.sync.err ? syncText() : '連接好了，之後會自動同步'); }
    catch (e) { $('ln-err').textContent = WHY[e.code] || WHY.net; if (!e.code) console.error(e); }
    b.disabled = false; b.textContent = '連接';
  };
  $('st-link').onclick = openLink;
  $('st-now').onclick = async () => { await Backend.sync(); toast(syncText()); };
  $('st-out').onclick = async () => {
    const b = $('st-out'); if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '再按一次就登出'; setTimeout(() => { b.dataset.sure = ''; b.textContent = '在這台裝置登出'; }, 5000); return; }
    b.dataset.sure = ''; b.textContent = '在這台裝置登出';
    toast(await Backend.unlink() ? '已登出，這台裝置上的紀錄清掉了，GitHub 上的都還在' : '還有紀錄沒上傳，先不登出。請連上網路再試一次');
  };

  $('export').onclick = () => {
    const q = v => `"${String(v ?? '').replace(/"/g, '""').replace(/^([=+@-])/, "'$1")}"`;
    const rows = [['日期', '時間', '收支', '分類', '金額', '花在哪裡', '買了什麼', '發票號碼', '幫別人付', '幫誰', '收回日期'], ...[...all()].sort((a, b) => a.d.localeCompare(b.d)).map(e => [e.d, e.t, L.isIncome(e) ? '收入' : '花費', cat(e.cat).name, e.amt, e.place, e.note, e.inv, e.other || '', e.who || '', e.got || ''])];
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
    else if (D.got) gotBack(D.got);
    else if ('gotall' in D) gotAll(D.gotall);
    else if ('unperson' in D) savePrefs({ people: people().filter(n => n !== D.unperson) });
    else if ('owed' in D) { S.owedOpen = true; S.month = today().slice(0, 7); S.q = S.qcat = ''; $('q').value = ''; go('list'); }
    else if (D.meal) { const l = all().filter(e => e.d === today() && e.cat === D.meal); l.length === 1 ? openSheet(l[0], 'edit') : openSheet({ cat: D.meal }); }
    else if (D.edit) { const e = all().find(x => x.id === D.edit); if (e) openSheet(e, 'edit'); }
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
  for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', ev => { if (ev.target === d) d.close(); });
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
    navigator.serviceWorker.addEventListener('controllerchange', () => had && toast('記帳機器人有新版本', () => location.reload(), '更新'));
  }
}
