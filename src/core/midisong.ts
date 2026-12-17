import { defaultNoteMap } from './midimap.ts';
import { type Instrument, parseTime, PPQ, type TimeSig } from './music.ts';
import { MAX_BPM, MIN_BPM } from './progress.ts';
import { parseSong, SONG_FORMAT, SONG_VERSION, stepCounts } from './song.ts';

/**
 * Turns a Standard MIDI File into a song file: the drum notes (channel 10) on the pads the app knows, cut into bars by the
 * file's time signatures, each bar put on the coarsest grid that holds its notes, and the tempo map kept bar by bar.
 * Markers in the file name the sections; without them, runs of the same bar become one bar played several times.
 */

export interface MidiNote {
  tick: number;
  note: number;
  velocity: number;
  /** A grace note the file writes as one, in a file that marks them. */
  grace?: boolean;
  channel: number;
}

export interface MidiFile {
  /** Ticks per quarter note. */
  ppq: number;
  notes: MidiNote[];
  /** Microseconds per quarter note, from a tick on. */
  tempos: { tick: number; us: number }[];
  sigs: { tick: number; num: number; den: number }[];
  markers: { tick: number; text: string }[];
  /** The first track's name, which is usually the song's. */
  name: string | null;
}

export type MidiProblem =
  | { code: 'not-midi' }
  | { code: 'smpte' }
  | { code: 'no-drums' }
  | { code: 'time'; sig: string }
  | { code: 'song'; errors: string[] };

export type MidiWarning =
  /** Notes on sounds the kit has no pad for, such as a cowbell, and the sounds' names when the file gives them. */
  | { code: 'dropped'; count: number; notes: number[]; names?: string[] }
  /** Strokes that sat between the steps the app can write, moved to the nearest. */
  | { code: 'rough'; bars: number }
  /** A tempo outside what the app plays, brought inside. */
  | { code: 'tempo' }
  /** No notes on channel 10, so every channel was read as drums. */
  | { code: 'channels' }
  /** Jumps such as D.S. al Coda, which were not followed: the bars are played as written. */
  | { code: 'jumps' };

export type Converted = { ok: true; text: string; title: string; bars: number; warnings: MidiWarning[] } | { ok: false; problem: MidiProblem };

class Reader {
  pos = 0;
  private bytes: Uint8Array;
  readonly end: number;
  constructor(bytes: Uint8Array, end = bytes.length) {
    this.bytes = bytes;
    this.end = end;
  }
  byte(): number {
    if (this.pos >= this.end) throw new Error('end of data');
    return this.bytes[this.pos++]!;
  }
  u16 = () => (this.byte() << 8) | this.byte();
  u32 = () => ((this.byte() << 24) >>> 0) + (this.byte() << 16) + (this.byte() << 8) + this.byte();
  /** A variable-length number: seven bits a byte, the top bit set on all but the last. */
  vlq(): number {
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.byte();
      n = (n << 7) | (b & 0x7f);
      if (!(b & 0x80)) return n;
    }
    throw new Error('bad length');
  }
  text(len: number): string {
    const out = this.bytes.subarray(this.pos, Math.min(this.pos + len, this.end));
    this.pos += len;
    return new TextDecoder().decode(out).replace(/\0/g, '').trim();
  }
  tag = () => String.fromCharCode(this.byte(), this.byte(), this.byte(), this.byte());
}

