import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BAR, parseTime, PPQ } from '../src/core/music.ts';

/** Lengths and places in a bar, written in twelfths of a quarter note below: 3 is a sixteenth, 12 a beat. */
const at = (twelfths: number) => (twelfths * PPQ) / 12;
const all = (list: number[]) => list.map(at);
import { spellBar } from '../src/core/notation.ts';
import { bpmLimits, MAX_BARS_PLAYED, MAX_BARS_WRITTEN, parseSong, playOrder, quarterBpm, SONG_FORMAT, SONG_VERSION, tempoRange } from '../src/core/song.ts';
import { gradeBar } from '../src/core/scoring.ts';
import { unplayable } from '../src/core/elements.ts';
import { fitSetlists, fitSongs, isBlank, MAX_SETLIST_SONGS, MAX_SETLISTS, MAX_SONG_CHARS, MAX_SONGS, MAX_SONGS_CHARS, payloadOf } from '../src/core/sync.ts';
import { newProgress } from '../src/core/progress.ts';

const song = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ format: SONG_FORMAT, version: SONG_VERSION, title: 'T', bpm: 100, sections: [{ name: 'A', bars: [{ hihat: 'x-x-x-x-', kick: 'x---x---' }] }], ...over });

const errorsOf = (text: string): string[] => {
  const p = parseSong(text);
  assert.equal(p.ok, false);
  return p.ok ? [] : p.errors;
};

test('time signatures: beats, bar length and how the bar is felt', () => {
  const sig = (text: string, num: number, den: number, len: number, beat: number, groups: number[], pulse: number, clicks: number[]) =>
    ({ text, num, den, len: at(len), beat: at(beat), groups: all(groups), pulse: at(pulse), clicks: all(clicks) });
  assert.deepEqual(parseTime('4/4'), sig('4/4', 4, 4, 48, 12, [12, 12, 12, 12], 12, [0, 12, 24, 36]));
  assert.deepEqual(parseTime('3/4'), sig('3/4', 3, 4, 36, 12, [12, 12, 12], 12, [0, 12, 24]));
  assert.deepEqual(parseTime('6/8'), sig('6/8', 6, 8, 36, 6, [18, 18], 18, [0, 6, 12, 18, 24, 30]));
  assert.deepEqual(parseTime('3/8'), sig('3/8', 3, 8, 18, 6, [18], 18, [0, 6, 12]));
  assert.deepEqual(parseTime('5/8')?.groups, all([12, 18]), 'five eighths is two plus three');
  assert.deepEqual(parseTime('7/8')?.groups, all([12, 12, 18]));
  // Halves and wholes: beamed in quarters, the tempo counts the half or the whole, and the click is on the halves.
  assert.deepEqual(parseTime('2/2'), sig('2/2', 2, 2, 48, 24, [12, 12, 12, 12], 24, [0, 24]));
  assert.deepEqual(parseTime('3/2')?.clicks, all([0, 24, 48]));
  assert.deepEqual(parseTime('1/1'), sig('1/1', 1, 1, 48, 48, [12, 12, 12, 12], 48, [0, 24]));
  // Sixteenths and 32nds group like eighths, one and two levels down, and click once a group.
  assert.deepEqual(parseTime('7/16'), sig('7/16', 7, 16, 21, 3, [6, 6, 9], 6, [0, 6, 12]));
  assert.deepEqual(parseTime('12/16')?.groups, all([9, 9, 9, 9]));
  assert.deepEqual(parseTime('1/16')?.groups, all([3]));
  assert.deepEqual(parseTime('7/32'), sig('7/32', 7, 32, 10.5, 1.5, [3, 3, 4.5], 3, [0, 3, 6]));
  // Up to 32 beats, in a bar of up to 32 quarter notes.
  assert.equal(parseTime('32/8')?.len, at(192));
  assert.equal(parseTime('32/4')?.len, at(384));
  assert.equal(parseTime('32/32')?.len, at(48), 'as long as a whole note');
  for (const bad of ['0/4', '33/8', '17/2', '9/1', '4/3', '4/64', '4/6', '4', 'x/4', 4, null, undefined]) assert.equal(parseTime(bad), null, String(bad));
});

