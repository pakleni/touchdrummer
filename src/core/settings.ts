import { INSTRUMENTS } from './music.ts';
import type { Settings } from '../store.ts';

/** The limits the sliders allow. */
const RANGES: Partial<Record<keyof Settings, [number, number]>> = {
  toleranceMs: [20, 100],
  latencyMs: [-150, 300],
  dailyGoalMinutes: [1, 600],
  clickVolume: [0, 1.5],
  drumVolume: [0, 1.5],
  ghostMax: [10, 100],
  accentMin: [40, 127],
  minVelocity: [0, 40],
  debounceMs: [0, 80],
};

const CHOICES: Partial<Record<keyof Settings, readonly (string | number)[]>> = {
  lessonBars: [8, 12, 16],
  calibration: ['none', 'done', 'skipped'],
  theme: ['system', 'light', 'dark'],
  songSort: ['recent', 'title', 'tempo', 'best', 'mine'],
  padRetry: INSTRUMENTS,
  padNext: INSTRUMENTS,
  padListen: INSTRUMENTS,
};

/**
 * Settings from a save or an import, with anything that isn't right put back to its default: the wrong
 * kind of value, a choice that doesn't exist, or a number out of range (which is moved to the nearest end).
 */
export function cleanSettings(raw: unknown, defaults: Settings): Settings {
  const given = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, fallback] of Object.entries(defaults)) {
    const value = given[key];
    const choices = CHOICES[key as keyof Settings];
    const range = RANGES[key as keyof Settings];
    if (typeof value !== typeof fallback || (typeof value === 'number' && !Number.isFinite(value))) out[key] = fallback;
    else if (choices) out[key] = choices.includes(value as string | number) ? value : fallback;
    else if (range) out[key] = Math.min(range[1], Math.max(range[0], value as number));
    else out[key] = value;
  }
  return out as unknown as Settings;
}
