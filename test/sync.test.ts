import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonical, isBlank, libraryOf, type Meta, payloadOf, plan } from '../src/core/sync.ts';
import { newProgress } from '../src/core/progress.ts';

const server = (over = {}) => ({ hasData: true, version: 3, hash: 'S', ...over });
const meta = (over: Partial<Meta> = {}): Meta => ({ version: 3, hash: 'L', ...over });

test('an empty account is filled from a device that has progress, and left alone by one that has none', () => {
  assert.equal(plan(server({ hasData: false, version: 0 }), null, 'L', false), 'push');
  assert.equal(plan(server({ hasData: false, version: 0 }), null, 'L', true), 'nothing');
});

test('when the server has not moved, the device pushes only if it changed', () => {
  assert.equal(plan(server(), meta(), 'L', false), 'nothing');
  assert.equal(plan(server(), meta(), 'L2', false), 'push');
});

test('a device that changed nothing takes what another device saved, without asking', () => {
  assert.equal(plan(server({ version: 4 }), meta(), 'L', false), 'pull');
});

test('a new device with no progress takes the account data, with progress it has to ask', () => {
  assert.equal(plan(server(), null, 'L', true), 'pull');
  assert.equal(plan(server(), null, 'L', false), 'conflict');
});

test('both sides changed: the person chooses', () => {
  assert.equal(plan(server({ version: 4 }), meta(), 'L2', false), 'conflict');
});

test('identical data is in sync whatever the versions say', () => {
  assert.equal(plan(server({ hash: 'L' }), null, 'L', false), 'nothing');
  assert.equal(plan(server({ version: 9, hash: 'L' }), meta(), 'L', false), 'nothing');
});

test('canonical text does not depend on key order or on undefined values', () => {
  assert.equal(canonical({ b: 1, a: [{ d: 1, c: 2 }] }), canonical({ a: [{ c: 2, d: 1 }], b: 1, gone: undefined }));
  assert.notEqual(canonical({ a: 1 }), canonical({ a: 2 }));
});

test('the payload keeps the synced settings and drops the recordings', () => {
  const p = { ...newProgress(), lessons: 1, history: [{ at: 1, bpm: 80, bars: 8, failed: 0, accuracy: 1, seconds: 9, elements: {}, take: [], raw: [] }] };
  const out = payloadOf({ lessonBars: 12, theme: 'dark', midiInput: 'kit', latencyMs: 30, toleranceMs: 50, dailyGoalMinutes: 10, language: 'de' }, p as never);
  assert.deepEqual(Object.keys(out.settings).sort(), ['dailyGoalMinutes', 'language', 'lessonBars', 'theme', 'toleranceMs']);
  assert.equal(out.progress.history[0]!.take, undefined);
  assert.equal(out.progress.history[0]!.raw, undefined);
  assert.equal(p.history[0]!.take !== undefined, true, 'the original is untouched');
});

test('a fresh progress is blank, one with a lesson is not', () => {
  assert.equal(isBlank(newProgress()), true);
  assert.equal(isBlank({ ...newProgress(), lessons: 1 }), false);
  assert.equal(isBlank({ ...newProgress(), days: { '2026-12-12': 5 } }), false);
});

test('a save file brings its songs and setlists, checked as the account does; a file from before them brings neither', () => {
  const file = {
    songs: [{ id: 'a', text: '{}', extra: 1 }, { id: '', text: 'no id' }, 'junk'],
    setlists: [{ id: 's', name: 'Gig', songs: ['a'], end: 'loop' }, { id: 'bad' }],
  };
  assert.deepEqual(libraryOf(file), { songs: [{ id: 'a', text: '{}' }], setlists: [{ id: 's', name: 'Gig', songs: ['a'], end: 'loop' }] });
  assert.deepEqual(libraryOf({ songs: [], setlists: [] }), { songs: [], setlists: [] }, 'an export with none clears them');
  assert.deepEqual(libraryOf({ version: 3, progress: {} }), {}, 'an older export leaves them alone');
  assert.deepEqual(libraryOf(null), {});
});
