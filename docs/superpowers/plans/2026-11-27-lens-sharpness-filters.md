# Lens Sharpness and Lens Filters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let DoFoVision users pick a lens sharpness (grade, cine lens family or custom MTF50) and a stack of up to 4 filters, include diffraction, and see the effect on moiré always and on the DOF when a toggle is on.

**Architecture:** Hybrid model (spec approach C). New pure maths in `optics.js` (contrast curves for moiré, equivalent blur discs and a bracketed aperture solve for the effective DOF). Lens and filter data in a new data file `lensdata.js`. `app.js` wires state, analysis, readouts and controls.

**Tech Stack:** Plain ES2020 classic scripts, `node --test`, Playwright smoke test.

**Spec:** `docs/superpowers/specs/2026-11-27-lens-sharpness-filters-design.md`

## Global Constraints

- No build step, no runtime dependencies, must work from `file://`.
- New maths in `optics.js`, each with a test whose expected value is derived independently (not copied from the code).
- Add `DEFAULTS` keys only; never rename or remove one. `normalise()` tolerates missing or odd values; arrays go through `CODECS`.
- New colours: a token on `:root` plus both dark-mode blocks plus `readColors()` if a canvas uses it.
- 390 px width, no horizontal scroll.
- λ = 0.55 µm. Per-glass contrast factor 0.98. Wide-open penalty ×0.9 per stop wider than T2.8. Max 4 filters.
- Default lens: the "Sharp" grade. `effDof` default false. With the toggle off, the DOF numbers are exactly today's.
- Labels (exact copy): toggle "Include lens and filter softness"; DOF label "Standard DOF" / "Effective DOF (lens + filters)"; message "Nothing reaches full sharpness with this lens and filters"; custom hint "higher = sharper; modern cine primes ≈ 60–90"; lens values shown as "approximate".
- Run `npm run check` before every commit.

## Review Focus

1. Old share link with none of the new keys: loads Sharp, no filters, toggle off, no script errors.
2. Malformed `filters` in the hash (unknown type, unknown strength, more than 4): bad entries dropped, the list cut to 4.
3. Toggle on and `b_fix ≥ CoC` (Super 35, auto CoC, f/22): near/far show "—", amber status, guidance says "open up", no NaN anywhere in `state`.
4. Toggle on, dragging the near limit past what any stop can give: the stop clamps at the peak stop, `state.fstop` stays finite.
5. Custom MTF50 typed as 0, negative, empty or 9999: clamped to 5–300.

Each line has a test in the owning task (marked **RF1**–**RF5**).

---

### Task 1: Contrast curves and equivalent blurs (`optics.js`)

**Files:**
- Modify: `optics.js` (new section "Lens, diffraction and filters" after the defocus MTF section; add to the returned object)
- Test: `tests/optics.test.js`

**Interfaces:**
- Produces (all frequencies in cycles/mm, all blurs and lengths in mm):
  - `LAMBDA_MM = 0.00055`, `GLASS_FACTOR = 0.98`
  - `lensMtf(nu, nu50) → number` = exp(−ln2·(nu/nu50)²)
  - `mtf50Blur(nu50) → mm` = 2.215 / (π·nu50)
  - `wideOpenMtf50(nu50, N) → number`: nu50 · 0.9^stops, stops = max(0, 2·log2(2.8/N))
  - `diffractionMtf(nu, N, lambda = LAMBDA_MM) → number`
  - `diffractionBlur(N, lambda = LAMBDA_MM) → mm` = 2.215 / (π·0.404/(lambda·N))
  - `filterBlur(arcmin, fMm) → mm` = fMm·tan(arcmin/60 in radians)
  - `systemContrast(nu, { defocus, nu50, N, veils, filterBlurs }) → number`: defocusContrast(defocus, 1/nu) × lensMtf(nu, wideOpenMtf50(nu50, N)) × diffractionMtf × Π(1−veil) × Π disc MTF(filter blur) × GLASS_FACTOR^veils.length
  - `fixedBlur({ nu50, N, filterBlurs }) → mm` = √(mtf50Blur(wideOpenMtf50(nu50,N))² + diffractionBlur(N)² + Σ filterBlurs²)
  - `effectiveCoc(c, bFix) → mm` = √(c² − bFix²), or 0 when bFix ≥ c

