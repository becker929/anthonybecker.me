// The screen animation, drawn on a 1280x800 canvas (the white laptop's 16:10). scene.js puts it on the laptop.
// rays.json: hubs [x, y, class, caucus], lines [hub, x, y, ...] in thousandths of the portrait square,
// and caucus [{ name, party, cls }]: each hub belongs to a caucus named after the part of the face it draws.
// class: 0 facial features, 1 hair, 2 jacket, 3 background.
//
// Model, after the Varn gif: every ray end is a member dot, every hub is a local branch of a caucus.
// A seated caucus holds its place in the portrait. One that has walked out clusters round a party square in the margin,
// and its rays fan out from that square. Blobs are density contours of the dots.
// Rays of seated branches do not move, so they are kept on a layer and only drawn again when a caucus leaves.
// CHAOS sets how much of the face is out of place on average: 0 is the still face, 1 is nobody seated.
// Every twenty seconds a quorum seats everyone and the whole face shows.
window.ArcadeWatch = function (D) {
  'use strict';
  const CHAOS = .43;
  const W = 1280, H = 800, CX = 640, CY = 350, SIDE = 680;
  const MONO = '"Courier Prime","Courier New",monospace';
  const SERIF = '"EB Garamond",Georgia,serif';
  const NARROW = '"Archivo Narrow","Arial Narrow",Arial,sans-serif';
  const PAPER = '#e8eee9', INK = '#17191c';
  const RAY = ['22,32,80', '74,48,20', '40,74,128', '90,100,105'];     // navy features, brown curls, denim, slate backdrop
  const RAY_ALPHA = .18, RAY_WIDTH = 1.5;
  const NOTES = ['↑ curls', '↑ right ear', '↓ denim collar', '↑ left ear, one earbud'];
  const MONTH = ['September 2026', 'October 2026', 'November 2026', 'December 2026', 'January 2027', 'February 2027'];

  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const ease = x => { x = clamp(x); return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
  const lerp = (a, b, m) => a + (b - a) * m;
  function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function square(ctx, x, y, s, fill) { ctx.fillStyle = fill; ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.fillRect(x - s / 2, y - s / 2, s, s); ctx.strokeRect(x - s / 2, y - s / 2, s, s); }
  function label(ctx, text, x, y, color) {
    ctx.font = '700 19px ' + NARROW; ctx.textBaseline = 'middle'; ctx.textAlign = x > CX ? 'right' : 'left';
    ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(232,238,233,.9)'; ctx.lineJoin = 'round'; const tx = x + (x > CX ? -12 : 12);
    ctx.strokeText(text, tx, y); ctx.fillStyle = color || INK; ctx.fillText(text, tx, y);
  }
  function axis(ctx, text, x, y, rot) { ctx.save(); ctx.translate(x, y); ctx.rotate(rot || 0); ctx.font = '400 15px ' + MONO; ctx.fillStyle = '#6a726d'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, 0, 0); ctx.restore(); }
  function footer(ctx, right, headline) {
    ctx.fillStyle = '#d3dbd5'; ctx.fillRect(0, 700, W, 100);
    ctx.fillStyle = INK; ctx.fillRect(0, 700, W, 3);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    ctx.font = '700 23px ' + NARROW; ctx.fillStyle = '#2244aa'; ctx.fillText('ARCADE WATCH', 24, 736);
    ctx.font = '700 20px ' + MONO; ctx.fillStyle = '#4c5650'; ctx.textAlign = 'right'; ctx.fillText(right, W - 24, 736);
    ctx.font = '500 25px ' + SERIF; ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.fillText(headline, 24, 776);
  }

  const N = D.lines.length / 3, hubs = D.hubs, NH = hubs.length, NF = D.caucus.length, CLS = D.caucus.map(c => c.cls), r = rng(1905);
  const gauss = () => (r() + r() + r() - 1.5) * 2;
  const scene = v => (v / 1000 - .5) * SIDE;                         // portrait thousandths -> scene units, origin at screen centre

  // ----- parties and caucuses -----
  const PARTY = [
    { name: 'Curl Bloc', col: '#3d8b3d' }, { name: 'Glasses Union', col: '#2244aa' }, { name: 'Eye League', col: '#3b6fd0' },
    { name: 'Mouth Party', col: '#4f9fa8' }, { name: 'Denim Party', col: '#d44a3a' }
  ];
  const NP = PARTY.length;
  const partyOf = D.caucus.map(c => c.party), name = D.caucus.map(c => c.name + ' caucus');
  const voters = D.caucus.map((c, f) => f);                         // every caucus takes part, the Independents (the backdrop) too: they have no party, so they borrow a corner

  // ----- geometry: where each branch and member sits in the portrait, and each member's offset inside its caucus's cluster -----
  const hStag = new Float32Array(NH), hPhase = new Float32Array(NH), hEx = new Float32Array(NH), hEy = new Float32Array(NH), bx = new Float32Array(NH), by = new Float32Array(NH);
  hubs.forEach((h, i) => { hStag[i] = r(); hPhase[i] = r() * 6.283; hEx[i] = scene(h[0]); hEy[i] = scene(h[1]); bx[i] = gauss() * 34; by[i] = gauss() * 30; });
  const mRx = new Float32Array(N), mRy = new Float32Array(N), mEx = new Float32Array(N), mEy = new Float32Array(N), mStag = new Float32Array(N);
  for (let i = 0; i < N; i++) { const hi = D.lines[i * 3]; mRx[i] = bx[hi] + gauss() * 15; mRy[i] = by[hi] + gauss() * 15; mEx[i] = scene(D.lines[i * 3 + 1]); mEy[i] = scene(D.lines[i * 3 + 2]); mStag[i] = r(); }
  const buckets = {};                                                 // class x 10 shades: one stroke each, so overlaps still build tone
  for (let i = 0; i < N; i++) { const key = hubs[D.lines[i * 3]][2] + '_' + (i % 10); (buckets[key] = buckets[key] || []).push(i); }
  const bucketOf = new Uint8Array(N), linesOfHub = Array.from({ length: NH }, () => []);
  for (let i = 0; i < N; i++) { bucketOf[i] = i % 10; linesOfHub[D.lines[i * 3]].push(i); }
  const members = Array.from({ length: NF }, () => []); for (let i = 0; i < N; i += 5) members[hubs[D.lines[i * 3]][3]].push(i);

  // ----- blobs: a density field per caucus on an 8px grid, filled softly and outlined at one level -----
  const CELL = 8, GW = W / CELL, GH = 88, KR = 6, field = new Float32Array(GW * GH);
  const kern = new Float32Array((2 * KR + 1) * (2 * KR + 1)); for (let y = -KR; y <= KR; y++) for (let x = -KR; x <= KR; x++) kern[(y + KR) * (2 * KR + 1) + x + KR] = Math.exp(-(x * x + y * y) / (2 * 2.5 * 2.5));
  const tmp = document.createElement('canvas'); tmp.width = GW; tmp.height = GH; const tctx = tmp.getContext('2d'), img = tctx.createImageData(GW, GH);
  const BLOB = [
    { fill: [140, 190, 215], a: .5, stroke: '47,79,181', w: 1.6, dash: false }, { fill: [150, 150, 156], a: .5, stroke: '47,79,181', w: 2.2, dash: false },
    { fill: [240, 170, 170], a: .5, stroke: '110,115,115', w: 1.4, dash: true }, { fill: [150, 158, 152], a: .45, stroke: '110,115,115', w: 1.4, dash: true }
  ];
  const DOT = [['#2f4fb5', 1.9], ['#e9a23b', 3], ['#6f8f86', 2], ['#7b8480', 2]];
  const LEVEL = .55, GXY = new Int16Array(2 * Math.max.apply(null, members.map(m => m.length)));
  const PX = new Float32Array(N), PY = new Float32Array(N), HX = new Float32Array(NH), HY = new Float32Array(NH);
  const hubCount = new Array(NF).fill(0); hubs.forEach(hb => { hubCount[hb[3]]++; });
  // ----- the layer of settled rays, in portrait coordinates -----
  const LAYER = SIDE + 60, layer = document.createElement('canvas'), lctx = layer.getContext('2d'), inLayer = new Uint8Array(NH); let layerScale = 0;
  function strokeRays(c2, lineIdx, x0, y0, x1, y1, hx, hy) {             // lineIdx: lines to draw, grouped into class x shade passes
    const groups = {}; for (const i of lineIdx) { const key = hubs[D.lines[i * 3]][2] * 10 + bucketOf[i]; (groups[key] = groups[key] || []).push(i); }
    for (const key in groups) {
      c2.strokeStyle = 'rgba(' + RAY[(key / 10) | 0] + ',' + RAY_ALPHA + ')'; c2.beginPath();
      for (const i of groups[key]) { const hi = D.lines[i * 3]; c2.moveTo(hx[hi] - x0, hy[hi] - y0); c2.lineTo(x1[i] - x0, y1[i] - y0); }
      c2.stroke();
    }
  }
  function updateLayer(gh, scale) {
    let rebuild = scale !== layerScale; const fresh = [];
    for (let i = 0; i < NH; i++) { const want = gh[i] >= 1; if (inLayer[i] && !want) rebuild = true; else if (want && !inLayer[i]) fresh.push(i); }
    if (!rebuild && !fresh.length) return;
    if (rebuild) { layerScale = scale; layer.width = layer.height = Math.round(LAYER * scale); fresh.length = 0; for (let i = 0; i < NH; i++) { inLayer[i] = 0; if (gh[i] >= 1) fresh.push(i); } }
    lctx.setTransform(layerScale, 0, 0, layerScale, 0, 0); lctx.lineWidth = RAY_WIDTH;
    const idx = []; for (const hbi of fresh) { inLayer[hbi] = 1; for (const i of linesOfHub[hbi]) idx.push(i); }
    strokeRays(lctx, idx, -LAYER / 2, -LAYER / 2, mEx, mEy, hEx, hEy);
  }
  const prog = (g, st) => ease(clamp(g * 1.35 - st * .35));           // a branch's progress, staggered so a caucus streams in

  // S: { gh: seatedness per branch 0..1, g: the same averaged per caucus, home / lump: where each caucus's branches and members
  //      sit when away, sq: party square positions, hot: caucuses in the news, labels, roll, time, fade, month, pc, headline }
  function draw(ctx, S) {
    const c = Math.cos(S.roll), s = Math.sin(S.roll);
    for (let i = 0; i < NH; i++) {
      const p = S.home[hubs[i][3]], e = prog(S.gh[i], hStag[i]), x = lerp(p[0], hEx[i], e), y = lerp(p[1], hEy[i], e);
      HX[i] = CX + x * c - y * s; HY[i] = CY + x * s + y * c;
    }
    for (let i = 0; i < N; i++) {
      const hi = D.lines[i * 3], l = S.lump[hubs[hi][3]], e = prog(S.gh[hi], hStag[hi] * .7 + mStag[i] * .3), wob = (1 - e) * 6;
      const x = lerp(l[0] + mRx[i] + wob * Math.sin(S.time * 1.1 + hPhase[hi]), mEx[i], e), y = lerp(l[1] + mRy[i] + wob * Math.cos(S.time * .9 + hPhase[hi]), mEy[i], e);
      PX[i] = CX + x * c - y * s; PY[i] = CY + x * s + y * c;
    }
    ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, 700); ctx.clip();
    const outlines = [], tags = [];
    for (let f = 0; f < NF; f++) {
      // A seated caucus has no blob: the parts of the face that are in place look finished, and cost nothing to draw.
      const hot = S.hot[f], seated = ease(S.g[f]); if (!hot && S.g[f] > .985) continue;
      const quiet = hot ? 1 : lerp(1, .1, seated), mem = members[f];
      // work only inside the box of grid cells this caucus can touch
      let x0 = GW, y0 = GH, x1 = -1, y1 = -1, sx = 0, sy = 0;
      for (let k = 0; k < mem.length; k++) { const i = mem[k]; sx += PX[i]; sy += PY[i]; const gx = Math.round(PX[i] / CELL), gy = Math.round(PY[i] / CELL); GXY[k * 2] = gx; GXY[k * 2 + 1] = gy; if (gx < x0) x0 = gx; if (gx > x1) x1 = gx; if (gy < y0) y0 = gy; if (gy > y1) y1 = gy; }
      x0 = Math.max(0, x0 - KR - 1); y0 = Math.max(0, y0 - KR - 1); x1 = Math.min(GW - 1, x1 + KR + 1); y1 = Math.min(GH - 1, y1 + KR + 1); if (x1 <= x0 || y1 <= y0) continue;
      for (let y = y0; y <= y1; y++) field.fill(0, y * GW + x0, y * GW + x1 + 1);
      for (let k = 0; k < mem.length; k++) {
        const gx = GXY[k * 2], gy = GXY[k * 2 + 1]; if (gx < -KR || gy < -KR || gx >= GW + KR || gy >= GH + KR) continue;
        for (let dy = -KR; dy <= KR; dy++) { const y = gy + dy; if (y < 0 || y >= GH) continue; for (let dx = -KR; dx <= KR; dx++) { const x = gx + dx; if (x >= 0 && x < GW) field[y * GW + x] += kern[(dy + KR) * (2 * KR + 1) + dx + KR]; } }
      }
      const st = BLOB[CLS[f]], col = hot ? [236, 214, 120] : st.fill, d = img.data, bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const j = y * GW + x, a = clamp((field[j] - .3) / .4) * st.a * quiet; d[j * 4] = col[0]; d[j * 4 + 1] = col[1]; d[j * 4 + 2] = col[2]; d[j * 4 + 3] = a * 255; }
      tctx.putImageData(img, 0, 0, x0, y0, bw, bh); ctx.drawImage(tmp, x0, y0, bw, bh, x0 * CELL, y0 * CELL, bw * CELL, bh * CELL);
      const path = new Path2D();                                      // marching squares at one level; dashed styles skip alternate cells
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const a = field[y * GW + x], b = field[y * GW + x + 1], cc = field[(y + 1) * GW + x + 1], dd = field[(y + 1) * GW + x];
        const code = (a > LEVEL) | (b > LEVEL) << 1 | (cc > LEVEL) << 2 | (dd > LEVEL) << 3; if (code === 0 || code === 15) continue;
        if (st.dash && !hot && (x + y) % 2) continue;
        const pts = [];
        if ((a > LEVEL) !== (b > LEVEL)) pts.push(x + (LEVEL - a) / (b - a), y);
        if ((b > LEVEL) !== (cc > LEVEL)) pts.push(x + 1, y + (LEVEL - b) / (cc - b));
        if ((dd > LEVEL) !== (cc > LEVEL)) pts.push(x + (LEVEL - dd) / (cc - dd), y + 1);
        if ((a > LEVEL) !== (dd > LEVEL)) pts.push(x, y + (LEVEL - a) / (dd - a));
        for (let k = 0; k + 3 < pts.length; k += 4) { path.moveTo((pts[k] + .5) * CELL, (pts[k + 1] + .5) * CELL); path.lineTo((pts[k + 2] + .5) * CELL, (pts[k + 3] + .5) * CELL); }
      }
      if (S.labels.indexOf(f) >= 0) tags.push([name[f], sx / mem.length, sy / mem.length]);
      outlines.push([path, hot ? 'rgba(214,170,30,1)' : 'rgba(' + st.stroke + ',' + lerp(.95, .14, seated) + ')', hot ? 3 : st.w]);
    }
    // settled rays come from the layer, turned with the plot; only rays still on the move are drawn fresh
    updateLayer(S.gh, ctx.getTransform().a);
    ctx.save(); ctx.translate(CX, CY); ctx.rotate(S.roll); ctx.drawImage(layer, -LAYER / 2, -LAYER / 2, LAYER, LAYER); ctx.restore();
    ctx.lineWidth = RAY_WIDTH;
    for (const key in buckets) {
      ctx.strokeStyle = 'rgba(' + RAY[+key[0]] + ',' + RAY_ALPHA + ')'; ctx.beginPath();
      for (const i of buckets[key]) { const hi = D.lines[i * 3]; if (inLayer[hi]) continue; ctx.moveTo(HX[hi], HY[hi]); ctx.lineTo(PX[i], PY[i]); }
      ctx.stroke();
    }
    ctx.lineCap = 'round'; for (const o of outlines) { ctx.strokeStyle = o[1]; ctx.lineWidth = o[2]; ctx.stroke(o[0]); } ctx.lineCap = 'butt';
    for (let f = 0; f < NF; f++) {                                    // member dots, bright while their caucus is away
      const d = DOT[CLS[f]]; ctx.globalAlpha = lerp(1, .28, ease(S.g[f]));
      ctx.beginPath(); for (const i of members[f]) { ctx.moveTo(PX[i] + d[1], PY[i]); ctx.arc(PX[i], PY[i], d[1], 0, 6.3); }
      ctx.fillStyle = d[0]; ctx.fill(); if (CLS[f] === 1) { ctx.lineWidth = .8; ctx.strokeStyle = 'rgba(70,45,5,.85)'; ctx.stroke(); }
    }
    ctx.globalAlpha = 1 - S.fade;
    PARTY.forEach((p, pi) => { const x = S.sq[pi][0], y = S.sq[pi][1], sx = CX + x * c - y * s, sy = CY + x * s + y * c; square(ctx, sx, sy, 13, p.col); label(ctx, p.name, sx, sy - 1, pi === 1 ? '#2244aa' : INK); });
    for (const t of tags) { ctx.font = '700 16px ' + NARROW; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(255,250,225,.92)'; ctx.strokeText(t[0], t[1], t[2]); ctx.fillStyle = '#6b4a05'; ctx.fillText(t[0], t[1], t[2]); }
    ctx.globalAlpha = 1; ctx.restore();
    const q = ((Math.round(S.roll / (Math.PI / 2)) % 4) + 4) % 4, note = i => NOTES[(i - q + 4) % 4];
    axis(ctx, note(0), 640, 16); axis(ctx, note(1), W - 26, 350, Math.PI / 2); axis(ctx, note(2), 1060, 680); axis(ctx, note(3), 26, 350, -Math.PI / 2);
    footer(ctx, S.month + ' · ' + S.pc, S.headline);
  }

  // ----- the run: every twenty seconds is one sitting. It opens with the face scattered; upsets come two or three times a second
  //       while more and more caucuses settle; then a quorum seats everyone and the whole face holds for a few seconds -----
  function run() {
    const R = Math.random, pick = n => (R() * n) | 0, TAU = Math.PI * 2, CYCLE = 20, GATHER = 15.6;
    // what CHAOS means in practice: how many caucuses are away on average, how many may be split, how far the plot leans, how fast news breaks
    // Each sitting runs from scattered to whole: it opens with nearly everyone out, and the number allowed out falls as the quorum nears.
    const SCATTER = .88, awayTarget = () => Math.round(voters.length * lerp(SCATTER, CHAOS * .45, clamp((w.t % CYCLE) / GATHER))), maxAway = () => awayTarget() + 2, scatterAll = () => voters.slice().sort((a, b) => (last[a] + R() * 8) - (last[b] + R() * 8)).slice(0, Math.round(voters.length * SCATTER));
    const MAX_SPLIT = Math.round(14 * CHAOS), SPLIT_SHARE = .3 + .5 * CHAOS, LEAN = .2 + 1.4 * CHAOS, PAUSE = .55 - .5 * CHAOS;
    const margin = () => { const side = R() < .5 ? -1 : 1; return [side * (360 + R() * 200), (R() * 2 - 1) * 250]; };   // party squares live beside the face, crowding its edges
    const newOff = () => { const a = R() * TAU, d = 30 + R() * 95; return [Math.cos(a) * d, Math.sin(a) * d]; };
    const w = { t: 0, next: 1, month: 0, head: 'Loudest right now: the Fringe caucus of the Curl Bloc. It wants everything above the brow.', roll: 0, rollT: 0, fade: 0, shown: false,
      hotUntil: new Array(NF).fill(0), gh: new Float32Array(NH).fill(1), gT: new Float32Array(NH).fill(1), fT: new Array(NF).fill(1), rebel: new Uint8Array(NH), party: partyOf.slice(),
      sq: [[-470, -190], [480, -200], [-500, 60], [490, 40], [-440, 240]], off: D.caucus.map(newOff) };
    w.sqT = w.sq.map(p => p.slice()); w.lump = D.caucus.map((c, f) => { const s = w.sq[Math.min(c.party, NP - 1)]; return [s[0] + w.off[f][0], s[1] + w.off[f][1]]; });
    // Whose turn: the longer a caucus has sat still, the likelier it is picked next, so over a cycle nearly every part of the face moves.
    const last = new Float32Array(NF); for (let f = 0; f < NF; f++) last[f] = -R() * 12;
    const turn = arr => { let sum = 0; const wt = arr.map(f => { const v = Math.pow(w.t - last[f] + .3, 1.6); sum += v; return v; }); let x = R() * sum; for (let i = 0; i < arr.length; i++) { x -= wt[i]; if (x <= 0) return arr[i]; } return arr[arr.length - 1]; };
    const corner = f => partyOf[f] < NP ? partyOf[f] : pick(NP);
    const retarget = () => { for (let i = 0; i < NH; i++) w.gT[i] = w.fT[hubs[i][3]] ^ w.rebel[i]; };
    const list = names => names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0];
    const away = () => voters.filter(f => !w.fT[f]), seated = () => voters.filter(f => w.fT[f]);
    const isSplit = f => { for (let i = 0; i < NH; i++) if (hubs[i][3] === f && w.rebel[i]) return true; return false; };
    const heal = f => { for (let i = 0; i < NH; i++) if (hubs[i][3] === f) w.rebel[i] = 0; last[f] = w.t; };
    const walkOut = (f, p) => { w.fT[f] = 0; heal(f); w.party[f] = p; w.off[f] = newOff(); last[f] = w.t; };
    function event() {
      const k = R(), out = away(), inn = seated(); let hot = [];
      const comeBack = () => { const f = turn(out); w.fT[f] = 1; last[f] = w.t; hot = [f]; w.head = 'The ' + name[f] + ' takes its seats again.'; };
      const over = out.length - awayTarget();
      if (over > 0 && R() < .8) {                                     // the sitting is filling up: one or two caucuses that are out come in
        const back = []; for (let j = 0; j < (over > 3 ? 2 : 1); j++) { const f = turn(out.filter(x => back.indexOf(x) < 0)); w.fT[f] = 1; last[f] = w.t; back.push(f); }
        hot = back; w.head = 'The ' + list(back.map(f => name[f])) + (back.length > 1 ? ' take their seats again.' : ' takes its seats again.');
      } else if (k < .34) {
        if (out.length && (out.length >= maxAway() || R() < (out.length > awayTarget() ? .8 : .2))) comeBack();
        else if (inn.length) { const f = turn(inn); walkOut(f, corner(f)); hot = [f]; w.head = 'The ' + name[f] + ' walks out.'; }
      } else if (k < .52) {                                           // a defection: across the whole plot to another party's corner
        const f = out.length && R() < .6 ? turn(out) : out.length < maxAway() && inn.length ? turn(inn) : turn(out);
        const p = (w.party[f] + 1 + pick(NP - 1)) % NP; walkOut(f, p); hot = [f]; w.head = 'The ' + name[f] + ' defects to the ' + PARTY[p].name + '.';
      } else if (k < .64) {                                           // a schism: two or three caucuses of one party cross the floor together
        const p = pick(NP), q = (p + 1 + pick(NP - 1)) % NP, group = inn.filter(f => partyOf[f] === p).sort(() => R() - .5).slice(0, 2 + pick(2));
        if (group.length < 2 || out.length + group.length > maxAway() + 1) { if (out.length) comeBack(); }
        else { group.forEach(f => walkOut(f, q)); hot = group; w.head = 'Schism in the ' + PARTY[p].name + ': the ' + list(group.map(f => D.caucus[f].name)) + ' go over to the ' + PARTY[q].name + '.'; }
      } else if (k < .72) { const p = pick(NP); w.sqT[p] = margin(); w.head = 'The ' + PARTY[p].name + ' moves its headquarters overnight.'; }
      else if (k < .86) {                                             // a split: some branches of a seated caucus leave, the rest hold the line
        const splitNow = inn.filter(isSplit);
        if (splitNow.length && (splitNow.length >= MAX_SPLIT || R() < (splitNow.length > 3 ? .6 : .35))) { const f = turn(splitNow); heal(f); hot = [f]; w.head = 'The ' + name[f] + ' reunites.'; }
        else if (inn.length) { const f = turn(inn); for (let i = 0; i < NH; i++) if (hubs[i][3] === f && R() < SPLIT_SHARE) w.rebel[i] = 1; last[f] = w.t; hot = [f]; w.head = 'The ' + name[f] + ' splits. Some branches walk; the rest hold the line.'; }
      } else if (k < .94) {                                           // a wildcat: single branches all over the face get up, whatever their caucus says
        const idle = []; for (let i = 0; i < NH; i++) if (w.fT[hubs[i][3]] && !w.rebel[i]) idle.push(i);
        const n = Math.min(idle.length, 8 + pick(8)); idle.sort((a, b) => (last[hubs[a][3]] + R() * 5) - (last[hubs[b][3]] + R() * 5));
        for (let j = 0; j < n; j++) { w.rebel[idle[j]] = 1; last[hubs[idle[j]][3]] = w.t - 2; }
        w.head = 'Wildcat walkout: ' + n + ' branches leave their seats without telling their caucus.';
      } else { w.rollT = (R() * 2 - 1) * LEAN; w.head = 'The whole plot is re-fitted. It leans, then rights itself.'; }
      hot.forEach(f => { w.hotUntil[f] = w.t + 1.4; });               // caucuses in the news get the yellow outline and a name tag
      retarget(); w.month++;
    }
    w.step = dt => {
      w.t += dt; const ph = w.t % CYCLE;
      if (ph < GATHER) {
        if (w.shown) {
          w.shown = false; scatterAll().forEach(f => walkOut(f, R() < .6 ? corner(f) : pick(NP)));   // the congress adjourns and the face flies apart
          retarget(); w.rollT = (R() * 2 - 1) * LEAN * .7; w.next = w.t + .9; w.head = 'The congress adjourns. Nearly the whole hall is out of the door before the coffee.';
        }
        if (w.t > w.next) { event(); w.next = w.t + PAUSE + R() * .5; }
        w.rollT *= 1 - Math.min(1, dt * .22);
      } else if (!w.shown) {                                          // a quorum: the few who are out come back
        w.shown = true; w.fT.fill(1); w.rebel.fill(0); retarget(); w.rollT = 0; w.head = 'A quorum at last. Everyone still outside takes a seat.';
      }
      const whole = ph > GATHER + 1.7; if (whole) w.head = 'Realignment complete. Arcade carries the congress, ' + N.toLocaleString('en-US') + ' rays to nil.';
      w.fade = clamp(w.fade + (whole ? 1 : -1) * dt / .8);
      const q = Math.min(1, dt * 2);
      for (let i = 0; i < NH; i++) w.gh[i] = clamp(w.gh[i] + Math.sign(w.gT[i] - w.gh[i]) * dt / 1.0);
      w.roll += (w.rollT - w.roll) * Math.min(1, dt * 1.6);
      for (let p = 0; p < NP; p++) { w.sq[p][0] += (w.sqT[p][0] - w.sq[p][0]) * q; w.sq[p][1] += (w.sqT[p][1] - w.sq[p][1]) * q; }
      for (let f = 0; f < NF; f++) { const s = w.sq[Math.min(w.party[f], NP - 1)]; w.lump[f][0] += (s[0] + w.off[f][0] - w.lump[f][0]) * q; w.lump[f][1] += (s[1] + w.off[f][1] - w.lump[f][1]) * q; }
    };
    w.settle = () => { w.fT.fill(1); w.rebel.fill(0); w.gh.fill(1); w.gT.fill(1); w.fade = 1; w.roll = w.rollT = 0; w.shown = true; w.head = 'Realignment complete. Arcade carries the congress, ' + N.toLocaleString('en-US') + ' rays to nil.'; };
    w.state = () => {
      const g = new Array(NF).fill(0); for (let i = 0; i < NH; i++) g[hubs[i][3]] += w.gh[i];
      const whole = w.fade > .5;
      return { gh: w.gh, g: g.map((v, f) => v / hubCount[f]), hot: w.hotUntil.map(v => v > w.t), labels: w.hotUntil.map((v, f) => v > w.t ? f : -1).filter(f => f >= 0).slice(0, 5),
        home: w.party.map(p => w.sq[Math.min(p, NP - 1)]), lump: w.lump, sq: w.sq, roll: w.roll, time: w.t, fade: ease(w.fade),
        month: whole ? MONTH[5] : MONTH[w.month % 5], pc: whole ? 'PC1 62% / PC2 17%' : 'PC1 ' + (56 + w.month * 7 % 11) + '% / PC2 ' + (14 + w.month * 5 % 8) + '%', headline: w.head };
    };
    scatterAll().forEach(f => walkOut(f, corner(f)));               // open scattered: the face comes together later
    retarget(); for (let i = 0; i < NH; i++) w.gh[i] = w.gT[i];
    return w;
  }
  return { draw: draw, run: run, W: W, H: H };
};
