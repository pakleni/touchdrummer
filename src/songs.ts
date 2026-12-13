import { useEffect, useState } from 'preact/hooks';
import { parseSong, type Song } from './core/song.ts';

/** Demo: songs live on this device only, apart from progress. They are kept as the text that was imported. */
const KEY = 'touchdrummer-songs';

export interface Saved {
  id: string;
  text: string;
}
export interface Listed extends Saved {
  song: Song;
  bars: number;
}

let saved: Saved[] = (() => {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((s) => typeof s?.id === 'string' && typeof s?.text === 'string') : [];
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
      return p.ok ? [{ ...s, song: p.song, bars: p.bars }] : [];
    });
    return listed;
  },
  /** Add a song from text. Returns what was wrong, or the new song's id. */
  add(text: string): { ok: true; id: string } | { ok: false; errors: string[] } {
    const p = parseSong(text);
    if (!p.ok) return p;
    const id = crypto.randomUUID();
    change([...saved, { id, text }]);
    return { ok: true, id };
  },
  remove(id: string) {
    change(saved.filter((s) => s.id !== id));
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
