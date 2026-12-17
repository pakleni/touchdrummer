import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calibrate } from '../src/core/calibration.ts';
import { LessonFlow } from '../src/core/flow.ts';
import { tagBar } from '../src/core/elements.ts';
import { parseNoteOn } from '../src/core/midimap.ts';
import { type Bar, barMs, type Instrument, type Note, PPQ, tickToMs } from '../src/core/music.ts';
import { align, DEFAULT_GRADE, gradeBar, type Hit, takeBar, tally, usedHitIds } from '../src/core/scoring.ts';

const BPM = 100; // 600 ms a beat
/** The places in a bar below are counted in twelfths of a quarter note: 3 is a sixteenth, 12 a beat. */
const at = (twelfths: number) => (twelfths * PPQ) / 12;
const note = (place: number, inst: Instrument, dyn: Note['dyn'] = 'normal', els = ['x'], grace?: 1 | 2): Note => ({
  tick: at(place),
  inst,
  dyn,
  els,
  ...(grace ? { grace } : {}),
});
const bar = (...notes: Note[]): Bar => ({ notes });
const hit = (time: number, inst: Instrument, velocity = 80): Hit => ({ time, inst, velocity });
const snares = bar(note(0, 'snare'), note(12, 'snare'), note(24, 'snare'), note(36, 'snare'));
const onBeat = [0, 600, 1200, 1800].map((t) => hit(t, 'snare'));

test('a clean bar passes with every stroke accurate', () => {
  const g = gradeBar(snares, onBeat, BPM);
  assert.ok(g.passed && g.complete);
  assert.ok(g.results.every((r) => r.grade === 'good' && r.accurate));
});

test('a missed stroke fails the bar', () => {
  const g = gradeBar(snares, onBeat.slice(0, 3), BPM);
  assert.equal(g.passed, false);
  assert.deepEqual(g.results.map((r) => r.grade), ['good', 'good', 'good', 'miss']);
});

test('hitting late is accurate within the tolerance and inaccurate beyond it, but still a hit', () => {
  const within = gradeBar(snares, onBeat.map((h) => ({ ...h, time: h.time + 45 })), BPM);
  assert.ok(within.results.every((r) => r.accurate));
  const beyond = gradeBar(snares, onBeat.map((h) => ({ ...h, time: h.time + 70 })), BPM);
  assert.ok(beyond.passed, 'a late hit is not a missed one');
  assert.ok(beyond.results.every((r) => r.grade === 'off' && !r.accurate && r.offset === 70));
});

test('the tolerance is a setting', () => {
  const late = onBeat.map((h) => ({ ...h, time: h.time + 35 }));
  assert.ok(gradeBar(snares, late, BPM, { ...DEFAULT_GRADE, toleranceMs: 20 }).results.every((r) => !r.accurate));
});

test('a hit further out than the window is a miss', () => {
  const g = gradeBar(snares, onBeat.map((h) => ({ ...h, time: h.time + 200 })), BPM);
  assert.equal(g.passed, false);
});

test('a hit after the bar has ended does not count for the last stroke', () => {
  const lateEnd = gradeBar(bar(note(45, 'kick')), [hit(tickToMs(at(45), 200) + 80, 'kick')], 200);
  assert.equal(lateEnd.passed, false, 'the bar is already over');
  assert.equal(gradeBar(bar(note(45, 'kick')), [hit(tickToMs(at(45), 200) + 20, 'kick')], 200).passed, true);
  assert.ok(barMs(200) > tickToMs(at(45), 200));
});

test('a hit on the wrong pad is a miss, counted once', () => {
  const g = gradeBar(bar(note(0, 'snare')), [hit(5, 'tom1')], BPM);
  assert.equal(g.results[0]!.grade, 'wrong');
  assert.equal(g.passed, false);
});

test('an extra hit fails the bar, and belongs to the bar it falls in', () => {
  const g = gradeBar(snares, [...onBeat, hit(900, 'snare'), hit(1500, 'tom1')], BPM);
  assert.equal(g.passed, false);
  assert.deepEqual(g.extras.map((h) => h.time), [900, 1500]);
  assert.ok(g.results.every((r) => r.grade === 'good'), 'the written strokes are still good');
  const edges = gradeBar(snares, [...onBeat, hit(-200, 'tom1'), hit(2400, 'tom1')], BPM);
  assert.deepEqual(edges.extras, [], 'well before and after the bar is another bar');
  assert.ok(gradeBar(snares, [...onBeat, hit(2380, 'snare')], BPM).passed, 'the next downbeat played early');
  assert.ok(edges.passed);
  assert.deepEqual(gradeBar(snares, onBeat, BPM, DEFAULT_GRADE, 1000).extras, []);
  assert.deepEqual(gradeBar(snares, [...onBeat, hit(1500, 'tom1')], BPM, DEFAULT_GRADE, 1000).extras, [], 'nothing past now yet');
});

