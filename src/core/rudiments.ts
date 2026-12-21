import { type Bar, type Instrument, type Note, parseTime } from './music.ts';
import type { BarGrade } from './scoring.ts';

/**
 * The 40 PAS International Drum Rudiments, as written on the society's sheet, each as one bar to loop. The ones a kit
 * player learns first are marked core; the rest are there for whoever wants the whole sheet.
 *
 * A pattern is one token per step of the bar, the bar cut into equal steps: R or L for the hand, a following > for an
 * accent, a leading f for a flam or d for a drag, whose grace notes the other hand plays, or z for a buzz; - is a rest.
 * Where the sheet writes a rudiment with the other hand leading too, the bar holds both when they fit.
 */

export type RudimentFamily = 'rolls' | 'diddles' | 'flams' | 'drags';
export type Hand = 'R' | 'L';

export interface Rudiment {
  /** Its number on the PAS sheet. */
  pas: number;
  id: string;
  name: string;
  family: RudimentFamily;
  time: string;
  pattern: string;
  /** A tempo to start at, in quarter notes a minute. */
  bpm: number;
  /** One of the few a kit player learns first. */
  core: boolean;
}

/** The rudiments shown first: single, double and triple strokes, the short rolls, the paradiddles, and the commonest flams and drags. */
const CORE = new Set([1, 5, 6, 7, 9, 16, 17, 19, 20, 21, 22, 24, 31, 34, 38]);

const r = (pas: number, id: string, name: string, family: RudimentFamily, time: string, bpm: number, ...pattern: string[]): Rudiment => ({
  pas,
  id,
  name,
  family,
  time,
  bpm,
  pattern: pattern.join(' '),
  core: CORE.has(pas),
});
const twice = (s: string) => `${s} ${s}`;
const times = (s: string, n: number) => Array.from({ length: n }, () => s).join(' ');

