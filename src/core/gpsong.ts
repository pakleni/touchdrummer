import { defaultNoteMap } from './midimap.ts';
import { ACCENT, type Converted, drumsToSong, GHOST, type MidiFile, type MidiNote, type MidiProblem, type MidiWarning } from './midisong.ts';
import { child, children, type El, parseXml, textAt } from './xml.ts';
import { isZip, unzip } from './zip.ts';

/**
 * Turns a Guitar Pro 7 or 8 file (.gp) into a song file. The score is written down rather than played, so its drums go
 * onto channel 10 at exactly the ticks the notation puts them, with its ghost notes, accents and grace notes as marked,
 * and the rest is what a MIDI file gets: bars from the signatures, sections from the score's own, the tempo map kept.
 * Repeats, alternate endings and simile marks are played out, and a pickup is a short bar; jumps such as D.S. al Coda are not.
 */

export type GpProblem =
  /** Not a Guitar Pro file at all. */
  | { code: 'not-gp' }
  /** An older Guitar Pro file (.gpx, .gp5 and before), which is laid out differently. */
  | { code: 'old-gp' }
  | Extract<MidiProblem, { code: 'no-drums' | 'time' | 'song' }>;

export type GpConverted = Extract<Converted, { ok: true }> | { ok: false; problem: GpProblem };

const PPQ = 960;

/** Quarter notes in each written value. */
const VALUES: Record<string, number> = { Whole: 4, Half: 2, Quarter: 1, Eighth: 1 / 2, '16th': 1 / 4, '32nd': 1 / 8, '64th': 1 / 16, '128th': 1 / 32, '256th': 1 / 64 };

/** What a tempo counts, by the number Guitar Pro gives it, in quarter notes: eighths, quarters, dotted quarters, halves, dotted halves. */
const TEMPO_UNITS = [1, 0.5, 1, 1.5, 2, 3];

const byId = (list: El | undefined, name: string) => new Map(children(list, name).map((e) => [e.attrs.id ?? '', e]));
const ids = (text: string) => text.split(/\s+/).filter((s) => s && s !== '-1');

/** A rhythm's length in ticks: its value, dots and tuplets. */
function ticksOf(rhythm: El | undefined): number {
  let q = VALUES[textAt(rhythm, 'NoteValue')] ?? 1;
  const dots = Number(child(rhythm, 'AugmentationDot')?.attrs.count ?? 0);
  q *= 2 - 1 / 2 ** dots;
  for (const tuplet of ['PrimaryTuplet', 'SecondaryTuplet']) {
    const t = child(rhythm, tuplet);
    const num = Number(t?.attrs.num);
    const den = Number(t?.attrs.den);
    if (num > 0 && den > 0) q *= den / num;
  }
  return q * PPQ;
}

interface MasterBar extends RepeatMarks {
  num: number;
  den: number;
  /** Each track's bar, by the track's place in the score. */
  bars: string[];
  section: string;
  jumps: boolean;
}

function masterBar(el: El): MasterBar {
  const [num, den] = textAt(el, 'Time').split('/').map(Number);
  const repeat = child(el, 'Repeat');
  return {
    num: num || 4,
    den: den || 4,
    bars: textAt(el, 'Bars').split(/\s+/),
    start: repeat?.attrs.start === 'true',
    end: repeat?.attrs.end === 'true' ? Math.max(2, Number(repeat.attrs.count) || 2) : 0,
    endings: ids(textAt(el, 'AlternateEndings')).map(Number),
    section: (textAt(el, 'Section', 'Text') || textAt(el, 'Section', 'Letter')).slice(0, 40),
    jumps: children(child(el, 'Directions'), 'Jump').length > 0,
  };
}

/** What the repeat order needs of a bar: whether a repeat starts or ends there, and which passes an alternate ending is for. */
export interface RepeatMarks {
  start: boolean;
  /** How many times the stretch ending here is played, if a repeat ends here (0 if none does). */
  end: number;
  /** The passes, from 1, this bar is played on, if it is an alternate ending. */
  endings: number[];
}

/** A stretch of bars that repeats: where it opens, its bars, and the bars that close it (a repeat can close more than once). */
interface Group {
  opening: number;
  bars: number[];
  closings: number[];
}

