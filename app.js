/* Golden Snapshot — photo booth flow for 1080x1920 portrait LED touch screens. */
'use strict';

// ---------- Tuning ----------
const params = new URLSearchParams(location.search);
const CONFIG = {
  // 'real' asks for camera permission; if denied/unavailable/timed out, the Figma placeholder photo is used.
  // Open with ?camera=dummy to always use the placeholder.
  cameraMode: params.get('camera') === 'dummy' ? 'dummy' : 'real',
  cameraTimeoutMs: 15000, // no answer to the permission prompt -> placeholder
  cutoutTimeoutMs: 6000,   // background replacement: after this the original photo is used
  loadingMs: 2400,        // "Preparing camera" minimum duration
  qrTimeoutSec: 30,       // QR screen -> back to Welcome
  liveBeforeCountMs: 900, // camera visible before 3-2-1 starts
  countdownFrom: 3,
  capturingHoldMs: 2200,  // "Capturing your golden moment..." -> Result
  idleResetMs: 45000,     // no touch (outside the capture sequence) -> back to Welcome
  volume: 0.7,            // master SFX volume 0..1 (0 = mute)
  // countdownFrom, idleResetMs, qrTimeoutSec and volume are overwritten by the hidden settings menu (DEFAULTS below)
};

// ---------- Sound FX (synthesized with Web Audio: no files, no load delay) ----------
const SFX = (() => {
  let ac, master, noiseBuf;
  function ctx() {
    if (!ac) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createGain(); master.gain.value = CONFIG.volume; master.connect(ac.destination);
      noiseBuf = ac.createBuffer(1, ac.sampleRate * 0.5, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ac.state === 'suspended') ac.resume();
    return ac;
  }
  // One oscillator note with a quick attack and exponential decay
  function tone(type, f0, f1, t, dur, vol, filter) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.8);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out = g;
    if (filter) { const fl = ac.createBiquadFilter(); fl.type = filter[0]; fl.frequency.value = filter[1]; g.connect(fl); out = fl; }
    o.connect(g); out.connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }
  // Filtered noise burst; f1 sweeps the filter (whooshes)
  function noise(t, dur, vol, type, f0, f1 = f0) {
    const s = ac.createBufferSource(), g = ac.createGain(), fl = ac.createBiquadFilter();
    s.buffer = noiseBuf; fl.type = type;
    fl.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) fl.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(fl); fl.connect(g); g.connect(master);
    s.start(t); s.stop(t + dur + 0.02);
  }
  const play = (fn) => { if (CONFIG.volume <= 0) return; try { ctx(); fn(ac.currentTime); } catch { /* audio unavailable: app still works */ } };
  return {
    unlock: () => { try { ctx(); } catch {} },
    setVolume: (v) => { if (master) master.gain.value = v; },
    // Button tap: one short, soft tick (client: keep it plain; page changes are silent)
    tap: () => play((t) => tone('sine', 620, 420, t, 0.06, 0.3)),
    // Start camera: power-up sweep
    powerUp: () => play((t) => {
      tone('sine', 220, 880, t, 0.5, 0.35);
      tone('triangle', 330, 1320, t + 0.08, 0.5, 0.15);
    }),
    // Loading tick; pitch rises with progress 0..1
    tick: (p) => play((t) => tone('sine', 700 + p * 600, 700 + p * 600, t, 0.07, 0.18)),
    // Camera ready: bright ding
    ready: () => play((t) => { tone('sine', 1047, 1047, t, 0.35, 0.3); tone('sine', 1568, 1568, t + 0.09, 0.5, 0.25); }),
    // Countdown beep; last one is higher
    beep: (last) => play((t) => tone('square', last ? 1175 : 784, last ? 1175 : 784, t, 0.16, 0.16, ['lowpass', 2500])),
    // Camera shutter: two mechanical clicks + air
    shutter: () => play((t) => {
      noise(t, 0.05, 0.9, 'highpass', 1800);
      tone('square', 160, 80, t, 0.05, 0.3, ['lowpass', 1200]);
      noise(t + 0.09, 0.07, 0.7, 'bandpass', 3000);
      noise(t + 0.02, 0.35, 0.12, 'highpass', 6000);
    }),
    // Result: fanfare arpeggio + shimmer
    fanfare: () => play((t) => {
      [523, 659, 784, 1047, 1319].forEach((f, i) => tone('triangle', f, f, t + i * 0.09, 0.5, 0.26));
      tone('sine', 2093, 2093, t + 0.5, 0.9, 0.12);
      for (let i = 0; i < 8; i++) tone('sine', 2400 + Math.random() * 1600, 2400, t + 0.45 + i * 0.07, 0.25, 0.06);
    }),
    // QR: gentle sparkle
    sparkle: () => play((t) => [1568, 2093, 2637].forEach((f, i) => tone('sine', f, f, t + i * 0.08, 0.4, 0.12))),
  };
})();

