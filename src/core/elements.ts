import { at16, BAR, type Bar, EIGHTH, FEET, type Instrument, type Note, PPQ, SIXTEENTH, SIXTEENTH_TRIPLET, THIRTYSECOND, TOMS, TRIPLET } from './music.ts';

export interface Element {
  id: string;
  name: string;
  hint: string;
}

/** The fill skill for a fill that starts at `fillFrom` ticks into the bar: by how much of the bar it takes. */
export function fillSkill(fillFrom: number): string {
  const beats = (BAR - fillFrom) / PPQ;
  return beats <= 1 ? 'fill-beat' : 'fill-long';
}

/** The skill each tom is, for the strokes on it. */
const TOM_SKILL: Partial<Record<Instrument, string>> = { tom1: 'tom-high', tom2: 'tom-mid', floor: 'tom-floor' };

/** The curriculum, in unlock order. The first three are open from the start. */
export const ELEMENTS: Element[] = [
  { id: 'hat8', name: 'Hi-hat 8ths', hint: 'Keep even eighth notes with your right hand, your left foot holding the hi-hat shut.' },
  { id: 'kick13', name: 'Kick on 1 & 3', hint: 'Play the kick on beats 1 and 3, landing exactly with the hi-hat.' },
  { id: 'snare24', name: 'Snare on 2 & 4', hint: 'Your left hand plays the snare on 2 and 4 while the right keeps the hi-hat going.' },
  { id: 'kick-and', name: 'Kick on the "&"', hint: 'Place the kick halfway between two beats, exactly with the hi-hat\'s "and" stroke.' },
  { id: 'crash1', name: 'Crash hits', hint: 'Usually with the kick on 1. Wherever the crash falls, drop straight back into the groove.' },
  { id: 'snare-and', name: 'Snare on the "&"', hint: "Let your left hand answer between the beats without disturbing the right hand's pulse." },
  { id: 'hat16', name: 'Hi-hat 16ths', hint: 'Alternate your hands, right-left, and let the right drop to the snare on 2 and 4.' },
  { id: 'kick-ea', name: 'Kick on "e" / "a"', hint: 'Count "1 e and a" aloud and place the kick exactly on the "e" or the "a".' },
  { id: 'snare16', name: 'Snare 16ths', hint: 'Count "1 e & a" aloud and keep your hands alternating through the gaps.' },
  { id: 'halftime', name: 'Half-time', hint: 'Keep the hi-hat going and play the snare on beat 3 alone, then feel it as half speed.' },
  { id: 'tom-high', name: 'High tom', hint: 'Move to the high tom early and play it as relaxed as the snare, right hand first.' },
  { id: 'tom-mid', name: 'Mid tom', hint: 'Walk from the high tom down to the mid tom, alternating hands without rushing.' },
  { id: 'tom-floor', name: 'Floor tom', hint: 'Turn from the hips to reach the floor tom, and keep your hands alternating.' },
  { id: 'fill-beat', name: 'One-beat fills', hint: 'Fit one beat of fill in just before the barline, then come back in on the 1.' },
  { id: 'open', name: 'Open hi-hat', hint: 'Lift your left foot to let the hi-hat ring, and close it again on the next hi-hat note.' },
  { id: 'ride', name: 'Ride', hint: 'Move your right hand to the ride, or ride the crash, and keep the same even pulse you had on the hi-hat.' },
  { id: 'fill-long', name: 'Long fills', hint: 'Start on beat 3 or earlier, keep the tempo through the fill, and come back in on the next 1.' },
  { id: 'ghost', name: 'Ghost notes', hint: 'Drop the stick from just above the head, so ghost notes stay far quieter than the backbeat.' },
  { id: 'accent', name: 'Accents', hint: 'Lift the stick higher for accents and keep every other stroke low.' },
  { id: 'pedal', name: 'Hi-hat foot', hint: 'Close the hi-hat crisply with your left foot and keep it steady under your hands.' },
  { id: 'dkick', name: 'Kick doubles', hint: 'Play both notes with one foot, letting the beater rebound and pushing again at once.' },
  { id: 'trip', name: 'Triplets', hint: 'Count "1-trip-let" on every beat and play all three notes evenly.' },
  { id: 'shuffle', name: 'Shuffle', hint: 'Count "1-trip-let" and skip the middle note, so the second note lands late.' },
  { id: 'grace', name: 'Grace notes', hint: 'Drop the quiet notes from low down just before the main stroke: one for a flam, two for a drag.' },
];

export const ELEMENT_IDS = ELEMENTS.map((e) => e.id);
export const INITIAL_ELEMENTS = 3;
export const elementById = (id: string): Element | undefined => ELEMENTS.find((e) => e.id === id);

