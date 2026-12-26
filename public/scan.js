/* Camera scanning: keeps the camera open and reports each QR code or barcode it sees.
   Uses the browser's own reader where there is one (Android, most Chrome); otherwise loads zxing.min.js (iPhone, Firefox). */
(function () {
  const FORMATS = ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'codabar', 'data_matrix'];
  let zx = null;
  const loadZx = () => zx || (zx = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = 'zxing.min.js';
    s.onload = () => res(window.ZXing); s.onerror = () => { zx = null; s.remove(); rej(new Error('load')); }; document.head.appendChild(s);
  }));
  async function nativeReader() {
    if (!('BarcodeDetector' in window)) return null;
    try {
      const has = await window.BarcodeDetector.getSupportedFormats(), use = FORMATS.filter(f => has.includes(f));
      if (!use.includes('qr_code')) return null;
      const d = new window.BarcodeDetector({ formats: use });
      return async v => (await d.detect(v)).map(x => x.rawValue);
    } catch (e) { return null; }
  }
  async function zxReader() {
    const Z = await loadZx(), hints = new Map(), F = Z.BarcodeFormat, r = new Z.MultiFormatReader(), c = document.createElement('canvas');
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [F.QR_CODE, F.CODE_128, F.CODE_39, F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.ITF, F.CODABAR, F.DATA_MATRIX]);
    r.setHints(hints); let turn = 0;
    return async v => { // whole picture, then a close-up of the middle, so small labels are read too
      const w = v.videoWidth, h = v.videoHeight, zoom = turn++ % 2, sw = zoom ? w / 2 : w, sh = zoom ? h / 2 : h, k = Math.min(1, 900 / Math.max(sw, sh));
      c.width = Math.round(sw * k); c.height = Math.round(sh * k);
      c.getContext('2d', { willReadFrequently: true }).drawImage(v, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, c.width, c.height);
      try { return [r.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(c)))).getText()]; } catch (e) { return []; } finally { r.reset(); }
    };
  }
  const MSG = { NotAllowedError: 'The camera is blocked. Allow it for this site in your browser settings, or type the ID below.', NotFoundError: 'No camera found. Type the ID below, or use a barcode scanner.', NotReadableError: 'Another app is using the camera. Close it and try again.' };
  // Runs until stop() is called or the video leaves the page. The same code is reported again only after it has been out of view for a moment.
  async function start(video, onCode, onError) {
    let stream = null, on = true, last = '', seen = 0;
    const stop = () => { on = false; if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null; };
    (async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error(), { name: 'NotFoundError' });
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
        if (!on || !video.isConnected) return stop();
        video.srcObject = stream; await video.play();
        const read = await nativeReader() || await zxReader();
        while (on && video.isConnected) {
          if (video.readyState >= 2 && video.videoWidth && !document.hidden) {
            let codes = []; try { codes = await read(video); } catch (e) { /* a bad frame: try the next one */ }
            if (!on) break;
            const t = Date.now();
            for (const c of codes) { if (!c) continue; const again = c === last && t - seen < 1500; last = c; seen = t; if (!again) onCode(c); }
          }
          await new Promise(r => setTimeout(r, 120));
        }
        stop();
      } catch (e) { stop(); if (onError) onError(MSG[e && e.name] || (e && e.message === 'load' ? 'The scanner could not load. Check your connection, or type the ID below.' : 'The camera could not start. Type the ID below instead.')); }
    })();
    return stop;
  }
  let ac = null;
  function beep(ok) {
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume();
      const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = ok ? 1200 : 260; g.gain.value = 0.08; o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime + (ok ? 0.09 : 0.3));
    } catch (e) { /* no sound: fine */ }
    if (navigator.vibrate) navigator.vibrate(ok ? 60 : [80, 60, 80]);
  }
  window.ScoutScan = { start, beep };
})();