// ---------- Stage scaling ----------
const stage = document.getElementById('stage');
let scale = 1;
function fit() {
  scale = Math.min(innerWidth / 1080, innerHeight / 1920);
  stage.style.transform = `scale(${scale}) translate(-50%, -50%)`;
}
addEventListener('resize', fit); fit();
function toStage(e) {
  const r = stage.getBoundingClientRect();
  return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
}

// ---------- Helpers ----------
const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => later(r, ms));
const FRAME = 'assets/img/photo_frame.png?v=3'; // gold line and bottom leaf: on screen only, never on paper
const PLACEHOLDER = 'assets/img/photo_placeholder.png?v=8'; // TEST PRINT / ?camera=dummy only — never shown as a real guest photo
const PRINT_SAMPLE = 'assets/img/photo_placeholder_print.png?v=1'; // same sample without the leaf

// ---------- Image retry ----------
// The local http.server sometimes resets a connection (net::ERR_CONNECTION_RESET); a failed <img> then stays
// broken until reload. Retry each failed file image a few times with a cache-busting query.
function retryImage(img) {
  const tries = +(img.dataset.tries || 0);
  const src = img.getAttribute('src') || '';
  if (!src || src.startsWith('data:') || tries >= 5) return;
  img.dataset.tries = tries + 1;
  const base = src.split('?')[0];
  setTimeout(() => { img.src = base + '?retry=' + (tries + 1); }, 400 * (tries + 1));
}
document.querySelectorAll('#stage img').forEach((img) => {
  img.addEventListener('error', () => retryImage(img));
  img.addEventListener('load', () => { delete img.dataset.tries; });
  if (img.getAttribute('src') && img.complete && !img.naturalWidth) retryImage(img); // failed before this script ran
});

// ---------- Screen flow ----------
let current = null, idleTimer = 0, run = 0;
const timers = [];
function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
function clearLater() { while (timers.length) clearTimeout(timers.pop()); }

function show(id) {
  clearLater();
  run++; // cancels any capture sequence still awaiting
  if (current === 'capture') stopCamera();
  if (current) $(current).classList.remove('active');
  current = id;
  const el = $(id);
  void el.offsetWidth; // restart CSS enter animations
  el.classList.add('active');
  $('capture').classList.remove('capturing');
  ({ capture: resetCapture, result: showResult, qr: showQr }[id] || (() => {}))();
  bumpIdle();
}
function bumpIdle() {
  clearTimeout(idleTimer);
  if (current !== 'welcome' && !capturing)
    idleTimer = setTimeout(() => show('welcome'), CONFIG.idleResetMs);
}

// Buttons: press feedback, then act
document.querySelectorAll('.btn').forEach((b) => {
  b.addEventListener('pointerdown', () => { b.classList.add('pressed'); SFX.tap(); });
  const up = () => b.classList.remove('pressed');
  b.addEventListener('pointerleave', up);
  b.addEventListener('pointercancel', up);
  b.addEventListener('pointerup', () => {
    if (!b.classList.contains('pressed')) return;
    up();
    if (b.closest('.screen') !== $(current)) return;
    if (b.disabled) return;
    if (b.dataset.go) setTimeout(() => show(b.dataset.go), 140);
    else if (b.id === 'print-btn') { printPhotos(printUrl); setTimeout(() => show('qr'), 140); }
  });
});

