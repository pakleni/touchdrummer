import assert from 'node:assert/strict';
import { test } from 'node:test';
import { midiToSong, readMidi } from '../src/core/midisong.ts';
import { parseSong, playOrder, quarterBpm } from '../src/core/song.ts';

type Ev = { tick: number; bytes: number[] };

const vlq = (n: number) => {
  const out = [n & 0x7f];
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
};
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

function track(events: Ev[]): number[] {
  const body: number[] = [];
  let at = 0;
  for (const e of [...events].sort((a, b) => a.tick - b.tick)) {
    body.push(...vlq(e.tick - at), ...e.bytes);
    at = e.tick;
  }
  body.push(0, 0xff, 0x2f, 0);
  return [...ascii('MTrk'), ...u32(body.length), ...body];
}

function smf(tracks: Ev[][], ppq = 480): Uint8Array {
  return new Uint8Array([...ascii('MThd'), ...u32(6), 0, 1, 0, tracks.length, ppq >> 8, ppq & 255, ...tracks.flatMap(track)]);
}

const tempo = (tick: number, bpm: number): Ev => {
  const us = Math.round(60e6 / bpm);
  return { tick, bytes: [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255] };
};
const sig = (tick: number, num: number, den: number): Ev => ({ tick, bytes: [0xff, 0x58, 4, num, Math.log2(den), 24, 8] });
const meta = (tick: number, type: number, text: string): Ev => ({ tick, bytes: [0xff, type, ...vlq(text.length), ...ascii(text)] });
const hit = (tick: number, note: number, velocity = 100, channel = 9): Ev => ({ tick, bytes: [0x90 | channel, note, velocity] });

/** A bar of 4/4 rock at 480 ticks a quarter: hi-hat eighths, snare on 2 and 4, kick on 1 and 3. */
const rock = (bar: number): Ev[] => {
  const s = bar * 1920;
  return [
    ...Array.from({ length: 8 }, (_, i) => hit(s + i * 240, 42)),
    hit(s + 480, 38),
    hit(s + 1440, 38),
    hit(s, 36),
    hit(s + 960, 36),
  ];
};

const name = (a: number, b: number) => `Bars ${a}-${b}`;

const convert = (bytes: Uint8Array) => {
  const r = midiToSong(bytes, 'file', name);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.problem));
  if (!r.ok) throw new Error();
  return r;
};

test('reading a MIDI file: notes, tempo, signature, markers and running status', () => {
  const file = readMidi(
    smf([
      [meta(0, 0x03, 'Song'), tempo(0, 120), sig(0, 3, 4), meta(960, 0x06, 'Verse')],
      // Running status: the second note leaves out its status byte.
      [{ tick: 0, bytes: [0x99, 36, 90] }, { tick: 240, bytes: [38, 70] }, { tick: 480, bytes: [0x89, 38, 0] }, { tick: 480, bytes: [0x99, 42, 0] }],
    ]),
  );
  assert.equal(file.ppq, 480);
  assert.equal(file.name, 'Song');
  assert.deepEqual(file.tempos, [{ tick: 0, us: 500000 }]);
  assert.deepEqual(file.sigs, [{ tick: 0, num: 3, den: 4 }]);
  assert.deepEqual(file.markers, [{ tick: 960, text: 'Verse' }]);
  assert.deepEqual(file.notes.map((n) => [n.tick, n.note, n.velocity]), [[0, 36, 90], [240, 38, 70]], 'a note-on at velocity 0 is a note-off');
});

test('a file that is not MIDI, or keeps time in SMPTE, is refused', () => {
  assert.deepEqual(midiToSong(new TextEncoder().encode('{"format":1}'), 'x', name), { ok: false, problem: { code: 'not-midi' } });
  const smpte = smf([[hit(0, 36)]]);
  smpte[12] = 0xe7;
  assert.deepEqual(midiToSong(smpte, 'x', name), { ok: false, problem: { code: 'smpte' } });
  assert.deepEqual(midiToSong(smf([[hit(0, 60, 100, 0)]]), 'x', name), { ok: false, problem: { code: 'no-drums' } });
});

test('a groove becomes one bar played as many times as the file plays it, on the coarsest grid', () => {
  const r = convert(smf([[meta(0, 0x03, 'Rock'), tempo(0, 96)], [0, 1, 2, 3].flatMap(rock)]));
  assert.equal(r.title, 'file', 'named after the file, not the track');
  const p = parseSong(r.text);
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.equal(p.song.bpm, 96);
  assert.equal(p.bars, 4);
  assert.equal(p.song.sections.length, 1);
  assert.equal(p.song.sections[0]!.repeat, 4);
  const lanes = JSON.parse(r.text).sections[0].bars[0];
  assert.deepEqual(lanes, { hihat: 'xxxxxxxx', snare: '-x-x', kick: 'xx' }, 'each pad on as few steps as it needs');
  assert.deepEqual(r.warnings, []);
});

test('a slightly loose performance still lands on the grid it was meant for', () => {
  const loose = rock(0).map((e, i) => ({ ...e, tick: e.tick + ((i % 3) - 1) * 30 }));
  const r = convert(smf([[tempo(0, 100)], loose.map((e) => ({ ...e, tick: Math.max(0, e.tick) }))]));
  assert.deepEqual(JSON.parse(r.text).sections[0].bars[0], { hihat: 'xxxxxxxx', snare: '-x-x', kick: 'xx' });
});

