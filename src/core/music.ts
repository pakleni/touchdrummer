/** Ticks per quarter note. 24 divides evenly into 32nd notes (3), sixteenth triplets (4), sixteenths (6) and triplets (8). */
export const PPQ = 24;
export const BEATS_PER_BAR = 4;
export const BAR = PPQ * BEATS_PER_BAR;

/** Note lengths in ticks, so code can say what it means instead of a number that only fits one grid. */
export const EIGHTH = PPQ / 2;
export const SIXTEENTH = PPQ / 4;
export const THIRTYSECOND = PPQ / 8;
/** One note of an eighth-note triplet: a third of a beat. */
export const TRIPLET = PPQ / 3;
/** One note of a sixteenth-note triplet: a third of an eighth. */
export const SIXTEENTH_TRIPLET = PPQ / 6;
/** Where a stroke falls in a 4/4 bar: a beat counted from 0, and how many sixteenths after it ("e" is 1, "and" 2, "a" 3). */
export const at16 = (beat: number, sixteenths = 0): number => beat * PPQ + sixteenths * SIXTEENTH;

export const INSTRUMENTS = ['crash', 'ride', 'openhat', 'hihat', 'tom1', 'tom2', 'snare', 'floor', 'kick', 'pedal'] as const;
export type Instrument = (typeof INSTRUMENTS)[number];

export const INSTRUMENT_NAMES: Record<Instrument, string> = {
  crash: 'Crash',
  ride: 'Ride',
  openhat: 'Open hi-hat',
  hihat: 'Hi-hat',
  tom1: 'High tom',
  tom2: 'Mid tom',
  snare: 'Snare',
  floor: 'Floor tom',
  kick: 'Kick',
  pedal: 'Hi-hat foot',
};

export type Dynamic = 'ghost' | 'normal' | 'accent';

export interface Note {
  /** Ticks from the start of the bar. */
  tick: number;
  inst: Instrument;
  dyn: Dynamic;
  /** Curriculum elements this stroke practises. Filled in by `tagBar`. */
  els: string[];
  /** Number of grace notes played just before it: 1 is a flam, 2 a drag. */
  grace?: 1 | 2;
  /** Rudiments: the pad the grace notes are played on, when the other hand plays them on its own pad. */
  graceInst?: Instrument;
  /** Rudiments: the hand that plays the stroke. */
  hand?: 'R' | 'L';
  /** Rudiments: a buzz stroke, pressed into the head so it bounces. Any bounces after it on the same pad are not extra hits. */
  buzz?: boolean;
  /** Songs: a stroke two hands and two feet can't reach with the rest of the bar. Missing it is not a mistake. */
  optional?: boolean;
}

export interface Bar {
  notes: Note[];
  /** Tick where a fill starts, if the bar contains one. */
  fillFrom?: number;
  /** Where the bar came from, for variety and debugging. */
  source?: string;
  /** Length in ticks, for a bar that isn't 4/4 (songs only). */
  len?: number;
  /** The time signature as written, such as "6/8", for a bar that isn't 4/4. */
  time?: string;
  /** Songs: the bar's own tempo, in quarter notes a minute. Without it the bar takes the lesson's tempo. */
  bpm?: number;
}

/** One or two bars played as a unit. A fill is followed by the bar that resolves it. */
export type Phrase = Bar[];

export const tickToMs = (tick: number, bpm: number): number => (tick / PPQ) * (60000 / bpm);
export const barMs = (bpm: number, ticks = BAR): number => tickToMs(ticks, bpm);
export const barLen = (bar: Bar): number => bar.len ?? BAR;

export interface TimeSig {
  text: string;
  /** The top and bottom numbers. */
  num: number;
  den: number;
  /** Ticks in the bar. */
  len: number;
  /** Ticks in one beat: the note value on the bottom of the signature. The tempo counts it. */
  beat: number;
  /** How the bar is felt and beamed, in ticks: threes of eighths in 6/8, quarters in 3/4 and 2/2. */
  groups: number[];
  /** What the eye follows: a dotted quarter in 6/8, a group of sixteenths in 7/16, the beat everywhere else. */
  pulse: number;
  /** Where the click sounds in the bar, in ticks: on the beat, on each group in x/16, and on the halves in x/1. */
  clicks: number[];
}

/** The bottom numbers a signature can have. */
export const DENOMINATORS = [1, 2, 4, 8, 16, 32] as const;
/** The most beats a bar can have, and the longest a bar can be, in quarter notes. */
export const MAX_BEATS = 32;
export const MAX_BAR_QUARTERS = 32;

/** Reads "3/4", "6/8", "2/2", "7/16" and the like: up to 32 beats over 1, 2, 4, 8, 16 or 32, in a bar no longer than 32 quarter notes. */
export function parseTime(text: unknown): TimeSig | null {
  const m = typeof text === 'string' ? /^(\d{1,2})\/(\d{1,2})$/.exec(text.trim()) : null;
  if (!m) return null;
  const num = Number(m[1]);
  const den = Number(m[2]);
  if (num < 1 || num > MAX_BEATS || !(DENOMINATORS as readonly number[]).includes(den)) return null;
  const beat = (PPQ * 4) / den;
  const len = num * beat;
  if (len > MAX_BAR_QUARTERS * PPQ) return null;
  let groups: number[];
  // Quarters and longer are beamed a quarter at a time.
  if (den <= 4) groups = Array.from({ length: len / PPQ }, () => PPQ);
  else if (num % 3 === 0) groups = Array.from({ length: num / 3 }, () => 3 * beat);
  else if (num === 1) groups = [beat];
  else {
    // Odd eighths, sixteenths or 32nds: twos, with one three at the end (5 is 2+3 here, 7 is 2+2+3).
    const twos = num % 2 === 1 ? (num - 3) / 2 : num / 2;
    groups = [...Array.from({ length: twos }, () => 2 * beat), ...(num % 2 === 1 ? [3 * beat] : [])];
  }
  const starts = groups.map((_, i) => groups.slice(0, i).reduce((a, b) => a + b, 0));
  // Sixteenths and 32nds are too quick to click one by one, so x/16 and x/32 click once a group; a whole note is too slow, so x/1 clicks the halves.
  const clicks = den >= 16 ? starts : Array.from({ length: len / Math.min(beat, 2 * PPQ) }, (_, i) => i * Math.min(beat, 2 * PPQ));
  const pulse = den >= 16 ? (groups[0] ?? beat) : den === 8 && num % 3 === 0 ? 3 * beat : beat;
  return { text: `${num}/${den}`, num, den, len, beat, groups, pulse, clicks };
}

/** Where a bar's clicks sound, by its own signature. */
export const clicksOf = (bar: Bar): number[] => parseTime(bar.time ?? '4/4')!.clicks;

export const FEET: Instrument[] = ['kick', 'pedal'];
export const TOMS: Instrument[] = ['tom1', 'tom2', 'floor'];

export function sortNotes(notes: Note[]): Note[] {
  return notes.sort((a, b) => a.tick - b.tick || INSTRUMENTS.indexOf(a.inst) - INSTRUMENTS.indexOf(b.inst));
}