- [ ] **Step 1: Write the failing tests** in `tests/optics.test.js`:
  - `lensMtf(70, 70)` = 0.5 (±1e-12); `lensMtf(0, 70)` = 1.
  - `mtf50Blur` cross-check through an independent route: `defocusContrast(mtf50Blur(70), 1/70)` = 0.5 (±2e-3).
  - `wideOpenMtf50(70, 2.8)` = 70; `wideOpenMtf50(70, 1.4)` = 56.7 (two stops: 70·0.81, ±1e-9); `wideOpenMtf50(70, 8)` = 70.
  - `diffractionMtf`: 1 at nu 0; 0 at and beyond νc = 1/(λN); at nu = νc/2 equals (2/π)(π/3 − (1/2)(√3/2)) = 0.3910 (±1e-4).
  - `diffractionMtf(0.404/(0.00055·8), 8)` = 0.5 (±0.01) and `diffractionBlur(8)` = 0.00768 mm (±2e-5).
  - `filterBlur(1, 50)` = 50·tan(π/10800) = 0.014544 mm (±1e-6).
  - `systemContrast` with nu50 = 1e9, N = 1e-6, no filters equals `defocusContrast(b, 1/nu)` (±1e-6); adding one veil 0.2 multiplies by 0.8·0.98.
  - `effectiveCoc(0.025, 0.015)` = 0.02; `effectiveCoc(0.02, 0.03)` = 0.

