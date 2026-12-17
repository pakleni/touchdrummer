import { impossible, unplayable } from './elements.ts';
import { parsePhrase } from './library.ts';
import { type Bar, INSTRUMENTS, type Instrument, type Note, parseTime, PPQ, type TimeSig } from './music.ts';
import { spellBar } from './notation.ts';
import { MAX_BPM, MIN_BPM } from './progress.ts';

/**
 * A song of your own, as a file.
 *
 * {
 *   "format": "touchdrummer-song", "version": 2,
 *   "title": "My groove", "bpm": 90, "time": "4/4",
 *   "sections": [
 *     { "name": "Verse", "repeat": 2, "bars": [
 *       { "hihat": "xxxxxxxx", "snare": "--x---x-", "kick": "x---x---" }
 *     ] }
 *   ]
 * }
 *
 * A bar has one string per pad, written as the lessons are: each bar cut into equal steps
 * (8 eighths, 16 sixteenths, 12 triplets), with x hit, X accent, g ghost, f flam, d drag and - rest.
 * "|" inside a string makes more bars at once.
 *
 * "time" is the time signature (3/4, 6/8, 12/8 …; 4/4 if left out). It can also be given on a section, or on a single
 * bar, for the odd bar. "bpm" counts the note on the bottom of the song's signature: quarters in 4/4 and 3/4, eighths in 6/8.
 * A section or a bar can set its own "bpm" too (version 2), counted in its own signature, for the parts with another tempo.
 * A step is an equal share of the bar, so in 6/8 "xxxxxx" is six eighths and "xxxxxxxxxxxx" twelve sixteenths.
 */
export const SONG_FORMAT = 'touchdrummer-song';
export const SONG_VERSION = 2;
/** Version 1 is the same format without a "bpm" on sections and bars; files written for it still open. */
const VERSIONS = [1, 2];

export interface SongSection {
  name: string;
  /** The section's tempo, in quarter notes a minute, if it has its own. */
  bpm?: number;
  repeat: number;
  /** The section written out once. */
  bars: Bar[];
}

export interface Song {
  title: string;
  /** Beats per minute, in the song's own beat: the bottom number of its signature. */
  bpm: number;
  time: TimeSig;
  sections: SongSection[];
}

/** Quarter notes per minute, which is what the clock runs on. */
export const quarterBpm = (song: Song): number => (song.bpm * song.time.beat) / PPQ;

/**
 * The tempos a signature can be written at, counted in its own beat: 30 to 240, or 30 to 240 quarter notes a minute,
 * whichever reaches further. So 6/8 runs from 30 to 480 eighths, 7/16 up to 960 sixteenths, and 2/2 down to 15 halves.
 */
export function bpmLimits(sig: TimeSig): [number, number] {
  const perQuarter = PPQ / sig.beat;
  return [MIN_BPM * Math.min(1, perQuarter), MAX_BPM * Math.max(1, perQuarter)];
}

const TIME_RULE = 'must be a signature such as "4/4", "7/8", "2/2" or "7/16": up to 32 beats over 1, 2, 4, 8, 16 or 32, in a bar no longer than 32 quarter notes';

/** The slowest and fastest tempo in the song, counted in the song's own beat as its "bpm" is. */
export function tempoRange(song: Song): [number, number] {
  const all = song.sections.flatMap((s) => s.bars.map((b) => ((b.bpm ?? quarterBpm(song)) * PPQ) / song.time.beat));
  const round = (n: number) => Math.round(n * 10) / 10;
  return [round(Math.min(...all)), round(Math.max(...all))];
}

/** A bar of the song as it is played, with where it came from. */
export interface Played {
  bar: Bar;
  section: number;
  /** Which time through the section, from 0. */
  round: number;
}

/** A song that opens can still come with warnings: bars that need more than two hands or a double pedal. */
export type Parsed = { ok: true; song: Song; bars: number; warnings: string[] } | { ok: false; errors: string[] };

const MAX_SECTIONS = 32;
export const MAX_BARS_WRITTEN = 1000;
export const MAX_BARS_PLAYED = 2000;
const MAX_REPEAT = 32;
const MAX_ERRORS = 12;

const writable = new Map<string, number[]>();

