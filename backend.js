'use strict';
// 存資料的地方。app.js 只認得最下面 return 的那幾個動作，要換地方存，改 GitHub() 這一段就好。
//
// 每筆紀錄先存在這台裝置，再同步到私人儲存庫。儲存庫裡的檔案：
//   months/2026-12.json   { "e": { id: 紀錄 } }，刪掉的留著 x 記號
//   prefs.json            分類、預算、每月固定、常買
// 還沒上傳的放在 jz:q，上傳成功才拿掉，所以斷網、關掉網頁都不會少。
// 兩台裝置改到同一個月時，以「筆」為單位合併；同一筆則後上傳的為準。
self.Backend = (() => {
  const cfg = self.JZ_CONFIG || {}, M = 'jz:m:', P = 'jz:prefs', Q = 'jz:q', SHA = 'jz:sha', KEY = 'jz:key', BR = 'jz:branch';
  const owner = cfg.owner || location.hostname.split('.')[0], repo = cfg.repo, base = `${cfg.api}/repos/${owner}/${repo}`;
  const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { throw { code: 'quota_exceeded' }; } };
  const months = () => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(M)) o[k.slice(M.length)] = read(k) || {}; } return o; };
  const queue = () => { const q = read(Q) || {}; return { months: q.months || {}, prefs: q.prefs || {}, first: !!q.first }; };
  const pending = () => { const q = queue(); return Object.values(q.months).reduce((n, m) => n + Object.keys(m).length, 0) + (Object.keys(q.prefs).length ? 1 : 0); };
  const key = () => localStorage.getItem(KEY) || '';
  const wait = ms => new Promise(r => setTimeout(r, ms));

  let on, fresh = false, err = '', etag = '', busy = false, checked = false;
  const status = () => ({ linked: !!key(), fresh: !key() || fresh, err, busy, pending: key() ? pending() : 0, repo: `${owner}/${repo}` });
  const show = () => on.onChange({ months: months(), prefs: read(P) || { cats: [] }, status: status() });
  const fail = code => Object.assign(new Error(code), { code });

  // ---- GitHub ----
  const enc = s => { let b = ''; for (const c of new TextEncoder().encode(s)) b += String.fromCharCode(c); return btoa(b); };
  async function call(path, { method = 'GET', body, tag, raw, token = key(), full } = {}) {
    let r;
    const headers = { Authorization: `Bearer ${token}`, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json' };
    if (tag) headers['If-None-Match'] = tag;
    if (body) headers['Content-Type'] = 'application/json';
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
    try { r = await fetch((full || base) + path, { method, headers, cache: 'no-store', signal: ctl.signal, body: body && JSON.stringify(body) }); }
    catch { throw fail('net'); } finally { clearTimeout(t); }
    if (r.ok || r.status === 304) return r;
    if (r.status === 401) throw fail('key');
    if (r.status === 429 || (r.status === 403 && (r.headers.get('retry-after') || r.headers.get('x-ratelimit-remaining') === '0'))) throw fail('limit');
    if (r.status === 403) throw fail(method === 'GET' ? 'repo' : 'write');
    if (r.status === 404) throw fail(method === 'GET' ? 'repo' : 'write'); // 沒有權限時 GitHub 也回 404
    if (r.status === 409 || r.status === 422) throw fail('conflict');
    throw fail('net');
  }
  const file = (path, text, sha) => call(`/contents/${path}`, { method: 'PUT', body: { message: path === 'prefs.json' ? '更新設定' : path === 'README.md' ? '建立記帳紀錄儲存庫' : `更新 ${path.slice(7, 14)} 的紀錄`, content: enc(text), branch: localStorage.getItem(BR) || undefined, sha } });
  const monthText = e => `{"e":{\n${Object.entries(e).sort(([i, a], [j, b]) => (a.d || '').localeCompare(b.d || '') || (a.c || 0) - (b.c || 0) || (i < j ? -1 : 1)).map(([id, v]) => `${JSON.stringify(id)}:${JSON.stringify(v)}`).join(',\n')}\n}}\n`;

  const recent = {}; // 剛上傳的檔案，GitHub 的清單可能慢幾秒，舊的先不理
  async function pull() {
    if (!checked) { // 每次打開先確認儲存庫還是私人的，被改成公開就不再上傳
      const info = await (await call('')).json(); if (info.private !== true) throw fail('public');
      localStorage.setItem(BR, info.default_branch || 'main'); checked = true;
    }
    let r; try { r = await call(`/git/trees/${encodeURIComponent(localStorage.getItem(BR) || 'main')}?recursive=1`, { tag: etag }); }
    catch (e) { if (e.code === 'conflict') return joined({}); throw e; } // 空的儲存庫
    if (r.status === 304) return;
    const tag = r.headers.get('etag') || '', tree = (await r.json()).tree.filter(f => /^(months\/\d{4}-\d\d|prefs)\.json$/.test(f.path)), known = read(SHA) || {}, got = {};
    let wrong = false, stale = false;
    for (const f of tree) {
      if (known[f.path] === f.sha) continue;
      if (recent[f.path]?.old === f.sha && Date.now() - recent[f.path].t < 120000) { stale = true; continue; }
      try { got[f.path] = { sha: f.sha, data: JSON.parse(await (await call(`/git/blobs/${f.sha}`, { raw: true })).text()) }; }
      catch (e) { if (e.code) throw e; wrong = true; }
    }
    joined(got);
    const now = read(SHA) || {}, paths = new Set(tree.map(f => f.path));
    for (const p in now) if (!paths.has(p) && !(recent[p] && Date.now() - recent[p].t < 120000)) delete now[p]; // 儲存庫裡被刪掉的，下次改到時重新建立
    put(SHA, now);
    if (wrong) throw fail('data'); // 有檔案被改壞了，不要拿這台的內容蓋過去
    etag = stale ? '' : tag;
  }
  // 儲存庫的內容 + 這台還沒上傳的 = 畫面上的內容。中間沒有 await，另一個分頁不會插進來
  function joined(got) {
    const q = queue(), sha = read(SHA) || {};
    for (const p in got) {
      const d = got[p].data; sha[p] = got[p].sha;
      if (p === 'prefs.json') { if (q.first) q.prefs = firstPrefs(q.prefs, d); put(P, { cats: [], ...d, ...q.prefs }); continue; }
      const m = p.slice(7, 14), e = d.e || {};
      if (q.first) for (const id in e) delete q.months[m]?.[id]; // 第一次連接：儲存庫裡已經有的，以儲存庫為準
      if (q.months[m] && !Object.keys(q.months[m]).length) delete q.months[m];
      put(M + m, { ...e, ...q.months[m] });
    }
    q.first = false; put(Q, q); put(SHA, sha);
  }
  // 第一次連接時，只補上儲存庫裡還沒有的設定
  function firstPrefs(mine, theirs) {
    const p = {}, own = theirs.cats || [], more = (mine.cats || []).filter(c => !own.some(x => x.id === c.id));
    if (more.length) p.cats = [...own, ...more];
    const ppl = (mine.people || []).filter(n => !(theirs.people || []).includes(n));
    if (ppl.length && theirs.people) p.people = [...theirs.people, ...ppl];
    for (const k in mine) if (k !== 'cats' && !(Array.isArray(theirs[k]) ? theirs[k].length : theirs[k])) p[k] = mine[k];
    return p;
  }
  async function push() {
    for (let n = 0; pending(); n++) {
      if (n) await wait(cfg.gap ?? 1000); // GitHub 建議連續寫入至少隔一秒
      const q = queue(), m = Object.keys(q.months)[0];
      if (!m && !Object.keys(q.prefs).length) return;
      const path = m ? `months/${m}.json` : 'prefs.json', sent = JSON.stringify(m ? q.months[m] : q.prefs), sha = (read(SHA) || {})[path];
      const res = await (await file(path, m ? monthText(read(M + m) || {}) : JSON.stringify(read(P), null, 1) + '\n', sha)).json();
      recent[path] = { old: sha, t: Date.now() };
      const now = queue(), was = JSON.parse(sent), left = m ? now.months[m] || {} : now.prefs; // 上傳期間又改過的要留著
      for (const k in was) if (JSON.stringify(left[k]) === JSON.stringify(was[k])) delete left[k];
      if (m && !Object.keys(left).length) delete now.months[m];
      put(Q, now); put(SHA, { ...read(SHA), [path]: res.content.sha });
    }
  }
  const locked = f => navigator.locks ? navigator.locks.request('jz-sync', f) : f();
  let again = false, timer = 0;
  async function sync() {
    if (!key()) return;
    if (busy) { again = true; return; }
    busy = true; clearTimeout(timer); show();
    try {
      await locked(async () => {
        for (let i = 0; ; i++) {
          try { await pull(); show(); await push(); break; }
          catch (e) { if (e.code !== 'conflict' || i > 4) throw e; etag = ''; await wait(300 * (i + 1)); } // 別台裝置剛好也在寫，拿新的再試
        }
      });
      fresh = true; err = '';
    } catch (e) { err = e.code === 'conflict' ? 'net' : e.code || 'net'; if (!e.code) console.error(e); }
    busy = false; show();
    if (again) { again = false; return sync(); }
    if (pending() && ['net', 'limit'].includes(err)) kick(err === 'limit' ? 90000 : 15000);
  }
  const kick = ms => { clearTimeout(timer); timer = setTimeout(sync, ms); };

  // 手機通知：一台裝置一個檔案。sub 給 null 就是刪掉
  async function savePush(id, sub) {
    const p = `/contents/push/subs/${id}.json`, branch = localStorage.getItem(BR) || undefined;
    const sha = await call(p).then(r => r.json()).then(j => j.sha, e => { if (e.code === 'repo') return undefined; throw e; }); // 還沒有這個檔案
    if (sub) await call(p, { method: 'PUT', body: { message: '開啟手機通知', content: enc(JSON.stringify(sub) + '\n'), sha, branch } });
    else if (sha) await call(p, { method: 'DELETE', body: { message: '關掉手機通知', sha, branch } });
  }

  // ---- 給 app.js 用 ----
  return {
    async open(cb) {
      on = cb;
      try { localStorage.setItem('jz:try', '1'); localStorage.removeItem('jz:try'); } catch { return on.onBlocked(); }
      navigator.storage?.persist?.().catch(() => { });
      addEventListener('storage', ev => { if (!ev.key || ev.key.startsWith('jz:')) show(); });
      addEventListener('online', sync);
      document.addEventListener('visibilitychange', () => { if (!document.hidden || pending()) sync(); });
      setInterval(() => document.hidden || err === 'key' || sync(), 60000);
      show(); await sync();
    },
    saveMonth(m, patch) {
      put(M + m, { ...read(M + m), ...patch });
      if (key()) { const q = queue(); q.months[m] = { ...q.months[m], ...patch }; put(Q, q); kick(250); }
    },
    savePrefs(patch) {
      put(P, { cats: [], ...read(P), ...patch });
      if (key()) { const q = queue(); q.prefs = { ...q.prefs, ...patch }; put(Q, q); kick(250); }
    },
    sync, savePush,
    // 檢查金鑰能不能用，能用才留在這台裝置。失敗時丟出 code：form key repo public broad write net limit
    async link(token) {
      token = token.trim(); if (!/^github_pat_\w{20,}$/.test(token)) throw fail('form');
      const info = await (await call('', { token })).json();
      if (info.private !== true) throw fail('public');
      const others = await call('/user/repos?visibility=private&per_page=100', { token, full: cfg.api }).then(r => r.json(), e => { if (e.code === 'net') throw e; return []; });
      if (Array.isArray(others) && others.some(r => r.full_name.toLowerCase() !== info.full_name.toLowerCase())) throw fail('broad');
      localStorage.setItem(BR, info.default_branch || 'main');
      try { await call('/git/blobs', { method: 'POST', token, body: { content: 'ok' } }); } // 試寫一小塊，不會出現在儲存庫裡
      catch (e) {
        if (e.code !== 'conflict') throw e; // 空的儲存庫要先有第一個檔案
        await call('/contents/README.md', { method: 'PUT', token, body: { message: '建立記帳紀錄儲存庫', content: enc('# 記帳紀錄\n\n這裡放記帳機器人的紀錄，請保持 Private。\n') } });
      }
      if (!key()) put(Q, { months: months(), prefs: (({ cats, ...p }) => cats?.length ? { ...p, cats } : p)(read(P) || {}), first: true }); // 這台之前記的一起搬上去
      localStorage.removeItem(SHA); etag = ''; err = ''; fresh = checked = false; localStorage.setItem(KEY, token);
      await sync();
    },
    // 拿掉金鑰，連同這台裝置上的紀錄一起清掉。儲存庫裡的不動
    async unlink() {
      await sync(); if (pending()) return false;
      for (const k of Object.keys(localStorage)) if (k.startsWith('jz:')) localStorage.removeItem(k);
      fresh = checked = false; err = ''; etag = ''; show(); return true;
    },
    newKeyUrl(name) { return `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({ name, description: '記帳機器人用，只給 ' + repo, target_name: owner, expires_in: '366', contents: 'write' })}`; },
    repo, owner,
  };
})();
