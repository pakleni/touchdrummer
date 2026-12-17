import { EIGHTH, type Note, PPQ, SIXTEENTH, SIXTEENTH_TRIPLET, THIRTYSECOND, TRIPLET } from './music.ts';

/** One written symbol: a chord, or a rest when it holds no notes. */
export interface Symbol {
  tick: number;
  /** Length in ticks. */
  length: number;
  duration: 'w' | 'q' | '8' | '16' | '32';
  dotted: boolean;
  notes: Note[];
}

export interface BeatGroup {
  triplet: boolean;
  /** Runs of symbols (first, past-the-end) bracketed as triplets inside a longer group, such as sixteenth triplets within one eighth of 6/8. */
  runs?: [number, number][];
  symbols: Symbol[];
}

/** What a note of each length is written as, and whether it is dotted. */
const WRITTEN: Record<number, [Symbol['duration'], boolean]> = {
  [PPQ * 1.5]: ['q', true],
  [PPQ]: ['q', false],
  [EIGHTH * 1.5]: ['8', true],
  [EIGHTH]: ['8', false],
  [SIXTEENTH * 1.5]: ['16', true],
  [SIXTEENTH]: ['16', false],
  [THIRTYSECOND]: ['32', false],
};
const LENGTHS = Object.keys(WRITTEN).map(Number).sort((a, b) => b - a);

/**
 * A gap no single note value spans, such as a 32nd and then nothing to the beat: at each place the longest value that
 * fits and starts on its own grid (a dotted value on that of the note it lengthens), then rests. `from` is where the
 * gap starts in its group, so a 32nd on the "a" is a 32nd and an eighth rest, not an eighth and a 32nd rest.
 */
function pieces(from: number, length: number): [number, Symbol['duration'], boolean][] {
  const one = WRITTEN[length];
  if (one) return [[length, ...one]];
  const out: [number, Symbol['duration'], boolean][] = [];
  for (let at = from, left = length; left > 0; ) {
    const k = LENGTHS.find((n) => n <= left && at % (WRITTEN[n]![1] ? n / 3 : n) === 0);
    if (k === undefined) throw new Error(`cannot write a note ${length} ticks long`);
    out.push([k, ...WRITTEN[k]!]);
    at += k;
    left -= k;
  }
  return out;
}
const TRIPLET_WRITTEN: Record<number, Symbol['duration']> = { [PPQ]: 'q', [2 * TRIPLET]: 'q', [TRIPLET]: '8' };

const FOUR_FOUR = [PPQ, PPQ, PPQ, PPQ];

/**
 * Spell one bar as groups of notes and rests. `groups` is how the bar is divided, in ticks (four quarters by default).
 * `strict` refuses a note that needs rests after it to fill its place, which is how the grids a lane can use are found.
 */
export function spellBar(notes: Note[], bar: number, groups: number[] = FOUR_FOUR, strict = false): BeatGroup[] {
  const len = groups.reduce((a, b) => a + b, 0);
  const inBar = notes.filter((n) => Math.floor(n.tick / len) === bar);
  if (!inBar.length) {
    return [{ triplet: false, symbols: [{ tick: bar * len, length: len, duration: 'w', dotted: false, notes: [] }] }];
  }
  let at = bar * len;
  return groups.map((size) => {
    const group = spellBeat(inBar, at, size, strict);
    at += size;
    return group;
  });
}

export function spellBeat(notes: Note[], start: number, size = PPQ, strict = false): BeatGroup {
  const inBeat = notes.filter((n) => n.tick >= start && n.tick < start + size);
  const onsets = [...new Set(inBeat.map((n) => n.tick - start))].sort((a, b) => a - b);
  // Sixteenth triplets: each eighth that holds them is written as a bracketed three.
  const sixtuplets = onsets.some((o) => o % SIXTEENTH !== 0 && o % SIXTEENTH_TRIPLET === 0);
  const triplet = size === PPQ && onsets.some((o) => o === TRIPLET || o === 2 * TRIPLET) && onsets.every((o) => o % TRIPLET === 0);
  if (size % EIGHTH === 0 && sixtuplets && !triplet) return spellCompound(inBeat, start, size, onsets);
  const edges = onsets[0] === 0 ? onsets : [0, ...onsets];
  const symbols = edges.flatMap((from, i): Symbol[] => {
    const length = (edges[i + 1] ?? size) - from;
    const notes = inBeat.filter((n) => n.tick === start + from);
    if (triplet) {
      const written = TRIPLET_WRITTEN[length];
      if (!written) throw new Error(`cannot write a note ${length} ticks long`);
      return [{ tick: start + from, length, duration: written, dotted: false, notes }];
    }
    // A note and the rests after it, when no one value is that long.
    let at = start + from;
    const parts = pieces(from, length);
    if (strict && notes.length && parts.length > 1) throw new Error(`cannot write a note ${length} ticks long`);
    return parts.map(([len, duration, dotted], k) => {
      const symbol = { tick: at, length: len, duration, dotted, notes: k ? [] : notes };
      at += len;
      return symbol;
    });
  });
  return { triplet, symbols };
}

/** Inside an eighth of sixteenth triplets: one third of it is a sixteenth, two thirds an eighth. */
const CELL_WRITTEN: Record<number, Symbol['duration']> = { [EIGHTH / 3]: '16', [(2 * EIGHTH) / 3]: '8' };

/** A group of eighths in which some eighth holds sixteenth triplets: those eighths are written as bracketed cells, the rest as plain eighths. */
function spellCompound(inBeat: Note[], start: number, size: number, onsets: number[]): BeatGroup {
  const cells = Array.from({ length: size / EIGHTH }, (_, c) => onsets.some((o) => Math.floor(o / EIGHTH) === c && o % SIXTEENTH !== 0 && o % SIXTEENTH_TRIPLET === 0));
  const edges = [...new Set([0, ...onsets, ...cells.flatMap((on, c) => (on ? [c * EIGHTH, (c + 1) * EIGHTH].filter((e) => e < size) : []))])].sort((a, b) => a - b);
  const runs: [number, number][] = [];
  const symbols = edges.map((from, i): Symbol => {
    const length = (edges[i + 1] ?? size) - from;
    const inCell = cells[Math.floor(from / EIGHTH)]!;
    const written = inCell ? ([CELL_WRITTEN[length], false] as const) : WRITTEN[length];
    if (!written?.[0]) throw new Error(`cannot write a note ${length} ticks long`);
    if (inCell) {
      const last = runs.at(-1);
      if (last && Math.floor(edges[last[1] - 1]! / EIGHTH) === Math.floor(from / EIGHTH)) last[1] = i + 1;
      else runs.push([i, i + 1]);
    }
    return { tick: start + from, length, duration: written[0], dotted: written[1], notes: inBeat.filter((n) => n.tick === start + from) };
  });
  return { triplet: false, runs, symbols };
}
