import { barElements, ELEMENTS, fillSkill, handClashes, isPlayable, tagBar } from './elements.ts';
import { PHRASES } from './library.ts';
import { at16, BAR, type Bar, type Dynamic, EIGHTH, type Instrument, type Note, type Phrase, PPQ, SIXTEENTH, sortNotes, TRIPLET } from './music.ts';
import { makeRng, pick, type Rng } from './rng.ts';
import type { BarPick } from './scoring.ts';

/** Builds one bar note by note, with helpers for the moves a drummer makes. */
class Builder {
  notes: Note[] = [];
  fillFrom?: number;

  add(tick: number, inst: Instrument, dyn: Dynamic = 'normal', grace?: 1 | 2) {
    if (this.has(tick, inst)) return;
    this.notes.push({ tick, inst, dyn, els: [], ...(grace ? { grace } : {}) });
  }
  remove(tick: number, ...insts: Instrument[]) {
    this.notes = this.notes.filter((n) => !(n.tick === tick && insts.includes(n.inst)));
  }
  has(tick: number, inst: Instrument) {
    return this.notes.some((n) => n.tick === tick && n.inst === inst);
  }
  busy(tick: number) {
    return this.notes.some((n) => n.tick === tick);
  }
  /** Drop everything from a tick onward. */
  cut(from: number) {
    this.notes = this.notes.filter((n) => n.tick < from);
  }
  bar(source: string): Bar {
    // Whatever the hands can't reach, such as the hat under a snare run, is left out.
    const clashes = new Set(handClashes(this.notes));
    const bar: Bar = { notes: sortNotes(this.notes.filter((n) => !clashes.has(n))), source };
    if (this.fillFrom !== undefined) bar.fillFrom = this.fillFrom;
    return bar;
  }
}

type Time = 'hat8' | 'hat16' | 'ride' | 'crashride' | 'shuffle' | 'trip12';
const BEATS = [0, 1, 2, 3];
const AND_TICKS = BEATS.map((b) => at16(b, 2));
const EA_TICKS = BEATS.flatMap((b) => [at16(b, 1), at16(b, 3)]);
const BEAT_TICKS = BEATS.map((b) => at16(b));
/** The second and third notes of each beat's eighth-note triplet. */
const TRIPLET_TICKS = BEATS.flatMap((b) => [b * PPQ + TRIPLET, b * PPQ + 2 * TRIPLET]);

const some = <T>(rng: Rng, items: T[], count: number): T[] => {
  const pool = [...items];
  const out: T[] = [];
  while (out.length < count && pool.length) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]!);
  return out;
};

interface Feature {
  element: string;
  /** Whether the feature fits the chosen way of keeping time. */
  fits: (time: Time) => boolean;
  apply: (b: Builder, time: Time, rng: Rng) => void;
}

const binary = (t: Time) => t !== 'shuffle' && t !== 'trip12';
/** Where a single crash falls and the drum under it. The shares are percentages. */
const CRASHES: { share: number; ticks: number[]; drum?: Instrument }[] = [
  { share: 55, ticks: [0], drum: 'kick' },
  { share: 20, ticks: [at16(2), at16(2), at16(1), at16(3), at16(2, 2), at16(3, 2)], drum: 'kick' },
  { share: 15, ticks: [at16(1), at16(3)], drum: 'snare' },
  { share: 7, ticks: [0, at16(2)] },
  { share: 2, ticks: AND_TICKS },
  // Needs the snare on the "&" to be open; until then such a bar is turned down.
  { share: 1, ticks: AND_TICKS, drum: 'snare' },
];
/** Whether every crash hit in a bar has the kick under it. */
const kickCrashesOnly = (bar: Bar) =>
  bar.notes.every((n) => n.inst !== 'crash' || !n.els.includes('crash1') || bar.notes.some((k) => k.inst === 'kick' && k.tick === n.tick));
const cymbal = (time: Time): Instrument => (time === 'ride' ? 'ride' : time === 'crashride' ? 'crash' : 'hihat');

