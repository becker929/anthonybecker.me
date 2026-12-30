// The desk scene: the white laptop on a yellow desk, under a wall shelf with books, a plant and a few objects.
// Turn far enough and the room goes on: a party past the left edge of the picture, a library past the right (see buildSides).
// The laptop's display is a canvas texture that app.js redraws every frame. Units are roughly centimetres.
//
// The look:
//  - a small procedural room baked into an environment map gives ambient light and reflections
//  - a low sun comes through an unseen window on the left; its frame and bars cast their shadow across the wall and desk
//  - the screen throws a cool glow on the keys
//  - after the main render: ambient occlusion in the creases, a little bloom, anti-aliasing, then a film grade (curve, vignette, grain)
// Cost control: nothing in the room moves, so sun shadows are drawn once and object matrices are frozen. The screen picture
// is redrawn 30 times a second, and the room is re-rendered only when that picture or the camera has changed.
// Ambient occlusion is worked out at half resolution. If frames still run slow the scene drops quality by itself (see `tiers`).
(function () {
  'use strict';
  const h = React.createElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SERIF = '"EB Garamond",Georgia,serif', SANS = '"Archivo Narrow","Arial Narrow",Arial,sans-serif';
  const TURN = .7, PAN = .52, SHOW = .15;                             // the furthest turn, how far it looks along the wall, and how much of the picture's width the far sides reach into even then
  const SHELF_Y = 30.8, SHELF_Z = -38.5;                              // top surface of the shelf, and its middle front to back
  const SUN_TARGET = [6, 14, -18], SUN_DIR = new THREE.Vector3(-64, 60, 66).normalize();

  // Camera views: where it looks, and from which angle and distance.
  const VIEWS = {
    desk: { label: 'Desk', target: [8, 22, -14], az: .1, el: .1, dist: 134, width: 60 },
    screen: { label: 'Screen', target: [0, 12, -10], az: 0, el: .06, dist: 52, width: 37 },
    shelf: { label: 'Shelf', target: [9, 41, -38], az: .06, el: .03, dist: 75, width: 46 }
  };
  // Books standing on the shelf, left to right: [title, thickness, height, cover colour, ink colour].
  const BOOKS = [
    ['The Arcades Project', 5.2, 22, '#7a2e22', '#f0dfb8'],
    ['The Origin of German Tragic Drama', 2.2, 20, '#2f4a45', '#f0dfb8'],
    ['Illuminations', 2.6, 21, '#d2a93e', '#2a2118'],
    ['Berlin Childhood around 1900', 1.7, 19, '#34496f', '#f0dfb8'],
    ['One-Way Street', 1.5, 18.5, '#aeb8a9', '#23201c'],
    ['The Work of Art in the Age of Mechanical Reproduction', .8, 18, '#e4decd', '#23201c']
  ];
  // Keyboard rows, back to front: row depth, then [width, legend] per key.
  const one = s => s.split(' ').map(k => [1, k]);
  const KEYS = [
    [.8, one('esc F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12 ⏏')],
    [1.55, one('` 1 2 3 4 5 6 7 8 9 0 - =').concat([[1.5, 'delete']])],
    [1.55, [[1.5, 'tab']].concat(one('Q W E R T Y U I O P [ ] \\'))],
    [1.55, [[1.8, 'caps']].concat(one("A S D F G H J K L ; '"), [[1.8, 'return']])],
    [1.55, [[2.35, 'shift']].concat(one('Z X C V B N M , . /'), [[2.35, 'shift']])],
    [1.55, [[1, 'fn'], [1, 'ctrl'], [1, 'alt'], [1.3, 'cmd'], [5.4, ''], [1.3, 'cmd'], [1, 'alt'], [1, '◀'], [1, '▲▼'], [1, '▶']]]
  ];
  const KB = { w: 27.4, gap: .3 }; KB.d = KEYS.reduce((a, r) => a + r[0], 0) + KB.gap * (KEYS.length - 1);
  function keyRects() {                                               // [x, z, width, depth, legend], origin at the keyboard's back-left corner
    const out = []; let z = 0;
    KEYS.forEach(row => { const sum = row[1].reduce((a, k) => a + k[0], 0), unit = (KB.w - KB.gap * (row[1].length - 1)) / sum; let x = 0; row[1].forEach(k => { out.push([x, z, k[0] * unit, row[0], k[1]]); x += k[0] * unit + KB.gap; }); z += row[0] + KB.gap; });
    return out;
  }

  // ---------- small helpers ----------
  const std = (color, roughness, extra) => new THREE.MeshStandardMaterial(Object.assign({ color: color, roughness: roughness === undefined ? .7 : roughness }, extra || {}));
  const phys = (color, roughness, extra) => new THREE.MeshPhysicalMaterial(Object.assign({ color: color, roughness: roughness }, extra || {}));
  function mesh(geo, mat, x, y, z, parent, shadow) { const m = new THREE.Mesh(geo, mat); m.position.set(x || 0, y || 0, z || 0); if (shadow !== false) m.castShadow = m.receiveShadow = true; if (parent) parent.add(m); return m; }
  function roundedRect(w, hgt, rad) {
    const s = new THREE.Shape(), x = -w / 2, y = -hgt / 2;
    s.moveTo(x + rad, y); s.lineTo(x + w - rad, y); s.absarc(x + w - rad, y + rad, rad, -Math.PI / 2, 0);
    s.lineTo(x + w, y + hgt - rad); s.absarc(x + w - rad, y + hgt - rad, rad, 0, Math.PI / 2);
    s.lineTo(x + rad, y + hgt); s.absarc(x + rad, y + hgt - rad, rad, Math.PI / 2, Math.PI);
    s.lineTo(x, y + rad); s.absarc(x + rad, y + rad, rad, Math.PI, Math.PI * 1.5);
    return s;
  }
  function slab(w, hgt, depth, rad, bev) {                            // a rounded slab lying flat: w wide (x), depth deep (z), hgt tall (y)
    const g = new THREE.ExtrudeGeometry(roundedRect(w, depth, rad), { depth: hgt - 2 * bev, bevelEnabled: true, bevelSize: bev, bevelThickness: bev, bevelSegments: 3, curveSegments: 8 });
    g.rotateX(-Math.PI / 2); g.translate(0, bev, 0); return g;
  }
  function canvasTexture(w, hgt, paint, linear) {
    const c = document.createElement('canvas'); c.width = w; c.height = hgt; paint(c.getContext('2d'), w, hgt);
    const t = new THREE.CanvasTexture(c); if (!linear) t.encoding = THREE.sRGBEncoding; t.anisotropy = 8; return t;
  }
  function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function noiseTexture(size, lo, hi, seed, repeatX, repeatY, blur) {  // grey grain, for bump and roughness
    const t = canvasTexture(size, size, (ctx, w) => {
      const r = rng(seed), id = ctx.createImageData(w, w);
      for (let i = 0; i < w * w; i++) { const v = lo + r() * (hi - lo); id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255; }
      ctx.putImageData(id, 0, 0); if (blur) { ctx.filter = 'blur(' + blur + 'px)'; ctx.drawImage(ctx.canvas, 0, 0); ctx.filter = 'none'; }
    }, true);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeatX, repeatY); return t;
  }

  // ---------- textures ----------
  function legendTexture(rects) {
    const k = 2048 / KB.w;
    return canvasTexture(2048, Math.round(KB.d * k), ctx => {
      ctx.fillStyle = '#8b8d88'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      rects.forEach(q => { const s = q[4]; if (!s) return; ctx.font = '600 ' + (s.length > 2 ? 22 : q[3] < 1 ? 24 : 42) + 'px ' + SANS; ctx.fillText(s, (q[0] + q[2] / 2) * k, (q[1] + q[3] / 2) * k + 2); });
    });
  }
  function fitText(ctx, text, maxW, size, weight) { do { ctx.font = weight + ' ' + size + 'px ' + SERIF; size -= 1; } while (ctx.measureText(text).width > maxW && size > 12); }
  function spineTexture(title, thick, cover, ink) {                   // upright spine, text reading top to bottom, with bands like a cloth binding
    const w = Math.max(48, Math.round(thick * 64));
    return canvasTexture(w, 1280, (ctx, cw, ch) => {
      ctx.fillStyle = cover; ctx.fillRect(0, 0, cw, ch);
      const g = ctx.createLinearGradient(0, 0, cw, 0); g.addColorStop(0, 'rgba(0,0,0,.28)'); g.addColorStop(.18, 'rgba(0,0,0,0)'); g.addColorStop(.82, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.28)'); ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch);   // the spine curves away at its edges
      ctx.fillStyle = ink; [70, 86, ch - 90, ch - 74].forEach(y => ctx.fillRect(0, y, cw, y === 70 || y === ch - 74 ? 5 : 2));
      ctx.translate(cw / 2, ch / 2); ctx.rotate(Math.PI / 2); ctx.textBaseline = 'middle';
      ctx.textAlign = 'left'; fitText(ctx, 'BENJAMIN', 150, Math.min(34, cw * .5), '700'); ctx.fillText('BENJAMIN', -ch / 2 + 112, 1);
      ctx.fillRect(-ch / 2 + 280, -cw * .28, 2, cw * .56);
      ctx.textAlign = 'center'; fitText(ctx, title, ch - 520, Math.min(78, cw * .62), '700'); ctx.fillText(title, 70, 1);
    });
  }
  function pageTexture() { const t = canvasTexture(64, 256, (ctx, w, hgt) => { const r = rng(3); ctx.fillStyle = '#efe5cc'; ctx.fillRect(0, 0, w, hgt); for (let x = 0; x < w; x++) { ctx.fillStyle = 'rgba(120,95,50,' + (.04 + r() * .2) + ')'; ctx.fillRect(x, 0, 1, hgt); } }); return t; }
  // Photographed surfaces (tex/*.jpg, made with an image model, loaded before the scene is built). Each tile is mirrored as it
  // repeats, so its edges always meet. If a picture did not load, the painted texture given as `spare` stands in.
  const PHOTOS = {};
  function photo(name, rx, ry, spare, linear) {
    const img = PHOTOS[name]; if (!img) return spare ? spare() : null;
    const t = new THREE.Texture(img); t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 8; if (!linear) t.encoding = THREE.sRGBEncoding; t.needsUpdate = true; return t;   // `linear` also suits colours meant to match this file's plain hex colours, which are used as they are
  }
  function woodTexture() {
    return canvasTexture(1024, 256, (ctx, w, hgt) => {
      const r = rng(7), g = ctx.createLinearGradient(0, 0, 0, hgt); g.addColorStop(0, '#a87644'); g.addColorStop(.5, '#96673a'); g.addColorStop(1, '#a5733f'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, hgt);
      for (let i = 0; i < 260; i++) { ctx.strokeStyle = 'rgba(' + (r() < .55 ? '58,34,14' : '205,160,105') + ',' + (.04 + r() * .14) + ')'; ctx.lineWidth = .6 + r() * 2.2; const y = r() * hgt, b = r() * 14 - 7; ctx.beginPath(); ctx.moveTo(0, y); ctx.bezierCurveTo(w * .3, y + b, w * .6, y - b, w, y + r() * 8 - 4); ctx.stroke(); }
      for (let i = 0; i < 3; i++) { const x = r() * w, y = r() * hgt; for (let k = 6; k > 0; k--) { ctx.strokeStyle = 'rgba(50,28,10,' + (.05 + .03 * k) + ')'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.ellipse(x, y, k * 5, k * 2.2, 0, 0, 6.3); ctx.stroke(); } }
    });
  }
  function leafTexture() {
    return canvasTexture(128, 256, (ctx, w, hgt) => {
      const g = ctx.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#9fbf9a'); g.addColorStop(.5, '#ffffff'); g.addColorStop(1, '#a6c4a0'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, hgt);
      ctx.strokeStyle = 'rgba(235,250,215,.9)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, hgt); ctx.stroke();
      ctx.strokeStyle = 'rgba(70,110,60,.35)'; ctx.lineWidth = 1.5; for (let y = 20; y < hgt; y += 22) { ctx.beginPath(); ctx.moveTo(w / 2, y); ctx.quadraticCurveTo(w * .25, y - 16, 4, y - 34); ctx.moveTo(w / 2, y); ctx.quadraticCurveTo(w * .75, y - 16, w - 4, y - 34); ctx.stroke(); }
    });
  }
  function printTexture() {                                           // a small framed party plot: blobs, dots and rays
    return canvasTexture(540, 720, (ctx, w, hgt) => {
      const r = rng(1905); ctx.fillStyle = '#e8eee9'; ctx.fillRect(0, 0, w, hgt);
      [[165, 225, '150,150,156', '#e9a23b'], [360, 375, '140,190,215', '#2f4fb5'], [195, 525, '240,170,170', '#6f8f86']].forEach(hb => {
        ctx.fillStyle = 'rgba(' + hb[2] + ',.55)'; ctx.beginPath(); ctx.ellipse(hb[0] + 15, hb[1] - 8, 105, 86, r(), 0, 6.3); ctx.fill(); ctx.strokeStyle = 'rgba(47,79,181,.9)'; ctx.lineWidth = 3; ctx.stroke();
        for (let i = 0; i < 34; i++) { const a = r() * 6.3, d = 18 + r() * 78, x = hb[0] + 15 + Math.cos(a) * d, y = hb[1] - 8 + Math.sin(a) * d * .8; ctx.strokeStyle = 'rgba(40,40,70,.25)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(hb[0], hb[1]); ctx.lineTo(x, y); ctx.stroke(); ctx.fillStyle = hb[3]; ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 6.3); ctx.fill(); }
        ctx.fillStyle = '#2244aa'; ctx.fillRect(hb[0] - 7, hb[1] - 7, 14, 14); ctx.strokeStyle = '#17191c'; ctx.lineWidth = 2; ctx.strokeRect(hb[0] - 7, hb[1] - 7, 14, 14);
      });
      ctx.fillStyle = '#d3dbd5'; ctx.fillRect(0, hgt - 70, w, 70); ctx.fillStyle = '#17191c'; ctx.fillRect(0, hgt - 70, w, 3);
      ctx.font = '700 26px ' + SANS; ctx.fillStyle = '#2244aa'; ctx.fillText('ARCADE WATCH', 18, hgt - 26);
    });
  }
  function shadowTexture() { return canvasTexture(256, 256, (ctx, w) => { const g = ctx.createRadialGradient(w / 2, w / 2, w * .08, w / 2, w / 2, w / 2); g.addColorStop(0, 'rgba(0,0,0,.5)'); g.addColorStop(.6, 'rgba(0,0,0,.18)'); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, w); }); }

  // ---------- light ----------
  function environment(renderer) {                                    // the room, baked for ambient light and reflections
    const room = new THREE.Scene(), bright = (c, k) => { const m = new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }); m.color.multiplyScalar(k); return m; };
    room.add(new THREE.Mesh(new THREE.BoxGeometry(200, 120, 200), new THREE.MeshBasicMaterial({ color: '#5d5b57', side: THREE.BackSide })));
    [[-99, 18, 34, 46, 64], [-99, 18, -22, 46, 64]].forEach(p => { const win = new THREE.Mesh(new THREE.PlaneGeometry(p[3], p[4]), bright('#fff1dc', 5)); win.position.set(p[0], p[1], p[2]); win.rotation.y = Math.PI / 2; room.add(win); });   // two window panes on the left
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(150, 150), bright('#f2f0ea', 1.1)); ceil.position.y = 59; ceil.rotation.x = Math.PI / 2; room.add(ceil);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), bright('#c29a34', .8)); floor.position.y = -20; floor.rotation.x = -Math.PI / 2; room.add(floor);   // bounce off the yellow desk
    const back = new THREE.Mesh(new THREE.PlaneGeometry(200, 120), bright('#d8d6cf', .7)); back.position.z = -99; room.add(back);
    const lamp = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), bright('#ffd9a8', 1.2)); lamp.position.set(80, 20, 70); lamp.lookAt(0, 0, 0); room.add(lamp);            // a warm lamp behind the viewer, for a second highlight
    const pm = new THREE.PMREMGenerator(renderer), tex = pm.fromScene(room, .04).texture; pm.dispose(); return tex;
  }
  function sunThroughWindow(scene, mapSize) {
    const target = new THREE.Vector3().fromArray(SUN_TARGET), sun = new THREE.DirectionalLight('#ffe2b8', 1.7);
    sun.position.copy(target).addScaledVector(SUN_DIR, 200); sun.target.position.copy(target); scene.add(sun.target); sun.castShadow = true;
    sun.shadow.mapSize.set(mapSize, mapSize); Object.assign(sun.shadow.camera, { left: -80, right: 80, top: 80, bottom: -80, near: 20, far: 340 }); sun.shadow.bias = -.0006; sun.shadow.normalBias = .04; sun.shadow.radius = 2.5; scene.add(sun);
    // The window: unseen, far up the light's path. Its wall blocks the sun outside the opening, and its bars shadow the room.
    const win = new THREE.Group(); win.position.copy(target).addScaledVector(SUN_DIR, 150); win.lookAt(target); scene.add(win);
    const unseen = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
    const W = 62, H = 50, cx = 2, cy = 4, wallShape = new THREE.Shape(); wallShape.moveTo(-170, -170); wallShape.lineTo(170, -170); wallShape.lineTo(170, 170); wallShape.lineTo(-170, 170); wallShape.lineTo(-170, -170);
    const hole = new THREE.Path(); hole.moveTo(cx - W, cy - H); hole.lineTo(cx - W, cy + H); hole.lineTo(cx + W, cy + H); hole.lineTo(cx + W, cy - H); hole.lineTo(cx - W, cy - H); wallShape.holes.push(hole);
    const add = g => { const m = new THREE.Mesh(g, unseen); m.castShadow = true; m.frustumCulled = false; win.add(m); return m; };
    add(new THREE.ShapeGeometry(wallShape));
    [-W * .34, W * .34].forEach(x => { add(new THREE.PlaneGeometry(2.6, 2 * H)).position.set(cx + x, cy, 0); });   // upright bars
    add(new THREE.PlaneGeometry(2 * W, 2.6)).position.set(cx, cy - H * .36, 0);                                     // the cross bar
    return sun;
  }

  // ---------- objects ----------
  function buildLaptop(scene, api, small) {
    const shell = phys('#f1f1ed', .34, { clearcoat: 1, clearcoatRoughness: .1 });
    const laptop = new THREE.Group(); scene.add(laptop);
    mesh(slab(32.5, 1.72, 22.7, 1.5, .18), shell, 0, 0, 0, laptop);
    const well = mesh(new THREE.PlaneGeometry(KB.w + .7, KB.d + .7), std('#cfcfca', .6), 0, 1.725, -4.3, laptop, false); well.rotation.x = -Math.PI / 2; well.receiveShadow = true;
    // keys: one shape, drawn once per key
    const rects = keyRects(), keyGeo = slab(1, .22, 1, .13, .04), keys = new THREE.InstancedMesh(keyGeo, phys('#f7f7f4', .42, { clearcoat: .6, clearcoatRoughness: .25 }), rects.length), d = new THREE.Object3D();
    rects.forEach((q, i) => { d.position.set(-KB.w / 2 + q[0] + q[2] / 2, 1.725, -4.3 - KB.d / 2 + q[1] + q[3] / 2); d.scale.set(q[2], 1, q[3]); d.updateMatrix(); keys.setMatrixAt(i, d.matrix); });
    keys.castShadow = keys.receiveShadow = true; laptop.add(keys);
    const legends = mesh(new THREE.PlaneGeometry(KB.w, KB.d), new THREE.MeshBasicMaterial({ map: legendTexture(rects), transparent: true, depthWrite: false, opacity: .9 }), 0, 1.952, -4.3, laptop, false); legends.rotation.x = -Math.PI / 2;
    const padRim = mesh(new THREE.PlaneGeometry(10.7, 6.9), std('#c9c9c4', .5), 0, 1.724, 6.4, laptop, false); padRim.rotation.x = -Math.PI / 2;
    const pad = mesh(new THREE.PlaneGeometry(10.4, 5.2), phys('#ecece8', .22, { clearcoat: 1, clearcoatRoughness: .05 }), 0, 1.727, 5.7, laptop, false); pad.rotation.x = -Math.PI / 2; pad.receiveShadow = true;
    const btn = mesh(new THREE.PlaneGeometry(10.4, 1.25), phys('#e6e6e2', .3, { clearcoat: 1, clearcoatRoughness: .1 }), 0, 1.727, 9.1, laptop, false); btn.rotation.x = -Math.PI / 2;
    const sleep = mesh(new THREE.BoxGeometry(1.3, .14, .06), new THREE.MeshBasicMaterial({ color: '#ffffff' }), 11.4, .86, 11.36, laptop, false);
    mesh(new THREE.BoxGeometry(2.6, .2, .08), std('#b9b9b4', .4), 0, 1.3, 11.36, laptop, false);                                   // the lid latch notch
    [[-2.5, .95], [-.3, .5], [1.2, .5], [2.9, .8], [4.6, .45]].forEach(p => mesh(new THREE.BoxGeometry(.06, .42, p[1]), std('#1c1c1c', .6), -16.27, .9, p[0], laptop, false));   // ports down the left side
    const hinge = mesh(new THREE.CylinderGeometry(.62, .62, 25, 20), shell, 0, 1.55, -11.0, laptop); hinge.rotation.z = Math.PI / 2;

    const lid = new THREE.Group(); lid.position.set(0, 1.72, -11.1); lid.rotation.x = -.27; laptop.add(lid);                       // open a little past upright
    const lidGeo = new THREE.ExtrudeGeometry(roundedRect(32.5, 21.6, 1.5), { depth: .6, bevelEnabled: true, bevelSize: .18, bevelThickness: .18, bevelSegments: 3, curveSegments: 8 }); lidGeo.translate(0, 10.8, 0);
    mesh(lidGeo, shell, 0, 0, 0, lid);
    mesh(new THREE.PlaneGeometry(29.2, 18.5), std('#050505', .25), 0, 11.2, .785, lid, false);                                    // the black surround
    const display = document.createElement('canvas'), dk = small ? .75 : 1; display.width = api.W * dk; display.height = api.H * dk;   // a smaller picture on a small screen
    const screenTex = new THREE.CanvasTexture(display); screenTex.encoding = THREE.sRGBEncoding; screenTex.minFilter = THREE.LinearFilter; screenTex.generateMipmaps = false; screenTex.anisotropy = 8;
    const panelMat = new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false }); panelMat.color.setScalar(.9);
    mesh(new THREE.PlaneGeometry(28.6, 17.875), panelMat, 0, 11.2, .79, lid, false);
    // the glass over the panel: draws only its reflections, added on top of the picture
    mesh(new THREE.PlaneGeometry(29.2, 18.5), phys('#000000', .06, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, envMapIntensity: .14 }), 0, 11.2, .8, lid, false);
    mesh(new THREE.CircleGeometry(.13, 20), std('#20242a', .1, { metalness: .8 }), 0, 20.78, .79, lid, false);                    // the camera
    const glow = new THREE.PointLight('#dbe6ff', 70, 60, 2); glow.position.set(0, 11, -2); laptop.add(glow);                      // the screen lights the keys
    const contact = mesh(new THREE.PlaneGeometry(46, 34), new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: .75 }), 0, .03, .5, laptop, false); contact.rotation.x = -Math.PI / 2;
    const dctx = display.getContext('2d'); dctx.setTransform(dk, 0, 0, dk, 0, 0);
    return { dctx: dctx, screenTex: screenTex, sleep: sleep };
  }

  function buildShelf(scene) {
    const grain = photo('wood', .028, .028, woodTexture), wood = std('#ffffff', .5, { map: grain, bumpMap: grain, bumpScale: .03 }), iron = std('#232323', .45, { metalness: .8 });
    mesh(slab(60, 1.6, 15, .35, .12), wood, 8, SHELF_Y - 1.6, SHELF_Z, scene);
    [-14, 30].forEach(x => { mesh(new THREE.BoxGeometry(1, 9, .5), iron, x, SHELF_Y - 6, -45.6, scene); mesh(new THREE.BoxGeometry(1, .5, 12.5), iron, x, SHELF_Y - 1.86, -39.6, scene);
      const brace = mesh(new THREE.BoxGeometry(.7, .4, 10.6), iron, x, SHELF_Y - 5.6, -41.8, scene); brace.rotation.x = -.72; });

    // books: a page block between two boards and a spine
    const cloth = photo('bookcloth', 1.5, 2.5, () => noiseTexture(128, 90, 165, 11, 3, 5), true), edges = pageTexture(), pages = std('#ffffff', .95, { map: edges }); let x = 1;
    BOOKS.forEach((b, i) => {
      const th = b[1], hgt = b[2], deep = 13.6 - (i % 3) * .7, cover = std(b[3], .78, { bumpMap: cloth, bumpScale: .012 }), book = new THREE.Group();
      const spine = std('#ffffff', .72, { map: spineTexture(b[0], th, b[3], b[4]), bumpMap: cloth, bumpScale: .008 }), board = Math.min(.16, th * .16);
      mesh(new THREE.BoxGeometry(th - 2 * board, hgt - .5, deep - .45), pages, 0, 0, -.1, book);
      mesh(new THREE.BoxGeometry(board, hgt, deep), cover, -th / 2 + board / 2, 0, 0, book); mesh(new THREE.BoxGeometry(board, hgt, deep), cover, th / 2 - board / 2, 0, 0, book);
      mesh(new THREE.BoxGeometry(th, hgt, .14), [cover, cover, cover, cover, spine, cover], 0, 0, deep / 2 - .07, book);
      book.position.set(x + th / 2, SHELF_Y + hgt / 2, SHELF_Z + 7.1 - deep / 2 - (i % 2) * .45); scene.add(book);
      if (i === BOOKS.length - 1) { book.rotation.z = -.2; book.position.x += 1.95; book.position.y -= .2; }
      x += th + .07;
    });
    mesh(new THREE.BoxGeometry(.25, 9, 8), iron, x + 3.75, SHELF_Y + 4.5, SHELF_Z + 1, scene); mesh(new THREE.BoxGeometry(5, .2, 8), iron, x + 6.1, SHELF_Y + .1, SHELF_Z + 1, scene);   // bookend

    // a framed print, leaning on the wall
    const frame = new THREE.Group(); frame.position.set(-4.6, SHELF_Y, -44.0); frame.rotation.x = -.13; scene.add(frame);
    const dark = std('#3a2616', .45, { map: grain }); [[0, 13.0, 10.2, .9], [0, .45, 10.2, .9], [-4.65, 6.7, .9, 13.4], [4.65, 6.7, .9, 13.4]].forEach(p => mesh(new THREE.BoxGeometry(p[2], p[3], 1), dark, p[0], p[1], 0, frame));
    mesh(new THREE.PlaneGeometry(8.6, 11.8), std('#f4f1e8', .9), 0, 6.7, .1, frame, false);                                       // the mount
    mesh(new THREE.PlaneGeometry(6.6, 8.8), std('#ffffff', .8, { map: printTexture() }), 0, 6.9, .12, frame, false);
    mesh(new THREE.PlaneGeometry(8.6, 11.8), phys('#000000', .04, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, envMapIntensity: .7 }), 0, 6.7, .3, frame, false);   // glass

    // an old camera
    const cam = new THREE.Group(); cam.position.set(25.5, SHELF_Y, SHELF_Z + 1.5); cam.rotation.y = -.28; scene.add(cam);
    const chrome = std('#d4d4cf', .22, { metalness: 1 }), leather = std('#151517', .9, { bumpMap: noiseTexture(128, 60, 200, 5, 6, 4), bumpScale: .03 });
    mesh(slab(8.2, 4.6, 3.2, .5, .08), leather, 0, 0, 0, cam); mesh(slab(8.3, 1.15, 3.3, .5, .1), chrome, 0, 4.55, 0, cam); mesh(slab(8.3, .5, 3.3, .5, .08), chrome, 0, -.02, 0, cam);
    [[1.95, 2.1, 1.2, '#1b1b1d'], [1.75, 1.75, 1.0, '#d4d4cf'], [1.6, 1.5, .9, '#1b1b1d']].forEach((p, i) => { const ring = mesh(new THREE.CylinderGeometry(p[0], p[1], p[2], 40), std(p[3], .3, { metalness: i === 1 ? 1 : .6 }), .7, 2.4, 2.1 + i * .95, cam); ring.rotation.x = Math.PI / 2; });
    mesh(new THREE.CircleGeometry(1.25, 40), phys('#0a1220', .02, { metalness: .9, clearcoat: 1 }), .7, 2.4, 4.46, cam, false);
    mesh(new THREE.BoxGeometry(1.7, 1.0, 1.5), chrome, -2.3, 5.9, 0, cam); mesh(new THREE.PlaneGeometry(1.1, .6), std('#0d1622', .05, { metalness: .8 }), -2.3, 5.95, .76, cam, false);
    [[2.9, .55, .5], [1.4, .8, .35], [-.3, .35, .7]].forEach(p => mesh(new THREE.CylinderGeometry(p[1], p[1], p[2], 24), chrome, p[0], 5.7 + p[2] / 2, 0, cam));

    // a mug of pencils
    const mug = new THREE.Group(); mug.position.set(34, SHELF_Y, SHELF_Z + 1); scene.add(mug);
    const glaze = phys('#e9e3d3', .18, { clearcoat: 1, clearcoatRoughness: .04, side: THREE.DoubleSide });
    const prof = [[0, 0], [2.3, 0], [2.62, .22], [2.72, 6.1], [2.62, 6.25], [2.5, 6.15], [2.42, .7], [0, .6]].map(p => new THREE.Vector2(p[0], p[1]));
    mesh(new THREE.LatheGeometry(prof, 48), glaze, 0, 0, 0, mug);
    const handle = mesh(new THREE.TorusGeometry(1.5, .34, 14, 28, Math.PI), glaze, 2.62, 3.2, 0, mug); handle.rotation.z = -Math.PI / 2;
    [['#e3b23c', -.6, .13], ['#c8553d', .7, -.11], ['#3f6fb0', .1, .21], ['#3f8a5a', -.1, -.2]].forEach((p, i) => {
      const pen = mesh(new THREE.CylinderGeometry(.24, .24, 9.5, 6), std(p[0], .4), p[1], 5.4, (i - 1.5) * .6, mug); pen.rotation.z = p[2];
      if (i % 2) { mesh(new THREE.ConeGeometry(.24, .8, 6), std('#e2c592', .8), 0, 5.15, 0, pen); mesh(new THREE.ConeGeometry(.09, .28, 6), std('#2a2a2a', .5), 0, 5.42, 0, pen); }
      else { mesh(new THREE.CylinderGeometry(.25, .25, .5, 12), std('#c9b26a', .3, { metalness: 1 }), 0, 4.95, 0, pen); mesh(new THREE.CylinderGeometry(.24, .24, .5, 12), std('#d88a8a', .9), 0, 5.4, 0, pen); }
    });
  }

  function buildPlant(scene) {
    const r = rng(42), plant = new THREE.Group(); plant.position.set(-14, SHELF_Y, SHELF_Z + .5); scene.add(plant);
    const earth = photo('terracotta', 3, 1, null, true), clay = std(earth ? '#c9a08a' : '#b3613a', .9, { map: earth, bumpMap: earth || noiseTexture(128, 80, 180, 9, 4, 2, 1), bumpScale: .04 });
    const pot = [[0, 0], [3.0, 0], [3.15, .25], [4.15, 6.0], [4.6, 6.1], [4.65, 7.1], [4.2, 7.15], [4.05, 6.4], [3.9, 6.4], [3.0, .7], [0, .7]].map(p => new THREE.Vector2(p[0], p[1]));
    mesh(new THREE.LatheGeometry(pot, 48), clay, 0, .5, 0, plant);
    mesh(new THREE.LatheGeometry([[0, 0], [4.6, 0], [5.0, .5], [4.8, .55], [4.4, .3], [0, .3]].map(p => new THREE.Vector2(p[0], p[1])), 48), clay, 0, 0, 0, plant);   // saucer
    const soil = mesh(new THREE.CircleGeometry(4.0, 32), std('#2a1d14', 1, { bumpMap: noiseTexture(64, 0, 255, 2, 3, 3), bumpScale: .2 }), 0, 6.75, 0, plant, false); soil.rotation.x = -Math.PI / 2;

    // one curved leaf shape, drawn once per leaf, each with its own green
    const leafGeo = new THREE.PlaneGeometry(1, 1, 6, 12), pos = leafGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) { const u = pos.getX(i), v = pos.getY(i) + .5, wdt = Math.sin(Math.PI * Math.pow(v, .72)) * (1 - .3 * v) * 1.12 + .02; pos.setXYZ(i, u * 2 * wdt, Math.abs(u) * wdt * .6 - .5 * v * v + .14 * Math.sin(v * Math.PI), v * 3.1); }
    leafGeo.computeVertexNormals();
    const leaves = [], stems = [], up = new THREE.Vector3(0, 1, 0);
    const leaf = (x, y, z, heading, pitch, size) => leaves.push([x, y, z, heading, pitch, (r() - .5) * .7, size]);
    for (let i = 0; i < 78; i++) {                                     // the bush: inner leaves stand, outer leaves arch over
      const a = r() * 6.283, d = .5 + Math.pow(r(), .8) * 6.2, y = 7.6 + (6.6 - d) * 1.35 + r() * 2.4, x = Math.cos(a) * d, z = Math.sin(a) * d;
      stems.push([new THREE.Vector3(x * .12, 6.7, z * .12), new THREE.Vector3(x, y, z)]); leaf(x, y, z, Math.PI / 2 - a, -.8 + d * .2 + r() * .3, .95 + r() * .75);
    }
    const stemMat = std('#4f8f3e', .6);
    for (let v = 0; v < 6; v++) {                                      // vines trailing off the front of the shelf
      const x0 = -4 + v * 1.7 + r(), len = 12 + r() * 14, sway = (r() - .5) * 6;
      const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(x0 * .6, 7.1, 2.6), new THREE.Vector3(x0, 6.5, 6.8), new THREE.Vector3(x0 + sway * .3, 1, 8.3), new THREE.Vector3(x0 + sway * .7, -len * .5, 8.5), new THREE.Vector3(x0 + sway, -len, 8.1)]);
      mesh(new THREE.TubeGeometry(curve, 32, .1, 6), stemMat, 0, 0, 0, plant);
      for (let t = .1, side = 1; t < 1; t += .06 + r() * .03, side = -side) { const p = curve.getPoint(t); leaf(p.x, p.y, p.z, side * (.9 + r() * .6), 1.0 + r() * .45, .85 + r() * .55 - t * .3); }
    }
    const leafMat = phys('#ffffff', .42, { map: leafTexture(), side: THREE.DoubleSide, clearcoat: .35, clearcoatRoughness: .3, envMapIntensity: .6 });
    const lm = new THREE.InstancedMesh(leafGeo, leafMat, leaves.length), d = new THREE.Object3D(), col = new THREE.Color(), greens = ['#3a8a36', '#4a9c40', '#2c7632', '#5aa94a', '#347c3a', '#6ab455'];
    d.rotation.order = 'YXZ';
    leaves.forEach((q, i) => { d.position.set(q[0], q[1], q[2]); d.rotation.set(q[4], q[3], q[5]); d.scale.setScalar(q[6]); d.updateMatrix(); lm.setMatrixAt(i, d.matrix); lm.setColorAt(i, col.set(greens[(r() * greens.length) | 0]).multiplyScalar(.85 + r() * .3)); });
    lm.instanceColor.needsUpdate = true; lm.castShadow = lm.receiveShadow = true; plant.add(lm);
    const sm = new THREE.InstancedMesh(new THREE.CylinderGeometry(.08, .12, 1, 6), stemMat, stems.length); d.rotation.order = 'XYZ';
    stems.forEach((q, i) => { const dir = new THREE.Vector3().subVectors(q[1], q[0]), len = dir.length(); d.position.copy(q[0]).add(q[1]).multiplyScalar(.5); d.quaternion.setFromUnitVectors(up, dir.normalize()); d.scale.set(1, len, 1); d.updateMatrix(); sm.setMatrixAt(i, d.matrix); });
    sm.castShadow = true; plant.add(sm);
  }

  // ---------- the far sides of the room ----------
  // Past the left edge of the picture a party is going on; past the right edge there is a library. Neither shows from the desk.
  // Turn, and the near edge of each comes into view. The party is coloured light on the wall with dancers' shadows in it,
  // mirror-ball spots and a few balloons. The library is shelves of books, a reading lamp, a page that turns, dust in the sun
  // and the shadow of one slow reader. Both are placed from the camera, so they start just outside the picture on any screen.
  function buildSides(scene) {
    const WALL = -46, r = rng(77), TAU = Math.PI * 2;
    const clamp = (v, a, b) => Math.max(a === undefined ? 0 : a, Math.min(b === undefined ? 1 : b, v)), smooth = x => { x = clamp(x); return x * x * (3 - 2 * x); };
    const party = new THREE.Group(), library = new THREE.Group(); scene.add(party); scene.add(library);
    const moving = [];                                                // [object, update(t)]: the few things here that move
    const layer = (w, hgt, blending, planeW, planeH) => {             // a picture painted every frame and laid over the room
      const c = document.createElement('canvas'); c.width = w; c.height = hgt; const tex = new THREE.CanvasTexture(c);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(planeW, planeH), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, blending: blending }));
      return { ctx: c.getContext('2d'), tex: tex, mesh: m, w: w, h: hgt, k: w / planeW };
    };
    // A head-and-shoulders shadow standing on the desk line. x and ground in pixels, k pixels per centimetre, sh the shoulder height.
    function figure(c, k, x, ground, sh, o) {
      const ys = ground - sh * k, hx = x + (o.tilt || 0) * k, hy = ys - (12.5 - (o.bow || 0)) * k;
      c.beginPath(); c.moveTo(x - 15 * k, ground); c.lineTo(x - 15 * k, ys + 6 * k); c.quadraticCurveTo(x - 15 * k, ys, x - 8 * k, ys - 1.2 * k);
      c.lineTo(x + 8 * k, ys - 1.2 * k); c.quadraticCurveTo(x + 15 * k, ys, x + 15 * k, ys + 6 * k); c.lineTo(x + 15 * k, ground); c.closePath(); c.fill();
      c.fillRect(x - 3.2 * k, ys - 6 * k, 6.4 * k, 6 * k);
      c.beginPath(); c.ellipse(hx, hy, 6.9 * k, 8.3 * k, (o.tilt || 0) * .05, 0, TAU); c.fill();
      if (o.hat) { c.beginPath(); c.moveTo(hx - 5.4 * k, hy - 5 * k); c.lineTo(hx + 1.2 * k, hy - 19 * k); c.lineTo(hx + 5.8 * k, hy - 4.6 * k); c.closePath(); c.fill(); c.beginPath(); c.arc(hx + 1.2 * k, hy - 19.6 * k, 1.7 * k, 0, TAU); c.fill(); }
      (o.arms || []).forEach(a => {                                   // [side, how far raised, wave, what the hand holds]
        if (a[1] < .03) return; const u = a[1], sx = x + a[0] * 12.5 * k, sy = ys + 3 * k;
        const ex = sx + a[0] * (7 + 2 * u) * k, ey = sy + (6 - 13 * u) * k, px = ex + (a[0] * 1.5 + a[2]) * k, py = ey - (2 + 11 * u) * k;
        c.lineWidth = 5.2 * k; c.lineCap = c.lineJoin = 'round'; c.beginPath(); c.moveTo(sx, sy); c.lineTo(ex, ey); c.lineTo(px, py); c.stroke();
        c.beginPath(); c.arc(px, py - 1.5 * k, 3.3 * k, 0, TAU); c.fill();
        if (a[3] === 'glass') { c.beginPath(); c.moveTo(px - 2.6 * k, py - 10.5 * k); c.lineTo(px + 2.6 * k, py - 10.5 * k); c.lineTo(px + 1.7 * k, py - 3.5 * k); c.lineTo(px - 1.7 * k, py - 3.5 * k); c.closePath(); c.fill(); }
        if (a[3] === 'book') { c.save(); c.translate(px, py - 3 * k); c.rotate(a[0] * -.25); c.fillRect(-5.5 * k, -4 * k, 11 * k, 7.5 * k); c.restore(); }
      });
    }

    // ----- the party, to the left -----
    const PW = 150, PH = 96, P = layer(300, 192, THREE.AdditiveBlending, PW, PH);
    P.mesh.position.set(-PW / 2 + 4, PH / 2 - 2, WALL + .35); party.add(P.mesh);
    const LAMPS = [['255,70,140', .23, .9], ['255,165,50', .17, 1.3], ['50,200,225', .29, .7]];   // colour, drift, pulse
    const dancers = [[13, 30, true, 'glass'], [36, 37, false, ''], [59, 27, false, 'glass'], [84, 34, true, ''], [109, 30, false, 'glass'], [134, 38, false, '']].map(d => ({ x: d[0], sh: d[1], hat: d[2], holds: d[3], ph: r() * TAU, lag: r() * .5 }));
    const spots = Array.from({ length: 40 }, () => ({ y: r(), ph: r(), s: .022 + r() * .012, tilt: r() * 1.5, a: .22 + r() * .3 }));
    function drawParty(t) {
      const c = P.ctx, w = P.w, hh = P.h, k = P.k;
      c.globalCompositeOperation = 'source-over'; c.fillStyle = '#000'; c.fillRect(0, 0, w, hh);
      c.globalCompositeOperation = 'lighter';                         // the party's own light: three coloured lamps that drift and trade places
      LAMPS.forEach((L, i) => {
        const x = w * (.2 + .6 * (.5 + .5 * Math.sin(t * L[1] + i * 2.1))), y = hh * (.5 + .22 * Math.sin(t * L[1] * .7 + i)), a = .26 + .3 * (.5 + .5 * Math.sin(t * L[2] + i * 1.7));
        const g = c.createRadialGradient(x, y, 0, x, y, w * .6); g.addColorStop(0, 'rgba(' + L[0] + ',' + a + ')'); g.addColorStop(1, 'rgba(' + L[0] + ',0)'); c.fillStyle = g; c.fillRect(0, 0, w, hh);
      });
      c.globalCompositeOperation = 'source-over'; c.fillStyle = c.strokeStyle = 'rgba(0,0,0,.86)';   // dancers stand in that light, so their shadows are the dark
      dancers.forEach(d => {
        const beat = t * TAU * 2 + d.lag, bob = 2.6 * Math.pow(Math.abs(Math.sin(beat / 2)), 1.4), sway = 2.6 * Math.sin(beat / 4 + d.ph);
        const up = s => smooth(.5 + 1.7 * Math.sin(t * .37 + d.ph + s));
        figure(c, k, w - (d.x + sway) * k, hh - 2 * k, d.sh + bob, { tilt: 1.6 * Math.sin(beat / 4 + d.ph + 1), hat: d.hat, arms: [[-1, up(0), 2.4 * Math.sin(beat / 2), d.holds], [1, up(2.6), 2.4 * Math.sin(beat / 2 + 1), '']] });
      });
      c.globalCompositeOperation = 'lighter';                         // mirror-ball spots sliding along the wall
      spots.forEach(s => {
        const u = ((s.ph + t * s.s) % 1), x = w * (1.1 - 1.2 * u), y = hh * (.04 + .9 * s.y) + hh * .1 * (u - .5) * (u - .5) * (s.y - .5) * 8;
        c.save(); c.translate(x, y); c.rotate(s.tilt + u); c.fillStyle = 'rgba(255,240,210,' + s.a + ')'; c.fillRect(-1.7, -1.4, 3.4, 2.8); c.restore();
      });
      c.globalCompositeOperation = 'source-over';                     // nothing at the edges, so the light has no outline
      [[w * .93, 0, w, 0], [w * .1, 0, 0, 0], [0, hh * .16, 0, 0]].forEach(e => { const g = c.createLinearGradient(e[0], e[1], e[2], e[3]); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, '#000'); c.fillStyle = g; c.fillRect(0, 0, w, hh); });
      P.tex.needsUpdate = true;
    }
    [['#d44a3a', -9, 50, -33, 6.4], ['#e9b23b', -19, 62, -27, 6], ['#2f5fc0', -13, 39, -22, 5.6], ['#e58aa8', -30, 54, -36, 6.4], ['#3d8b3d', -25, 71, -30, 5.8]].forEach((b, i) => {
      const g = new THREE.Group(), skin = phys(b[0], .2, { clearcoat: .7, clearcoatRoughness: .1, envMapIntensity: .9 }), ph = r() * TAU;
      const body = mesh(new THREE.SphereGeometry(b[4], 32, 24), skin, 0, 0, 0, g, false); body.scale.y = 1.17; body.receiveShadow = true;
      mesh(new THREE.ConeGeometry(.75, 1.1, 10), skin, 0, -b[4] * 1.17 - .3, 0, g, false);
      mesh(new THREE.CylinderGeometry(.06, .06, 46, 5), std('#efe9da', .8), 0, -b[4] * 1.17 - 23.6, 0, g, false);
      party.add(g);
      moving.push([g, t => { g.position.set(b[1] + 1.1 * Math.sin(t * .55 + ph), b[2] + 1.5 * Math.sin(t * .8 + ph * 2), b[3] + .8 * Math.sin(t * .4 + i)); g.rotation.z = .07 * Math.sin(t * .55 + ph + 1.2); }]);
    });

    // ----- the library, to the right -----
    const LW = 150, LH = 96, DEEP = 13, RISE = 22.6, grain = photo('wood', 4, .35, woodTexture), wood = std('#ffffff', .55, { map: grain, bumpMap: grain, bumpScale: .03 });
    for (let i = 1; i <= 5; i++) mesh(new THREE.BoxGeometry(LW + 1.4, 1.4, DEEP), wood, 4 + LW / 2, i * RISE - .7, WALL + DEEP / 2, library);
    for (let i = 0; i <= 3; i++) mesh(new THREE.BoxGeometry(1.4, 5 * RISE, DEEP), wood, 4 + i * 50, 2.5 * RISE, WALL + DEEP / 2, library);
    const SPINES = ['#6b2a22', '#2f4a45', '#34496f', '#7a5a2e', '#3a3a3e', '#8a7a5a', '#b9ad8c', '#4a2f3a', '#56683f', '#a04a2a', '#c8bfa6', '#243447'], rows = [];
    for (let row = 0; row < 5; row++) for (let bay = 0; bay < 3; bay++) {
      let x = 4.9 + bay * 50; const end = x + 48.2;
      while (x < end - 1) {
        if (r() < .07) { x += 2 + r() * 5; continue; }                // a gap where a book is out on loan
        const th = Math.min(.9 + r() * r() * 2.6, end - x), hgt = 13.5 + r() * 6.3, deep = 9 + r() * 3, lean = x + th > end - 3 && r() < .5 ? -.16 : 0;
        rows.push([x + th / 2 + (lean ? 1.2 : 0), row * RISE + hgt / 2, WALL + DEEP - .3 - deep / 2 - r() * .7, th, hgt, deep, lean, SPINES[(r() * SPINES.length) | 0], .42 + r() * .2]); x += th + .06;
      }
    }
    const books = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), std('#ffffff', .8, { bumpMap: photo('bookcloth', .6, 1.6, () => noiseTexture(128, 90, 165, 12, 1, 1), true), bumpScale: .012 }), rows.length), d = new THREE.Object3D(), col = new THREE.Color();
    rows.forEach((b, i) => { d.position.set(b[0], b[1], b[2]); d.rotation.set(0, 0, b[6]); d.scale.set(b[3], b[4], b[5]); d.updateMatrix(); books.setMatrixAt(i, d.matrix); books.setColorAt(i, col.set(b[7]).multiplyScalar(b[8])); });
    books.instanceColor.needsUpdate = true; books.castShadow = books.receiveShadow = true; books.frustumCulled = false; library.add(books);

    // a reading lamp with a green glass shade, and the pool of light under it
    const lamp = new THREE.Group(), brass = std('#b08d3c', .3, { metalness: 1 }); lamp.position.set(15, 0, -17); library.add(lamp);
    mesh(slab(10, .9, 5.6, .6, .15), brass, 0, 0, 0, lamp); mesh(new THREE.CylinderGeometry(.35, .35, 9.5, 12), brass, 0, 5.5, -1.2, lamp);
    const shade = mesh(new THREE.CylinderGeometry(2.7, 2.7, 12, 28, 1, false, 0, Math.PI), phys('#0a3d27', .22, { clearcoat: 1, clearcoatRoughness: .08, side: THREE.DoubleSide, envMapIntensity: .5 }), 0, 9.6, .4, lamp);
    shade.rotation.set(0, 0, Math.PI / 2); shade.rotation.order = 'ZYX'; shade.rotation.x = Math.PI / 2;
    mesh(new THREE.CylinderGeometry(.55, .55, 9, 10), new THREE.MeshBasicMaterial({ color: '#fff0c4' }), 0, 9.9, .4, lamp, false).rotation.z = Math.PI / 2;
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(34, 24), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending,
      map: canvasTexture(128, 128, (ctx, w) => { const g = ctx.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); g.addColorStop(0, 'rgba(255,200,120,.3)'); g.addColorStop(.5, 'rgba(255,190,110,.1)'); g.addColorStop(1, 'rgba(255,190,110,0)'); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, w); ctx.fillStyle = g; ctx.fillRect(0, 0, w, w); }, true) }));
    pool.rotation.x = -Math.PI / 2; pool.position.set(0, .06, 2.5); lamp.add(pool);

    // an open book on the desk; every so often a page lifts and turns over
    const open = new THREE.Group(), paper = std('#f1ead8', .92, { side: THREE.DoubleSide }); open.position.set(34, 0, -9); open.rotation.y = .22; library.add(open);
    mesh(new THREE.BoxGeometry(19.4, .22, 13.2), std('#5d2620', .75), 0, .11, 0, open);
    [-1, 1].forEach(s => { mesh(new THREE.BoxGeometry(9, .8, 12.4), paper, s * 4.6, .62, 0, open).rotation.z = s * .035; });
    const leafGeo = new THREE.PlaneGeometry(8.8, 12.2, 6, 1); leafGeo.rotateX(-Math.PI / 2); leafGeo.translate(4.4, 0, 0);
    const leaf = mesh(leafGeo, paper, 0, 1.08, 0, open, false); leaf.receiveShadow = true;
    moving.push([leaf, t => { const p = (t % 11) / 1.5; leaf.rotation.z = p < 1 ? Math.PI * smooth(p) : 0; }]);

    // dust turning over in the sunlight
    const N = 70, base = new Float32Array(N * 3), at = new Float32Array(N * 3); for (let i = 0; i < N; i++) { base[i * 3] = 4 + r() * 70; base[i * 3 + 1] = 4 + r() * 66; base[i * 3 + 2] = -30 + r() * 44; }
    const moteGeo = new THREE.BufferGeometry(); moteGeo.setAttribute('position', new THREE.BufferAttribute(at, 3));
    const motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({ size: .5, color: '#fff3d6', transparent: true, opacity: .42, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending,
      map: canvasTexture(32, 32, (ctx, w) => { const g = ctx.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); g.addColorStop(0, '#fff'); g.addColorStop(1, '#000'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, w); }, true) }));
    motes.frustumCulled = false; library.add(motes);
    moving.push([motes, t => { for (let i = 0; i < N; i++) { at[i * 3] = base[i * 3] + 3 * Math.sin(t * .11 + i); at[i * 3 + 1] = base[i * 3 + 1] + 4 * Math.sin(t * .07 + i * 1.7) + ((t * .25 + i * 9) % 12) - 6; at[i * 3 + 2] = base[i * 3 + 2] + 3 * Math.sin(t * .09 + i * 2.3); } moteGeo.attributes.position.needsUpdate = true; }]);

    // one reader: comes along the shelves, puts a book back, stands reading, and goes
    const L = layer(300, 192, THREE.MultiplyBlending, LW, LH); L.mesh.position.set(LW / 2 + 2, LH / 2 - 2, WALL + DEEP + .5); library.add(L.mesh);
    function drawLibrary(t) {
      const c = L.ctx, w = L.w, hh = L.h, k = L.k, s = t % 52;
      c.fillStyle = '#fff'; c.fillRect(0, 0, w, hh);
      const x = s < 13 ? 165 - 135 * smooth(s / 13) : s < 36 ? 30 : 30 + 135 * smooth((s - 36) / 13), walking = s < 13 || (s > 36 && s < 49);
      const reach = smooth((s - 13.5) / 2) * (1 - smooth((s - 18) / 2)), reading = smooth((s - 21) / 2) * (1 - smooth((s - 34) / 1.5)), flick = Math.max(0, Math.sin((s - 21) * .9)) > .97 ? .6 : 0;
      c.fillStyle = c.strokeStyle = 'rgb(124,128,150)';
      figure(c, k, x * k, hh - 2 * k, 35 + (walking ? .8 * Math.abs(Math.sin(s * 2.6)) : .3 * Math.sin(s * .9)), { tilt: walking ? .8 * Math.sin(s * 2.6) : reading * -1.2, bow: reading * 3.6,
        arms: [[-1, Math.max(reach * 1.25, reading * .34), 0, reach > .05 || reading > .05 ? 'book' : ''], [1, reading * (.3 + flick), -2 * reading, '']] });
      L.tex.needsUpdate = true;
    }

    // ----- where they stand, and what moves -----
    const probe = new THREE.PerspectiveCamera(), ray = new THREE.Raycaster(), wallPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -WALL), pt = new THREE.Vector3(), ndc = new THREE.Vector2();
    let t = 0;
    return {
      place(camera, dist) {                                           // start each side so far out that even the fullest turn shows only its near rim
        const v = VIEWS.desk; probe.fov = camera.fov; probe.aspect = camera.aspect; probe.near = camera.near; probe.far = camera.far; probe.updateProjectionMatrix();
        const edge = (side, turn, inset) => {                         // where the picture's left or right edge (or a line just inside it) meets the wall, at a given turn
          const az = v.az + turn, tx = v.target[0] - turn * v.dist * PAN;
          probe.position.set(tx + dist * Math.sin(az) * Math.cos(v.el), v.target[1] + dist * Math.sin(v.el), v.target[2] + dist * Math.cos(az) * Math.cos(v.el)); probe.lookAt(tx, v.target[1], v.target[2]); probe.updateMatrixWorld();
          let x = 0; [0, 1].forEach(y => { ray.setFromCamera(ndc.set(side * (1 - 2 * (inset || 0)), y), probe); if (ray.ray.intersectPlane(wallPlane, pt)) x = side < 0 ? Math.min(x, pt.x) : Math.max(x, pt.x); }); return x;
        };
        const far = (side, turn) => side * Math.min(260, Math.max(Math.abs(edge(side, 0)) + 1.5, Math.abs(edge(side, turn, camera.aspect < 1 ? SHOW * 2 : SHOW))));   // a tall phone screen is narrow, so it gets twice the share
        party.position.x = far(-1, TURN); library.position.x = far(1, -TURN);
        [party, library].forEach(g => { g.updateMatrix(); g.updateMatrixWorld(true); });
      },
      step(dt) { t += dt; moving.forEach(m => { m[1](t); m[0].updateMatrix(); m[0].updateMatrixWorld(true); }); },
      draw(camera, all) {                                             // paint only the side that is in the picture
        if (all || pt.set(party.position.x, 30, WALL).project(camera).x > -1.02) drawParty(t);
        if (all || pt.set(library.position.x, 30, WALL).project(camera).x < 1.02) drawLibrary(t);
      }
    };
  }

  function buildScene(api, renderer, small) {
    const scene = new THREE.Scene(); scene.background = new THREE.Color('#bfc2bb'); scene.environment = environment(renderer);
    sunThroughWindow(scene, small ? 2048 : 4096);
    const speck = noiseTexture(256, 205, 255, 21, 30, 16, .6);
    const desk = mesh(new THREE.PlaneGeometry(700, 220), phys(PHOTOS.desk ? '#fff6b4' : '#d79a12', .46, { clearcoat: .3, clearcoatRoughness: .3, roughnessMap: speck, map: photo('desk', 7.8, 2.45, () => { const t = noiseTexture(256, 232, 255, 8, 24, 12, .4); t.encoding = THREE.sRGBEncoding; return t; }, true), bumpMap: photo('desk', 7.8, 2.45, null, true), bumpScale: .02, envMapIntensity: .4 }), 0, 0, 0, scene, false); desk.rotation.x = -Math.PI / 2; desk.receiveShadow = true;
    const wall = mesh(new THREE.PlaneGeometry(700, 220), std(PHOTOS.plaster ? '#dcd8cb' : '#d6d3c8', .94, { map: photo('plaster', 6, 1.9), bumpMap: noiseTexture(256, 60, 200, 4, 23, 8, 1.2), bumpScale: .06 }), 0, 100, -46, scene, false); wall.receiveShadow = true;
    const lap = buildLaptop(scene, api, small); buildShelf(scene); buildPlant(scene); const sides = buildSides(scene);
    return Object.assign({ scene: scene, camera: new THREE.PerspectiveCamera(30, 1, 12, 640), sides: sides }, lap);
  }

  // The last step of every frame: a filmic curve, a slight warm and cool split, vignette and grain, then out to the display.
  const GRADE = {
    uniforms: { tDiffuse: { value: null }, time: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: [
      'uniform sampler2D tDiffuse; uniform float time; varying vec2 vUv;',
      'float rnd(vec2 c){ return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453); }',
      'void main(){',
      '  vec3 c = pow(max(texture2D(tDiffuse, vUv).rgb, 0.0), vec3(1.0 / 2.2));',
      '  c = mix(c, c * c * (3.0 - 2.0 * c), 0.32);',
      '  c -= 0.42 * max(c - 0.62, 0.0);',                               // hold the highlights down: sunlit walls and paper stay off white
      '  float l = dot(c, vec3(0.299, 0.587, 0.114));',
      '  c += vec3(-0.012, 0.0, 0.016) * (1.0 - l) + vec3(0.014, 0.005, -0.012) * l;',
      '  vec2 d = vUv - 0.5; c *= mix(0.66, 1.0, smoothstep(0.86, 0.22, length(d * vec2(1.0, 1.12))));',
      '  c += (rnd(vUv * vec2(1733.0, 977.0) + fract(time) * 61.0) - 0.5) * 0.028;',
      '  gl_FragColor = vec4(c, 1.0);',
      '}'].join('\n')
  };

  function Sketch(props) {
    const ref = React.useRef(null), pickRef = React.useRef(null);
    const [view, setView] = React.useState('desk'), [playing, setPlaying] = React.useState(!reduced), [failed, setFailed] = React.useState(false);
    const ctl = React.useRef({ view: 'desk', playing: !reduced, nudge: 0 });
    ctl.current.view = view; ctl.current.playing = playing;
    React.useEffect(() => {
      const canvas = ref.current, C = ctl.current; let renderer;
      try { renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: false, powerPreference: 'high-performance' }); } catch (e) { setFailed(true); return; }
      renderer.physicallyCorrectLights = true; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .7;
      renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true;   // the sun's shadows never change: draw them once
      const small = canvas.clientWidth < 560;
      const S = buildScene(props.api, renderer, small), run = props.api.run();
      if (reduced) run.settle();
      S.sides.step(0);
      S.scene.updateMatrixWorld(true); S.scene.traverse(o => { o.matrixAutoUpdate = false; }); S.scene.autoUpdate = false;   // nothing in the room moves

      // the passes, in order
      const float = renderer.capabilities.isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;
      const composer = new THREE.EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, type: float }));
      const plain = new THREE.RenderPass(S.scene, S.camera); plain.enabled = false;
      const ao = new THREE.SSAOPass(S.scene, S.camera, 4, 4); ao.beautyRenderTarget.texture.type = float; ao.kernelRadius = 5; ao.minDistance = .0015; ao.maxDistance = .045;
      const bloom = new THREE.UnrealBloomPass(new THREE.Vector2(256, 256), .16, .7, .9);
      const grade = new THREE.ShaderPass(GRADE), fxaa = new THREE.ShaderPass(THREE.FXAAShader);
      [plain, ao, bloom, grade, fxaa].forEach(p => composer.addPass(p));
      // quality tiers, best first: [pixel ratio cap, ambient occlusion, bloom]
      const tiers = [[2, true, true], [1.5, true, true], [1.5, false, true], [1.25, false, false], [1, false, false]]; let tier = small ? 1 : 0;
      const cur = Object.assign({}, VIEWS.desk, { target: VIEWS.desk.target.slice() });
      const fit = v => Math.max(v.dist, v.width / (2 * Math.tan(S.camera.fov * Math.PI / 360) * S.camera.aspect));   // step back on a tall screen
      const size = () => {
        const w = canvas.clientWidth, hgt = canvas.clientHeight, q = tiers[tier], pr = Math.min(q[0], window.devicePixelRatio || 1);
        renderer.setPixelRatio(pr); renderer.setSize(w, hgt, false); composer.setPixelRatio(pr); composer.setSize(w, hgt);
        fxaa.material.uniforms.resolution.value.set(1 / (w * pr), 1 / (hgt * pr)); ao.enabled = q[1]; plain.enabled = !q[1]; bloom.enabled = q[2];
        // ambient occlusion at half resolution: its normal, occlusion and blur buffers are a quarter of the pixels
        const hw = Math.max(2, Math.round(w * pr / 2)), hh = Math.max(2, Math.round(hgt * pr / 2));
        [ao.normalRenderTarget, ao.ssaoRenderTarget, ao.blurRenderTarget].forEach(t => t.setSize(hw, hh)); ao.ssaoMaterial.uniforms.resolution.value.set(hw, hh); ao.blurMaterial.uniforms.resolution.value.set(hw, hh);
        dirty = true;
        S.camera.aspect = w / hgt; S.camera.updateProjectionMatrix();
        S.sides.place(S.camera, fit(VIEWS.desk)); renderer.shadowMap.needsUpdate = true;   // the far sides stand just outside this picture
      };
      let dirty = true; size(); cur.dist = fit(VIEWS.desk);
      let raf = 0, alive = true, last = 0, visible = !('IntersectionObserver' in window), drag = null, clock = 0, cost = 0, frames = 0, tick = 0;
      const paintScreen = () => { props.api.draw(S.dctx, run.state()); S.screenTex.needsUpdate = true; };
      const moveCamera = () => {                                      // ease towards the chosen view; says whether the camera moved
        const goal = VIEWS[C.view], k = .1, was = [cur.az, cur.el, cur.dist, cur.target[0], cur.target[1], cur.target[2]];
        for (let i = 0; i < 3; i++) cur.target[i] += (goal.target[i] - (i ? 0 : C.nudge * goal.dist * PAN) - cur.target[i]) * k;   // turning also looks along the wall, towards the far side
        cur.az += (goal.az + C.nudge - cur.az) * k; cur.el += (goal.el - cur.el) * k; cur.dist += (fit(goal) - cur.dist) * k;
        const now = [cur.az, cur.el, cur.dist, cur.target[0], cur.target[1], cur.target[2]]; let moved = false;
        for (let i = 0; i < 6; i++) if (Math.abs(now[i] - was[i]) > (i < 2 ? 2e-4 : 2e-2)) moved = true;
        S.camera.position.set(cur.target[0] + cur.dist * Math.sin(cur.az) * Math.cos(cur.el), cur.target[1] + cur.dist * Math.sin(cur.el), cur.target[2] + cur.dist * Math.cos(cur.az) * Math.cos(cur.el));
        S.camera.lookAt(cur.target[0], cur.target[1], cur.target[2]);
        return moved;
      };
      const renderRoom = () => {
        S.sleep.material.color.setScalar(.7 + .3 * (.5 + .5 * Math.sin(clock * 1.25)));   // the sleep light, breathing
        grade.uniforms.time.value = clock; composer.render();
      };
      const render = () => { paintScreen(); S.sides.draw(S.camera, true); moveCamera(); renderRoom(); };   // one complete frame, for the first draw and for checks
      const loop = now => {
        if (!alive) return; const dt = Math.min(.05, (now - (last || now)) / 1000); last = now;
        if (visible) {
          clock += dt; tick++; if (C.playing) { run.step(dt); S.sides.step(dt); }
          const moved = moveCamera() || drag !== null, fresh = C.playing && tick % 2 === 0;   // the screen picture changes 30 times a second
          if (fresh) { paintScreen(); S.sides.draw(S.camera); }
          if (moved || fresh || dirty || tick % 8 === 0) {             // otherwise only the sleep light and the grain need a slow refresh
            const t0 = performance.now(); renderRoom(); dirty = false;
            // if a frame's work stays heavy, step down a tier
            cost = cost * .92 + (performance.now() - t0 + (fresh ? 6 : 0)) * .08;
            if (++frames > 50 && cost > 21 && tier < tiers.length - 1) { tier++; frames = 0; cost = 0; size(); }
          }
        }
        raf = requestAnimationFrame(loop);
      };
      render(); raf = requestAnimationFrame(loop);
      const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), hit = new THREE.Vector3();
      const box = (a, b) => new THREE.Box3(new THREE.Vector3(a[0], a[1], a[2]), new THREE.Vector3(b[0], b[1], b[2]));
      const PLACES = { shelf: box([-26, 25, -46], [42, 56, -29]), screen: box([-18, 0, -24], [18, 25, 6]) };
      const under = e => {                                            // which view a point on the picture leads to
        const r = canvas.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2); ray.setFromCamera(ndc, S.camera);
        const found = Object.keys(PLACES).find(k => ray.ray.intersectBox(PLACES[k], hit));
        return found && found !== C.view ? found : 'desk';
      };
      const down = e => { drag = { x: e.clientX, y: e.clientY, n: C.nudge, far: false }; canvas.setPointerCapture(e.pointerId); };
      const move = e => {
        if (!drag) { canvas.style.cursor = under(e) !== C.view ? 'pointer' : 'grab'; return; }
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 8) { drag.far = true; canvas.style.cursor = 'grabbing'; }
        if (drag.far) C.nudge = Math.max(-TURN, Math.min(TURN, drag.n - (e.clientX - drag.x) / canvas.clientWidth * 1.6));
      };
      const up = e => { if (drag && !drag.far && e.type === 'pointerup') { const v = under(e); if (v !== C.view) pickRef.current(v); } drag = null; canvas.style.cursor = 'grab'; };
      canvas.addEventListener('pointerdown', down); canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
      window.addEventListener('resize', size);
      const io = 'IntersectionObserver' in window ? new IntersectionObserver(es => { visible = es[0].isIntersecting; }, { threshold: .15 }) : null; if (io) io.observe(canvas);
      // handy for checking single frames: jump the camera straight to a view
      window.ArcadeSketch = { sides: S.sides, run: run, render: render, ctl: C, jump: v => { C.view = v; const g = VIEWS[v]; cur.target = g.target.slice(); cur.az = g.az; cur.el = g.el; cur.dist = fit(g); } };
      return () => { alive = false; cancelAnimationFrame(raf); window.removeEventListener('resize', size); if (io) io.disconnect(); renderer.dispose();
        canvas.removeEventListener('pointerdown', down); canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerup', up); canvas.removeEventListener('pointercancel', up); };
    }, []);
    const pick = v => { ctl.current.nudge = 0; setView(v); };
    pickRef.current = pick;
    const back = view === 'desk'
      ? h('a', { className: 'chip back', href: '/' }, '\u2190 Back')
      : h('button', { type: 'button', className: 'chip back', onClick: () => pick('desk') }, '\u2190 Back');
    return h(React.Fragment, null,
      h('canvas', { ref: ref, role: 'img', 'aria-label': 'A white laptop on a glossy yellow desk in low window light. Above it, a wooden shelf holds a trailing plant, a framed print, six books, a camera and a mug of pencils. The laptop screen shows a party plot whose rays form a portrait. Far to the left, balloons and dancing shadows in coloured light; far to the right, shelves of library books and a reading lamp.' }),
      back,
      h('div', { className: 'views', role: 'group', 'aria-label': 'Camera view' }, Object.keys(VIEWS).map(v => h('button', { key: v, type: 'button', className: 'chip', 'aria-pressed': view === v, onClick: () => pick(v) }, VIEWS[v].label))),
      h('button', { type: 'button', className: 'chip play', onClick: () => setPlaying(p => !p) }, playing ? 'Pause' : 'Play'),
      failed ? h('p', { className: 'note' }, 'This browser could not start 3D drawing, so the scene is not shown.') : null);
  }

  // Canvas text needs the web fonts first; give them a moment, then draw either way.
  const fonts = ['700 20px "Archivo Narrow"', '600 20px "Archivo Narrow"', '400 15px "Courier Prime"', '700 15px "Courier Prime"', '500 20px "EB Garamond"', '700 20px "EB Garamond"'];
  const loaded = document.fonts && document.fonts.load ? Promise.all(fonts.map(f => document.fonts.load(f))).catch(() => { }) : Promise.resolve();
  const pictures = Promise.all(['wood', 'plaster', 'desk', 'terracotta', 'bookcloth'].map(n => new Promise(done => { const img = new Image(); img.onload = () => { PHOTOS[n] = img; done(); }; img.onerror = done; img.src = 'tex/' + n + '.jpg'; })));
  Promise.all([fetch('rays.json').then(r => r.json()), Promise.race([loaded, new Promise(r => setTimeout(r, 1500))]), Promise.race([pictures, new Promise(r => setTimeout(r, 4000))])]).then(res => {
    ReactDOM.createRoot(document.getElementById('app')).render(h(Sketch, { api: window.ArcadeWatch(res[0]) }));
  }).catch(() => { document.getElementById('app').textContent = 'The ray data did not load. Reload the page to try again.'; });
})();
