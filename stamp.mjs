// 改完網頁後執行：node stamp.mjs。版本變了，已經裝在手機上的才會換成新的。
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sw = readFileSync('sw.js', 'utf8'), files = JSON.parse(sw.match(/FILES = (\[.*\])/)[1].replaceAll("'", '"'));
const h = createHash('sha256').update(sw.replace(/VERSION = '.*'/, ''));
for (const f of files) h.update(readFileSync(f === './' ? 'index.html' : f));
writeFileSync('sw.js', sw.replace(/VERSION = '.*'/, `VERSION = '${h.digest('hex').slice(0, 10)}'`));
