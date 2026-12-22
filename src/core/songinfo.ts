import { type Bar, barLen, PPQ } from './music.ts';
import { quarterBpm, type Song } from './song.ts';

/** What can be worked out from a song without storing anything: how long it lasts, what its parts span, which bar shows it best. */

/** Each bar in the order it is played, with its section, without copying the bars. */
function* barsInOrder(song: Song): Generator<{ bar: Bar; section: number }> {
  for (let section = 0; section < song.sections.length; section++) {
    const s = song.sections[section]!;
    for (let round = 0; round < s.repeat; round++) for (const bar of s.bars) yield { bar, section };
  }
}

const barSeconds = (song: Song, bar: Bar, tempoPct: number) => ((barLen(bar) / PPQ) * 60) / (((bar.bpm ?? quarterBpm(song)) * tempoPct) / 100);

/** How long the song lasts with every repeat, in seconds, at a share of its written tempo (100 is as written). */
export function duration(song: Song, tempoPct = 100): number {
  let total = 0;
  for (const { bar } of barsInOrder(song)) total += barSeconds(song, bar, tempoPct);
  return total;
}

/** A setlist's running time: every song, and the bar each song counts itself in with, at that song's tempo. */
export function setlistDuration(list: readonly Song[], tempoPct = 100): number {
  let total = 0;
  for (const song of list) {
    const first = barsInOrder(song).next().value;
    total += duration(song, tempoPct) + (first ? barSeconds(song, first.bar, tempoPct) : 0);
  }
  return total;
}

/** "0:17", "1:10", or "1:02:05" for something over an hour. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** The first and last bar each section takes in the order played, counted from 0. A section that is never played is [-1, -1]. */
export function sectionSpans(song: Song): [number, number][] {
  const spans = song.sections.map((): [number, number] => [-1, -1]);
  let i = 0;
  for (const { section } of barsInOrder(song)) {
    const span = spans[section]!;
    if (span[0] < 0) span[0] = i;
    span[1] = i++;
  }
  return spans;
}

const shape = (bar: Bar) => bar.notes.map((n) => `${n.tick}${n.inst}${n.dyn}`).join(' ');

/**
 * The bar that shows what a song sounds like: the first one, unless it is empty or a pickup shorter than the song's
 * bar, in which case the bar played most often.
 */
export function firstBar(song: Song): Bar | null {
  const all = [...barsInOrder(song)].map((b) => b.bar);
  const first = all[0];
  if (!first) return null;
  if (first.notes.length > 0 && barLen(first) >= song.time.len) return first;
  const counts = new Map<string, { bar: Bar; n: number }>();
  for (const bar of all) {
    if (!bar.notes.length) continue;
    const key = shape(bar);
    const seen = counts.get(key);
    if (seen) seen.n++;
    else counts.set(key, { bar, n: 1 });
  }
  let best: { bar: Bar; n: number } | null = null;
  for (const c of counts.values()) if (!best || c.n > best.n) best = c;
  return best?.bar ?? first;
}