/**
 * The repeats in a score, as Guitar Pro plays them: a start mark opens a repeat, nested inside one still open; a repeat
 * with no start opens at the first bar; and once a repeat has closed, the bars after it stay in it until another
 * start mark, so "start, end, bar, end" goes round the whole stretch again.
 */
function groupsOf(bars: RepeatMarks[]): Group[] {
  const groupOf: Group[] = [];
  let current: Group | null = null;
  const open: Group[] = [];
  let opened = 0;
  bars.forEach((bar, i) => {
    if (bar.start) {
      if (current?.closings.length) {
        open.pop();
        opened--;
      }
      current = { opening: i, bars: [], closings: [] };
      open.push(current);
      opened++;
    } else if (!current) {
      current = { opening: i, bars: [], closings: [] };
      open.push(current);
    }
    current.bars.push(i);
    groupOf[i] = current;
    if (bar.end) {
      current.closings.push(i);
      // Nested repeats: an end closes the inner one, and the outer one carries on.
      if (opened > 1) {
        open.pop();
        opened--;
        current = open.at(-1) ?? null;
      }
    }
  });
  return groupOf;
}

/** A repeat being played: which pass it is on, and the alternate ending that bars after an ending carry on. */
class Repeat {
  readonly group: Group;
  private readonly bars: RepeatMarks[];
  private readonly withEndings: boolean;
  private pass = 0;
  /** Without endings, each closing counts its own repeats. */
  private readonly done: number[];
  private endings: number[] = [];
  constructor(group: Group, bars: RepeatMarks[]) {
    this.group = group;
    this.bars = bars;
    this.withEndings = group.bars.some((i) => bars[i]!.endings.length);
    this.done = group.closings.map(() => 0);
  }
  /** Whether a bar is played this time round: a bar with no ending of its own carries on the one before it. */
  played(i: number): boolean {
    if (this.bars[i]!.endings.length) this.endings = this.bars[i]!.endings;
    return !this.endings.length || this.endings.includes(this.pass + 1);
  }
  /** After a closing bar: go back to the opening, go on within the repeat, or go on with the repeat done. */
  back(i: number, played: boolean): 'back' | 'on' | 'done' {
    const closings = this.group.closings;
    const last = i === closings.at(-1);
    const count = this.bars[i]!.end;
    if (this.withEndings) {
      // A closing in an ending that isn't played this time is passed over, unless it is the last one: some files
      // only put the repeat sign on the last ending, and then it counts every time.
      if (!played && !last) return 'on';
      if (this.pass < count - 1) {
        this.pass++;
        this.endings = [];
        return 'back';
      }
      return last ? 'done' : 'on';
    }
    const k = closings.indexOf(i);
    if (k < 0) return 'on';
    if (this.done[k]! < count - 1) {
      this.done[k]!++;
      // A later closing goes round the earlier ones again.
      for (let j = 0; j < k; j++) this.done[j] = 0;
      this.endings = [];
      return 'back';
    }
    return last ? 'done' : 'on';
  }
}

/** The order the bars are played in, with repeats and alternate endings played out. Jumps such as D.S. are not followed. */
export function playedOrder(bars: RepeatMarks[]): number[] {
  const groupOf = groupsOf(bars);
  const order: number[] = [];
  const stack: Repeat[] = [];
  for (let i = 0; i < bars.length && order.length < 4000; ) {
    const group = groupOf[i]!;
    // Only a repeat that is closed somewhere is played as one, from its opening.
    if (group.closings.length && i === group.opening && !stack.some((r) => r.group === group)) stack.push(new Repeat(group, bars));
    const repeat = stack.at(-1);
    const played = !repeat || repeat.played(i);
    if (played) order.push(i);
    if (repeat && bars[i]!.end > 1) {
      const next = repeat.back(i, played);
      if (next === 'back') {
        i = repeat.group.opening;
        continue;
      }
      if (next === 'done') stack.pop();
    }
    i++;
  }
  return order;
}

