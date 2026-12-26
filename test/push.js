// 手機通知的傳送程式：用本機假的推播服務，收到的內容照手機的做法解開
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto'), A = require('assert');
const W = require('../reminder/webpush.js'), P = require('../reminder/push.js');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-test-')), vapid = W.keys(), got = [], status = { '/ok': 201, '/gone': 410 };
const put = (f, v) => { fs.mkdirSync(path.dirname(path.join(T, f)), { recursive: true }); fs.writeFileSync(path.join(T, f), JSON.stringify(v)); };
const phone = () => { const e = crypto.createECDH('prime256v1'); e.generateKeys(); return { e, auth: crypto.randomBytes(16) }; };
const hkdf = (ikm, salt, info, n) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, n));
function open(ph, body) { // 手機那一端（RFC 8291）
  const salt = body.subarray(0, 16), from = body.subarray(21, 21 + body[20]), data = body.subarray(21 + body[20]);
  const ikm = hkdf(ph.e.computeSecret(from), ph.auth, Buffer.concat([Buffer.from('WebPush: info\0'), ph.e.getPublicKey(), from]), 32);
  const d = crypto.createDecipheriv('aes-128-gcm', hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12));
  d.setAuthTag(data.subarray(-16)); const t = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]); A.equal(t[t.length - 1], 2);
  return JSON.parse(t.subarray(0, -1));
}
function signed(h, origin, now) {
  const [, jwt, k] = h.match(/^vapid t=([^,]+), k=(.+)$/); A.equal(k, vapid.public);
  const [a, b, sig] = jwt.split('.'), pub = Buffer.from(vapid.public, 'base64url'), key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
  A.ok(crypto.verify('sha256', Buffer.from(a + '.' + b), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')), '簽章');
  const c = JSON.parse(Buffer.from(b, 'base64url')); A.equal(c.aud, origin); A.equal(c.sub, 'https://yy2525-maker.github.io/MMM1/'); A.ok(c.exp * 1000 > Date.now() && c.exp * 1000 - Date.now() <= 24 * 36e5);
}
const ph = phone(), old = phone();
const srv = http.createServer((q, r) => { const b = []; q.on('data', x => b.push(x)); q.on('end', () => { got.push({ url: q.url, h: q.headers, body: Buffer.concat(b) }); r.writeHead(status[q.url]); r.end(); }); });
const e = (cat, d = '2026-12-25', more) => ({ d, cat, amt: 100, x: 0, ...more });
srv.listen(0, '127.0.0.1', async () => {
  const origin = `http://127.0.0.1:${srv.address().port}`, sub = (url, p) => ({ endpoint: origin + url, keys: { p256dh: p.e.getPublicKey().toString('base64url'), auth: p.auth.toString('base64url') } });
  const at = async t => { got.length = 0; const r = await P.run(T, new Date(t)); return { ...r, to: got.map(g => g.url), msgs: got.filter(g => g.url === '/ok' && status['/ok'] === 201).map(g => open(ph, g.body)) }; };
  put('months/2026-12.json', { e: {} });
  A.deepEqual((await at('2026-12-25T12:50:20+08:00')).results, [], '沒有手機訂閱就什麼都不做'); A.ok(!fs.existsSync(T + '/push/state.json'));
  put('push/vapid.json', vapid); put('push/subs/a.json', sub('/ok', ph)); put('push/subs/b.json', sub('/gone', old));
  // 剛開通知：打招呼；失效的記起來以後不傳
  let r = await at('2026-12-25T07:00:00+08:00'); A.deepEqual(r.to, ['/ok', '/gone']); A.equal(r.msgs[0].title, '通知開好了');
  signed(got[0].h.authorization, origin); A.equal(got[0].h['content-encoding'], 'aes128gcm'); A.ok(+got[0].h.ttl > 0);
  A.deepEqual((await at('2026-12-25T08:00:00+08:00')).to, [], '打過招呼、時間還沒到');
  r = await at('2026-12-25T08:50:05+08:00'); A.deepEqual(r.to, ['/ok']); A.deepEqual(r.msgs, [{ title: '早餐還沒記', body: '點一下記帳', tag: 'meal' }]);
  A.deepEqual((await at('2026-12-25T09:07:00+08:00')).to, [], '備用的不重傳');
  // 記過了就不傳
  put('months/2026-12.json', { e: { a: e('lunch') } }); A.deepEqual((await at('2026-12-25T12:49:30+08:00')).to, []); A.deepEqual(JSON.parse(fs.readFileSync(T + '/push/state.json')).sent, ['breakfast', 'lunch']);
  // 傳失敗不算傳過，下次再試；最後一次補說沒記的和欠款
  put('months/2026-12.json', { e: { a: e('lunch'), o: e('food', '2026-12-01', { other: 100, who: '小明', got: '' }) } });
  status['/ok'] = 500; r = await at('2026-12-25T19:50:10+08:00'); A.match(r.error, /^500/); status['/ok'] = 201;
  r = await at('2026-12-25T20:07:00+08:00'); A.deepEqual(r.msgs, [{ title: '早餐、晚餐還沒記', body: '小明欠你 NT$100（24 天）。', tag: 'meal' }]); A.ok(!r.error);
  // 晚超過三小時就算了；關掉的不傳
  A.deepEqual((await at('2026-12-26T12:00:00+08:00')).to, [], '早餐晚了三小時多');
  put('prefs.json', { rem: { lunch: { at: '12:50', on: false }, dinner: { at: '00:30', on: true } }, owe: { on: false, days: 7 } });
  A.deepEqual((await at('2026-12-26T13:00:00+08:00')).to, []);
  r = await at('2026-12-27T00:30:05+08:00'); A.equal(r.msgs[0].title, '早餐、晚餐還沒記', '半夜的提醒算前一天');
  srv.close(); fs.rmSync(T, { recursive: true, force: true }); console.log('push ok');
});
