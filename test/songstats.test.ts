import assert from 'node:assert/strict';
import { test } from 'node:test';
import { completeProgress, newProgress, type Progress, reviveProgress } from '../src/core/progress.ts';
import { parseSong, SONG_FORMAT, SONG_VERSION, type Song } from '../src/core/song.ts';
import { clock, duration, firstBar, sectionSpans, setlistDuration } from '../src/core/songinfo.ts';
import { cleanSongStats, forgetSong, isMastered, MAX_RUNS, MAX_SONG_STATS, recordSongRun, type SongRun } from '../src/core/songstats.ts';
import { canonical, fitSetlists, isBlank, payloadOf } from '../src/core/sync.ts';

const run = (over: Partial<SongRun> = {}): SongRun => ({ accuracy: 0.8, seconds: 20, tempoPct: 100, full: true, sections: { 0: { plays: 4, clean: 3 } }, at: 1000, ...over });

const songOf = (over: Record<string, unknown>): Song => {
  const p = parseSong(JSON.stringify({ format: SONG_FORMAT, version: SONG_VERSION, title: 'T', bpm: 120, ...over }));
  assert.ok(p.ok, p.ok ? '' : p.errors.join('; '));
  return p.song;
};

test('a run of the whole song counts toward its best; higher accuracy wins, and on a tie the faster tempo', () => {
  let p = recordSongRun(newProgress(), 's', run({ accuracy: 0.8, tempoPct: 85 }));
  assert.deepEqual([p.songs!.s!.best, p.songs!.s!.bestAt, p.songs!.s!.plays], [0.8, 85, 1]);
  p = recordSongRun(p, 's', run({ accuracy: 0.7, tempoPct: 100 }));
  assert.deepEqual([p.songs!.s!.best, p.songs!.s!.bestAt], [0.8, 85], 'a worse run leaves the best');
  p = recordSongRun(p, 's', run({ accuracy: 0.8, tempoPct: 90 }));
  assert.deepEqual([p.songs!.s!.best, p.songs!.s!.bestAt], [0.8, 90], 'the same accuracy faster takes it');
  assert.equal(p.songs!.s!.lastAcc, 0.8);
  assert.equal(p.songs!.s!.plays, 3);
  assert.deepEqual(p.songs!.s!.runs, [80, 70, 80]);
  assert.equal(p.songs!.s!.seconds, 60);
});

test('a loop or a part of the song is recorded but never sets the best; its sections still do', () => {
  let p = recordSongRun(newProgress(), 's', run({ accuracy: 0.6, sections: { 0: { plays: 2, clean: 1 }, 1: { plays: 2, clean: 1 } } }));
  p = recordSongRun(p, 's', run({ full: false, accuracy: 0.99, sections: { 1: { plays: 8, clean: 8 } } }));
  const s = p.songs!.s!;
  assert.equal(s.best, 0.6, 'the loop at 99% does not count as the best');
  assert.equal(s.lastAcc, 0.99);
  assert.equal(s.plays, 2);
  assert.deepEqual(s.sections, [0.5, 1], 'each section keeps the best it has had');
  // A section the run didn't reach keeps its place in the list.
  p = recordSongRun(p, 't', run({ sections: { 2: { plays: 1, clean: 1 } } }));
  assert.deepEqual(p.songs!.t!.sections, [null, null, 1]);
});

test('a song with no full run has no best yet, and mastery needs 95% at the written tempo or faster', () => {
  const p = recordSongRun(newProgress(), 's', run({ full: false }));
  assert.equal(p.songs!.s!.bestAt, 0);
  assert.equal(isMastered(p.songs!.s), false);
  assert.equal(isMastered(recordSongRun(newProgress(), 's', run({ accuracy: 0.96, tempoPct: 90 })).songs!.s), false);
  assert.equal(isMastered(recordSongRun(newProgress(), 's', run({ accuracy: 0.95, tempoPct: 100 })).songs!.s), true);
});

test('only the latest runs are kept for the chart', () => {
  let p = newProgress();
  for (let i = 0; i < 20; i++) p = recordSongRun(p, 's', run({ accuracy: i / 100 }));
  assert.equal(p.songs!.s!.runs!.length, MAX_RUNS);
  assert.equal(p.songs!.s!.runs!.at(-1), 19);
});

test('deleting a song forgets its record, and only its record', () => {
  let p = recordSongRun(recordSongRun(newProgress(), 'a', run()), 'b', run());
  p = forgetSong(p, 'a');
  assert.deepEqual(Object.keys(p.songs!), ['b']);
  assert.equal(forgetSong(p, 'missing'), p, 'nothing to forget changes nothing');
});

test('songs never touch lesson progress', () => {
  const before = newProgress();
  const after = recordSongRun(before, 's', run());
  const { songs: _songs, ...rest } = after;
  assert.deepEqual(rest, before);
});

test('progress without song records is saved and synced exactly as before', () => {
  const p = completeProgress(newProgress());
  assert.equal('songs' in p, false);
  assert.equal(canonical(payloadOf({}, p).progress), canonical(payloadOf({}, newProgress()).progress));
  assert.equal(isBlank(p), true);
  assert.equal(isBlank(recordSongRun(p, 's', run())), false, 'a device that has played a song has something to keep');
});