// Global ripple + idle reset on any touch
stage.addEventListener('pointerdown', (e) => {
  SFX.unlock(); // browsers only allow audio after a user gesture
  bumpIdle();
  const p = toStage(e);
  const r = document.createElement('div');
  r.className = 'ripple'; r.style.left = p.x + 'px'; r.style.top = p.y + 'px';
  $('ripples').appendChild(r);
  setTimeout(() => r.remove(), 520);
});
addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- Camera ----------
const vf = $('viewfinder'), video = $('feed-video'), feedImg = $('feed-img');
let stream = null, capturing = false, photoUrl = '', printUrl = ''; // on screen / on paper

async function openCamera() {
  if (CONFIG.cameraMode !== 'real' || !navigator.mediaDevices?.getUserMedia) return false;
  const my = run, release = (s) => s.getTracks().forEach((t) => t.stop());
  let ask;
  try {
    ask = navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: 'user' }, audio: false });
    const timeout = new Promise((_, no) => setTimeout(() => no(new Error('permission prompt timed out')), CONFIG.cameraTimeoutMs));
    const s = await Promise.race([ask, timeout]);
    if (my !== run) { release(s); return false; } // user left the screen meanwhile
    stream = s;
    video.srcObject = stream;
    await video.play();
    return true;
  } catch (err) {
    console.warn('Camera unavailable, using placeholder photo:', err);
    ask?.then(release, () => {}); // a late "Allow" after the timeout: free the camera
    return false;
  }
}
function stopCamera() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null; video.srcObject = null;
  capturing = false;
}
// Grab the mirrored video frame, cropped to the viewfinder's 608x782 aspect (photo ratio 3.5:4.5)
function snapshot() {
  const w = 608 * 2, h = 782 * 2, c = document.createElement('canvas');
  c.width = w; c.height = h;
  const vw = video.videoWidth, vh = video.videoHeight, s = Math.max(w / vw, h / vh);
  const g = c.getContext('2d');
  g.translate(w, 0); g.scale(-1, 1);
  g.drawImage(video, (w - vw * s) / 2, (h - vh * s) / 2, vw * s, vh * s);
  return c.toDataURL('image/jpeg', 0.92);
}

// Puts the guest on the blue and gold background (print_server.py + cutout). Any failure keeps the original photo.
async function swapBackground(photo, url) {
  try {
    const body = await (await fetch(photo)).blob();
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body, signal: AbortSignal.timeout(CONFIG.cutoutTimeoutMs) });
    if (!res.ok) throw new Error(await res.text());
    const blob = await res.blob();
    return await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
  } catch (err) {
    console.warn('Background not replaced, keeping the original photo:', err);
    return photo;
  }
}

// Puts the gold and leaf frame on the photo, for the Result screen
async function addFrame(src) {
  try {
    const [img, frame] = await Promise.all([loadImg(src), loadImg(FRAME)]);
    const c = document.createElement('canvas'); c.width = frame.width; c.height = frame.height;
    const g = c.getContext('2d'), s = Math.max(c.width / img.width, c.height / img.height);
    g.drawImage(img, (c.width - img.width * s) / 2, (c.height - img.height * s) / 2, img.width * s, img.height * s);
    g.drawImage(frame, 0, 0);
    return c.toDataURL('image/jpeg', 0.92);
  } catch (err) {
    console.warn('Frame not added:', err);
    return src;
  }
}

// ---------- 03 Capture sequence ----------
// No START CAMERA step: the camera opens and the countdown runs as soon as the screen has faded in
function resetCapture() {
  vf.dataset.state = 'loading';
  feedImg.classList.remove('on'); video.classList.remove('on');
  feedImg.removeAttribute('src');
  $('capture').classList.remove('capturing');
  $('load-bar').style.width = '0';
  photoUrl = ''; printUrl = '';
  later(startCapture, 600);
}

