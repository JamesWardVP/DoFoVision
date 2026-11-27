'use strict';

/*
 * Browser smoke test: loads the page in headless Chromium, checks for script errors,
 * horizontal overflow on a phone-width screen, numeric cross-checks against hand-derived
 * geometry, and the main controls. Screenshots are written to screenshots/ (git-ignored).
 *
 * Setup (once):  npm install && npx playwright install chromium
 * Run:           npm run smoke
 */
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const pageUrl = hash => 'file://' + path.join(root, 'index.html') + (hash || '');
const shotDir = path.join(root, 'screenshots');
fs.mkdirSync(shotDir, { recursive: true });

let failures = 0;
const check = (ok, msg) => {
  console.log(`${ok ? '  ok ' : 'FAIL '} ${msg}`);
  if (!ok) failures++;
};
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

const SCENES = [
  ['simple', '', 1400, 'dark'],
  ['simple-phone', '#mode=simple&fstopIdx=22&subZ=1.5&camZ=4', 390, 'light'],
  ['default', '#mode=advanced', 1400, 'dark'],
  ['wall-in-focus', '#mode=advanced&fstopIdx=22&subZ=1.5&camZ=4&pitch=1.2', 1400, 'light'],
  ['concave', '#mode=advanced&curve=150&wallW=14&camZ=5&camX=1&subX=-0.5&subZ=2.5&focal=24&stageDepth=8', 1400, 'dark'],
  ['convex', '#mode=advanced&curve=-70&camX=-3&camZ=5&subX=1&subZ=2.5&fstopIdx=15', 1400, 'dark'],
  ['phone', '#mode=advanced&curve=120&fstopIdx=20&subZ=1.5&camZ=4', 390, 'dark'],
  ['custom-wall', '#mode=advanced&wallMode=custom&wallPts=-6,3;-4,0;4,0;6,3&camZ=6&focal=18', 1400, 'dark'],
  ['wild-and-ceiling', '#mode=advanced&wildOn=1&wild=-4.5,3,90,4,3,0;4.5,3,-90,4,3,0&ceilOn=1&ceil=0,3,10,6,3.2,0&camY=1&aimH=2.2&fstopIdx=20', 1400, 'dark'],
];

// Uses Playwright's own Chromium; if that build isn't installed, set CHROMIUM_PATH to any
// Chromium/Chrome executable instead (e.g. /opt/pw-browsers/chromium in the cloud container).
async function launch() {
  const executablePath = process.env.CHROMIUM_PATH;
  try {
    return await chromium.launch(executablePath ? { executablePath } : {});
  } catch (e) {
    const fallback = '/opt/pw-browsers/chromium';
    if (executablePath || !fs.existsSync(fallback)) throw e;
    return chromium.launch({ executablePath: fallback });
  }
}

