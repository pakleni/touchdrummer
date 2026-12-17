import { BAR, type Bar, type Dynamic, type Instrument, type Note, type Phrase, PPQ, SIXTEENTH, sortNotes } from './music.ts';
import { fillSkill, tagBar } from './elements.ts';
import { FILLS, GROOVES, RESOLVES } from './grooves.ts';

/**
 * One string per pad; "|" separates bars. Each bar is cut into equal steps
 * (8 = eighths, 16 = sixteenths, 12 = triplets).
 * x hit, X accent, g ghost, f flam, d drag, - rest.
 */
export interface PhraseSpec {
  id: string;
  lanes: Partial<Record<Instrument, string>>;
  /** A fill starts on this beat (1-4) of the first bar; the second bar resolves it. */
  fillFrom?: number;
  /** Bar length in ticks and the time signature, for a bar that isn't 4/4. */
  len?: number;
  time?: string;
}

const SYMBOLS: Record<string, { dyn: Dynamic; grace?: 1 | 2 }> = {
  x: { dyn: 'normal' },
  X: { dyn: 'accent' },
  g: { dyn: 'ghost' },
  f: { dyn: 'normal', grace: 1 },
  d: { dyn: 'normal', grace: 2 },
};

export function parsePhrase(spec: PhraseSpec): Phrase {
  const lanes = Object.entries(spec.lanes) as [Instrument, string][];
  const len = spec.len ?? BAR;
  const count = lanes[0]![1].split('|').length;
  const bars: Bar[] = Array.from({ length: count }, () => ({ notes: [], source: spec.id }));
  for (const [inst, text] of lanes) {
    const written = text.replace(/\s/g, '').split('|');
    if (written.length !== count) throw new Error(`${spec.id}: ${inst} has ${written.length} bars, expected ${count}`);
    written.forEach((steps, b) => {
      if (!steps.length || len % steps.length !== 0) throw new Error(`${spec.id}: ${inst} bar has ${steps.length} steps`);
      const size = len / steps.length;
      [...steps].forEach((ch, i) => {
        if (ch === '-') return;
        const s = SYMBOLS[ch];
        if (!s) throw new Error(`${spec.id}: bad symbol "${ch}"`);
        const note: Note = { tick: i * size, inst, dyn: s.dyn, els: [], ...(s.grace ? { grace: s.grace } : {}) };
        bars[b]!.notes.push(note);
      });
    });
  }
  if (spec.fillFrom !== undefined) bars[0]!.fillFrom = (spec.fillFrom - 1) * PPQ;
  for (const bar of bars) {
    if (len !== BAR) bar.len = len;
    // A signature as long as 4/4, such as 2/2, still keeps its name.
    if (spec.time) bar.time = spec.time;
  }
  bars.forEach((bar, i) => {
    // The hand that plays a flam or drag has left the cymbal for that stroke (and, for a drag, the sixteenth before it).
    const left = new Set(bar.notes.filter((n) => n.grace).flatMap((n) => (n.grace === 2 ? [n.tick, n.tick - SIXTEENTH] : [n.tick])));
    bar.notes = bar.notes.filter((n) => !(left.has(n.tick) && (n.inst === 'hihat' || n.inst === 'openhat' || n.inst === 'ride')));
    sortNotes(bar.notes);
    tagBar(bar, { resolve: spec.fillFrom !== undefined && i === 1 ? fillSkill(bars[0]!.fillFrom!) : undefined });
  });
  return bars;
}

