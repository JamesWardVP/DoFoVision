# Lens sharpness and lens filters: design

Date: 2026-11-27. Status: approved by the user on 2026-11-27.

## Intent

DoFoVision treats the lens as perfect: the only blur it knows is defocus. Real lenses
differ in sharpness, small apertures add diffraction, and DPs put filters (diffusion,
ND, polarisers, nets) in front of the lens. All of these change how much of the LED
grid reaches the sensor, so they change the moiré risk and whether the wall looks
sharp. The tool should let the user describe the lens and the filter stack and see
the effect, without breaking the standard DOF numbers ACs rely on.

## Goals

1. Lens sharpness, chosen three ways: generic grades, real spherical cine lens
   families (one approximate value per family), or a custom MTF50 in lp/mm
   (Advanced mode only).
2. A filter stack of up to 4 filters, chosen from generic types with brand examples.
3. Diffraction from the f-number, always on, no input.
4. Moiré and the "LED pixels visible" estimate always include lens, filters and
   diffraction.
5. A toggle, **"Include lens and filter softness"**, that switches the DOF numbers,
   the in-focus hazard test and near/far dragging from **standard** to **effective**
   DOF. A label always says which one is shown.

## Non-goals

- Anamorphic lenses (the squeeze changes the field of view; not modelled).
- Per-focal-length lens data (one value per family).
- Exposure maths. ND and polariser show stops of light lost as information only;
  nothing re-solves the aperture for exposure.
- Halation, flare and colour effects of filters (only their effect on fine-detail
  contrast and blur is modelled).

## Anti-goals

- The standard DOF numbers must never change while the toggle is off.
- Presenting estimates as measurements. Every lens value and filter value is
  labelled approximate, and the UI says which DOF is shown at all times.
- Breaking shared links: existing URL-hash keys keep their meaning.

## Constraints (from the project)

- No build step, no runtime dependencies, works from `file://`.
- New maths goes in `optics.js` with unit tests whose expected values are derived
  independently (CLAUDE.md).
- New `DEFAULTS` keys only; `normalise()` tolerates missing or odd values; array
  values go through `CODECS`.
- New colours need tokens on `:root` and both dark-mode blocks.
- Works at 390 px width with no horizontal scroll (smoke test).

## Approaches considered

- **A. Blur discs only.** Every element is an equivalent blur, combined root-sum-square.
  Simple, exact effective DOF, but treats diffusion as blur and overstates how much
  it hides the LED grid.
- **B. Contrast curves (MTF) only.** Most correct moiré; diffusion behaves like
  diffusion. But "in focus" needs a new contrast threshold and a numeric DOF solve,
  which is hard to explain to an AC.
- **C. Hybrid (chosen by the user).** Moiré uses the product of contrast curves (B).
  The effective DOF uses equivalent blur discs (A), so the numbers stay explainable:
  "lens + filters + diffraction use X µm of your CoC". Chosen because moiré is the
  hazard the tool exists to catch, and the DOF numbers must stay explainable.

## The model (decided)

All frequencies ν in cycles/mm on the sensor; all blur diameters in mm on the sensor.

**Lens.** Each lens choice has an MTF50 `ν50` (lp/mm). Contrast curve (Gaussian):
`M_lens(ν) = exp(−ln2 · (ν/ν50)²)`. Equivalent blur: the uniform disc with the same
MTF50, `b_lens = 2.215 / (π · ν50)` (2·J1(x)/x = 0.5 at x ≈ 2.215).

**Diffraction.** λ = 0.55 µm. Cut-off `νc = 1/(λN)`. Contrast curve: the standard
circular-aperture diffraction MTF,
`M_diff(ν) = (2/π)(φ − cosφ·sinφ)`, `φ = arccos(ν/νc)`, 0 beyond νc.
Equivalent blur: the disc with the same MTF50; diffraction MTF50 ≈ 0.404·νc, so
`b_diff = 2.215 / (π · 0.404 · νc)`.

**Filters.** Each filter (type + strength) has two values:
- `veil` k (0–1): the fraction of fine-detail contrast lost to scattered light.
  Contrast factor `(1 − k)`, flat across frequency.
- `blur` b (mm): real spreading (nets, soft-effects, fog), as an equivalent disc.
  Contrast curve: the disc MTF `|2J1(x)/x|`, `x = π·b·ν`. Most diffusion types have
  small or zero blur; ND, polariser and clear have zero.
