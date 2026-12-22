import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanSettings } from '../src/core/settings.ts';
import type { Settings } from '../src/store.ts';

const base: Settings = {
  midiInput: '',
  lastKit: '',
  latencyMs: 0,
  calibration: 'none',
  lessonBars: 8,
  toleranceMs: 50,
  dailyGoalMinutes: 10,
  padRetry: 'snare',
  padNext: 'kick',
  padListen: 'tom1',
  clickVolume: 0.8,
  drumVolume: 0.7,
  monitorMidi: false,
  mergeHats: false,
  ghostMax: 60,
  accentMin: 95,
  minVelocity: 5,
  debounceMs: 15,
  theme: 'system',
  language: 'auto',
  songSort: 'recent',
};

test('good settings pass through and missing ones take their defaults', () => {
  const saved = { latencyMs: 32, lessonBars: 16, theme: 'dark', padNext: 'floor', mergeHats: true, midiInput: 'abc' };
  assert.deepEqual(cleanSettings(saved, base), { ...base, ...saved });
  assert.deepEqual(cleanSettings(undefined, base), base);
});

test('values of the wrong kind or not on offer go back to the default', () => {
  const bad = { latencyMs: '32', lessonBars: 10, theme: 'neon', padNext: 'cowbell', mergeHats: 'yes', toleranceMs: NaN, language: 4 };
  assert.deepEqual(cleanSettings(bad, base), base);
});

test('numbers out of range are moved to the nearest end, and unknown settings are dropped', () => {
  const out = cleanSettings({ toleranceMs: 5000, latencyMs: -9999, clickVolume: 3, retired: true }, base);
  assert.deepEqual([out.toleranceMs, out.latencyMs, out.clickVolume], [100, -150, 1.5]);
  assert.ok(!('retired' in out));
});