- [ ] **Step 2: Run** `npm test`. Expected: the new tests FAIL with "is not a function".
- [ ] **Step 3: Implement** the functions above in `optics.js` and export them. Use `defocusContrast` for every disc MTF.
- [ ] **Step 4: Run** `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `optics.js tests/optics.test.js` — "Optics: lens, diffraction and filter contrast curves and blurs".

### Task 2: Effective DOF and the bracketed aperture solve (`optics.js`)

**Files:**
- Modify: `optics.js`
- Test: `tests/optics.test.js`

**Interfaces:**
- Consumes: Task 1's `fixedBlur`, `effectiveCoc`, existing `dof`, `stopForNearLimit`, `stopForFarLimit`.
- Units: these functions use **metres** like `dof()` (f, c, s, d, bFix). `bFixAt` returns metres, so callers divide Task 1's mm values by 1000.
- Produces:
  - `dofEff(f, N, c, s, bFix) → { H, near, far, cEff } | null` (null when cEff = 0; with bFix = 0 equals `dof`)
  - `peakStop(f, c, s, bFixAt, Nmin, Nmax) → N`: the f-number in [Nmin, Nmax] with the largest effective DOF (far − near, far = ∞ counts as largest; ties go to the smaller N). `bFixAt` is `N → metres`.
  - `stopForLimitEff(which, f, c, s, d, bFixAt, Nmin, Nmax) → { N, clamped }`: `which` is `'near'` or `'far'`. Searches only [Nmin, peakStop] (the wide side). Returns the N whose effective limit lands on d; if no N there reaches d, returns `{ N: peak, clamped: true }`.

Algorithm (not fixed by the signatures): `peakStop` by golden-section search on log N, then a final check of the two ends. `stopForLimitEff` by bisection on log N over [Nmin, peak]: on that branch the near limit falls and the far limit rises as N grows. 60 iterations.

- [ ] **Step 1: Write the failing tests:**
  - `dofEff(f, N, c, s, 0)` equals `dof(f, N, c, s)` for the 35 mm f/8 0.025 mm 5 m case.
  - `dofEff(0.035, 8, 0.000025, 5, 0.000015)` equals `dof(0.035, 8, 0.00002, 5)`.
  - `dofEff(…, bFix ≥ c)` is `null`.
  - With constant `bFixAt = () => 0.000015`, `stopForLimitEff('near', 0.05, 0.000025, 3, 2.5, …, 1, 22).N` equals `stopForNearLimit(0.05, 0.00002, 3, 2.5)` (±1e-6).
  - With diffraction (`bFixAt = N => diffractionBlur(N) / 1000`), `peakStop(0.035, 0.0000207, 3, bFixAt, 1, 22)` is strictly inside (1, 22), and the effective DOF at the peak is ≥ the DOF at peak·1.1 and at peak/1.1.
  - **RF4:** a near target closer than the peak can reach returns `clamped: true` and a finite `N` equal to the peak.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** the three functions and export them.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** — "Optics: effective DOF and bracketed aperture solve".

### Task 3: Lens and filter data (`lensdata.js`)

**Files:**
- Create: `lensdata.js` (global `LensData` in the browser, `module.exports` in Node, like `optics.js`)
- Create: `tests/lensdata.test.js`
- Modify: `index.html` (load `lensdata.js` after `optics.js`, before `app.js`), `package.json` only if the test glob needs it

**Interfaces:**
- Produces:
  - `LensData.LENSES`: array of `{ id, group, name, mtf50 }`. Groups: `'Generic grades'` (ids `very-sharp` 90, `sharp` 70, `medium` 50, `soft` 35, `very-soft` 22), `'Cine lens families (approximate)'` (the spec's list; ids like `arri-signature`), plus `{ id: 'custom', group: 'Custom', name: 'Custom MTF50…' }`.
  - `LensData.DEFAULT_LENS = 'sharp'`, `LensData.GRADE_IDS` (the five grade ids in order).
  - `LensData.FILTERS`: array of `{ id, name, example, strengths: [{ v, label, veil, arcmin, stops }] }` for the spec's ten types. Short ids: `bm` black mist, `gl` glimmer, `sfx` soft effects, `lc` low contrast, `fog`, `ws` warm/coloured soft, `net`, `nd`, `pol`, `clr`.
  - `LensData.filterById(id)`, `LensData.lensById(id)`.

- [ ] **Step 1: Research the values.** Dispatch a research subagent (web) for: published MTF charts or reviews of each cine family at T2.8–T4 (centre-weighted, lens only); typical contrast loss and spread for each filter type and strength. Convert to MTF50 (lp/mm), veil (0–1) and arcmin. Put each source or the reasoning in a comment next to the value. Where nothing is published, rank the family against its neighbours and say so in the comment.
- [ ] **Step 2: Write the failing tests** in `tests/lensdata.test.js`: every lens except custom has `mtf50` in [15, 150]; ids unique; `DEFAULT_LENS` exists; every family `group` is one of the three; every filter type has ≥ 1 strength; within a type, veil and arcmin never decrease as strength grows; ND `stops` = density/0.3 (independently: ND 0.9 → 3 stops); polariser `stops` ≈ 1.5; clear/UV veil 0, arcmin 0, stops 0; every `example` names a brand with "e.g." absent (the UI adds it).
- [ ] **Step 3: Run** `npm test`. Expected: FAIL (module not found).
- [ ] **Step 4: Write** `lensdata.js` with the researched values; add the script tag to `index.html`.
- [ ] **Step 5: Run** `npm run check`. Expected: PASS (the smoke test loads the page with the new script and no errors).
- [ ] **Step 6: Commit** — "Lens and filter data with sources".

### Task 4: State, links and always-on moiré (`app.js`)

**Files:**
- Modify: `app.js` (`DEFAULTS`, `CODECS`, `normalise`, `compute`, `moireAt`, `analyseSurface`)
- Test: `scripts/smoke.js`

**Interfaces:**
- Consumes: Tasks 1 and 3.
- Produces on `o` (from `compute()`): `o.lens` (the entry), `o.nu50` (custom value or the entry's), `o.filters` (resolved strength entries), `o.filterBlursMm` (array, via `filterBlur(arcmin, fmm)`), `o.veils`, `o.lightLossStops`, `o.bFixMm = fixedBlur(...)` in mm.
- New `DEFAULTS`: `lens: 'sharp'`, `lensMtf50: 70`, `filters: []` (each `{ t: id, v: strength }`), `effDof: false`.
- `CODECS.filters`: enc `t:v;t:v`, dec back; unknown ids or strengths dropped in `normalise()`; list cut to 4 (**RF2**). `lensMtf50` clamped 5–300, non-numbers → 70 (**RF5**). Unknown `lens` → `'sharp'`.
- `moireAt`: grid contrast from `Optics.systemContrast(1/pImgMm, …)` instead of the defocus disc alone; `moireLevel` gets that contrast (add an optional `contrast` argument to `moireLevel(pImg, photosite, blur, contrast?)`; when given, it replaces the defocus contrast; add a unit test for it).
- `analyseSurface` safe stop: for each sample with ratio < BAYER_LIMIT, walk `FSTOPS` from the current N towards wider and take the first stop where `systemContrast` < `CONTRAST_GONE`; Infinity if none. Same meaning as today ("open up to X").

- [ ] **Step 1: Write the failing smoke checks:** **RF1** load with an empty hash and with an old-style hash (no new keys): `state.lens === 'sharp'`, `state.filters.length === 0`, `state.effDof === false`, no errors; **RF2** `#filters=bm:0.25;zz:1;nd:0.6;nd:0.9;pol:1;bm:9;clr:0` → filters `bm:0.25, nd:0.6, nd:0.9, pol:1` (4 left, bad ones gone); **RF5** `#lens=custom&lensMtf50=0` → 5, `=9999` → 300, `=abc` → 70; a Very soft lens gives lower worst-grid contrast than Very sharp at the same scene; with the toggle off, near/far equal the old values for the default scene (store the old values first from `Optics.dof`).
- [ ] **Step 2: Run** `npm run smoke`. Expected: FAIL.
- [ ] **Step 3: Implement** the state, codec, normalise, compute and moiré changes above.
- [ ] **Step 4: Run** `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** — "Lens, filters and diffraction in the moiré estimate".

### Task 5: Effective DOF toggle in the analysis, drag, guidance and readouts (`app.js`)

**Files:**
- Modify: `app.js` (`compute`, `dragDepth`, `guidance`, `renderReadouts`, `renderGlance`)
- Test: `scripts/smoke.js`

**Interfaces:**
- Consumes: Task 2 (`dofEff`, `stopForLimitEff`, `peakStop`), Task 4's `o` fields.
- Produces on `o`: `o.effective` (bool), `o.cDof` (the CoC used for DOF: `c` or `cEff`), `o.noSharp` (toggle on and `b_fix ≥ c`), `o.dofLabel` ("Standard DOF" / "Effective DOF (lens + filters)").
- Behaviour:
  - Toggle on: near/far/H from `dofEff`; when `o.noSharp`, near = far = NaN, the hazard test finds no LED in focus, numbers print "—" (`fmtM` prints "—" for NaN), the status banner is `status warn` with "Nothing reaches full sharpness with this lens and filters", and the first tip says what causes it (diffraction at f/X larger than the CoC: "open up"; or lens/filters: "choose a sharper lens or fewer filters").
  - Every tip and tile that uses `c` uses `o.cDof` (far-limit tip, max-focus tip, hyperfocal tile, "Far limit → LED").
  - `dragDepth` with the toggle on uses `stopForLimitEff` with `bFixAt = N => fixedBlur({ nu50: o.nu50, N, filterBlurs: o.filterBlursMm }) / 1000`, `Nmin = FSTOPS[0]`, `Nmax = FSTOPS.at(-1)`; far-limit drag beyond 200 m uses the far-at-infinity branch with `cEff` of the current N.
  - The DOF label shows next to the four simple-mode numbers, above the advanced stat tiles, and at the end of the status banner text.
  - Advanced tile "Lens + filter softness": `b_fix` in µm, sub-line "uses X% of your CoC".
- [ ] **Step 1: Write the failing smoke checks:** toggle off → label "Standard DOF" and numbers unchanged; toggle on with Very soft lens → label "Effective DOF (lens + filters)" and a smaller DOF; **RF3** S35 preset, auto CoC, f/22, toggle on → status text contains "Nothing reaches full sharpness", near shows "—", every number in `state` finite; **RF4** toggle on, drag the near limit to 0.3 m → `state.fstop` finite and equal to the peak stop (±1%).
- [ ] **Step 2: Run** `npm run smoke`. Expected: FAIL.
- [ ] **Step 3: Implement** the behaviour above.
- [ ] **Step 4: Run** `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** — "Effective DOF toggle: numbers, dragging, tips and labels".