/** Reads a Standard MIDI File, format 0 or 1. Throws a MidiProblem. */
export function readMidi(bytes: Uint8Array): MidiFile {
  const r = new Reader(bytes);
  try {
    if (r.tag() !== 'MThd') throw { code: 'not-midi' } satisfies MidiProblem;
    const headerLen = r.u32();
    const start = r.pos;
    r.u16(); // format
    const tracks = r.u16();
    const division = r.u16();
    if (division & 0x8000) throw { code: 'smpte' } satisfies MidiProblem;
    r.pos = start + headerLen;
    const file: MidiFile = { ppq: division || 480, notes: [], tempos: [], sigs: [], markers: [], name: null };
    for (let t = 0; t < tracks && r.pos < bytes.length; t++) {
      const tag = r.tag();
      const len = r.u32();
      const end = Math.min(bytes.length, r.pos + len);
      if (tag !== 'MTrk') {
        r.pos = end;
        continue;
      }
      const track = new Reader(bytes, end);
      track.pos = r.pos;
      let tick = 0;
      let status = 0;
      while (track.pos < end) {
        tick += track.vlq();
        let b = track.byte();
        if (b === 0xff) {
          const type = track.byte();
          const size = track.vlq();
          const at = track.pos;
          if (type === 0x51 && size === 3) file.tempos.push({ tick, us: (track.byte() << 16) | (track.byte() << 8) | track.byte() });
          else if (type === 0x58 && size >= 2) file.sigs.push({ tick, num: track.byte(), den: 2 ** track.byte() });
          else if (type === 0x06) file.markers.push({ tick, text: track.text(size) });
          else if (type === 0x03 && t === 0 && !file.name) file.name = track.text(size) || null;
          else if (type === 0x2f) break;
          track.pos = at + size;
          continue;
        }
        if (b === 0xf0 || b === 0xf7) {
          track.pos += track.vlq();
          continue;
        }
        // Running status: a data byte means the last status again.
        if (b & 0x80) status = b;
        else track.pos--;
        if (!status) throw new Error('data before status');
        const kind = status & 0xf0;
        const channel = status & 0x0f;
        if (kind === 0xc0 || kind === 0xd0) {
          track.byte();
          continue;
        }
        const note = track.byte();
        b = track.byte();
        if (kind === 0x90 && b > 0) file.notes.push({ tick, note, velocity: b, channel });
      }
      r.pos = end;
    }
    return file;
  } catch (e) {
    if (e && typeof e === 'object' && 'code' in e) throw e;
    throw { code: 'not-midi' } satisfies MidiProblem;
  }
}

/** The signature as the app writes it: halves and wholes become quarters (2/2 is 4/4), and an even count of 16ths becomes 8ths. */
function appTime(num: number, den: number): TimeSig | null {
  if (den === 1) return parseTime(`${num * 4}/4`);
  if (den === 2) return parseTime(`${num * 2}/4`);
  if (den === 16 && num % 2 === 0) return parseTime(`${num / 2}/8`);
  return parseTime(`${num}/${den}`);
}

/** The velocities of a ghost note and an accent in a file that marks them. */
export const GHOST = 30;
export const ACCENT = 127;

/** Hand drums that can carry a flam or a drag; anywhere else two strokes together are just one. */
const GRACE_PADS: Instrument[] = ['snare', 'tom1', 'tom2', 'floor'];

interface BarOut {
  time: TimeSig;
  /** Quarter notes a minute, averaged over the bar. */
  quarters: number;
  lanes: Partial<Record<Instrument, string>>;
}

/** The step counts `n` can be cut down to, coarsest first, that keep every stroke in `steps` on a step. */
function coarsest(chars: string[], counts: number[]): string {
  const n = chars.length;
  for (const m of counts) {
    if (m >= n || n % m) continue;
    const k = n / m;
    if (chars.every((c, i) => c === '-' || i % k === 0)) return chars.filter((_, i) => i % k === 0).join('');
  }
  return chars.join('');
}

const median = (list: number[]) => {
  const s = [...list].sort((a, b) => a - b);
  return s[s.length >> 1] ?? 100;
};

/**
 * Converts a MIDI file to a song file's text. `name` is the title to fall back on (the file's name) and `section`
 * names the parts of a file with no markers, by the bars they take, counted from 1.
 */
export function midiToSong(bytes: Uint8Array, name: string, section: (from: number, to: number) => string): Converted {
  let file: MidiFile;
  try {
    file = readMidi(bytes);
  } catch (e) {
    return { ok: false, problem: e as MidiProblem };
  }
  return drumsToSong(file, name, section);
}

/**
 * The song in a file's drum notes, read as General MIDI: what midiToSong does once the file is read, and what other
 * formats do once they have put their drums on channel 10. `warnings` are the reader's own, kept ahead of these. With
 * `marked`, the file writes its ghost notes and accents down, as GHOST and ACCENT velocities, so they aren't guessed.
 */
