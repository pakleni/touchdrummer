import { barLen, barMs, type Bar, type Instrument, type Note, PPQ, tickToMs } from './music.ts';

export interface Hit {
  inst: Instrument;
  /** Milliseconds from the start of the bar, already latency-corrected. */
  time: number;
  velocity: number;
  /** Lets the caller tell which hits were used. */
  id?: number;
}

export interface GradeOptions {
  /** A stroke this close to the click counts as accurate. */
  toleranceMs: number;
  ghostMax: number;
  accentMin: number;
  /** Judge open and closed hi-hat as the same pad. */
  mergeHats: boolean;
}

export const DEFAULT_GRADE: GradeOptions = { toleranceMs: 50, ghostMax: 60, accentMin: 95, mergeHats: false };

/** A stroke the bar asks for. Grace notes are strokes of their own. */
export interface Expected {
  note: Note;
  grace: boolean;
  /** The pad it is played on: the note's, or for a grace note in a rudiment, the other hand's. */
  inst: Instrument;
  /** When it should sound, ms from the start of the bar. */
  time: number;
  els: string[];
}

/** 'good' is within the tolerance, 'off' is a hit but too early or late. */
export type Grade = 'good' | 'off' | 'miss' | 'wrong' | 'pending';

export interface Result {
  exp: Expected;
  grade: Grade;
  /** Positive means late. */
  offset?: number;
  hit?: Hit;
  /** For a 'wrong' stroke, the hit on another pad that stood in for it. */
  stray?: Hit;
  accurate: boolean;
  dynamicOk?: boolean;
}

/** How far before the main stroke each grace note sits. */
export const GRACE_GAP_MS = 35;
const MIN_WINDOW_MS = 60;
const MAX_WINDOW_MS = 120;
const WRONG_PAD_MS = 60;

export function expand(bar: Bar, bpm: number): Expected[] {
  const out: Expected[] = [];
  for (const note of bar.notes) {
    const time = tickToMs(note.tick, bpm);
    for (let g = 1; g <= (note.grace ?? 0); g++) {
      out.push({ note, grace: true, inst: note.graceInst ?? note.inst, time: time - (note.grace! - g + 1) * GRACE_GAP_MS, els: ['grace'] });
    }
    out.push({ note, grace: false, inst: note.inst, time, els: note.els });
  }
  return out.sort((a, b) => a.time - b.time);
}

/**
 * Order-preserving assignment of hits to expected strokes: first maximise the
 * number of matches, then minimise the total error. A hit may match a stroke only
 * if it lies between `lo[i]` and `hi[i]` of it. Returns the hit index per stroke, or -1.
 */
export function align(expected: number[], actual: number[], lo: number[], hi: number[]): number[] {
  const n = expected.length;
  const m = actual.length;
  const BIG = 1e7;
  const best: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const gain = (i: number, j: number) => {
    const d = actual[j]! - expected[i]!;
    return d >= -lo[i]! && d <= hi[i]! ? BIG - Math.abs(d) : -Infinity;
  };
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      best[i]![j] = Math.max(best[i - 1]![j]!, best[i]![j - 1]!, best[i - 1]![j - 1]! + gain(i - 1, j - 1));
    }
  }
  const out = new Array<number>(n).fill(-1);
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    if (best[i]![j] === best[i - 1]![j]) i--;
    else if (best[i]![j] === best[i]![j - 1]) j--;
    else {
      out[i - 1] = j - 1;
      i--;
      j--;
    }
  }
  return out;
}

/** Window around a stroke: tighter when its neighbours on the same pad are close. */
function windows(times: number[]): number {
  let gap = Infinity;
  for (let i = 1; i < times.length; i++) gap = Math.min(gap, times[i]! - times[i - 1]!);
  return Math.max(MIN_WINDOW_MS, Math.min(MAX_WINDOW_MS, gap * 0.75));
}

/** The hits a graded bar has used: those that matched a stroke, and those that stood in for a missed one on another pad. */
export const usedHitIds = (results: Result[]): number[] =>
  results.flatMap((r) => [r.hit?.id, r.stray?.id]).filter((id): id is number => id !== undefined);

export interface BarGrade {
  results: Result[];
  /** Hits in this bar that no stroke asked for. */
  extras: Hit[];
  /** True when every stroke was hit and nothing extra was played. */
  passed: boolean;
  /** False while some strokes can still be played. */
  complete: boolean;
}

/**
 * Grade one attempt at a bar. `now` is the time, in ms from the start of the bar,
 * up to which the player has had a chance to play; later strokes stay pending.
 * A stroke may be hit up to the end of the bar, but no later. A hit inside the bar that no
 * stroke asked for is an extra, and fails the bar too. The hi-hat foot is let off in bars
 * that don't write it, since many players keep time with it anyway. An optional stroke that is
 * missed is left out of the results, so it is neither a miss nor a stroke.
 */