Each glass in the stack also multiplies contrast by a small per-glass factor
(builder's call, about 0.98) and adds nothing to the blur.

**Moiré (always on).** At each wall sample, the LED grid frequency is `ν = 1/pImg`.
Grid contrast = defocus disc MTF × M_lens × M_diff × Π filter contrast curves ×
per-glass factors. `moireLevel` keeps its levels and thresholds but takes this
combined contrast. The "safe stop" (open up to blur the grid away) is found
numerically over the third-stop scale instead of the current 1/N shortcut, because
diffraction and defocus now pull in opposite directions.

**Effective DOF (toggle on).** Fixed blur
`b_fix = √(b_lens² + b_diff(N)² + Σ b_filter²)`. A point is in focus when
`√(b_defocus² + b_fix²) ≤ CoC`, which is the standard formula with
`c_eff = √(CoC² − b_fix²)`. If `b_fix ≥ CoC`, nothing is in focus: the near/far
numbers show "—" and the message "Nothing reaches full sharpness with this lens and
filters" appears. Veil does **not** count towards the effective DOF: it lowers
contrast but does not make detail out of focus. Near/far dragging solves N with
`c_eff`; because `b_diff` depends on N, the solve iterates (a few fixed-point steps
are enough).

## Data (to be researched by the builder)

- **Generic grades** (MTF50, lp/mm), starting points: Very sharp 90, Sharp 70,
  Medium 50, Soft 35 (later 40, see below), Very soft 22. The builder may adjust with sources.
- **Cine lens families** (spherical only), at least: ARRI Signature Prime, Master
  Prime, Ultra Prime; Zeiss Supreme Prime, CP.3, Super Speed; Cooke S4/i, S7/i,
  Panchro/i Classic; Leitz Summilux-C; Sigma Cine FF High Speed; Canon Sumire,
  CN-E primes, K35. Each gets one MTF50, sourced from published MTF charts or
  reviews where possible; the source or reasoning goes in a code comment. All
  shown as "approximate".
- **Filter types** (generic name, "e.g." brand example, strengths, veil and blur
  per strength): black mist (e.g. Tiffen Black Pro-Mist), glimmer / halation
  (e.g. Tiffen Glimmerglass), soft effects (e.g. Tiffen Soft/FX), low contrast,
  fog, warm or coloured soft (e.g. Tiffen Black Satin), net / stocking, ND (0.3 to
  2.1, shows stops), polariser (about 1.5 stops), clear / UV. Strength steps follow
  each type's usual series (for example 1/8, 1/4, 1/2, 1, 2).

## UI (decided)

- **Lens picker** (both modes, in the lens panel): a `<select>` like the camera
  picker, grouped "Generic grades", "Cine lens families (approximate)", and, in
  Advanced mode only, "Custom MTF50…", which shows a number input with the hint
  "higher = sharper; modern cine primes ≈ 60–90".
- **Simple mode:** a "Lens look" chip row (the five grades; a family chosen in
  Advanced shows as its name on an extra selected chip) and a "Filters" summary
  line ("None" or "Black mist 1/4 + ND 0.6") that opens the stack editor inline.
- **Filter stack editor:** up to 4 rows, each with type and strength selects and a
  remove button; an "Add filter" button hidden at 4. Shows total light loss in stops
  when any ND or polariser is present.
- **Toggle** "Include lens and filter softness" in both modes, off by default.
- **DOF label** next to the near/far/DOF numbers and in the status banner:
  "Standard DOF" or "Effective DOF (lens + filters)".
- **Advanced readout:** a stat tile "Lens + filter softness" showing `b_fix` in µm
  and its share of the CoC.

## State and links

New `DEFAULTS` keys (names are the builder's call, for example):
`lens` (choice id), `lensMtf50` (custom value), `filters` (array of
`{type, strength}`, through `CODECS`), `effDof` (boolean, default false).
Missing keys load the defaults.

## Calls made after the builder check (Claude's calls, open to correction)

1. **Nothing sharp (toggle on, `b_fix ≥ CoC`).** This gets its own status, not "wall
   out of focus": amber banner "Nothing reaches full sharpness with this lens and
   filters". The wall hazard test reports no LED in focus, but the banner does not
   turn green, and the guidance says what causes it (for example "diffraction at
   f/22 is softer than your CoC: open up").
2. **Effective DOF peaks at one stop.** With the toggle on, `c_eff` shrinks as N grows
   (diffraction), so the DOF grows, peaks and then shrinks. `optics.js` gets a
   bracketed solve, not a fixed-point loop. A dragged limit takes the answer on the
   wide side of the peak (the smaller N), which matches "open up or stop down" on
   set. Dragging past the largest DOF the lens can give clamps at the peak stop.
3. **Everything that uses the CoC follows the toggle.** The far-limit tips
   (`stopForFarLimit`, `maxFocusForFarLimit`), the hyperfocal tile, "Far limit → LED"
   and the stop tips all use `c_eff` when the toggle is on, so tips never disagree
   with the numbers shown.
4. **Meaning of a lens MTF50.** The lens alone, without diffraction, at a typical
   working stop (T2.8 to T4), centre-weighted over the frame. Published MTF at T2.8
   to T4 has little diffraction in it, so the double count is small. Wider than
   T2.8, the lens MTF50 drops by a factor of 0.9 per stop (a simple wide-open
   penalty), so the tool does not overstate how sharp a lens is wide open.
5. **Filter blur scales with focal length.** A front filter scatters light at a
   fixed angle, so each filter's blur is stored as an angle and converted with the
   focal length (`b = f · θ`). A 1/4 net then softens a 135 mm shot more than an
   18 mm shot, as it does on set.

## Default lens (decided by the user)

The default lens is the "Sharp" grade, for new visits and for old links without a
`lens` key. Diffraction is always on. Old links show slightly lower moiré risk than
before; this is accepted, because the old perfect-lens result overstated it.

## Left to the builder

- Exact data values and sources; exact per-glass factor.
- Layout details within the existing panels, copy wording beyond the labels above.
- Test cases (independent derivations for every new formula), smoke-test additions.
- Code structure inside `optics.js` and `app.js`, following CLAUDE.md.

## Grades scale with sensor size (decided by the user, 2026-11-27)

The final review found that, with the effective DOF on, small sensors showed
"nothing sharp" for most lenses: the grades were fixed lp/mm values while the auto
CoC shrinks with the sensor. The five generic grades now describe the look relative
to the frame: their values are for Super 35 (24.89 × 18.66 mm), the format the
families were ranked on, and scale by the ratio of diagonals (`LensData.mtf50For`,
capped at 300 lp/mm). A full-frame anchor was tried first, but then "Sharp" outranked
a Master Prime on Super 35. "Soft" moved from 35 to 40 lp/mm so that it can still
reach full sharpness (it used 97% of the auto CoC at 35); "Very soft" stays a look
that never reaches it with the effective DOF on. Cine lens families are real lenses and keep their own
values; a custom MTF50 is used as typed. The lens picker shows lp/mm only for
families, and a hint under it gives the chosen grade's value on the current sensor.