test('a lone stroke late in a bar stays where it was played, not on the next beat', () => {
  // An open hi-hat a sixteenth before the groove comes in, then a bar of rock.
  const r = convert(smf([[hit(1920 - 120, 46), ...rock(1)]]));
  assert.deepEqual(JSON.parse(r.text).sections[0].bars[0], { openhat: '---------------x' });
});

test('soft and hard strokes become ghost notes and accents, two together on the snare a flam', () => {
  const s = [hit(0, 36), hit(480, 38, 100), hit(720, 38, 30), hit(960, 38, 100), hit(1440, 38, 127), hit(1440 - 20, 38, 40)];
  const lanes = JSON.parse(convert(smf([[...s, hit(1200, 38, 100), hit(1680, 38, 100)]])).text).sections[0].bars[0];
  assert.equal(lanes.snare, '--xgxxfx');
  assert.equal(lanes.kick, 'x');
});

test('the same note written twice on one tick is one stroke, not a flam', () => {
  const r = convert(smf([[hit(0, 36), hit(480, 38), hit(480, 38), hit(1440, 45), hit(1440, 47)]]));
  assert.deepEqual(JSON.parse(r.text).sections[0].bars[0], { kick: 'x', snare: '-x--', tom2: '---x' });
});

test('the tempo map: a tempo change mid-song gives those bars their own bpm', () => {
  const r = convert(smf([[tempo(0, 120), tempo(1920 * 2, 90)], [0, 1, 2, 3].flatMap(rock)]));
  const p = parseSong(r.text);
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.equal(p.song.bpm, 120);
  assert.deepEqual(playOrder(p.song).map((b) => b.bar.bpm ?? quarterBpm(p.song)), [120, 120, 90, 90]);
});

test('signatures: changes, the file\'s own signatures kept, and silence before the drums left out', () => {
  const bars = [...rock(1), ...[0, 960, 1920].map((t) => hit(1920 * 2 + t, 36))];
  const r = convert(smf([[sig(0, 2, 2), sig(1920 * 2, 6, 8)], bars]));
  const p = parseSong(r.text);
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.equal(p.song.time.text, '2/2', 'cut time stays cut time');
  const order = playOrder(p.song);
  assert.equal(order.length, 3, 'the empty first bar is gone');
  assert.deepEqual(order.map((b) => b.bar.time), ['2/2', '6/8', '6/8']);
  const odd = convert(smf([[sig(0, 7, 16)], [hit(0, 36), hit(240, 38), hit(480, 36)]]));
  assert.equal(JSON.parse(odd.text).time, '7/16', 'odd sixteenths are written as they are');
  assert.equal(JSON.parse(convert(smf([[sig(0, 7, 32)], [hit(0, 36), hit(60, 38)]])).text).time, '7/32', 'and so are 32nds');
  assert.equal(midiToSong(smf([[sig(0, 7, 64)], [hit(0, 36)]]), 'x', name).ok, false, 'sixty-fourths have no place in the app');
  // Some files start with a tiny empty bar in a signature the app can't write, such as 1/64, before the song: it is dropped with the silence.
  const pickup = convert(smf([[sig(0, 1, 64), sig(30, 4, 4)], rock(0).map((e) => ({ ...e, tick: e.tick + 30 }))]));
  assert.deepEqual(JSON.parse(pickup.text).sections[0].bars, [{ hihat: 'xxxxxxxx', snare: '-x-x', kick: 'xx' }]);
  assert.equal(midiToSong(smf([[sig(0, 1, 64), sig(30, 4, 4)], [hit(0, 36), ...rock(0).map((e) => ({ ...e, tick: e.tick + 30 }))]]), 'x', name).ok, false, 'but not when drums are in it');
});

test('markers name the sections, and sounds with no pad are left out with a warning', () => {
  const r = convert(smf([[meta(0, 0x06, 'Intro'), meta(1920 * 2, 0x06, 'Verse')], [...[0, 1, 2, 3].flatMap(rock), hit(0, 56), hit(480, 56)]]));
  const p = parseSong(r.text);
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.deepEqual(p.song.sections.map((s) => [s.name, s.repeat, s.bars.length]), [['Intro', 2, 1], ['Verse', 2, 1]]);
  assert.deepEqual(r.warnings, [{ code: 'dropped', count: 2, notes: [56] }]);
});

test('a section that starts before the drums come in starts with them', () => {
  const r = convert(smf([[meta(0, 0x06, 'Intro'), meta(1920 * 3, 0x06, 'Verse')], [...[2, 3, 4].flatMap(rock)]]));
  const p = parseSong(r.text);
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.deepEqual(p.song.sections.map((s) => [s.name, s.repeat]), [['Intro', 1], ['Verse', 2]]);
});

test('drums on another channel are read when there is nothing on channel 10', () => {
  const r = convert(smf([rock(0).map((e) => ({ ...e, bytes: [0x90, e.bytes[1]!, e.bytes[2]!] }))]));
  assert.deepEqual(r.warnings, [{ code: 'channels' }]);
});

test('drum notes on no pad are left out and listed, however many there are', () => {
  const odd = rock(0).map((e) => (e.bytes[1] === 42 ? { ...e, bytes: [0x99, 3, 100] } : e));
  const r = convert(smf([odd]));
  assert.deepEqual(JSON.parse(r.text).sections[0].bars[0], { snare: '-x-x', kick: 'xx' });
  assert.deepEqual(r.warnings, [{ code: 'dropped', count: 8, notes: [3] }]);
});

test('a file with several instruments and no drum channel has no drums', () => {
  assert.deepEqual(midiToSong(smf([[hit(0, 36, 100, 0), hit(480, 38, 100, 1)]]), 'x', name), { ok: false, problem: { code: 'no-drums' } });
});

