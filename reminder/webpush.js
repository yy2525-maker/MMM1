'use strict';
// 傳手機通知（Web Push）。只用 Node 內建的 crypto，不裝外面的套件，因為跑這段的地方看得到紀錄。
// 內容照 RFC 8291 加密（aes128gcm），只有那支手機解得開；VAPID（RFC 8292）證明是我們送的。
const crypto = require('crypto');
const b64 = b => Buffer.from(b).toString('base64url'), un = s => Buffer.from(s, 'base64url');
const hkdf = (ikm, salt, info, n) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, n));

// 產生一組金鑰：public 放在網頁，private 只放在私人儲存庫
function keys() {
  const e = crypto.createECDH('prime256v1'); e.generateKeys();
  return { public: b64(e.getPublicKey()), private: b64(e.getPrivateKey()) };
}

function encrypt(sub, text) {
  const ua = un(sub.keys.p256dh), auth = un(sub.keys.auth), me = crypto.createECDH('prime256v1'); me.generateKeys();
  const mine = me.getPublicKey(), salt = crypto.randomBytes(16);
  const ikm = hkdf(me.computeSecret(ua), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua, mine]), 32);
  const c = crypto.createCipheriv('aes-128-gcm', hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12));
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const size = Buffer.alloc(4); size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([mine.length]), mine, body]);
}

function token(endpoint, vapid, subject, now = Date.now()) {
  const pub = un(vapid.public), key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: vapid.private, x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) } });
  const head = b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' })) + '.' + b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  return head + '.' + b64(crypto.sign('sha256', Buffer.from(head), { key, dsaEncoding: 'ieee-p1363' }));
}

// 回傳推播服務的狀態碼：201 收下了，404／410 是這支手機已經取消
async function send(sub, message, vapid, subject) {
  const r = await fetch(sub.endpoint, {
    method: 'POST', signal: AbortSignal.timeout(20000), body: encrypt(sub, JSON.stringify(message)),
    headers: { Authorization: `vapid t=${token(sub.endpoint, vapid, subject)}, k=${vapid.public}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(3 * 3600), Urgency: 'high' },
  });
  return { status: r.status, text: r.ok ? '' : (await r.text().catch(() => '')).slice(0, 200) };
}

module.exports = { keys, encrypt, token, send };