### Task 6: Controls (lens picker, chips, filter stack, toggle) and docs

Before this task: invoke `frontend-design`; write button and message copy with `design:ux-copy`.

**Files:**
- Modify: `index.html` (lens panel at `#ctl-lens`, simple-mode controls, methods note at line ~190 which says the tool "ignores lens sharpness"), `app.js` (`buildControls`, `sync`, a `rebuildFilters()` helper alongside `rebuildLists()`), `style.css`
- Modify: `CLAUDE.md`, `README.md` (describe the new model, keys and files; remove "Lens MTF … not modelled" from gotchas)
- Test: `scripts/smoke.js`

**Interfaces:**
- Consumes: `LensData`, Task 4 state keys, Task 5 `o.dofLabel`.
- UI as in the spec "UI (decided)" section: a lens `<select id="lens">` grouped like the camera picker (Custom only in Advanced); `#lensMtf50` number input with the hint; simple-mode chip row `#lens-chips` (five grades plus an extra selected chip showing a family name when one is chosen); filter rows in `#filters` (type select, strength select, remove button), "Add filter" hidden at 4, total light loss in stops when ND/polariser present; simple-mode summary `#filter-summary` ("None" or "Black mist 1/4 + ND 0.6") with an "Edit" button that opens the same editor inline; checkbox `#effDof` in both modes. Filter type options read "Black mist (e.g. Tiffen Black Pro-Mist)".
- [ ] **Step 1: Write the failing smoke checks:** choosing a family in the select sets `state.lens`; Custom shows `#lensMtf50` in Advanced only; a simple-mode chip sets the grade; "Add filter" four times gives 4 rows and hides the button; remove takes one away; ND 0.6 + polariser shows "≈ 3.5 stops"; the toggle checkbox flips `state.effDof`; 390 px: no horizontal scroll with 4 filters open; reload keeps everything (hash round trip).
- [ ] **Step 2: Run** `npm run smoke`. Expected: FAIL.
- [ ] **Step 3: Implement** the controls, CSS and docs.
- [ ] **Step 4: Run** `npm run check`. Expected: PASS. Take screenshots (smoke writes them to `screenshots/`) at desktop and 390 px, light and dark.
- [ ] **Step 5: Review** against `web-design-guidelines` and run `design:accessibility-review` (labels on every select, the remove buttons named "Remove <filter>", focus order, contrast of the new label and amber state). Fix findings, re-run `npm run check`.
- [ ] **Step 6: Commit** — "Lens and filter controls, effective DOF toggle, docs".