async function startCapture() {
  if (capturing) return;
  capturing = true; clearTimeout(idleTimer);
  const my = run, alive = () => my === run;
  const useDummy = CONFIG.cameraMode === 'dummy';
  SFX.powerUp();

  // Loading: progress bar + rising ticks while the camera opens (at least loadingMs)
  vf.dataset.state = 'loading';
  const bar = $('load-bar'), t0 = performance.now();
  let camDone = false, real = false;
  if (useDummy) camDone = true;
  else openCamera().then((ok) => { real = ok; camDone = true; });
  for (let i = 0; ; i++) {
    const p = Math.min(1, (performance.now() - t0) / CONFIG.loadingMs);
    bar.style.width = (p * 100) + '%';
    if (i % 3 === 0) SFX.tick(p);
    if (p >= 1 && camDone) break;
    await wait(120);
    if (!alive()) return;
  }

  // No camera and not ?camera=dummy: never fall back to the stock placeholder photo
  if (!real && !useDummy) {
    capturing = false;
    toast('Camera not ready');
    show('ready');
    return;
  }

  // Live preview (real camera only — no dummy photo behind the countdown)
  if (real) video.classList.add('on');
  vf.dataset.state = 'live';
  SFX.ready();
  await wait(CONFIG.liveBeforeCountMs); if (!alive()) return;

  // 3-2-1
  const count = $('count');
  for (let n = CONFIG.countdownFrom; n >= 1; n--) {
    count.textContent = n;
    count.classList.remove('tick'); void count.offsetWidth; count.classList.add('tick');
    SFX.beep(n === 1);
    await wait(1000); if (!alive()) return;
  }

  // Shutter
  photoUrl = real ? snapshot() : PLACEHOLDER;
  const swapped = Promise.all(real
    ? [swapBackground(photoUrl, 'cutout').then(addFrame), swapBackground(photoUrl, 'cutout/print')]
    : [addFrame(PLACEHOLDER), PRINT_SAMPLE]); // ?camera=dummy only
  vf.dataset.state = 'flash';
  SFX.shutter();
  stopCamera();
  if (real) { feedImg.src = photoUrl; video.classList.remove('on'); feedImg.classList.add('on'); }
  await wait(700); if (!alive()) return;
  vf.dataset.state = 'done';
  $('capture').classList.add('capturing');
  const [[photo, paper]] = await Promise.all([swapped, wait(CONFIG.capturingHoldMs)]); if (!alive()) return;
  photoUrl = photo; printUrl = paper;
  show('result');
}

// ---------- 04 Result ----------
function showResult() {
  $('result-photo').src = photoUrl || '';
  later(() => { SFX.fanfare(); sparkleBurst(540, 916, 34); }, 450);
  later(() => { SFX.tap(); sparkleBurst(540, 916, 20); }, 1300);
}
function sparkleBurst(cx, cy, n) {
  for (let i = 0; i < n; i++) {
    const s = document.createElement('i'), a = Math.random() * Math.PI * 2, d = 220 + Math.random() * 380;
    s.className = 'spark';
    s.style.left = cx + Math.cos(a) * 120 + 'px'; s.style.top = cy + Math.sin(a) * 160 + 'px';
    s.style.setProperty('--x', Math.cos(a) * d + 'px'); s.style.setProperty('--y', Math.sin(a) * d + 'px');
    s.style.setProperty('--d', (0.8 + Math.random() * 0.8) + 's');
    $('sparkles').appendChild(s);
    setTimeout(() => s.remove(), 1700);
  }
}

// ---------- 05 QR: auto-return countdown (FINISH still works any time) ----------
function showQr() {
  later(SFX.sparkle, 500);
  const timer = $('qr-timer'), sec = $('qr-sec');
  for (let left = CONFIG.qrTimeoutSec; left >= 0; left--) {
    later(() => {
      if (left === 0) return show('welcome');
      sec.textContent = left;
      sec.classList.remove('tick'); void sec.offsetWidth; sec.classList.add('tick');
      timer.classList.toggle('low', left <= 5);
    }, (CONFIG.qrTimeoutSec - left) * 1000);
  }
}