/** Reads the score in a .gp file and returns its drums as a MIDI file would have them. */
async function readGp(bytes: Uint8Array): Promise<{ file: MidiFile; title: string; dropped: Map<number, { name: string; count: number }>; jumps: boolean }> {
  const head = new TextDecoder().decode(bytes.subarray(0, 32));
  if (/^BCF[SZ]/.test(head) || head.includes('FICHIER GUITAR PRO')) throw { code: 'old-gp' } satisfies GpProblem;
  let gpif: El;
  try {
    if (!isZip(bytes)) throw new Error('not a zip archive');
    const score = await unzip(bytes, 'Content/score.gpif');
    if (!score) throw new Error('no score');
    gpif = parseXml(new TextDecoder().decode(score));
    if (gpif.name !== 'GPIF') throw new Error('not a score');
  } catch {
    throw { code: 'not-gp' } satisfies GpProblem;
  }

  const rhythms = byId(child(gpif, 'Rhythms'), 'Rhythm');
  const notes = byId(child(gpif, 'Notes'), 'Note');
  const beats = byId(child(gpif, 'Beats'), 'Beat');
  const voices = byId(child(gpif, 'Voices'), 'Voice');
  const barEls = byId(child(gpif, 'Bars'), 'Bar');
  const ticks = new Map([...rhythms].map(([id, r]) => [id, ticksOf(r)]));

  // The drum tracks, each with its sounds in the order its notes count them, as General MIDI notes and by name.
  const map = defaultNoteMap();
  const kits = children(child(gpif, 'Tracks'), 'Track').flatMap((track, at) => {
    const set = child(track, 'InstrumentSet');
    if (textAt(set, 'Type') !== 'drumKit' && textAt(track, 'MidiConnection', 'PrimaryChannel') !== '9') return [];
    const sounds = children(child(set, 'Elements'), 'Element').flatMap((el) =>
      children(child(el, 'Articulations'), 'Articulation').map((a) => ({ midi: Number(textAt(a, 'OutputMidiNumber')), name: textAt(el, 'Name') || textAt(a, 'Name') })),
    );
    return [{ at, sounds }];
  });

  const masters = children(child(gpif, 'MasterBars'), 'MasterBar').map(masterBar);

  /** A track's bar at a place in the score, or the one a simile mark (%) there repeats: one bar back, or two for a two-bar mark. */
  const written = (track: number, m: number): El | undefined => {
    for (let guard = 0; m >= 0 && guard < masters.length; guard++) {
      const bar = barEls.get(masters[m]!.bars[track] ?? '');
      const mark = textAt(bar, 'SimileMark');
      if (!mark) return bar;
      m -= mark === 'Simple' ? 1 : 2;
    }
    return undefined;
  };
  /** How long a voice's beats take; grace notes take none. */
  const voiceTicks = (v: string) =>
    ids(textAt(voices.get(v), 'Beats')).reduce((n, id) => {
      const beat = beats.get(id);
      return textAt(beat, 'GraceNotes') ? n : n + (ticks.get(child(beat, 'Rhythm')?.attrs.ref ?? '') ?? PPQ);
    }, 0);
  // A score that starts on a pickup has a first bar only as long as what is written in it.
  const pickup =
    masters.length && child(child(gpif, 'MasterTrack'), 'Anacrusis')
      ? Math.max(0, ...masters[0]!.bars.flatMap((_, track) => ids(textAt(written(track, 0), 'Voices')).map(voiceTicks)))
      : 0;
  const order = playedOrder(masters);
  const file: MidiFile = { ppq: PPQ, notes: [], tempos: [], sigs: [], markers: [], name: null };
  const dropped = new Map<number, { name: string; count: number }>();
  const tempos = children(child(child(gpif, 'MasterTrack'), 'Automations'), 'Automation').filter((a) => textAt(a, 'Type') === 'Tempo');
  const seen = new Set<number>();
  let start = 0;
  for (const m of order) {
    const bar = masters[m]!;
    const full = (bar.num * 4 * PPQ) / bar.den;
    const len = m === 0 && pickup > 0 && pickup < full ? pickup : full;
    // A pickup is written as a short bar of its own: as many quarters, eighths or sixteenths as it holds.
    const den = len === full ? bar.den : [4, 8, 16].find((d) => Number.isInteger((len * d) / (4 * PPQ))) ?? 16;
    const num = len === full ? bar.num : Math.round((len * den) / (4 * PPQ));
    const last = file.sigs.at(-1);
    if (!last || last.num !== num || last.den !== den) file.sigs.push({ tick: start, num, den });
    // A section is named where it is first reached: a repeat played again stays in it.
    if (bar.section && !seen.has(m)) file.markers.push({ tick: start, text: bar.section });
    seen.add(m);
    for (const a of tempos) {
      if (Number(textAt(a, 'Bar')) !== m) continue;
      const [bpm, unit] = textAt(a, 'Value').split(/\s+/).map(Number);
      const quarters = (bpm ?? 0) * (TEMPO_UNITS[unit ?? 2] ?? 1);
      if (quarters > 0) file.tempos.push({ tick: start + Math.min(1, Math.max(0, Number(textAt(a, 'Position')) || 0)) * len, us: 60e6 / quarters });
    }
    for (const kit of kits) {
      for (const v of ids(textAt(written(kit.at, m), 'Voices'))) {
        let at = start;
        /** Grace notes wait for the beat they lead into, and sound a hair before it. */
        let grace: MidiNote[] = [];
        for (const id of ids(textAt(voices.get(v), 'Beats'))) {
          const beat = beats.get(id);
          const isGrace = textAt(beat, 'GraceNotes') !== '';
          const hits: MidiNote[] = [];
          for (const nid of ids(textAt(beat, 'Notes'))) {
            const note = notes.get(nid);
            if (child(note, 'Tie')?.attrs.destination === 'true') continue;
            const art = textAt(note, 'InstrumentArticulation');
            const sound = art ? kit.sounds[Number(art)] : undefined;
            const midiProp = children(child(note, 'Properties'), 'Property').find((p) => p.attrs.name === 'Midi');
            const midi = sound?.midi || Number(textAt(midiProp, 'Number'));
            if (!map[midi]) {
              const was = dropped.get(midi);
              dropped.set(midi, { name: sound?.name ?? '', count: (was?.count ?? 0) + 1 });
              continue;
            }
            const accent = Number(textAt(note, 'Accent')) & 0x0c;
            const ghost = textAt(note, 'AntiAccent') !== '';
            hits.push({ tick: at, note: midi, velocity: ghost || isGrace ? GHOST : accent ? ACCENT : 90, channel: 9 });
          }
          if (isGrace) {
            grace.push(...hits);
            continue;
          }
          grace.forEach((g, i) => file.notes.push({ ...g, tick: at - (grace.length - i), grace: true }));
          grace = [];
          file.notes.push(...hits);
          at += ticks.get(child(beat, 'Rhythm')?.attrs.ref ?? '') ?? PPQ;
        }
      }
    }
    start += len;
  }
  file.notes.sort((a, b) => a.tick - b.tick);
  return { file, title: textAt(child(gpif, 'Score'), 'Title'), dropped, jumps: masters.some((b) => b.jumps) };
}