/** Runs of notes that are each a sixteenth after the last, or with `gaps` given, any of those distances. */
/** How close kicks are in a run one foot can't keep up with: a sixteenth, a triplet or anything quicker apart. */
const KICK_GAPS = [SIXTEENTH, TRIPLET, SIXTEENTH_TRIPLET, THIRTYSECOND];
/** How close strokes on the drums are in a run that takes both hands. */
const RUN_GAPS = [SIXTEENTH, SIXTEENTH_TRIPLET, THIRTYSECOND];

function chains(ticks: number[], gaps: number[] = [SIXTEENTH]): number[][] {
  const sorted = [...new Set(ticks)].sort((a, b) => a - b);
  const out: number[][] = [];
  let run: number[] = [];
  for (const t of sorted) {
    if (run.length && gaps.includes(t - run[run.length - 1]!)) run.push(t);
    else {
      if (run.length) out.push(run);
      run = [t];
    }
  }
  if (run.length) out.push(run);
  return out;
}

/**
 * Work out which elements each stroke practises, from what is written. Curated and
 * generated bars are tagged the same way, so the rest of the app can trust the tags.
 * Pass `resolve` for the bar that follows a fill, whose crash belongs to the fill.
 */
export function tagBar(bar: Bar, { resolve }: { resolve?: string } = {}): void {
  const fillAt = bar.fillFrom ?? Infinity;
  const groove = bar.notes.filter((n) => n.tick < fillAt);
  const p = (tick: number) => tick % PPQ;
  const onEA = (tick: number) => p(tick) === SIXTEENTH || p(tick) === 3 * SIXTEENTH;
  const triplet = groove.some((n) => p(n.tick) === TRIPLET || p(n.tick) === 2 * TRIPLET);
  // A cymbal on the middle triplet note is straight triplets; on the first and third only, a shuffle.
  const middle = groove.some((n) => ['hihat', 'openhat', 'ride'].includes(n.inst) && p(n.tick) === TRIPLET);
  const last = groove.some((n) => ['hihat', 'openhat', 'ride'].includes(n.inst) && p(n.tick) === 2 * TRIPLET);
  // Four or more crashes in a bar keep the time: the crash is ridden, not struck.
  const crashRide = groove.filter((n) => n.inst === 'crash').length >= 4;
  const tripletSkill = !middle && last ? 'shuffle' : 'trip';
  // Sixteenths on the hi-hat: at least two closed strokes on an "e" or "a". One opening on an "e" doesn't change the groove.
  const sixteenthCymbal = groove.filter((n) => n.inst === 'hihat' && onEA(n.tick)).length >= 2;
  const snareRuns = chains(bar.notes.filter((n) => n.inst === 'snare' && n.dyn !== 'ghost').map((n) => n.tick)).filter((c) => c.length >= 3);
  const inSnareRun = (tick: number) => snareRuns.some((c) => c.includes(tick));
  // Snare 16ths: a run of three or more, a stroke on an "e" or "a", or one right beside such a stroke ("XX_X" is one figure).
  const openSnare = bar.notes.filter((n) => n.inst === 'snare' && n.dyn !== 'ghost');
  const snare16th = (tick: number) =>
    inSnareRun(tick) || onEA(tick) || openSnare.some((o) => Math.abs(o.tick - tick) === SIXTEENTH && onEA(o.tick));
  // Half-time: the snare is on 3 and not on 2 or 4, so the strokes on the beats are not the backbeat.
  const halfTime =
    groove.some((n) => n.inst === 'snare' && n.dyn !== 'ghost' && n.tick === at16(2)) &&
    !groove.some((n) => n.inst === 'snare' && n.dyn !== 'ghost' && (n.tick === at16(1) || n.tick === at16(3)));
  const kickChains = chains(groove.filter((n) => n.inst === 'kick').map((n) => n.tick), KICK_GAPS);
  const kickRun = (tick: number) => kickChains.find((c) => c.includes(tick))?.length ?? 1;

  /** What a stroke is on its own, kept when the time feel or a fill claims it as well. */
  const own = (n: Note, pos: number, e: Set<string>, inFill = false) => {
    switch (n.inst) {
      case 'crash':
        e.add(crashRide ? 'ride' : 'crash1');
        break;
      case 'ride':
      case 'pedal':
        e.add(n.inst);
        break;
      case 'openhat':
        e.add('open');
        break;
      case 'kick':
        if (pos === 0) e.add('kick13');
        else if (pos === EIGHTH) e.add('kick-and');
        else if (pos === SIXTEENTH || pos === 3 * SIXTEENTH) e.add('kick-ea');
        break;
      case 'snare':
        // A snare in a fill belongs to the fill. In a groove it is the backbeat, or the half-time snare.
        if (!inFill && n.dyn !== 'ghost' && pos === 0) e.add(halfTime ? 'halftime' : 'snare24');
        break;
      default:
        if (TOM_SKILL[n.inst]) e.add(TOM_SKILL[n.inst]!);
    }
  };

  for (const n of bar.notes) {
    const e = new Set<string>();
    const pos = p(n.tick);
    if (n.tick >= fillAt) {
      e.add(fillSkill(fillAt));
      if (TOM_SKILL[n.inst]) e.add(TOM_SKILL[n.inst]!);
      if (n.inst === 'snare' && n.dyn !== 'ghost' && snare16th(n.tick)) e.add('snare16');
      if (pos === TRIPLET || pos === 2 * TRIPLET) e.add('trip');
      own(n, pos, e, true);
    } else if (triplet && pos % TRIPLET === 0) {
      e.add(tripletSkill);
      own(n, pos, e);
    } else if (TOM_SKILL[n.inst]) {
      e.add(TOM_SKILL[n.inst]!);
    } else {
      switch (n.inst) {
        case 'hihat':
          e.add(sixteenthCymbal ? 'hat16' : 'hat8');
          break;
        case 'openhat':
          e.add('open');
          break;
        case 'ride':
          e.add('ride');
          break;
        case 'pedal':
          e.add('pedal');
          break;
        case 'crash':
          // A single crash is a crash hit, with or without a drum under it; one that keeps the time is a ride.
          e.add(crashRide ? 'ride' : 'crash1');
          break;
        case 'kick':
          if (pos === 0) e.add('kick13');
          else if (pos === EIGHTH) e.add('kick-and');
          else if (pos === SIXTEENTH || pos === 3 * SIXTEENTH) e.add('kick-ea');
          break;
        case 'snare':
          if (n.dyn === 'ghost') e.add('ghost');
          else if (pos !== 0 && snare16th(n.tick)) e.add('snare16');
          else if (pos === 0) e.add(halfTime ? 'halftime' : 'snare24');
          else if (pos === EIGHTH) e.add('snare-and');
          break;
      }
    }
    if (n.dyn === 'ghost') e.add('ghost');
    if (n.dyn === 'accent') e.add('accent');
    if (n.grace) e.add('grace');
    if (n.inst === 'kick' && n.tick < fillAt) {
      const run = kickRun(n.tick);
      if (run === 2) e.add('dkick');
    }
    if (resolve && n.inst === 'crash' && n.tick === 0) e.add(resolve);
    n.els = [...e];
  }
}

