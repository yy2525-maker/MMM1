// node migrate.js <months 的 db_list 檔> <prefs 的 db_get 檔 | none> <輸出資料夾>
const fs = require('fs'), path = require('path'), [, , mf, pf, dir] = process.argv;
const lines = f => fs.readFileSync(f, 'utf8').split('\n').map(l => { const i = l.indexOf('{'); if (i < 0) return null; try { return JSON.parse(l.slice(i, l.lastIndexOf('}') + 1)); } catch { return null; } }).filter(Boolean);
const text = e => `{"e":{\n${Object.entries(e).sort(([i, a], [j, b]) => (a.d || '').localeCompare(b.d || '') || (a.c || 0) - (b.c || 0) || (i < j ? -1 : 1)).map(([id, v]) => `${JSON.stringify(id)}:${JSON.stringify(v)}`).join(',\n')}\n}}\n`;
fs.mkdirSync(path.join(dir, 'months'), { recursive: true });
for (const o of lines(mf)) { const e = (o.data || o).e; if (!/^\d{4}-\d\d$/.test(o.id) || !e) continue; fs.writeFileSync(path.join(dir, 'months', o.id + '.json'), text(e)); console.log(o.id, Object.keys(e).length, '筆'); }
if (pf !== 'none') { const p = lines(pf).map(o => o.data || o).find(o => Array.isArray(o.cats)); if (p) { fs.writeFileSync(path.join(dir, 'prefs.json'), JSON.stringify(p, null, 1) + '\n'); console.log('設定', Object.keys(p).join()); } }