/** How many steps a pad's string may have in this signature: the counts that divide the bar and that the staff can write. */
export function stepCounts(sig: TimeSig): number[] {
  let counts = writable.get(sig.text);
  if (!counts) {
    counts = [];
    for (let n = 1; n <= sig.len; n++) {
      if (sig.len % n) continue;
      const notes: Note[] = Array.from({ length: n }, (_, i) => ({ tick: (i * sig.len) / n, inst: 'snare', dyn: 'normal', els: [] }));
      try {
        spellBar(notes, 0, sig.groups, true);
        counts.push(n);
      } catch {
        // Not a division the staff can write.
      }
    }
    writable.set(sig.text, counts);
  }
  return counts;
}

const listOf = (counts: number[]) => (counts.length > 1 ? `${counts.slice(0, -1).join(', ')} or ${counts.at(-1)}` : String(counts[0]));

/** What is wrong with a string of `n` steps in this signature, or null. */
function stepProblem(n: number, sig: TimeSig): string | null {
  const counts = stepCounts(sig);
  if (n === 0) return 'has an empty bar (write "-" for a rest)';
  if (counts.includes(n)) return null;
  const use = `Use ${listOf(counts)} steps in ${sig.text}.`;
  if (n > counts.at(-1)!) return `has ${n} steps, which is finer than the app can write (64th notes and 32nd-note triplets are not supported). ${use}`;
  return `has ${n} steps, which does not fit a bar of ${sig.text}. ${use}`;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads and checks a song file. Every problem found is reported with where it is. */
export function parseSong(text: string): Parsed {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`This is not valid JSON: ${(e as Error).message}`] };
  }
  const errors: string[] = [];
  const warnings: string[] = [];
  const fail = (where: string, why: string) => {
    if (errors.length < MAX_ERRORS) errors.push(`${where}: ${why}`);
  };
  const warn = (where: string, why: string) => {
    if (warnings.length < MAX_ERRORS) warnings.push(`${where}: ${why}`);
  };
  if (!isObject(raw)) return { ok: false, errors: ['The file must be a JSON object.'] };
  if (raw.format !== SONG_FORMAT) fail('format', `must be "${SONG_FORMAT}"`);
  if (!VERSIONS.includes(raw.version as number)) fail('version', `must be ${SONG_VERSION}`);
  const tempos = raw.version !== 1;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!title || title.length > 80) fail('title', 'needs a name of up to 80 characters');
  const time = raw.time === undefined ? parseTime('4/4') : parseTime(raw.time);
  if (!time) fail('time', TIME_RULE);
  const okBpm = (v: unknown, sig: TimeSig): v is number => typeof v === 'number' && Number.isFinite(v) && v >= bpmLimits(sig)[0] && v <= bpmLimits(sig)[1];
  const bpmRule = (sig: TimeSig) => `must be a number from ${bpmLimits(sig).join(' to ')} in ${sig.text}`;
  const bpm = raw.bpm;
  // A tempo is checked against the signature it counts, or against 4/4 when the signature itself is wrong.
  if (!okBpm(bpm, time ?? parseTime('4/4')!)) fail('bpm', bpmRule(time ?? parseTime('4/4')!));
  /** A tempo given on a section or a bar, in quarter notes a minute: undefined when none is given, null when it is wrong. */
  const tempoOf = (v: unknown, sig: TimeSig | null, where: string): number | null | undefined => {
    if (v === undefined) return undefined;
    if (!tempos) return fail(where, 'a tempo of its own needs "version": 2'), null;
    if (!sig) return null;
    if (!okBpm(v, sig)) return fail(where, bpmRule(sig)), null;
    return (v * sig.beat) / PPQ;
  };
  const songQuarters = time && okBpm(bpm, time) ? (bpm * time.beat) / PPQ : 0;

  const sections: SongSection[] = [];
  let written = 0;
  let played = 0;
  if (!Array.isArray(raw.sections) || !raw.sections.length) fail('sections', 'needs at least one section');
  else if (raw.sections.length > MAX_SECTIONS) fail('sections', `at most ${MAX_SECTIONS} sections`);
  else {
    raw.sections.forEach((s: unknown, si) => {
      const at = `sections[${si}]`;
      if (!isObject(s)) return fail(at, 'must be an object');
      const name = typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, 40) : `Section ${si + 1}`;
      const sectionTime = s.time === undefined ? time : parseTime(s.time);
      if (!sectionTime) return fail(`${at}.time`, TIME_RULE);
      const repeat = s.repeat ?? 1;
      if (!Number.isInteger(repeat) || (repeat as number) < 1 || (repeat as number) > MAX_REPEAT) fail(`${at}.repeat`, `must be a whole number from 1 to ${MAX_REPEAT}`);
      if (!Array.isArray(s.bars) || !s.bars.length) return fail(`${at}.bars`, 'needs at least one bar');
      const sectionBpm = tempoOf(s.bpm, sectionTime, `${at}.bpm`);
      const bars: Bar[] = [];
      s.bars.forEach((b: unknown, bi) => {
        const where = `${at}.bars[${bi}]${name ? ` (${name})` : ''}`;
        if (!isObject(b)) return fail(where, 'must be an object with one string per pad');
        const lanes: Partial<Record<Instrument, string>> = {};
        let barTime = sectionTime;
        let barBpm: unknown;
        for (const [key, value] of Object.entries(b)) {
          if (key === 'bpm') barBpm = value;
          else if (key === 'time') {
            const given = parseTime(value);
            if (!given) return fail(where, `"time" ${TIME_RULE}`);
            barTime = given;
          } else if (!(INSTRUMENTS as readonly string[]).includes(key)) {
            return fail(where, `"${key}" is not a pad (use ${INSTRUMENTS.join(', ')})`);
          } else if (typeof value !== 'string') {
            return fail(where, `"${key}" must be a string such as "x-x-x-x-"`);
          } else lanes[key as Instrument] = value;
        }
        if (!Object.keys(lanes).length) return fail(where, 'has no pads written');
        for (const [pad, text] of Object.entries(lanes)) {
          for (const steps of text!.replace(/\s/g, '').split('|')) {
            const problem = stepProblem(steps.length, barTime!);
            if (problem) return fail(where, `"${pad}" ${problem}`);
          }
        }
        let made: Bar[];
        try {
          made = parsePhrase({ id: `song-${si}-${bi}`, lanes, len: barTime?.len, time: barTime && barTime.text !== '4/4' ? barTime.text : undefined });
        } catch (e) {
          return fail(where, (e as Error).message.replace(/^song-\d+-\d+: /, ''));
        }
        const tempo = tempoOf(barBpm, barTime, `${where}.bpm`) ?? sectionBpm ?? songQuarters;
        for (const [k, bar] of made.entries()) {
          const part = `${where}${made.length > 1 ? ` part ${k + 1}` : ''}`;
          try {
            spellBar(bar.notes, 0, barTime!.groups);
          } catch {
            return fail(part, 'has a note that cannot be written in this time signature (try splitting it into steps of the beat)');
          }
          bar.bpm = tempo || undefined;
          // A bar two hands and two feet can't play still opens: the strokes no one could reach don't count as misses.
          const why = unplayable(bar);
          if (why) {
            warn(part, `cannot all be played: ${why}`);
            for (const n of impossible(bar)) n.optional = true;
          }
        }
        bars.push(...made);
      });
      written += bars.length;
      played += bars.length * (Number.isInteger(repeat) ? (repeat as number) : 1);
      sections.push({ name, repeat: Number.isInteger(repeat) ? (repeat as number) : 1, bars, ...(sectionBpm ? { bpm: sectionBpm } : {}) });
    });
  }
  if (written > MAX_BARS_WRITTEN) fail('sections', `at most ${MAX_BARS_WRITTEN} bars written out`);
  if (played > MAX_BARS_PLAYED) fail('sections', `at most ${MAX_BARS_PLAYED} bars when the repeats are played`);
  if (errors.length) return { ok: false, errors };
  return { ok: true, song: { title, bpm: bpm as number, time: time!, sections }, bars: played, warnings };
}

/** The bars in the order they are played: every section, each as many times as it repeats. `only` plays one section. */
export function playOrder(song: Song, only: number | null = null): Played[] {
  const out: Played[] = [];
  song.sections.forEach((s, section) => {
    if (only !== null && only !== section) return;
    for (let round = 0; round < s.repeat; round++) for (const bar of s.bars) out.push({ bar: structuredClone(bar), section, round });
  });
  return out;
}
