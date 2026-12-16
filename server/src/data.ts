import { type Progress, reviveProgress } from '../../src/core/progress.ts';
import { parseSong } from '../../src/core/song.ts';
import { isSavedSetlist, isSavedSong, MAX_SETLISTS, MAX_SONGS, MAX_SONGS_CHARS, type SavedSetlist, type SavedSong } from '../../src/core/sync.ts';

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
  songs?: SavedSong[];
  setlists?: SavedSetlist[];
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * What a person sends, cleaned up: only the settings that sync, progress put through the app's own reader, no recordings. Null if it isn't usable.
 * `stored` is what the server already holds for them: a song kept there with the very same text was read in full when it was saved,
 * so it isn't read again. Reading every song on every save takes longer than a request may run once there are a few dozen.
 */
export function checkData(data: unknown, stored: unknown = null): Synced | null {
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
    const synced: Synced = { settings, progress };
    if (data.songs !== undefined) {
      // Only songs the app itself would accept, so a bad document can't be stored and then fail on every device.
      if (!Array.isArray(data.songs) || data.songs.length > MAX_SONGS) return null;
      const known = new Map<string, string>();
      if (isObject(stored) && Array.isArray(stored.songs)) for (const s of stored.songs) if (isSavedSong(s)) known.set(s.id, s.text);
      const songs: SavedSong[] = [];
      for (const s of data.songs) {
        if (!isSavedSong(s) || (known.get(s.id) !== s.text && !parseSong(s.text).ok)) return null;
        songs.push({ id: s.id, text: s.text });
      }
      if (songs.reduce((n, s) => n + s.text.length, 0) > MAX_SONGS_CHARS) return null;
      if (songs.length) synced.songs = songs;
    }
    if (data.setlists !== undefined) {
      if (!Array.isArray(data.setlists) || data.setlists.length > MAX_SETLISTS || !data.setlists.every(isSavedSetlist)) return null;
      const setlists = data.setlists.map(({ id, name, songs }) => ({ id, name, songs: [...songs] }));
      if (setlists.length) synced.setlists = setlists;
    }
    return synced;
  } catch {
    return null;
  }
}
