// 讓舊的畫面測試跑在新的儲存方式上：把 jz:* 看成以前的 __store
(() => {
  const old = localStorage.getItem('__seed');
  if (window.__old && !old) { localStorage.setItem('__seed', '1'); for (const [p, d] of Object.entries(window.__old)) p.endsWith('/prefs') ? localStorage.setItem('jz:prefs', JSON.stringify(d)) : localStorage.setItem('jz:m:' + p.split('/').pop(), JSON.stringify(d.e || {})); }
  if ('__store' in window) return;
  Object.defineProperty(window, '__store', { get() { const o = {}; for (const k of Object.keys(localStorage)) { if (k.startsWith('jz:m:')) o['m/' + k.slice(5)] = { e: JSON.parse(localStorage[k]) }; if (k === 'jz:prefs') o['data/users/u1/prefs'] = JSON.parse(localStorage[k]); } return o; } });
  const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (window.__fail && k.startsWith('jz:')) throw new Error('full'); return set.call(this, k, v); };
  const mk = URL.createObjectURL; URL.createObjectURL = f => { f.text().then(t => window.__saved = { name: f.name, text: '\uFEFF' + t.replace(/^\uFEFF/, '') }); return mk.call(URL, f); };
  delete Navigator.prototype.canShare;
})();