// ---------- Settings (hidden menu; saved in this browser's localStorage) ----------
const DEFAULTS = {
  printPhotos: 4,          // 4 or 8 photos on one 4R sheet (Esc + full settings)
  countdownFrom: 3,
  idleResetSec: 45,
  qrTimeoutSec: 30,
  volumePct: 70,
  printWidthPct: 100,      // scale of photos on the printed 4R sheet (Esc menu)
  pin: '1234',
};
const STORE = 'golden-passport-settings';
let S = loadSettings();
function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) || '{}');
    const s = { ...DEFAULTS, ...raw };
    // older builds stored strips4R (1–2 strips); map to printPhotos once
    if (raw.printPhotos == null && raw.strips4R != null) s.printPhotos = raw.strips4R * 4;
    s.printPhotos = s.printPhotos >= 8 ? 8 : 4;
    return s;
  } catch { return { ...DEFAULTS }; }
}
function applySettings() {
  CONFIG.countdownFrom = S.countdownFrom;
  CONFIG.idleResetMs = S.idleResetSec * 1000;
  CONFIG.qrTimeoutSec = S.qrTimeoutSec;
  CONFIG.volume = S.volumePct / 100;
  SFX.setVolume(CONFIG.volume);
}
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg; stage.appendChild(t);
  setTimeout(() => t.remove(), 1800);
}

// ---------- Shared on-screen keyboard ----------
// A target is { field, get(), set(v), max, numeric }; the field shows the value, a caret and a hint.
let kbTarget = null;
const fieldShow = (field, v) => { field.querySelector('.val').textContent = v; field.classList.toggle('filled', v.length > 0); };
const shake = (el) => { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); };
function openKb(t) {
  if (kbTarget === t) return;
  if (kbTarget) kbTarget.field.classList.remove('editing');
  else SFX.tap();
  kbTarget = t; t.field.classList.add('editing');
  stage.classList.add('kb-open');
  liftPanel(t.field);
}
// A field inside a settings panel would sit under the keyboard: slide the panel up just enough
function liftPanel(field) {
  const panel = field.closest('.panel'); if (!panel) return;
  panel.style.translate = '';
  const bottom = (field.getBoundingClientRect().bottom - stage.getBoundingClientRect().top) / scale;
  const lift = Math.max(0, bottom - (1920 - $('keyboard').offsetHeight) + 40);
  panel.style.translate = `0 ${-lift}px`;
}
function closeKb() {
  if (!kbTarget) return;
  kbTarget.field.classList.remove('editing'); kbTarget = null;
  stage.classList.remove('kb-open');
  document.querySelectorAll('.panel').forEach((p) => { p.style.translate = ''; });
}
const KEYS = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM⌫', ' ✓'];
const KEY_LOOK = { '⌫': ['wide', '⌫'], ' ': ['space', 'SPACE'], '✓': ['done', 'DONE'] };
KEYS.forEach((row) => {
  const r = document.createElement('div'); r.className = 'row';
  [...row].forEach((k) => {
    const b = document.createElement('button'), [cls, label] = KEY_LOOK[k] || ['', k];
    b.className = 'key ' + cls; b.textContent = label; b.dataset.k = k;
    r.appendChild(b);
  });
  $('keyboard').appendChild(r);
});
$('keyboard').addEventListener('pointerdown', (e) => {
  const b = e.target.closest('.key'); if (!b || !kbTarget) return;
  const k = b.dataset.k, t = kbTarget;
  if (k === '✓') { SFX.tap(); return closeKb(); }
  let v = t.get();
  if (k === '⌫') v = v.slice(0, -1);
  else if (v.length >= t.max || (k === ' ' && (!v || v.endsWith(' '))) || (t.numeric && !/\d/.test(k))) return shake(t.field);
  else v += k;
  SFX.tick(v.length / t.max);
  t.set(v);
});
function bindField(field, target) {
  target.field = field;
  field.addEventListener('pointerdown', () => openKb(target));
  return target;
}
// Any tap outside the keyboard and the fields closes the keyboard
stage.addEventListener('pointerdown', (e) => {
  if (kbTarget && !e.target.closest('.keyboard') && !e.target.closest('.field')) closeKb();
});

