'use strict';
// 純計算：日期、分類猜測、一句話解析、雲端發票解析、疑似重複、統計。不碰畫面，也不碰資料庫。
const L = (() => {
  const CATS = [
    ['breakfast', '早餐', 1], ['lunch', '午餐', 1], ['dinner', '晚餐', 1], ['drink', '飲料點心', 1],
    ['food', '其他餐飲', 1], ['transit', '交通'], ['daily', '日用品'], ['shop', '購物'],
    ['fun', '娛樂'], ['home', '居家帳單'], ['health', '醫療'], ['other', '其他'],
  ].map(([id, name, eat]) => ({ id, name, eat: !!eat }));
  // 收入用分類來分，舊紀錄沒有這些分類，所以都還是花費
  const INCOME = [['salary', '薪水'], ['bonus', '獎金'], ['side', '兼差'], ['gain', '利息股息'], ['refund', '退款'], ['income', '其他收入']].map(([id, name]) => ({ id, name, inc: true }));
  const INC = new Set(INCOME.map(c => c.id));
  const isIncome = e => INC.has(e.cat);
  // from：幾點開始問這一餐；at：Claude 主動提醒的時間
  const MEALS = [
    { id: 'breakfast', name: '早餐', at: '08:50', from: 5 },
    { id: 'lunch', name: '午餐', at: '12:50', from: 11 },
    { id: 'dinner', name: '晚餐', at: '19:50', from: 17 },
  ];

  // ---- 日期（一律用當地日期） ----
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return ymd(d); };
  const dayDiff = (a, b) => Math.round((toDate(a) - toDate(b)) / 864e5);
  const WD = '日一二三四五六';
  const wd = s => WD[toDate(s).getDay()];
  const md = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
  const validDay = (y, m, d) => { const t = new Date(y, m - 1, d); return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d ? ymd(t) : ''; };

  // 2026/12/24、20261224、115/12/24、1151224 都收
  function readDay(raw) {
    const s = String(raw || '').trim();
    let m = s.match(/^(\d{2,4})\s*[-\/.年]\s*(\d{1,2})\s*[-\/.月]\s*(\d{1,2})/) || s.match(/^(\d{4})(\d{2})(\d{2})(?!\d)/) || s.match(/^(\d{3})(\d{2})(\d{2})(?!\d)/);
    if (!m) return '';
    const y = +m[1];
    return validDay(y < 1000 ? y + 1911 : y, +m[2], +m[3]);
  }

  // ---- 分類猜測 ----
  const WORDS = [
    ['transit', /捷運|公車|高鐵|[台臺]鐵|火車|計程車|小黃|uber(?!\s*eats)|加油|中油|台塑石油|停車|悠遊卡|一卡通|youbike|機票|客運|車票|過路費|etag|汽油/i],
    ['home', /房租|水費|電費|瓦斯|電信|台灣大哥大|遠傳|網路費|管理費|宜家|ikea|特力屋|電話費/i],
    ['health', /藥局|藥品|診所|醫院|掛號|牙醫|看醫生|口罩|維他命|感冒/],
    ['fun', /電影|影城|威秀|ktv|遊戲|netflix|spotify|展覽|門票|誠品|書店|健身|演唱會/i],
    ['drink', /咖啡|拿鐵|美式|珍奶|奶茶|紅茶|綠茶|烏龍|青茶|飲料|果汁|可樂|啤酒|冰淇淋|蛋糕|甜點|餅乾|零食|點心|下午茶|宵夜|星巴克|starbucks|路易莎|louisa|cama|50嵐|清心|可不可|迷客夏|麻古|鮮奶茶|豆花/i],
    ['daily', /全聯|家樂福|大潤發|好市多|costco|美廉社|屈臣氏|康是美|寶雅|小北|大創|衛生紙|洗衣|洗髮|沐浴|牙膏|牙刷|垃圾袋|購物袋|電池/i],
    ['food', /便當|飯|麵|粥|鍋|壽司|漢堡|雞|餃|蛋|三明治|吐司|餐|小吃|滷味|鹽酥|火鍋|燒肉|牛排|披薩|pizza|麥當勞|肯德基|摩斯|吉野家|八方雲集|鼎泰豐|uber\s*eats|foodpanda|食堂|食品|沙拉/i],
    ['shop', /蝦皮|momo|富邦媒體|pchome|網路家庭|uniqlo|優衣庫|衣|鞋|褲|百貨|燦坤|apple|網購|zara|無印|muji/i],
  ];
  const guess = text => { for (const [id, re] of WORDS) if (re.test(text)) return id; return ''; };
  const mealAt = hour => hour < 10.5 ? 'breakfast' : hour < 15 ? 'lunch' : hour >= 17 ? 'dinner' : 'food';
  const CVS = /7-?eleven|統一超商|7-?11|全家|萊爾富|ok超商|來來超商|全聯|家樂福/i;

  // 發票沒有時間，分不出哪一餐，食物一律先放「其他餐飲」
  function guessInvoice(inv, learned) {
    const k = shopKey(inv.shop);
    if (learned && learned[k] && !CVS.test(inv.shop)) return learned[k];
    const by = {};
    for (const it of inv.items) { const c = guess(it.n); if (c) by[c] = (by[c] || 0) + Math.max(it.a, 0) + .01; }
    const top = Object.entries(by).sort((a, b) => b[1] - a[1])[0];
    const s = guess(inv.shop);
    if (CVS.test(inv.shop)) return top ? top[0] : 'daily';
    return s || (top ? top[0] : 'other');
  }

  const half = s => s.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248)).replace(/　/g, ' ');
  const shopKey = s => half(String(s || '')).toLowerCase().replace(/股份有限公司|有限公司|股份|分公司|[\s\-—_.,()（）]/g, '')
    .replace(/^統一超商.*|^711.*|^7eleven.*|^小七$/, '7eleven').replace(/^全家便利商店.*|^全家$/, '全家').replace(/^全聯實業.*|^全聯.*/, '全聯');
  function sameShop(a, b) {
    a = shopKey(a); b = shopKey(b);
    return a.length > 1 && b.length > 1 && (a.includes(b) || b.includes(a));
  }

  // ---- 一句話記帳：「昨天 晚餐 火鍋 680 在 海底撈」 ----
  const MEALWORD = [['breakfast', /早午餐|早餐|早點/], ['lunch', /午餐|中餐|午飯/], ['dinner', /晚餐|晚飯/]];
  const BRANDS = /7-?eleven|7-?11|85度c|50嵐|全家|全聯|萊爾富|家樂福|好市多|星巴克|路易莎|麥當勞|肯德基|摩斯|屈臣氏|康是美|寶雅|蝦皮|momo|uber\s*eats|foodpanda/i;
  // 金額可以是算式。tidy 把打的字整理成 150+50×2 這種樣子，calc 先乘除後加減，四捨五入到元；算不出來是 NaN
  const tidy = t => half(String(t)).replace(/[*xX✕]/g, '×').replace(/\//g, '÷').replace(/[−–]/g, '-').replace(/[^\d.+\-×÷]/g, '')
    .replace(/[+\-×÷]+(?=[+\-×÷])/g, '').replace(/^[+\-×÷]+/, '').replace(/(\.\d*)\.+/g, '$1');
  function calc(t) {
    const k = t.replace(/[+\-×÷.]+$/, '').match(/\d*\.?\d+|[+\-×÷]/g); if (!k) return NaN;
    const sum = [+k[0]];
    for (let i = 1; i < k.length; i += 2) {
      const n = +k[i + 1], l = sum.length - 1;
      if (k[i] === '×') sum[l] *= n; else if (k[i] === '÷') sum[l] /= n; else sum.push(k[i] === '-' ? -n : n);
    }
    const r = Math.round(+sum.reduce((a, b) => a + b, 0).toFixed(6)); return Number.isFinite(r) ? r : NaN;
  }
  const isCalc = t => /\d[+\-×÷]/.test(t);
  // 記在那一筆旁邊的算式（欄位 eq）。跟金額對不起來就當作沒有，免得備註說的和金額不一樣
  const calcNote = (t, amt) => { const v = tidy(t || '').replace(/[+\-×÷.]+$/, ''); return isCalc(v) && calc(v) === amt ? v : ''; };
  function parseQuick(text, ctx) {
    const { now = new Date(), places = [], cats = CATS } = ctx || {};
    const today = ymd(now);
    let s = ' ' + half(text).trim() + ' ', d = today, cat = '', place = '', amt = null, eqs = [];
    const drop = (i, n) => { s = s.slice(0, i) + ' ' + s.slice(i + n); };
    const cut = (re, f) => { const m = s.match(re); if (m) { drop(m.index, m[0].length); f(m); } return !!m; };
    // 店名要先拿走，不然 7-11、85度C 會被當成金額
    const known = places.filter(p => p.length > 1).sort((a, b) => b.length - a.length).find(p => s.toLowerCase().includes(half(p).toLowerCase()));
    if (known) { place = known; drop(s.toLowerCase().indexOf(half(known).toLowerCase()), half(known).length); }
    else if (!cut(BRANDS, m => place = m[0].trim())) cut(/(?:在|@)\s*([^\s\d][^\s]*)/, m => place = m[1]);
    // 150+50*2 先算好。只有減號或斜線的不算，可能是日期或門牌
    s = s.replace(/\d[\d,]*(?:\.\d+)?(?:\s*[-+*/×÷xX]\s*\d[\d,]*(?:\.\d+)?)+/g, m => { const v = tidy(m), n = calc(v); if (!/[+*×÷xX]/.test(m) || !(n > 0)) return m; eqs.push(v); return n; });
    if (!cut(/大前天/, () => d = addDays(today, -3)) && !cut(/前天/, () => d = addDays(today, -2)) && !cut(/昨天|昨日/, () => d = addDays(today, -1)) &&
        !cut(/昨晚/, () => { d = addDays(today, -1); cat = 'dinner'; }) && !cut(/今天|今日|剛剛|剛才/, () => { }))
      cut(/(?:(\d{4})[\/年-])?(\d{1,2})[\/月](\d{1,2})日?(?=\D)/, m => {
        let v = validDay(+(m[1] || now.getFullYear()), +m[2], +m[3]);
        if (v && !m[1] && v > today) v = validDay(now.getFullYear() - 1, +m[2], +m[3]);
        if (v) d = v;
      });
    const num = x => Math.round(+x.replace(/,/g, ''));
    if (!cut(/(?:nt\$?|\$)\s*(\d[\d,]*(?:\.\d+)?)/i, m => amt = num(m[1])) && !cut(/(\d[\d,]*(?:\.\d+)?)\s*(?:元|塊錢?|圓)/, m => amt = num(m[1]))) {
      // 沒寫單位就取最後一個獨立的數字；前面可以緊貼中文，但不能緊貼英數或連字號
      let last = null, m; const re = /(^|[^\w\-.])(\d[\d,]*(?:\.\d+)?)(?=\s)/g;
      while ((m = re.exec(s))) last = [m.index + m[1].length, m[2]];
      if (last) { amt = num(last[1]); drop(last[0], last[1].length); }
    }
    if (!cat) for (const [id, re] of MEALWORD) if (cut(re, () => cat = id)) break;
    if (!cat) { const c = [...cats].sort((a, b) => b.name.length - a.name.length).find(c => s.includes(c.name)); if (c) { cat = c.id; drop(s.indexOf(c.name), c.name.length); } }
    if (!cat && cats.some(c => c.id === 'salary')) cat = /薪資|月薪|領薪/.test(s) ? 'salary' : /年終/.test(s) ? 'bonus' : /股利|股息|配息/.test(s) ? 'gain' : /中獎/.test(s) ? 'income' : '';
    const note = s.replace(/\s+/g, ' ').trim().replace(/^(在|@|我)+\s*/, '').replace(/^(買了?|吃了?|喝了?|花了?)\s*/, '').replace(/\s*(花了?|買|吃|喝|共|總共)$/, '').trim();
    if (!cat) { cat = guess(note + ' ' + place) || 'other'; if (cat === 'food') cat = d === today ? mealAt(now.getHours() + now.getMinutes() / 60) : 'food'; }
    return { d, cat, place, note, amt: amt > 0 ? amt : null, eq: eqs.find(v => calcNote(v, amt)) || '' };
  }

  // ---- 電子發票 QR Code ----
  // 財政部「電子發票證明聯一維及二維條碼規格」。左邊那個：號碼、民國日期、隨機碼、銷售額、總計額（十六進位）、買方、賣方統編、加密資訊，
  // 後面用冒號分開：營業人自用、兩個碼記了幾項、全部幾項、中文編碼（0 Big5、1 UTF-8、2 Base64），再來是 品名:數量:單價。右邊那個以 ** 開頭，接著寫品項
  const HEAD = /^([A-Z]{2}\d{8})(\d{3})(\d\d)(\d\d)(\d{4})[0-9A-Fa-f]{8}([0-9A-Fa-f]{8})\d{8}(\d{8})[A-Za-z0-9+\/=]{24}/;
  const ascii = b => String.fromCharCode(...b.subarray(0, 77));
  const isRight = b => b[0] === 42 && b[1] === 42;
  function fromBase64(s) { try { return new TextDecoder().decode(Uint8Array.from(atob(s.trim()), c => c.charCodeAt(0))); } catch { return ''; } }
  function parseQr(codes) {
    const left = codes.find(b => HEAD.test(ascii(b))); if (!left) return null;
    const h = ascii(left).match(HEAD), d = validDay(+h[2] + 1911, +h[3], +h[4]); if (!d) return null;
    const enc = new TextDecoder().decode(left.subarray(77)).split(':')[4];
    const dec = new TextDecoder(enc === '0' ? 'big5' : 'utf-8');
    const f = dec.decode(left.subarray(77)).split(':').slice(1), count = +f[2] || 0;
    const tidyList = l => { while (l.length && !l[l.length - 1].trim()) l.pop(); while (l.length && !l[0].trim()) l.shift(); return l; };
    let parts = tidyList(f.slice(4));
    const right = codes.find(isRight), more = right ? tidyList(dec.decode(right.subarray(2)).split(':')) : [];
    parts = parts.concat(more);
    if (enc === '2') parts = parts.length >= 3 && Number.isFinite(+parts[1]) ? parts.map((x, i) => i % 3 ? x : fromBase64(x)) : tidyList(fromBase64(parts.join('')).split(':'));
    const items = [];
    for (let i = 0; i + 2 < parts.length; i += 3) {
      const n = parts[i].trim(), q = parts[i + 1].trim(), p = parts[i + 2].trim();
      if (!n || !q || !p || !Number.isFinite(+q) || !Number.isFinite(+p)) break;
      items.push({ n, a: Math.round(q * p) });
    }
    return { inv: h[1], d, amt: parseInt(h[6], 16), seller: h[7], items, count };
  }

  // ---- 雲端發票檔 ----
  function decode(buf) {
    const b = new Uint8Array(buf);
    if (b[0] === 255 && b[1] === 254) return new TextDecoder('utf-16le').decode(b);
    if (b[0] === 254 && b[1] === 255) return new TextDecoder('utf-16be').decode(b);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('big5').decode(b); }
  }
  function csvRows(text, sep) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"' && !cell) q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  const money = x => { const t = half(String(x ?? '')).replace(/[,\s$]|NT/gi, ''); return /^-?\d+(\.\d+)?$/.test(t) ? +t : NaN; };
  const invNo = x => { const t = half(String(x || '')).replace(/[\s-]/g, '').toUpperCase(); return /^[A-Z]{2}[\d*]{8}$/.test(t) ? t : ''; };

  // 回傳 { list:[{inv,d,shop,amt,items,allow}], voided, bad }，看不懂就回 null
  function parseInvoices(text) {
    text = text.replace(/^\uFEFF/, '');
    const got = /^\s*"?[MD]"?[|,]/m.test(text) ? readMD(text) : readTable(text);
    if (!got) return null;
    const out = { list: [], voided: 0, bad: 0 };
    for (const v of got.values()) {
      if (/作廢|註銷/.test(v.status)) { out.voided++; continue; }
      if (!v.d || !(v.amt > 0)) { if (!(v.d && v.amt <= 0)) out.bad++; else out.voided++; continue; }
      v.amt = Math.round(v.amt);
      v.allow = /折讓/.test(v.status) || v.allow;
      out.list.push(v);
    }
    out.list.sort((a, b) => b.d.localeCompare(a.d) || a.inv.localeCompare(b.inv));
    return out.list.length || out.voided || out.bad ? out : null;
  }

  // 每月彙整通知：M|載具名稱|載具號碼|發票日期|商店統編|商店店名|發票號碼|總金額|發票狀態|
  //               D|發票號碼|小計|品項名稱|
  function readMD(text) {
    const sep = /^\s*"?[MD]"?\|/m.test(text) ? '|' : ',';
    const col = { d: 3, shop: 5, inv: 6, amt: 7, status: 8 };
    const map = new Map(); let last = null;
    for (const line of text.split(/\r\n|\n|\r/)) {
      if (/^\s*表頭\s*=\s*M/.test(line)) {
        const h = line.split(sep).map(x => x.trim());
        const at = re => h.findIndex((x, i) => i && re.test(x));
        for (const [k, re] of [['d', /日期/], ['shop', /店名|名稱$/], ['inv', /發票號碼/], ['amt', /金額/], ['status', /狀態/]]) {
          const i = k === 'shop' ? h.findIndex((x, i) => i && /店名|商店名稱|賣方名稱/.test(x)) : at(re);
          if (i > 0) col[k] = i;
        }
        continue;
      }
      if (/^\s*明細\s*=\s*D/.test(line)) continue;
      const c = sep === '|' ? line.split('|') : (csvRows(line, ',')[0] || []);
      const kind = (c[0] || '').trim();
      if (kind === 'M') {
        const inv = invNo(c[col.inv]); last = null;
        if (!inv) continue;
        map.set(inv, { inv, d: readDay(c[col.d]), shop: (c[col.shop] || '').trim(), amt: money(c[col.amt]), status: c[col.status] || '', items: [], allow: false });
      } else if (kind === 'D') {
        const v = map.get(invNo(c[1])); last = null;
        if (!v) continue;
        last = { n: c.slice(3).join(sep).replace(/[|,]\s*$/, '').trim(), a: money(c[2]) || 0 };
        v.items.push(last);
      } else if (last && line.trim()) last.n = (last.n + ' ' + line.replace(/\|\s*$/, '')).trim(); // 品名換行
    }
    return map.size ? map : null;
  }

  // 有標題列的表格（平台網頁下載或其他記帳 App 匯出），靠欄位名稱對應，不靠順序
  function readTable(text) {
    const first = text.split(/\r\n|\n|\r/).find(l => /發票號碼/.test(l));
    if (!first) return null;
    const sep = ['\t', '|', ',', ';'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const rows = csvRows(text, sep);
    const hi = rows.findIndex(r => r.some(c => /發票號碼/.test(c)) && r.some(c => /日期/.test(c)));
    if (hi < 0) return null;
    const h = rows[hi].map(x => x.trim());
    const at = (...res) => { for (const re of res) { const i = h.findIndex(x => re.test(x)); if (i >= 0) return i; } return -1; };
    const ix = {
      inv: at(/發票號碼/), d: at(/發票日期|消費日期/, /日期/), shop: at(/賣方名稱|商店店名|商店名稱|店家名稱|營業人名稱/, /店名|店家|賣方(?!.*(統|地址))/),
      item: at(/品名|品項|商品/), sub: at(/明細.*金額|小計|品項金額/), amt: at(/發票金額|總金額|總計/, /^金額/), status: at(/發票狀態/, /狀態/), allow: at(/折讓/),
    };
    if (ix.amt < 0 && ix.sub < 0) return null;
    const map = new Map();
    for (const r of rows.slice(hi + 1)) {
      const inv = invNo(r[ix.inv]);
      if (!inv) continue; // 檔尾說明文字
      let v = map.get(inv);
      if (!v) map.set(inv, v = { inv, d: readDay(r[ix.d]), shop: (r[ix.shop] || '').trim(), status: ix.status < 0 ? '' : r[ix.status] || '', items: [], allow: false, tot: [], sub: [] });
      const name = ix.item < 0 ? '' : (ix.item === h.length - 1 ? r.slice(ix.item).join(sep) : r[ix.item] || '').trim();
      const t = money(r[ix.amt]), a = money(r[ix.sub]);
      if (!isNaN(t)) v.tot.push(t);
      if (!isNaN(a)) v.sub.push(a);
      if (name) v.items.push({ n: name, a: isNaN(a) ? 0 : a });
      if (ix.allow >= 0 && /^(是|y|有|1)/i.test((r[ix.allow] || '').trim())) v.allow = true;
    }
    const add = a => a.reduce((x, y) => x + y, 0);
    for (const v of map.values()) {
      // 有逐項金額就加總；沒有的話，各列總額相同代表同一張的總額，否則是逐項金額
      v.amt = v.sub.length ? add(v.sub) : v.tot.length && v.tot.every(x => x === v.tot[0]) ? v.tot[0] : v.tot.length ? add(v.tot) : NaN;
      delete v.tot; delete v.sub;
    }
    return map.size ? map : null;
  }

  // ---- 疑似重複 ----
  // 發票和手動：金額相同、日期差一天以內（每月固定自動記的放寬到五天）。兩筆手動：同日同額、同分類同店同品項（交通除外，來回票很常見）。
  // 兩張不同號碼的發票不算重複。每筆最多配一對。
  function findDupes(list) {
    const by = new Map(), hits = [];
    for (const e of list) if (e.amt > 0) { if (!by.has(e.amt)) by.set(e.amt, []); by.get(e.amt).push(e); }
    for (const g of by.values()) {
      g.sort((a, b) => a.d.localeCompare(b.d));
      for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
        const a = g[i], b = g[j], dd = dayDiff(b.d, a.d);
        if (dd > 5) break;
        const fx = a.fx || b.fx;
        if (dd > (fx ? 5 : 1) || (a.fx && b.fx)) continue;
        if (a.ok?.includes(b.id) || b.ok?.includes(a.id) || (a.inv && b.inv)) continue;
        const shop = sameShop(a.place, b.place);
        if (a.inv || b.inv) hits.push([10 - dd * (fx ? 1 : 4) + (shop ? 5 : 0) + (a.cat === b.cat ? 1 : 0), a, b]);
        else if (fx) { if (a.cat === b.cat) hits.push([5 - dd, a, b]); }
        else if (!dd && a.cat === b.cat && a.cat !== 'transit' && (a.place || '') === (b.place || '') && (a.note || '') === (b.note || '')) hits.push([6, a, b]);
      }
    }
    const used = new Set(), out = [];
    for (const [, a, b] of hits.sort((x, y) => y[0] - x[0])) {
      if (used.has(a.id) || used.has(b.id)) continue;
      used.add(a.id); used.add(b.id);
      // 留下手動那筆（分類是人選的）；都是手動就留先記的
      const keepA = a.inv ? false : b.inv ? true : (a.c || 0) <= (b.c || 0);
      out.push(keepA ? { keep: a, drop: b } : { keep: b, drop: a });
    }
    return out.sort((x, y) => y.keep.d.localeCompare(x.keep.d));
  }
  const merge = (k, x) => ({ ...k, place: k.place || x.place, note: k.note || x.note, inv: k.inv || x.inv || '', items: k.items || x.items || '', eq: k.eq || x.eq || '', seller: k.seller || x.seller || '', other: k.other || x.other || 0, who: k.who || x.who || '', got: k.got || x.got || '', ok: [...new Set([...(k.ok || []), ...(x.ok || [])])].filter(i => i !== k.id && i !== x.id), ...(k.split || x.split ? { split: k.split || x.split } : {}) });

  // ---- 分帳 ----
  // split = { people: ['', '小明'], lines: [{ n: 品名, a: 金額, w: [誰吃] }], got: { 名字: 還錢那天 } }。'' 是我，w 空的代表大家分
  const eats = (l, who) => !l.w?.length || l.w.includes(who);
  // 每個人該出多少，加起來一定等於 amt。服務費、折扣照各自吃的比例分；除不盡的零頭由排前面的（我）出
  function shares(amt, split) {
    const people = split.people, raw = people.map(() => 0);
    for (const l of split.lines?.length ? split.lines : [{ a: amt }]) {
      const who = people.filter(n => eats(l, n)), list = who.length ? who : people;
      for (const n of list) raw[people.indexOf(n)] += l.a / list.length;
    }
    const sum = raw.reduce((a, b) => a + b, 0), exact = raw.map(v => sum ? v * amt / sum : amt / people.length), out = exact.map(v => Math.floor(v + 1e-6));
    const order = exact.map((v, i) => [Math.round((v - out[i]) * 1e6), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (let k = 0, rest = amt - out.reduce((a, b) => a + b, 0); k < rest; k++) out[order[k % order.length][1]]++;
    return people.map((who, i) => ({ who, a: out[i] }));
  }
  const ate = (split, who) => (split.lines || []).filter(l => l.n && eats(l, who)).map(l => l.n).join('、');
  // 別人欠我的：代墊是一個人，分帳是好幾個人
  function debts(e) {
    if (e.split) return shares(e.amt, e.split).filter(s => s.who && s.a > 0).map(s => ({ who: s.who, a: s.a, got: e.split.got?.[s.who] || '' }));
    return e.other > 0 ? [{ who: e.who || '', a: Math.min(e.other, e.amt), got: e.got || '' }] : [];
  }

  // ---- 欠款提醒 ----
  // prefs.owe = { on, days }，沒設定過就是開著、滿 7 天
  const oweRule = prefs => ({ on: prefs?.owe?.on !== false, days: [3, 7, 14, 30].includes(prefs?.owe?.days) ? prefs.owe.days : 7 });
  // 最舊那筆已經放滿天數的人：欠的總額和放了幾天，放最久的排前面
  function overdue(list, prefs, today) {
    const rule = oweRule(prefs), by = new Map();
    if (!rule.on) return [];
    for (const e of list) for (const x of debts(e)) {
      if (x.got) continue;
      const p = by.get(x.who) || { who: x.who, amt: 0, days: 0 };
      p.amt += x.a; p.days = Math.max(p.days, dayDiff(today, e.d)); by.set(x.who, p);
    }
    return [...by.values()].filter(p => p.days >= rule.days).sort((a, b) => b.days - a.days);
  }

  // ---- 附近的店 ----
  function meters(a, b) { const k = Math.PI / 180, x = (b.lo - a.lo) * k * Math.cos((a.la + b.la) / 2 * k), y = (b.la - a.la) * k; return Math.round(Math.hypot(x, y) * 6371000); }
  // 自己記過、150 公尺內的店
  const nearMine = (geo, pos) => (geo || []).map(g => ({ n: g.n, la: g.la, lo: g.lo, cat: g.cat || '', m: meters(pos, g) })).filter(g => g.m <= 150).sort((a, b) => a.m - b.m);
  const KIND = { restaurant: 'food', fast_food: 'food', food_court: 'food', bakery: 'food', cafe: 'drink', ice_cream: 'drink', bar: 'drink', pub: 'drink', beverages: 'drink', coffee: 'drink', tea: 'drink', confectionery: 'drink', supermarket: 'daily', chemist: 'daily', variety_store: 'daily', pharmacy: 'health', clinic: 'health', dentist: 'health', doctors: 'health', hospital: 'health', cinema: 'fun', fuel: 'transit', clothes: 'shop', shoes: 'shop', department_store: 'shop', mall: 'shop', electronics: 'shop' };
  // Photon 回來的 GeoJSON → 店名、座標、距離、大概的分類
  function places(json, pos) {
    const out = [], seen = new Set();
    for (const f of json?.features || []) {
      const p = f.properties || {}, c = f.geometry?.coordinates, n = String(p.name || '').trim().slice(0, 30);
      if (!n || !c) continue;
      const s = { n, la: c[1], lo: c[0], cat: KIND[p.osm_value] || '' }; s.m = meters(pos, s);
      if (s.m <= 300) out.push(s);
    }
    return out.sort((a, b) => a.m - b.m).filter(s => !seen.has(s.n) && seen.add(s.n)).slice(0, 12);
  }

  // ---- 統計 ----
  function period(kind, off, today) {
    let a, b;
    if (kind === 'week') { a = addDays(today, -((toDate(today).getDay() + 6) % 7) + off * 7); b = addDays(a, 6); }
    else { const t = toDate(today); a = ymd(new Date(t.getFullYear(), t.getMonth() + off, 1)); b = ymd(new Date(t.getFullYear(), t.getMonth() + off + 1, 0)); }
    const days = []; for (let d = a; d <= b; d = addDays(d, 1)) days.push(d);
    return { a, b, days };
  }
  // 幫別人付的部分（e.other）不算我的花費
  const mine = e => e.amt - Math.min(Math.max(+e.other || 0, 0), e.amt);
  const total = l => l.reduce((s, e) => s + mine(e), 0);
  function stats(list, kind, off, today) {
    const p = period(kind, off, today), q = period(kind, off - 1, today);
    const live = p.a <= today && today <= p.b, past = live ? p.days.filter(d => d <= today).length : p.days.length;
    // 這一期還沒過完時，只跟上一期的同樣天數比
    const qEnd = live ? q.days[Math.min(past, q.days.length) - 1] : q.b;
    const cur = list.filter(e => e.d >= p.a && e.d <= p.b), prev = list.filter(e => e.d >= q.a && e.d <= qEnd);
    const sum = l => l.reduce((o, e) => (o[e.cat] = (o[e.cat] || 0) + mine(e), o), {});
    const c = sum(cur), pc = sum(prev), byDay = {};
    for (const e of cur) byDay[e.d] = (byDay[e.d] || 0) + mine(e);
    const cats = Object.keys(c).filter(k => c[k] > 0).map(k => ({ id: k, amt: c[k], prev: pc[k] || 0 })).sort((a, b) => b.amt - a.amt);
    const meals = MEALS.map(m => { const l = cur.filter(e => e.cat === m.id && mine(e) > 0), n = new Set(l.map(e => e.d)).size; return { ...m, n, avg: n ? Math.round(total(l) / n) : 0 }; });
    // 從第一筆紀錄那天開始才算漏記
    const start = list.length ? list.reduce((s, e) => e.d < s ? e.d : s, '9999') : '9999';
    const done = p.days.filter(d => d < today && d >= start), has = new Set(cur.map(e => e.d + e.cat));
    const missed = done.reduce((n, d) => n + MEALS.filter(m => !has.has(d + m.id)).length, 0);
    return { ...p, live, past, cur, sum: total(cur), prevSum: total(prev), prevAny: prev.length > 0, byDay, cats, meals, missed, avg: past ? total(cur) / past : 0 };
  }
  // ---- 每月固定 ----
  // 每筆的編號由項目和月份決定，兩台裝置同時打開也只會記一次；刪掉的留有記號，不會再補回來
  const addMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number); return ymd(new Date(y, m - 1 + n, 1)).slice(0, 7); };
  const dayIn = (ym, day) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${pad(Math.min(day, new Date(y, m, 0).getDate()))}`; };
  const fixedId = (f, ym) => `fx-${f.id}-${ym}`;
  const fixedEntry = (f, ym) => ({ id: fixedId(f, ym), d: dayIn(ym, f.day), t: '', amt: f.amt, cat: f.cat, place: f.place || '', note: f.note || '', fx: f.id });
  function dueFixed(fixed, months, today) {
    const out = [], cur = today.slice(0, 7);
    for (const f of fixed || []) for (let m = f.from < addMonth(cur, -11) ? addMonth(cur, -11) : f.from; m <= cur; m = addMonth(m, 1))
      if (dayIn(m, f.day) <= today && !months[m]?.[fixedId(f, m)]) out.push(fixedEntry(f, m));
    return out;
  }
  // 這個月還沒到日期的固定支出
  const pendingFixed = (fixed, months, today) => { const m = today.slice(0, 7); return (fixed || []).filter(f => f.from <= m && dayIn(m, f.day) > today && !months[m]?.[fixedId(f, m)]).map(f => fixedEntry(f, m)); };
  // 從哪個月開始：這個月的日子還沒過就從這個月，過了就從下個月
  const firstMonth = (day, today) => { const m = today.slice(0, 7); return dayIn(m, day) >= today ? m : addMonth(m, 1); };
  function nextFixed(f, months, today) { let m = f.from > today.slice(0, 7) ? f.from : today.slice(0, 7); if (dayIn(m, f.day) < today || months[m]?.[fixedId(f, m)]) m = addMonth(m, 1); return dayIn(m, f.day); }

  // ---- 預算 ----
  // b = { total, by: [{ c: 分類, amt }] }。wait 是這個月還沒到的固定支出，先扣掉才不會看起來太多
  function budget(b, list, wait, today) {
    const m = today.slice(0, 7), cur = list.filter(e => e.d.startsWith(m) && !isIncome(e)), w = wait.filter(e => !isIncome(e));
    const one = (limit, f) => { const used = total(cur.filter(f)), later = total(w.filter(f)), left = limit - used - later; return { limit, used, wait: later, left, pct: (used + later) / limit, level: left < 0 ? 'over' : used + later >= limit * .8 ? 'near' : '' }; };
    const days = +dayIn(m, 31).slice(8) - +today.slice(8) + 1, t = b?.total > 0 ? one(b.total, () => true) : null;
    return { total: t, days, perDay: t ? Math.max(0, Math.floor(t.left / days)) : 0, cats: (b?.by || []).filter(x => x.amt > 0).map(x => ({ id: x.c, ...one(x.amt, e => e.cat === x.c) })) };
  }

  // ---- 常買 ----
  const favKey = e => [e.note || '', e.place || '', e.cat, e.amt].join('|');
  function frequent(list, favs, hide, today, max = 6) {
    const pin = (favs || []).map(f => ({ ...f, pin: true })), skip = new Set([...pin.map(favKey), ...(hide || [])]), n = new Map(), since = addDays(today, -60);
    for (const e of list) {
      if (e.d < since || e.inv || e.fx || e.other > 0 || !(e.amt > 0) || isIncome(e) || !(e.note || e.place)) continue;
      const k = favKey(e); if (skip.has(k)) continue;
      n.set(k, { note: e.note || '', place: e.place || '', cat: e.cat, amt: e.amt, n: (n.get(k)?.n || 0) + 1 });
    }
    const auto = [...n.values()].filter(x => x.n >= 3).sort((a, b) => b.n - a.n);
    return [...pin, ...auto.slice(0, Math.max(0, max - pin.length))];
  }

  // ---- 存下多少 ----
  function savings(list, today, n = 6) {
    const cur = today.slice(0, 7), first = list.reduce((m, e) => e.d.slice(0, 7) < m ? e.d.slice(0, 7) : m, cur), out = [];
    for (let i = 0, m = cur; i < n && m >= first; i++, m = addMonth(m, -1)) {
      const l = list.filter(e => e.d.startsWith(m)), inc = total(l.filter(isIncome)), sp = total(l.filter(e => !isIncome(e)));
      out.push({ m, inc, out: sp, save: inc - sp, any: l.length > 0 });
    }
    return out;
  }

  // ---- 搜尋：空格隔開的每個詞都要符合。認得「11月」「2026/11」「11/20」，純數字比對金額 ----
  function search(list, text, catName) {
    const terms = half(text).toLowerCase().split(/\s+/).filter(Boolean).map(t => {
      let m;
      if ((m = t.match(/^(\d{4})[\/年-](\d{1,2})月?$/)) && +m[2] <= 12) return e => e.d.startsWith(`${m[1]}-${pad(m[2])}`);
      if ((m = t.match(/^(\d{1,2})月$/))) return e => +e.d.slice(5, 7) === +m[1];
      if ((m = t.match(/^(\d{1,2})[\/月](\d{1,2})日?$/))) return e => +e.d.slice(5, 7) === +m[1] && +e.d.slice(8) === +m[2];
      const n = /^\$?[\d,]+$/.test(t) ? +t.replace(/[$,]/g, '') : NaN;
      return e => e.amt === n || half([e.place, e.note, e.inv, e.items, catName(e.cat), e.other > 0 ? `代墊 幫人付 幫別人付 幫${e.who || ''}付` : '', e.split ? `分帳 ${e.split.lines.map(l => l.n).join(' ')}` : ''].join(' ')).toLowerCase().includes(t);
    });
    return list.filter(e => terms.every(f => f(e)));
  }

  // 每天提醒用：哪幾餐還沒記、今天有沒有讓預算跨過八成或上限
  function status(months, prefs, today) {
    const list = Object.values(months).flatMap(m => Object.entries(m).filter(([, e]) => !e.x).map(([id, e]) => ({ ...e, id })));
    const all = [...list, ...dueFixed(prefs.fixed, months, today)], wait = pendingFixed(prefs.fixed, months, today);
    const has = id => list.some(e => e.d === today && e.cat === id), name = id => [...CATS, ...(prefs.cats || [])].find(c => c.id === id)?.name || '其他';
    const flat = b => new Map([['', b.total], ...b.cats.map(c => [c.id, c])].filter(x => x[1]));
    const now = flat(budget(prefs.budget, all, wait, today)), before = flat(budget(prefs.budget, all.filter(e => e.d !== today), wait, today));
    return {
      missing: MEALS.filter(m => !has(m.id)).map(m => m.name),
      budget: [...now].filter(([k, v]) => v.level && v.level !== before.get(k)?.level).map(([k, v]) => ({ name: k ? name(k) : '這個月總預算', level: v.level, left: Math.round(v.left) })),
    };
  }
  // 每月總結用：上個月花多少、哪三類最多、再前一個月花多少（沒有紀錄是 null）。到期但還沒打開網頁記上的每月固定也算
  function monthly(months, prefs, today) {
    const m = addMonth(today.slice(0, 7), -1), before = addMonth(m, -1);
    const list = [...Object.values(months).flatMap(x => Object.entries(x).filter(([, e]) => !e.x).map(([id, e]) => ({ ...e, id }))), ...dueFixed(prefs.fixed, months, today)].filter(e => !isIncome(e));
    const cur = list.filter(e => e.d.startsWith(m)), prev = list.filter(e => e.d.startsWith(before)), by = {};
    for (const e of cur) by[e.cat] = (by[e.cat] || 0) + mine(e);
    const name = id => [...CATS, ...(prefs.cats || [])].find(c => c.id === id)?.name || '其他';
    return { m, before, any: cur.length > 0, sum: total(cur), prev: prev.length ? total(prev) : null, top: Object.entries(by).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, amt]) => ({ name: name(k), amt })) };
  }
  // 提醒時間：設定裡有改過的用改過的，沒有就用預設。rem = { lunch: { at: '12:50', on: true } }
  const reminders = prefs => MEALS.map(m => { const r = prefs?.rem?.[m.id] || {}; return { id: m.id, name: m.name, at: /^([01]\d|2[0-3]):[0-5]\d$/.test(r.at) ? r.at : m.at, on: r.on !== false }; });
  const late = at => at < '04:00' ? '3' + at : '1' + at; // 半夜的算前一天，排在最後

  // 某一餐的提醒到了，要說什麼。只有當天最後一次提醒會補說前面沒記的餐和預算；關掉提醒的餐不說
  function remind(months, prefs, today, id) {
    const on = reminders(prefs).filter(r => r.on).sort((a, b) => late(a.at).localeCompare(late(b.at))), me = on.find(r => r.id === id);
    if (!me) return { missing: [], budget: [], owed: [] };
    const last = on[on.length - 1] === me, s = status(months, prefs, today), ask = last ? on : [me];
    const list = Object.values(months).flatMap(m => Object.entries(m).filter(([, e]) => !e.x).map(([id, e]) => ({ ...e, id })));
    return { at: me.at, missing: MEALS.filter(m => ask.some(r => r.id === m.id) && s.missing.includes(m.name)).map(m => m.name), budget: last ? s.budget : [], owed: last ? overdue(list, prefs, today) : [] };
  }
  // 提醒裡欠款和預算的句子（remind() 的結果）
  const ntd = n => 'NT$' + Math.abs(n).toLocaleString('en-US');
  const sayOwed = r => r.owed.length ? [`${r.owed.slice(0, 5).map(p => `${p.who || '有人'}欠你 ${ntd(p.amt)}（${p.days} 天）`).join('、')}${r.owed.length > 5 ? ` 等 ${r.owed.length} 人` : ''}。`] : [];
  const sayBudget = r => r.budget.map(b => b.level === 'over' ? `${b.name}已經超過 ${ntd(b.left)}。` : `${b.name}快到上限，還剩 ${ntd(b.left)}。`);
  function niceMax(v) { if (v <= 0) return 100; const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 4, 5, 10].map(k => k * p).find(x => x >= v); }

  return { CATS, INCOME, isIncome, mine, shares, ate, debts, oweRule, overdue, meters, nearMine, places, parseQr, MEALS, sayOwed, sayBudget, addMonth, dayIn, fixedId, dueFixed, pendingFixed, firstMonth, nextFixed, budget, favKey, frequent, savings, search, status, monthly, reminders, remind, tidy, calc, isCalc, calcNote, ymd, toDate, addDays, dayDiff, wd, md, readDay, guess, guessInvoice, shopKey, sameShop, parseQuick, decode, parseInvoices, findDupes, merge, period, stats, total, niceMax, mealAt };
})();
if (typeof module !== 'undefined') module.exports = L;
