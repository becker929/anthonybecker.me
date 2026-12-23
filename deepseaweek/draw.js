// The drawing, and what can be touched. The rules are in src/lib.rs, the numbers in src/numbers.rs,
// the level in src/level.rs. Nothing here decides what happens. It may change freely: old
// recordings still replay.
//
// The level is drawn in depth on the kit's layer under the drawing. Its shapes are made in Blender
// from what the rules call solid (art/make.py writes art.bin). The top of the screen, the stick, the
// buttons and the end of the game are drawn flat, over it.
(() => {
  const MCGUFFINS = [['#ffd23f', '#b8860b'], ['#ff6fa5', '#b0245a'], ['#5fe3d0', '#12806f']];
  const TAU = Math.PI * 2;
  const ease = (u) => 1 - (1 - u) ** 3;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  let BASIN = 125, SURFACE = 40;

  // ---- small maths ------------------------------------------------------------------------
  function rand(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  }
  // A place, a turn to the heading `yaw`, a nose-up `pitch`, a `roll`, and a size
  function mat(x, y, z, yaw, sx, sy, sz, pitch, roll) {
    yaw = yaw || 0; pitch = pitch || 0; roll = roll || 0;
    if (sx === undefined) sx = 1; if (sy === undefined) sy = sx; if (sz === undefined) sz = sx;
    const cy = Math.cos(yaw), sn = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
    // Ry * Rx * Rz
    const r00 = cy * cr + sn * sp * sr, r01 = -cy * sr + sn * sp * cr, r02 = sn * cp;
    const r10 = cp * sr, r11 = cp * cr, r12 = -sp;
    const r20 = -sn * cr + cy * sp * sr, r21 = sn * sr + cy * sp * cr, r22 = cy * cp;
    return new Float32Array([r00 * sx, r10 * sx, r20 * sx, 0, r01 * sy, r11 * sy, r21 * sy, 0, r02 * sz, r12 * sz, r22 * sz, 0, x, y, z, 1]);
  }
  const at = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
  const yawOf = (hx, hz) => Math.atan2(hx, hz);

  // The seabed: nearly flat, as the rules have it, with cliffs round the basin
  function ground(x, z) {
    const r = Math.hypot(x, z), over = Math.max(0, r - (BASIN - 1));
    return -0.35 + 0.4 * Math.sin(x * 0.07) * Math.cos(z * 0.06) + 0.18 * Math.sin(x * 0.19 + z * 0.13) + Math.min(70, over * over * 0.2);
  }

  // ---- shapes -----------------------------------------------------------------------------
  // A shape is a list of corners: place 3, facing 3, colour 3, sway 1.
  function Shape() { this.v = []; }
  // A sheet of points bent by `f(u, v)`, moved by `m`. `col` is a colour or a function of (u, v, point).
  Shape.prototype.sheet = function (m, nu, nv, f, col, sway) {
    const P = [], N = [];
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i <= nu; i++) { P.push([]); for (let j = 0; j <= nv; j++) { const p = at(m, f(i / nu, j / nv)); P[i].push(p); cx += p[0]; cy += p[1]; cz += p[2]; } }
    const n = (nu + 1) * (nv + 1); cx /= n; cy /= n; cz /= n;
    const closed = Math.hypot(P[0][1][0] - P[nu][1][0], P[0][1][1] - P[nu][1][1], P[0][1][2] - P[nu][1][2]) < 1e-4;
    for (let i = 0; i <= nu; i++) {
      N.push([]);
      for (let j = 0; j <= nv; j++) {
        const a = P[i === nu ? (closed ? 1 : nu) : i + 1][j], b = P[i === 0 ? (closed ? nu - 1 : 0) : i - 1][j];
        const c = P[i][Math.min(nv, j + 1)], d = P[i][Math.max(0, j - 1)];
        const ux = a[0] - b[0], uy = a[1] - b[1], uz = a[2] - b[2], vx = c[0] - d[0], vy = c[1] - d[1], vz = c[2] - d[2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
        if (l < 1e-7) { nx = P[i][j][0] - cx; ny = P[i][j][1] - cy; nz = P[i][j][2] - cz; l = Math.hypot(nx, ny, nz) || 1; }
        N[i].push([nx / l, ny / l, nz / l]);
      }
    }
    const put = (i, j) => {
      const p = P[i][j], q = N[i][j], u = i / nu, v = j / nv;
      const c = typeof col === 'function' ? col(u, v, p) : col;
      this.v.push(p[0], p[1], p[2], q[0], q[1], q[2], c[0], c[1], c[2], typeof sway === 'function' ? sway(u, v) : (sway || 0));
    };
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { put(i, j); put(i + 1, j); put(i + 1, j + 1); put(i, j); put(i + 1, j + 1); put(i, j + 1); }
    return this;
  };
  const ballAt = (lump, seed) => (u, v) => {
    const a = u * TAU, b = v * Math.PI, x = Math.cos(a) * Math.sin(b), y = Math.cos(b), z = Math.sin(a) * Math.sin(b);
    const k = lump ? 1 + lump * Math.sin(x * 3.1 + seed) * Math.sin(y * 2.7 + seed * 1.3) * Math.sin(z * 3.7 + seed * 0.7) : 1;
    return [x * k, y * k, z * k];
  };
  Shape.prototype.ball = function (m, col, lump, seed, nu, nv, sway) { return this.sheet(m, nu || 12, nv || 8, ballAt(lump || 0, seed || 0), col, sway); };
  // A tube standing on the ground, `r0` wide at the foot, `r1` at the top, one high
  Shape.prototype.tube = function (m, r0, r1, col, n, sway) {
    return this.sheet(m, n || 8, 3, (u, v) => { const r = r0 + (r1 - r0) * v; return [Math.cos(u * TAU) * r, v, Math.sin(u * TAU) * r]; }, col, sway);
  };
  Shape.prototype.box = function (m, col) {
    const F = [[[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]], [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]]];
    for (const [n, a, b] of F) {
      this.sheet(m, 1, 1, (u, v) => [n[0] * 0.5 + a[0] * (u - 0.5) + b[0] * (v - 0.5), n[1] * 0.5 + a[1] * (u - 0.5) + b[1] * (v - 0.5), n[2] * 0.5 + a[2] * (u - 0.5) + b[2] * (v - 0.5)], col);
    }
    return this;
  };
  // A flat leaf standing up: `w` wide at the foot, one high, leaning by `lean`
  Shape.prototype.leaf = function (m, w, col, sway, lean) {
    return this.sheet(m, 1, 5, (u, v) => [(u - 0.5) * w * (1 - v * 0.7), v, (lean || 0) * v * v], col, (u, v) => sway * v * v);
  };

  Shape.prototype.leaf = function (m, w, col, sway, lean, segs) {
    return this.sheet(m, 1, segs || 5, (u, v) => [(u - 0.5) * w * (1 - v * 0.7), v, (lean || 0) * v * v], col, (u, v) => sway * v * v);
  };
  const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
  const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const I = mat(0, 0, 0);
  const CORAL = [[0.97, 0.45, 0.56], [0.99, 0.62, 0.3], [0.68, 0.44, 0.9], [0.98, 0.8, 0.35], [0.35, 0.8, 0.75]];
  const ROCK = [0.52, 0.5, 0.49], WARM = [0.8, 0.54, 0.4], BASALT = [0.46, 0.43, 0.6], CAVE = [0.36, 0.42, 0.58], MOSS = [0.38, 0.6, 0.38], STONE = [0.9, 0.82, 0.66], WOOD = [0.5, 0.33, 0.2];

  // Light that comes down in shafts, as two crossed sheets each, bright at the top
  function shafts() {
    const S = new Shape(), R = rand(21);
    for (let i = 0; i < 46; i++) {
      const a = R() * TAU, d = Math.sqrt(R()) * BASIN * 0.95, x = Math.cos(a) * d, z = Math.sin(a) * d, w = 3 + R() * 7, low = 3 + R() * 12, H = SURFACE - low, b = 0.5 + R() * 0.5;
      for (const turn of [0, 1.57]) { const dx = Math.cos(a + turn), dz = Math.sin(a + turn);
        S.sheet(I, 2, 3, (u, v) => [x + dx * (u - 0.5) * w * (0.5 + 0.5 * v) - 0.3 * (1 - v) * H, low + v * H, z + dz * (u - 0.5) * w * (0.5 + 0.5 * v) - 0.2 * (1 - v) * H], (u, v) => { const k = u === 0.5 ? b * v * Math.min(1, (1 - v) * 6) : 0; return [k * 0.9, k, k * 0.95]; }); }
    }
    return S;
  }
  // Small bits that hang in the water, as points
  function snow() {
    const S = new Shape(), R = rand(31);
    for (let i = 0; i < 1500; i++) { const a = R() * TAU, d = Math.sqrt(R()) * BASIN; S.v.push(Math.cos(a) * d, 1 + R() * 37, Math.sin(a) * d, 0, 1, 0, 1, 1, 1, 0.5 + R()); }
    return S;
  }
  const spark = () => { const S = new Shape(); S.v.push(0, 0, 0, 0, 1, 0, 1, 1, 1, 0); return S; };
  // Light for rewards. Each is bright where it starts and fades to nothing, and is added to what is behind it.
  // Rays from a middle, flat, to be turned to face the eye
  function burst() {
    const S = new Shape(), R = rand(5);
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * TAU, long = i % 2 ? 0.55 + R() * 0.15 : 1, w = i % 2 ? 0.05 : 0.075, p = (ang, r) => [Math.cos(ang) * r, Math.sin(ang) * r, 0];
      for (const q of [[p(a - w, 0.16), 1], [p(a + w, 0.16), 1], [p(a, long), 0]]) S.v.push(...q[0], 0, 0, 1, q[1], q[1], q[1], 0);
    }
    return S;
  }
  // A ring lying flat, one across
  const ringFx = () => new Shape().sheet(I, 56, 2, (u, v) => [Math.cos(u * TAU) * (0.8 + 0.2 * v), 0, Math.sin(u * TAU) * (0.8 + 0.2 * v)], (u, v) => (v === 0.5 ? [1, 1, 1] : [0, 0, 0]));
  // A beam standing up, one high, wider at the top
  const beam = () => new Shape().sheet(I, 28, 4, (u, v) => [Math.cos(u * TAU) * (0.7 + 1.5 * v), v, Math.sin(u * TAU) * (0.7 + 1.5 * v)], (u, v) => { const k = (1 - v) ** 1.6 * Math.min(1, v * 8); return [k, k, k]; });
  // A cloud of points, one across
  function sparks() {
    const S = new Shape(), R = rand(8);
    for (let i = 0; i < 90; i++) { const a = R() * TAU, b = Math.acos(2 * R() - 1), r = 0.35 + 0.65 * R(); S.v.push(Math.sin(b) * Math.cos(a) * r, Math.cos(b) * r, Math.sin(b) * Math.sin(a) * r, 0, 1, 0, 1, 1, 1, 0); }
    return S;
  }
  const plane = () => new Shape().sheet(I, 1, 1, (u, v) => [(u - 0.5) * 900, 0, (v - 0.5) * 900], [1, 1, 1]);
  const round = (nu, nv) => new Shape().ball(mat(0, 0, 0), [1, 1, 1], 0, 0, nu || 12, nv || 8);

  // ---- the graphics -----------------------------------------------------------------------
  // Every frame is drawn four times over: once from the sun, to know what is in shadow; once for real,
  // into a picture that can hold light brighter than white; then that picture is worked on (glow round
  // bright things, rays from the sun, dark in the creases, the lens); and last its edges are smoothed.
  //
  // One program draws every thing. uKind: 0 lit, 1 the far water, 2 the surface from below,
  // 3 plain colour (light shafts), 4 points.
  // Every corner is 24 bytes: place (3 x 2 bytes, inside the shape's own box), light (2 bytes: sun and
  // shade), facing (3 bytes) and sway (1), colour (3) and glow (1), what it is made of (rough, metal,
  // thin, spare), and keep (not tinted), wiggle, and two spare.
  const VS = `#version 300 es
    layout(location=0) in vec4 aP; layout(location=1) in vec4 aN; layout(location=2) in vec4 aC; layout(location=3) in vec4 aM; layout(location=4) in vec4 aK;
    uniform mat4 uVP, uM, uSunVP; uniform vec3 uLo, uSize; uniform float uT, uPt; uniform vec4 uWig, uPath;
    // The dragon's way round the ruins, and which way it runs there
    vec3 way(float u) { return vec3(84.0 + 28.0 * sin(u), 22.0 + 3.0 * sin(u * 3.0), -24.0 + 26.0 * sin(u * 2.0)); }
    vec3 wayD(float u) { return vec3(28.0 * cos(u), 9.0 * cos(u * 3.0), 52.0 * cos(u * 2.0)); }
    out vec3 vN, vW, vO; out vec4 vC, vM, vS; out vec2 vL; out float vKeep;
    void main() {
      vec3 o = aP.xyz * uSize + uLo;
      float bend = sin(uWig.x + (o.z + o.y) * uWig.y) * aK.y * uWig.z;
      if (uWig.w < 0.5) o.x += bend; else o.y += bend;
      vec4 w = uM * vec4(o, 1.0); vec3 n = mat3(uM) * aN.xyz;
      if (uPath.z > 0.5) {
        // A long thing made straight is laid along the way: each corner goes as far along as it is from the nose
        float u = uPath.x, step = o.z * uPath.y / 12.0;
        for (int i = 0; i < 12; i++) u += step / length(wayD(u));
        vec3 T = normalize(wayD(u)), S = normalize(cross(vec3(0.0, 1.0, 0.0), T)), Up = cross(T, S);
        float lean = sin(uT * 1.1 + o.z * 0.16) * 0.22;                     // it rolls a little as it goes
        vec3 S2 = S * cos(lean) + Up * sin(lean), U2 = Up * cos(lean) - S * sin(lean);
        w = vec4(way(u) + (S2 * o.x + U2 * o.y) * uPath.y + Up * sin(uT * 1.3 + o.z * 0.24) * 0.7, 1.0);
        n = S2 * aN.x + U2 * aN.y + T * aN.z;
      }
      float sway = aN.w * 2.0;
      w.x += sin(uT * 1.3 + w.x * 0.31 + w.z * 0.27 + w.y * 0.2) * sway;
      w.z += cos(uT * 1.1 + w.x * 0.23 + w.y * 0.17) * sway * 0.6;
      float l = floor(aP.w * 65535.0 + 0.5);
      vL = vec2(floor(l / 256.0), mod(l, 256.0)) / 255.0;
      vW = w.xyz; vO = o; vN = n; vC = aC; vM = aM; vKeep = aK.x; vS = uSunVP * w;
      gl_Position = uVP * w; gl_PointSize = max(1.0, uPt / gl_Position.w);
    }`;
  const FS_SHADOW = `#version 300 es
    precision highp float; void main() {}`;
  const FS = `#version 300 es
    precision highp float; precision highp sampler2DShadow;
    uniform vec3 uEye, uTint;
    uniform float uTime, uGlow, uA, uKind, uDetail, uBump, uGrain, uSandy, uLocal, uSpan, uHud;
    uniform sampler2D uTex, uCaus, uLight; uniform sampler2DShadow uShadow;
    in vec3 vN, vW, vO; in vec4 vC, vM, vS; in vec2 vL; in float vKeep;
    out vec4 o;
    const vec3 SUN = vec3(0.2822, 0.9407, 0.1881);
    // The colour of far water, looking along d: dark below, lighter level, bright toward the sun
    vec3 water(vec3 d) {
      vec3 c = mix(vec3(0.012, 0.10, 0.21), vec3(0.06, 0.36, 0.52), smoothstep(-0.7, 0.2, d.y));
      c = mix(c, vec3(0.20, 0.62, 0.78), smoothstep(0.1, 0.9, d.y));
      return c + vec3(0.08, 0.14, 0.12) * pow(max(0.0, dot(d, SUN)), 3.0) + (uEye.y - 14.0) * vec3(0.001, 0.0028, 0.0028);
    }
    // Light that the waves gather into moving lines. It slides along the sun's way, so it holds on walls.
    float caustic(vec3 p) {
      vec2 uv = (p.xz - SUN.xz * (p.y / SUN.y)) * 0.05;
      float a = texture(uCaus, uv + uTime * vec2(0.012, 0.007)).r, b = texture(uCaus, uv * 1.31 - uTime * vec2(0.009, 0.013)).r;
      return min(a, b) * 1.5 + (a + b) * 0.12;
    }
    float haze(float dist) { return 1.0 - exp(-pow(dist / 112.0, 2.2)); }
    float hash(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
    // How much of the sun reaches here, by the picture taken from the sun; and how far that picture can be trusted
    vec2 shadowed(float ndl) {
      if (uHud > 0.5) return vec2(1.0, 0.0);
      vec3 p = vS.xyz / vS.w * 0.5 + 0.5;
      float edge = max(abs(p.x - 0.5), abs(p.y - 0.5));
      if (edge > 0.5 || p.z > 1.0 || p.z < 0.0) return vec2(1.0, 0.0);
      float bias = 0.0007 + 0.0022 * (1.0 - ndl), turn = hash(gl_FragCoord.xy) * 6.2832, sum = 0.0;
      for (int i = 0; i < 16; i++) {
        float r = sqrt((float(i) + 0.5) / 16.0) * 2.8 / 4096.0, t = turn + float(i) * 2.39996;
        sum += texture(uShadow, vec3(p.xy + vec2(cos(t), sin(t)) * r, p.z - bias));
      }
      return vec2(sum / 16.0, 1.0 - smoothstep(0.43, 0.5, edge));
    }
    // The surface picture, read along all three axes and mixed by which way the surface faces
    vec4 three(vec3 p, vec3 w) {
      vec4 tx = texture(uTex, p.zy), ty = texture(uTex, p.xz), tz = texture(uTex, p.xy);
      vec3 b = vec3(0.0, tx.y - 0.5, tx.x - 0.5) * w.x + vec3(ty.x - 0.5, 0.0, ty.y - 0.5) * w.y + vec3(tz.x - 0.5, tz.y - 0.5, 0.0) * w.z;
      return vec4(b, tx.a * w.x + ty.a * w.y + tz.a * w.z);
    }
    void main() {
      vec3 toEye = uEye - vW; float dist = length(toEye); vec3 v = toEye / dist;
      if (uHud > 0.5) dist = 7.0; // drawn over the screen: no water between it and the eye
      vec3 far = water(-v);
      if (uKind > 3.5) { float d = 1.0 - smoothstep(0.15, 0.5, length(gl_PointCoord - 0.5)); o = vec4(vC.rgb * uTint * 1.6, d * uA * clamp(1.4 - dist / 70.0, 0.0, 1.0)); return; }
      if (uKind > 2.5) { o = vec4(vC.rgb * uTint * 1.5, uA * clamp(1.5 - dist / 120.0, 0.0, 1.0)); return; }
      if (uKind > 1.5) {
        // From below, the surface is a bright round window straight up, and a dark mirror further out
        float rip = texture(uCaus, vW.xz * 0.013 + uTime * vec2(0.01, 0.006)).r + texture(uCaus, vW.xz * 0.021 - uTime * vec2(0.007, 0.011)).r;
        float window = smoothstep(0.6, 0.76, -v.y + (rip - 0.5) * 0.14);
        vec3 sky = vec3(0.5, 0.82, 0.94) * 2.6 + vec3(1.0, 0.95, 0.8) * (pow(max(0.0, dot(-v, SUN)), 90.0) * 60.0 + rip * 1.4);
        vec3 mirror = vec3(0.03, 0.19, 0.29) + vec3(0.16, 0.4, 0.44) * rip * rip * 0.5;
        o = vec4(mix(mix(mirror, sky, window), far, haze(dist)), 1.0); return;
      }
      if (uKind > 0.5) { o = vec4(far, 1.0); return; }

      vec3 n = normalize(vN), flatN = n;
      if (dot(n, v) < -0.15) n = -n;
      vec3 base = mix(vC.rgb * uTint, vC.rgb, vKeep);
      float rough = vM.x, metal = vM.y, thin = vM.z, sunB = vL.x, shade = vL.y;
      vec3 q = mix(vW, vO, uLocal);
      if (uSandy > 0.5) {
        vec4 lm = texture(uLight, vW.xz / uSpan + 0.5); sunB = lm.r; shade = lm.a;
        vec4 d = texture(uTex, vW.xz * uDetail) * 0.65 + texture(uTex, vW.xz * uDetail * 3.7 + 0.37) * 0.35;
        base *= 1.0 + uGrain * (d.a - 0.5);
        n = normalize(n + vec3(d.x - 0.5, 0.0, d.y - 0.5) * uBump);
      } else if (uDetail > 0.0) {
        vec3 w = n * n;
        vec4 d = three(q * uDetail, w) * 0.62 + three(q * uDetail * 4.3 + 0.37, w) * 0.38;
        base *= 1.0 + uGrain * (d.a - 0.5);
        rough = clamp(rough + (0.5 - d.a) * 0.35 * uGrain, 0.03, 1.0);
        n = normalize(n + d.xyz * uBump);
      }
      float deep = uHud > 0.5 ? 0.1 : clamp((40.0 - vW.y) / 40.0, 0.0, 1.0);
      vec3 sunCol = vec3(1.5, 1.36, 1.12) * exp(-deep * vec3(0.5, 0.16, 0.08)); // red is lost first on the way down
      float ndl0 = dot(n, SUN), ndl = max(0.0, ndl0), ndv = max(0.001, dot(n, v));
      vec2 sm = shadowed(max(0.0, dot(flatN, SUN)));
      float sun = mix(sunB, sm.x, sm.y);
      float ca = caustic(vW) * (0.6 + 0.7 * (1.0 - deep));
      vec3 sunL = sunCol * sun * (0.36 + 2.5 * ca);
      vec3 sky = mix(vec3(0.15, 0.25, 0.35), vec3(0.38, 0.62, 0.74), n.y * 0.5 + 0.5) * (0.75 + 0.5 * (1.0 - deep));
      float ao = shade * (0.35 + 0.65 * shade);
      vec3 body = base * (1.0 - metal * 0.6), F0 = mix(vec3(0.04), base, metal);
      vec3 lit = body * (sky * ao + sunL * mix(ndl, 0.4 + 0.6 * abs(ndl0), thin));
      lit += body * sunL * thin * 0.9 * pow(max(0.0, dot(-v, SUN)), 2.0); // light coming through thin things
      // the sun's own highlight
      vec3 h = normalize(SUN + v); float a2 = max(0.0006, pow(rough, 4.0)), ndh = max(0.0, dot(n, h));
      float D = a2 / (3.1416 * pow(ndh * ndh * (a2 - 1.0) + 1.0, 2.0));
      vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(0.0, dot(h, v)), 5.0);
      lit += sunL * ndl * min(D, 60.0) * F * 0.25;
      // what the surface mirrors: the water round it, and the bright window overhead
      vec3 r = reflect(-v, n);
      vec3 env = water(r) * 1.3 + vec3(0.6, 0.9, 1.0) * smoothstep(0.55, 0.9, r.y) * (1.6 - deep);
      env = mix(env, vec3(dot(env, vec3(0.3, 0.5, 0.2)) * 1.25), metal * 0.75); // metal keeps its own colour: it mirrors the light, not the blue
      vec3 Fe = F0 + (max(vec3(1.0 - rough), F0) - F0) * pow(1.0 - ndv, 5.0);
      lit += env * Fe * ao * (1.0 - rough * 0.6);
      // a lamp at the eye: near things get their colours back, as they do for a diver
      float lamp = 0.62 * exp(-dist / 20.0), Dl = a2 / (3.1416 * pow(ndv * ndv * (a2 - 1.0) + 1.0, 2.0));
      lit += vec3(1.0, 0.88, 0.7) * lamp * (body * (0.25 + 0.75 * ndv) + F0 * min(Dl, 12.0) * 0.05);
      lit += pow(1.0 - ndv, 3.0) * vec3(0.03, 0.08, 0.1) * shade;
      lit += base * (vC.a * 3.2 + uGlow * 1.4);
      float f = haze(dist), alpha = uA;
      if (uA < 0.999) alpha = mix(uA, 1.0, pow(1.0 - ndv, 2.5) * 0.85); // glass and jelly show most at their edges
      if (uHud > 0.5) { vec3 c = lit * 0.9; o = vec4(clamp(c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0), alpha); return; }
      o = vec4(mix(lit * mix(vec3(1.0), vec3(0.5, 0.86, 1.0), f), far, f), alpha);
    }`;

  // The programs that work on the finished picture. Each draws one triangle that covers the screen.
  const VS_FULL = `#version 300 es
    out vec2 vUV; void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); vUV = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
  const HEAD = `#version 300 es
    precision highp float; in vec2 vUV; out vec4 o; uniform sampler2D uSrc; uniform vec2 uPx;
    float hash(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`;
  const POST = {
    // half the size; the first time, only what is brighter than white is kept
    down: `uniform float uFirst; void main() {
      vec3 c = (texture(uSrc, vUV + uPx * vec2(-1, -1)).rgb + texture(uSrc, vUV + uPx * vec2(1, -1)).rgb + texture(uSrc, vUV + uPx * vec2(-1, 1)).rgb + texture(uSrc, vUV + uPx * vec2(1, 1)).rgb) * 0.25;
      if (uFirst > 0.5) c *= smoothstep(0.85, 2.4, max(c.r, max(c.g, c.b)));
      o = vec4(min(c, vec3(40.0)), 1.0); }`,
    up: `void main() { o = vec4((texture(uSrc, vUV + uPx * vec2(-0.5, -0.5)).rgb + texture(uSrc, vUV + uPx * vec2(0.5, -0.5)).rgb + texture(uSrc, vUV + uPx * vec2(-0.5, 0.5)).rgb + texture(uSrc, vUV + uPx * vec2(0.5, 0.5)).rgb) * 0.25, 1.0); }`,
    // how shut-in each spot is, from how far away the picture is at the spots round it
    shade: `uniform vec2 uNF, uTan; uniform float uAspect;
      float lin(float d) { return 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - (2.0 * d - 1.0) * (uNF.y - uNF.x)); }
      vec3 pos(vec2 uv) { float z = lin(texture(uSrc, uv).r); return vec3((uv * 2.0 - 1.0) * uTan * z, -z); }
      void main() {
        vec3 p = pos(vUV); if (-p.z > 150.0) { o = vec4(1.0); return; }
        vec3 n = normalize(cross(dFdx(p), dFdy(p)));
        float rad = 1.3 / (-p.z * uTan.y * 2.0), turn = hash(gl_FragCoord.xy) * 6.2832, occ = 0.0;
        for (int i = 0; i < 20; i++) {
          float r = sqrt((float(i) + 0.5) / 20.0), t = turn + float(i) * 2.39996;
          vec3 d = pos(vUV + vec2(cos(t) / uAspect, sin(t)) * r * rad) - p; float l2 = dot(d, d);
          occ += max(0.0, dot(n, d) / sqrt(l2 + 1e-4) - 0.15) / (1.0 + l2 * 0.7);
        }
        o = vec4(mix(clamp(1.0 - occ / 20.0 * 2.4, 0.0, 1.0), 1.0, smoothstep(50.0, 150.0, -p.z))); }`,
    // rays from the sun: every bright spot is smeared away from where the sun is on the screen
    rays: `uniform vec2 uSunAt; uniform float uOn; void main() {
      vec2 step = (uSunAt - vUV) / 48.0 * 0.9; vec2 uv = vUV + step * hash(gl_FragCoord.xy); vec3 sum = vec3(0.0); float w = 1.0;
      for (int i = 0; i < 48; i++) { vec3 c = (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) ? vec3(0.0) : texture(uSrc, uv).rgb; sum += c * smoothstep(2.2, 5.0, max(c.r, max(c.g, c.b))) * w; w *= 0.965; uv += step; }
      o = vec4(min(sum / 48.0, vec3(6.0)) * uOn, 1.0); }`,
    // put it together, as a lens and a film would
    lens: `uniform sampler2D uBloom, uRays, uShade; uniform float uTime, uOver;
      vec3 tone(vec3 c) { c *= 0.95; return clamp(c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0); }
      void main() {
        vec2 uv = vUV + vec2(sin(vUV.y * 17.0 + uTime * 1.3), cos(vUV.x * 13.0 + uTime * 1.1)) * 0.0011; // the water bends the view a little
        vec2 c = uv - 0.5; float r2 = dot(c, c);
        vec3 col = vec3(texture(uSrc, uv + c * r2 * 0.014).r, texture(uSrc, uv).g, texture(uSrc, uv - c * r2 * 0.014).b);
        float sh = (texture(uShade, uv + uPx * vec2(-1.5, -1.5)).r + texture(uShade, uv + uPx * vec2(1.5, -1.5)).r + texture(uShade, uv + uPx * vec2(-1.5, 1.5)).r + texture(uShade, uv + uPx * vec2(1.5, 1.5)).r) * 0.25;
        col *= mix(1.0, sh, 0.6);
        col += texture(uBloom, uv).rgb * 0.075 + texture(uRays, uv).rgb * 0.5;
        col = tone(col);
        float l = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(vec3(l), col, 1.1);                                       // a little more colour
        col = mix(col, col * vec3(0.94, 1.0, 1.06), 1.0 - l);                // cool shadows, warm lights
        col = mix(col, vec3(l) * vec3(0.22, 0.42, 0.6), uOver * 0.8);         // dim and blue behind the end of the game
        col *= 1.0 - r2 * (0.75 + uOver);                                    // darker toward the corners
        col += (hash(gl_FragCoord.xy + uTime * 60.0) - 0.5) * 0.014;          // grain
        o = vec4(clamp(col, 0.0, 1.0), dot(clamp(col, 0.0, 1.0), vec3(0.299, 0.587, 0.114))); }`,
    // smooth the stair-steps on edges
    edges: `void main() {
      vec3 m = texture(uSrc, vUV).rgb; float lM = texture(uSrc, vUV).a;
      float lNW = texture(uSrc, vUV + uPx * vec2(-1, -1)).a, lNE = texture(uSrc, vUV + uPx * vec2(1, -1)).a, lSW = texture(uSrc, vUV + uPx * vec2(-1, 1)).a, lSE = texture(uSrc, vUV + uPx * vec2(1, 1)).a;
      float lo = min(lM, min(min(lNW, lNE), min(lSW, lSE))), hi = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
      if (hi - lo < max(0.03, hi * 0.1)) { o = vec4(m, 1.0); return; }
      vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
      dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + max((lNW + lNE + lSW + lSE) * 0.03, 0.008)), -8.0, 8.0) * uPx;
      vec3 a = 0.5 * (texture(uSrc, vUV + dir * (1.0 / 3.0 - 0.5)).rgb + texture(uSrc, vUV + dir * (2.0 / 3.0 - 0.5)).rgb);
      vec3 b = 0.5 * a + 0.25 * (texture(uSrc, vUV + dir * -0.5).rgb + texture(uSrc, vUV + dir * 0.5).rgb); float lB = dot(b, vec3(0.299, 0.587, 0.114));
      o = vec4((lB < lo || lB > hi) ? a : b, 1.0); }`,
  };

  // ---- pictures made once, when the page opens: rock, sand ripples, gathered light --------------
  // Noise that repeats, so the pictures can be laid side by side without a seam
  function repeating(period, seed) {
    const R = rand(seed), g = new Float32Array(period * period);
    for (let i = 0; i < g.length; i++) g[i] = R();
    return (x, y) => {
      x = ((x % period) + period) % period; y = ((y % period) + period) % period;
      const x0 = Math.floor(x), y0 = Math.floor(y), x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
      let fx = x - x0, fy = y - y0; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      return (g[y0 * period + x0] * (1 - fx) + g[y0 * period + x1] * fx) * (1 - fy) + (g[y1 * period + x0] * (1 - fx) + g[y1 * period + x1] * fx) * fy;
    };
  }
  function layered(octaves, period, seed) {
    const L = []; for (let o = 0; o < octaves; o++) L.push(repeating(period << o, seed + o * 7));
    return (u, v) => { let s = 0, a = 1, all = 0; for (let o = 0; o < octaves; o++) { const p = period << o; s += a * L[o](u * p, v * p); all += a; a *= 0.5; } return s / all; };
  }
  function picture(gl, size, format, px) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, size, size, 0, format, gl.UNSIGNED_BYTE, px);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const sharp = gl.getExtension('EXT_texture_filter_anisotropic');
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    return tex;
  }
  // A picture of a surface: which way each spot faces (red, green), and how light it is (alpha)
  function surface(gl, size, height, light, steep) {
    const H = new Float32Array(size * size), px = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) H[y * size + x] = height(x / size, y / size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const at = (dx, dy) => H[((y + dy + size) % size) * size + ((x + dx + size) % size)];
      const sx = (at(-1, 0) - at(1, 0)) * steep, sy = (at(0, -1) - at(0, 1)) * steep, l = Math.hypot(sx, sy, 1), o = (y * size + x) * 4;
      px[o] = 127.5 + 127.5 * sx / l; px[o + 1] = 127.5 + 127.5 * sy / l; px[o + 2] = 255 * at(0, 0); px[o + 3] = 255 * clamp(light(x / size, y / size, at(0, 0)), 0, 1);
    }
    return picture(gl, size, gl.RGBA, px);
  }
  function rockPicture(gl) {
    const a = layered(5, 4, 101), b = layered(5, 8, 202), c = layered(4, 6, 303);
    return surface(gl, 512, (u, v) => 0.55 * (1 - Math.abs(2 * a(u, v) - 1)) + 0.45 * b(u, v), (u, v, h) => (0.5 + (c(u, v) - 0.5) * 1.3) * (0.62 + 0.5 * h), 9);
  }
  function sandPicture(gl) {
    const warp = layered(3, 3, 404), grain = layered(4, 32, 505), R = rand(606), speck = new Float32Array(512 * 512).map(() => R());
    return surface(gl, 512, (u, v) => 0.8 * (0.5 + 0.5 * Math.sin(TAU * (u * 9 + 2.2 * (warp(u, v) - 0.5)))) ** 1.6 + 0.2 * grain(u, v),
      (u, v, h) => { const s = speck[Math.floor(v * 512) * 512 + Math.floor(u * 512)]; return 0.5 + 0.35 * (grain(u, v) - 0.5) + 0.14 * (h - 0.4) + (s > 0.992 ? 0.4 : s < 0.012 ? -0.35 : 0); }, 6);
  }
  function causticPicture(gl) {
    const size = 512, px = new Uint8Array(size * size), time = 3.7, k = 0.005;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const qx = x / size * TAU - 250, qy = y / size * TAU - 250;
      let ix = qx, iy = qy, c = 1;
      for (let n = 0; n < 5; n++) {
        const t = time * (1 - 3.5 / (n + 1)), nx = qx + Math.cos(t - ix) + Math.sin(t + iy), ny = qy + Math.sin(t - iy) + Math.cos(t + ix);
        ix = nx; iy = ny;
        c += 1 / Math.hypot(qx / (Math.sin(ix + t) / k), qy / (Math.cos(iy + t) / k));
      }
      c = 1.17 - (c / 5) ** 1.4;
      px[y * size + x] = 255 * clamp(Math.abs(c) ** 6, 0, 1);
    }
    return picture(gl, size, gl.LUMINANCE, px);
  }

  // A shape made here, packed the way the art file packs its own
  function packed(shape) {
    const v = shape.v, n = v.length / 10, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < v.length; i += 10) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[i + k]); hi[k] = Math.max(hi[k], v[i + k]); }
    const size = hi.map((h, k) => Math.max(1e-3, h - lo[k])), bytes = new ArrayBuffer(n * 24), d = new DataView(bytes);
    for (let i = 0, o = 0; i < v.length; i += 10, o += 24) {
      for (let k = 0; k < 3; k++) d.setUint16(o + k * 2, Math.round((v[i + k] - lo[k]) / size[k] * 65535), true);
      d.setUint16(o + 6, 0xffff, true);
      for (let k = 0; k < 3; k++) d.setInt8(o + 8 + k, Math.round(clamp(v[i + 3 + k], -1, 1) * 127));
      d.setInt8(o + 11, Math.round(clamp(v[i + 9] / 2, 0, 1) * 127));
      const most = Math.max(v[i + 6], v[i + 7], v[i + 8]);
      for (let k = 0; k < 3; k++) d.setUint8(o + 12 + k, Math.round(clamp(v[i + 6 + k], 0, 1) * 255));
      d.setUint8(o + 15, Math.round(clamp(most - 1, 0, 1) * 255));
      d.setUint8(o + 16, 20); // smooth as glass: the shapes made here are bubbles and the helmet
    }
    return { bytes, n, lo, size };
  }

  function setup(gl) {
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src.slice(0, 200)); return s; };
    const program = (vs, fs, names) => {
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const U = { prog: p }; for (const n of names) U[n] = gl.getUniformLocation(p, n);
      return U;
    };
    const names = ['uVP', 'uM', 'uSunVP', 'uLo', 'uSize', 'uT', 'uTime', 'uPt', 'uWig', 'uPath', 'uEye', 'uTint', 'uGlow', 'uA', 'uKind', 'uDetail', 'uBump', 'uGrain', 'uSandy', 'uLocal', 'uSpan', 'uHud', 'uTex', 'uCaus', 'uLight', 'uShadow'];
    const U = program(VS, FS, names), US = program(VS, FS_SHADOW, names), post = {};
    for (const k in POST) post[k] = program(VS_FULL, HEAD + POST[k], ['uSrc', 'uPx', 'uFirst', 'uNF', 'uTan', 'uAspect', 'uSunAt', 'uOn', 'uBloom', 'uRays', 'uShade', 'uTime', 'uOver']);
    // A shape's corners, ready to draw
    const ready = (bytes, index) => {
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STATIC_DRAW);
      [gl.UNSIGNED_SHORT, gl.BYTE, gl.UNSIGNED_BYTE, gl.UNSIGNED_BYTE, gl.UNSIGNED_BYTE].forEach((type, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, type, true, 24, [0, 8, 12, 16, 20][i]); });
      if (index) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW); }
      gl.bindVertexArray(null);
      return vao;
    };
    const buf = (shape) => { const p = packed(shape); return { vao: ready(p.bytes), n: p.n, lo: p.lo, size: p.size }; };
    const parts = { round: buf(round(32, 20)), small: buf(round(14, 9)), sky: buf(round(12, 8)), plane: buf(plane()), spark: buf(spark()), burst: buf(burst()), ringFx: buf(ringFx()), beam: buf(beam()), sparks: buf(sparks()) };
    parts.spark.points = true; parts.sparks.points = true;
    const tex = { rock: rockPicture(gl), sand: sandPicture(gl), caustic: causticPicture(gl) };
    // The picture taken from the sun
    const SHADOW = 4096, shadow = { tex: gl.createTexture(), fb: gl.createFramebuffer(), size: SHADOW };
    gl.bindTexture(gl.TEXTURE_2D, shadow.tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadow.tex, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const bright = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    return { U, US, post, ready, buf, parts, tex, shadow, bright, empty: gl.createVertexArray(), art: null, back: 15, up: 5.5, tilt: 0, last: 0, ms: 16.7 };
  }

  // A picture to draw into, of a size, that can hold light brighter than white if this machine can
  function target(gl, G, w, h, kind) {
    const t = { w, h, tex: gl.createTexture(), fb: gl.createFramebuffer() };
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, kind === 'plain' || !G.bright ? gl.RGBA8 : gl.RGBA16F, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
    if (kind === 'deep') {
      t.depth = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t.depth);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, w, h);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t.depth, 0);
    }
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('this machine cannot make a picture to draw into: ' + kind);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return t;
  }
  function targets(gl, G, W, H) {
    if (G.at && G.at.w === W && G.at.h === H) return G.at;
    if (G.at) for (const t of G.at.all) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); if (t.depth) gl.deleteTexture(t.depth); }
    const half = (n) => Math.max(1, Math.round(n / 2));
    const at = { w: W, h: H, scene: target(gl, G, W, H, 'deep'), ldr: target(gl, G, W, H, 'plain'), shade: target(gl, G, half(W), half(H), 'plain'), rays: target(gl, G, half(half(W)), half(half(H))), bloom: [] };
    let w = W, h = H;
    for (let i = 0; i < 6; i++) { w = half(w); h = half(h); at.bloom.push(target(gl, G, w, h)); }
    at.all = [at.scene, at.ldr, at.shade, at.rays, ...at.bloom];
    return (G.at = at);
  }

  // The level's shapes and the things that move come ready-made from Blender, in art.bin: see art/make.py
  function readArt(gl, G, bytes) {
    const n = new DataView(bytes).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, n))), base = 4 + n;
    const art = { rock: [], built: [], sand: [], growth: [], glow: [], part: {}, triangles: 0 };
    for (const p of head.pieces) {
      const b = { vao: G.ready(new Uint8Array(bytes, base + p.v[0], p.v[1] * 24), new Uint32Array(bytes, base + p.i[0], p.i[1])), indexed: true, n: p.i[1], lo: p.lo, size: p.size, x: p.mid[0], z: p.mid[1], reach: p.reach };
      if (p.group.startsWith('part:')) art.part[p.group.slice(5)] = b;
      else { art[p.group].push(b); art.triangles += p.i[1] / 3; }
    }
    const L = head.light, px = new Uint8Array(bytes, base + L.at, L.size * L.size * 2);
    art.light = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, art.light);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE_ALPHA, L.size, L.size, 0, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, px);
    for (const [k, val] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, val);
    art.span = L.span;
    return art;
  }

  // Where the wandering animals are at time `t`. Only to look at: the rules know nothing of them.
  const SCHOOLS = [
    { x: 5, z: 12, r: 14, y: 8, n: 14, speed: 0.22, size: 0.9, tint: [0.55, 0.75, 1], kind: 'fish' },
    { x: 56, z: 56, r: 24, y: 13, n: 12, speed: -0.3, size: 1.1, tint: [1, 0.5, 0.12], kind: 'banded' },
    { x: -66, z: 58, r: 20, y: 15, n: 12, speed: 0.26, size: 1.1, tint: [1, 0.86, 0.2], kind: 'tang' },
    { x: 0, z: -110, r: 9, y: 6, n: 8, speed: -0.42, size: 0.8, tint: [0.3, 0.5, 1], kind: 'banded' },
    { x: -86, z: -22, r: 17, y: 7, n: 10, speed: 0.33, size: 0.95, tint: [0.4, 0.95, 0.6], kind: 'tang' },
    { x: 84, z: -10, r: 26, y: 21, n: 14, speed: 0.2, size: 1, tint: [0.85, 0.9, 1], kind: 'fish' },
    { x: -11, z: 84, r: 3.5, y: 8, n: 7, speed: 0.5, size: 0.7, tint: [1, 0.4, 0.4], kind: 'fish' },
    { x: 66, z: -82, r: 15, y: 25, n: 10, speed: -0.25, size: 1, tint: [0.3, 0.55, 1], kind: 'tang' },
    { x: -38, z: -42, r: 14, y: 13, n: 8, speed: 0.3, size: 0.9, tint: [1, 0.7, 0.5], kind: 'fish' },
    { x: 0, z: 0, r: 72, y: 24, n: 5, speed: 0.05, size: 3.6, tint: [1, 1, 1], kind: 'tuna' },
  ];
  const JELLIES = [[-20, 20, 0], [14, -30, 1], [-52, -10, 2], [30, 8, 0], [-48, 22, 1], [44, 22, 2], [-30, -64, 0], [22, 36, 1], [-104, 20, 2], [24, -58, 0], [100, 30, 1],
    [-70, -64, 2], [40, -110, 0], [-40, 100, 1], [30, 96, 2], [108, -64, 0]];
  const JELLY = [[1, 0.55, 0.85], [0.6, 0.7, 1], [0.7, 1, 0.9]];
  const PRIZE_LIGHT = [[1, 0.8, 0.35], [1, 0.45, 0.6], [0.45, 1, 0.9]]; // the light each prize gives off

  // The camera stays behind and above. When something is in the way it tries higher, then lower, and
  // only then comes closer.
  const VIEWS = [[15, 5.5], [14, 10], [12, 2.2], [11, 15], [8, 1.5], [7, 20]];
  function camera(G, F, x, y, z, cx, cz, jump) {
    const near = F.solids.filter((q) => Math.hypot(q[0] - x, q[1] - z) < 24 + q[2]);
    const shut = (px, py, pz) => {
      if (py < ground(px, pz) + 0.8 || py > SURFACE - 1.2) return true;
      for (const q of near) if (py > q[3] - 0.9 && py < q[4] + 0.9 && Math.hypot(px - q[0], pz - q[1]) < Math.min(q[2] * 1.1 + 0.5, q[2] + 1.2)) return true;
      return false;
    };
    const free = (b, u) => { for (let k = 1; k <= 10; k++) if (shut(x - cx * b * k / 10, y + u * k / 10, z - cz * b * k / 10)) return (k - 1) / 10; return 1; };
    let pick = VIEWS.find(([b, u]) => free(b, u) === 1);
    if (!pick) { let best = 0; for (const [b, u] of VIEWS) { const k = free(b, u); if (k * b > best) { best = k * b; pick = [b * Math.max(0.25, k), u * Math.max(0.25, k)]; } } }
    if (!pick) pick = [3.5, 1.4];
    G.back += (pick[0] - G.back) * 0.1; G.up += (pick[1] - G.up) * 0.1;
    // At once, with no easing, after a jump to somewhere new, and when easing would put the eye inside something
    if (jump || shut(x - cx * G.back, y + G.up, z - cz * G.back)) { G.back = pick[0]; G.up = pick[1]; }
    return [x - cx * G.back, Math.min(SURFACE - 1, y + G.up), z - cz * G.back];
  }
  // The top of whatever is under a point: the seabed, or something solid
  function under(F, x, y, z) {
    let top = ground(x, z);
    for (const q of F.solids) if (q[4] <= y + 0.5 && q[4] > top && Math.hypot(x - q[0], z - q[1]) < q[2] * 0.95) top = q[4] + 0.2;
    return top;
  }

  // A big shape cut into square pieces of the level, so that only the pieces in sight are drawn
  const PIECE = 50;
  function pieces(G, shape, points) {
    const by = new Map(), v = shape.v, n = points ? 10 : 30;
    for (let i = 0; i < v.length; i += n) {
      const key = `${Math.floor(v[i] / PIECE)},${Math.floor(v[i + 2] / PIECE)}`;
      let c = by.get(key); if (!c) by.set(key, c = []);
      for (let k = 0; k < n; k++) c.push(v[i + k]);
    }
    return [...by.entries()].map(([key, arr]) => { const [px, pz] = key.split(',').map(Number), b = G.buf({ v: arr }); b.x = (px + 0.5) * PIECE; b.z = (pz + 0.5) * PIECE; b.reach = 44; b.points = points; return b; });
  }
  const DRIVEN = /driven|film/.test(location.hash);

  // For looking at one made thing by itself: #show=duck. &zoom=4 comes closer, &end=1 looks at its nose end, &end=-1 at its tail, &still stops it turning.
  const SHOW = (/show=(\w+)/.exec(location.hash) || [])[1], ZOOM = +(/zoom=([\d.]+)/.exec(location.hash) || [0, 1])[1], END = +(/end=(-?[\d.]+)/.exec(location.hash) || [0, 0])[1];
  const TURN = (/turn=(-?[\d.]+)/.exec(location.hash) || [])[1], TILT = +(/tilt=(-?[\d.]+)/.exec(location.hash) || [0, 0])[1];
  const SUN = [0.2822, 0.9407, 0.1881];
  function scene(gl, G, F, s, f, t, a) {
    const { parts } = G;
    if (!G.art) {
      BASIN = F.basin; SURFACE = F.surface;
      const t0 = performance.now();
      G.art = readArt(gl, G, f.files.art); Object.assign(parts, G.art.part); parts.prize = [parts.prize0, parts.prize1, parts.prize2];
      G.shafts = pieces(G, shafts()); G.snow = pieces(G, snow(), true);
      G.made = Math.round(performance.now() - t0); G.all = G.art.triangles;
    }
    const art = G.art;
    { const nowMs = performance.now(), gap = nowMs - G.last; G.last = nowMs; if (gap < 500) G.ms = G.ms * 0.95 + gap * 0.05; }
    const P = f.prev && f.prev.y !== undefined && Math.hypot(f.prev.x - s.x, f.prev.z - s.z) < 5 ? f.prev : s, mix = (p, q) => p + (q - p) * a;
    const norm = (x, z) => { const d = Math.hypot(x, z) || 1; return [x / d, z / d]; };
    const x = mix(P.x, s.x), sy = mix(P.y, s.y), z = mix(P.z, s.z), [hx, hz] = norm(mix(P.hx, s.hx), mix(P.hz, s.hz)), [cx, cz] = norm(mix(P.cx, s.cx), mix(P.cz, s.cz));
    const moving = clamp(s.speed / 0.5, 0, 1), y = sy + Math.sin(t * 2.2) * 0.1;
    G.tilt += (clamp(s.climb / 0.45, -1, 1) - G.tilt) * 0.15;

    const eye = camera(G, F, x, sy, z, cx, cz, P === s || !G.seen), ahead = 9 * G.back / 15;
    const look = [x + cx * ahead, sy + 1, z + cz * ahead];
    let fx = look[0] - eye[0], fy = look[1] - eye[1], fz = look[2] - eye[2]; const fl = Math.hypot(fx, fy, fz); fx /= fl; fy /= fl; fz /= fl;
    let sx = fz, sz = -fx; const sl = Math.hypot(sx, sz) || 1; sx /= sl; sz /= sl; // right = up x forward
    const ux = fy * sz, uy = fz * sx - fx * sz, uz = -fy * sx;
    const view = new Float32Array([sx, ux, -fx, 0, 0, uy, -fy, 0, sz, uz, -fz, 0, -(sx * eye[0] + sz * eye[2]), -(ux * eye[0] + uy * eye[1] + uz * eye[2]), fx * eye[0] + fy * eye[1] + fz * eye[2], 1]);
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, k = 1 / Math.tan(0.56), near = 0.4, far = 700;
    const proj = new Float32Array([k / (W / H), 0, 0, 0, 0, k, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]);
    const VP = mul(proj, view);
    G.seen = true;

    // The sun's own view of the ground round the swimmer. It moves in whole steps, so shadows do not crawl.
    const mid = [x + cx * 40, sy, z + cz * 40], half = 95, lf = [-SUN[0], -SUN[1], -SUN[2]];
    let lsx = lf[2], lsz = -lf[0]; const ll = Math.hypot(lsx, lsz); lsx /= ll; lsz /= ll;
    const lux = lf[1] * lsz, luy = lf[2] * lsx - lf[0] * lsz, luz = -lf[1] * lsx;
    { const step = 2 * half / G.shadow.size, ds = lsx * mid[0] + lsz * mid[2], du = lux * mid[0] + luy * mid[1] + luz * mid[2];
      const es = Math.round(ds / step) * step - ds, eu = Math.round(du / step) * step - du;
      mid[0] += lsx * es + lux * eu; mid[1] += luy * eu; mid[2] += lsz * es + luz * eu; }
    const le = [mid[0] + SUN[0] * 160, mid[1] + SUN[1] * 160, mid[2] + SUN[2] * 160];
    const lview = new Float32Array([lsx, lux, -lf[0], 0, 0, luy, -lf[1], 0, lsz, luz, -lf[2], 0, -(lsx * le[0] + lsz * le[2]), -(lux * le[0] + luy * le[1] + luz * le[2]), lf[0] * le[0] + lf[1] * le[1] + lf[2] * le[2], 1]);
    const sunVP = mul(new Float32Array([1 / half, 0, 0, 0, 0, 1 / half, 0, 0, 0, 0, -2 / 329, 0, 0, 0, -331 / 329, 1]), lview);

    // the swimmer, and the tool: it goes back, comes down, and lands when the rules say the hit lands
    const since = s.swing_at ? s.steps + a - s.swing_at : 99;
    let swing = 0.5, strike = 0;
    if (since < F.swing) {
      const u = since / F.land;
      if (u < 0.4) swing = 0.5 - 0.9 * (u / 0.4);
      else if (u < 1) { strike = ((u - 0.4) / 0.6) ** 2; swing = -0.4 + 1.85 * strike; }
      else { strike = 1 - ease(clamp((since - F.land - 1.5) / (F.swing - F.land - 1.5), 0, 1)); swing = 0.5 + 0.95 * strike; }
    }
    const yaw = yawOf(hx, hz), pitch = -0.08 * moving - 0.4 * G.tilt + 0.16 * strike, body = mat(x, y, z, yaw, 1, 1, 1, pitch, Math.sin(t * 9) * 0.05 * moving);
    const kick = moving || Math.abs(G.tilt) > 0.2 ? Math.sin(t * 15) * 0.7 : Math.sin(t * 2.5) * 0.15;
    const hand = at(body, [1.05 - 0.55 * strike, -0.15, 0.5]), tool = mat(hand[0], hand[1], hand[2], yaw - 0.2 * strike, 1, 1, 1, swing, -0.25 * (1 - strike));
    const foot = (c) => (c.y < 0.5 ? ground(c.x, c.z) : c.y);

    let U = G.U, casting = false, calls = 0, tris = 0;
    const put = (part, m, tint, glow, alpha, kind) => {
      if (casting && (kind || (alpha !== undefined && alpha < 1) || part.points)) return; // only solid things throw shadows
      gl.bindVertexArray(part.vao);
      gl.uniformMatrix4fv(U.uM, false, m); gl.uniform3fv(U.uLo, part.lo); gl.uniform3fv(U.uSize, part.size);
      if (!casting) {
        gl.uniform3fv(U.uTint, tint || [1, 1, 1]); gl.uniform1f(U.uGlow, glow || 0); gl.uniform1f(U.uA, alpha === undefined ? 1 : alpha); gl.uniform1f(U.uKind, kind || 0);
        calls++; tris += part.points ? 0 : part.n / 3;
      }
      if (part.indexed) gl.drawElements(gl.TRIANGLES, part.n, gl.UNSIGNED_INT, 0);
      else gl.drawArrays(part.points ? gl.POINTS : gl.TRIANGLES, 0, part.n);
    };
    // What the next things are made of: their surface picture, how fine it is, how deep its bumps, how much
    // it marks the colour, whether they are the seabed, and whether the picture stays with the thing as it moves
    const stuff = (pic, detail, bump, grain, sandy, local) => {
      if (casting) return;
      if (pic) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pic); }
      gl.uniform1f(U.uDetail, detail); gl.uniform1f(U.uBump, bump); gl.uniform1f(U.uGrain, grain); gl.uniform1f(U.uSandy, sandy); gl.uniform1f(U.uLocal, local);
    };
    // Bend the next things as they are drawn: fish tails, jelly arms, whiskers
    const wig = (phase, freq, amp, axis) => gl.uniform4f(U.uWig, phase || 0, freq || 0, amp || 0, axis || 0);
    // In sight: near enough to show through the water, and not behind or far off to the side
    const flat = Math.hypot(fx, fz) || 1;
    const inSight = (px, pz, reach) => {
      const r = reach || 0;
      if (casting) return Math.hypot(px - mid[0], pz - mid[2]) < half * 1.3 + r;
      const dx = px - eye[0], dz = pz - eye[2], d = Math.hypot(dx, dz);
      if (d > 215 + r) return false;
      if (d < r + 16) return true;
      return Math.acos(clamp((dx * fx + dz * fz) / (d * flat), -1, 1)) < 0.8 + Math.asin(Math.min(1, r / d));
    };
    const all = () => {
      gl.depthMask(false); put(parts.sky, mat(eye[0], eye[1], eye[2], 0, 300), null, 0, 1, 1); gl.depthMask(true);
      put(parts.plane, mat(eye[0], SURFACE, eye[2]), null, 0, 1, 2);
      stuff(G.tex.sand, 0.14, 0.9, 0.68, 1, 0);
      for (const b of art.sand) if (inSight(b.x, b.z, b.reach)) put(b, I);
      stuff(G.tex.rock, 0.1, 1.7, 0.9, 0, 0);
      for (const b of art.rock) if (inSight(b.x, b.z, b.reach)) put(b, I);
      stuff(null, 0.23, 0.8, 0.9, 0, 0);
      for (const b of art.built) if (inSight(b.x, b.z, b.reach)) put(b, I);
      stuff(null, 0, 0, 0, 0, 0);
      for (const b of art.growth) if (Math.hypot(b.x - eye[0], b.z - eye[2]) < 160 + b.reach && inSight(b.x, b.z, b.reach)) put(b, I);
      for (const b of art.glow) if (inSight(b.x, b.z, b.reach)) put(b, I);

      // the things that move carry a fine grain that stays with them
      stuff(G.tex.rock, 0.9, 0.3, 0.2, 0, 1);
      if (SHOW && parts[SHOW]) { // one made thing by itself, turning in front of the eye
        const part = parts[SHOW], sc = 4.6 / Math.max(...part.size) * ZOOM, p = [eye[0] + fx * 9, eye[1] + fy * 9 + 0.4, eye[2] + fz * 9], turn = TURN === undefined ? t * 0.7 : +TURN;
        const focus = part.lo.map((l, i) => l + part.size[i] / 2); focus[2] += END * part.size[2] / 2 * (1 - 1 / ZOOM);
        const c = at(mat(0, 0, 0, turn, sc, sc, sc, TILT), focus);
        const hue = { fish: [1, 0.5, 0.12], banded: [1, 0.5, 0.12], tang: [0.3, 0.55, 1], bell: JELLY[0], arms: JELLY[0] }[SHOW];
        if (SHOW === 'manta') wig(t * 1.5, 0.25, 1.5, 1); else if (parts[SHOW] === parts.dragon) wig(t * 2.2, 0.5, 0.25, 0); else if (hue) wig(t * 9, 2.4, 0.2, 0);
        put(part, mat(p[0] - c[0], p[1] - c[1], p[2] - c[2], turn, sc, sc, sc, TILT), hue);
        wig();
      }
      // chests, and what pops out of them
      for (const c of s.chests) {
        const since = s.steps + a - c.hit_at, hit = c.hit_at && since < 9 ? 1 - since / 9 : 0, open = c.hits_left === 0;
        const gy = foot(c), yaw = yawOf(-c.x, -c.z) + Math.sin(since * 2.4) * hit * 0.16, size = 1 + hit * 0.12;
        put(parts.chest, mat(c.x, gy, c.z, yaw, size), null, hit * 0.4);
        const lift = open ? -1.9 * ease(clamp(since / 12, 0, 1)) : -hit * 0.14 * (F.hits - c.hits_left);
        const hinge = at(mat(c.x, gy, c.z, yaw, size), [0, 1.5, -1]);
        put(parts.lid, mat(hinge[0], hinge[1], hinge[2], yaw, size, size, size, lift), null, hit * 0.4);
      }
      // coins fly out of a chest as it opens, turn over and over, and sink
      s.chests.forEach((c, i) => {
        if (c.hits_left !== 0 || !c.hit_at) return;
        const tau = (s.steps + a - c.hit_at) / F.rate;
        if (tau > 3.4 || !inSight(c.x, c.z)) return;
        const R = rand(900 + i * 31), gy = foot(c);
        for (let k = 0; k < 30; k++) {
          const ang = R() * TAU, out = 1.5 + R() * 4, up = 6 + R() * 7, spin = 7 + R() * 10, u = Math.max(0, tau - R() * 0.18), drag = (1 - Math.exp(-u * 1.7)) / 1.7;
          const size = 1.25 * Math.min(1, u * 9) * clamp((3.4 - tau) / 0.5, 0, 1);
          if (size > 0) put(parts.coin, mat(c.x + Math.cos(ang) * out * drag, Math.max(gy + 0.15, gy + 1.6 + up * drag - 0.9 * u * u), c.z + Math.sin(ang) * out * drag, ang + u * spin, size, size, size, u * spin * 0.8), null, 0.12);
        }
      });
      for (const l of s.loose) {
        const u = clamp((s.steps + a - l.out_at) / F.pop, 0, 1), py = l.y + 2 + 4.5 * ease(u) + Math.sin(t * 3) * 0.3, size = 1.5 + 0.8 * Math.sin(u * Math.PI);
        put(parts.prize[l.mcguffin], mat(l.x, py, l.z, t * 2.4, size, size, size, 0.12 * Math.sin(t * 1.7), 0.14 * Math.sin(t * 2.3)), null, 0.22);
      }
      put(parts.duck, body);
      // Its wings. The right one holds the tool and goes where the tool goes. The left one paddles.
      for (const side of [1, -1]) {
        const root = at(body, [side * 0.8, 0.3, -0.3]), ph = t * (moving ? 9 : 2.2);
        const to = side > 0 ? hand : at(body, [-1.12 - 0.12 * Math.sin(ph), -0.1 + (moving ? 0.32 : 0.1) * Math.cos(ph), 0.42 + (moving ? 0.3 : 0.08) * Math.sin(ph)]);
        const dx = to[0] - root[0], dy = to[1] - root[1], dz = to[2] - root[2], len = Math.hypot(dx, dy, dz) || 1;
        put(parts.duckWing, mat(root[0], root[1], root[2], yawOf(dx, dz), side, 1, clamp(len, 0.75, 1.3), -Math.asin(dy / len), side * 0.5));
      }
      for (const side of [1, -1]) { const p = at(body, [side * 0.45, -0.55, -0.9]); put(parts.foot, mat(p[0], p[1], p[2], yaw, 1, 1, 1, pitch + 0.25 + side * kick)); }
      put(parts.hammer, tool);

      // realistic fish, in schools that go round
      SCHOOLS.forEach((S, k) => {
        if (!inSight(S.x, S.z, S.r)) return;
        for (let i = 0; i < S.n; i++) {
          const ang = t * S.speed + i * (S.n > 4 ? 0.3 : 2.1) + k, r = S.r + Math.sin(i * 2.7) * S.r * 0.22;
          const px = S.x + Math.cos(ang) * r, pz = S.z + Math.sin(ang) * r, py = S.y + Math.sin(i * 1.9 + t * 0.5) * 1.6;
          const dir = S.speed > 0 ? 1 : -1;
          wig(t * 9 + i * 1.7, 2.4, 0.2, 0);
          put(parts[S.kind], mat(px, py, pz, yawOf(-Math.sin(ang) * dir, Math.cos(ang) * dir) + Math.sin(t * 9 + i * 1.7) * 0.07, S.size * (0.8 + (i % 3) * 0.15)), S.tint);
        }
      });
      // the long dragon that goes round over the ruins: one shape, bent along its way
      if (inSight(84, -24, 60)) {
        gl.uniform4f(U.uPath, t * 0.2, 1, 1, 0); wig(t * 2.2, 0.5, 0.25, 0);
        put(parts.dragon, I, null, 0.05);
        gl.uniform4f(U.uPath, 0, 0, 0, 0);
      }
      // rays that glide over the middle of the level, beating their wings
      for (let i = 0; i < 3; i++) {
        const dir = i % 2 ? -1 : 1, ang = t * 0.07 * dir + i * 2.1, rad = 52 + i * 14, px = -12 + Math.cos(ang) * rad, pz = 20 + Math.sin(ang) * rad, py = 27 + i * 2.5 + Math.sin(t * 0.4 + i) * 1.5;
        if (!inSight(px, pz, 8)) continue;
        wig(t * 1.5 + i * 2, 0.25, 1.5, 1);
        put(parts.manta, mat(px, py, pz, yawOf(-Math.sin(ang) * dir, Math.cos(ang) * dir), 1, 1, 1, Math.sin(t * 1.5 + i * 2 + 1.2) * 0.06));
      }
      // the great whale, high up, going round the whole level
      { const ang = t * 0.045, wx = Math.cos(ang) * 70, wz = Math.sin(ang) * 70, m = mat(wx, 34 + Math.sin(t * 0.3) * 1.5, wz, yawOf(-Math.sin(ang), Math.cos(ang)), 1, 1, 1, Math.sin(t * 0.5) * 0.06);
        if (inSight(wx, wz, 20)) { wig(t * 0.9, 0.13, 1.7, 1); put(parts.whale, m); put(parts.whaleLights, m, null, 0.3 + 0.3 * Math.sin(t * 2)); } }
      wig();

      // see-through things last
      stuff(null, 0, 0, 0, 0, 0);
      gl.enable(gl.BLEND); gl.depthMask(false);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE); // light adds
      for (const b of G.shafts) if (inSight(b.x, b.z, 44)) put(b, I, null, 0, 0.16 + 0.03 * Math.sin(t * 0.7), 3);
      // Something flat turned to face the eye, at a place, of a size, turned by `roll`
      const facing = (px, py, pz, size, roll) => {
        const cr = Math.cos(roll) * size, sr = Math.sin(roll) * size;
        return new Float32Array([sx * cr + ux * sr, uy * sr, sz * cr + uz * sr, 0, -sx * sr + ux * cr, uy * cr, -sz * sr + uz * cr, 0, fx * size, fy * size, fz * size, 0, px, py, pz, 1]);
      };
      s.chests.forEach((c, i) => {
        if (!inSight(c.x, c.z)) return;
        const gy = foot(c);
        if (c.hits_left > 0) { // a twinkle over a chest that is still shut
          const tw = 0.5 + 0.5 * Math.sin(t * 5 + i * 2), py = gy + 4.4 + Math.sin(t * 1.7 + i) * 0.4;
          put(parts.burst, facing(c.x, py, c.z, 1.5 + 0.5 * tw, t * 0.8 + i), [1, 0.85, 0.45], 0, 0.5, 3);
          gl.uniform1f(U.uPt, H * (0.5 + 0.5 * tw));
          put(parts.spark, mat(c.x, py, c.z), [1, 0.9, 0.5], 0, 0.9, 4);
          return;
        }
        if (!c.hit_at) return;
        // as it opens: a beam of light up out of it, a ring across the ground, and sparks
        const tau = (s.steps + a - c.hit_at) / F.rate, shine = Math.min(1, tau * 6) * clamp(1 - (tau - 1.2) / 1.6, 0, 1);
        // the beam is three, one inside another, so that its edge is soft
        if (shine > 0.01) for (const [wide, much] of [[0.4, 0.2], [0.75, 0.13], [1.2, 0.07]]) put(parts.beam, mat(c.x, gy + 1.3, c.z, t * 0.5, wide, 16, wide), [1, 0.82, 0.42], 0, much * shine, 3);
        if (tau < 0.9) put(parts.ringFx, mat(c.x, gy + 0.35, c.z, 0, 1.5 + tau * 13), [1, 0.9, 0.6], 0, 1 - tau / 0.9, 3);
        if (tau < 1.8) { gl.uniform1f(U.uPt, H * 0.05 * (1 - tau / 1.8) + 1); put(parts.sparks, mat(c.x, gy + 2.2 + tau * 2.5, c.z, tau, 1.5 + tau * 6), [1, 0.9, 0.55], 0, 1 - tau / 1.8, 4); }
      });
      for (const l of s.loose) { // what came out: rays behind it, a glow, and sparks that go round it
        const u = clamp((s.steps + a - l.out_at) / F.pop, 0, 1), py = l.y + 2 + 4.5 * ease(u) + Math.sin(t * 3) * 0.3, col = PRIZE_LIGHT[l.mcguffin];
        put(parts.burst, facing(l.x, py, l.z, 4.4 + 0.5 * Math.sin(t * 4), t * 0.6), col, 0, 0.6 * u, 3);
        put(parts.burst, facing(l.x, py, l.z, 3.1, -t * 0.9), [1, 1, 1], 0, 0.35 * u, 3);
        gl.uniform1f(U.uPt, H * 0.7); put(parts.spark, mat(l.x, py, l.z), col, 0, 0.45 * u, 4);
        gl.uniform1f(U.uPt, H * 0.035); put(parts.sparks, mat(l.x, py, l.z, t * 1.3, 2.6, 2.6, 2.6, t * 0.7), [1, 1, 0.8], 0, 0.9 * u, 4);
      }
      gl.uniform1f(U.uPt, H * 0.1);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (const b of G.snow) if (inSight(b.x, b.z, 44)) put(b, I, [0.9, 1, 1], 0, 0.5, 4);
      JELLIES.forEach(([jx, jz, kind], i) => {
        if (!inSight(jx, jz)) return;
        const jy = 10 + (i % 4) * 4 + 3.5 * Math.sin(t * 0.5 + i * 1.3), pulse = 1 + 0.12 * Math.sin(t * 2.2 + i), size = 1.5 + (i % 3) * 0.5;
        wig(t * 1.3 + i, 0.9, 0.3, 0);
        put(parts.arms, mat(jx, jy, jz, i, size), JELLY[kind], 0.2, 0.5);
        wig();
        put(parts.bell, mat(jx, jy, jz, i, size * pulse, size / pulse, size * pulse), JELLY[kind], 0.25, 0.42);
      });
      for (let i = 0; i < 7; i++) {
        const u = (t * 0.6 + i * 0.143) % 1, b = at(body, [0, 1.2, -1.2]);
        put(parts.small, mat(b[0] + Math.sin(u * 9 + i) * 0.5, b[1] + u * 7, b[2] + Math.cos(u * 7 + i) * 0.5, 0, 0.08 + u * 0.12), [0.9, 1, 1], 0.1, 0.16 * (1 - u));
      }
      const head = at(body, [0, 0.98, 1.1]);
      put(parts.round, mat(head[0], head[1], head[2], 0, 0.95), [0.85, 0.97, 1], 0.02, 0.08);
      gl.depthMask(true); gl.disable(gl.BLEND);
    };
    const common = (vp) => {
      gl.useProgram(U.prog);
      gl.uniformMatrix4fv(U.uVP, false, vp); gl.uniformMatrix4fv(U.uSunVP, false, sunVP); gl.uniform1f(U.uT, t % 4000); gl.uniform1f(U.uTime, t % 4000); gl.uniform3fv(U.uEye, eye);
      gl.uniform1f(U.uPt, H * 0.1); gl.uniform4f(U.uWig, 0, 0, 0, 0); gl.uniform4f(U.uPath, 0, 0, 0, 0); gl.uniform1f(U.uSpan, art.span); gl.uniform1f(U.uHud, 0);
      gl.uniform1i(U.uTex, 0); gl.uniform1i(U.uCaus, 1); gl.uniform1i(U.uLight, 2); gl.uniform1i(U.uShadow, 3);
    };
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(true);

    // 1. from the sun, to know what is in shadow
    gl.bindFramebuffer(gl.FRAMEBUFFER, G.shadow.fb); gl.viewport(0, 0, G.shadow.size, G.shadow.size); gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3);
    U = G.US; casting = true; common(sunVP); all();
    gl.disable(gl.POLYGON_OFFSET_FILL);

    // 2. for real, into a picture that can hold light brighter than white
    const to = targets(gl, G, W, H);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.scene.fb); gl.viewport(0, 0, W, H);
    gl.clearColor(0.2, 0.6, 0.78, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    U = G.U; casting = false; common(VP);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, G.tex.caustic);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, art.light);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, G.shadow.tex);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.tex.rock);
    all();

    // 3. work on the picture
    gl.bindVertexArray(G.empty); gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
    const full = (prog, into, w, h, src, sw, sh) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, into ? into.fb : null); gl.viewport(0, 0, w, h); gl.useProgram(prog.prog);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src); gl.uniform1i(prog.uSrc, 0); gl.uniform2f(prog.uPx, 1 / sw, 1 / sh);
      return prog;
    };
    const tri = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
    let p = full(G.post.shade, to.shade, to.shade.w, to.shade.h, to.scene.depth, W, H);
    gl.uniform2f(p.uNF, near, far); gl.uniform2f(p.uTan, (W / H) / k, 1 / k); gl.uniform1f(p.uAspect, W / H); tri();
    let src = to.scene;
    to.bloom.forEach((b, i) => { p = full(G.post.down, b, b.w, b.h, src.tex, src.w, src.h); gl.uniform1f(p.uFirst, i ? 0 : 1); tri(); src = b; });
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = to.bloom.length - 1; i > 0; i--) { const from = to.bloom[i], b = to.bloom[i - 1]; full(G.post.up, b, b.w, b.h, from.tex, from.w, from.h); tri(); }
    gl.disable(gl.BLEND);
    { const q = [eye[0] + SUN[0] * 500, eye[1] + SUN[1] * 500, eye[2] + SUN[2] * 500], cw = VP[3] * q[0] + VP[7] * q[1] + VP[11] * q[2] + VP[15];
      const ax = (VP[0] * q[0] + VP[4] * q[1] + VP[8] * q[2] + VP[12]) / cw * 0.5 + 0.5, ay = (VP[1] * q[0] + VP[5] * q[1] + VP[9] * q[2] + VP[13]) / cw * 0.5 + 0.5;
      p = full(G.post.rays, to.rays, to.rays.w, to.rays.h, to.scene.tex, W, H);
      gl.uniform2f(p.uSunAt, ax, ay); gl.uniform1f(p.uOn, cw > 0 ? clamp(2.2 - Math.hypot(ax - 0.5, ay - 0.5) * 1.1, 0, 1) : 0); tri(); }
    p = full(G.post.lens, to.ldr, W, H, to.scene.tex, W, H);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, to.bloom[0].tex); gl.uniform1i(p.uBloom, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, to.rays.tex); gl.uniform1i(p.uRays, 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, to.shade.tex); gl.uniform1i(p.uShade, 3);
    gl.uniform1f(p.uTime, t % 4000); gl.uniform1f(p.uOver, f.dim || 0); tri();
    // 4. smooth its edges, onto the screen
    full(G.post.edges, null, W, H, to.ldr.tex, W, H); tri();
    // 5. the prizes at the top of the screen, and at the end: real things, lit plainly, over everything
    const hud = f.hud;
    if (hud && hud.items.length) {
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT);
      U = G.U; casting = false;
      common(new Float32Array([hud.sx, 0, 0, 0, 0, hud.sy, 0, 0, 0, 0, -0.004, 0, hud.tx, hud.ty, 0, 1]));
      gl.uniform3f(U.uEye, 50, -95, 300); gl.uniform1f(U.uHud, 1);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, G.tex.caustic);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, art.light);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, G.shadow.tex);
      stuff(G.tex.rock, 0.9, 0.3, 0.2, 0, 1);
      const place = (it) => {
        const part = parts[it.part], m = mat(0, 0, 0, it.yaw || 0, it.size, it.size, it.flat ? it.size * 0.04 : it.size, it.pitch || 0, it.roll || 0);
        const c = part.lo ? at(m, part.lo.map((l, i) => l + part.size[i] / 2)) : [0, 0, 0];
        m[12] = it.x - c[0]; m[13] = -it.y - c[1]; m[14] = (it.z || 0) - c[2];
        return m;
      };
      for (const it of hud.items) if (!it.kind && !(it.alpha < 1)) put(parts[it.part], place(it), it.tint, it.glow || 0);
      gl.enable(gl.BLEND); gl.depthMask(false);
      for (const it of hud.items) if (it.kind || it.alpha < 1) {
        gl.blendFunc(gl.SRC_ALPHA, it.kind ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
        put(parts[it.part], place(it), it.tint, it.glow || 0, it.alpha, it.kind || 0);
      }
      gl.depthMask(true); gl.disable(gl.BLEND); gl.uniform1f(U.uHud, 0);
    }
    gl.bindVertexArray(null); gl.depthMask(true);
    window.GAME_STATS = { calls, tris: Math.round(tris), eye, tool: at(tool, [0, 2.15, 0]), back: G.back, up: G.up, all: Math.round(G.all), made: G.made, ms: Math.round(G.ms * 10) / 10, bright: G.bright, size: [W, H] };
  }

  // ---- the flat drawing over it --------------------------------------------------------------
  // The prizes shown over the screen are the real made things, drawn by `scene` from a list this makes.
  // What is flat (rings, glass, words) is drawn here, above them.
  const stick = { ox: 0, oy: 0, x: 0, y: 0 }, REACH = 13, press = {};
  let now = 0, overAt = -1;
  const lit = (name) => now - (press[name] === undefined ? -9 : press[name]) < 0.12;
  const back = (k) => 1 + 2.4 * (k - 1) ** 3 + 1.4 * (k - 1) ** 2; // comes up past its size, then settles
  const grad = (c, x0, y0, x1, y1, stops) => { const g = c.createLinearGradient(x0, y0, x1, y1); stops.forEach((q, i) => g.addColorStop(i / (stops.length - 1), q)); return g; };
  const GOLD = ['#fff6c2', '#ffcf45', '#a8650a'];
  function goldRing(c, x, y, r, w) {
    c.save();
    c.strokeStyle = 'rgba(3,22,38,.5)'; c.lineWidth = w + 0.5; c.beginPath(); c.arc(x, y + 0.25, r, 0, TAU); c.stroke();
    c.strokeStyle = grad(c, x, y - r, x, y + r, GOLD); c.lineWidth = w; c.beginPath(); c.arc(x, y, r, 0, TAU); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = w * 0.24; c.lineCap = 'round'; c.beginPath(); c.arc(x, y, r - w * 0.12, -2.5, -1.3); c.stroke();
    c.restore();
  }
  // A button of glass, or of gold when it is the thing to press
  function glass(c, x, y, r, down, gold, pulse) {
    const q = r * (down ? 0.92 : 1);
    c.save();
    if (gold) { const h = c.createRadialGradient(x, y, q * 0.9, x, y, q * (1.5 + 0.2 * pulse)); h.addColorStop(0, `rgba(255,214,92,${0.55 + 0.25 * pulse})`); h.addColorStop(1, 'rgba(255,214,92,0)'); c.fillStyle = h; c.beginPath(); c.arc(x, y, q * 1.8, 0, TAU); c.fill(); }
    const g = c.createRadialGradient(x - q * 0.3, y - q * 0.45, q * 0.1, x, y, q);
    if (gold) { g.addColorStop(0, '#fffbe0'); g.addColorStop(0.5, down ? '#ffe08a' : '#ffcf45'); g.addColorStop(1, '#d6800c'); }
    else { g.addColorStop(0, `rgba(255,255,255,${down ? 0.75 : 0.5})`); g.addColorStop(0.6, `rgba(150,220,255,${down ? 0.45 : 0.22})`); g.addColorStop(1, 'rgba(10,60,100,.4)'); }
    c.fillStyle = g; c.beginPath(); c.arc(x, y, q, 0, TAU); c.fill();
    c.strokeStyle = gold ? '#fff3c4' : 'rgba(255,255,255,.8)'; c.lineWidth = 0.55; c.stroke();
    c.strokeStyle = gold ? 'rgba(120,60,0,.35)' : 'rgba(4,40,70,.3)'; c.lineWidth = 0.4; c.beginPath(); c.arc(x, y, q - 0.6, 0, TAU); c.stroke();
    c.fillStyle = `rgba(255,255,255,${gold ? 0.4 : 0.26})`; c.beginPath(); c.ellipse(x, y - q * 0.5, q * 0.58, q * 0.28, 0, 0, TAU); c.fill();
    c.restore();
  }
  const arrow = (dir) => (c, x, y, r) => {
    c.lineCap = 'round'; c.lineJoin = 'round';
    for (const [col, w, dy] of [['rgba(4,40,70,.45)', 0.34, 0.06], ['#ffffff', 0.24, 0]]) {
      c.strokeStyle = col; c.lineWidth = r * w;
      c.beginPath(); c.moveTo(x - r * 0.4, y + dir * r * 0.18 + r * dy); c.lineTo(x, y - dir * r * 0.26 + r * dy); c.lineTo(x + r * 0.4, y + dir * r * 0.18 + r * dy); c.stroke();
    }
  };
  const toolIcon = (gold) => (c, x, y, r) => {
    c.translate(x, y + r * 0.04); c.rotate(-0.7);
    c.fillStyle = gold ? '#6a3d14' : '#ffffff'; c.beginPath(); c.roundRect(-r * 0.08, -r * 0.28, r * 0.16, r * 0.86, r * 0.07); c.fill();
    c.fillStyle = gold ? grad(c, 0, -r * 0.62, 0, -r * 0.22, ['#5b7286', '#22323f']) : '#ffffff'; c.beginPath(); c.roundRect(-r * 0.46, -r * 0.62, r * 0.92, r * 0.4, r * 0.09); c.fill();
    if (gold) { c.fillStyle = 'rgba(255,255,255,.45)'; c.beginPath(); c.roundRect(-r * 0.4, -r * 0.58, r * 0.8, r * 0.08, r * 0.04); c.fill(); }
  };
  // Words with a dark edge, so they read over anything
  function words(pen, c, str, x, y, size, fill, weight) {
    c.save();
    c.font = `${weight || 800} ${size}px -apple-system, system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
    c.strokeStyle = 'rgba(3,22,38,.7)'; c.lineWidth = size * 0.16; c.strokeText(str, x, y + size * 0.03);
    c.restore();
    pen.text(str, x, y, { size, fill, weight: weight || 800 });
  }

  // The picture of the duck, for the loading screen. It is small, and comes long before the art does.
  const face = new Image(); face.src = 'card.jpg';

  KIT.game({
    world: [100, 190],
    camera: 'fixed',
    gl: { setup, kind: 'webgl2', options: { antialias: false } },
    sharp: true,
    files: { art: 'art.bin' },
    sounds: { water: 'water.m4a', music: 'music.m4a', hit: 'hit.m4a', open: 'open.m4a', got: 'got.m4a', win: 'win.m4a', lose: 'lose.m4a', low: 'low.m4a', stroke: 'stroke.m4a' },

    // While the art is read: the duck at a porthole, bubbles, and the glass tube filling up.
    // `part` runs from 0 to 1. It is -1 when how much is left cannot be known.
    loading(pen, f) {
      const c = pen.ctx, v = pen.view, t = f.time, part = f.part, show = clamp(t / 0.4, 0, 1);
      c.save();
      c.fillStyle = grad(c, 0, v.top, 0, v.bottom, ['#2a9fd0', '#0f6a9c', '#06375a', '#03182c']); c.fillRect(v.left, v.top, v.right - v.left, v.bottom - v.top);
      c.globalAlpha = show;
      // light coming down through the sea
      for (let k = 0; k < 5; k++) {
        const x = 12 + k * 21 + Math.sin(t * 0.5 + k * 1.7) * 5, g = grad(c, 0, v.top, 0, v.top + 150, ['rgba(190,240,255,.16)', 'rgba(190,240,255,0)']);
        c.fillStyle = g; c.beginPath(); c.moveTo(x - 3, v.top); c.lineTo(x + 5, v.top); c.lineTo(x - 14, v.top + 150); c.lineTo(x - 34, v.top + 150); c.closePath(); c.fill();
      }
      // bubbles going up
      for (let k = 0; k < 26; k++) {
        const sp = 9 + (k * 7) % 11, y = v.bottom + 6 - ((t * sp + k * 37) % (v.bottom - v.top + 12)), x = 50 + ((k * 53) % 100 - 50) * 1.15 + Math.sin(t * 1.3 + k) * 2.2, r = 0.5 + (k % 5) * 0.32;
        c.strokeStyle = 'rgba(220,248,255,.55)'; c.lineWidth = 0.25; c.fillStyle = 'rgba(200,240,255,.12)';
        c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); c.stroke();
        c.fillStyle = 'rgba(255,255,255,.7)'; c.beginPath(); c.arc(x - r * 0.35, y - r * 0.35, r * 0.2, 0, TAU); c.fill();
      }
      // the porthole
      const px = 50, py = 78 + Math.sin(t * 1.1) * 1.2, pr = 29;
      c.save(); c.beginPath(); c.arc(px, py, pr, 0, TAU); c.clip();
      c.fillStyle = '#0b4f7a'; c.fillRect(px - pr, py - pr, pr * 2, pr * 2);
      if (face.complete && face.naturalWidth) {
        // the square of the picture that holds its face, moving a little, as if seen through a window
        const sq = face.naturalHeight, sx = Math.min(face.naturalWidth - sq, face.naturalWidth * 0.46), d = pr * 2.16;
        c.drawImage(face, sx, 0, sq, sq, px - d / 2 + Math.sin(t * 0.7) * 1.2, py - d / 2 + Math.cos(t * 0.9) * 0.8, d, d);
      }
      const sheen = c.createRadialGradient(px - pr * 0.4, py - pr * 0.5, pr * 0.1, px, py, pr); sheen.addColorStop(0, 'rgba(255,255,255,.22)'); sheen.addColorStop(0.5, 'rgba(255,255,255,0)'); sheen.addColorStop(1, 'rgba(0,20,40,.45)');
      c.fillStyle = sheen; c.fillRect(px - pr, py - pr, pr * 2, pr * 2);
      c.restore();
      goldRing(c, px, py, pr + 1.6, 4.2);
      for (let k = 0; k < 12; k++) { // its bolts
        const q = k / 12 * TAU + 0.26, bx = px + Math.cos(q) * (pr + 1.6), byy = py + Math.sin(q) * (pr + 1.6);
        c.fillStyle = '#8a5a0c'; c.beginPath(); c.arc(bx, byy + 0.15, 0.85, 0, TAU); c.fill();
        c.fillStyle = '#ffe9a0'; c.beginPath(); c.arc(bx - 0.15, byy - 0.15, 0.6, 0, TAU); c.fill();
      }
      // the tube
      const gw = 62, gx = 50 - gw / 2, gy = 124, gh = 5.6, fw = part < 0 ? gw : Math.max(gh, gw * part);
      c.fillStyle = 'rgba(3,22,38,.35)'; c.beginPath(); c.roundRect(gx - 0.6, gy - 0.1, gw + 1.2, gh + 1.4, gh / 2 + 0.6); c.fill();
      c.fillStyle = 'rgba(4,30,50,.65)'; c.beginPath(); c.roundRect(gx, gy, gw, gh, gh / 2); c.fill();
      c.save(); c.beginPath(); c.roundRect(gx, gy, fw, gh, gh / 2); c.clip();
      if (part < 0) { // not known: a light goes to and fro
        const mx = gx + gw * (0.5 + 0.42 * Math.sin(t * 2.2)), g = c.createRadialGradient(mx, gy + gh / 2, 0, mx, gy + gh / 2, 16); g.addColorStop(0, 'rgba(160,235,255,.95)'); g.addColorStop(1, 'rgba(160,235,255,0)');
        c.fillStyle = g; c.fillRect(gx, gy, gw, gh);
      } else {
        c.fillStyle = grad(c, 0, gy, 0, gy + gh, ['#e6fdff', '#62dcff', '#1596d8']); c.fillRect(gx, gy, fw, gh);
        c.fillStyle = 'rgba(255,255,255,.6)';
        for (let k = 0; k < 8; k++) { const bx = gx + ((k * 17.3 + t * (4 + k % 3)) % gw), byy = gy + gh * (0.3 + 0.5 * ((k * 0.37) % 1)) + Math.sin(t * 2 + k) * 0.4; c.beginPath(); c.arc(bx, byy, 0.35 + 0.3 * (k % 3), 0, TAU); c.fill(); }
        const tip = c.createRadialGradient(gx + fw - 1, gy + gh / 2, 0, gx + fw - 1, gy + gh / 2, 5); tip.addColorStop(0, 'rgba(255,255,255,.85)'); tip.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = tip; c.fillRect(gx + fw - 6, gy, 6, gh);
      }
      c.restore();
      c.fillStyle = 'rgba(255,255,255,.4)'; c.beginPath(); c.roundRect(gx + 1.6, gy + 0.7, gw - 3.2, gh * 0.26, gh * 0.13); c.fill();
      c.strokeStyle = 'rgba(255,255,255,.85)'; c.lineWidth = 0.5; c.beginPath(); c.roundRect(gx, gy, gw, gh, gh / 2); c.stroke();
      if (part >= 0) words(pen, c, Math.floor(part * 100) + '%', 50, gy + 13, 5.4, '#eafcff', 700);
      c.restore();
    },

    // What is heard, after each step
    hear(s, before, sound, F) {
      for (const c of s.chests) if (c.hit_at === s.steps) sound.play(c.hits_left ? 'hit' : 'open', { rate: 1 + (F.hits - c.hits_left) * 0.06 });
      if (s.have.some((h, i) => h && !before.have[i]) && !s.won) sound.play('got');
      if (s.won && !before.won) sound.play('win');
      if (s.lost && !before.lost) sound.play('lose');
      if (s.started && !s.won && !s.lost && s.oxygen < 10 * F.rate && s.oxygen % F.rate === 0) sound.play('low', { volume: 0.7 });
      if (s.climb && !before.climb) sound.play('stroke', { volume: 0.8, rate: s.climb > 0 ? 1.12 : 0.9 });
    },

    draw(pen, s, f) {
      const c = pen.ctx, v = pen.view, t = f.time || 0, a = Math.min(1, f.alpha), F = f.facts;
      now = t;
      pen.clear();
      f.sound.loop('water', f.over ? 0.35 : 0.6);
      f.sound.loop('music', f.over ? 0.22 : 0.5);
      f.size = [c.canvas.width, c.canvas.height];
      if (!f.over) overAt = -1; else if (overAt < 0) overAt = t;
      const since = f.over ? t - overAt : 0; // seconds since the game ended

      // ---- the real things over the screen: a list for `scene`
      const tr = c.getTransform(), items = [];
      const slot = (i) => [50 + (i - 1) * 14.5, v.top + 21.5], SR = 5.7;
      const flash = [0, 0, 0];
      if (!f.over) {
        for (let i = 0; i < 3; i++) {
          const [sx, sy] = slot(i), u = s.have[i] ? (s.got_at[i] ? (s.steps + a - s.got_at[i]) / 40 : 2) : -1;
          items.push({ part: 'round', x: sx, y: sy, z: -8, size: SR - 0.3, flat: true, tint: [0.02, 0.1, 0.18], alpha: 0.6 });
          if (u < 0) items.push({ part: 'prize' + i, x: sx, y: sy, size: 3.5, yaw: 0.35 * Math.sin(t * 0.8 + i * 2), tint: [0.2, 0.5, 0.7], alpha: 0.5 });
          else if (u >= 1) {
            items.push({ part: 'prize' + i, x: sx, y: sy, size: 3.7, yaw: i === 2 ? t * 1.1 : 0.7 * Math.sin(t * 1.4 + i * 2), glow: 0.12 });
            flash[i] = clamp(1 - (u - 1) / 0.5, 0, 1);
            if (flash[i] > 0) items.push({ part: 'burst', x: sx, y: sy, z: -4, size: 8 + 8 * (1 - flash[i]), roll: t, tint: PRIZE_LIGHT[i], alpha: flash[i], kind: 3 });
          } else {
            // Just found: it comes up big in the middle with light behind it, then flies to its place
            const k = Math.min(1, u / 0.45), e = ease(clamp((u - 0.5) / 0.5, 0, 1)), cy = 82;
            const px = 50 + (sx - 50) * e, py = cy + (sy - cy) * e - Math.sin(e * Math.PI) * 6, size = 3.7 + 8.3 * back(k) * (1 - e);
            items.push({ part: 'burst', x: px, y: py, z: -6, size: (30 * ease(k) + 2 * Math.sin(t * 6)) * (1 - e * 0.8), roll: t * 0.7, tint: PRIZE_LIGHT[i], alpha: 0.8 * (1 - e), kind: 3 });
            items.push({ part: 'burst', x: px, y: py, z: -5, size: 20 * ease(k) * (1 - e * 0.8), roll: -t * 1.1, tint: [1, 1, 1], alpha: 0.45 * (1 - e), kind: 3 });
            items.push({ part: 'prize' + i, x: px, y: py, z: 6, size, yaw: u * 14, roll: 0.15 * Math.sin(u * 20), glow: 0.3 });
          }
        }
      } else {
        // The end: the three things in a row, each coming up in its turn. What was not found stays a dim shape.
        for (let i = 0; i < 3; i++) {
          const k = clamp((since - 0.35 - i * 0.22) / 0.5, 0, 1), x = 50 + (i - 1) * 28, y = 89 + (s.won ? Math.sin(t * 2 + i * 1.3) * 1.2 : 0);
          if (k <= 0) continue;
          if (s.have[i]) {
            if (s.won) {
              items.push({ part: 'burst', x, y, z: -6, size: 25 * ease(k) + Math.sin(t * 5 + i), roll: t * 0.6 + i, tint: PRIZE_LIGHT[i], alpha: 0.7 * k, kind: 3 });
              items.push({ part: 'burst', x, y, z: -5, size: 16 * ease(k), roll: -t * 0.9, tint: [1, 1, 1], alpha: 0.35 * k, kind: 3 });
            }
            items.push({ part: 'prize' + i, x, y, z: 4, size: 11 * back(k), yaw: (i === 2 ? t * 1.2 : 0.75 * Math.sin(t * 1.5 + i * 2)) + (1 - k) * 6, glow: s.won ? 0.25 : 0.1 });
          } else items.push({ part: 'prize' + i, x, y, size: 10 * ease(k), yaw: 0.3 * Math.sin(t * 0.7 + i), tint: [0.2, 0.5, 0.7], alpha: 0.5 * k });
        }
      }
      f.hud = { sx: 2 * tr.a / c.canvas.width, sy: 2 * tr.d / c.canvas.height, tx: 2 * tr.e / c.canvas.width - 1, ty: 1 - 2 * tr.f / c.canvas.height, items };
      f.dim = clamp(since / 0.8, 0, 1);
      if (f.made && F && f.files.art) scene(f.gl, f.made, F, s, f, t, a);

      if (f.over) {
        // Little is said: what happened, how long it took or how many were found, and a way to go again.
        const k1 = clamp(since / 0.45, 0, 1), k2 = clamp((since - 1.1) / 0.4, 0, 1), k3 = clamp((since - 1.5) / 0.4, 0, 1);
        const found = s.have.filter(Boolean).length;
        c.save(); c.globalAlpha = k1; c.translate(50, 58); c.scale(back(k1), back(k1));
        if (s.won) words(pen, c, 'All three!', 0, 0, 11, grad(c, 0, -5, 0, 5, ['#fffbe0', '#ffcf45', '#f09a1a']), 900);
        else words(pen, c, 'Out of air', 0, 0, 10, grad(c, 0, -5, 0, 5, ['#ffe1dc', '#ff7a6a', '#d63a2c']), 900);
        c.restore();
        if (k2 > 0) { c.save(); c.globalAlpha = k2; words(pen, c, s.won ? `${Math.ceil((F.oxygen - s.oxygen) / F.rate)} seconds` : `${found} of 3 found`, 50, 116, 5.6, '#eafcff', 700); c.restore(); }
        if (k3 > 0) {
          const y = 136 + (1 - ease(k3)) * 8, pulse = 0.5 + 0.5 * Math.sin(t * 3.2), w = 46, h = 14;
          c.save(); c.globalAlpha = k3;
          const halo = c.createRadialGradient(50, y, 4, 50, y, 34); halo.addColorStop(0, `rgba(255,214,92,${0.3 + 0.2 * pulse})`); halo.addColorStop(1, 'rgba(255,214,92,0)');
          c.fillStyle = halo; c.fillRect(10, y - 30, 80, 60);
          c.fillStyle = 'rgba(3,22,38,.45)'; c.beginPath(); c.roundRect(50 - w / 2, y - h / 2 + 0.9, w, h, h / 2); c.fill();
          c.fillStyle = grad(c, 0, y - h / 2, 0, y + h / 2, ['#fff8d0', '#ffcf45', '#e08a10']); c.beginPath(); c.roundRect(50 - w / 2, y - h / 2, w, h, h / 2); c.fill();
          c.strokeStyle = '#fff3c4'; c.lineWidth = 0.5; c.stroke();
          c.fillStyle = 'rgba(255,255,255,.4)'; c.beginPath(); c.roundRect(50 - w / 2 + 3, y - h / 2 + 1.2, w - 6, h * 0.34, h * 0.17); c.fill();
          pen.text('Again', 50, y + 0.4, { size: 6.4, fill: '#5a3208', weight: 800 });
          c.restore();
          pen.tap('again', { x: 50 - w / 2, y: y - h / 2, w, h }, pen.AGAIN);
        }
        return;
      }

      // ---- the top: the air that is left, in a glass tube, and the three places for what is found
      const left = clamp(s.oxygen / F.oxygen, 0, 1), secs = Math.ceil(s.oxygen / F.rate), low = s.oxygen < 10 * F.rate && s.started, beat = low ? 0.5 + 0.5 * Math.cos(((s.oxygen - a) % F.rate) / F.rate * TAU) : 0;
      if (low) { // the edges of the screen go red, once a second
        const g = c.createRadialGradient(50, (v.top + v.bottom) / 2, 40, 50, (v.top + v.bottom) / 2, 115); g.addColorStop(0, 'rgba(255,40,30,0)'); g.addColorStop(1, `rgba(255,40,30,${0.2 + 0.3 * beat})`);
        c.fillStyle = g; c.fillRect(v.left, v.top, v.right - v.left, v.bottom - v.top);
      }
      const gx = 18, gw = 74, gy = v.top + 6, gh = 5.2, fw = Math.max(gh, gw * left);
      c.save();
      c.fillStyle = 'rgba(3,22,38,.3)'; c.beginPath(); c.roundRect(gx - 0.6, gy - 0.1, gw + 1.2, gh + 1.4, gh / 2 + 0.6); c.fill();
      c.fillStyle = 'rgba(4,30,50,.6)'; c.beginPath(); c.roundRect(gx, gy, gw, gh, gh / 2); c.fill();
      if (left > 0) {
        c.save(); c.beginPath(); c.roundRect(gx, gy, fw, gh, gh / 2); c.clip();
        c.fillStyle = low ? grad(c, 0, gy, 0, gy + gh, ['#ffe1dc', '#ff6a5a', '#c22a1e']) : grad(c, 0, gy, 0, gy + gh, ['#e6fdff', '#62dcff', '#1596d8']); c.fillRect(gx, gy, fw, gh);
        c.fillStyle = 'rgba(255,255,255,.6)';
        for (let k = 0; k < 9; k++) { const bx = gx + ((k * 17.3 + t * (3 + k % 3)) % gw), byy = gy + gh * (0.3 + 0.5 * ((k * 0.37) % 1)) + Math.sin(t * 2 + k) * 0.4; c.beginPath(); c.arc(bx, byy, 0.35 + 0.3 * (k % 3), 0, TAU); c.fill(); }
        const tip = c.createRadialGradient(gx + fw - 1, gy + gh / 2, 0, gx + fw - 1, gy + gh / 2, 5); tip.addColorStop(0, 'rgba(255,255,255,.8)'); tip.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = tip; c.fillRect(gx + fw - 6, gy, 6, gh);
        c.restore();
      }
      c.fillStyle = 'rgba(255,255,255,.4)'; c.beginPath(); c.roundRect(gx + 1.6, gy + 0.7, gw - 3.2, gh * 0.26, gh * 0.13); c.fill();
      c.strokeStyle = 'rgba(3,22,38,.3)'; c.lineWidth = 0.3;
      for (let k = 1; k < 6; k++) { c.beginPath(); c.moveTo(gx + gw * k / 6, gy + gh * 0.55); c.lineTo(gx + gw * k / 6, gy + gh); c.stroke(); }
      c.strokeStyle = 'rgba(255,255,255,.85)'; c.lineWidth = 0.5; c.beginPath(); c.roundRect(gx, gy, gw, gh, gh / 2); c.stroke();
      // a bubble at its end: this is air
      { const bx = 10.5, byy = gy + gh / 2, r = 4.3 + 0.5 * beat, g = c.createRadialGradient(bx - 1.2, byy - 1.5, 0.3, bx, byy, r);
        g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(0.35, low ? 'rgba(255,150,140,.5)' : 'rgba(160,235,255,.45)'); g.addColorStop(1, low ? 'rgba(200,40,30,.55)' : 'rgba(20,120,180,.5)');
        c.fillStyle = g; c.beginPath(); c.arc(bx, byy, r, 0, TAU); c.fill(); c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 0.5; c.stroke();
        c.strokeStyle = 'rgba(255,255,255,.8)'; c.lineWidth = 0.6; c.lineCap = 'round'; c.beginPath(); c.arc(bx, byy, r - 1.3, -2.6, -1.7); c.stroke(); }
      c.restore();
      if (low && secs > 0) { c.save(); c.translate(50, v.top + 42); c.scale(1 + 0.25 * beat, 1 + 0.25 * beat); words(pen, c, String(secs), 0, 0, 13, grad(c, 0, -6, 0, 6, ['#ffffff', '#ff8a7a']), 900); c.restore(); }
      for (let i = 0; i < 3; i++) {
        const [sx, sy] = slot(i);
        goldRing(c, sx, sy, SR, 1.1);
        if (flash[i] > 0) { c.strokeStyle = `rgba(255,240,180,${flash[i]})`; c.lineWidth = 1.2 * flash[i]; c.beginPath(); c.arc(sx, sy, SR + (1 - flash[i]) * 8, 0, TAU); c.stroke(); }
      }

      // ---- the stick, under the left thumb. It starts where the thumb comes down. Up is away from the camera.
      const by = v.bottom - 30, held = lit('swim'), sx = held ? stick.ox : 24, sy = held ? stick.oy : by;
      { const g = c.createRadialGradient(sx, sy, REACH * 0.2, sx, sy, REACH); g.addColorStop(0, 'rgba(255,255,255,.04)'); g.addColorStop(1, `rgba(180,230,255,${held ? 0.3 : 0.16})`);
        c.fillStyle = g; c.beginPath(); c.arc(sx, sy, REACH, 0, TAU); c.fill();
        c.strokeStyle = `rgba(255,255,255,${held ? 0.75 : 0.45})`; c.lineWidth = 0.6; c.stroke();
        c.fillStyle = `rgba(255,255,255,${held ? 0.7 : 0.4})`;
        for (let k = 0; k < 4; k++) { const q = k * Math.PI / 2; c.beginPath(); c.arc(sx + Math.cos(q) * (REACH - 2.2), sy + Math.sin(q) * (REACH - 2.2), 0.55, 0, TAU); c.fill(); }
        const dx = held ? stick.x - stick.ox : 0, dy = held ? stick.y - stick.oy : 0, d = Math.hypot(dx, dy) || 1, k = Math.min(1, REACH / d);
        glass(c, sx + dx * k, sy + dy * k, 5.8, held, false, 0); }
      pen.hold('swim', { x: v.left, y: v.top + 46, w: 50 - v.left, h: v.bottom - v.top - 46 }, (wx, wy) => {
        if (!lit('swim')) { stick.ox = wx; stick.oy = wy; }
        stick.x = wx; stick.y = wy; press.swim = now;
        const dx = (wx - stick.ox) / REACH, dy = (stick.oy - wy) / REACH, d = Math.hypot(dx, dy), k = d > 1 ? 1 / d : 1;
        return { Stick: [Math.round(dx * k * 100) / 100, Math.round(dy * k * 100) / 100] };
      });

      // ---- the buttons, under the right thumb. The hit button turns gold when a chest is near enough to go to.
      const near = s.chests.some((q) => q.hits_left > 0 && Math.hypot(q.x - s.x, q.y + F.stand_up - s.y, q.z - s.z) <= F.hit_from);
      const B = { hit: [67, by + 2, 11.5, 'Hit', toolIcon(near)], up: [88, by - 14, 8, 'Up', arrow(1)], down: [88, by + 6, 8, 'Down', arrow(-1)] };
      for (const [name, [bx, byy, r, input, icon]] of Object.entries(B)) {
        const down = lit(name), gold = name === 'hit' && near;
        glass(c, bx, byy, r, down, gold, 0.5 + 0.5 * Math.sin(t * 5));
        c.save(); icon(c, bx, byy, r * (down ? 0.92 : 1)); c.restore();
        pen.hold(name, { x: bx, y: byy, r: r + 1.5 }, () => { press[name] = now; return input; });
      }
    },
  });
})();
