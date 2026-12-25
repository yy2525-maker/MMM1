'use strict';
// 用相機或照片讀 QR Code。解碼用 vendor/ 裡的 zxing-wasm（授權見 vendor/LICENSE.txt），第一次打開掃描時才載入。畫面只在這台裝置上處理，不會傳出去
const Scan = (() => {
  let lib, stream = null, run = 0, canvas;
  const load = () => lib ||= new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = 'vendor/zxing-reader.js';
    s.onload = () => ZXingWASM.prepareZXingModule({ overrides: { locateFile: (p, pre) => p.endsWith('.wasm') ? 'vendor/zxing_reader.wasm' : pre + p }, fireImmediately: true }).then(ok, no);
    s.onerror = () => no(new Error('load'));
    document.head.append(s);
  }).catch(e => { lib = null; throw e; });

  async function read(src, w, h, max) {
    const k = Math.min(1, max / Math.max(w, h));
    canvas ||= document.createElement('canvas'); canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
    const c = canvas.getContext('2d', { willReadFrequently: true }); c.drawImage(src, 0, 0, canvas.width, canvas.height);
    const r = await ZXingWASM.readBarcodes(c.getImageData(0, 0, canvas.width, canvas.height), { formats: ['QRCode'], maxNumberOfSymbols: 4, tryHarder: true });
    return r.filter(x => x.isValid).map(x => x.bytes);
  }

  function stop() { run++; stream?.getTracks().forEach(t => t.stop()); stream = null; }

  // 一直看鏡頭，讀到就把內容交給 on。呼叫 stop() 才停
  async function start(video, on) {
    stop(); const me = run;
    const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    if (me !== run) return s.getTracks().forEach(t => t.stop());
    stream = s; video.srcObject = s;
    await Promise.all([video.play(), load()]);
    (async function loop() {
      if (me !== run) return;
      try {
        const codes = video.videoWidth ? await read(video, video.videoWidth, video.videoHeight, 1600) : [];
        if (me !== run) return;
        if (codes.length) on(codes);
      } catch { /* 這一格讀不出來就看下一格 */ }
      setTimeout(loop, 150);
    })();
  }

  async function photo(file) {
    await load();
    const img = await createImageBitmap(file);
    const codes = await read(img, img.width, img.height, 2400);
    img.close(); return codes;
  }

  return { start, stop, photo };
})();