export function drumsToSong(file: MidiFile, name: string, section: (from: number, to: number) => string, { warnings = [], marked = false }: { warnings?: MidiWarning[]; marked?: boolean } = {}): Converted {
  const map = defaultNoteMap();
  let notes = file.notes.filter((n) => n.channel === 9);
  // With no drum channel, only a file that has a single channel is read as drums: a drum part exported on the wrong one.
  // A file with several instruments and no drum channel has no drums, and its melodies must not be read as some.
  if (!notes.length && new Set(file.notes.map((n) => n.channel)).size === 1) {
    notes = file.notes;
    if (notes.some((n) => map[n.note])) warnings.push({ code: 'channels' });
  }
  const unknown = notes.filter((n) => !map[n.note]);
  if (unknown.length) warnings.push({ code: 'dropped', count: unknown.length, notes: [...new Set(unknown.map((n) => n.note))].sort((a, b) => a - b) });
  const hits = notes.filter((n) => map[n.note]).map((n) => ({ ...n, inst: map[n.note]! })).sort((a, b) => a.tick - b.tick);
  if (!hits.length) return { ok: false, problem: { code: 'no-drums' } };

  const ppq = file.ppq;
  const tempos = [...file.tempos].sort((a, b) => a.tick - b.tick);
  if (!tempos.length || tempos[0]!.tick > 0) tempos.unshift({ tick: 0, us: 500_000 });
  const sigs = [...file.sigs].sort((a, b) => a.tick - b.tick);
  if (!sigs.length || sigs[0]!.tick > 0) sigs.unshift({ tick: 0, num: 4, den: 4 });

  /** Microseconds from tick `a` to tick `b`, through the tempo changes between. */
  const usBetween = (a: number, b: number) => {
    let us = 0;
    for (let i = 0; i < tempos.length; i++) {
      const from = Math.max(a, tempos[i]!.tick);
      const to = Math.min(b, tempos[i + 1]?.tick ?? Infinity);
      if (to > from) us += ((to - from) * tempos[i]!.us) / ppq;
    }
    return us;
  };

  // Bars, from the signatures. A signature that doesn't fall on a bar line starts at the next one.
  // One the app can't write (such as 1/16) is only a problem if a bar that is kept has it: a short empty bar before the drums is dropped.
  const last = hits.at(-1)!.tick;
  const spans: { start: number; len: number; time: TimeSig | null; sig: string }[] = [];
  let sigAt = 0;
  for (let start = 0; start <= last; ) {
    while (sigAt + 1 < sigs.length && sigs[sigAt + 1]!.tick <= start) sigAt++;
    const s = sigs[sigAt]!;
    const len = Math.round((s.num * ppq * 4) / s.den);
    spans.push({ start, len, time: appTime(s.num, s.den), sig: `${s.num}/${s.den}` });
    start += len;
  }

  // Ghost notes and accents are judged against how hard each pad is usually hit in this file.
  const usual: Partial<Record<Instrument, number>> = {};
  for (const inst of new Set(hits.map((h) => h.inst))) usual[inst] = median(hits.filter((h) => h.inst === inst).map((h) => h.velocity));
  const strength = (inst: Instrument, v: number) => {
    if (marked) return v <= GHOST ? 'g' : v >= ACCENT ? 'X' : 'x';
    const u = usual[inst]!;
    if (v <= 70 && v < u * 0.6) return 'g';
    if (v >= 100 && v >= u * 1.2) return 'X';
    return 'x';
  };

  let rough = 0;
  let clamped = false;
  let h = 0;
  const bars: (BarOut | { time: null; sig: string; lanes: BarOut['lanes'] })[] = spans.map(({ start, len, time, sig }) => {
    // A stroke a little before the bar line belongs to the bar it starts.
    const slack = len / 64;
    const inBar: typeof hits = [];
    while (h < hits.length && hits[h]!.tick < start + len - slack) inBar.push(hits[h++]!);
    // A bar the app can't write: marked as holding strokes if it has any, so it is refused below unless it comes before the drums.
    if (!time) return { time: null, sig, lanes: inBar.length ? { kick: 'x' } : {} };
    const counts = stepCounts(time);
    // The coarsest grid that puts every stroke within a sixth of a step of where it was played, and never more than a
    // 32nd note away, so a lone stroke late in a sparse bar isn't pulled onto a far-off beat. A stroke that would round
    // onto the next bar line doesn't fit the grid either.
    const fits = (c: number) =>
      inBar.every((x) => {
        const at = ((x.tick - start) * c) / len;
        const step = Math.round(at);
        return step < c && (Math.abs(at - step) * len) / c <= Math.min(len / c / 6, ppq / 8);
      });
    let n = counts.find(fits);
    if (n === undefined) {
      n = counts.at(-1)!;
      rough++;
    }
    const cells: Partial<Record<Instrument, { v: number; tick: number; grace?: boolean }[][]>> = {};
    for (const x of inBar) {
      // A stroke exactly halfway between two steps, such as the second of two 32nds, stays with the one before it.
      const step = Math.min(n - 1, Math.max(0, Math.ceil(((x.tick - start) * n) / len - 0.5)));
      ((cells[x.inst] ??= Array.from({ length: n }, () => []))[step]!).push({ v: x.velocity, tick: x.tick, grace: x.grace });
    }
    // An open hi-hat and a closed one on the same step is an open one.
    if (cells.openhat && cells.hihat) cells.openhat.forEach((c, i) => c.length && (cells.hihat![i] = []));
    const lanes: BarOut['lanes'] = {};
    for (const [inst, steps] of Object.entries(cells) as [Instrument, { v: number; tick: number; grace?: boolean }[][]][]) {
      const chars = steps.map((c) => {
        if (!c.length) return '-';
        // Strokes a hair apart are a flam or a drag; notes on the very same tick (one sound written twice, or two toms
        // that are the same pad here) are one stroke.
        // A file that marks its grace notes says where the flams are: other strokes sharing a step, such as a roll
        // too fast to write, are one stroke.
        const graces = c.filter((x) => x.grace).length;
        const apart = marked ? (graces && c.length > graces ? graces + 1 : 1) : new Set(c.map((x) => x.tick)).size;
        if (apart > 1 && GRACE_PADS.includes(inst)) return apart > 2 ? 'd' : 'f';
        const struck = c.filter((x) => !x.grace);
        return strength(inst, Math.max(...(struck.length ? struck : c).map((x) => x.v)));
      });
      if (chars.some((c) => c !== '-')) lanes[inst] = coarsest(chars, counts);
    }
    let quarters = ((len / ppq) * 60e6) / usBetween(start, start + len);
    const beatQuarters = (q: number) => (q * PPQ) / time.beat;
    if (beatQuarters(quarters) < MIN_BPM || beatQuarters(quarters) > MAX_BPM) {
      clamped = true;
      quarters = (Math.min(MAX_BPM, Math.max(MIN_BPM, beatQuarters(quarters))) * time.beat) / PPQ;
    }
    return { time, quarters, lanes };
  });
  if (rough) warnings.push({ code: 'rough', bars: rough });
  if (clamped) warnings.push({ code: 'tempo' });

  // Bars of silence before the drums come in are left out.
  const lead = bars.findIndex((b) => Object.keys(b.lanes).length);
  const firstBar = spans[lead]!.start;
  const unwritable = bars.slice(lead).find((b) => !b.time);
  if (unwritable && !unwritable.time) return { ok: false, problem: { code: 'time', sig: unwritable.sig } };
  const kept = bars.slice(lead) as BarOut[];
  // The song's signature is its first bar's, unless that bar is a pickup, shorter than the one after it; its tempo is where it starts.
  const [first, next] = [kept[0]!, kept[1]];
  const song = { time: next && first.time.len < next.time.len ? next.time : first.time, quarters: first.quarters };
  const round = (n: number) => Math.round(n * 10) / 10;
  const songBpm = round((song.quarters * PPQ) / song.time.beat);

  const written = kept.map((b) => {
    const out: Record<string, string | number> = Object.keys(b.lanes).length ? { ...b.lanes } : { kick: '-' };
    if (b.time.text !== song.time.text) out.time = b.time.text;
    // The bar's own tempo, counted in its own signature, when it is half a beat a minute or more away from the song's.
    if (Math.abs((b.quarters * PPQ) / song.time.beat - songBpm) >= 0.5) out.bpm = round((b.quarters * PPQ) / b.time.beat);
    return out;
  });

  const sections = splitSections(written, file, spans.slice(lead), firstBar, section);
  // The title is the file's name: a track's name is nearly always an instrument's ("Drumset", "Batterie", "Vocals").
  const title = name.slice(0, 80).trim() || 'Song';
  const text = songText({ format: SONG_FORMAT, version: SONG_VERSION, title, bpm: songBpm, time: song.time.text }, sections);
  const parsed = parseSong(text);
  if (!parsed.ok) return { ok: false, problem: { code: 'song', errors: parsed.errors } };
  return { ok: true, text, title, bars: parsed.bars, warnings };
}

