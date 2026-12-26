'use strict';
// 手機通知。開啟時把這台裝置的通知地址放進私人儲存庫的 push/subs/，那邊的 GitHub Actions 照它傳（reminder/push.js）。
const Notify = (() => {
  const KEY = 'jz:push'; // 這台開了通知才有：{ id, endpoint }
  const saved = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
  const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const ios = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  // home：iPhone 要先加到主畫面；none：不支援；denied：被擋住；on／off
  function state() {
    if (!('serviceWorker' in navigator && 'PushManager' in self && 'Notification' in self)) return ios() && !standalone() ? 'home' : 'none';
    if (Notification.permission === 'denied') return 'denied';
    return saved() && Notification.permission === 'granted' ? 'on' : 'off';
  }
  const manager = async () => (await navigator.serviceWorker.ready).pushManager;
  const subscribe = m => m.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(self.JZ_CONFIG.push) });
  async function save(s) {
    const id = saved()?.id || crypto.randomUUID().slice(0, 8), { endpoint, keys } = s.toJSON();
    await Backend.savePush(id, { endpoint, keys });
    localStorage.setItem(KEY, JSON.stringify({ id, endpoint }));
  }
  async function on() {
    if (await Notification.requestPermission() !== 'granted') return; // iPhone 規定要在按按鈕的當下問，前面不能先做別的事
    const m = await manager();
    await save(await subscribe(m));
  }
  async function off() {
    const me = saved(); if (!me) return;
    await Backend.savePush(me.id, null); // 先刪儲存庫裡的，刪不掉就保持開著
    localStorage.removeItem(KEY);
    await (await (await manager()).getSubscription())?.unsubscribe();
  }
  // 打開網頁時：手機換了通知地址就跟著更新
  async function refresh() {
    const me = saved(); if (!me || state() !== 'on') return;
    const m = await manager(), s = await m.getSubscription() || await subscribe(m);
    if (s.endpoint !== me.endpoint) await save(s);
  }
  return { state, on, off, refresh };
})();