test('the tempo a signature can take is counted in its own beat, from 30 to 240 of it or of quarter notes', () => {
  assert.deepEqual(bpmLimits(parseTime('4/4')!), [30, 240]);
  assert.deepEqual(bpmLimits(parseTime('6/8')!), [30, 480]);
  assert.deepEqual(bpmLimits(parseTime('7/16')!), [30, 960]);
  assert.deepEqual(bpmLimits(parseTime('2/2')!), [15, 240]);
  assert.ok(parseSong(song({ time: '7/16', bpm: 420, sections: [{ bars: [{ kick: 'x-x-x--' }] }] })).ok, '7/16 at a quick 105 quarters a minute');
  assert.ok(errorsOf(song({ time: '7/16', bpm: 1000, sections: [{ bars: [{ kick: 'x-x-x--' }] }] })).some((e) => e.includes('30 to 960 in 7/16')));
});

test('a 2/2 bar keeps its signature though it is as long as 4/4', () => {
  const p = parseSong(song({ time: '2/2', bpm: 60, sections: [{ bars: [{ kick: 'x-x-' }] }] }));
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.equal(playOrder(p.song)[0]!.bar.time, '2/2');
  assert.equal(quarterBpm(p.song), 120, '60 halves a minute is 120 quarters');
});

test('song files written in every earlier version still open the same way', () => {
  // These are kept as they were written. A change that refused them would make songs vanish from people's libraries,
  // since a song that can't be read is left out of the list.
  /** What the file is, the file, how many bars it plays, and each bar's tempo in quarter notes a minute. */
  const files: [string, unknown, number, number[]][] = [
    [
      'version 1',
      { format: 'touchdrummer-song', version: 1, title: 'Old groove', bpm: 90, sections: [{ name: 'Verse', repeat: 2, bars: [{ hihat: 'xxxxxxxx', snare: '--x---x-', kick: 'x---x---' }] }, { name: 'Fill', bars: [{ snare: 'x-x-xxxx', kick: 'x-------' }] }] },
      3,
      [90, 90, 90],
    ],
    [
      'version 2 with several bars in a string and a 3/4 section',
      { format: 'touchdrummer-song', version: 2, title: 'Waltz', bpm: 120, time: '4/4', sections: [{ name: 'A', bars: [{ hihat: 'xxxxxxxx|xxxxxxxx', kick: 'x---x---|x-x-x---' }] }, { name: 'B', time: '3/4', repeat: 3, bars: [{ ride: 'xxx', kick: 'x--' }] }] },
      5,
      [120, 120, 120, 120, 120],
    ],
    [
      'version 2 in 6/8, with tempos on a section and a bar, and a 3/8 bar',
      {
        format: 'touchdrummer-song', version: 2, title: 'Six eight', bpm: 142, time: '6/8',
        sections: [
          { name: 'Groove', repeat: 2, bars: [{ hihat: 'x-xx-x', snare: '---x--', kick: 'x-----' }, { hihat: 'x-x', snare: '--x', kick: 'x--', time: '3/8' }] },
          { name: 'Slow', bpm: 60, time: '4/4', bars: [{ ride: 'xxxx', kick: 'x---' }, { ride: 'xxxx', kick: 'x---', bpm: 72 }] },
          { name: 'Fill', bars: [{ snare: 'xxxxxxxxxxxx', kick: 'x-----x-----' }] },
        ],
      },
      7,
      [71, 71, 71, 71, 60, 72, 71],
    ],
  ];
  for (const [what, file, bars, quarters] of files) {
    const p = parseSong(JSON.stringify(file));
    assert.ok(p.ok, `${what}: ${JSON.stringify(!p.ok && p.errors)}`);
    if (!p.ok) continue;
    assert.equal(p.bars, bars, what);
    // Each bar's tempo in quarter notes a minute: 142 eighths in 6/8 is 71 quarters.
    assert.deepEqual(playOrder(p.song).map((o) => o.bar.bpm), quarters, what);
  }
});

test('a song reads, defaults to 4/4 and plays its sections in order, repeats included', () => {
  const p = parseSong(song({ sections: [{ name: 'A', repeat: 2, bars: [{ kick: 'x---' }, { kick: '--x-' }] }, { name: 'B', bars: [{ kick: 'xxxx' }] }] }));
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.equal(p.bars, 5, 'bars as they are played');
  assert.equal(p.song.time.text, '4/4');
  const order = playOrder(p.song);
  assert.deepEqual(order.map((o) => [o.section, o.round]), [[0, 0], [0, 0], [0, 1], [0, 1], [1, 0]]);
  assert.deepEqual(playOrder(p.song, 1).map((o) => o.section), [1]);
});