export function gradeBar(bar: Bar, hits: Hit[], bpm: number, o: GradeOptions = DEFAULT_GRADE, now = Infinity): BarGrade {
  const end = barMs(bpm, barLen(bar));
  const pad = (i: Instrument): Instrument => (o.mergeHats && i === 'openhat' ? 'hihat' : i);
  const expected = expand(bar, bpm);
  let results: Result[] = expected.map((exp) => ({ exp, grade: 'miss', accurate: false }));
  const sorted = [...hits].sort((a, b) => a.time - b.time);
  const used = new Set<Hit>();
  const late = new Map<Result, number>();

  for (const inst of new Set(expected.map((e) => pad(e.inst)))) {
    const mine = results.filter((r) => pad(r.exp.inst) === inst);
    const played = sorted.filter((h) => pad(h.inst) === inst);
    const times = mine.map((r) => r.exp.time);
    const window = windows(times);
    const lo = mine.map(() => window);
    const hi = mine.map((r) => Math.max(0, Math.min(window, end - r.exp.time)));
    mine.forEach((r, i) => late.set(r, hi[i]!));
    align(times, played.map((h) => h.time), lo, hi).forEach((j, i) => {
      if (j < 0) return;
      const r = mine[i]!;
      const hit = played[j]!;
      used.add(hit);
      r.hit = hit;
      r.offset = hit.time - r.exp.time;
      r.dynamicOk =
        r.exp.grace || r.exp.note.dyn === 'normal'
          ? undefined
          : r.exp.note.dyn === 'ghost'
            ? hit.velocity <= o.ghostMax
            : hit.velocity >= o.accentMin;
      r.accurate = (r.exp.grace || Math.abs(r.offset) <= o.toleranceMs) && r.dynamicOk !== false;
      r.grade = r.accurate || r.exp.grace ? 'good' : 'off';
      if (r.exp.grace) r.offset = undefined;
    });
  }

  const skipped = new Set<Result>();
  for (const r of results) {
    if (r.hit) continue;
    if (r.exp.time + (late.get(r) ?? 0) > now) {
      r.grade = 'pending';
      continue;
    }
    // A stroke no one could play with the rest of the bar counts only when it is played.
    if (r.exp.note.optional) {
      skipped.add(r);
      continue;
    }
    // A stray hit right on a missed stroke is one mistake, not two.
    const stray = sorted.find((h) => !used.has(h) && Math.abs(h.time - r.exp.time) <= WRONG_PAD_MS);
    if (stray) {
      used.add(stray);
      r.stray = stray;
      r.grade = 'wrong';
    }
  }

  const pedalWritten = expected.some((e) => e.note.inst === 'pedal');
  // Each hit belongs to the bar it falls in, so one extra is never counted twice. Just before
  // the barline it is most likely the next bar's first stroke played early, so it is left to that bar,
  // which counts it as an extra, if it matches none of its strokes, from that far before its start.
  const extras = sorted.filter(
    (h) => !used.has(h) && h.time >= -MAX_WINDOW_MS && h.time < end - MAX_WINDOW_MS && h.time <= now && (pedalWritten || h.inst !== 'pedal') && !bounce(expected, h, pad),
  );
  const pending = results.some((r) => r.grade === 'pending');
  if (skipped.size) results = results.filter((r) => !skipped.has(r));
  return {
    results,
    extras,
    passed: !pending && !extras.length && results.every((r) => r.grade === 'good' || r.grade === 'off'),
    complete: !pending,
  };
}

/**
 * A hit that is one of a buzz stroke's bounces: on the pad of a buzz stroke, after it and before the next stroke on that
 * pad. Before a pad's first stroke, it is the bounces of the bar before, when the bar ends on a buzz on that pad.
 */
function bounce(expected: Expected[], h: Hit, pad: (i: Instrument) => Instrument): boolean {
  const mine = expected.filter((e) => !e.grace && pad(e.inst) === pad(h.inst));
  const before = mine.findLast((e) => e.time <= h.time) ?? mine.at(-1);
  return before?.note.buzz === true;
}

export interface Tally {
  n: number;
  ok: number;
  /** Sum of signed offsets, of their squares, and how many there were. */
  off: number;
  sq: number;
  m: number;
  /** Bars the element was in, and how many of them it had a mistake in. */
  bars: number;
  errBars: number;
  /** The same by beat, which is what mastery goes by: one slip doesn't write off a whole busy bar. */
  beats: number;
  errBeats: number;
}

