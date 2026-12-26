// 假的 GitHub：只做網頁會用到的幾個動作，規則照官方文件
const crypto = require('crypto');
const blob = s => crypto.createHash('sha1').update(`blob ${Buffer.byteLength(s)}\0`).update(s).digest('hex');
module.exports = function (full) {
  const g = { full, private: true, files: {}, blobs: {}, tokens: {}, log: [], down: false, lag: 0, hist: [], delay: 30 };
  g.set = (p, t) => { g.hist.push({ t: Date.now(), files: { ...g.files } }); if (t == null) delete g.files[p]; else { g.files[p] = blob(t); g.blobs[blob(t)] = t; } };
  g.json = p => JSON.parse(g.blobs[g.files[p]]);
  g.live = () => Object.keys(g.files).filter(p => p.startsWith('months/')).flatMap(p => Object.entries(g.json(p).e)).filter(([, e]) => !e.x);
  g.attach = async ctx => ctx.route('https://api.github.com/**', async (route, req) => {
    const u = new URL(req.url()), path = decodeURIComponent(u.pathname), m = req.method(), h = await req.allHeaders();
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'ETag, Link, Retry-After, X-RateLimit-Remaining' };
    const send = (status, body, extra = {}) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json', ...extra }, body: body == null ? '' : typeof body === 'string' ? body : JSON.stringify(body) });
    if (ctx.__offline || g.down) return route.abort();
    await new Promise(r => setTimeout(r, g.delay));
    const tk = g.tokens[(h.authorization || '').replace('Bearer ', '')]; g.log.push({ m, path, body: req.postData() });
    if (!tk) return send(401, { message: 'Bad credentials' });
    if (g.limited) return send(403, { message: 'secondary rate limit' }, { 'retry-after': '60' });
    if (path === '/user/repos') return send(200, [{ full_name: g.full }, ...(tk.more || []).map(full_name => ({ full_name }))]);
    const root = '/repos/' + g.full; if (!path.startsWith(root) || tk.none) return send(404, { message: 'Not Found' });
    const p = path.slice(root.length), empty = !Object.keys(g.files).length;
    if (!p) return send(200, { full_name: g.full, private: g.private, default_branch: 'main' });
    if (m !== 'GET' && !tk.write) return send(403, { message: 'Resource not accessible by personal access token' });
    if (p.startsWith('/git/trees/')) {
      if (empty) return send(409, { message: 'Git Repository is empty.' });
      let f = g.files; if (g.lag) { const old = g.hist.filter(x => Date.now() - x.t < g.lag)[0]; if (old) f = old.files; }
      const tree = Object.entries(f).map(([path, sha]) => ({ path, sha, type: 'blob' })), etag = 'W/"' + blob(JSON.stringify(tree)) + '"';
      return h['if-none-match'] === etag ? send(304, null, { etag }) : send(200, { tree }, { etag });
    }
    if (p === '/git/blobs' && m === 'POST') return empty ? send(409, { message: 'Git Repository is empty.' }) : send(201, { sha: 'x' });
    if (p.startsWith('/git/blobs/')) return g.blobs[p.slice(11)] == null ? send(404, {}) : send(200, g.blobs[p.slice(11)]);
    if (p.startsWith('/contents/') && m === 'GET') { const sha = g.files[p.slice(10)]; return sha ? send(200, { sha, content: Buffer.from(g.blobs[sha]).toString('base64') }) : send(404, { message: 'Not Found' }); }
    if (p.startsWith('/contents/') && m === 'DELETE') { const f = p.slice(10); if (JSON.parse(req.postData()).sha !== g.files[f]) return send(409, { message: 'does not match' }); g.set(f, null); return send(200, {}); }
    if (p.startsWith('/contents/') && m === 'PUT') {
      const f = p.slice(10), b = JSON.parse(req.postData()), cur = g.files[f];
      if (cur && !b.sha) return send(422, { message: "sha wasn't supplied" }); if (b.sha && b.sha !== cur) return send(409, { message: 'does not match' });
      const t = Buffer.from(b.content, 'base64').toString('utf8'); g.set(f, t); g.commits = (g.commits || 0) + 1; return send(cur ? 200 : 201, { content: { sha: blob(t) } });
    }
    send(500, {});
  });
  return g;
};