interface SectionOut {
  name: string;
  repeat?: number;
  bars: Record<string, string | number>[];
}

const MAX_SECTIONS = 32;
const MAX_REPEAT = 32;

/** A stretch of bars written once and repeated, if it is a shorter stretch played over and over. */
function folded(name: string, bars: SectionOut['bars']): SectionOut {
  const keys = bars.map((b) => JSON.stringify(b));
  for (let p = 1; p < bars.length; p++) {
    if (bars.length % p || bars.length / p > MAX_REPEAT) continue;
    if (keys.every((k, i) => k === keys[i % p])) return { name, repeat: bars.length / p, bars: bars.slice(0, p) };
  }
  return { name, bars };
}

/** The file's markers make the sections. Without them, each run of one bar played again and again is a section, and so is each stretch between. */
function splitSections(bars: SectionOut['bars'], file: MidiFile, spans: { start: number }[], firstBar: number, name: (from: number, to: number) => string): SectionOut[] {
  const barAt = (tick: number) => {
    const i = spans.findIndex((s) => s.start >= tick);
    return i < 0 ? bars.length : i;
  };
  // A section that starts in the silence before the drums starts with them: an intro whose first bars are other instruments'.
  const named = file.markers.filter((m) => m.text);
  const before = named.filter((m) => m.tick < firstBar).at(-1);
  const marks = [...(before ? [{ ...before, tick: firstBar }] : []), ...named.filter((m) => m.tick >= firstBar)].map((m) => ({ bar: barAt(m.tick), text: m.text.slice(0, 40) }));
  const cuts = marks.filter((m, i) => m.bar < bars.length && marks.findIndex((o) => o.bar === m.bar) === i);
  if (cuts.length) {
    if (cuts[0]!.bar > 0) cuts.unshift({ bar: 0, text: name(1, cuts[0]!.bar) });
    if (cuts.length <= MAX_SECTIONS) return cuts.map((c, i) => folded(c.text, bars.slice(c.bar, cuts[i + 1]?.bar ?? bars.length)));
  }

  const keys = bars.map((b) => JSON.stringify(b));
  const runs: SectionOut[] = [];
  let loose: number | null = null;
  const flush = (to: number) => {
    if (loose !== null) runs.push({ name: name(loose + 1, to), bars: bars.slice(loose, to) });
    loose = null;
  };
  for (let i = 0; i < bars.length; ) {
    let j = i + 1;
    while (j < bars.length && keys[j] === keys[i] && j - i < MAX_REPEAT) j++;
    if (j - i >= 2) {
      flush(i);
      runs.push({ name: name(i + 1, j), repeat: j - i, bars: [bars[i]!] });
    } else loose ??= i;
    i = j;
  }
  flush(bars.length);
  if (runs.length <= MAX_SECTIONS) return runs;

  // Too many runs to keep apart: even stretches instead, each folded if it repeats.
  const size = Math.max(8, Math.ceil(bars.length / MAX_SECTIONS / 4) * 4);
  const out: SectionOut[] = [];
  for (let i = 0; i < bars.length; i += size) out.push(folded(name(i + 1, Math.min(bars.length, i + size)), bars.slice(i, i + size)));
  return out;
}

/** The song file, with each bar on a line of its own so it stays readable and small. */
function songText(head: Record<string, unknown>, sections: SectionOut[]): string {
  const lines = Object.entries(head).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
  const parts = sections.map((s) => {
    const meta = [`"name": ${JSON.stringify(s.name)}`, ...(s.repeat && s.repeat > 1 ? [`"repeat": ${s.repeat}`] : [])].join(', ');
    return `    { ${meta}, "bars": [\n${s.bars.map((b) => `      ${JSON.stringify(b)}`).join(',\n')}\n    ] }`;
  });
  return `{\n${lines.join('\n')}\n  "sections": [\n${parts.join(',\n')}\n  ]\n}\n`;
}