test('saved song records are checked: bad entries dropped, numbers kept in range, and the most recent kept', () => {
  const raw = {
    good: { plays: 3, last: 50, best: 1.4, bestAt: 85, runs: [40, 'x', 120], sections: [0.5, 'no', 2] },
    nolast: { plays: 1 },
    junk: 'nope',
  };
  const clean = cleanSongStats(raw)!;
  assert.deepEqual(Object.keys(clean), ['good']);
  assert.equal(clean.good!.best, 1);
  assert.deepEqual(clean.good!.runs, [40, 100]);
  assert.deepEqual(clean.good!.sections, [0.5, null, 1]);
  const many = Object.fromEntries(Array.from({ length: MAX_SONG_STATS + 10 }, (_, i) => [`s${i}`, { plays: 1, last: i, best: 0, bestAt: 0 }]));
  const kept = cleanSongStats(many)!;
  assert.equal(Object.keys(kept).length, MAX_SONG_STATS);
  assert.ok(!('s0' in kept) && 's69' in kept, 'the oldest are let go');
  assert.equal(reviveProgress({ songs: raw } as unknown as Partial<Progress>).songs?.good?.plays, 3);
});

test('thirty songs played a lot fit the budget: at most 12 KB', () => {
  let p = newProgress();
  for (let s = 0; s < 30; s++) {
    const id = crypto.randomUUID();
    for (let r = 0; r < 20; r++) {
      const sections = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i, { plays: 3, clean: 2 }]));
      p = recordSongRun(p, id, run({ accuracy: Math.random(), seconds: 33.3, tempoPct: 85 + r, sections, at: Date.now() }));
    }
  }
  const bytes = new TextEncoder().encode(JSON.stringify(p.songs)).length;
  assert.ok(bytes <= 12 * 1024, `${bytes} bytes`);
});

test('a setlist keeps what happens after its last song, and stop is the default', () => {
  const [stop, loop, bad] = fitSetlists([
    { id: 'a', name: 'A', songs: [] },
    { id: 'b', name: 'B', songs: [], end: 'loop' },
    { id: 'c', name: 'C', songs: [], end: 'forever' },
  ]).concat([undefined as never]);
  assert.equal(stop!.end, undefined);
  assert.equal(loop!.end, 'loop');
  assert.equal(bad, undefined, 'an unknown ending is not a valid setlist');
});

test('a song lasts its bars at their tempos, with repeats, scaled by the tempo it is played at', () => {
  // Two bars of 4/4 at 120 is 4 s; repeated twice, 8 s; at 50% it takes twice as long.
  const song = songOf({ sections: [{ name: 'A', repeat: 2, bars: [{ kick: 'x---' }, { kick: 'x---' }] }] });
  assert.equal(duration(song), 8);
  assert.equal(duration(song, 50), 16);
  // A setlist adds a bar of count-in per song: 2 s at 120.
  assert.equal(setlistDuration([song, song]), 20);
  assert.equal(clock(17), '0:17');
  assert.equal(clock(70), '1:10');
  assert.equal(clock(3725), '1:02:05');
});

test('a section with its own tempo is timed at it', () => {
  // 4/4 at 120 is 2 s a bar; the B section at 60 is 4 s a bar.
  const song = songOf({ sections: [{ name: 'A', bars: [{ kick: 'x---' }] }, { name: 'B', bpm: 60, bars: [{ kick: 'x---' }] }] });
  assert.equal(duration(song), 6);
});

test('the sections span their bars in the order played', () => {
  const song = songOf({ sections: [{ name: 'A', repeat: 3, bars: [{ kick: 'x---' }] }, { name: 'B', bars: [{ kick: 'x---' }, { kick: 'x-x-' }] }] });
  assert.deepEqual(sectionSpans(song), [[0, 2], [3, 4]]);
});

test('a song is shown by its first bar, or by its most played one when the first is empty or a pickup', () => {
  const groove = { hihat: 'xxxxxxxx', snare: '--x---x-', kick: 'x---x---' };
  const plain = songOf({ sections: [{ name: 'A', bars: [groove] }] });
  assert.equal(firstBar(plain)?.notes.length, 12);
  const empty = songOf({ sections: [{ name: 'Intro', bars: [{ kick: '--------' }] }, { name: 'Verse', repeat: 4, bars: [groove] }, { name: 'Fill', bars: [{ snare: 'xxxxxxxx' }] }] });
  assert.equal(firstBar(empty)?.notes.length, 12, 'the empty intro gives way to the groove played most');
  const pickup = songOf({ sections: [{ name: 'Pickup', time: '1/4', bars: [{ snare: 'xxxx' }] }, { name: 'Verse', repeat: 2, bars: [groove] }] });
  assert.equal(firstBar(pickup)?.notes.length, 12, 'a one-beat pickup gives way too');
});

test('the demo groove is a valid song file: 8 bars of 4/4 at 96, a groove seven times and a fill, 20 seconds long', async () => {
  const { DEMO_TEXT, demoSong } = await import('../src/demo/demo.ts');
  const p = parseSong(DEMO_TEXT);
  assert.ok(p.ok, p.ok ? '' : p.errors.join('; '));
  assert.deepEqual(p.warnings, [], 'everything in it can be played by two hands and two feet');
  assert.equal(p.bars, 8);
  assert.equal(p.song.bpm, 96);
  assert.deepEqual(p.song.sections.map((s) => [s.name, s.repeat]), [['Groove', 7], ['Fill', 1]]);
  assert.equal(demoSong()?.seconds, 20);
});
