import { useEffect, useState } from 'preact/hooks';
import { fitSetlists, MAX_SETLIST_NAME, MAX_SETLIST_SONGS, MAX_SETLISTS, type SavedSetlist } from './core/sync.ts';

/** Setlists: songs to play back to back, kept like the songs themselves and synced with them. */
const KEY = 'touchdrummer-setlists';

let saved: SavedSetlist[] = (() => {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? fitSetlists(list) : [];
  } catch {
    return [];
  }
})();
const listeners = new Set<() => void>();

const change = (next: SavedSetlist[]) => {
  saved = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Full or blocked: the setlists stay for this visit only.
  }
  for (const fn of [...listeners]) fn();
};

const edit = (id: string, fn: (s: SavedSetlist) => SavedSetlist) => change(saved.map((s) => (s.id === id ? fn(s) : s)));

export const setlists = {
  list: (): readonly SavedSetlist[] => saved,
  /** A new, empty setlist. Null when there are already as many as can be kept. */
  add(name: string): string | null {
    if (saved.length >= MAX_SETLISTS) return null;
    const id = crypto.randomUUID();
    change([...saved, { id, name: name.trim().slice(0, MAX_SETLIST_NAME) || 'Setlist', songs: [] }]);
    return id;
  },
  rename(id: string, name: string) {
    const clean = name.trim().slice(0, MAX_SETLIST_NAME);
    if (clean) edit(id, (s) => ({ ...s, name: clean }));
  },
  remove(id: string) {
    change(saved.filter((s) => s.id !== id));
  },
  /** Adds a song at the end. The same song can be in a list more than once. */
  push(id: string, song: string) {
    edit(id, (s) => (s.songs.length >= MAX_SETLIST_SONGS ? s : { ...s, songs: [...s.songs, song] }));
  },
  /** Takes out the song at a place in the list. */
  drop(id: string, at: number) {
    edit(id, (s) => ({ ...s, songs: s.songs.filter((_, i) => i !== at) }));
  },
  /** Moves the song at `from` to place `to`, the others closing up around it. */
  move(id: string, from: number, to: number) {
    edit(id, (s) => {
      if (from === to || from < 0 || from >= s.songs.length || to < 0 || to >= s.songs.length) return s;
      const songs = [...s.songs];
      songs.splice(to, 0, songs.splice(from, 1)[0]!);
      return { ...s, songs };
    });
  },
  /** What happens after the last song. Stop is the default and isn't stored. */
  setEnd(id: string, end: 'stop' | 'loop') {
    edit(id, ({ end: _was, ...s }) => (end === 'loop' ? { ...s, end } : s));
  },
  /** The account's setlists replace this device's. */
  replace(next: readonly unknown[]) {
    change(fitSetlists(next));
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

export function useSetlists(): readonly SavedSetlist[] {
  const [, tick] = useState(0);
  useEffect(() => setlists.subscribe(() => tick((n) => n + 1)), []);
  return saved;
}