export function barElements(bar: Bar): Set<string> {
  return new Set(bar.notes.flatMap((n) => n.els));
}

const CYMBALS: Instrument[] = ['hihat', 'openhat', 'ride', 'crash'];
const isDrum = (n: Note) => n.inst === 'snare' || TOMS.includes(n.inst);

/**
 * Cymbal strokes no hand is free for. In a run of three or more sixteenths on the drums both hands
 * are on the drums. Where the time is kept in sixteenths both hands share it, so a snare or tom
 * takes the place of the cymbal.
 */
export function handClashes(notes: Note[]): Note[] {
  const drums = notes.filter(isDrum);
  const running = new Set(chains(drums.filter((n) => n.dyn !== 'ghost').map((n) => n.tick), RUN_GAPS).filter((c) => c.length >= 3).flat());
  const sixteenths = notes.filter((n) => (n.inst === 'hihat' || n.inst === 'ride') && (n.tick % PPQ === SIXTEENTH || n.tick % PPQ === 3 * SIXTEENTH)).length >= 2;
  const struck = new Set(drums.map((n) => n.tick));
  return notes.filter((n) => CYMBALS.includes(n.inst) && (running.has(n.tick) || (sixteenths && n.inst !== 'crash' && struck.has(n.tick))));
}

/** Why a bar can't be played by two hands and two feet with one cymbal keeping time, or null if it can. */
export function unplayable(bar: Bar): string | null {
  const byTick = Map.groupBy(bar.notes, (n) => n.tick);
  // A flam or drag is a second stroke by the same hand, and a drag also takes the sixteenth before.
  const graced = new Map<number, number>();
  for (const n of bar.notes) {
    if (!n.grace) continue;
    graced.set(n.tick, (graced.get(n.tick) ?? 0) + 1);
    if (n.grace === 2) graced.set(n.tick - SIXTEENTH, (graced.get(n.tick - SIXTEENTH) ?? 0) + 1);
  }
  for (const [tick, notes] of byTick) {
    const hands = notes.filter((n) => !FEET.includes(n.inst as Instrument));
    if (hands.length + (graced.get(tick) ?? 0) > 2) {
      const names = [...new Set(hands.map((n) => n.inst))].join(', ');
      return `more than two hands are needed on one step (${names}${graced.get(tick) ? ', with a flam or drag' : ''}). Only the kick and the hi-hat pedal use a foot`;
    }
    if (hands.some((n) => n.inst === 'hihat') && hands.some((n) => n.inst === 'openhat')) return 'an open and a closed hi-hat are written on the same step. Use one or the other';
  }
  const has = (i: Instrument) => bar.notes.some((n) => n.inst === i);
  if (has('ride') && (has('hihat') || has('openhat'))) return 'it has a ride and a hi-hat. Only one cymbal keeps the time in a bar';
  // A crash that keeps the time takes the place of the other cymbals.
  if (bar.notes.filter((n) => n.inst === 'crash').length >= 4 && (has('ride') || has('hihat') || has('openhat'))) return 'a crash is keeping the time, so it can\'t share the bar with a ride or hi-hat';
  // Three kicks in a row need a second pedal, which a standard kit doesn't have.
  if (chains(bar.notes.filter((n) => n.inst === 'kick').map((n) => n.tick), KICK_GAPS).some((c) => c.length > 2)) return 'three kicks in a row need a double pedal';
  if (handClashes(bar.notes).length) return 'a cymbal is written on the same step as a run of drum hits, and both hands are on the drums';
  return null;
}