export const RUDIMENTS: Rudiment[] = [
  // Single strokes, in sixteenths, sixteenth triplets and sextuplets.
  r(1, 'single-stroke-roll', 'Single Stroke Roll', 'rolls', '4/4', 80, times('R L', 8)),
  r(2, 'single-stroke-four', 'Single Stroke Four', 'rolls', '4/4', 70, times('R L R L - -', 4)),
  r(3, 'single-stroke-seven', 'Single Stroke Seven', 'rolls', '4/4', 60, twice('R L R L R L R - - - - -')),
  // A buzz on every sixteenth: only the strokes are judged, since a buzz has no set number of bounces.
  r(4, 'multiple-bounce-roll', 'Multiple Bounce Roll', 'rolls', '4/4', 60, times('zR zL', 8)),
  r(5, 'triple-stroke-roll', 'Triple Stroke Roll', 'rolls', '4/4', 60, times('R R R L L L', 4)),
  r(6, 'double-stroke-roll', 'Double Stroke Open Roll', 'rolls', '4/4', 70, times('R R L L', 4)),
  // The rolls the sheet writes with a roll mark: each pair of 32nds is one double stroke, and the roll ends on its accent.
  r(7, 'five-stroke-roll', 'Five Stroke Roll', 'rolls', '4/4', 50, twice('R R L L R> - - - L L R R L> - - -')),
  r(8, 'six-stroke-roll', 'Six Stroke Roll', 'rolls', '4/4', 50, times('R> - L L R R L> -', 4)),
  r(9, 'seven-stroke-roll', 'Seven Stroke Roll', 'rolls', '4/4', 50, times('R R L L R R L> -', 4)),
  r(10, 'nine-stroke-roll', 'Nine Stroke Roll', 'rolls', '4/4', 50, 'R R L L R R L L R> - - - - - - -', 'L L R R L L R R L> - - - - - - -'),
  r(11, 'ten-stroke-roll', 'Ten Stroke Roll', 'rolls', '4/4', 50, twice('R R L L R R L L R> - L> - - - - -')),
  r(12, 'eleven-stroke-roll', 'Eleven Stroke Roll', 'rolls', '4/4', 50, twice('R R L L R R L L R R L> - - - - -')),
  r(13, 'thirteen-stroke-roll', 'Thirteen Stroke Roll', 'rolls', '4/4', 50, 'R R L L R R L L R R L L R> - - -', 'L L R R L L R R L L R R L> - - -'),
  r(14, 'fifteen-stroke-roll', 'Fifteen Stroke Roll', 'rolls', '4/4', 50, twice('R R L L R R L L R R L L R R L> -')),
  r(15, 'seventeen-stroke-roll', 'Seventeen Stroke Roll', 'rolls', '3/4', 50, 'R R L L R R L L R R L L R R L L R> - - - - - - -'),

  r(16, 'single-paradiddle', 'Single Paradiddle', 'diddles', '4/4', 80, twice('R> L R R L> R L L')),
  r(17, 'double-paradiddle', 'Double Paradiddle', 'diddles', '3/4', 80, 'R> L R L R R L> R L R L L'),
  r(18, 'triple-paradiddle', 'Triple Paradiddle', 'diddles', '4/4', 80, 'R> L R L R L R R L> R L R L R L L'),
  r(19, 'paradiddle-diddle', 'Single Paradiddle-Diddle', 'diddles', '3/4', 80, twice('R> L R R L L')),

  r(20, 'flam', 'Flam', 'flams', '4/4', 70, twice('fR fL')),
  r(21, 'flam-accent', 'Flam Accent', 'flams', '4/4', 70, twice('fR> L R fL> R L')),
  r(22, 'flam-tap', 'Flam Tap', 'flams', '4/4', 70, times('fR> R fL> L', 4)),
  r(23, 'flamacue', 'Flamacue', 'flams', '4/4', 70, twice('fR L> R L fR - - -')),
  r(24, 'flam-paradiddle', 'Flam Paradiddle', 'flams', '4/4', 70, twice('fR> L R R fL> R L L')),
  r(25, 'single-flammed-mill', 'Single Flammed Mill', 'flams', '4/4', 70, twice('fR> R L R fL> L R L')),
  r(26, 'flam-paradiddle-diddle', 'Flam Paradiddle-Diddle', 'flams', '3/4', 70, 'fR> L R R L L fL> R L L R R'),
  r(27, 'pataflafla', 'Pataflafla', 'flams', '4/4', 70, times('fR> L R fL>', 4)),
  r(28, 'swiss-army-triplet', 'Swiss Army Triplet', 'flams', '4/4', 60, times('fR> R L', 8)),
  r(29, 'inverted-flam-tap', 'Inverted Flam Tap', 'flams', '4/4', 70, times('fR> L fL> R', 4)),
  r(30, 'flam-drag', 'Flam Drag', 'flams', '3/4', 70, 'fR> - L L R - fL> - R R L -'),

  r(31, 'drag', 'Drag', 'drags', '4/4', 70, twice('dR dL')),
  r(32, 'single-drag-tap', 'Single Drag Tap', 'drags', '4/4', 70, twice('dR L> dL R>')),
  r(33, 'double-drag-tap', 'Double Drag Tap', 'drags', '3/4', 70, 'dR dR L> dL dL R>'),
  r(34, 'lesson-25', 'Lesson 25', 'drags', '4/4', 70, times('dR L R> -', 4)),
  r(35, 'single-dragadiddle', 'Single Dragadiddle', 'drags', '4/4', 50, twice('R> R L - R - R - L> L R - L - L -')),
  r(36, 'drag-paradiddle-1', 'Drag Paradiddle #1', 'drags', '3/4', 70, 'R> - dR L R R L> - dL R L L'),
  r(37, 'drag-paradiddle-2', 'Drag Paradiddle #2', 'drags', '4/4', 70, 'R> - dR - dR L R R L> - dL - dL R L L'),
  r(38, 'single-ratamacue', 'Single Ratamacue', 'drags', '4/4', 60, twice('dR L R L> - - dL R L R> - -')),
  r(39, 'double-ratamacue', 'Double Ratamacue', 'drags', '3/4', 60, 'dR - - dR L R L> - - dL - - dL R L R> - -'),
  r(40, 'triple-ratamacue', 'Triple Ratamacue', 'drags', '4/4', 60, 'dR - - dR - - dR L R L> - -', 'dL - - dL - - dL R L R> - -'),
];

export const FAMILIES: RudimentFamily[] = ['rolls', 'diddles', 'flams', 'drags'];

export const rudimentById = (id: string): Rudiment | undefined => RUDIMENTS.find((x) => x.id === id);

/** One step of a pattern. */
interface Step {
  hand: Hand;
  accent: boolean;
  grace?: 1 | 2;
  buzz?: boolean;
}