export const emptyTally = (): Tally => ({ n: 0, ok: 0, off: 0, sq: 0, m: 0, bars: 0, errBars: 0, beats: 0, errBeats: 0 });

/** A stroke that counts against its element: missed, on the wrong pad, or at the wrong strength. */
export const isError = (r: Result): boolean => r.grade === 'miss' || r.grade === 'wrong' || r.dynamicOk === false;

/** Add one graded bar to per-element tallies. Grace notes aren't timed; a flam is timed on its main stroke. */
export function tally(results: Result[], into: Record<string, Tally> = {}): Record<string, Tally> {
  // Per element in this bar: the beats it was in, and those it had a mistake in.
  const inBar = new Map<string, { beats: Set<number>; wrong: Set<number> }>();
  for (const r of results) {
    if (r.grade === 'pending') continue;
    for (const el of r.exp.els) {
      const t = (into[el] ??= emptyTally());
      const seen = inBar.get(el) ?? { beats: new Set<number>(), wrong: new Set<number>() };
      inBar.set(el, seen);
      const beat = Math.floor(r.exp.note.tick / PPQ);
      seen.beats.add(beat);
      if (isError(r)) seen.wrong.add(beat);
      t.n++;
      if (r.accurate) t.ok++;
      if (r.offset !== undefined) {
        t.off += r.offset;
        t.sq += r.offset * r.offset;
        t.m++;
      }
    }
  }
  for (const [el, { beats, wrong }] of inBar) {
    const t = into[el]!;
    t.bars++;
    t.beats += beats.size;
    t.errBeats += wrong.size;
    if (wrong.size) t.errBars++;
  }
  return into;
}

/**
 * One written stroke as it was played: where in the bar (at TAKE_PPQ ticks a quarter), pad, skills, how late in ms (null if not hit) and velocity.
 * A stroke written as a ghost note or accent has 'ghost' or 'accent' among its skills.
 * Then a mark for a grace note, a miss that hit another pad, or a ghost or accent at the wrong strength,
 * and for the wrong pad what was hit instead: pad, how late in ms and velocity.
 */
/** Recordings count a stroke's place in the bar at 12 ticks a quarter, as they always have, whatever the app's own grid. */
export const TAKE_PPQ = 12;

export type StrokeTake = [
  number,
  Instrument,
  string[],
  number | null,
  number | null,
  ('grace' | 'wrong' | 'strength')?,
  [Instrument, number, number]?,
];

/** Why a bar is in its lesson. */
export interface BarPick {
  /** The skill the planner was after, which a written bar may share with others. */
  target?: string;
  why: 'written' | 'generated' | 'repeat';
  /** No bar could be made of what the lesson wanted to stick to, so the rule was widened. */
  fallback?: boolean;
}

/**
 * A hit as it arrived, before any grading: ms from the start of the first bar as heard (the timing correction
 * not taken off), the MIDI note (null from the keyboard), the pad (null if none is assigned) and the velocity.
 * The last entry says why a hit was left out before grading, if it was: too soft, or a double trigger.
 */
export type RawHit = [number, number | null, Instrument | null, number, ('quiet' | 'double')?];

/** A bar as it was played, kept so that other ways of judging can be tried on real playing later. */
export interface BarTake extends Partial<BarPick> {
  /** The bar it was: a written bar's id, or 'gen-…' for a generated one. */
  source?: string;
  strokes: StrokeTake[];
  /** Hits no stroke asked for: ms from the start of the bar, pad and velocity. */
  extras?: [number, Instrument, number][];
}

/** Everything kept of a lesson besides its summary. */
export interface Recording {
  take: BarTake[];
  raw?: RawHit[];
}

export function takeBar({ source }: Bar, { results, extras }: Pick<BarGrade, 'results' | 'extras'>): BarTake {
  const strokes = results.map((r): StrokeTake => {
    const mark = r.exp.grace ? 'grace' : r.grade === 'wrong' ? 'wrong' : r.dynamicOk === false ? 'strength' : undefined;
    const stroke: StrokeTake = [(r.exp.note.tick * TAKE_PPQ) / PPQ, r.exp.inst, r.exp.els, r.hit ? Math.round(r.hit.time - r.exp.time) : null, r.hit?.velocity ?? null];
    if (mark) stroke.push(mark);
    if (r.stray) stroke.push([r.stray.inst, Math.round(r.stray.time - r.exp.time), r.stray.velocity]);
    return stroke;
  });
  const take: BarTake = { source, strokes };
  if (extras.length) take.extras = extras.map((h) => [Math.round(h.time), h.inst, h.velocity]);
  return take;
}

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
