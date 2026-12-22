import { useEffect, useState } from 'preact/hooks';
import { t } from './i18n/index.ts';
import type { Bar } from './core/music.ts';
import { parseSong, type Song } from './core/song.ts';
import { duration, firstBar } from './core/songinfo.ts';
import { forgetSong } from './core/songstats.ts';
import { store } from './store.ts';
import { fitSongs, isSavedSong, MAX_SONG_CHARS, MAX_SONGS, MAX_SONGS_CHARS, type SavedSong } from './core/sync.ts';

/** Songs are kept as the text that was imported, apart from progress. Signed-in people get them synced with their account. */
const KEY = 'touchdrummer-songs';

export type Saved = SavedSong;
export interface Listed extends Saved {
  song: Song;
  bars: number;
  /** How long it lasts at its written tempo, in seconds. */
  seconds: number;
  /** The bar its thumbnail is drawn from. */
  thumb: Bar | null;
}

let saved: Saved[] = (() => {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter(isSavedSong) : [];
  } catch {
    return [];
  }
})();
let listed: Listed[] | null = null;
const listeners = new Set<() => void>();

const change = (next: Saved[]) => {
  saved = next;
  listed = null;
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Full or blocked: the songs stay for this visit only.
  }
  for (const fn of [...listeners]) fn();
};

export const songs = {
  list(): Listed[] {
    listed ??= saved.flatMap((s) => {
      const p = parseSong(s.text);
      return p.ok ? [{ ...s, song: p.song, bars: p.bars, seconds: duration(p.song), thumb: firstBar(p.song) }] : [];
    });
    return listed;
  },
  /** Add a song from text. Returns what was wrong, or the new song's id and what in it can't all be played. */
  add(text: string): { ok: true; id: string; warnings: string[] } | { ok: false; errors: string[] } {
    if (text.length > MAX_SONG_CHARS) return { ok: false, errors: [t('That file is too big to be a song.')] };
    if (saved.length >= MAX_SONGS) return { ok: false, errors: [t('You can keep up to {n} songs. Delete one first.', { n: MAX_SONGS })] };
    if (saved.reduce((n, s) => n + s.text.length, text.length) > MAX_SONGS_CHARS) return { ok: false, errors: [t('Your songs have used up their space. Delete one first.')] };
    const p = parseSong(text);
    if (!p.ok) return p;
    const id = crypto.randomUUID();
    change([...saved, { id, text }]);
    return { ok: true, id, warnings: p.warnings };
  },
  /** Gives a song a new name, keeping the rest of its file as it was written. */
  rename(id: string, title: string) {
    const clean = title.trim().slice(0, 80);
    const at = saved.findIndex((s) => s.id === id);
    if (!clean || at < 0) return;
    const text = saved[at]!.text;
    // The song's own "title" is the first one outside a string; a name with a quote in it is escaped, so it can't match.
    let next = text.replace(/(?<!\\)"title"(\s*:\s*)"(?:[^"\\]|\\.)*"/, (_, colon: string) => `"title"${colon}${JSON.stringify(clean)}`);
    const p = parseSong(next);
    if (!p.ok || p.song.title !== clean) next = JSON.stringify({ ...JSON.parse(text), title: clean }, null, 2);
    if (!parseSong(next).ok) return;
    change(saved.map((s, i) => (i === at ? { ...s, text: next } : s)));
  },
  /** Puts a song at another place in the list. */
  move(id: string, to: number) {
    const from = saved.findIndex((s) => s.id === id);
    if (from < 0 || to === from) return;
    const next = saved.filter((s) => s.id !== id);
    next.splice(Math.max(0, Math.min(next.length, to)), 0, saved[from]!);
    change(next);
  },
  /** Deletes a song, and its record with it. */
  remove(id: string) {
    change(saved.filter((s) => s.id !== id));
    store.progress((p) => forgetSong(p, id));
  },
  /** What is saved, for syncing. */
  saved: (): readonly Saved[] => saved,
  /** The account's songs replace this device's. */
  replace(next: readonly Saved[]) {
    change(fitSongs(next.filter(isSavedSong)).map(({ id, text }) => ({ id, text })));
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

export function useSongs(): Listed[] {
  const [, tick] = useState(0);
  useEffect(() => {
    const fn = () => tick((n) => n + 1);
    listeners.add(fn);
    return () => void listeners.delete(fn);
  }, []);
  return songs.list();
}
