'use strict';

// Run from the repo root with:  node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lensdata.js');

const GROUPS = ['Generic grades', 'Cine lens families (approximate)', 'Custom'];

test('lens list: ids unique, groups known, MTF50 in a sane range', () => {
  const ids = L.LENSES.map(l => l.id);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  for (const l of L.LENSES) {
    assert.ok(GROUPS.includes(l.group), `${l.id} group ${l.group}`);
    if (l.id === 'custom') continue;
    assert.ok(l.mtf50 >= 15 && l.mtf50 <= 150, `${l.id} mtf50 ${l.mtf50}`);
  }
  assert.ok(L.lensById('custom'), 'custom entry');
});

test('generic grades are the five agreed values, default is Sharp', () => {
  assert.deepEqual(L.GRADE_IDS, ['very-sharp', 'sharp', 'medium', 'soft', 'very-soft']);
  assert.deepEqual(L.GRADE_IDS.map(id => L.lensById(id).mtf50), [90, 70, 50, 40, 22]);
  assert.equal(L.DEFAULT_LENS, 'sharp');
  assert.ok(L.lensById(L.DEFAULT_LENS));
  assert.equal(L.lensById('nope'), undefined);
});

test('cine families: the agreed list is present', () => {
  const names = L.LENSES.filter(l => l.group === GROUPS[1]).map(l => l.name).join(' | ');
  for (const n of ['Signature', 'Master Prime', 'Ultra Prime', 'Supreme', 'CP.3', 'Super Speed', 'S4/i', 'S7/i',
    'Panchro', 'Summilux-C', 'Sigma', 'Sumire', 'CN-E', 'K35']) {
    assert.ok(names.includes(n), `missing ${n}`);
  }
});

test('filters: the ten types, ids unique, examples without "e.g."', () => {
  assert.deepEqual(L.FILTERS.map(f => f.id), ['bm', 'gl', 'sfx', 'lc', 'fog', 'ws', 'net', 'nd', 'pol', 'clr']);
  for (const f of L.FILTERS) {
    assert.ok(f.name && f.strengths.length >= 1, f.id);
    assert.ok(!/e\.g\./i.test(f.example || ''), `${f.id} example`);
    assert.equal(L.filterById(f.id), f);
  }
});

test('within a filter type, veil and blur never go down as strength goes up', () => {
  for (const f of L.FILTERS) {
    for (let i = 1; i < f.strengths.length; i++) {
      const a = f.strengths[i - 1], b = f.strengths[i];
      assert.ok(b.v > a.v, `${f.id} strengths ascending`);
      assert.ok(b.veil >= a.veil, `${f.id} veil ${a.label} → ${b.label}`);
      assert.ok(b.arcmin >= a.arcmin, `${f.id} arcmin ${a.label} → ${b.label}`);
    }
    for (const s of f.strengths) assert.ok(s.veil >= 0 && s.veil < 1 && s.arcmin >= 0 && s.stops >= 0, `${f.id} ${s.label}`);
  }
});

test('ND stops = density / 0.3; polariser ≈ 1.5 stops; clear adds nothing but glass', () => {
  const nd = L.filterById('nd');
  assert.deepEqual(nd.strengths.map(s => s.v), [0.3, 0.6, 0.9, 1.2, 1.5, 1.8, 2.1]);
  assert.equal(nd.strengths.find(s => s.v === 0.9).stops, 3);
  for (const s of nd.strengths) assert.ok(Math.abs(s.stops - s.v / 0.3) < 1e-9 && s.arcmin === 0);
  const pol = L.filterById('pol').strengths;
  assert.equal(pol.length, 1); assert.equal(pol[0].stops, 1.5); assert.equal(pol[0].arcmin, 0);
  const clr = L.filterById('clr').strengths;
  assert.equal(clr.length, 1); assert.equal(clr[0].stops, 0); assert.equal(clr[0].arcmin, 0);
  assert.ok(clr[0].veil <= 0.01);
});

test('mist filters mostly veil, nets and soft effects mostly blur', () => {
  const top = id => L.filterById(id).strengths.at(-1);
  assert.ok(top('bm').arcmin < L.filterById('net').strengths[0].arcmin);
  assert.ok(top('bm').veil >= 0.3 && top('bm').veil <= 0.45, 'black mist 2 veil in 0.3–0.45');
  assert.ok(L.filterById('bm').strengths[0].veil <= 0.05, 'black mist 1/8 barely changes moiré');
});

test('grades scale with sensor size (Super 35 reference); families and custom do not', () => {
  const s35 = Math.hypot(24.89, 18.66), ff = Math.hypot(36, 24), two3 = Math.hypot(9.59, 5.39);
  assert.ok(Math.abs(L.REF_DIAG_MM - s35) < 1e-9);
  assert.equal(L.mtf50For('sharp', s35, 40), 70);
  assert.ok(Math.abs(L.mtf50For('sharp', ff, 40) - 70 * s35 / ff) < 1e-9);
  assert.ok(Math.abs(L.mtf50For('very-soft', two3, 40) - 22 * s35 / two3) < 1e-9);
  assert.equal(L.mtf50For('master-prime', two3, 40), 88);
  assert.equal(L.mtf50For('custom', two3, 40), 40);
  // On Super 35 the grades sit on the same scale as the families they were ranked against.
  assert.ok(L.mtf50For('very-sharp', s35) > L.mtf50For('ultra-prime', s35));
  assert.ok(L.mtf50For('sharp', s35) < L.mtf50For('master-prime', s35));
  // Every grade but Very soft can reach full sharpness, the same way on every format.
  for (const d of [ff, s35, 17.3, two3]) for (const id of ['very-sharp', 'sharp', 'medium', 'soft']) {
    const blur = 2.215 / (Math.PI * L.mtf50For(id, d, 40));
    assert.ok(blur < 0.9 * d / 1500, `${id} sharp on ${d.toFixed(1)} mm diagonal`);
  }
});

test('mtf50For: capped at 300 lp/mm for tiny sensors, unknown ids fall back to the default lens', () => {
  assert.equal(L.mtf50For('very-sharp', 1.4, 40), 300);
  assert.equal(L.mtf50For('nope', Math.hypot(24.89, 18.66), 40), 70);
});