test('the hi-hat foot is only an extra in bars that write it', () => {
  const foot = [300, 900, 1500, 2100].map((t) => hit(t, 'pedal'));
  assert.ok(gradeBar(snares, [...onBeat, ...foot], BPM).passed, 'keeping time with the foot is fine');
  const written = bar(note(0, 'pedal'), note(24, 'pedal'));
  const g = gradeBar(written, [hit(0, 'pedal'), hit(1200, 'pedal'), hit(600, 'pedal')], BPM);
  assert.equal(g.passed, false);
  assert.deepEqual(g.extras.map((h) => h.time), [600]);
});

test('ghost notes and accents are judged on velocity', () => {
  const b = bar(note(0, 'snare', 'ghost'), note(12, 'snare', 'accent'));
  const right = gradeBar(b, [hit(0, 'snare', 30), hit(600, 'snare', 110)], BPM);
  assert.ok(right.results.every((r) => r.accurate));
  const flat = gradeBar(b, [hit(0, 'snare', 80), hit(600, 'snare', 80)], BPM);
  assert.ok(flat.passed, 'wrong loudness is still a hit');
  assert.ok(flat.results.every((r) => !r.accurate && r.dynamicOk === false));
});

test('a flam needs its grace note', () => {
  const b = bar(note(12, 'snare', 'normal', ['grace'], 1));
  const both = gradeBar(b, [hit(565, 'snare', 60), hit(600, 'snare')], BPM);
  assert.ok(both.passed);
  assert.equal(both.results.length, 2);
  assert.equal(gradeBar(b, [hit(600, 'snare')], BPM).passed, false, 'the grace note is missing');
  // A drag has two.
  const drag = bar(note(12, 'snare', 'normal', ['grace'], 2));
  assert.equal(gradeBar(drag, [hit(530, 'snare'), hit(565, 'snare'), hit(600, 'snare')], BPM).passed, true);
});

test('open and closed hi-hat can be judged as one pad', () => {
  const b = bar(note(0, 'openhat'));
  assert.equal(gradeBar(b, [hit(0, 'hihat')], BPM).passed, false);
  assert.equal(gradeBar(b, [hit(0, 'hihat')], BPM, { ...DEFAULT_GRADE, mergeHats: true }).passed, true);
});

test('a stray hit just before the barline is an extra in the bar it leads into', () => {
  const lead = (time: number) => gradeBar(snares, [...onBeat, hit(time, 'kick')], BPM);
  assert.equal(lead(-100).extras.length, 1, '100 ms before the bar belongs to this bar');
  assert.equal(lead(-100).passed, false);
  assert.equal(lead(-150).extras.length, 0, 'earlier than that is the previous bar\'s to judge');
  const before = gradeBar(snares, [...onBeat, hit(barMs(BPM) - 100, 'kick')], BPM);
  assert.equal(before.extras.length, 0, 'and this bar leaves its last 120 ms to the next one');
});

test('a hit used as a wrong pad is used up, so the next bar does not count it as an extra', () => {
  // The last stroke is a snare, played on a tom 40 ms late, in the last 120 ms of the bar.
  const b = bar(note(0, 'snare'), note(36, 'snare'), note(45, 'snare'));
  const hits = [0, 1800, 2290].map((time, i) => ({ ...hit(time, i === 2 ? 'tom1' : 'snare'), id: i }));
  const g = gradeBar(b, hits, BPM);
  assert.equal(g.results[2]!.grade, 'wrong');
  assert.deepEqual(usedHitIds(g.results).sort(), [0, 1, 2], 'the stray counts as used, not only the matches');
  const next = gradeBar(snares, [hit(-110, 'tom1')], BPM);
  assert.equal(next.extras.length, 1, 'while a hit nobody used is still an extra of the bar it leads into');
});

test('live grading leaves strokes that can still be played pending', () => {
  const g = gradeBar(snares, [hit(0, 'snare')], BPM, DEFAULT_GRADE, 800);
  assert.deepEqual(g.results.map((r) => r.grade), ['good', 'miss', 'pending', 'pending']);
  assert.equal(g.complete, false);
});

test('hits are matched in order even when every one drags', () => {
  const lo = [60, 60];
  assert.deepEqual(align([0, 100], [60, 160], lo, lo), [0, 1]);
  assert.deepEqual(align([0, 100, 200], [102], [60, 60, 60], [60, 60, 60]), [-1, 0, -1]);
});

test('tallies count strokes per element, with the early/late offsets', () => {
  const b = bar(note(0, 'kick', 'normal', ['kick13']), note(12, 'snare', 'normal', ['snare24', 'accent']));
  const g = gradeBar(b, [hit(30, 'kick'), hit(600, 'snare')], BPM);
  const t = tally(g.results);
  assert.deepEqual(t['kick13'], { n: 1, ok: 1, off: 30, sq: 900, m: 1, bars: 1, errBars: 0, beats: 1, errBeats: 0 });
  assert.deepEqual(Object.keys(t).sort(), ['accent', 'kick13', 'snare24']);
});