const FEATURES: Feature[] = [
  {
    element: 'kick-and',
    fits: binary,
    apply: (b, _t, rng) => some(rng, AND_TICKS, 1 + (rng() < 0.4 ? 1 : 0)).forEach((t) => b.add(t, 'kick')),
  },
  {
    element: 'crash1',
    fits: (t) => t !== 'crashride',
    apply: (b, time, rng) => {
      // A crash hit in place of the cymbal playing there. Mostly on 1 with the kick, then elsewhere with
      // the kick, then on 2 or 4 with the snare, rarely bare, and rarest off the beat without a kick.
      const kind = pick(rng, CRASHES, (c) => c.share);
      const at = some(rng, binary(time) ? kind.ticks : kind.ticks.filter((t) => t % PPQ === 0), 1)[0];
      if (at === undefined) return;
      b.remove(at, 'hihat', 'ride', 'kick');
      b.add(at, 'crash');
      if (kind.drum) b.add(at, kind.drum);
    },
  },
  {
    element: 'snare-and',
    fits: binary,
    apply: (b, _t, rng) => {
      const free = AND_TICKS.filter((t) => !b.has(t, 'kick') && !b.has(t, 'snare'));
      some(rng, free, 1).forEach((t) => b.add(t, 'snare'));
    },
  },
  {
    element: 'kick-ea',
    fits: binary,
    apply: (b, _t, rng) => {
      const free = EA_TICKS.filter((t) => !b.has(t, 'snare'));
      some(rng, free, 1 + (rng() < 0.4 ? 1 : 0)).forEach((t) => b.add(t, 'kick'));
    },
  },
  {
    element: 'snare16',
    fits: binary,
    apply: (b) => {
      // A run on the last beat with both hands; the cymbal makes way for it.
      for (const t of [at16(3, 1), at16(3, 2), at16(3, 3)]) b.add(t, 'snare');
    },
  },
  // Each tom is its own skill, and a bar only reaches for the toms already open.
  ...(
    [
      ['tom-high', 'tom1', 'tom1'],
      ['tom-mid', 'tom1', 'tom2'],
      ['tom-floor', 'tom2', 'floor'],
    ] as const
  ).map(
    ([element, first, second]): Feature => ({
      element,
      fits: binary,
      apply: (b) => {
        if (b.has(at16(3, 2), 'snare')) return;
        b.remove(at16(3, 2), 'hihat', 'ride');
        b.remove(at16(3, 3), 'hihat', 'ride');
        b.add(at16(3, 2), first);
        b.add(at16(3, 3), second);
      },
    }),
  ),
  {
    element: 'open',
    fits: (t) => t === 'hat8' || t === 'hat16',
    apply: (b, _t, rng) => {
      // Mostly on the "&", sometimes on an "e" or "a" instead.
      const t = some(rng, rng() < 0.3 ? EA_TICKS : AND_TICKS, 1)[0]!;
      b.remove(t, 'hihat');
      b.add(t, 'openhat');
    },
  },
  {
    element: 'halftime',
    fits: (t) => t === 'hat8' || t === 'hat16',
    apply: (b, time) => {
      // The snare moves from 2 and 4 to 3, and the hand that was on it goes back to the hat.
      for (const t of [at16(1), at16(3)]) {
        b.remove(t, 'snare', 'kick');
        if (time === 'hat16') b.add(t, 'hihat');
      }
      b.remove(at16(2), 'kick');
      b.add(at16(2), 'snare');
    },
  },
  {
    element: 'ghost',
    fits: () => true,
    apply: (b, time, rng) => {
      const spots = time === 'shuffle' || time === 'trip12' ? TRIPLET_TICKS : EA_TICKS;
      const free = spots.filter((t) => !b.has(t, 'snare') && !b.has(t, 'kick'));
      some(rng, free, 1 + Math.floor(rng() * 3)).forEach((t) => b.add(t, 'snare', 'ghost'));
    },
  },
  {
    element: 'accent',
    fits: () => true,
    apply: (b, time, rng) => {
      const inst = cymbal(time);
      const beats = some(rng, [0, at16(2)], 1 + (rng() < 0.5 ? 1 : 0));
      for (const n of b.notes) if (n.inst === inst && beats.includes(n.tick)) n.dyn = 'accent';
      if (!b.notes.some((n) => n.dyn === 'accent')) for (const n of b.notes) if (n.inst === 'snare' && n.tick === at16(1)) n.dyn = 'accent';
    },
  },
  {
    element: 'pedal',
    // The foot is for riding: under a hat the hand keeps closed, it would chick against its own cymbal.
    fits: (t) => t === 'ride' || t === 'crashride',
    apply: (b, _t, rng) => {
      for (const t of rng() < 0.5 ? [at16(1), at16(3)] : BEAT_TICKS) b.add(t, 'pedal');
    },
  },
  {
    element: 'dkick',
    fits: binary,
    apply: (b, _t, rng) => {
      const start = some(rng, [0, at16(0, 2), at16(1, 2), at16(2), at16(2, 2), at16(3)], 1)[0]!;
      if (b.has(start, 'kick') && b.has(start + SIXTEENTH, 'kick')) return;
      b.add(start, 'kick');
      b.add(start + SIXTEENTH, 'kick');
    },
  },
  {
    element: 'grace',
    fits: () => true,
    apply: (b, _t, rng) => {
      // Flams in one bar, drags in another. Flams are far more common, so they get three bars in four.
      const grace = rng() < 0.75 ? 1 : 2;
      for (const n of [...b.notes]) {
        if (n.inst !== 'snare' || n.dyn !== 'normal' || (n.tick !== at16(1) && n.tick !== at16(3)) || !(rng() < 0.6 || n.tick === at16(3))) continue;
        // The hand that flams isn't on the cymbal then, and a crash keeps the hand it has.
        if (b.has(n.tick, 'crash')) continue;
        n.grace = grace;
        b.remove(n.tick, 'hihat', 'openhat', 'ride');
        if (grace === 2) b.remove(n.tick - SIXTEENTH, 'hihat', 'openhat', 'ride');
      }
    },
  },
];