/** Whether a bar can be played by two hands and two feet, with one cymbal keeping time. */
export const isPlayable = (bar: Bar): boolean => unplayable(bar) === null;

const count = (notes: Note[], inst: Instrument) => notes.filter((n) => n.inst === inst).length;

/**
 * The strokes to leave out so that two hands and two feet can play the rest of the bar: cymbals first,
 * then the pad that has the fewest strokes in the bar. Songs keep these strokes and don't count them as misses.
 */
export function impossible(bar: Bar): Note[] {
  const left = [...bar.notes];
  const out: Note[] = [];
  const drop = (gone: Note[]) => {
    for (const n of gone) left.splice(left.indexOf(n), 1);
    out.push(...gone);
  };
  for (let guard = 0; guard < bar.notes.length; guard++) {
    const why = unplayable({ ...bar, notes: left });
    if (!why) break;
    const before = out.length;
    if (why.startsWith('more than two hands')) {
      // A flam or drag takes a hand too, and a drag also the sixteenth before, as unplayable() counts them.
      const graced = new Map<number, number>();
      for (const n of left) {
        if (!n.grace) continue;
        graced.set(n.tick, (graced.get(n.tick) ?? 0) + 1);
        if (n.grace === 2) graced.set(n.tick - SIXTEENTH, (graced.get(n.tick - SIXTEENTH) ?? 0) + 1);
      }
      for (const [tick, notes] of Map.groupBy(left, (n) => n.tick)) {
        const hands = notes.filter((n) => !FEET.includes(n.inst));
        const over = hands.length + (graced.get(tick) ?? 0) - 2;
        if (over <= 0) continue;
        // Cymbals give way first, then the pads with the fewest strokes in the bar.
        const order = hands.sort((a, b) => Number(CYMBALS.includes(b.inst)) - Number(CYMBALS.includes(a.inst)) || count(left, a.inst) - count(left, b.inst));
        drop(order.slice(0, over));
      }
    } else if (why.startsWith('an open and a closed')) {
      const ticks = new Set(left.filter((n) => n.inst === 'hihat').map((n) => n.tick));
      drop(left.filter((n) => n.inst === 'openhat' && ticks.has(n.tick)));
    } else if (why.startsWith('it has a ride') || why.startsWith('a crash is keeping')) {
      // One cymbal keeps the time: the one with the most strokes.
      const keep = why.startsWith('a crash') ? 'crash' : count(left, 'ride') >= count(left, 'hihat') + count(left, 'openhat') ? 'ride' : 'hihat';
      const gone = keep === 'crash' ? ['ride', 'hihat', 'openhat'] : keep === 'ride' ? ['hihat', 'openhat'] : ['ride'];
      drop(left.filter((n) => gone.includes(n.inst)));
    } else if (why.startsWith('three kicks')) {
      const run = chains(left.filter((n) => n.inst === 'kick').map((n) => n.tick), KICK_GAPS).find((c) => c.length > 2)!;
      drop([left.find((n) => n.inst === 'kick' && n.tick === run[1])!]);
    } else drop(handClashes(left));
    if (out.length === before) break;
  }
  return out;
}