const STEP = /^([fdz]?)([RL])(>?)$/;

/** The steps of a pattern, null for a rest. Throws on a token it can't read. */
export function readPattern(pattern: string): (Step | null)[] {
  return pattern.trim().split(/\s+/).map((token) => {
    if (token === '-') return null;
    const m = STEP.exec(token);
    if (!m) throw new Error(`bad step "${token}"`);
    const step: Step = { hand: m[2] as Hand, accent: m[3] === '>' };
    if (m[1] === 'f' || m[1] === 'd') step.grace = m[1] === 'f' ? 1 : 2;
    if (m[1] === 'z') step.buzz = true;
    return step;
  });
}

/** The pads a hand can be given, from left to right as they stand on a right-handed kit. */
export const HAND_PADS: Instrument[] = ['snare', 'tom1', 'tom2', 'floor'];

export interface Pads {
  R: Instrument;
  L: Instrument;
}

/** Every way to give the hands two pads without crossing the arms: the right hand's pad is to the right of the left's. */
export const PAD_PAIRS: Pads[] = HAND_PADS.flatMap((left, i) => HAND_PADS.slice(i + 1).map((right) => ({ R: right, L: left })));

const same = (a: Pads, b: Pads) => a.R === b.R && a.L === b.L;

/** A pair of pads at random, other than the one in use. */
export function dealPads(current: Pads | null, random = Math.random): Pads {
  const choices = PAD_PAIRS.filter((p) => !current || !same(p, current));
  return choices[Math.floor(random() * choices.length)]!;
}

/** The rudiment as a bar, each hand on its own pad. */
export function rudimentBar(rudiment: Rudiment, pads: Pads): Bar {
  const sig = parseTime(rudiment.time)!;
  const steps = readPattern(rudiment.pattern);
  if (sig.len % steps.length) throw new Error(`${rudiment.id}: ${steps.length} steps don't divide the bar`);
  const size = sig.len / steps.length;
  const notes: Note[] = steps.flatMap((s, i): Note[] => {
    if (!s) return [];
    const other: Hand = s.hand === 'R' ? 'L' : 'R';
    return [{ tick: i * size, inst: pads[s.hand], dyn: s.accent ? 'accent' : 'normal', els: [], hand: s.hand, ...(s.grace ? { grace: s.grace, graceInst: pads[other] } : {}), ...(s.buzz ? { buzz: true } : {}) }];
  });
  return { notes, source: rudiment.id, ...(rudiment.time === '4/4' ? {} : { len: sig.len, time: rudiment.time }) };
}

/** How the last few bars went, for the readout under the staff. */
export interface Readout {
  bars: number;
  clean: number;
  /** Strokes on time and at the right strength, out of every stroke asked for and every extra hit. */
  accuracy: number;
  /** How far the strokes stray from their average, in ms: a standard deviation. Null before anything is hit. */
  spread: number | null;
  /** Each hand's average offset in ms, positive late. Null for a hand that has hit nothing yet. */
  hands: Record<Hand, number | null>;
  /** Strokes missed while the other hand's pad was hit instead. */
  wrong: number;
}

/** Sums up judged bars: grace notes aren't timed, so only the main strokes count towards the timing. */
export function readout(bars: Pick<BarGrade, 'results' | 'extras' | 'passed'>[]): Readout {
  const offsets: number[] = [];
  const byHand: Record<Hand, number[]> = { R: [], L: [] };
  let strokes = 0;
  let accurate = 0;
  let wrong = 0;
  for (const { results, extras } of bars) {
    strokes += results.length + extras.length;
    for (const r of results) {
      if (r.accurate) accurate++;
      if (r.grade === 'wrong') wrong++;
      if (r.offset === undefined || r.exp.grace) continue;
      offsets.push(r.offset);
      if (r.exp.note.hand) byHand[r.exp.note.hand].push(r.offset);
    }
  }
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const m = mean(offsets);
  return {
    bars: bars.length,
    clean: bars.filter((b) => b.passed).length,
    accuracy: strokes ? accurate / strokes : 0,
    spread: m === null ? null : Math.sqrt(offsets.reduce((a, o) => a + (o - m) ** 2, 0) / offsets.length),
    hands: { R: mean(byHand.R), L: mean(byHand.L) },
    wrong,
  };
}
