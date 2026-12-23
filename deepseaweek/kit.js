// The page side of the kit. It knows nothing about any game.
//
// A game's page/draw.js calls KIT.game({ world, camera, draw }). The kit then runs the rules
// (game.wasm), keeps time, turns touches into inputs, records every input, saves every second,
// and comes back to the same view after the page is closed or killed.
//
// Options go after # in the address, joined by &:
//   seed=N      start a new game from this seed       scene=NAME   start in a moment the game has named
//   fresh       start a new game, ignoring the save   driven       no clock: a driver calls KIT.frame(dt)
//   film        show every touch as a ring           quiet        send no recording
(() => {
  'use strict';

  const AGAIN = { kit: 'again' }; // a tap with this as its input starts a new game
  const SAVE_EVERY = 1; // seconds
  const SEND_EVERY = 5;
  const MOVED = 12; // px a finger may wander and still count as a tap
  const opt = {};
  for (const part of location.hash.slice(1).split('&')) {
    if (part) { const [k, v] = part.split('='); opt[k] = v === undefined ? true : decodeURIComponent(v); }
  }
  const meta = (name) => (document.querySelector(`meta[name="${name}"]`) || {}).content || '';
  const RULES = meta('kit-rules'), SEND_TO = opt.quiet ? '' : meta('recordings');
  const KEY = 'kit:' + location.pathname;
  // A public copy may keep a big file somewhere else. The page then says where: a map of file to address.
  const ELSEWHERE = (() => { try { return JSON.parse(meta('kit-files') || '{}'); } catch (e) { return {}; } })();
  const where = (file) => ELSEWHERE[file] || file;

  let def = null, call = null, info = null, canvas, ctx, deep = null, gl = null, made = null;
  let G = null; // the game in play
  let acc = 0, clock = 0, sinceSave = 0, sinceSend = 0, savedAt = -1, sentAt = -1, lastKey = '';
  let queue = [], targets = [], words = [], rings = [], touched = [], past = [];
  let W = 0, H = 0, dpr = 1, base = { s: 1, ox: 0, oy: 0 }, now = { s: 1, ox: 0, oy: 0 };
  const fingers = new Map();
  let sharing = !navigator.globalPrivacyControl;

  // ---- the rules -------------------------------------------------------------------------
  async function loadRules() {
    const res = await fetch('game.wasm', { cache: 'no-cache' });
    if (!res.ok) throw new Error('game.wasm did not load: ' + res.status);
    const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {});
    const ex = instance.exports, enc = new TextEncoder(), dec = new TextDecoder();
    return (op, rest) => {
      const bytes = enc.encode(rest === undefined ? op : op + '\n' + rest);
      const ptr = ex.kit_alloc(bytes.length);
      new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
      const out = ex.kit_call(ptr, bytes.length);
      const text = dec.decode(new Uint8Array(ex.memory.buffer, out, ex.kit_len()));
      if (text[0] === '!') throw new Error(text.slice(1));
      return text;
    };
  }

  // The rules answer {"over":…,"state":…}. The state's own text is kept as it is, so a save is exact.
  function take(text) {
    const o = JSON.parse(text);
    G.prev = G.state || o.state;
    G.state = o.state;
    G.over = o.over;
    G.raw = text.slice(text.indexOf('"state":') + 8, -1);
  }

  function newId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function newGame(seed, scene) {
    const keep = G ? { cam: G.cam, ui: {} } : { cam: null, ui: {} };
    if (G && G.steps) { saveNow(); send(false); past.push({ id: G.id, over: G.over, tape: tape() }); if (past.length > 4) past.shift(); }
    G = { id: newId(), seed: seed >>> 0, scene: scene || null, steps: 0, over: false, state: null, prev: null, raw: '',
      runs: [], marks: [], ui: keep.ui, cam: keep.cam || homeCam(), waiting: false, time: 0 };
    take(call('start', JSON.stringify({ seed: G.seed, scene: G.scene })));
    G.prev = G.state;
    acc = 0; queue = []; lastKey = ''; savedAt = -1; sentAt = -1;
    saveNow();
  }

  function step(inputs) {
    if (G.over) return;
    take(call('step', JSON.stringify(inputs)));
    if (def.hear) def.hear(G.state, G.prev, sound, info.facts);
    if (inputs.length) {
      const key = JSON.stringify(inputs), last = G.runs[G.runs.length - 1];
      if (last && key === lastKey && last[0] + last[1] === G.steps) last[1]++;
      else G.runs.push([G.steps, 1, inputs]);
      lastKey = key;
    }
    G.steps++;
  }

  // ---- saving, and coming back --------------------------------------------------------------
  function tape() {
    return { seed: G.seed, scene: G.scene, steps: G.steps, runs: G.runs, marks: G.marks };
  }

  // The recording is kept in pieces, so a long game does not write all of itself every second.
  const PIECE = 400;
  function forget() {
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k.startsWith(KEY + ':')) localStorage.removeItem(k);
      }
    } catch (e) { /* no storage */ }
  }

  function saveNow() {
    if (!G) return;
    const stamp = G.id + ':' + G.steps + ':' + JSON.stringify(G.cam) + JSON.stringify(G.ui);
    if (savedAt === stamp) return;
    if (G.steps && (!G.marks.length || G.marks[G.marks.length - 1][0] !== G.steps)) {
      G.marks.push([G.steps, call('print')]);
      if (G.marks.length > 600) G.marks = G.marks.filter((m, i) => i % 2 || i === G.marks.length - 1);
    }
    const last = Math.max(0, Math.ceil(G.runs.length / PIECE) - 1);
    try {
      if (G.wrote === undefined) { forget(); G.wrote = 0; }
      for (let c = G.wrote; c <= last; c++) {
        localStorage.setItem(KEY + ':' + c, JSON.stringify(G.runs.slice(c * PIECE, (c + 1) * PIECE)));
      }
      G.wrote = last;
      localStorage.setItem(KEY, JSON.stringify({ v: 1, rules: RULES, id: G.id, seed: G.seed, scene: G.scene, steps: G.steps,
        over: G.over, raw: G.raw, pieces: last + 1, marks: G.marks, ui: G.ui, cam: G.cam }));
    } catch (e) { /* full or private: play on without saving */ }
    savedAt = stamp;
  }

  function comeBack() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { s = null; }
    if (!s || s.v !== 1 || s.rules !== RULES || !s.raw) return false;
    try {
      let runs = [];
      for (let c = 0; c < s.pieces; c++) runs = runs.concat(JSON.parse(localStorage.getItem(KEY + ':' + c) || '[]'));
      // A piece may have been written just after the rest: keep only what happened before the saved step
      runs = runs.filter((r) => r[0] < s.steps);
      const end = runs[runs.length - 1];
      if (end && end[0] + end[1] > s.steps) end[1] = s.steps - end[0];
      G = { id: s.id, seed: s.seed, scene: s.scene, steps: s.steps, over: false, state: null, prev: null, raw: '',
        runs, marks: (s.marks || []).filter((m) => m[0] <= s.steps), ui: s.ui || {}, cam: s.cam || homeCam(),
        waiting: false, time: 0, wrote: Math.max(0, Math.ceil(runs.length / PIECE) - 1) };
      take(call('load', s.raw));
      G.prev = G.state;
    } catch (e) { G = null; return false; }
    // Time waits for the first touch, so nothing is lost while the person finds their place
    G.waiting = info.time === 'ticks' && !G.over && G.steps > 0;
    const last = G.runs[G.runs.length - 1];
    lastKey = last ? JSON.stringify(last[2]) : '';
    savedAt = -1;
    return true;
  }

  function send(closing) {
    if (!SEND_TO || !sharing || !G || !G.steps || sentAt === G.steps) return;
    sentAt = G.steps;
    fetch(SEND_TO, { method: 'POST', keepalive: !!closing, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: G.id, rules: RULES, over: G.over, tape: tape() }) }).catch(() => { sentAt = -1; });
  }

  // ---- the view: the world is fitted to the screen; a free camera can pan and zoom -------------
  function homeCam() { return { x: def.world[0] / 2, y: def.world[1] / 2, z: 1 }; }
  function free() { return def.camera === 'free'; }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    // A game that says `sharp: true` gets every dot the screen has. Others are spared the work.
    const d = Math.min(window.devicePixelRatio || 1, def.sharp ? 4 : Math.min(w, h) < 600 ? 1.5 : 2);
    if (w === W && h === H && d === dpr) return;
    W = w; H = h; dpr = d;
    canvas.width = Math.round(w * d);
    canvas.height = Math.round(h * d);
    if (deep) { deep.width = canvas.width; deep.height = canvas.height; }
  }

  // ---- a second layer under the drawing, for a game that draws in depth --------------------------
  // The game gives `gl: { setup(gl) }`. What setup returns comes back to draw as `f.made`.
  // It may also give `kind: 'webgl2'` for the newer way of drawing, and `options` for the layer.
  function deepLayer() {
    if (!def.gl) return;
    deep = document.createElement('canvas');
    deep.id = 'kit-deep';
    deep.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block;pointer-events:none';
    canvas.parentNode.insertBefore(deep, canvas);
    gl = deep.getContext(def.gl.kind || 'webgl', { antialias: true, alpha: false, powerPreference: 'high-performance', ...def.gl.options });
    if (!gl) throw new Error('this browser cannot draw in depth');
    made = def.gl.setup(gl);
    // The browser may take the graphics away, and give them back later. Then everything is made again.
    deep.addEventListener('webglcontextlost', (e) => { e.preventDefault(); made = null; });
    deep.addEventListener('webglcontextrestored', () => { made = def.gl.setup(gl); });
  }

  // ---- files: a game may name files of its own, as `files: { name: 'file' }` ---------------------
  // Each is read whole before the game starts, and comes to draw as bytes in `f.files`.
  const files = {};
  const got = { read: 0, of: 0, unknown: false }; // bytes read so far, of how many
  async function loadFiles() {
    await Promise.all(Object.entries(def.files || {}).map(async ([name, file]) => {
      const r = await fetch(where(file));
      if (!r.ok) throw new Error(`${file} did not load: ${r.status}`);
      const size = +r.headers.get('Content-Length') || 0;
      // A file sent squeezed gives its squeezed size, so how far along it is cannot be known
      if (!size || r.headers.get('Content-Encoding') || !r.body) { got.unknown = true; files[name] = await r.arrayBuffer(); return; }
      got.of += size;
      let out = new Uint8Array(size), at = 0;
      for (const reader = r.body.getReader(); ;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (at + value.length > out.length) { const more = new Uint8Array(Math.max(out.length * 2, at + value.length)); more.set(out.subarray(0, at)); out = more; }
        out.set(value, at); at += value.length; got.read += value.length;
      }
      files[name] = at === out.length ? out.buffer : out.slice(0, at).buffer;
    }));
  }

  // ---- while the files are read ------------------------------------------------------------------
  // A game may draw this screen itself: `loading(pen, { part, time })`. `part` runs from 0 to 1, or is -1
  // when the size is not known. With none, the kit draws a plain bar. Nothing is drawn for the first
  // quarter of a second, so a page whose files are already kept by the browser does not flash.
  let waitFrame = 0;
  function waitScreen() {
    const t0 = performance.now();
    const tick = (ts) => {
      waitFrame = requestAnimationFrame(tick);
      const time = (ts - t0) / 1000;
      if (time < 0.25) return;
      resize();
      const sc = Math.min(W / def.world[0], H / def.world[1]);
      T = base = now = { s: sc, ox: (W - def.world[0] * sc) / 2, oy: (H - def.world[1] * sc) / 2 };
      ctx.setTransform(dpr * sc, 0, 0, dpr * sc, dpr * T.ox, dpr * T.oy);
      targets = []; words = [];
      const part = got.unknown || !got.of ? -1 : Math.min(1, got.read / got.of);
      if (def.loading) def.loading(pen, { part, time: time - 0.25, world: def.world });
      else {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#111'; ctx.fillRect(0, 0, W, H);
        const w = Math.min(240, W * 0.6), x = (W - w) / 2, y = H / 2 - 3;
        ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(x, y, w, 6);
        ctx.fillStyle = '#fff';
        if (part < 0) ctx.fillRect(x + (w - 40) * (0.5 + 0.5 * Math.sin(time * 3)), y, 40, 6); else ctx.fillRect(x, y, w * part, 6);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    waitFrame = requestAnimationFrame(tick);
  }

  // ---- sound: the game names its files, and says when to play them ------------------------------
  // `sounds: { name: 'file' }` and `hear(state, before, sound)`, which runs after every step.
  // Files are only played back. Nothing is heard until the first touch, or while the page is hidden.
  const sound = (() => {
    let ac = null, woke = false;
    const bufs = {}, loops = {}, loaded = {};
    const on = () => ac && ac.state === 'running';
    return {
      loaded,
      async load() {
        const C = window.AudioContext || window.webkitAudioContext;
        if (!def.sounds || !C) { loaded.done = true; return; }
        ac = new C();
        await Promise.all(Object.entries(def.sounds).map(async ([name, file]) => {
          try {
            const r = await fetch(where(file));
            if (!r.ok) throw new Error('not found');
            const bytes = await r.arrayBuffer();
            bufs[name] = await new Promise((ok, no) => ac.decodeAudioData(bytes, ok, no));
            loaded[name] = Math.round(bufs[name].duration * 100) / 100;
          } catch (e) { loaded[name] = 'failed: ' + (e && e.message ? e.message : 'could not be read'); }
        }));
        loaded.done = true;
      },
      wake() { woke = true; if (ac && ac.state !== 'running' && !document.hidden) ac.resume(); },
      rest() { if (ac && ac.state === 'running') ac.suspend(); },
      back() { if (woke) this.wake(); },
      /** Plays a sound once. `o.volume` 0 to 1, `o.rate` 1 is as recorded. */
      play(name, o) {
        if (!on() || !bufs[name]) return;
        const src = ac.createBufferSource(), g = ac.createGain();
        src.buffer = bufs[name]; src.playbackRate.value = (o && o.rate) || 1;
        g.gain.value = o && o.volume !== undefined ? o.volume : 1;
        src.connect(g); g.connect(ac.destination); src.start();
      },
      /** Keeps a sound going round, at this volume. Call it as often as you like. */
      loop(name, volume) {
        if (!on() || !bufs[name]) return;
        let l = loops[name];
        if (!l) {
          l = loops[name] = { src: ac.createBufferSource(), g: ac.createGain() };
          l.src.buffer = bufs[name]; l.src.loop = true; l.g.gain.value = 0;
          l.src.connect(l.g); l.g.connect(ac.destination); l.src.start();
        }
        l.g.gain.setTargetAtTime(volume, ac.currentTime, 0.25);
      },
    };
  })();

  function fit() {
    const s = Math.min(W / def.world[0], H / def.world[1]);
    base = { s, ox: (W - def.world[0] * s) / 2, oy: (H - def.world[1] * s) / 2 };
    if (!free()) { now = base; return; }
    const c = G.cam;
    c.z = Math.max(1, Math.min(4, c.z));
    c.x = Math.max(0, Math.min(def.world[0], c.x));
    c.y = Math.max(0, Math.min(def.world[1], c.y));
    now = { s: s * c.z, ox: W / 2 - c.x * s * c.z, oy: H / 2 - c.y * s * c.z };
  }

  // ---- the pen: what a game draws with, and how it says what can be touched ----------------------
  let T = now; // the transform in use: the camera's, or the fixed one inside pen.fixed
  function style(o, fillByDefault) {
    o = o || {};
    if (o.fill || (fillByDefault && !o.stroke)) { ctx.fillStyle = o.fill || '#222'; ctx.fill(); }
    if (o.stroke) { ctx.strokeStyle = o.stroke; ctx.lineWidth = o.width || 1; ctx.lineJoin = ctx.lineCap = 'round'; ctx.stroke(); }
  }
  function target(kind, name, shape, input) {
    const r = shape.r !== undefined
      ? { x: shape.x - shape.r, y: shape.y - shape.r, w: shape.r * 2, h: shape.r * 2 }
      : shape;
    targets.push({ kind, name, input, t: T, x: T.ox + r.x * T.s, y: T.oy + r.y * T.s, w: r.w * T.s, h: r.h * T.s,
      round: shape.r !== undefined });
  }
  const pen = {
    get ctx() { return ctx; },
    /** The part of the world on screen now: { left, top, right, bottom }. */
    get view() { return { left: -T.ox / T.s, top: -T.oy / T.s, right: (W - T.ox) / T.s, bottom: (H - T.oy) / T.s }; },
    /** Fills the screen with a colour. With no colour it wipes the drawing, so a layer under it shows. */
    clear(color) {
      ctx.save(); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (color) { ctx.fillStyle = color; ctx.fillRect(0, 0, W, H); } else ctx.clearRect(0, 0, W, H);
      ctx.restore();
    },
    rect(x, y, w, h, o) {
      ctx.beginPath();
      if (o && o.radius && ctx.roundRect) ctx.roundRect(x, y, w, h, o.radius); else ctx.rect(x, y, w, h);
      style(o, true);
    },
    circle(x, y, r, o) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); style(o, true); },
    line(x1, y1, x2, y2, o) { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); style(Object.assign({ stroke: '#222' }, o)); },
    text(str, x, y, o) {
      o = o || {};
      const size = o.size || 6;
      ctx.font = `${o.weight || 600} ${size}px -apple-system, system-ui, sans-serif`;
      ctx.textAlign = o.align || 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = o.fill || '#222';
      ctx.fillText(String(str), x, y);
      words.push({ text: String(str), px: Math.round(size * T.s) });
    },
    /** A touch here sends `input` to the rules. `input` may be a function of the world point touched. */
    tap(name, shape, input) { target('tap', name, shape, input); },
    /** While a finger is down here, `toInput(x, y)` is sent on every step. A quick tap sends it once. */
    hold(name, shape, toInput) { target('hold', name, shape, toInput); },
    /** Draws without the camera: for things that stay put on the screen. */
    fixed(fn) {
      const was = T;
      T = base; ctx.save(); ctx.setTransform(dpr * T.s, 0, 0, dpr * T.s, dpr * T.ox, dpr * T.oy);
      try { fn(); } finally { ctx.restore(); T = was; }
    },
    AGAIN,
  };

  function draw() {
    resize(); fit();
    targets = []; words = [];
    T = now;
    ctx.setTransform(dpr * T.s, 0, 0, dpr * T.s, dpr * T.ox, dpr * T.oy);
    const alpha = info.time === 'ticks' ? acc * info.rate : 1;
    def.draw(pen, G.state, { prev: G.prev, alpha, time: G.time, ui: G.ui, over: G.over, waiting: G.waiting,
      seed: G.seed, steps: G.steps, world: def.world, gl, made, sound, facts: info.facts, files });
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (G.waiting) {
      ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#fff'; ctx.font = '600 22px -apple-system, system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('Tap to go on', W / 2, H / 2);
      words.push({ text: 'Tap to go on', px: 22 });
    }
    if (opt.film) { // a fingertip for as long as a finger is down
      for (const f of fingers.values()) {
        ctx.beginPath(); ctx.arc(f.x, f.y, 15, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fill();
        ctx.strokeStyle = 'rgba(20,20,20,.85)'; ctx.lineWidth = 3; ctx.stroke();
      }
    }
    for (const r of rings) {
      const u = r.t / 0.5;
      ctx.beginPath(); ctx.arc(r.x, r.y, 14 + 22 * u, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(20,20,20,${1 - u})`; ctx.lineWidth = 4; ctx.stroke();
      ctx.beginPath(); ctx.arc(r.x, r.y, 14 + 22 * u, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255,255,255,${1 - u})`; ctx.lineWidth = 2; ctx.stroke();
    }
  }

  // ---- fingers -------------------------------------------------------------------------------
  function hit(x, y) {
    for (let i = targets.length - 1; i >= 0; i--) {
      const t = targets[i];
      if (t.round) {
        const r = t.w / 2;
        if ((x - t.x - r) ** 2 + (y - t.y - r) ** 2 <= r * r) return t;
      } else if (x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h) return t;
    }
    return null;
  }
  const named = (name) => targets.filter((t) => t.name === name).pop();
  const world = (t, x, y) => [(x - t.t.ox) / t.t.s, (y - t.t.oy) / t.t.s];
  function fire(t, x, y) {
    const p = world(t, x, y);
    const input = typeof t.input === 'function' ? t.input(p[0], p[1]) : t.input;
    touched.push(t.name);
    if (touched.length > 200) touched.shift();
    if (input === AGAIN) newGame((Math.random() * 4294967296) >>> 0, null);
    else if (input !== undefined && input !== null) queue.push(input);
  }
  function held() {
    const out = [];
    for (const f of fingers.values()) {
      const t = f.hold && named(f.hold);
      f.fresh = false;
      if (!t) continue;
      const p = world(t, f.x, f.y), input = t.input(p[0], p[1]);
      if (input !== undefined && input !== null) out.push(input);
    }
    return out;
  }
  function pos(e) { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }
  function down(e) {
    const [x, y] = pos(e);
    if (opt.film) rings.push({ x, y, t: 0 });
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* a made-up pointer has nothing to capture */ }
    const f = { x, y, x0: x, y0: y, tap: null, hold: null, pan: false, woke: false };
    fingers.set(e.pointerId, f);
    if (G.waiting) { G.waiting = false; f.woke = true; return; }
    const t = hit(x, y);
    if (t && t.kind === 'hold') {
      f.hold = t.name; touched.push(t.name);
      const p = world(t, x, y), input = t.input(p[0], p[1]);
      if (info.time === 'ticks') f.fresh = true; // counted by the next step even if the finger is already up
      else if (input !== undefined && input !== null) queue.push(input);
    } else if (t) f.tap = t.name;
    else f.pan = true;
  }
  function move(e) {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    const [x, y] = pos(e), dx = x - f.x, dy = y - f.y;
    if (free() && !f.hold && !f.woke) {
      if (!f.pan && Math.hypot(x - f.x0, y - f.y0) > MOVED) { f.pan = true; f.tap = null; }
      const others = [...fingers.values()].filter((o) => o !== f && !o.hold);
      if (f.pan && others.length) {
        const o = others[0], before = Math.hypot(f.x - o.x, f.y - o.y), after = Math.hypot(x - o.x, y - o.y);
        if (before > 0) G.cam.z *= after / before;
        o.pan = true; o.tap = null;
      } else if (f.pan) { G.cam.x -= dx / now.s; G.cam.y -= dy / now.s; }
    }
    f.x = x; f.y = y;
  }
  function up(e) {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    fingers.delete(e.pointerId);
    const [x, y] = pos(e);
    if (f.hold && f.fresh) { // down and up inside one step: send it once
      const t = named(f.hold);
      if (t) { const p = world(t, f.x, f.y), input = t.input(p[0], p[1]); if (input !== undefined && input !== null) queue.push(input); }
    }
    if (!f.tap || Math.hypot(x - f.x0, y - f.y0) > MOVED) return;
    const t = hit(x, y);
    if (t && t.name === f.tap) fire(t, x, y);
  }

  // ---- time ----------------------------------------------------------------------------------
  function frame(dt) {
    G.time += dt; clock += dt;
    for (const r of rings) r.t += dt;
    rings = rings.filter((r) => r.t < 0.5);
    if (!G.waiting) {
      if (info.time === 'ticks') {
        acc += dt;
        const tick = 1 / info.rate;
        let n = 0;
        while (acc >= tick && n < 8) { step(queue.concat(held(), standIn())); queue = []; acc -= tick; n++; }
        if (acc >= tick) acc = 0; // too far behind: drop the time, never the inputs
      } else {
        if (stand && !queue.length && ++stand.wait >= 20) { stand.wait = 0; queue.push(...standIn().slice(0, 1)); }
        while (queue.length) step([queue.shift()]);
      }
    }
    sinceSave += dt; sinceSend += dt;
    if (sinceSave >= SAVE_EVERY) { sinceSave = 0; saveNow(); }
    if (sinceSend >= SEND_EVERY || (G.over && sentAt !== G.steps)) { sinceSend = 0; send(false); }
    draw();
  }

  // One of the game's own simulated players can play in place of a person: for films and checks
  let stand = null;
  function standIn() {
    if (!stand || G.over) return [];
    return JSON.parse(call('play', JSON.stringify({ player: stand.player, roll: (G.seed + G.steps) >>> 0 })));
  }

  function fail(e) {
    cancelAnimationFrame(waitFrame);
    const box = document.getElementById('kit-error');
    if (box) { box.textContent = 'This page has a problem: ' + (e && e.message ? e.message : e); box.style.display = 'block'; }
    KIT.error = String(e && e.message ? e.message : e);
  }

  async function boot() {
    try {
      if (!def) throw new Error('page/draw.js did not call KIT.game');
      canvas = document.getElementById('kit');
      ctx = canvas.getContext('2d');
      deepLayer();
      sound.load();
      waitScreen();
      await loadFiles();
      call = await loadRules();
      info = JSON.parse(call('info'));
      cancelAnimationFrame(waitFrame);
      const asked = opt.seed !== undefined || opt.scene !== undefined || opt.fresh;
      if (asked || !comeBack()) {
        newGame(opt.seed !== undefined ? +opt.seed : (Math.random() * 4294967296) >>> 0, opt.scene);
      }
      if (asked) { // so that a reload comes back to this game instead of starting it again
        const keep = ['driven', 'film', 'quiet'].filter((k) => opt[k]).join('&');
        history.replaceState(null, '', location.pathname + location.search + (keep ? '#' + keep : ''));
      }
      // The browser's own selecting, menus and zooming stay out of the way. Pointer events still arrive.
      const no = (e) => e.preventDefault();
      for (const type of ['touchstart', 'touchmove', 'touchend', 'gesturestart', 'gesturechange', 'gestureend',
        'selectstart', 'contextmenu', 'dblclick', 'dragstart']) {
        document.addEventListener(type, no, { passive: false });
      }
      document.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
      document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', '0'].includes(e.key)) e.preventDefault();
      });
      for (const type of ['pointerdown', 'pointerup', 'touchend']) document.addEventListener(type, () => sound.wake());
      canvas.addEventListener('pointerdown', down);
      canvas.addEventListener('pointermove', move);
      canvas.addEventListener('pointerup', up);
      canvas.addEventListener('pointercancel', (e) => fingers.delete(e.pointerId));
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) { saveNow(); send(true); sound.rest(); } else sound.back();
      });
      addEventListener('pagehide', () => { saveNow(); send(true); });
      resize(); fit(); draw();
      KIT.ready = true;
      if (!opt.driven) {
        let last = performance.now();
        const loop = (ts) => {
          const dt = Math.min(0.1, Math.max(0, (ts - last) / 1000));
          last = ts;
          try { if (ape) monkey(); frame(dt); } catch (e) { fail(e); throw e; }
          requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
      }
    } catch (e) { fail(e); throw e; }
  }

  // ---- for the kit command: look, touch, play at random -------------------------------------------
  function point(name, fx, fy) {
    const t = named(name);
    if (!t) return null;
    const b = canvas.getBoundingClientRect();
    return { x: b.left + t.x + t.w * (fx === undefined ? 0.5 : fx), y: b.top + t.y + t.h * (fy === undefined ? 0.5 : fy) };
  }
  function finger(type, p, id) {
    canvas.dispatchEvent(new PointerEvent(type, { pointerId: id || 1, clientX: p.x, clientY: p.y, bubbles: true }));
  }
  let ape = null;
  function roll() {
    ape.a = (ape.a + 0x6D2B79F5) | 0;
    let t = Math.imul(ape.a ^ (ape.a >>> 15), 1 | ape.a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** One frame of a player that touches things at random, and tries the ones it has not touched first. */
  function monkey() {
    if (ape.down) {
      if (--ape.down.frames > 0) {
        if (ape.down.drift) { ape.down.p.x += ape.down.drift; ape.down.p.y += ape.down.rise; finger('pointermove', ape.down.p, 9); }
        return;
      }
      finger('pointerup', ape.down.p, 9); ape.down = null; ape.wait = 1 + Math.floor(roll() * ape.gap);
      return;
    }
    if (--ape.wait > 0 || !targets.length) return;
    if (G.waiting) { finger('pointerdown', { x: W / 2, y: H / 2 }, 9); finger('pointerup', { x: W / 2, y: H / 2 }, 9); return; }
    const names = [...new Set(targets.map((t) => t.name))];
    const fresh = names.filter((n) => !ape.seen.has(n));
    const name = (fresh.length ? fresh : names)[Math.floor(roll() * (fresh.length ? fresh : names).length)];
    const t = named(name), p = point(name, 0.15 + roll() * 0.7, 0.15 + roll() * 0.7);
    ape.seen.add(name); ape.kinds.add(name.split(' ')[0]);
    finger('pointerdown', p, 9);
    ape.down = t.kind === 'hold'
      ? { p, frames: 4 + Math.floor(roll() * 40), drift: (roll() - 0.5) * 6, rise: (roll() - 0.5) * 6 }
      : { p, frames: 2, drift: 0, rise: 0 };
  }

  const KIT = window.KIT = {
    ready: false, error: '', AGAIN,
    game(d) { def = d; },
    /** One frame of time. With `driven` in the address this is the only clock. */
    frame(dt) { if (ape) monkey(); frame(dt); },
    /** Lets one of the game's simulated players play. `null` stops it. */
    stand(player) { stand = player ? { player, wait: 0 } : null; },
    /** Starts or stops random play. `gap` is the most frames between touches. */
    monkey(seed, gap) { ape = seed === null ? null : { a: seed | 0, gap: gap || 12, wait: 1, down: null, seen: new Set(), kinds: new Set() }; },
    get apeSaw() { return ape ? { names: ape.seen.size, kinds: [...ape.kinds] } : null; },
    touch(name, fx, fy) { const p = point(name, fx, fy); if (!p) return false; finger('pointerdown', p); finger('pointerup', p); return true; },
    point,
    get touched() { return touched.slice(); },
    get info() { return info; },
    get play() { return G; },
    /** The recordings of the games that came before this one, newest last. */
    get past() { return past; },
    /** Each sound the game named: its length in seconds, or why it failed. `done` once all were tried. */
    get sounds() { return sound.loaded; },
    /** Each file the game named, and how many bytes it has. */
    get files() { return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.byteLength])); },
    get loading() { return { read: got.read, of: got.of, unknown: got.unknown }; },
    tape,
    save: saveNow,
    send,
    look() {
      return { ready: KIT.ready, error: KIT.error, rules: RULES, time: info.time, rate: info.rate, scenes: info.scenes,
        players: info.players, seed: G.seed, scene: G.scene, steps: G.steps, over: G.over, waiting: G.waiting,
        measures: JSON.parse(call('measures')), cam: G.cam, ui: G.ui, screen: [W, H],
        targets: targets.map((t) => ({ name: t.name, kind: t.kind, x: Math.round(t.x), y: Math.round(t.y), w: Math.round(t.w), h: Math.round(t.h) })),
        words: words.slice() };
    },
  };
  addEventListener('load', boot);
})();