/**
 * Converts a .gp file to a song file's text. The title is the score's, or `name` (the file's) if it has none, and
 * `section` names the parts of a score with no sections of its own, by the bars they take, counted from 1.
 */
export async function gpToSong(bytes: Uint8Array, name: string, section: (from: number, to: number) => string): Promise<GpConverted> {
  let read: Awaited<ReturnType<typeof readGp>>;
  try {
    read = await readGp(bytes);
  } catch (e) {
    if (e && typeof e === 'object' && 'code' in e) return { ok: false, problem: e as GpProblem };
    return { ok: false, problem: { code: 'not-gp' } };
  }
  const warnings: MidiWarning[] = [];
  if (read.dropped.size) {
    const notes = [...read.dropped.keys()].sort((a, b) => a - b);
    const names = [...new Set(notes.map((n) => read.dropped.get(n)!.name).filter(Boolean))];
    const count = [...read.dropped.values()].reduce((n, d) => n + d.count, 0);
    warnings.push({ code: 'dropped', count, notes, ...(names.length ? { names } : {}) });
  }
  if (read.jumps) warnings.push({ code: 'jumps' });
  const r = drumsToSong(read.file, read.title || name, section, { warnings, marked: true });
  if (r.ok) return r;
  return { ok: false, problem: r.problem as GpProblem };
}