test('bpm counts the note under the signature, so 6/8 at 120 is 60 quarters a minute', () => {
  const p = parseSong(song({ time: '6/8', bpm: 120, sections: [{ bars: [{ hihat: 'x-xx-x' }] }] }));
  assert.ok(p.ok);
  if (p.ok) assert.equal(quarterBpm(p.song), 60);
  const q = parseSong(song({ bpm: 90 }));
  assert.ok(q.ok);
  if (q.ok) assert.equal(quarterBpm(q.song), 90);
});

test('a section or a bar can change the signature, and a bar keeps its own length', () => {
  const p = parseSong(song({ time: '6/8', sections: [{ name: 'A', bars: [{ hihat: 'x-xx-x' }, { hihat: 'x-x', time: '3/8' }] }, { name: 'B', time: '4/4', bars: [{ kick: 'x---' }] }] }));
  assert.ok(p.ok);
  if (!p.ok) return;
  const bars = playOrder(p.song).map((o) => o.bar);
  assert.deepEqual(bars.map((b) => b.len ?? BAR), [at(36), at(18), BAR]);
});

test('problems are reported with where they are, and several at once', () => {
  assert.match(errorsOf('{nope')[0]!, /not valid JSON/);
  assert.match(errorsOf('[]')[0]!, /JSON object/);
  const many = errorsOf(JSON.stringify({ format: 'x', version: 9, title: '', bpm: 5, time: '4/3', sections: [] }));
  assert.ok(many.length >= 5);
  assert.ok(many.some((e) => e.startsWith('bpm')));
  assert.ok(errorsOf(song({ sections: [{ bars: [{ cowbell: 'x' }] }] })).some((e) => e.includes('cowbell')));
  assert.ok(errorsOf(song({ sections: [{ bars: [{ kick: 5 }] }] })).some((e) => e.includes('must be a string')));
  assert.ok(errorsOf(song({ sections: [{ bars: [{}] }] })).some((e) => e.includes('no pads')));
  assert.ok(errorsOf(song({ sections: [{ repeat: 99, bars: [{ kick: 'x' }] }] })).some((e) => e.includes('repeat')));
  assert.ok(errorsOf(song({ sections: [{ bars: [{ kick: 'x---', fillFrom: 2 }] }] })).some((e) => e.includes('"fillFrom" is not a pad')), 'fillFrom is not part of the song format');
});

test('too many bars are refused, written or played', () => {
  const kicks = (n: number) => Array.from({ length: n }, () => ({ kick: 'x---' }));
  assert.ok(parseSong(song({ sections: [{ bars: kicks(MAX_BARS_WRITTEN) }] })).ok, 'a long song written out in full opens');
  assert.ok(errorsOf(song({ sections: [{ bars: kicks(MAX_BARS_WRITTEN + 1) }] })).some((e) => e.includes('written out')));
  const heavy = Array.from({ length: 16 }, () => ({ repeat: 32, bars: kicks(4) }));
  assert.ok(errorsOf(song({ sections: heavy })).some((e) => e.includes('repeats')), `${16 * 32 * 4} bars played is over ${MAX_BARS_PLAYED}`);
});

test('a bar that cannot be played with two hands and two feet still opens, with a warning', () => {
  const p = parseSong(song({ sections: [{ bars: [{ hihat: 'x', snare: 'x', tom1: 'x', tom2: 'x', floor: 'x' }] }] }));
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.equal(p.warnings.length, 1);
  assert.match(p.warnings[0]!, /two hands/);
  const notes = playOrder(p.song)[0]!.bar.notes;
  assert.deepEqual(notes.filter((n) => !n.optional).map((n) => n.inst).sort(), ['floor', 'snare'], 'the cymbal goes first, then pads until two hands are left');
  assert.ok(parseSong(song()).ok && (parseSong(song()) as { warnings: string[] }).warnings.length === 0);
});

