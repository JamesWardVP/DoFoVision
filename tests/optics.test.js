'use strict';

// Run from the repo root with:  node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const O = require('../optics.js');

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a}`);

test('DOF matches published reference values', () => {
  // 50 mm, f/2.8, CoC 0.03 mm, focus 3 m → H 29.81 m, near 2.729 m, far 3.330 m (DOFMaster).
  const r = O.dof(0.050, 2.8, 0.00003, 3);
  close(r.H, 29.8119, 1e-3, 'H');
  close(r.near, 2.7294, 1e-3, 'near');
  close(r.far, 3.3301, 1e-3, 'far');

  // 35 mm, f/8, CoC 0.025 mm, focus 5 m → H 6.160 m, near 2.7615 m, far 26.40 m
  // (near/far = s·f² / (f² ± N·c·(s − f)), computed by hand).
  const q = O.dof(0.035, 8, 0.000025, 5);
  close(q.H, 6.160, 1e-3, 'H');
  close(q.near, 2.7615, 1e-3, 'near');
  close(q.far, 26.40, 0.01, 'far');
});

test('far limit is infinite at/after the hyperfocal distance, near = H/2 there', () => {
  const f = 0.035, N = 4, c = 0.00002;
  const { H } = O.dof(f, N, c, 1);
  const r = O.dof(f, N, c, H);
  assert.equal(r.far, Infinity);
  close(r.near, H / 2, 1e-9);
  assert.equal(O.dof(f, N, c, H * 2).far, Infinity);
});

test('blur disc equals the CoC exactly at the near and far limits', () => {
  for (const [f, N, c, s] of [[0.035, 2.8, 0.0000226, 3], [0.085, 1.4, 0.00003, 2], [0.018, 11, 0.00002, 1.2]]) {
    const r = O.dof(f, N, c, s);
    close(O.blurDiameter(f, N, s, r.near), c, 1e-12, 'near');
    if (isFinite(r.far)) close(O.blurDiameter(f, N, s, r.far), c, 1e-12, 'far');
    assert.equal(O.blurDiameter(f, N, s, s), 0);
  }
});

test('blur formula matches the thin-lens construction', () => {
  // Image the point with 1/f = 1/d + 1/v and intersect the light cone with the sensor.
  const f = 0.05, N = 2, s = 3, d = 7;
  const A = f / N;
  const vs = 1 / (1 / f - 1 / s), vd = 1 / (1 / f - 1 / d);
  close(O.blurDiameter(f, N, s, d), (A * Math.abs(vd - vs)) / vd, 1e-15);
  close(O.imageDistance(f, s), vs, 1e-15);
});

test('inverse helpers put the far limit exactly on the requested distance', () => {
  const f = 0.035, c = 0.0000226, s = 3, D = 6.6;
  const N = O.stopForFarLimit(f, c, s, D);
  close(O.dof(f, N, c, s).far, D, 1e-9, 'stopForFarLimit');
  const sMax = O.maxFocusForFarLimit(f, 2.8, c, D);
  close(O.dof(f, 2.8, c, sMax).far, D, 1e-9, 'maxFocusForFarLimit');
});

test('Bessel J1 matches tabulated values', () => {
  const table = [[0, 0], [0.5, 0.2422684577], [1, 0.4400505857], [2.5, 0.4970941025],
    [3.8317059702, 0], [7, -0.0046828235], [10, 0.0434727462], [20, 0.0668331242], [-1, -0.4400505857]];
  for (const [x, y] of table) close(O.besselJ1(x), y, 2e-7, `J1(${x})`);
});

test('defocus contrast: 1 when sharp, 0 at the first zero, < 10% beyond the safe blur ratio', () => {
  close(O.defocusContrast(0, 0.01), 1, 1e-12);
  close(O.defocusContrast(3.8317059702 / Math.PI, 1), 0, 1e-7);
  for (let r = O.SAFE_BLUR_RATIO; r < 60; r += 0.01) {
    assert.ok(O.defocusContrast(r, 1) < 0.1, `contrast at blur/pitch ${r.toFixed(2)}`);
  }
});

test('moiré levels', () => {
  const photosite = 0.006;
  assert.equal(O.moireLevel(0.008, photosite, 0).level, 3);      // sharp, 1.3 photosites/pitch
  assert.equal(O.moireLevel(0.008, photosite, 0.08).level, 0);   // blurred 10× the pitch
  assert.equal(O.moireLevel(0.050, photosite, 0).level, 1);      // 8 photosites/pitch: resolved, not aliased
  const mid = O.moireLevel(0.008, photosite, 0.008 * 0.95);     // contrast between 10% and 30%
  assert.ok(mid.contrast >= 0.1 && mid.contrast < 0.3, `contrast ${mid.contrast}`);
  assert.equal(mid.level, 2);
});

test('curved wall keeps its width as arc length and has consistent normals', () => {
  for (const curve of [0, 30, 90, 180, 300, -45, -90]) {
    const shape = O.wallShape(10, curve);
    let len = 0, prev = O.wallPlan(shape, 0);
    for (let i = 1; i <= 2000; i++) {
      const p = O.wallPlan(shape, i / 2000);
      len += Math.hypot(p.x - prev.x, p.z - prev.z);
      prev = p;
    }
    close(len, 10, 1e-4, `arc length (${curve}°)`);
    for (const u of [0, 0.2, 0.5, 0.9, 1]) {
      const p = O.wallPlan(shape, u);
      close(Math.hypot(p.nx, p.nz), 1, 1e-12);
      close(p.nx * p.tx + p.nz * p.tz, 0, 1e-12, 'normal ⟂ tangent');
      close(O.wallU(shape, p.x, p.z), u, 1e-9, 'wallU round-trip');
      close(O.frontClearance(shape, p.x, p.z), 0, 1e-9, 'point lies on the surface');
    }
    const c = O.wallPlan(shape, 0.5);
    close(c.x, 0, 1e-12); close(c.z, 0, 1e-12); close(c.nz, 1, 1e-12);
  }
  // Concave ends come toward the stage; convex ends fall away.
  assert.ok(O.wallPlan(O.wallShape(10, 90), 0).z > 0);
  assert.ok(O.wallPlan(O.wallShape(10, -90), 0).z < 0);
  close(O.wallShape(10, 180).R, 10 / Math.PI, 1e-12, 'radius = W / θ');
});

test('ray/wall intersection', () => {
  const flat = O.wallShape(10, 0);
  let h = O.rayWall(flat, 0, 5, 0, -1);
  close(h.t, 5, 1e-12); close(h.u, 0.5, 1e-12); assert.ok(h.onWall);
  h = O.rayWall(flat, 0, 5, Math.sin(1.2), -Math.cos(1.2)); // misses the 10 m wall
  assert.ok(h && !h.onWall);
  assert.equal(O.rayWall(flat, 0, 5, 0, 1), null);           // facing away

  // From the centre of a concave arc every ray inside the arc travels exactly R.
  const cc = O.wallShape(10, 120);
  for (const a of [-0.9, -0.3, 0, 0.5, 1.0]) { // angles from straight at the wall
    const r = O.rayWall(cc, 0, cc.R, Math.sin(a), -Math.cos(a));
    close(r.t, cc.R, 1e-9); assert.ok(r.onWall);
  }
  // Convex: hits the front at the centre, and the back side is never reported.
  const cv = O.wallShape(10, -90);
  h = O.rayWall(cv, 0, 5, 0, -1);
  close(h.t, 5, 1e-9); assert.ok(h.onWall);
});

test('keepInFront moves points onto the stage side', () => {
  for (const curve of [0, 60, 200, -60]) {
    const shape = O.wallShape(8, curve);
    for (const [x, z] of [[0, -3], [6, -1], [0, 0], [3, 20], [-2, 0.1]]) {
      const p = O.keepInFront(shape, x, z, 0.3);
      assert.ok(O.frontClearance(shape, p.x, p.z) >= 0.3 - 1e-9 || (shape.R > 0 && shape.R < 0.3));
    }
  }
});

test('focusForLimits reproduces the near and far limits it was asked for', () => {
  // Hand check: near 2 m, far 4 m → s = 2·2·4/(2+4) = 2.6667 m (harmonic mean).
  const c = 0.000025;
  let r = O.focusForLimits(0.035, c, 2, 4);
  close(r.s, 8 / 3, 1e-12, 's = 2·n·F/(n+F)');
  let d = O.dof(0.035, r.N, c, r.s);
  close(d.near, 2, 1e-9, 'near'); close(d.far, 4, 1e-9, 'far');
  // Round trip from a known setting: 50 mm f/2.8 at 3 m.
  const ref = O.dof(0.05, 2.8, 0.00003, 3);
  r = O.focusForLimits(0.05, 0.00003, ref.near, ref.far);
  close(r.s, 3, 1e-9, 'focus back'); close(r.N, 2.8, 1e-9, 'stop back');
  // Far at infinity means focus at the hyperfocal distance: s = 2·near, near = H/2.
  r = O.focusForLimits(0.035, c, 3, Infinity);
  close(r.s, 6, 1e-12, 's = 2·near');
  d = O.dof(0.035, r.N, c, r.s);
  close(d.near, 3, 1e-9); assert.equal(d.far, Infinity);
});

test('polyline walls: length, points, normals', () => {
  // An L: 4 m along +x, then 3 m toward the stage (+z). Total 7 m.
  const p = O.polyBuild([{ x: -2, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 3 }]);
  close(p.L, 7, 1e-12);
  let a = O.polyAt(p, 2 / 7); // 2 m in: middle of the first panel
  close(a.x, 0, 1e-12); close(a.z, 0, 1e-12); close(a.nx, 0, 1e-12); close(a.nz, 1, 1e-12);
  a = O.polyAt(p, 5.5 / 7);   // 1.5 m up the second panel, facing −x (into the stage)
  close(a.x, 2, 1e-12); close(a.z, 1.5, 1e-12); close(a.nx, -1, 1e-12); close(a.nz, 0, 1e-12);
  // A two-point chain equals the flat wall of the same width.
  const flat = O.polyBuild(O.arcPoints(10, 0, 9));
  for (const u of [0, 0.3, 0.5, 1]) {
    const q = O.polyAt(flat, u), w = O.wallPlan(O.wallShape(10, 0), u);
    close(q.x, w.x, 1e-9); close(q.z, w.z, 1e-9); close(q.nz, w.nz, 1e-12);
  }
});

test('arcPoints lie on the curved wall and keep its ends', () => {
  const shape = O.wallShape(12, 90);
  const pts = O.arcPoints(12, 90, 7);
  assert.equal(pts.length, 7);
  for (const q of pts) close(O.frontClearance(shape, q.x, q.z), 0, 2e-3, 'on the arc');
  const end = O.wallPlan(shape, 1);
  close(pts[6].x, end.x, 2e-3); close(pts[6].z, end.z, 2e-3);
});

test('rayPoly hits the nearest front face and ignores backs', () => {
  const p = O.polyBuild([{ x: -2, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 3 }]);
  let h = O.rayPoly(p, 0, 5, 0, -1);           // straight at the first panel
  close(h.t, 5, 1e-12); close(h.u, 2 / 7, 1e-12);
  h = O.rayPoly(p, 0, 1.5, 1, 0);              // sideways into the return panel's face
  close(h.t, 2, 1e-12); close(h.z, 1.5, 1e-12);
  assert.equal(O.rayPoly(p, 5, 1.5, -1, 0), null); // from behind the return panel
  assert.equal(O.rayPoly(p, 0, 5, 0, 1), null);    // facing away
});

test('polyKeepInFront moves points to the LED side of a custom wall', () => {
  const p = O.polyBuild([{ x: -3, z: 0 }, { x: 0, z: 1 }, { x: 3, z: 0 }]);
  for (const [x, z] of [[0, 0], [-1.5, -1], [2, 0.1], [0, 0.9]]) {
    const q = O.polyKeepInFront(p, x, z, 0.3);
    assert.ok(O.polyClearance(p, q.x, q.z) >= 0.3 - 1e-9, `(${x}, ${z}) → (${q.x}, ${q.z})`);
  }
  // A point already well in front is untouched.
  assert.deepEqual(O.polyKeepInFront(p, 0, 4, 0.3), { x: 0, z: 4 });
});

test('panels, rectangles and the ray-through-rectangle interval', () => {
  // A 4 m panel at (1, 2) facing +z spans x −1..3; turned 90° it faces +x.
  let pts = O.panelPoints(1, 2, 0, 4);
  close(pts[0].x, -1, 1e-12); close(pts[1].x, 3, 1e-12); close(pts[0].z, 2, 1e-12);
  assert.ok(O.polyAt(O.polyBuild(pts), 0.5).nz > 0.999);
  pts = O.panelPoints(0, 0, 90, 2);
  close(O.polyAt(O.polyBuild(pts), 0.5).nx, 1, 1e-12);
  // 4 × 2 rectangle centred on (0, 5): a ray up the z axis from the origin crosses z 4..6.
  const rc = O.rectCorners(0, 5, 4, 2, 0);
  let iv = O.rayConvexInterval(rc, 0, 0, 0, 1);
  close(iv[0], 4, 1e-12); close(iv[1], 6, 1e-12);
  // Starting inside: the interval starts at 0. Missing it: null.
  iv = O.rayConvexInterval(rc, 0, 5, 1, 0);
  close(iv[0], 0, 1e-12); close(iv[1], 2, 1e-12);
  assert.equal(O.rayConvexInterval(rc, 5, 0, 0, 1), null);
  // Turned 90°: now 2 wide in x, 4 deep in z.
  iv = O.rayConvexInterval(O.rectCorners(0, 5, 4, 2, 90), 0, 0, 0, 1);
  close(iv[0], 3, 1e-12); close(iv[1], 7, 1e-12);
});

test('stopForNearLimit puts the near limit on the requested distance, focus unchanged', () => {
  // Round trip: 50 mm f/2.8 focused at 3 m has its near limit at 2.7294 m (DOFMaster).
  close(O.stopForNearLimit(0.05, 0.00003, 3, 2.7294), 2.8, 2e-3, 'f/2.8 back from DOFMaster near');
  // Hand check: h = d(s − f)/(s − d) = 2·(4 − 0.035)/(4 − 2) = 3.965 m,
  // N = f²/(c·h) = 0.001225/(0.000025·3.965) = 12.358.
  close(O.stopForNearLimit(0.035, 0.000025, 4, 2), 12.358, 1e-3, 'hand-derived N');
  for (const [f, c, s, d] of [[0.035, 0.000025, 4, 3.2], [0.085, 0.00003, 2, 1.7], [0.024, 0.00002, 6, 2.5]]) {
    const N = O.stopForNearLimit(f, c, s, d);
    close(O.dof(f, N, c, s).near, d, 1e-9, 'near lands on d');
  }
});

/* ---------------- Lens, diffraction and filters ---------------- */

test('lensMtf is a Gaussian that halves at MTF50', () => {
  close(O.lensMtf(70, 70), 0.5, 1e-12, 'half at ν50');
  close(O.lensMtf(0, 70), 1, 1e-12, 'one at ν = 0');
  // exp(−ln2·4) = 1/16 at twice ν50.
  close(O.lensMtf(140, 70), 1 / 16, 1e-12, 'a sixteenth at 2·ν50');
});

test('mtf50Blur is the uniform disc with the same MTF50 (checked through the disc MTF)', () => {
  close(O.defocusContrast(O.mtf50Blur(70), 1 / 70), 0.5, 2e-3, 'disc MTF at ν50');
  close(O.defocusContrast(O.mtf50Blur(30), 1 / 30), 0.5, 2e-3, 'disc MTF at ν50');
});

test('wideOpenMtf50 drops 10% per stop wider than T2.8', () => {
  close(O.wideOpenMtf50(70, 2.8), 70, 1e-9);
  close(O.wideOpenMtf50(70, 8), 70, 1e-9);
  close(O.wideOpenMtf50(70, 1.4), 70 * 0.81, 1e-9, 'two stops');
  close(O.wideOpenMtf50(70, 2.8 / Math.SQRT2), 70 * 0.9, 1e-9, 'exactly one stop');
});

test('diffractionMtf matches the circular-aperture formula', () => {
  const N = 4, nuc = 1 / (0.00055 * N);
  close(O.diffractionMtf(0, N), 1, 1e-12);
  close(O.diffractionMtf(nuc, N), 0, 1e-9);
  assert.equal(O.diffractionMtf(nuc * 1.5, N), 0);
  // φ = arccos(1/2) = π/3:  (2/π)(π/3 − ½·√3/2) = 0.39100.
  close(O.diffractionMtf(nuc / 2, N), 0.39100, 1e-4, 'half cut-off');
});

test('diffraction MTF50 sits at about 0.404 of cut-off; diffractionBlur matches', () => {
  close(O.diffractionMtf(0.404 / (0.00055 * 8), 8), 0.5, 0.01);
  // 2.215·λ·N / (π·0.404) with λ = 0.00055 mm, N = 8.
  close(O.diffractionBlur(8), 2.215 * 0.00055 * 8 / (Math.PI * 0.404), 1e-9);
  close(O.diffractionBlur(8), 0.00768, 2e-5);
});

test('filterBlur converts an angle to blur on the sensor', () => {
  close(O.filterBlur(1, 50), 50 * Math.tan(Math.PI / 10800), 1e-12);
  close(O.filterBlur(1, 50), 0.014544, 1e-6);
  assert.equal(O.filterBlur(0, 50), 0);
});

test('systemContrast multiplies the defocus disc, lens, diffraction and filters', () => {
  const b = 0.01, nu = 40;
  const ideal = { defocus: b, nu50: 1e9, N: 1e-6, veils: [], filterBlurs: [] };
  close(O.systemContrast(nu, ideal), O.defocusContrast(b, 1 / nu), 1e-6, 'ideal lens = defocus only');
  close(O.systemContrast(nu, { ...ideal, veils: [0.2], filterBlurs: [0] }),
    O.defocusContrast(b, 1 / nu) * 0.8 * 0.98, 1e-6, 'one veil 0.2 and one glass');
  // Lens alone (no defocus): exp(−ln2) = 0.5 at ν50 when N = 2.8 and diffraction is tiny relative.
  const lensOnly = O.systemContrast(70, { defocus: 0, nu50: 70, N: 2.8, veils: [], filterBlurs: [] });
  close(lensOnly, 0.5 * O.diffractionMtf(70, 2.8), 1e-9, 'lens × diffraction');
});

test('fixedBlur adds lens, diffraction and filter blur root-sum-square', () => {
  const lens = O.mtf50Blur(70), diff = O.diffractionBlur(4), net = 0.006;
  close(O.fixedBlur({ nu50: 70, N: 4, filterBlurs: [net] }), Math.sqrt(lens ** 2 + diff ** 2 + net ** 2), 1e-12);
  // 3-4-5 check through effectiveCoc.
  close(O.effectiveCoc(0.025, 0.015), 0.02, 1e-12);
  assert.equal(O.effectiveCoc(0.02, 0.03), 0);
  assert.equal(O.effectiveCoc(0.02, 0.02), 0);
});

/* ---------------- Effective DOF ---------------- */

test('dofEff with no fixed blur is the standard DOF', () => {
  const a = O.dofEff(0.035, 8, 0.000025, 5, 0);
  const b = O.dof(0.035, 8, 0.000025, 5);
  close(a.near, b.near, 1e-12); close(a.far, b.far, 1e-9); close(a.H, b.H, 1e-12);
  close(a.cEff, 0.000025, 1e-15);
});

test('dofEff spends the fixed blur from the CoC (3-4-5)', () => {
  const a = O.dofEff(0.035, 8, 0.000025, 5, 0.000015);
  const b = O.dof(0.035, 8, 0.00002, 5);
  close(a.near, b.near, 1e-9); close(a.far, b.far, 1e-9);
  assert.equal(O.dofEff(0.035, 8, 0.00002, 5, 0.00002), null);
  assert.equal(O.dofEff(0.035, 8, 0.00002, 5, 0.00003), null);
});

test('stopForLimitEff with a constant fixed blur equals the standard solve with c_eff', () => {
  const bFixAt = () => 0.000015;
  const r = O.stopForLimitEff('near', 0.05, 0.000025, 3, 2.5, bFixAt, 1, 22);
  close(r.N, O.stopForNearLimit(0.05, 0.00002, 3, 2.5), 1e-6);
  assert.equal(r.clamped, false);
  const q = O.stopForLimitEff('far', 0.05, 0.000025, 3, 4, bFixAt, 1, 22);
  close(q.N, O.stopForFarLimit(0.05, 0.00002, 3, 4), 1e-6);
});

test('with diffraction the effective DOF peaks strictly inside the stop range', () => {
  const f = 0.035, c = 0.0000207, s = 3;
  const bFixAt = N => O.diffractionBlur(N) / 1000;
  const p = O.peakStop(f, c, s, bFixAt, 1, 22);
  assert.ok(p > 1 && p < 22, `peak ${p}`);
  const span = N => { const d = O.dofEff(f, N, c, s, bFixAt(N)); return d ? d.far - d.near : -1; };
  assert.ok(span(p) >= span(p * 1.1) - 1e-12 && span(p) >= span(p / 1.1) - 1e-12, 'a maximum');
});

test('a near limit no stop can reach clamps at the peak stop (finite)', () => {
  const f = 0.035, c = 0.0000207, s = 3;
  const bFixAt = N => O.diffractionBlur(N) / 1000;
  const r = O.stopForLimitEff('near', f, c, s, 0.3, bFixAt, 1, 22);
  assert.equal(r.clamped, true);
  assert.ok(Number.isFinite(r.N));
  close(r.N, O.peakStop(f, c, s, bFixAt, 1, 22), 1e-9);
});

test('moireLevel takes a supplied system contrast in place of the defocus contrast', () => {
  // Fine grid (ratio 1.5 < 4), no defocus: level 3 on defocus alone, 0 once contrast is 0.05.
  assert.equal(O.moireLevel(0.006, 0.004, 0).level, 3);
  const m = O.moireLevel(0.006, 0.004, 0, 0.05);
  assert.equal(m.level, 0); assert.equal(m.contrast, 0.05);
  assert.equal(O.moireLevel(0.006, 0.004, 0, 0.2).level, 2);
});

test('peakStop maximises N·c_eff even when the far limit is already infinite', () => {
  // 24 mm, CoC 0.019 mm, focus 5 m, Sharp lens (70 lp/mm) + diffraction.
  // b² = l² + (kN)² with l = 2.215/(π·70) mm, k = 2.215·0.00055/(π·0.404) mm per stop number.
  // max N·√(c² − l² − k²N²)  →  N² = (c² − l²) / (2k²)  →  N ≈ 11.87 (by hand).
  const f = 0.024, c = 0.000019, s = 5;
  const bFixAt = N => O.fixedBlur({ nu50: 70, N, filterBlurs: [] }) / 1000;
  const l = 2.215 / (Math.PI * 70), k = (2.215 * 0.00055) / (Math.PI * 0.404), cm = 0.019;
  const expected = Math.sqrt((cm * cm - l * l) / (2 * k * k));
  close(O.peakStop(f, c, s, bFixAt, 1, 22), expected, 0.05, 'peak stop');
  // f/11 puts the near limit at ≈ 2.32 m with an infinite far limit, so a 2.4 m target is reachable.
  const r = O.stopForLimitEff('near', f, c, s, 2.4, bFixAt, 1, 22);
  assert.equal(r.clamped, false);
  close(O.dofEff(f, r.N, c, s, bFixAt(r.N)).near, 2.4, 1e-6, 'near lands on 2.4 m');
});

test('contrastModel gives the same contrast as systemContrast, with the fixed parts worked out once', () => {
  const opts = { nu50: 55, N: 2, veils: [0.1, 0.05], filterBlurs: [0.004, 0] };
  const at = O.contrastModel(opts);
  for (const nu of [5, 20, 60, 140]) {
    for (const defocus of [0, 0.01, 0.05]) {
      close(at(nu, defocus), O.systemContrast(nu, { ...opts, defocus }), 1e-12, `nu ${nu} defocus ${defocus}`);
    }
  }
});
