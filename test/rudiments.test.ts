import assert from 'node:assert/strict';
import { test } from 'node:test';
import { barLen, parseTime, tickToMs } from '../src/core/music.ts';
import { spellBar } from '../src/core/notation.ts';
import { newProgress, recordRudiment } from '../src/core/progress.ts';
import { dealPads, PAD_PAIRS, type Pads, readout, readPattern, RUDIMENTS, rudimentBar, rudimentById } from '../src/core/rudiments.ts';
import { GRACE_GAP_MS, gradeBar, type Hit } from '../src/core/scoring.ts';

const PADS: Pads = { R: 'floor', L: 'snare' };
const BPM = 60;

test('every rudiment on the PAS sheet, once each, with the few a kit player starts with marked core', () => {
  const numbers = RUDIMENTS.map((r) => r.pas).sort((a, b) => a - b);
  assert.deepEqual(numbers, Array.from({ length: 40 }, (_, i) => i + 1));
  assert.equal(new Set(RUDIMENTS.map((r) => r.id)).size, RUDIMENTS.length);
  const core = RUDIMENTS.filter((r) => r.core).map((r) => r.id);
  assert.equal(core.length, 15);
  for (const id of ['single-stroke-roll', 'double-stroke-roll', 'single-paradiddle', 'flam', 'flam-tap', 'drag']) assert.ok(core.includes(id), id);
  assert.equal(rudimentById('multiple-bounce-roll')!.core, false);
});

test('every rudiment fills its bar evenly and can be written on the staff', () => {
  for (const r of RUDIMENTS) {
    const sig = parseTime(r.time);
    assert.ok(sig, `${r.id}: ${r.time}`);
    assert.equal(sig.len % readPattern(r.pattern).length, 0, `${r.id}: steps`);
    const bar = rudimentBar(r, PADS);
    assert.equal(barLen(bar), sig.len, r.id);
    assert.doesNotThrow(() => spellBar(bar.notes, 0, sig.groups), r.id);
  }
});

test('each hand plays its own pad, and the other hand plays the grace notes', () => {
  for (const r of RUDIMENTS) {
    for (const n of rudimentBar(r, PADS).notes) {
      assert.equal(n.inst, PADS[n.hand!], r.id);
      if (n.grace) assert.equal(n.graceInst, PADS[n.hand === 'R' ? 'L' : 'R'], r.id);
      else assert.equal(n.graceInst, undefined, r.id);
    }
  }
});

test('a stroke roll has as many strokes as its name, once for each time it is written in the bar', () => {
  const strokes = (id: string) => rudimentBar(rudimentById(id)!, PADS).notes.length;
  const rolls: [string, number, number][] = [
    ['five-stroke-roll', 5, 4],
    ['six-stroke-roll', 6, 4],
    ['seven-stroke-roll', 7, 4],
    ['nine-stroke-roll', 9, 2],
    ['ten-stroke-roll', 10, 2],
    ['eleven-stroke-roll', 11, 2],
    ['thirteen-stroke-roll', 13, 2],
    ['fifteen-stroke-roll', 15, 2],
    ['seventeen-stroke-roll', 17, 1],
    ['single-stroke-four', 4, 4],
    ['single-stroke-seven', 7, 2],
  ];
  for (const [id, n, times] of rolls) assert.equal(strokes(id), n * times, id);
});

test('the paradiddle is RLRR LRLL with the first of each accented', () => {
  const notes = rudimentBar(rudimentById('single-paradiddle')!, PADS).notes;
  assert.equal(notes.map((n) => n.hand).join(''), 'RLRRLRLLRLRRLRLL');
  assert.deepEqual(notes.flatMap((n, i) => (n.dyn === 'accent' ? [i] : [])), [0, 4, 8, 12]);
});

test('pads are dealt from the pairs that keep the arms uncrossed, never the same pair twice in a row', () => {
  assert.equal(PAD_PAIRS.length, 6);
  const order = ['snare', 'tom1', 'tom2', 'floor'];
  for (const p of PAD_PAIRS) assert.ok(order.indexOf(p.R) > order.indexOf(p.L), `${p.R}/${p.L}`);
  let current = dealPads(null);
  for (let i = 0; i < 50; i++) {
    const next = dealPads(current);
    assert.ok(next.R !== current.R || next.L !== current.L);
    current = next;
  }
});

