'use strict';

/*
 * Lens sharpness and lens filter data for DoFoVision. No DOM access.
 * Works in the browser (global `LensData`) and in Node (module.exports).
 *
 * ALL VALUES ARE APPROXIMATE. Cine lens makers rarely publish MTF data, and nobody
 * publishes contrast measurements for diffusion filters. The numbers below are
 * reasoned estimates (2026-11-27) from maker MTF charts of the lenses or their
 * stills equivalents, published bench tests and how cinematographers rank them.
 * Calibrate against test frames before relying on them.
 *
 * Lenses: `mtf50` in lp/mm, the lens alone (no diffraction) at T2.8–T4,
 * centre-weighted. For families it is on the sensor; for the generic grades it is
 * the Super 35 value, scaled to other formats by mtf50For. Optics.wideOpenMtf50 lowers it wider than T2.8.
 * Where a maker chart gives contrast at 40 lp/mm, it was converted with the
 * Gaussian model ν50 = ν·√(ln2 / −ln MTF(ν)) and then placed on the grade scale.
 *
 * Filters: per strength, `veil` (0–1, fine-detail contrast lost to scattered
 * light), `arcmin` (real spreading as an angle; Optics.filterBlur turns it into
 * blur with the focal length) and `stops` of light lost.
 */
const LensData = (() => {
  const G = 'Generic grades', F = 'Cine lens families (approximate)';

  const LENSES = [
    { id: 'very-sharp', group: G, name: 'Very sharp (modern)', mtf50: 90 },
    { id: 'sharp', group: G, name: 'Sharp', mtf50: 70 },
    { id: 'medium', group: G, name: 'Medium', mtf50: 50 },
    { id: 'soft', group: G, name: 'Soft (vintage)', mtf50: 40 },
    { id: 'very-soft', group: G, name: 'Very soft', mtf50: 22 },

    // Zeiss chart ≈ 0.85 at 40 lp/mm centre at T2.8 → ≈ 83; the reference sharp cine prime.
    { id: 'master-prime', group: F, name: 'ARRI/Zeiss Master Prime', mtf50: 88 },
    // Bench tests resolve like Master Primes; softer micro-contrast by design.
    { id: 'arri-signature', group: F, name: 'ARRI Signature Prime', mtf50: 85 },
    // Zeiss charts close to Master Prime at 40 lp/mm; gentler rendering.
    { id: 'zeiss-supreme', group: F, name: 'Zeiss Supreme Prime', mtf50: 85 },
    // Reputation and charts at or above Master Prime in the centre, very even field.
    { id: 'summilux-c', group: F, name: 'Leitz Summilux-C', mtf50: 88 },
    // Same optics as Sigma Art stills primes, among the sharpest at f/2.8–4 in tests.
    { id: 'sigma-cine', group: F, name: 'Sigma Cine FF High Speed', mtf50: 85 },
    // Modern full-frame Cooke: resolves well, lower micro-contrast ("Cooke look").
    { id: 'cooke-s7', group: F, name: 'Cooke S7/i', mtf50: 75 },
    // Older Zeiss design; chart ≈ 0.7 at 40 lp/mm centre, more edge fall-off.
    { id: 'ultra-prime', group: F, name: 'ARRI/Zeiss Ultra Prime', mtf50: 70 },
    // Optics shared with Zeiss stills primes: good centre, average edges.
    { id: 'zeiss-cp3', group: F, name: 'Zeiss CP.3', mtf50: 70 },
    // Bench tests: sharp centre, gentle contrast, a little below Ultra Primes.
    { id: 'cooke-s4', group: F, name: 'Cooke S4/i', mtf50: 70 },
    // Based on Canon L stills primes; tests put them near CP.3 (low confidence).
    { id: 'canon-cne', group: F, name: 'Canon CN-E primes', mtf50: 70 },
    // Deliberately softened character, mostly wide open (low confidence).
    { id: 'canon-sumire', group: F, name: 'Canon Sumire Prime', mtf50: 62 },
    // 1970s–80s design, soft wide open, acceptable at T2.8–4.
    { id: 'super-speed', group: F, name: 'Zeiss Super Speed (MkII/III)', mtf50: 45 },
    // Recreation of the vintage Speed Panchro: low contrast and soft edges by intent.
    { id: 'cooke-panchro', group: F, name: 'Cooke Panchro/i Classic', mtf50: 42 },
    // Vintage 1970s glass prized for softness; units vary widely (low confidence).
    { id: 'canon-k35', group: F, name: 'Canon K35', mtf50: 35 },

    { id: 'custom', group: 'Custom', name: 'Custom MTF50…' },
  ];

  const GRADE_IDS = ['very-sharp', 'sharp', 'medium', 'soft', 'very-soft'];
  const DEFAULT_LENS = 'sharp';

  // Diffusion strength series and labels.
  const FRAC = [[0.125, '1/8'], [0.25, '1/4'], [0.5, '1/2'], [1, '1'], [2, '2'], [3, '3'], [5, '5']];
  // Build strengths from parallel veil / arcmin (/ stops) lists over the first n FRAC steps.
  const series = (veil, arcmin, stops = []) => veil.map((k, i) =>
    ({ v: FRAC[i][0], label: FRAC[i][1], veil: k, arcmin: arcmin[i], stops: stops[i] || 0 }));

  const FILTERS = [
    // Halation and veil, almost no blur; maker says no exposure change.
    { id: 'bm', name: 'Black mist', example: 'Tiffen Black Pro-Mist',
      strengths: series([0.04, 0.08, 0.15, 0.25, 0.38], [0.02, 0.04, 0.07, 0.12, 0.20]) },
    // Subtler than black mist: glitter on highlights, mild veil.
    { id: 'gl', name: 'Glimmer / halation', example: 'Tiffen Glimmerglass',
      strengths: series([0.03, 0.05, 0.09, 0.15, 0.22], [0.02, 0.03, 0.05, 0.08, 0.12]) },
    // Lenslet design: real blur of fine detail, small veil. 1/4 on 50 mm ≈ 4.4 µm.
    { id: 'sfx', name: 'Soft effects', example: 'Tiffen Soft/FX',
      strengths: series([0.02, 0.04, 0.06, 0.09, 0.13, 0.17], [0.15, 0.30, 0.50, 0.80, 1.30, 2.00]) },
    // Spreads light into the shadows evenly: veil only.
    { id: 'lc', name: 'Low contrast', example: 'Tiffen Low Contrast',
      strengths: series([0.05, 0.10, 0.18, 0.28, 0.40, 0.50], [0.01, 0.01, 0.01, 0.01, 0.02, 0.02]) },
    // Strong veil plus some blur; heavy grades are usually corrected by 1/3–1/2 stop.
    { id: 'fog', name: 'Fog', example: 'Tiffen Fog',
      strengths: series([0.08, 0.14, 0.24, 0.38, 0.52, 0.62, 0.75], [0.05, 0.10, 0.20, 0.35, 0.60, 0.90, 1.30],
        [0, 0, 0, 0, 1 / 3, 1 / 3, 0.5]) },
    // Between black mist and soft effects: more blur, less glow.
    { id: 'ws', name: 'Warm or coloured soft', example: 'Tiffen Black Satin',
      strengths: series([0.03, 0.06, 0.11, 0.18, 0.28], [0.03, 0.06, 0.10, 0.16, 0.25]) },
    // Front net: threads block light and the mesh diffracts (real blur).
    { id: 'net', name: 'Net / stocking', example: 'black stocking net',
      strengths: [
        { v: 1, label: 'Light', veil: 0.05, arcmin: 0.5, stops: 1 / 3 },
        { v: 2, label: 'Medium', veil: 0.10, arcmin: 1.0, stops: 2 / 3 },
        { v: 3, label: 'Heavy', veil: 0.16, arcmin: 1.8, stops: 1 },
      ] },
    // Stops = density / 0.3 exactly; veil only from extra glass surfaces.
    { id: 'nd', name: 'ND', example: 'Tiffen / Schneider ND',
      strengths: [0.3, 0.6, 0.9, 1.2, 1.5, 1.8, 2.1].map((d, i) => ({
        v: d, label: d.toFixed(1), veil: [0.005, 0.005, 0.005, 0.008, 0.010, 0.012, 0.015][i], arcmin: 0,
        stops: Math.round((d / 0.3) * 1e9) / 1e9,
      })) },
    // Circular polariser: 1.3–1.7 stops, 1.5 used.
    { id: 'pol', name: 'Polariser', example: 'Tiffen Ultra Pol',
      strengths: [{ v: 1, label: '', veil: 0.01, arcmin: 0, stops: 1.5 }] },
    // Coated clear glass: surface reflections only.
    { id: 'clr', name: 'Clear / UV', example: 'Tiffen Clear',
      strengths: [{ v: 1, label: '', veil: 0.005, arcmin: 0, stops: 0 }] },
  ];

  const lensById = id => LENSES.find(l => l.id === id);
  const filterById = id => FILTERS.find(f => f.id === id);

  /*
   * The generic grades describe the look relative to the frame. Their values are
   * for Super 35, the format the families were ranked on, and scale with the sensor
   * diagonal: a "Sharp" lens on a 2/3-inch camera resolves about 2.8× more per mm.
   * Capped at MAX_MTF50 (the custom entry's limit) for very small sensors. Families
   * are real lenses and keep their own values; custom is taken as typed. An unknown
   * id gets the default lens.
   */
  const REF_DIAG_MM = Math.hypot(24.89, 18.66);
  const MAX_MTF50 = 300;
  function mtf50For(id, diagMm, customMtf50) {
    if (id === 'custom') return customMtf50;
    const l = lensById(id) || lensById(DEFAULT_LENS);
    if (!GRADE_IDS.includes(l.id)) return l.mtf50;
    return Math.min(MAX_MTF50, (l.mtf50 * REF_DIAG_MM) / diagMm);
  }

  return { LENSES, GRADE_IDS, DEFAULT_LENS, FILTERS, REF_DIAG_MM, MAX_MTF50, lensById, filterById, mtf50For };
})();

if (typeof module !== 'undefined') module.exports = LensData;