test('a flam or drag takes a hand, so the strokes it crowds out become optional', () => {
  const optional = (bar: Record<string, string>) => {
    const p = parseSong(song({ sections: [{ bars: [bar] }] }));
    assert.ok(p.ok);
    if (!p.ok) return { optional: [], rest: null };
    const { bar: made } = playOrder(p.song)[0]!;
    assert.equal(p.warnings.length, 1);
    const rest = unplayable({ ...made, notes: made.notes.filter((n) => !n.optional) });
    return { optional: made.notes.filter((n) => n.optional).map((n) => `${n.inst}@${n.tick}`), rest };
  };
  const crash = optional({ crash: 'x-------', snare: 'f-------' });
  assert.deepEqual(crash.optional, ['crash@0'], 'the crash gives way and the flam is played');
  assert.equal(crash.rest, null);
  const toms = optional({ hihat: 'xxxxxxxx', snare: '--f---f-', tom1: '--x-----' });
  assert.ok(toms.optional.includes(`tom1@${at(12)}`), JSON.stringify(toms.optional));
  assert.equal(toms.rest, null, 'what is left can be played');
  const drag = optional({ snare: '-d------', tom1: 'xx------', tom2: 'x-------' });
  assert.ok(drag.optional.length > 0, 'a drag also takes the sixteenth before it');
  assert.equal(drag.rest, null);
});

test('an optional stroke counts when it is played and is let off when it is missed', () => {
  const p = parseSong(song({ sections: [{ bars: [{ ride: 'x---', hihat: '--x-', kick: 'x---' }] }] }));
  assert.ok(p.ok);
  if (!p.ok) return;
  const bar = playOrder(p.song)[0]!.bar;
  assert.deepEqual(bar.notes.filter((n) => n.optional).map((n) => n.inst), ['hihat']);
  const beat = 60000 / 100;
  const missed = gradeBar(bar, [{ inst: 'ride', time: 0, velocity: 80 }, { inst: 'kick', time: 0, velocity: 80 }], 100);
  assert.ok(missed.passed, 'nobody could have played it, so missing it is no mistake');
  assert.equal(missed.results.length, 2);
  const played = gradeBar(bar, [{ inst: 'ride', time: 0, velocity: 80 }, { inst: 'kick', time: 0, velocity: 80 }, { inst: 'hihat', time: 2 * beat, velocity: 80 }], 100);
  assert.ok(played.passed);
  assert.equal(played.results.length, 3, 'played, it counts like any stroke');
});

test('a section or a bar can have its own tempo, counted in its own signature', () => {
  const p = parseSong(
    song({
      time: '6/8',
      bpm: 220,
      sections: [
        { name: 'A', bars: [{ hihat: 'x-xx-x' }, { hihat: 'x-x', time: '3/8', bpm: 180 }] },
        { name: 'B', time: '4/4', bpm: 60, bars: [{ kick: 'x---' }] },
        { name: 'C', bars: [{ hihat: 'x-xx-x' }] },
      ],
    }),
  );
  assert.ok(p.ok, JSON.stringify(p));
  if (!p.ok) return;
  assert.deepEqual(playOrder(p.song).map((o) => o.bar.bpm), [110, 90, 60, 110], 'quarters a minute; C goes back to the song tempo');
  assert.deepEqual(tempoRange(p.song), [120, 220], 'counted in eighths, as the song is');
});

test('version 1 files still open, but a tempo of their own needs version 2', () => {
  assert.ok(parseSong(song({ version: 1 })).ok);
  assert.ok(errorsOf(song({ version: 1, sections: [{ bpm: 80, bars: [{ kick: 'x' }] }] })).some((e) => e.includes('"version": 2')));
  assert.ok(errorsOf(song({ version: 1, sections: [{ bars: [{ kick: 'x', bpm: 80 }] }] })).some((e) => e.includes('"version": 2')));
  assert.ok(errorsOf(song({ sections: [{ bpm: 500, bars: [{ kick: 'x' }] }] })).some((e) => e.includes('sections[0].bpm')));
  assert.ok(errorsOf(song({ version: 3 })).some((e) => e.startsWith('version')));
});


test('every example in the format guide is a song the app opens', async () => {
  const { readFileSync } = await import('node:fs');
  const guide = readFileSync(new URL('../docs/song-format.md', import.meta.url), 'utf8');
  const [whole] = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]!);
  assert.ok(parseSong(whole!).ok);
});

test('6/8 is written as two groups of three eighths', () => {
  const p = parseSong(song({ time: '6/8', sections: [{ bars: [{ hihat: 'x-xx-x', kick: 'x-----' }] }] }));
  assert.ok(p.ok);
  if (!p.ok) return;
  const bar = playOrder(p.song)[0]!.bar;
  const groups = spellBar(bar.notes, 0, p.song.time.groups);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((g) => g.symbols.reduce((a, s) => a + s.length, 0)), all([18, 18]));
  assert.ok(groups.every((g) => g.runs === undefined && !g.triplet));
});

