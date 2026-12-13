import { type Note, PPQ } from './music.ts';

/** One written symbol: a chord, or a rest when it holds no notes. */
export interface Symbol {
  tick: number;
  /** Length in ticks. */
  length: number;
  duration: 'w' | 'q' | '8' | '16';
  dotted: boolean;
  notes: Note[];
}

export interface BeatGroup {
  triplet: boolean;
  /** Runs of symbols (first, past-the-end) bracketed as triplets inside a longer group, such as sixteenth triplets within one eighth of 6/8. */
  runs?: [number, number][];
  symbols: Symbol[];
}

const WRITTEN: Record<number, [Symbol['duration'], boolean]> = {
  18: ['q', true],
  12: ['q', false],
  9: ['8', true],
  6: ['8', false],
  3: ['16', false],
};
const TRIPLET_WRITTEN: Record<number, Symbol['duration']> = { 12: 'q', 8: 'q', 4: '8' };

const FOUR_FOUR = [PPQ, PPQ, PPQ, PPQ];

/** Spell one bar as groups of notes and rests. `groups` is how the bar is divided, in ticks (four quarters by default). */
export function spellBar(notes: Note[], bar: number, groups: number[] = FOUR_FOUR): BeatGroup[] {
  const len = groups.reduce((a, b) => a + b, 0);
  const inBar = notes.filter((n) => Math.floor(n.tick / len) === bar);
  if (!inBar.length) {
    return [{ triplet: false, symbols: [{ tick: bar * len, length: len, duration: 'w', dotted: false, notes: [] }] }];
  }
  let at = bar * len;
  return groups.map((size) => {
    const group = spellBeat(inBar, at, size);
    at += size;
    return group;
  });
}

export function spellBeat(notes: Note[], start: number, size = PPQ): BeatGroup {
  const inBeat = notes.filter((n) => n.tick >= start && n.tick < start + size);
  const onsets = [...new Set(inBeat.map((n) => n.tick - start))].sort((a, b) => a - b);
  if (size !== PPQ && size % 6 === 0 && onsets.some((o) => o % 3 !== 0)) return spellCompound(inBeat, start, size, onsets);
  const triplet = size === PPQ && onsets.some((o) => o === 4 || o === 8);
  const edges = onsets[0] === 0 ? onsets : [0, ...onsets];
  const symbols = edges.map((from, i): Symbol => {
    const length = (edges[i + 1] ?? size) - from;
    const written = triplet ? ([TRIPLET_WRITTEN[length], false] as const) : WRITTEN[length];
    if (!written?.[0]) throw new Error(`cannot write a note ${length} ticks long`);
    return {
      tick: start + from,
      length,
      duration: written[0],
      dotted: written[1],
      notes: inBeat.filter((n) => n.tick === start + from),
    };
  });
  return { triplet, symbols };
}

const CELL_WRITTEN: Record<number, Symbol['duration']> = { 2: '16', 4: '8' };

/** A group of eighths in which some eighth holds sixteenth triplets: those eighths are written as bracketed cells, the rest as plain eighths. */
function spellCompound(inBeat: Note[], start: number, size: number, onsets: number[]): BeatGroup {
  const cells = Array.from({ length: size / 6 }, (_, c) => onsets.some((o) => Math.floor(o / 6) === c && o % 3 !== 0));
  const edges = [...new Set([0, ...onsets, ...cells.flatMap((on, c) => (on ? [c * 6, c * 6 + 6].filter((e) => e < size) : []))])].sort((a, b) => a - b);
  const runs: [number, number][] = [];
  const symbols = edges.map((from, i): Symbol => {
    const length = (edges[i + 1] ?? size) - from;
    const inCell = cells[Math.floor(from / 6)]!;
    const written = inCell ? ([CELL_WRITTEN[length], false] as const) : WRITTEN[length];
    if (!written?.[0]) throw new Error(`cannot write a note ${length} ticks long`);
    if (inCell) {
      const last = runs.at(-1);
      if (last && Math.floor(edges[last[1] - 1]! / 6) === Math.floor(from / 6)) last[1] = i + 1;
      else runs.push([i, i + 1]);
    }
    return { tick: start + from, length, duration: written[0], dotted: written[1], notes: inBeat.filter((n) => n.tick === start + from) };
  });
  return { triplet: false, runs, symbols };
}