// ---------- Hidden settings: 3 taps on empty space on Welcome -> PIN -> panel ----------
let taps = [];
stage.addEventListener('pointerdown', (e) => {
  if (current !== 'welcome' || !$('pin').hidden || !$('settings').hidden || e.target.closest('button')) return;
  const now = performance.now();
  taps = taps.filter((t) => now - t < 1500).concat(now);
  if (taps.length >= 3) { taps = []; openPin(); }
});

let pinEntry = '';
['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].forEach((k) => {
  const b = document.createElement('button');
  b.className = 'key'; b.textContent = k; b.dataset.k = k;
  $('pinpad').appendChild(b);
});
function showPinDots() { $('pin-dots').querySelectorAll('i').forEach((d, i) => d.classList.toggle('on', i < pinEntry.length)); }
function openPin() { pinEntry = ''; showPinDots(); $('pin').hidden = false; SFX.ready(); }
$('pinpad').addEventListener('pointerdown', (e) => {
  const b = e.target.closest('.key'); if (!b) return;
  const k = b.dataset.k;
  SFX.tap();
  if (k === 'C') pinEntry = '';
  else if (k === '⌫') pinEntry = pinEntry.slice(0, -1);
  else if (pinEntry.length < 4) pinEntry += k;
  showPinDots();
  if (pinEntry.length < 4) return;
  if (pinEntry === S.pin) { $('pin').hidden = true; openSettings(); }
  else { shake($('pin-dots')); setTimeout(() => { pinEntry = ''; showPinDots(); }, 400); }
});

// Steppers: [-] value [+], applied live
document.querySelectorAll('.stepper').forEach((st) => {
  st.innerHTML = '<button data-d="-1">−</button><b></b><button data-d="1">+</button>';
  st.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const { key, min, max, step = 1 } = st.dataset;
    S[key] = Math.min(+max, Math.max(+min, S[key] + b.dataset.d * step));
    applySettings(); renderSettings(); SFX.tap();
  });
});

let pinDraft = '';
const pinField = $('pin-field');
bindField(pinField, { get: () => pinDraft, set: (v) => { pinDraft = v; fieldShow(pinField, v); }, max: 4, numeric: true });

function renderSettings() {
  document.querySelectorAll('.stepper').forEach((st) => { st.querySelector('b').textContent = S[st.dataset.key]; });
}
function openSettings() {
  pinDraft = ''; fieldShow(pinField, '');
  renderSettings(); $('settings').hidden = false;
}
function openPrintWidth() {
  closeKb();
  $('pin').hidden = true;
  $('settings').hidden = true;
  renderSettings();
  $('print-width').hidden = false;
  SFX.ready();
}
function saveSettings(msg) {
  try { localStorage.setItem(STORE, JSON.stringify(S)); toast(msg || 'Settings saved'); }
  catch { toast('Could not save: settings last until reload'); }
}
$('test-print').addEventListener('pointerdown', () => { SFX.tap(); printPhotos(PRINT_SAMPLE); }); // the sample photo, never a guest's
$('test-print-width').addEventListener('pointerdown', () => { SFX.tap(); printPhotos(PRINT_SAMPLE); });
$('reset-settings').addEventListener('pointerdown', () => {
  S = { ...DEFAULTS };
  applySettings(); renderSettings(); SFX.tap(); toast('Defaults restored (PIN 1234)');
});
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('pointerdown', () => {
  SFX.tap(); closeKb();
  if (b.dataset.close === 'settings') {
    if (pinDraft && pinDraft.length !== 4) return toast('PIN must be 4 digits');
    if (pinDraft) S.pin = pinDraft;
    saveSettings();
  } else if (b.dataset.close === 'print-width') {
    saveSettings('Print width saved');
  }
  $(b.dataset.close).hidden = true;
}));