test('sixteenth triplets inside an eighth of 6/8 are written as bracketed cells', () => {
  // Beat 4 an eighth, then a rest and two sixteenth triplets on beats 5 and 6: 18 steps of two ticks.
  const lane = 'x--x--x--x---xx-xx';
  const p = parseSong(song({ time: '6/8', sections: [{ bars: [{ hihat: lane, kick: 'x-----------------' }] }] }));
  assert.ok(p.ok, JSON.stringify(p));
  if (!p.ok) return;
  const [first, second] = spellBar(playOrder(p.song)[0]!.bar.notes, 0, p.song.time.groups);
  assert.equal(first!.runs, undefined, 'plain eighths need no bracket');
  assert.deepEqual(second!.runs, [[1, 4], [4, 7]]);
  assert.deepEqual(second!.symbols.map((s) => [s.length, s.duration, s.notes.length > 0]), [[at(6), '8', true], [at(2), '16', false], [at(2), '16', true], [at(2), '16', true], [at(2), '16', false], [at(2), '16', true], [at(2), '16', true]]);
  assert.equal(second!.symbols.reduce((a, s) => a + s.length, 0), at(18), 'the group is filled exactly');
});

test('32nd notes are written as 32nds, with rests where no single note fills the gap', () => {
  const p = parseSong(song({ sections: [{ bars: [{ snare: `xxxx${'-'.repeat(28)}`, kick: `x--x${'-'.repeat(28)}` }] }] }));
  assert.ok(p.ok, JSON.stringify(p));
  if (!p.ok) return;
  const [beat] = spellBar(playOrder(p.song)[0]!.bar.notes, 0, p.song.time.groups);
  // Four strokes a 32nd apart, then rest to the next beat.
  assert.deepEqual(beat!.symbols.filter((s) => s.notes.length).map((s) => s.tick), [0, 1, 2, 3].map((k) => (k * PPQ) / 8));
  assert.deepEqual(beat!.symbols.slice(0, 3).map((s) => s.duration), ['32', '32', '32']);
  assert.ok(beat!.symbols.at(-1)!.notes.length === 0, 'a rest fills the rest of the beat');
  assert.equal(beat!.symbols.reduce((a, s) => a + s.length, 0), PPQ);
  // A 32nd on the "e" and nothing until the next beat: a 32nd, then rests to fill the beat.
  const q = parseSong(song({ sections: [{ bars: [{ snare: `--x${'-'.repeat(29)}` }] }] }));
  assert.ok(q.ok);
  if (!q.ok) return;
  const [first] = spellBar(playOrder(q.song)[0]!.bar.notes, 0, q.song.time.groups);
  assert.equal(first!.symbols.reduce((a, s) => a + s.length, 0), PPQ, 'the beat is filled exactly');
  assert.equal(first!.symbols.filter((s) => s.notes.length).length, 1);
});

test('sixteenth triplets in a beat of 4/4 are written as bracketed threes', () => {
  const p = parseSong(song({ sections: [{ bars: [{ snare: `xxxxxx${'-'.repeat(18)}` }] }] }));
  assert.ok(p.ok, JSON.stringify(p));
  if (!p.ok) return;
  const [beat] = spellBar(playOrder(p.song)[0]!.bar.notes, 0, p.song.time.groups);
  assert.deepEqual(beat!.runs, [[0, 3], [3, 6]]);
  assert.ok(beat!.symbols.every((s) => s.duration === '16'));
});

test('a song can be written in 32nds over the bar line, with a tempo counted in them', () => {
  assert.deepEqual(bpmLimits(parseTime('7/32')!), [30, 1920]);
  const p = parseSong(song({ time: '7/32', bpm: 840, sections: [{ bars: [{ snare: 'x-x-x--', kick: 'x------' }] }] }));
  assert.ok(p.ok, JSON.stringify(p));
  if (p.ok) assert.equal(quarterBpm(p.song), 105);
});

test('sixteenths on the grid of the beat still use the old spelling', () => {
  const p = parseSong(song({ time: '6/8', sections: [{ bars: [{ hihat: 'x-x-x-x-x-x-' }] }] }));
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.ok(spellBar(playOrder(p.song)[0]!.bar.notes, 0, p.song.time.groups).every((g) => g.runs === undefined));
});