test('a bar counts once per element, and as a mistake if any of its strokes was missed or at the wrong strength', () => {
  const b = bar(note(0, 'kick', 'normal', ['kick13']), note(24, 'kick', 'normal', ['kick13']), note(12, 'snare', 'accent', ['snare24', 'accent']));
  const t = tally(gradeBar(b, [hit(0, 'kick'), hit(600, 'snare', 60)], BPM).results);
  assert.deepEqual([t['kick13']!.bars, t['kick13']!.errBars], [1, 1], 'one kick missed');
  assert.deepEqual([t['accent']!.bars, t['accent']!.errBars], [1, 1], 'too soft for an accent');
  tally(gradeBar(b, [hit(0, 'kick'), hit(1200, 'kick'), hit(600, 'snare', 120)], BPM).results, t);
  assert.deepEqual([t['kick13']!.bars, t['kick13']!.errBars, t['kick13']!.n], [2, 1, 4]);
});

test('mistakes are counted by beat, so one slip in a busy bar is a quarter of it', () => {
  const ticks = [0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36, 39, 42, 45];
  const busy = bar(...ticks.map((t) => note(t, 'hihat', 'normal', ['hat16'])), note(0, 'kick', 'normal', ['kick13']));
  const all = ticks.map((t) => hit(tickToMs(at(t), BPM), 'hihat'));
  // Two hats lost in the first beat, and the only kick.
  const t = tally(gradeBar(busy, all.slice(2), BPM).results);
  assert.deepEqual([t['hat16']!.beats, t['hat16']!.errBeats, t['hat16']!.errBars], [4, 1, 1]);
  assert.deepEqual([t['kick13']!.beats, t['kick13']!.errBeats], [1, 1], 'a lone stroke still costs the lot');
});

test('a bar is kept as it was played', () => {
  const b = bar(note(0, 'kick'), note(12, 'snare', 'accent'), note(24, 'kick'), note(36, 'snare'));
  const g = gradeBar(b, [hit(20, 'kick', 90), hit(600, 'snare', 60), hit(1800, 'floor', 70), hit(900, 'crash', 50)], BPM);
  assert.deepEqual(takeBar({ ...b, source: 'basic-1' }, g), {
    source: 'basic-1',
    strokes: [
      [0, 'kick', ['x'], 20, 90],
      [12, 'snare', ['x'], 0, 60, 'strength'],
      [24, 'kick', ['x'], null, null],
      [36, 'snare', ['x'], null, null, 'wrong', ['floor', 0, 70]],
    ],
    extras: [[900, 'crash', 50]],
  });
});

test('a recording says which strokes were written as ghost notes and accents, however they were played', () => {
  const b = bar(note(12, 'snare', 'accent'), note(18, 'snare', 'ghost'), note(24, 'snare'));
  tagBar(b);
  const played = gradeBar(b, [hit(600, 'snare', 120), hit(900, 'snare', 30), hit(1200, 'snare', 80)], BPM);
  const [accent, ghost, plain] = takeBar(b, played).strokes;
  assert.deepEqual([accent![2].includes('accent'), ghost![2].includes('ghost'), plain![2].some((e) => e === 'ghost' || e === 'accent')], [true, true, false]);
  assert.equal(accent!.length, 5, 'nothing was wrong with it');
});

const unit = (n: number): Bar[] => Array.from({ length: n }, () => bar(note(0, 'kick')));

test('a lesson plays straight through, marking bars with mistakes', () => {
  const flow = new LessonFlow([unit(1), unit(1), unit(1)]);
  const played: number[] = [];
  for (const passed of [true, false, true]) {
    played.push(flow.pointer);
    flow.complete(passed);
  }
  assert.deepEqual(played, [0, 1, 2], 'no bar is played twice');
  assert.deepEqual(flow.status, ['pass', 'fail', 'pass']);
  assert.equal(flow.failedAttempts, 1);
  assert.ok(flow.finished);
});

test('a fill and the bar that resolves it are played in order like any other bars', () => {
  const flow = new LessonFlow([unit(1), unit(2)]);
  assert.equal(flow.bars.length, 3);
  flow.complete(true);
  flow.complete(false);
  assert.equal(flow.pointer, 2, 'a mistake in the fill does not send you back');
  flow.complete(true);
  assert.ok(flow.finished);
});

test('calibration takes the median and rejects too few taps', () => {
  const times = Array.from({ length: 20 }, (_, i) => i * 600 + 40 + (i % 3) - 1);
  times[7] = 7 * 600 + 200;
  assert.equal(calibrate(times, 600, 20)?.latencyMs, 40);
  assert.equal(calibrate(times.slice(0, 5), 600, 20), null);
});

test('only real note-ons are read from MIDI', () => {
  assert.deepEqual(parseNoteOn([0x99, 38, 90]), { note: 38, velocity: 90 });
  assert.equal(parseNoteOn([0x89, 38, 90]), null);
  assert.equal(parseNoteOn([0x99, 38, 0]), null);
  assert.equal(parseNoteOn([0xb9, 4, 90]), null);
});
