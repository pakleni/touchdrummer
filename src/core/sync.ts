import type { Progress } from './progress.ts';

/** The settings that follow a person between devices. Kit, pad, volume and grading settings belong to a device. */
export const SYNCED_SETTINGS = ['lessonBars', 'toleranceMs', 'dailyGoalMinutes', 'theme', 'language'] as const;

/** A song as it is saved: the text that was imported. */
export interface SavedSong {
  id: string;
  text: string;
}

/**
 * What one person may keep, so the synced document stays under the server's limit of 1 MB: practice history
 * takes up to about 230 KB, and the songs share what is left, however few or many there are.
 */
export const MAX_SONGS = 30;
export const MAX_SONG_CHARS = 150_000;
export const MAX_SONGS_CHARS = 600_000;

/** The songs that fit, in order: up to the count, and while together they stay inside the budget. */
export function fitSongs<T extends SavedSong>(list: readonly T[]): T[] {
  let used = 0;
  return list.slice(0, MAX_SONGS).filter((s) => (used += s.text.length) <= MAX_SONGS_CHARS);
}

/** Whether a value is a saved song that fits the limits. */
export const isSavedSong = (s: unknown): s is SavedSong =>
  !!s && typeof s === 'object' && typeof (s as SavedSong).id === 'string' && (s as SavedSong).id.length > 0 && (s as SavedSong).id.length <= 64 && typeof (s as SavedSong).text === 'string' && (s as SavedSong).text.length <= MAX_SONG_CHARS;

/** Songs to play back to back, by their ids. A song that has been deleted is skipped when the list is played. */
export interface SavedSetlist {
  id: string;
  name: string;
  songs: string[];
  /** What happens after the last song: stop (the default), or start the set again. */
  end?: 'stop' | 'loop';
}

export const MAX_SETLISTS = 20;
export const MAX_SETLIST_SONGS = 50;
export const MAX_SETLIST_NAME = 60;

const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64;

/** Whether a value is a saved setlist that fits the limits. */
export const isSavedSetlist = (s: unknown): s is SavedSetlist =>
  !!s &&
  typeof s === 'object' &&
  isId((s as SavedSetlist).id) &&
  typeof (s as SavedSetlist).name === 'string' &&
  (s as SavedSetlist).name.trim().length > 0 &&
  (s as SavedSetlist).name.length <= MAX_SETLIST_NAME &&
  Array.isArray((s as SavedSetlist).songs) &&
  (s as SavedSetlist).songs.length <= MAX_SETLIST_SONGS &&
  (s as SavedSetlist).songs.every(isId) &&
  ((s as SavedSetlist).end === undefined || (s as SavedSetlist).end === 'stop' || (s as SavedSetlist).end === 'loop');

/** The setlists that are valid, up to the count, with nothing but their own fields. */
export const fitSetlists = (list: readonly unknown[]): SavedSetlist[] =>
  list.filter(isSavedSetlist).slice(0, MAX_SETLISTS).map(({ id, name, songs, end }) => ({ id, name, songs: [...songs], ...(end === 'loop' ? { end } : {}) }));

/**
 * The songs and setlists in a save file, checked as the account's are. Each is left out when the file doesn't have it,
 * as an export from before songs went into it doesn't, so importing such a file leaves this device's alone.
 */
export function libraryOf(data: unknown): { songs?: SavedSong[]; setlists?: SavedSetlist[] } {
  const d = (data && typeof data === 'object' ? data : {}) as { songs?: unknown; setlists?: unknown };
  return {
    ...(Array.isArray(d.songs) ? { songs: fitSongs(d.songs.filter(isSavedSong)).map(({ id, text }) => ({ id, text })) } : {}),
    ...(Array.isArray(d.setlists) ? { setlists: fitSetlists(d.setlists) } : {}),
  };
}

export interface Payload {
  settings: Record<string, unknown>;
  progress: Progress;
  /** Left out when there are none, so people who never use songs have the same data as before. */
  songs?: SavedSong[];
  setlists?: SavedSetlist[];
}

/** What goes to the server: the synced settings and the progress without its stroke recordings. */
export function payloadOf(settings: Record<string, unknown>, progress: Progress, songs: readonly SavedSong[] = [], setlists: readonly SavedSetlist[] = []): Payload {
  const picked: Record<string, unknown> = {};
  for (const key of SYNCED_SETTINGS) picked[key] = settings[key];
  const kept = fitSongs(songs.filter(isSavedSong)).map(({ id, text }) => ({ id, text }));
  const lists = fitSetlists(setlists);
  return {
    settings: picked,
    progress: { ...progress, history: progress.history.map(({ take: _take, raw: _raw, ...lesson }) => lesson) },
    ...(kept.length ? { songs: kept } : {}),
    ...(lists.length ? { setlists: lists } : {}),
  };
}

/** The same text for the same data, whatever order the keys were added in. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Whether nothing has been practised here yet. */
export const isBlank = (p: Progress, songs: readonly unknown[] = []): boolean => songs.length === 0 && p.lessons === 0 && p.history.length === 0 && Object.keys(p.days).length === 0 && Object.keys(p.elements).length === 0 && Object.keys(p.rudiments ?? {}).length === 0 && Object.keys(p.songs ?? {}).length === 0;

export interface Meta {
  version: number;
  hash: string;
}

export type Plan = 'nothing' | 'push' | 'pull' | 'conflict';

/**
 * What to do when this device and the server may differ. `meta` is where they last agreed (null if never).
 * A device that has nothing yet, or has changed nothing since it last agreed, takes the server's data without asking;
 * only when both sides have moved on is the person asked to choose.
 */
export function plan(server: { hasData: boolean; version: number; hash: string }, meta: Meta | null, localHash: string, localBlank: boolean): Plan {
  if (!server.hasData) return localBlank ? 'nothing' : 'push';
  if (server.hash === localHash) return 'nothing';
  if (meta && meta.version === server.version) return localHash === meta.hash ? 'nothing' : 'push';
  if (localBlank) return 'pull';
  if (meta && localHash === meta.hash) return 'pull';
  return 'conflict';
}