test('songs go with the synced data only when there are some', () => {
  const settings = { lessonBars: 8 };
  const plain = payloadOf(settings, newProgress());
  assert.equal('songs' in plain, false);
  const withSongs = payloadOf(settings, newProgress(), [{ id: 'a', text: song() }, { id: '', text: 'no id' }, { id: 'b', text: 'x'.repeat(MAX_SONG_CHARS + 1) }]);
  assert.deepEqual(withSongs.songs, [{ id: 'a', text: song() }], 'only songs that fit are sent');
  const lots = payloadOf(settings, newProgress(), Array.from({ length: MAX_SONGS + 5 }, (_, i) => ({ id: String(i), text: song() })));
  assert.equal(lots.songs?.length, MAX_SONGS);
});

test('songs share one budget, so a few long ones fit where many short ones do', () => {
  const big = (id: string) => ({ id, text: 'x'.repeat(MAX_SONG_CHARS) });
  const n = Math.floor(MAX_SONGS_CHARS / MAX_SONG_CHARS);
  assert.equal(fitSongs(Array.from({ length: n + 2 }, (_, i) => big(String(i)))).length, n);
  assert.equal(payloadOf({}, newProgress(), Array.from({ length: n + 2 }, (_, i) => big(String(i)))).songs?.length, n);
});

test('a device with songs but no practice is not blank, so they are not wiped by a pull', () => {
  assert.equal(isBlank(newProgress()), true);
  assert.equal(isBlank(newProgress(), [{ id: 'a', text: song() }]), false);
});

test('a lane with the wrong number of steps says which counts work in that signature', () => {
  const six = errorsOf(song({ time: '6/8', sections: [{ bars: [{ hihat: 'xxxxxxx' }] }] }))[0]!;
  assert.match(six, /"hihat" has 7 steps, which does not fit a bar of 6\/8\. Use 1, 2, 3, 4, 6, 8, 9, 12, 18 or 24 steps in 6\/8\./);
  const four = errorsOf(song({ sections: [{ bars: [{ hihat: 'x'.repeat(64) }] }] }))[0]!;
  assert.match(four, /"hihat" has 64 steps, which is finer than the app can write \(64th notes/);
  assert.match(four, /Use 1, 2, 3, 4, 6, 8, 12, 16, 24 or 32 steps in 4\/4\./);
  assert.ok(errorsOf(song({ sections: [{ bars: [{ hihat: 'x|' }] }] }))[0]!.includes('empty bar'));
});

test('a bar that cannot be played says why', () => {
  const why = (bar: Record<string, string>) => {
    const p = parseSong(song({ sections: [{ bars: [bar] }] }));
    assert.ok(p.ok);
    return p.ok ? p.warnings[0]! : '';
  };
  assert.match(why({ hihat: 'x-x-', openhat: 'x---' }), /open and a closed hi-hat/);
  assert.match(why({ ride: 'x---', hihat: '--x-' }), /ride and a hi-hat/);
  assert.match(why({ snare: 'x', tom1: 'x', tom2: 'x' }), /more than two hands are needed on one step \(.*snare.*\)/);
  assert.ok(!why({ ride: 'x---', hihat: '--x-' }).includes('two hands and two feet'), 'the old catch-all is gone');
});

test('setlists: only valid ones are kept and synced, with nothing but their own fields', () => {
  assert.equal('setlists' in payloadOf({}, newProgress()), false, 'left out when there are none');
  const out = payloadOf({}, newProgress(), [], [{ id: 'l', name: 'Gig', songs: ['a', 'b', 'a'], extra: 1 } as never, { id: 'm', name: ' ', songs: [] }, { id: 'n', name: 'x', songs: Array(MAX_SETLIST_SONGS + 1).fill('a') }]);
  assert.deepEqual(out.setlists, [{ id: 'l', name: 'Gig', songs: ['a', 'b', 'a'] }]);
  assert.equal(fitSetlists(Array.from({ length: MAX_SETLISTS + 3 }, (_, i) => ({ id: String(i), name: 'x', songs: [] }))).length, MAX_SETLISTS);
  assert.deepEqual(fitSetlists([null, 'x', { id: 'l', name: 'ok', songs: 'a' }]), []);
});