/** Hits that play the bar exactly: every grace note on the pad it is written for. */
const perfect = (id: string, pads: Pads = PADS, graceOn?: (pads: Pads, hand: 'R' | 'L') => Hit['inst']): Hit[] =>
  rudimentBar(rudimentById(id)!, pads).notes.flatMap((n) => {
    const time = tickToMs(n.tick, BPM);
    const graces = Array.from({ length: n.grace ?? 0 }, (_, g) => ({ inst: graceOn ? graceOn(pads, n.hand!) : n.graceInst!, time: time - (n.grace! - g) * GRACE_GAP_MS, velocity: 40 }));
    return [...graces, { inst: n.inst, time, velocity: n.dyn === 'accent' ? 120 : 80 }];
  });

test('a flam passes with its grace note on the other hand’s pad, and fails on the same pad', () => {
  const bar = rudimentBar(rudimentById('flam-tap')!, PADS);
  assert.equal(gradeBar(bar, perfect('flam-tap'), BPM).passed, true);
  const sameHand = perfect('flam-tap', PADS, (pads, hand) => pads[hand]);
  assert.equal(gradeBar(bar, sameHand, BPM).passed, false);
});

test('a drag passes with both grace notes on the other hand’s pad', () => {
  const bar = rudimentBar(rudimentById('lesson-25')!, PADS);
  assert.equal(gradeBar(bar, perfect('lesson-25'), BPM).passed, true);
});

test('a stroke with the wrong hand lands on the other pad and counts as the wrong hand', () => {
  const bar = rudimentBar(rudimentById('single-paradiddle')!, PADS);
  // The second stroke, an L, played with the right hand.
  const hits = perfect('single-paradiddle').map((h, i) => (i === 1 ? { ...h, inst: PADS.R } : h));
  const grade = gradeBar(bar, hits, BPM);
  assert.equal(grade.passed, false);
  assert.equal(readout([grade]).wrong, 1);
});

test('the readout times each hand apart, and leaves grace notes out of the timing', () => {
  const bar = rudimentBar(rudimentById('flam-accent')!, PADS);
  // The right hand 10 ms late, the left on time.
  const hits = perfect('flam-accent').map((h) => (h.inst === PADS.R && h.velocity > 40 ? { ...h, time: h.time + 10 } : h));
  const r = readout([gradeBar(bar, hits, BPM)]);
  assert.equal(r.bars, 1);
  assert.equal(r.clean, 1);
  assert.equal(r.accuracy, 1);
  assert.ok(Math.abs(r.hands.R! - 10) < 1e-9);
  assert.ok(Math.abs(r.hands.L!) < 1e-9);
  assert.ok(r.spread! > 4 && r.spread! < 6);
});

test('a rudiment keeps only its fastest clean tempo', () => {
  let p = recordRudiment(newProgress(), 'flam-tap', 80);
  p = recordRudiment(p, 'flam-tap', 70);
  assert.equal(p.rudiments['flam-tap'], 80);
  assert.equal(recordRudiment(p, 'flam-tap', 90).rudiments['flam-tap'], 90);
});

test('a buzz roll is judged on its strokes: the bounces after each are allowed, a stroke left out is not', () => {
  const bar = rudimentBar(rudimentById('multiple-bounce-roll')!, PADS);
  assert.ok(bar.notes.every((n) => n.buzz));
  const strokes = perfect('multiple-bounce-roll');
  // Three bounces after every stroke, each softer than the last.
  const buzzed = strokes.flatMap((h) => [h, ...[25, 50, 75].map((d, i) => ({ ...h, time: h.time + d, velocity: 60 - 15 * i }))]);
  assert.equal(gradeBar(bar, buzzed, BPM).passed, true);
  // The last bounces of the bar before land at the start of this one, before each pad's first stroke.
  const carried = [{ inst: PADS.L, time: 20, velocity: 30 }, ...strokes];
  assert.equal(gradeBar(bar, carried, BPM).passed, true);
  // A stroke left out, with its bounces, is still a miss.
  const gone = strokes[3]!;
  assert.equal(gradeBar(bar, buzzed.filter((h) => !(h.inst === gone.inst && h.time >= gone.time && h.time < gone.time + 100)), BPM).passed, false);
  // A hit on another pad is still one no stroke asked for.
  assert.equal(gradeBar(bar, [...strokes, { inst: 'kick', time: 500, velocity: 80 }], BPM).extras.length, 1);
});