function skeleton(time: Time): Builder {
  const b = new Builder();
  const hat = cymbal(time);
  if (time === 'hat8' || time === 'ride' || time === 'crashride') for (let t = 0; t < BAR; t += EIGHTH) b.add(t, hat);
  if (time === 'hat16') for (let t = 0; t < BAR; t += SIXTEENTH) b.add(t, hat);
  if (time === 'shuffle') for (let beat = 0; beat < 4; beat++) for (const o of [0, 2 * TRIPLET]) b.add(beat * PPQ + o, hat);
  if (time === 'trip12') for (let t = 0; t < BAR; t += TRIPLET) b.add(t, hat);
  b.add(0, 'kick');
  b.add(at16(2), 'kick');
  b.add(at16(1), 'snare');
  b.add(at16(3), 'snare');
  // With sixteenths the same hand plays the snare, so the hat leaves it a gap.
  if (time === 'hat16') {
    b.remove(at16(1), 'hihat');
    b.remove(at16(3), 'hihat');
  }
  return b;
}

const FEATURE_OF: Record<string, Feature> = Object.fromEntries(FEATURES.map((f) => [f.element, f]));
const ATTEMPTS = 40;

/** Check a freshly built bar: every stroke tagged, only unlocked elements, and playable. */
function acceptable(bar: Bar, unlocked: Set<string>, target?: string, resolve?: string): boolean {
  tagBar(bar, { resolve });
  if (!isPlayable(bar)) return false;
  if (bar.notes.some((n) => n.els.length === 0)) return false;
  const elements = barElements(bar);
  for (const e of elements) if (!unlocked.has(e)) return false;
  return !target || elements.has(target);
}

