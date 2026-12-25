'use strict';
// 定位找附近的店。只有按「定位」時才抓位置，傳給 Photon（用 OpenStreetMap 資料的查詢服務）的只有經緯度
const Near = (() => {
  const API = 'https://photon.komoot.io/reverse';
  const TAGS = ['shop', ...['restaurant', 'fast_food', 'food_court', 'cafe', 'ice_cream', 'bar', 'pub', 'pharmacy', 'clinic', 'dentist', 'doctors', 'hospital', 'cinema', 'fuel', 'marketplace'].map(v => 'amenity:' + v)];
  const fail = m => new Error(m);

  const where = () => new Promise((ok, no) => {
    if (!navigator.geolocation) return no(fail('nogps'));
    navigator.geolocation.getCurrentPosition(p => ok({ la: p.coords.latitude, lo: p.coords.longitude }), e => no(fail(e.code === 1 ? 'denied' : 'nogps')), { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });

  async function search(pos) {
    const q = new URLSearchParams({ lat: pos.la.toFixed(4), lon: pos.lo.toFixed(4), radius: '0.3', limit: '40', lang: 'default' });
    for (const t of TAGS) q.append('osm_tag', t);
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetch(`${API}?${q}`, { signal: ctl.signal, credentials: 'omit' });
      if (!r.ok) throw fail('net');
      return await r.json();
    } finally { clearTimeout(t); }
  }

  return { where, search };
})();