// Esc: open / close the print-width calibration panel (capture so kiosk / embedded browsers still get it)
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  e.stopPropagation();
  if (!$('print-width').hidden) {
    saveSettings('Print width saved');
    $('print-width').hidden = true;
    return;
  }
  if (!$('settings').hidden || !$('pin').hidden) return; // leave the full settings flow alone
  openPrintWidth();
}, true);

// ---------- Print: photo strips on one 4R sheet via the browser print dialog ----------
// One strip = 4 photos of 35 x 45 mm side by side. Two strips fill a landscape 4R sheet (152 x 102 mm);
// the paper edge is the white border, and a thin grey line marks the cut between the strips.
// Drawn at 300 ppi, then opened in a hidden iframe and window.print().
const PPI = 300, MM = PPI / 25.4, PH_W = 35, PH_H = 45, PER_STRIP = 4, GAP = 2, CUT_GAP = 5;
const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
async function renderSheet(src) {
  // 146 x 95 mm, inside the 4R printable area. Drawn rotated onto a portrait canvas so the printer never has to rotate it.
  // printWidthPct scales the photos (and gaps) for booth printer calibration; the white sheet size stays the same.
  const scale = Math.min(1.2, Math.max(0.8, (S.printWidthPct || 100) / 100));
  const phW = PH_W * scale, phH = PH_H * scale, gap = GAP * scale, cutGap = CUT_GAP * scale;
  const contentW = (PER_STRIP * phW + (PER_STRIP - 1) * gap) * MM;
  const contentH = (2 * phH + cutGap) * MM;
  const w = Math.round((PER_STRIP * PH_W + (PER_STRIP - 1) * GAP) * MM), h = Math.round((2 * PH_H + CUT_GAP) * MM);
  const c = document.createElement('canvas'); c.width = h; c.height = w;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.translate(h, 0); g.rotate(Math.PI / 2);
  const ox = (w - contentW) / 2, oy = (h - contentH) / 2;
  const img = await loadImg(src), pw = phW * MM, ph = phH * MM;
  const s = Math.max(pw / img.width, ph / img.height), sw = pw / s, sh = ph / s; // cover-crop to 35:45
  const strips = (S.printPhotos || 4) >= 8 ? 2 : 1;
  for (let k = 0; k < strips; k++) {
    for (let i = 0; i < PER_STRIP; i++) {
      g.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh,
        ox + i * (phW + gap) * MM, oy + k * (phH + cutGap) * MM, pw, ph);
    }
  }
  g.strokeStyle = '#bbb'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke(); // cut line
  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.95));
}

async function printPhotos(src) {
  if (!src) return toast('No photo to print');
  let blob;
  try {
    blob = await renderSheet(src);
  } catch (err) {
    console.error('Sheet render failed:', err);
    return toast('Could not prepare print');
  }
  const url = URL.createObjectURL(blob);
  let frame = document.getElementById('print-frame');
  if (!frame) {
    frame = document.createElement('iframe');
    frame.id = 'print-frame';
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none';
    document.body.appendChild(frame);
  }
  const doc = frame.contentDocument;
  doc.open();
  doc.write(`<!doctype html><title>Print</title><style>
@page{size:4in 6in;margin:0}html,body{margin:0;height:100%}img{display:block;width:100%;height:100%;object-fit:contain}
</style><img id="s" src="${url}">`);
  doc.close();
  const img = doc.getElementById('s');
  const go = () => {
    try { frame.contentWindow.focus(); frame.contentWindow.print(); }
    catch (err) { console.error('Print dialog failed:', err); toast('Could not open print dialog'); }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  if (img.complete) go(); else img.onload = go;
}

applySettings();
show('welcome');
