import { type Played, type Song, tempoRange } from '../core/song.ts';

/** What the song players share. */

/** What a song row carries when it is dragged onto a setlist: the song's id. */
export const SONG_DRAG = 'application/x-touchdrummer-song';

/** After a run ends, pad hits are ignored for a moment, so the last notes don't start the next run. */
export const PAD_GUARD_MS = 1500;

/** The speed control, as a share of the tempos the song is written at. */
export const MIN_SPEED = 25;
export const MAX_SPEED = 200;

/** "120 BPM", or "120–220 BPM" for a song whose tempo changes, counted in the song's own beat. */
export function tempoText(song: Song, speed = 100): string {
  const [lo, hi] = tempoRange(song).map((n) => Math.round((n * speed) / 100));
  return lo === hi ? `${lo} BPM` : `${lo}–${hi} BPM`;
}

/** The first bar of each part, with its name, for the staff. */
export function partLabels(song: Song, order: Played[]): Record<number, string> {
  const out: Record<number, string> = {};
  order.forEach((p, i) => {
    const s = song.sections[p.section]!;
    if (i === 0 || order[i - 1]!.section !== p.section || order[i - 1]!.round !== p.round) out[i] = p.round ? `${s.name} (${p.round + 1}/${s.repeat})` : s.name;
  });
  return out;
}
