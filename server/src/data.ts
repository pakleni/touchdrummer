import { type Progress, reviveProgress } from '../../src/core/progress.ts';
import { SONG_FORMAT } from '../../src/core/song.ts';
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
 * Whether a song's text is a song file at all: JSON with the song format's name. The server doesn't read the bars. Songs only ever go back
 * to the person who saved them, the app reads each one in full when it loads it and skips one it can't, and reading every bar of a few
 * dozen songs takes longer than a request may run. It also leaves the server out of changes to the song format.
 */
function looksLikeSong(text: string): boolean {
  try {
    const song: unknown = JSON.parse(text);
    return isObject(song) && song.format === SONG_FORMAT;
  } catch {
    return false;
  }
}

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
    const synced: Synced = { settings, progress };
    if (data.songs !== undefined) {
      // Songs of the right shape and size whose text is a song file; the app reads the bars itself.
      if (!Array.isArray(data.songs) || data.songs.length > MAX_SONGS) return null;
      const songs: SavedSong[] = [];
      for (const s of data.songs) {
        if (!isSavedSong(s) || !looksLikeSong(s.text)) return null;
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