/** Make a bar from scratch that practises `target` using only unlocked elements. */
export function generateBar(rng: Rng, unlocked: Set<string>, target?: string, plain = false): Bar | null {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const times: Time[] = ['hat8'];
    if (unlocked.has('hat16')) times.push('hat16');
    // Keeping time on the ride and on the crash are both the ride skill.
    if (unlocked.has('ride')) times.push('ride', 'crashride');
    if (unlocked.has('trip')) times.push('trip12');
    if (unlocked.has('shuffle')) times.push('shuffle');
    let time: Time;
    if (target === 'hat16') time = 'hat16';
    else if (target === 'ride') time = rng() < 0.3 ? 'crashride' : 'ride';
    else if (target === 'trip') time = 'trip12';
    else if (target === 'shuffle') time = 'shuffle';
    else if (target === 'hat8') time = 'hat8';
    else time = pick(rng, times, (t) => (t === 'hat8' ? 3 : 1));

    const b = skeleton(time);
    if (time !== 'hat16' && rng() < 0.2) {
      for (const t of [at16(1), at16(3)]) b.add(t, 'kick');
    }
    const wanted = target && FEATURE_OF[target];
    const extra = FEATURES.filter((f) => unlocked.has(f.element) && f.fits(time) && f.element !== target);
    const chosen = [...(wanted && wanted.fits(time) ? [wanted] : []), ...some(rng, extra, rng() < 0.5 ? 1 : 0)];
    if (wanted && !wanted.fits(time)) continue;
    for (const f of chosen) f.apply(b, time, rng);
    // The crash is always the last thing on its beat.
    const bar = b.bar(`gen-${target ?? 'mix'}`);
    if (acceptable(bar, unlocked, target) && (!plain || kickCrashesOnly(bar))) return bar;
  }
  return null;
}

const FILL_CELLS = {
  eighths: [0, EIGHTH],
  sixteenths: [0, SIXTEENTH, 2 * SIXTEENTH, 3 * SIXTEENTH],
  triplets: [0, TRIPLET, 2 * TRIPLET],
  mixed: [0, 2 * SIXTEENTH, 3 * SIXTEENTH],
  // Broken-up sixteenths, with a gap before or after the middle stroke.
  xx_x: [0, SIXTEENTH, 3 * SIXTEENTH],
  _xxx: [SIXTEENTH, 2 * SIXTEENTH, 3 * SIXTEENTH],
};
const DRUMS: Instrument[] = ['snare', 'tom1', 'tom2', 'floor'];

/** Whether a fill can land on a bar: it starts on a single crash with the kick. */
const isLanding = (bar: Bar) =>
  bar.notes.some((n) => n.inst === 'crash' && n.tick === 0 && n.els.includes('crash1')) && bar.notes.some((n) => n.inst === 'kick' && n.tick === 0);

/** A bar that starts on a crash hit on 1, for a fill to land on. */
function landingBar(rng: Rng, unlocked: Set<string>): Bar | null {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const bar = generateBar(rng, unlocked, 'crash1');
    if (bar && isLanding(bar)) return bar;
  }
  return null;
}

/** How many beats each fill skill's fills can take. */
const FILL_BEATS: Record<string, number[]> = { 'fill-beat': [1], 'fill-long': [2, 4] };

