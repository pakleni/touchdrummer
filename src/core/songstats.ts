import type { Progress } from './progress.ts';

/**
 * How each song has gone, kept in progress so it syncs with the rest. It is the song's own record only: songs never
 * change lessons, skills, the streak or the accuracy on Stats. Keyed by the song's id, so renaming a song keeps it.
 */
export interface SongStat {
  plays: number;
  /** When it was last played, in ms. */
  last: number;
  /** The best accuracy of a run of the whole song, 0 to 1, and the tempo (as a share of the written one, in %) it was reached at. */
  best: number;
  bestAt: number;
  /** The accuracy of the latest run, 0 to 1. */
  lastAcc?: number;
  /** Seconds practised on the song, over every run. */
  seconds?: number;
  /** The best share of clean bars each section has had, by section index, 0 to 1. Null for a section not played yet. */
  sections?: (number | null)[];
  /** The accuracy of the latest runs, oldest first, as whole percentages. */
  runs?: number[];
}

/** How many runs the chart keeps, and how many songs can have a record (more than can be kept, for songs deleted elsewhere). */
export const MAX_RUNS = 12;
export const MAX_SONG_STATS = 60;
const MAX_SECTIONS = 200;

/** A run of a song as it is recorded. */
export interface SongRun {
  accuracy: number;
  seconds: number;
  /** The tempo, as a share of the written one, in %. */
  tempoPct: number;
  /** The whole song, start to end, once: only such a run can set the best. */
  full: boolean;
  /** For each section the run covered, how many of its bars were judged and how many were clean. */
  sections: Record<number, { plays: number; clean: number }>;
  at?: number;
}

/** A song counts as mastered once it has been played 95% accurate at its written tempo or faster. */
export const isMastered = (s: SongStat | undefined): boolean => !!s && s.plays > 0 && s.best >= 0.95 && s.bestAt >= 100;

const unit = (v: number) => Math.max(0, Math.min(1, v));

/** Add a run to a song's record. */
export function recordSongRun(p: Progress, id: string, run: SongRun): Progress {
  const was = p.songs?.[id];
  const accuracy = unit(run.accuracy);
  const better = run.full && (!was || was.plays === 0 || accuracy > was.best || (accuracy === was.best && run.tempoPct > was.bestAt));
  const sections = [...(was?.sections ?? [])];
  for (const [k, { plays, clean }] of Object.entries(run.sections)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || i >= MAX_SECTIONS || plays <= 0) continue;
    while (sections.length <= i) sections.push(null);
    sections[i] = Math.max(sections[i] ?? 0, unit(clean / plays));
  }
  const next: SongStat = {
    plays: (was?.plays ?? 0) + 1,
    last: run.at ?? Date.now(),
    best: better ? accuracy : (was?.best ?? 0),
    bestAt: better ? run.tempoPct : (was?.bestAt ?? 0),
    lastAcc: accuracy,
    seconds: Math.round((was?.seconds ?? 0) + Math.max(0, run.seconds)),
    ...(sections.length ? { sections } : {}),
    runs: [...(was?.runs ?? []), Math.round(accuracy * 100)].slice(-MAX_RUNS),
  };
  return { ...p, songs: { ...p.songs, [id]: next } };
}

/** Whether a song has a best yet: a whole run of it has been played. */
export const hasBest = (s: SongStat | undefined): boolean => !!s && s.bestAt > 0;

/** Forget a deleted song's record. */
export function forgetSong(p: Progress, id: string): Progress {
  if (!p.songs || !(id in p.songs)) return p;
  const { [id]: _gone, ...rest } = p.songs;
  return { ...p, songs: rest };
}

const finite = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null);

/**
 * The song records as they can be trusted from a save or the server: only well-formed entries, numbers in range,
 * and no more than the limit, the most recently played kept. Undefined when there are none, so that people who
 * never play songs have the same progress as before.
 */
export function cleanSongStats(value: unknown): Record<string, SongStat> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const out: [string, SongStat][] = [];
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!id || id.length > 64 || !raw || typeof raw !== 'object') continue;
    const s = raw as Record<string, unknown>;
    const plays = finite(s.plays, 0, 1e6);
    const last = finite(s.last, 0, 8.64e15);
    if (plays === null || last === null) continue;
    const stat: SongStat = { plays: Math.floor(plays), last, best: finite(s.best, 0, 1) ?? 0, bestAt: finite(s.bestAt, 0, 1000) ?? 0 };
    const lastAcc = finite(s.lastAcc, 0, 1);
    if (lastAcc !== null) stat.lastAcc = lastAcc;
    const seconds = finite(s.seconds, 0, 1e9);
    if (seconds !== null) stat.seconds = Math.round(seconds);
    if (Array.isArray(s.sections)) stat.sections = s.sections.slice(0, MAX_SECTIONS).map((v) => finite(v, 0, 1));
    if (Array.isArray(s.runs)) stat.runs = s.runs.map((v) => finite(v, 0, 100)).filter((n) => n !== null).map(Math.round).slice(-MAX_RUNS);
    out.push([id, stat]);
  }
  if (!out.length) return undefined;
  return Object.fromEntries(out.sort((a, b) => b[1].last - a[1].last).slice(0, MAX_SONG_STATS));
}