export const SPECS: PhraseSpec[] = [
  // The first three elements
  { id: 'basic-1', lanes: { hihat: 'xxxxxxxx', snare: '--x---x-', kick: 'x---x---' } },
  { id: 'basic-2', lanes: { hihat: 'xxxxxxxx', snare: '--x---x-', kick: 'x-------' } },
  { id: 'basic-3', lanes: { hihat: 'xxxxxxxx', snare: '--x---x-', kick: 'x-x-x-x-' } },
  { id: 'basic-4', lanes: { hihat: 'xxxxxxxx', snare: '--x---x-', kick: 'x---x-x-' } },
  // Kick on the "&"
  { id: 'kick-and-1', lanes: { hihat: 'xxxxxxxx', snare: '--x---x-', kick: 'x--xx---' } },
  { id: 'kick-and-2', lanes: { hihat: 'xxxxxxxx', snare: '--x---x-', kick: 'x--xx--x' } },
  { id: 'kick-and-3', lanes: { hihat: 'xxxxxxxx', snare: '--x---x-', kick: 'x---xx--' } },
  { id: 'kick-and-4', lanes: { hihat: 'xxxxxxxx', snare: '--x---x-', kick: 'xx--x--x' } },
  // Crash on 1
  { id: 'crash-1', lanes: { crash: 'x-------', hihat: '-xxxxxxx', snare: '--x---x-', kick: 'x---x---' } },
  { id: 'crash-2', lanes: { crash: 'x-------', hihat: '-xxxxxxx', snare: '--x---x-', kick: 'x--xx---' } },
  // Snare on the "&"
  { id: 'snare-and-1', lanes: { hihat: 'xxxxxxxx', snare: '--x--xx-', kick: 'x---x---' } },
  { id: 'snare-and-2', lanes: { hihat: 'xxxxxxxx', snare: '--xx--x-', kick: 'x---x---' } },
  // Hi-hat 16ths
  { id: 'hat16-1', lanes: { hihat: 'xxxx-xxxxxxx-xxx', snare: '----x-------x---', kick: 'x-------x-------' } },
  { id: 'hat16-2', lanes: { hihat: 'xxxx-xxxxxxx-xxx', snare: '----x-------x---', kick: 'x-----x-x-x-----' } },
  { id: 'hat16-3', lanes: { hihat: 'xxxx-xxxxxxx-xxx', snare: '----x-------x---', kick: 'x-------x-----x-' } },
  // Kick on "e" / "a"
  { id: 'kick-ea-1', lanes: { hihat: 'xxxxxxxx', snare: '--x---x-', kick: 'x--x----x-------' } },
  { id: 'kick-ea-2', lanes: { hihat: 'x-x-x-x-x-x-x-x-', snare: '----x-------x---', kick: 'x--x----x--x----' } },
  { id: 'kick-ea-3', lanes: { hihat: 'x-x-x-x-x-x-x-x-', snare: '----x-------x---', kick: 'x-x--x--x-x-----' } },
  // Snare 16th runs
  { id: 'snare16-1', lanes: { hihat: 'xxxxxx--', snare: '----x-------xxxx', kick: 'x---x---' } },
  { id: 'snare16-2', lanes: { hihat: 'xxxxxx--', snare: '----x-------xxxx', kick: 'x--xx---' } },
  // Toms
  { id: 'toms-1', lanes: { hihat: 'xxxxxxx-', snare: '--x---x-', kick: 'x---x---', tom1: '--------------x-', tom2: '---------------x' } },
  { id: 'toms-2', lanes: { hihat: 'xxxxxx--', snare: '--x-----', kick: 'x---x---', tom1: '--------------x-', tom2: '---------------x' } },
  // Fills resolving to crash (first bar only; the resolving bar is added below)
  { id: 'fill-8', fillFrom: 3, lanes: { hihat: 'xxxx----', snare: '--x-xxxx', kick: 'x-------' } },
  { id: 'fill-16', fillFrom: 4, lanes: { hihat: 'xxxxxx--', snare: '----x-------xxxx', kick: 'x---x---' } },
  { id: 'fill-toms-1', fillFrom: 3, lanes: { hihat: 'xxxx----', snare: '--x-x-x-', tom1: '-----x-x', kick: 'x-------' } },
  { id: 'fill-toms-2', fillFrom: 3, lanes: { hihat: 'xxxx----', snare: '--x-x---', tom1: '-----x--', tom2: '------x-', floor: '-------x', kick: 'x-------' } },
  { id: 'fill-around', fillFrom: 3, lanes: { hihat: 'xxxx----', snare: '----x---xx------', tom1: '----------xx----', tom2: '------------xx--', floor: '--------------xx', kick: 'x---------------' } },
  { id: 'fill-full', fillFrom: 1, lanes: { snare: 'xxxx------------', tom1: '----xxxx--------', tom2: '--------xxxx----', floor: '------------xxxx', kick: 'x---------------' } },
  { id: 'fill-trip', fillFrom: 3, lanes: { hihat: 'xxxx----', snare: '---x--xxx---', tom2: '---------xxx', kick: 'x-------' } },
  // Open hi-hat
  { id: 'open-1', lanes: { hihat: 'xxxxxxx-', openhat: '-------x', snare: '--x---x-', kick: 'x---x---' } },
  { id: 'open-2', lanes: { hihat: 'x-x-x-x-', openhat: '-x-x-x-x', snare: '--x---x-', kick: 'x-x-x-x-' } },
  // Ride / bell
  { id: 'ride-1', lanes: { ride: 'xxxxxxxx', snare: '--x---x-', kick: 'x---x---' } },
  { id: 'ride-2', lanes: { ride: 'xxxxxxxx', snare: '--x---x-', kick: 'x--x---x' } },
  // Ghost notes
  { id: 'ghost-1', lanes: { hihat: 'x-x-x-x-x-x-x-x-', snare: '----x--g----x--g', kick: 'x-x-------x-----' } },
  { id: 'ghost-2', lanes: { hihat: 'x-x-x-x-x-x-x-x-', snare: '----xg-g----xg-g', kick: 'x-------x-------' } },
  // Accents
  { id: 'accent-1', lanes: { hihat: 'XxxxXxxx', snare: '--x---x-', kick: 'x---x---' } },
  { id: 'accent-2', lanes: { hihat: 'xxxxxxxx', snare: '--X---X-', kick: 'x---x---' } },
  { id: 'accent-3', lanes: { hihat: 'Xxxx-xxxXxxx-xxx', snare: '----x-------x---', kick: 'x-------x-------' } },
  // Hi-hat foot
  { id: 'pedal-1', lanes: { ride: 'xxxxxxxx', pedal: '--x---x-', snare: '--x---x-', kick: 'x---x---' } },
  { id: 'pedal-2', lanes: { hihat: 'xxxxxxxx', pedal: 'x-x-x-x-', snare: '--x---x-', kick: 'x---x---' } },
  // Kick doubles
  { id: 'dkick-1', lanes: { hihat: 'xxxxxxxx', snare: '--x---x-', kick: 'xx------x-------' } },
  { id: 'dkick-2', lanes: { hihat: 'xxxxxxxx', snare: '--x---x-', kick: 'x-----xx------x-' } },
  // Triplets / shuffle
  { id: 'shuffle-1', lanes: { hihat: 'x-xx-xx-xx-x', snare: '---x-----x--', kick: 'x-----x-----' } },
  { id: 'shuffle-2', lanes: { hihat: 'x-xx-xx-xx-x', snare: '---x-----x--', kick: 'x--x--x--x--' } },
  { id: 'trip-1', lanes: { hihat: 'xxxxxxxxxxxx', snare: '---x-----x--', kick: 'x-----x-----' } },
  // Flams / drags
  { id: 'flam-1', lanes: { hihat: 'xxxxxxxx', snare: '--f---f-', kick: 'x---x---' } },
  { id: 'flam-2', lanes: { hihat: 'xxxxxxxx', snare: '--x---d-', kick: 'x---x---' } },
  { id: 'flam-3', lanes: { hihat: 'xxxxxxxx', snare: '--d---d-', kick: 'x---x---' } },
  // The rest, filed by element in grooves.ts. "+" marks them as held to that element.
  ...Object.entries(GROOVES).flatMap(([element, list]) => list.map((lanes, i) => ({ id: `${element}+${i + 1}`, lanes }))),
  ...(() => {
    const counts: Record<string, number> = {};
    return FILLS.map((fill) => {
      const skill = fillSkill((fill.fillFrom - 1) * PPQ);
      counts[skill] = (counts[skill] ?? 0) + 1;
      return { id: `${skill}+${counts[skill]}`, ...fill };
    });
  })(),
];

/** Every curated phrase, tagged and ready to use. */
export const PHRASES: Phrase[] = [];

// Fill phrases are written with their first bar only; the resolving bar is added here.
let fills = 0;
for (const spec of SPECS) {
  if (spec.fillFrom === undefined) {
    PHRASES.push(parsePhrase(spec));
    continue;
  }
  const lanes: PhraseSpec['lanes'] = {};
  for (const [inst, text] of Object.entries(spec.lanes) as [Instrument, string][]) lanes[inst] = text;
  const withResolve: PhraseSpec['lanes'] = {};
  const resolve = RESOLVES[fills++ % RESOLVES.length]!;
  const all = new Set<Instrument>([...(Object.keys(lanes) as Instrument[]), ...(Object.keys(resolve) as Instrument[])]);
  for (const inst of all) {
    const first = lanes[inst];
    const second = resolve[inst];
    const width = first?.length ?? second?.length ?? 8;
    withResolve[inst] = `${first ?? '-'.repeat(width)}|${second ?? '-'.repeat(width)}`;
  }
  PHRASES.push(parsePhrase({ ...spec, lanes: withResolve }));
}
