// 記憶體版 db：set 取代、update 遞迴合併、onSnapshot 立即送出
(() => {
  const store = JSON.parse(localStorage.getItem('__db') || '{}'), subs = [];
  const isO = x => x && typeof x === 'object' && !Array.isArray(x);
  const mergeD = (a, b) => { const o = { ...a }; for (const k in b) o[k] = isO(b[k]) && isO(o[k]) ? mergeD(o[k], b[k]) : b[k]; return o; };
  const freeze = o => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };
  const snap = p => ({ id: p.split('/').pop(), exists: p in store, data: () => p in store ? freeze(JSON.parse(JSON.stringify(store[p]))) : undefined, metadata: { fromCache: false, hasPendingWrites: false } });
  const docs = c => Object.keys(store).filter(p => p.startsWith(c + '/') && p.split('/').length === c.split('/').length + 1).sort().map(snap);
  const qs = c => { const d = docs(c); return { docs: d, size: d.length, empty: !d.length, metadata: { fromCache: false }, docChanges: () => [] }; };
  const fire = () => { localStorage.setItem('__db', JSON.stringify(store)); subs.forEach(f => f()); };
  window.__writes = 0;
  const wait = () => new Promise(r => setTimeout(r, 15));
  const chk = d => { if (JSON.stringify(d) === undefined || /undefined/.test(Object.values(d))) throw { code: 'invalid_argument' }; };
  const doc = p => { if (p.split('/').length % 2) throw new TypeError('parity ' + p); return {
    get: async () => { await wait(); return snap(p); },
    set: async d => { await wait(); if (window.__fail) throw { code: 'invalid_argument' }; chk(d); store[p] = JSON.parse(JSON.stringify(d)); window.__writes++; fire(); },
    update: async d => { await wait(); if (window.__fail || !(p in store)) throw { code: 'invalid_argument' }; store[p] = mergeD(store[p], JSON.parse(JSON.stringify(d))); window.__writes++; fire(); },
    onSnapshot: f => { const g = () => f(snap(p)); subs.push(g); setTimeout(g, 20); return () => { }; } }; };
  const collection = c => { if (c.split('/').length % 2 === 0) throw new TypeError('parity ' + c); return { doc: id => doc(c + '/' + id), onSnapshot: f => { const g = () => f(qs(c)); subs.push(g); setTimeout(g, 20); return () => { }; } }; };
  window.__store = store;
  const caps = { db: { doc, collection }, user: { id: async () => 'u1' }, downloads: { save: async x => { window.__saved = { name: x.filename, text: await x.data.text() }; } } };
  window.claude = { use: async n => caps[n] || null };
})();