(async () => {
  const browser = await launch();

  console.log('Scenes');
  for (const [name, hash, width, scheme] of SCENES) {
    const page = await browser.newPage({ viewport: { width, height: 1000 }, colorScheme: scheme });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => m.type() === 'error' && errors.push(m.text()));
    await page.goto(pageUrl(hash));
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(shotDir, `${name}.png`), fullPage: true });
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    const status = (await page.textContent('#status')).trim();
    check(errors.length === 0, `${name}: no script errors ${errors.length ? JSON.stringify(errors) : ''}`);
    check(scrollWidth <= width, `${name}: no horizontal scroll (${scrollWidth}px ≤ ${width}px)`);
    check(status.length > 0, `${name}: status "${status}"`);
    await page.close();
  }

  console.log('Geometry cross-checks');
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  await page.goto(pageUrl('#mode=advanced'));
  const r = await page.evaluate(() => {
    const out = {};
    const run = patch => { Object.assign(state, structuredClone(DEFAULTS), { mode: 'advanced' }, patch); normalise(); return compute(); };

    // Level camera 5 m straight in front of a flat wall: nearest wall depth is exactly 5 m.
    let o = run({ camX: 0, camZ: 5, camY: 2, subX: 0, subZ: 3, aimH: 2 });
    out.straightMin = o.wall.minDepth;
    const n = Optics.wallPlan(o.shape, 0.5);
    const m = moireAt({ p: v3(0, 2, 0), n: v3(n.nx, 0, n.nz), t: v3(n.tx, 0, n.tz) }, o, 5);
    out.pImg = m.pImgMm; out.pImgExpected = state.pitch * (o.v / 5);
    out.blur = m.blurMm; out.blurExpected = 1000 * (o.f * o.f * (5 - o.s)) / (o.N * 5 * (o.s - o.f));
    out.hfov = o.hfov; out.hfovExpected = 2 * Math.atan(state.sensorW / (2 * state.focal));

    // Camera at the centre of a 120° concave wall, level: furthest visible depth = radius.
    o = run({ curve: 120, camX: 0, camY: 2, aimH: 2, subX: 0 });
    state.camZ = o.shape.R; state.subZ = o.shape.R - 2; o = compute();
    out.R = o.shape.R; out.concaveMax = o.wall.maxDepth;

    // In-focus flag agrees with blur ≤ CoC at every sampled visible wall point.
    o = run({ fstopIdx: 22, subZ: 1.5, camZ: 4, curve: 40 });
    let bad = 0, checked = 0;
    for (let i = 0; i <= 40; i++) for (let j = 0; j <= 10; j++) {
      const e = evalWallPoint(wallPoint(o.shape, i / 40, j / 10), o);
      if (!e.visible) continue;
      checked++;
      if (e.inFocus !== (Optics.blurDiameter(o.f, o.N, o.s, e.depth) <= o.c * (1 + 1e-9))) bad++;
    }
    out.checked = checked; out.bad = bad;

    // A two-point custom wall is the same flat wall: straight-on depth is still 5 m.
    o = run({ wallMode: 'custom', wallPts: [{ x: -5, z: 0 }, { x: 5, z: 0 }], camX: 0, camZ: 5, camY: 2, subX: 0, subZ: 3, aimH: 2 });
    out.customMin = o.wall.minDepth;
    // A wild wall 2 m in front of the camera, facing it, square-on: nearest LED at 2 m.
    o = run({ camX: 0, camZ: 8, camY: 2, subX: 0, subZ: 3, aimH: 2, wildOn: true, wild: [{ x: 0, z: 10, rot: 180, w: 4, h: 4, b: 0 }] });
    state.camZ = 8; state.subZ = 12; o = compute();
    out.wildMin = o.results[1].minDepth; out.wildName = o.results[1].S.name;
    // Ceiling 1 m above a camera that looks 45° up: the axis meets it at √2 m.
    o = run({ camX: 0, camZ: 6, camY: 2, subX: 0, subZ: 4, aimH: 4, ceilOn: true, ceil: { x: 0, z: 4, w: 6, d: 6, h: 3, rot: 0 } });
    const ceil = o.results.find(x => x.S.kind === 'h');
    out.ceilVisible = ceil.visible > 0; out.ceilMin = ceil.minDepth;

    // Dragging the far limit to 6 m lands it there (to within a third of a stop),
    // keeping the focus where it was; same for the near limit.
    o = run({ focusAuto: false, focus: 3, fstopIdx: FSTOPS.indexOf(2.8) });
    lastO = o;
    dragDepth('far', 6); o = compute();
    out.dragFar = o.far; out.dragFarFocus = o.s; out.dragStop = apertureN();
    lastO = o;
    dragDepth('near', 2.5); o = compute();
    out.dragNear = o.near; out.dragNearFocus = o.s; out.dragNearStop = apertureN();
    lastO = o;
    dragDepth('focus', 4.2); o = compute();
    out.dragFocus = [state.focus, state.focusAuto, apertureN()];
    // A stop control goes back to whole third stops.
    set('fstopIdx', FSTOPS.indexOf(4));
    out.afterStop = [state.fstop, apertureN()];

    state = structuredClone(DEFAULTS); state.mode = 'advanced'; update();
    return out;
  });
  check(near(r.straightMin, 5), `nearest wall depth straight-on = 5 m (got ${r.straightMin})`);
  check(near(r.pImg, r.pImgExpected, 1e-9), `imaged LED pitch = pitch·v/d (${r.pImg.toFixed(5)} mm)`);
  check(near(r.blur, r.blurExpected, 1e-9), `blur at wall = f²|d−s|/(N·d·(s−f)) (${r.blur.toFixed(5)} mm)`);
  check(near(r.hfov, r.hfovExpected, 1e-12), 'horizontal FOV = 2·atan(w / 2f)');
  check(near(r.concaveMax, r.R, 1e-6), `concave wall from its centre: max depth = R (${r.R.toFixed(3)} m)`);
  check(r.checked > 0 && r.bad === 0, `in-focus flag matches blur ≤ CoC at ${r.checked} points`);
  check(near(r.customMin, 5, 1e-9), `two-point custom wall straight-on = 5 m (got ${r.customMin})`);
  check(near(r.wildMin, 2, 1e-6) && r.wildName === 'Wild wall 1', `wild wall facing the camera at 2 m (got ${r.wildMin})`);
  check(r.ceilVisible && r.ceilMin > 0 && r.ceilMin < 2, `LED ceiling is analysed (nearest ${r.ceilMin.toFixed(3)} m)`);
  check(Math.abs(r.dragFar - 6) / 6 < 0.005 && r.dragFarFocus === 3,
    `dragging the far limit to 6 m → far ${r.dragFar.toFixed(2)} m at f/${r.dragStop}, focus stays 3 m`);
  check(Math.abs(r.dragNear - 2.5) / 2.5 < 0.005 && r.dragNearFocus === 3,
    `dragging the near limit to 2.5 m → near ${r.dragNear.toFixed(2)} m at f/${r.dragNearStop}, focus stays 3 m`);
  check(r.dragFocus[0] === 4.2 && r.dragFocus[1] === false && r.dragFocus[2] === r.dragNearStop,
    `dragging the focus point → focus ${r.dragFocus[0]} m, aperture unchanged`);
  check(r.afterStop[0] === 0 && r.afterStop[1] === 4, `a stop control returns to whole third stops (f/${r.afterStop[1]})`);

  console.log('Controls');
  await page.fill('#sensorW', '30');
  await page.press('#sensorW', 'Enter');
  let v = await page.evaluate(() => [state.body, state.sensorW]);
  check(v[0] === 'custom' && v[1] === 30, 'typing a sensor width switches to Custom');
  await page.selectOption('#body', 'apsc');
  v = await page.evaluate(() => [state.sensorW, state.sensorH, document.getElementById('sensorW').value]);
  check(v[0] === 23.5 && v[1] === 15.6 && v[2] === '23.5', 'choosing APS-C fills 23.5 × 15.6 mm');
  await page.selectOption('#pitchSel', '1.2');
  check(await page.evaluate(() => state.pitch) === 1.2, 'pitch preset 1.2 mm');
  await page.fill('#pitch', '3.1');
  await page.press('#pitch', 'Enter');
  v = await page.evaluate(() => [state.pitch, document.getElementById('pitchSel').value]);
  check(v[0] === 3.1 && v[1] === 'custom', 'custom pitch entry shows "Custom…"');
  await page.fill('#in-curve', '90');
  await page.locator('#in-curve').dispatchEvent('input');
  v = await page.evaluate(() => [state.curve, document.getElementById('curve-info').textContent]);
  check(v[0] === 90 && v[1].includes('radius 6.37 m'), `curvature slider → ${v[1]}`);

  // Dragging the camera in the top view moves it.
  const before = await page.evaluate(() => [state.camX, state.camZ]);
  const t = await page.evaluate(() => {
    const r = document.getElementById('top').getBoundingClientRect();
    return [r.x + topView.X(state.camX), r.y + topView.Y(state.camZ)];
  });
  await page.mouse.move(t[0], t[1]);
  await page.mouse.down();
  await page.mouse.move(t[0] + 80, t[1] - 40, { steps: 5 });
  await page.mouse.up();
  const after = await page.evaluate(() => [state.camX, state.camZ]);
  check(after[0] > before[0] && after[1] < before[1], `dragging the camera moves it (${before} → ${after})`);

  // Switches and layout controls, clicked the way a user would.
  await page.click('text=Show wild walls');
  v = await page.evaluate(() => [state.wildOn, document.querySelectorAll('#wild-list .card').length]);
  check(v[0] === true && v[1] === 1, 'wild walls switch turns them on with one wall');
  await page.click('#wild-add');
  check(await page.evaluate(() => state.wild.length) === 2, '"Add wild wall" adds a second one');
  await page.click('text=Show LED ceiling');
  v = await page.evaluate(() => [state.ceilOn, lastO.results.map(r => r.S.kind).join('')]);
  check(v[0] === true && v[1] === 'vvvh', `ceiling switch adds the ceiling (surfaces ${v[1]})`);
  await page.click('text=Focus on subject');
  check(await page.evaluate(() => state.focusAuto) === false, 'follow-focus switch toggles');
  await page.click('button[data-wallmode="custom"]');
  await page.click('#pt-add-right');
  v = await page.evaluate(() => [state.wallMode, state.wallPts.length, document.querySelectorAll('#wall-pts .pt-row').length]);
  check(v[0] === 'custom' && v[1] === v[2] && v[1] >= 3, `custom wall: points added and listed (${v[1]})`);
  await page.click('button[data-mode="simple"]');
  await page.click('text=Focus follows the talent');
  v = await page.evaluate(() => [state.mode, state.focusAuto]);
  check(v[0] === 'simple' && v[1] === true, 'simple mode: follow-focus switch works');

  // Side view: off-axis wild walls are shown, and walls / ceiling drag back-forward and up-down.
  await page.click('button[data-mode="advanced"]');
  await page.evaluate(() => {
    Object.assign(state, structuredClone(DEFAULTS), {
      mode: 'advanced', camX: 0, camZ: 7, camY: 1.6, subX: 0, subZ: 4, aimH: 1.6,
      wildOn: true, wild: [{ x: -4.5, z: 4, rot: 90, w: 4, h: 3, b: 0 }],
      ceilOn: true, ceil: { x: 0, z: 3, w: 6, d: 4, h: 4, rot: 0 },
    });
    rebuildLists(); update();
  });
  const sideDrag = async (id, dx, dy) => {
    const at = await page.evaluate(id => { sideCanvas.scrollIntoView({ block: 'center' }); const r = sideCanvas.getBoundingClientRect(); const h = handles.side.find(h => h.id === id); return h && [r.x + h.x, r.y + h.y]; }, id);
    if (!at) return false;
    await page.mouse.move(at[0], at[1]); await page.mouse.down();
    await page.mouse.move(at[0] + dx, at[1] + dy, { steps: 6 }); await page.mouse.up();
    return true;
  };
  const before2 = await page.evaluate(() => ({ wild: { ...state.wild[0] }, ceil: { ...state.ceil }, wallZ: state.wallZ }));
  check(await sideDrag('wild:0:side', 0, -40), 'side view shows an off-to-the-side wild wall with a handle');
  check(await sideDrag('ceil:side', 60, -30), 'side view has a ceiling handle');
  check(await sideDrag('wall:side', -50, 0), 'side view has a main wall handle');
  const after2 = await page.evaluate(() => ({ wild: { ...state.wild[0] }, ceil: { ...state.ceil }, wallZ: state.wallZ }));
  check(after2.wild.b > before2.wild.b, `dragging a wild wall up raises it (bottom ${before2.wild.b} → ${after2.wild.b} m)`);
  check(after2.ceil.h > before2.ceil.h && after2.ceil.z < before2.ceil.z, `ceiling moves up and further away (h ${before2.ceil.h} → ${after2.ceil.h}, z ${before2.ceil.z} → ${after2.ceil.z})`);
  check(after2.wallZ > before2.wallZ, `dragging the wall left brings it closer (wallZ ${before2.wallZ} → ${after2.wallZ})`);
  await sideDrag('wall:side', 0, -40);
  const bottom = await page.evaluate(() => state.wallBottom);
  check(bottom > 0, `dragging the wall up raises its bottom edge (0 → ${bottom} m)`);

  // A wild wall behind the camera still shows in the side view, behind (left of) the camera.
  const behind = await page.evaluate(() => {
    Object.assign(state, structuredClone(DEFAULTS), {
      mode: 'advanced', camX: 0, camZ: 6, camY: 1.6, subX: 0, subZ: 3, aimH: 1.6,
      wildOn: true, wild: [{ x: 0, z: 9, rot: 0, w: 4, h: 3, b: 0 }],
      ceilOn: true, ceil: { x: 0, z: 6, w: 4, d: 6, h: 4, rot: 0 },
    });
    rebuildLists(); update();
    const cam = handles.side.find(h => h.id === 'camera'), wild = handles.side.find(h => h.id === 'wild:0:side');
    const ceil = handles.side.find(h => h.id === 'ceil:side');
    return { cam: cam.x, wild: wild && wild.x, ceilSpan: [lastO.sections.ceil.t0, lastO.sections.ceil.t1] };
  });
  check(behind.wild !== undefined && behind.wild < behind.cam, `wild wall behind the camera is drawn behind it (x ${behind.wild?.toFixed(0)} < camera ${behind.cam.toFixed(0)})`);
  check(behind.ceilSpan[0] < 0 && behind.ceilSpan[1] > 0, `a ceiling over the camera is shown both sides of it (${behind.ceilSpan.map(v => v.toFixed(1))} m)`);
  check(await sideDrag('wild:0:side', -30, 0), 'the wild wall behind the camera can be dragged');

  // Side view: the camera and the talent move along the line of sight and up/down.
  await page.evaluate(() => {
    Object.assign(state, structuredClone(DEFAULTS), { mode: 'advanced', camX: 0, camZ: 7, camY: 1.5, subX: 0, subZ: 4, aimH: 1.6, subH: 1.8, focusAuto: false, focus: 3 });
    rebuildLists(); update();
  });
  const cam0 = await page.evaluate(() => [state.camZ, state.camY]);
  await sideDrag('camera', -40, -30);
  const cam1 = await page.evaluate(() => [state.camZ, state.camY]);
  check(cam1[0] > cam0[0] && cam1[1] > cam0[1], `side view: camera moves back and up (z ${cam0[0]} → ${cam1[0]}, height ${cam0[1]} → ${cam1[1]})`);
  const sub0 = await page.evaluate(() => [state.subZ, state.subH]);
  check(await sideDrag('subject', 40, -20), 'side view has a talent handle');
  const sub1 = await page.evaluate(() => [state.subZ, state.subH]);
  check(sub1[0] < sub0[0] && sub1[1] > sub0[1], `side view: talent moves toward the wall and taller (z ${sub0[0]} → ${sub1[0]}, height ${sub0[1]} → ${sub1[1]})`);
  const fx0 = await page.evaluate(() => state.focus);
  check(await sideDrag('focus', 30, 0), 'side view has a focus point handle');
  const fx1 = await page.evaluate(() => state.focus);
  check(fx1 > fx0, `side view: dragging the focus point moves the focus (${fx0} → ${fx1} m)`);

  console.log('Lens and filters');
  // Load a hash in a fresh page; return the page, its script errors and the state.
  const openAt = async (hash, width = 1400) => {
    const p = await browser.newPage({ viewport: { width, height: 1000 } });
    const errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.goto(pageUrl(hash));
    await p.waitForTimeout(200);
    return { p, errs, st: await p.evaluate(() => structuredClone(state)) };
  };
  for (const [label, hash] of [['empty link', ''], ['old link', '#mode=advanced&focal=50&fstopIdx=12&pitch=1.9']]) {
    const { p, errs, st } = await openAt(hash);
    check(errs.length === 0 && st.lens === 'sharp' && st.filters?.length === 0 && st.effDof === false,
      `${label}: Sharp lens, no filters, standard DOF, no errors (${st.lens}, ${st.filters?.length}, ${st.effDof})`);
    await p.close();
  }
  {
    const { p, st } = await openAt('#filters=bm:0.25;zz:1;nd:0.6;nd:0.9;pol:1;bm:9;clr:1');
    const got = (st.filters || []).map(f => `${f.t}:${f.v}`).join(';');
    check(got === 'bm:0.25;nd:0.6;nd:0.9;pol:1', `bad filters dropped, list cut to 4 (${got})`);
    await p.close();
  }
  for (const [v, want] of [['0', 5], ['9999', 300], ['abc', 70], ['-4', 5]]) {
    const { p, st } = await openAt(`#lens=custom&lensMtf50=${v}`);
    check(st.lens === 'custom' && st.lensMtf50 === want, `custom MTF50 "${v}" → ${want} (got ${st.lensMtf50})`);
    await p.close();
  }
  {
    const { p, st } = await openAt('#lens=nope');
    check(st.lens === 'sharp', `unknown lens id falls back to Sharp (${st.lens})`);
    await p.close();
  }
  const lf = await page.evaluate(() => {
    const run = patch => { Object.assign(state, structuredClone(DEFAULTS), { mode: 'advanced' }, patch); normalise(); return compute(); };
    const scene = { subZ: 3, camZ: 6, focusAuto: true, pitch: 2.6, focal: 85, fstopIdx: FSTOPS.indexOf(5.6) };
    const sharp = run({ ...scene, lens: 'very-sharp' });
    const soft = run({ ...scene, lens: 'very-soft' });
    const misted = run({ ...scene, lens: 'very-sharp', filters: [{ t: 'bm', v: 2 }] });
    const plain = run({});
    const ref = Optics.dof(plain.f, plain.N, plain.c, plain.s);
    state = structuredClone(DEFAULTS); state.mode = 'advanced'; update();
    return {
      sharpC: sharp.wall.worst?.contrast, softC: soft.wall.worst?.contrast, mistC: misted.wall.worst?.contrast,
      near: [plain.near, ref.near], far: [plain.far, ref.far], bFix: plain.bFixMm,
    };
  });
  check(lf.softC < lf.sharpC, `a very soft lens leaves less LED grid contrast than a very sharp one (${lf.softC?.toFixed(3)} < ${lf.sharpC?.toFixed(3)})`);
  check(lf.mistC < lf.sharpC, `a black mist 2 lowers the LED grid contrast (${lf.mistC?.toFixed(3)} < ${lf.sharpC?.toFixed(3)})`);
  check(lf.near[0] === lf.near[1] && lf.far[0] === lf.far[1], 'toggle off: near and far are the standard DOF exactly');
  check(lf.bFix > 0 && lf.bFix < 0.05, `fixed blur from lens and diffraction is computed (${lf.bFix})`);

  console.log('Effective DOF toggle');
  {
    const { p, errs } = await openAt('#mode=simple&lens=medium&focusAuto=0&focus=3&fstopIdx=12');
    const off = await p.evaluate(() => ({ label: lastO.dofLabel, span: lastO.far - lastO.near, status: document.getElementById('status').textContent }));
    check(off.label === 'Standard DOF' && off.status.includes('Standard DOF'), `toggle off: "${off.label}" shown in the status`);
    const on = await p.evaluate(() => { state.effDof = true; update(); return { label: lastO.dofLabel, span: lastO.far - lastO.near, glance: document.getElementById('glance').textContent }; });
    check(on.label === 'Effective DOF (lens + filters)' && on.glance.includes('Effective DOF (lens + filters)'), `toggle on: "${on.label}" shown next to the numbers`);
    check(on.span > 0 && on.span < off.span, `a medium lens shortens the effective DOF (${on.span.toFixed(2)} < ${off.span.toFixed(2)} m)`);
    check(errs.length === 0, 'no script errors with the toggle on');
    await p.close();
  }
  {
    // Super 35, auto CoC ≈ 0.0207 mm, Sharp lens, f/22: diffraction alone ≈ 0.021 mm > CoC.
    const { p, errs } = await openAt('#mode=simple&body=s35&cocAuto=1&fstopIdx=27&effDof=1', 390);
    const r = await p.evaluate(() => ({
      status: document.getElementById('status').textContent, cls: document.getElementById('status').className,
      glance: document.getElementById('glance').textContent, noSharp: lastO.noSharp,
      finite: Object.entries(state).every(([, v]) => typeof v !== 'number' || Number.isFinite(v)),
      tips: guidance(lastO).join(' '),
    }));
    check(r.noSharp && r.status.includes('Nothing reaches full sharpness with this lens and filters') && r.cls.includes('warn'),
      `nothing sharp: amber status "${r.status}"`);
    check(r.glance.includes('—') && !r.glance.includes('NaN'), 'nothing sharp: the numbers show "—"');
    check(/diffraction/i.test(r.tips) && /open up/i.test(r.tips), 'nothing sharp: the tip names diffraction and says to open up');
    check(r.finite && errs.length === 0, 'nothing sharp: every number in state is finite, no errors');
    await p.close();
  }
  {
    const { p } = await openAt('#mode=advanced&effDof=1&focusAuto=0&focus=3&fstopIdx=12');
    const r = await p.evaluate(() => {
      lastO = compute();
      const o = lastO;
      const bFixAt = N => Optics.fixedBlur({ nu50: o.nu50, N, filterBlurs: o.filterBlursMm }) / 1000;
      const peak = Optics.peakStop(o.f, o.c, o.s, bFixAt, FSTOPS[0], FSTOPS.at(-1));
      dragDepth('near', 0.3);
      const after = apertureN();
      lastO = compute();
      dragDepth('near', 2.5);
      const o2 = compute();
      return { peak, after, near2: o2.near, tile: document.getElementById('readouts').textContent };
    });
    check(Number.isFinite(r.after) && Math.abs(r.after / r.peak - 1) < 0.01, `dragging the near limit past the best DOF stops at the peak stop (f/${r.after.toFixed(2)} ≈ f/${r.peak.toFixed(2)})`);
    check(Math.abs(r.near2 - 2.5) < 0.01, `toggle on: dragging the near limit to 2.5 m lands it there (${r.near2.toFixed(3)} m)`);
    check(r.tile.includes('Lens + filter softness'), 'advanced: "Lens + filter softness" tile');
    // Past the peak stop the LED is soft because diffraction shrank the DOF: the tip must say open up.
    const t = await p.evaluate(() => {
      Object.assign(state, structuredClone(DEFAULTS), { mode: 'advanced', effDof: true, lens: 'ultra-prime', camX: 0, camZ: 3.4, camY: 2, aimH: 2, subX: 0, subZ: 2,
        focusAuto: false, focus: 3, focal: 50, cocAuto: false, coc: 0.019, fstopIdx: FSTOPS.indexOf(16) });
      normalise(); const o = compute();
      return { D: o.wall.minDepth, far: o.far, hot: o.wall.inFocus, tips: guidance(o).join(' ') };
    });
    check(t.hot === 0 && /Opening up/.test(t.tips) && !/Stopping down past/.test(t.tips) && !/f\/0/.test(t.tips),
      `past the peak stop the tip says to open up (D ${t.D.toFixed(2)} m, far ${t.far.toFixed(2)} m): ${t.tips.replace(/<[^>]+>/g, '').slice(0, 120)}`);
    await p.close();
  }

  console.log('Grades scale with sensor size');
  {
    const { p, errs } = await openAt('#mode=advanced&body=two-thirds&cocAuto=1&lens=sharp&fstopIdx=12&effDof=1');
    const r = await p.evaluate(() => ({
      noSharp: lastO.noSharp, nu50: lastO.nu50,
      grades: [...document.querySelectorAll('#lens option')].filter(o => LensData.GRADE_IDS.includes(o.value)).map(o => o.textContent),
      family: document.querySelector('#lens option[value="master-prime"]').textContent,
      eq: document.getElementById('lens-eq').textContent, eqHidden: document.getElementById('lens-eq').hidden,
    }));
    check(!r.noSharp, `2/3-inch, Sharp grade, f/4, effective DOF: something is sharp (MTF50 ${r.nu50.toFixed(0)} lp/mm)`);
    check(r.grades.every(t => !/lp\/mm/.test(t)), `grade names carry no fixed lp/mm (${r.grades.join(', ')})`);
    check(/88 lp\/mm/.test(r.family), `families keep their own lp/mm (${r.family})`);
    check(!r.eqHidden && /≈ 1\d\d lp\/mm on this sensor/.test(r.eq), `the grade's value on this sensor is shown ("${r.eq}")`);
    await p.selectOption('#lens', 'master-prime');
    check(await p.evaluate(() => document.getElementById('lens-eq').hidden), 'the sensor value hides for a lens family');
    check(errs.length === 0, 'no script errors with a small sensor');
    await p.close();
  }

  console.log('Small fixes');
  {
    const { p, errs } = await openAt('#mode=advanced&lens=custom');
    await p.fill('#lensMtf50', '0'); await p.press('#lensMtf50', 'Tab');
    const v = await p.evaluate(() => [state.lensMtf50, document.getElementById('lensMtf50').value]);
    check(v[0] === 5 && v[1] === '5', `an out-of-range MTF50 shows the value used after leaving the box (${v})`);
    await p.fill('#lensMtf50', ''); await p.press('#lensMtf50', 'Tab');
    check(await p.inputValue('#lensMtf50') === '5', 'an empty MTF50 box shows the value used again');
    // Nothing sharp: the hyperfocal marker has no finite place and is not drawn.
    const labels = await p.evaluate(() => {
      Object.assign(state, { body: 's35', cocAuto: true, lens: 'sharp', fstopIdx: FSTOPS.length - 1, effDof: true });
      normalise(); const seen = []; const orig = label;
      label = (ctx, text, ...rest) => { seen.push(text); return orig(ctx, text, ...rest); };
      try { update(); } finally { label = orig; }
      return { noSharp: lastO.noSharp, seen };
    });
    check(labels.noSharp && !labels.seen.some(t => /Hyperfocal/.test(t)), `nothing sharp: no hyperfocal marker (labels: ${labels.seen.filter(t => t).slice(0, 6).join(', ')})`);
    check(errs.length === 0, 'no script errors');
    await p.close();
  }

  console.log('Lens and filter controls');
  {
    const { p, errs } = await openAt('#mode=advanced');
    await p.selectOption('#lens', 'cooke-s4');
    check(await p.evaluate(() => state.lens) === 'cooke-s4', 'choosing a lens family sets the lens');
    await p.selectOption('#lens', 'custom');
    check(await p.isVisible('#lensMtf50'), 'Custom shows the MTF50 entry in Advanced');
    await p.fill('#lensMtf50', '55'); await p.press('#lensMtf50', 'Enter');
    check(await p.evaluate(() => state.lensMtf50) === 55, 'typing an MTF50 sets it');
    check((await p.$$eval('#lens option', os => os.map(o => o.value))).includes('custom'), 'Advanced lens list has Custom');

    for (let i = 0; i < 4; i++) await p.click('#filter-add');
    check(await p.evaluate(() => state.filters.length) === 4 && await p.locator('#filters .f-row').count() === 4, '"+ Add filter" four times gives 4 rows');
    check(!(await p.isVisible('#filter-add')), '"+ Add filter" hides at 4 filters');
    await p.click('#filters .f-row:nth-child(2) [data-del]');
    check(await p.evaluate(() => state.filters.length) === 3, 'Remove takes one filter away');
    await p.evaluate(() => { state.filters = [{ t: 'nd', v: 0.6 }, { t: 'pol', v: 1 }]; rebuildFilters(); update(); });
    check((await p.textContent('#filter-loss')).includes('3.5 stops'), `ND 0.6 + polariser shows 3.5 stops (${await p.textContent('#filter-loss')})`);
    await p.evaluate(() => { state.filters = [{ t: 'nd', v: 0.3 }]; rebuildFilters(); update(); });
    check((await p.textContent('#filter-loss')) === 'Filters cost about 1 stop of light.', `one stop is singular (${await p.textContent('#filter-loss')})`);
    await p.evaluate(() => { state.filters = [{ t: 'nd', v: 0.6 }, { t: 'pol', v: 1 }]; rebuildFilters(); update(); });
    const lensName = await p.evaluate(() => { const ids = document.getElementById('lens').getAttribute('aria-labelledby'); return ids ? ids.split(' ').map(i => document.getElementById(i).textContent).join(' ') : null; });
    check(lensName === 'Lens sharpness', `the lens picker is named by its label only (${lensName})`);
    await p.selectOption('#filters .f-row:nth-child(1) [data-k="t"]', 'bm');
    const f0 = await p.evaluate(() => ({ ...state.filters[0], ok: LensData.filterById('bm').strengths.some(s => s.v === state.filters[0].v) }));
    check(f0.t === 'bm' && f0.ok, `changing a filter type picks a valid strength (${f0.t}:${f0.v})`);
    const remLabel = await p.getAttribute('#filters .f-row:nth-child(1) [data-del]', 'aria-label');
    check(/^Remove Black mist/.test(remLabel || ''), `remove buttons are named ("${remLabel}")`);

    await p.click('label:has(#effDof)');
    check(await p.evaluate(() => state.effDof) === true, 'the Advanced switch turns on the effective DOF');

    // Hash round trip
    await p.waitForTimeout(400);
    const hash = await p.evaluate(() => location.hash);
    const again = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    await again.goto(pageUrl(hash)); await again.waitForTimeout(200);
    const st2 = await again.evaluate(() => ({ lens: state.lens, m: state.lensMtf50, f: state.filters, e: state.effDof }));
    check(st2.lens === 'custom' && st2.m === 55 && st2.f.length === 2 && st2.f[0].t === 'bm' && st2.e === true, 'reload keeps lens, filters and toggle');
    await again.close();
    check(errs.length === 0, `no script errors using the controls ${errs.length ? JSON.stringify(errs) : ''}`);
    await p.close();
  }
  {
    const { p, errs } = await openAt('#mode=simple&lens=cooke-s4', 390);
    const chips = await p.$$eval('#s-lens [data-lens]', bs => bs.map(b => [b.dataset.lens, b.getAttribute('aria-pressed')]));
    check(chips.some(([id, on]) => id === 'cooke-s4' && on === 'true'), 'Simple: a chosen family shows as a selected chip');
    await p.click('#s-lens [data-lens="soft"]');
    check(await p.evaluate(() => state.lens) === 'soft', 'Simple: a grade chip sets the lens');
    check(!(await p.$$eval('#s-lens [data-lens]', bs => bs.map(b => b.dataset.lens))).includes('cooke-s4'), 'Simple: the family chip goes once a grade is chosen');
    check((await p.textContent('#filter-summary')).includes('None'), 'Simple: filter summary says None');
    await p.click('#s-filters-edit');
    for (let i = 0; i < 4; i++) await p.click('#s-filter-add');
    check(await p.evaluate(() => state.filters.length) === 4, 'Simple: the inline editor adds filters');
    check(!(await p.textContent('#filter-summary')).includes('None'), 'Simple: the summary lists the filters');
    await p.click('label:has(#s-effDof)');
    check(await p.evaluate(() => state.effDof) === true, 'Simple: the switch turns on the effective DOF');
    // Keyboard: focus stays on the chip or select that was used.
    await p.focus('#s-lens [data-lens="medium"]'); await p.keyboard.press('Enter');
    check(await p.evaluate(() => document.activeElement?.dataset?.lens) === 'medium', 'keyboard: focus stays on the lens chip after choosing it');
    await p.focus('#s-filters .f-row:nth-child(1) [data-k="v"]');
    await p.selectOption('#s-filters .f-row:nth-child(1) [data-k="v"]', '0.5');
    const fa = await p.evaluate(() => { const e = document.activeElement; return [e?.closest('#s-filters') !== null, e?.dataset?.k, e?.dataset?.i]; });
    check(fa[0] && fa[1] === 'v' && fa[2] === '0', `keyboard: focus stays on the filter strength after changing it (${fa})`);
    const sw = await p.evaluate(() => document.documentElement.scrollWidth);
    check(sw <= 390, `Simple 390 px with 4 filters open: no horizontal scroll (${sw}px)`);
    await p.screenshot({ path: path.join(shotDir, 'filters-phone.png'), fullPage: true });
    check(errs.length === 0, `Simple: no script errors ${errs.length ? JSON.stringify(errs) : ''}`);
    await p.close();
  }
  {
    const { p } = await openAt('#mode=simple');
    check(!(await p.$$eval('#lens option', os => os.map(o => o.value).filter(v => v === 'custom'))).length || !(await p.isVisible('#lens')),
      'Simple: no Custom MTF50 entry');
    await p.close();
  }

  await browser.close();
  console.log(failures ? `\n${failures} check(s) failed` : `\nAll checks passed. Screenshots in screenshots/`);
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
