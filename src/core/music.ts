/** Ticks per quarter note. 12 divides evenly into sixteenths (3) and triplets (4). */
export const PPQ = 12;
export const BEATS_PER_BAR = 4;
export const BAR = PPQ * BEATS_PER_BAR;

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
  /** Ticks in the bar. */
  len: number;
  /** Ticks in one beat: the note value on the bottom of the signature. The click and the tempo follow it. */
  beat: number;
  /** How the bar is felt and beamed, in ticks: threes of eighths in 6/8, quarters in 3/4. */
  groups: number[];
  /** What the eye follows: a dotted quarter in 6/8, the beat everywhere else. */
  pulse: number;
}

/** Reads "3/4", "6/8" and the like. Eighths and quarters over the bar line, up to 16 beats. */
export function parseTime(text: unknown): TimeSig | null {
  const m = typeof text === 'string' ? /^(\d{1,2})\/(4|8)$/.exec(text.trim()) : null;
  if (!m) return null;
  const num = Number(m[1]);
  const den = Number(m[2]);
  if (num < 1 || num > 16) return null;
  const beat = (PPQ * 4) / den;
  const group = PPQ;
  let groups: number[];
  if (den === 4) groups = Array.from({ length: num }, () => PPQ);
  else if (num % 3 === 0) groups = Array.from({ length: num / 3 }, () => 3 * beat);
  else {
    // Odd eighths: twos, with one three at the end (5 is 2+3 here, 7 is 2+2+3).
    const twos = num % 2 === 1 ? (num - 3) / 2 : num / 2;
    groups = [...Array.from({ length: twos }, () => group), ...(num % 2 === 1 ? [3 * beat] : [])];
    if (num === 1) groups = [beat];
  }
  return { text: `${num}/${den}`, len: num * beat, beat, groups, pulse: den === 8 && num % 3 === 0 ? 3 * beat : beat };
}

export const FEET: Instrument[] = ['kick', 'pedal'];
export const TOMS: Instrument[] = ['tom1', 'tom2', 'floor'];

export function sortNotes(notes: Note[]): Note[] {
  return notes.sort((a, b) => a.tick - b.tick || INSTRUMENTS.indexOf(a.inst) - INSTRUMENTS.indexOf(b.inst));
}