### Task 7: Publish to virtualfilmtools.com

**Files:**
- Modify (VirtualFilmTools repo): `scripts/sync-dofovision.sh` (copy `lensdata.js` and version-tag its script src like `optics.js`), `dofovision/*` (by the script)

- [ ] **Step 1:** In VirtualFilmTools: `python scripts/hostinger_files.py pull`; commit any live edits ("Pull live edits").
- [ ] **Step 2:** Update `sync-dofovision.sh` for `lensdata.js`; run `bash scripts/sync-dofovision.sh`. Expected: `dofovision/lensdata.js` exists and `index.html` loads `lensdata.js?v=<hash>` before `app.js`.
- [ ] **Step 3:** Check locally with `php -S localhost:8080` at `/dofovision/`: page loads, no console errors, lens picker and filters work, the site header is there.
- [ ] **Step 4:** Commit in both repos. Ask the user before pushing to the live site.
- [ ] **Step 5:** On the user's yes: get upload credentials (`hosting_files_generate-upload-url`, username `u603520175`, domain `virtualfilmtools.com`), then `python scripts/hostinger_files.py push dofovision/index.html dofovision/app.js dofovision/optics.js dofovision/style.css dofovision/lensdata.js`.
- [ ] **Step 6:** Check https://virtualfilmtools.com/dofovision/ loads the new controls; clear the Hostinger cache if an old version shows.