/** A groove, a fill of the length `target` names, and the bar that comes after it, landing on a crash. */
export function generateFill(rng: Rng, unlocked: Set<string>, target?: string): Phrase | null {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const groove = generateBar(rng, unlocked);
    const resolve = landingBar(rng, unlocked);
    if (!groove || !resolve) return null;

    const open = Object.entries(FILL_BEATS).filter(([id]) => unlocked.has(id)).flatMap(([, n]) => n);
    const lengths = (target && FILL_BEATS[target]) || (open.length ? open : [1]);
    const beats = pick(rng, lengths, (n) => (n === 2 ? 5 : n === 1 ? 3 : 2));
    const fromBeat = 4 - beats;
    const b = new Builder();
    b.notes = groove.notes.map((n) => ({ ...n, els: [] }));
    b.cut(fromBeat * PPQ);
    b.fillFrom = fromBeat * PPQ;

    const cells: (keyof typeof FILL_CELLS)[] = ['eighths'];
    if (unlocked.has('snare16')) cells.push('sixteenths', 'mixed', 'xx_x', '_xxx');
    if (unlocked.has('trip')) cells.push('triplets');
    // Down the kit from the snare, but only over the toms that are open.
    const drums = [DRUMS[0]!, ...DRUMS.slice(1).filter((_, k) => ['tom-high', 'tom-mid', 'tom-floor'].slice(0, k + 1).every((id) => unlocked.has(id)))];
    const useToms = drums.length > 1 && rng() < 0.75;
    for (let i = 0; i < beats; i++) {
      // A fill that starts on a rest sounds like a missed entry, so the first cell always has a stroke on the beat.
      const cell = FILL_CELLS[pick(rng, i === 0 ? cells.filter((c) => FILL_CELLS[c][0] === 0) : cells)];
      // Move down the kit from the snare toward the floor tom.
      const step = useToms ? Math.min(drums.length - 1, Math.round((i * (drums.length - 1)) / Math.max(1, beats - 1)) + (beats === 1 ? 1 : 0)) : 0;
      for (const o of cell) b.add((fromBeat + i) * PPQ + o, drums[step]!);
    }
    const bar = b.bar('gen-fill');
    const second: Bar = { ...resolve, source: 'gen-fill' };
    if (acceptable(bar, unlocked) && acceptable(second, unlocked, undefined, fillSkill(bar.fillFrom!))) {
      // Tagging ran with the right context for each bar; run again to be sure the pair agrees.
      return [bar, second];
    }
  }
  return null;
}

/** Every written bar that starts with a crash and kick on 1, any of which can be where a fill lands. */
const LANDINGS: Bar[] = PHRASES.filter((p) => p.length === 1)
  .map((p) => p[0]!)
  .filter((bar) => bar.fillFrom === undefined && isLanding(bar));

/** A fill's landing bar: any crash-on-1 bar made of what is allowed, tagged as part of the fill's skill. */
function landing(rng: Rng, allowed: Set<string>, skill: string): Bar | null {
  const fits = LANDINGS.filter((bar) => bar.notes.every((n) => n.els.every((e) => allowed.has(e))));
  if (!fits.length) return null;
  const bar = structuredClone(pick(rng, fits));
  tagBar(bar, { resolve: skill });
  return bar;
}

export interface PlanOptions {
  /** Elements open to play. */
  unlocked: string[];
  /** Higher weight means the element shows up more. */
  weights: Record<string, number>;
  bars: number;
  seed: number;
  /** In at least every other bar, starting with the first. */
  focus?: string | null;
  /**
   * The focus is new, not yet played enough to judge. It then takes about a third of the bars and the
   * rest come from skills already mastered, so it is the only hard thing in the lesson.
   */
  settling?: boolean;
  /** Skills already mastered. */
  familiar?: string[];
}

export interface Plan {
  units: Phrase[];
  /** The element the lesson leans on most. */
  focus: string;
  /** Why each bar is there, in the order they are played. */
  picks: BarPick[];
}

const BASE = PHRASES.find((p) => p[0]!.source === 'basic-1')!;

/**
 * Choose the bars of a lesson: a mix of the open elements, leaning on the weak ones. With a focus,
 * it is in the first bar and never two bars in a row are without it, so it fills at least half.
 */
