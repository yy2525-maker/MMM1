'use strict';
// 定位找附近的店。只有按「定位」時才抓位置，傳出去的只有經緯度。
// 店家資料是 OpenStreetMap 的，先問 overpass.private.coffee，連不上才問 Photon
const Near = (() => {
  const OVERPASS = 'https://overpass.private.coffee/api/interpreter', PHOTON = 'https://photon.komoot.io/reverse';
  const AMENITY = ['restaurant', 'fast_food', 'food_court', 'cafe', 'ice_cream', 'bar', 'pub', 'pharmacy', 'clinic', 'dentist', 'doctors', 'hospital', 'cinema', 'fuel', 'marketplace'];
  const fail = m => new Error(m);

  const where = () => new Promise((ok, no) => {
    if (!navigator.geolocation) return no(fail('nogps'));
    navigator.geolocation.getCurrentPosition(p => ok({ la: p.coords.latitude, lo: p.coords.longitude }), e => no(fail(e.code === 1 ? 'denied' : 'nogps')), { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });

  async function ask(url, options) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
    try {
      // 公開的地圖伺服器常擋掉沒有來源網址的查詢，只帶網站位址（不含路徑）
      const r = await fetch(url, { ...options, signal: ctl.signal, credentials: 'omit', referrerPolicy: 'origin' });
      if (!r.ok) throw fail('net');
      return await r.json();
    } finally { clearTimeout(t); }
  }

  // 回傳的樣子跟 Photon 一樣（GeoJSON），後面只要認一種
  async function overpass(la, lo) {
    const at = `(around:150,${la},${lo})`, data = `[out:json][timeout:10];(nwr${at}[name][shop];nwr${at}[name][amenity~"^(${AMENITY.join('|')})$"];);out center 200;`;
    const j = await ask(OVERPASS, { method: 'POST', body: new URLSearchParams({ data }) });
    if (!j.elements?.length && j.remark) throw fail('net'); // 伺服器忙到查一半放棄
    return { features: (j.elements || []).map(e => { const p = e.center || e, t = e.tags || {}; return { geometry: { coordinates: [p.lon, p.lat] }, properties: { name: t['name:zh-Hant'] || t.name, osm_value: t.amenity || t.shop } }; }) };
  }

  function photon(la, lo) {
    const q = new URLSearchParams({ lat: la, lon: lo, radius: '0.3', limit: '40', lang: 'default' });
    for (const t of ['shop', ...AMENITY.map(v => 'amenity:' + v)]) q.append('osm_tag', t);
    return ask(`${PHOTON}?${q}`);
  }

  async function search(pos) {
    const la = pos.la.toFixed(4), lo = pos.lo.toFixed(4);
    try { return await overpass(la, lo); } catch { return photon(la, lo); }
  }

  return { where, search };
})();
