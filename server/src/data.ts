import { type Progress, reviveProgress } from '../../src/core/progress.ts';

/** The most a person's data may weigh. Practice history is about 230 KB at its fullest. */
export const MAX_BYTES = 1_000_000;

/** The settings that follow a person. Kit, pad, volume and grading settings belong to a device and are left out. */
const SETTINGS: Record<string, (v: unknown) => boolean> = {
  lessonBars: (v) => v === 8 || v === 12 || v === 16,
  toleranceMs: (v) => typeof v === 'number' && v >= 20 && v <= 100,
  dailyGoalMinutes: (v) => typeof v === 'number' && v >= 1 && v <= 600,
  theme: (v) => v === 'system' || v === 'light' || v === 'dark',
  language: (v) => typeof v === 'string' && v.length > 0 && v.length <= 12,
};

export interface Synced {
  settings: Record<string, string | number>;
  progress: Progress;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** What a person sends, cleaned up: only the settings that sync, progress put through the app's own reader, no recordings. Null if it isn't usable. */
export function checkData(data: unknown): Synced | null {
  if (!isObject(data) || !isObject(data.settings) || !isObject(data.progress)) return null;
  try {
    const progress = reviveProgress(data.progress);
    if (!Array.isArray(progress.history) || !isObject(progress.elements)) return null;
    // Stroke recordings stay on the device.
    progress.history = progress.history.map(({ take: _take, raw: _raw, ...lesson }) => lesson);
    const settings: Synced['settings'] = {};
    for (const [key, valid] of Object.entries(SETTINGS)) {
      const value = data.settings[key];
      if (valid(value)) settings[key] = value as string | number;
    }
    return { settings, progress };
  } catch {
    return null;
  }
}