export function planLesson({ unlocked, weights, bars, seed, focus: wanted, settling = false, familiar = [] }: PlanOptions): Plan {
  const rng = makeRng(seed);
  const open = new Set(unlocked);
  const ids = ELEMENTS.map((e) => e.id).filter((id) => open.has(id));
  // While the focus settles, the other bars lean on what is mastered, not on what is weakest.
  const calm = settling && familiar.some((id) => open.has(id) && id !== wanted);
  // The focus itself is only ever placed by the spacing rule below, so it gets no chance picks.
  const weight = (id: string) => (calm ? (id === wanted ? 0 : familiar.includes(id) ? 1 : 0.05) : (weights[id] ?? 1));
  // What a settling lesson is built from: the skills mastered, the basics and the focus.
  const easy = new Set([...familiar, 'hat8', 'kick13', 'snare24', ...(wanted ? [wanted] : [])].filter((id) => open.has(id)));
  // Bars the focus may be missing from in a row: one, or two while it settles.
  const gap = settling ? 2 : 1;
  const focus = wanted && open.has(wanted) ? wanted : null;
  // While crash hits are new, every one comes with the kick.
  const plain = settling && focus === 'crash1';
  const units: Phrase[] = [];
  const picks: BarPick[] = [];
  // Written fills already used, whose landing bar was swapped for another.
  const usedFills = new Set<Phrase>();
  let left = bars;
  let last: Phrase | undefined;
  let guard = 0;
  // Bars since the focus was last played; starting at the gap puts it in the first bar.
  let since = gap;
  const after = (p: Phrase): number | null => {
    let s = since;
    for (const bar of p) {
      if (!focus || barElements(bar).has(focus)) s = 0;
      else if (++s > gap) return null;
    }
    return s;
  };
  let lastPick: BarPick | undefined;
  const add = (p: Phrase, why: BarPick) => {
    units.push(p);
    for (let i = 0; i < p.length; i++) picks.push(why);
    lastPick = why;
    left -= p.length;
    since = after(p) ?? since + p.length;
    last = p;
  };
  // Late in the search, or where the focus can't fit (a two-bar fill with one bar left), let the rule go.
  const strict = () => guard < bars * 15 && !(focus?.startsWith('fill-') && left < 2);

  while (left > 0 && guard++ < bars * 20) {
    // Repeating a bar now and then lets a pattern settle, as in real practice.
    if (last && last.length <= left && rng() < 0.15 && (!strict() || after(last) !== null)) {
      add(last, { ...lastPick!, why: 'repeat' });
      continue;
    }
    const candidates = ids.filter((id) => !id.startsWith('fill-') || left >= 2);
    if (!candidates.length) break;
    const target = focus && since >= gap && strict() ? focus : pick(rng, candidates, weight);
    let phrase: Phrase | null = null;
    let why: BarPick = { target, why: 'written' };

    // While the focus settles, bars are built only from mastered skills and the focus. If that finds nothing,
    // all open skills are used, so a lesson never stalls.
    for (const allowed of calm ? [easy, open] : [open]) {
      const fits = PHRASES.filter(
        (p) =>
          p.length <= left &&
          // Apart from the repeat above, a written phrase is used once a lesson; then the generator steps in.
          !units.includes(p) &&
          !usedFills.has(p) &&
          p.every((bar) => bar.notes.every((n) => n.els.length && n.els.every((e) => allowed.has(e)))) &&
          p.some((bar) => barElements(bar).has(target)) &&
          (!plain || p.every(kickCrashesOnly)) &&
          (!strict() || after(p) !== null),
      );
      if (fits.length) phrase = pick(rng, fits, (p) => p.reduce((sum, bar) => sum + [...barElements(bar)].reduce((s, e) => s + weight(e), 0), 0));
      why = { target, why: phrase ? 'written' : 'generated', ...(calm && allowed === open ? { fallback: true } : {}) };
      if (!phrase) {
        if (target.startsWith('fill-')) phrase = generateFill(rng, allowed, target);
        else {
          const bar = generateBar(rng, allowed, target, plain);
          phrase = bar ? [bar] : null;
        }
      }
      if (phrase && phrase.length === 2 && phrase[0]!.fillFrom !== undefined && phrase[1]!.source !== 'gen-fill') {
        // A written fill lands on any crash-on-1 bar, not only the one it was written with.
        const next = landing(rng, allowed, fillSkill(phrase[0]!.fillFrom));
        usedFills.add(phrase);
        if (next) phrase = [phrase[0]!, next];
      }
      if (phrase) break;
    }
    if (!phrase || (strict() && after(phrase) === null)) continue;
    add(phrase, why);
  }
  // Never hand back an empty lesson, even if every element has been locked by hand.
  while (left > 0) {
    units.push(BASE);
    for (let i = 0; i < BASE.length; i++) picks.push({ why: 'written', fallback: true });
    left -= BASE.length;
  }
  return { units, picks, focus: focus ?? [...ids].sort((a, b) => weight(b) - weight(a))[0] ?? 'hat8' };
}
