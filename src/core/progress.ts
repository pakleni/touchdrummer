import { cleanSongStats, type SongStat } from './songstats.ts';
import { ELEMENTS, INITIAL_ELEMENTS } from './elements.ts';
import type { BarTake, RawHit, Recording, Tally } from './scoring.ts';

// ALPHA, MIN_BARS and HYSTERESIS were tuned by simulating players: a steady one masters a focus
// skill in about 4 lessons, and one bad bar after that rarely costs the mastery.
/**
 * How far one lesson moves a skill's running measures, when the skill filled at least FULL_STEP_BARS bars.
 * A tenth means a lesson fades over about ten lessons, so one rough patch can't undo much.
 */
export const ALPHA = 0.1;
const FULL_STEP_BARS = 4;
/** A skill isn't judged until it has been played in this many bars at a tempo. */
export const MIN_BARS = 16;
/** Mastery is gained at the limits and lost only beyond this multiple of them, so it doesn't flicker. */
const HYSTERESIS = 1.5;
/** Error rate (share of beats with a mistake) a mastered skill stays under. */
export const ERROR_LIMIT = 0.1;
/** A skill mastered this much slower stays open at a new tempo, its old measures counting half. */
const CARRY_RATIO = 1.1;
const CARRY_SHARE = 0.5;
export const HISTORY_LIMIT = 300;
export const MIN_BPM = 30;
export const MAX_BPM = 240;

/**
 * A skill at one tempo, as running sums. Each lesson blends in with a step; dividing by the
 * weight undoes the start at zero, so the first lesson counts as exactly what was played.
 */
export interface SkillStat {
  /** Offsets (ms, measured against the other strokes of the lesson) and their squares. */
  off: number;
  sq: number;
  /** Weight behind the timing sums. A lesson with nothing else to time against adds none. */
  tw: number;
  /** Share of the skill's beats with a mistake, and its weight. Saves from before counted bars. */
  err: number;
  ew: number;
  /** Bars played with the skill in them. */
  bars: number;
  /** Mastered after the last update; it decides which limits apply (see HYSTERESIS). */
  mastered: boolean;
}

export interface LessonRecord {
  at: number;
  bpm: number;
  bars: number;
  failed: number;
  accuracy: number;
  seconds: number;
  /** Per skill: strokes and accurate ones, bars and bars with a mistake, and the same by beat. */
  elements: Record<string, { n: number; ok: number; bars?: number; err?: number; beats?: number; errBeats?: number }>;
  /** Every bar as it was played. Lessons from before this was kept have none, nor what follows. */
  take?: BarTake[];
  /** Every hit as it arrived, including those left out of the grading and those on unassigned pads. */
  raw?: RawHit[];
  /** What the lesson was built around when it was planned: the skill, whether it was still being eased in, and the skills open. */
  focus?: string | null;
  easing?: boolean;
  open?: string[];
  /** The same bars had been played, or started, before. */
  replay?: boolean;
  input?: 'kit' | 'keyboard';
  /** The settings that decide what counts as a hit and how it is graded. */
  grading?: Grading;
  /** The build it was played on, so that a change of rules shows in the data. */
  version?: string;
}

export interface Grading {
  toleranceMs: number;
  ghostMax: number;
  accentMin: number;
  mergeHats: boolean;
  latencyMs: number;
  debounceMs: number;
  minVelocity: number;
}

export interface Progress {
  /** Set by the player; nothing changes it automatically. */
  tempo: number;
  /** Measures per skill and per tempo. Never thrown away when the tempo changes. */
  elements: Record<string, Record<string, SkillStat>>;
  /** Elements unlocked or locked by hand. */
  overrides: Record<string, 'unlocked' | 'locked'>;
  /** The fastest tempo each element has been earned at. It stays open there and at every slower tempo. */
  opened: Record<string, number>;
  history: LessonRecord[];
  /** Seconds played on each date ("2026-12-08"), for the daily goal and the calendar. Never trimmed. */
  days: Record<string, number>;
  /** Lessons ever finished. The history keeps only the latest, so this is the true count. */
  lessons: number;
  /** The fastest tempo each rudiment has been played cleanly at, in quarter notes a minute. */
  rudiments: Record<string, number>;
  /** Each song's own record, by song id. Left out until a song has been played. */
  songs?: Record<string, SongStat>;
}

export const newProgress = (): Progress => ({
  tempo: 60,
  elements: {},
  overrides: {},
  opened: {},
  history: [],
  days: {},
  lessons: 0,
  rudiments: {},
});

export type ElementState = 'locked' | 'unlocked' | 'mastered';

/** The tempo the timing tolerance setting is for. */
export const REFERENCE_BPM = 100;
export const MIN_TOLERANCE_MS = 20;
export const MAX_TOLERANCE_MS = 100;

/**
 * The timing tolerance at a tempo, from the setting, which is for REFERENCE_BPM. Timing is judged against the
 * time between beats, so slower tempos allow proportionally more milliseconds and faster ones fewer,
 * within the range the setting itself can take.
 */
export const toleranceAt = (toleranceMs: number, bpm: number): number =>
  Math.min(MAX_TOLERANCE_MS, Math.max(MIN_TOLERANCE_MS, (toleranceMs * REFERENCE_BPM) / bpm));

/** What a skill is measured against: a share of the timing tolerance. */
export const limits = (toleranceMs: number) => ({ bias: toleranceMs / 4, spread: toleranceMs / 2, error: ERROR_LIMIT });

export interface Measures {
  /** Mean offset against the rest of the groove, ms; negative rushes. Null until timed. */
  bias: number | null;
  /** How much its strokes scatter, ms. Null until timed. */
  spread: number | null;
  /** Share of its beats with a mistake. Null until played. */
  errorRate: number | null;
  bars: number;
}

export function measures(stat: SkillStat | undefined): Measures {
  if (!stat) return { bias: null, spread: null, errorRate: null, bars: 0 };
  const bias = stat.tw > 0 ? stat.off / stat.tw : null;
  return {
    bias,
    spread: bias === null ? null : Math.sqrt(Math.max(0, stat.sq / stat.tw - bias * bias)),
    errorRate: stat.ew > 0 ? stat.err / stat.ew : null,
    bars: stat.bars,
  };
}

/** A skill's worst measure against its limit, so 1 is right at it. Null until it has been timed. */
export function rawScore(m: Measures, toleranceMs: number): number | null {
  if (m.bias === null || m.spread === null || m.errorRate === null) return null;
  const l = limits(toleranceMs);
  return Math.max(Math.abs(m.bias) / l.bias, m.spread / l.spread, m.errorRate / l.error);
}

/** How far a skill is from mastery (see rawScore), or null while there are too few bars to judge. */
export const scoreOf = (m: Measures, toleranceMs: number): number | null => (m.bars < MIN_BARS ? null : rawScore(m, toleranceMs));

/** Whether a skill is judged mastered at the tempo it was played at, with the tolerance setting. */
function judge(stat: SkillStat | undefined, toleranceMs: number, bpm: number): boolean {
  const score = scoreOf(measures(stat), toleranceAt(toleranceMs, bpm));
  return score !== null && score < (stat!.mastered ? HYSTERESIS : 1);
}

/** The slowest tempo below `bpm`, within reach, at which the skill is mastered. */
function carrySource(p: Progress, id: string, bpm: number, toleranceMs: number): number | null {
  const tempos = Object.keys(p.elements[id] ?? {})
    .map(Number)
    .filter((t) => t < bpm && t * CARRY_RATIO >= bpm)
    .sort((a, b) => b - a);
  return tempos.find((t) => judge(p.elements[id]![t], toleranceMs, t)) ?? null;
}

/** A skill's stat at a tempo. Unplayed there, it starts from a nearby slower tempo where it was mastered, at half weight. */
export function statAt(p: Progress, id: string, bpm: number, toleranceMs: number): SkillStat | undefined {
  const own = p.elements[id]?.[bpm];
  if (own) return own;
  const from = carrySource(p, id, bpm, toleranceMs);
  if (from === null) return undefined;
  const s = p.elements[id]![from]!;
  const k = CARRY_SHARE;
  return { off: s.off * k, sq: s.sq * k, tw: s.tw * k, err: s.err * k, ew: s.ew * k, bars: MIN_BARS * k, mastered: false };
}

export const isMastered = (p: Progress, id: string, bpm: number, toleranceMs: number): boolean => judge(p.elements[id]?.[bpm], toleranceMs, bpm);

/** The slowest tempo at or above `bpm` where the element is mastered: mastering it faster counts slower too. */
export function masteredAt(p: Progress, id: string, bpm: number, toleranceMs: number): number | null {
  const tempos = Object.keys(p.elements[id] ?? {}).map(Number).filter((t) => t >= bpm).sort((a, b) => a - b);
  return tempos.find((t) => isMastered(p, id, t, toleranceMs)) ?? null;
}

export interface ElementInfo extends Measures {
  id: string;
  state: ElementState;
  /** Opened or closed by hand rather than earned. */
  manual: boolean;
  /** The tempo it was mastered at: this one, or a faster one. Null if not mastered. */
  masteredAt: number | null;
  /** How far from mastery (see scoreOf), or null while there are too few bars to judge. */
  score: number | null;
  /** The same, however few bars, for showing how it's going. */
  raw: number | null;
}

/**
 * Where every element stands at a tempo. The first three are always open. Each later one
 * opens when everything before it is mastered at this tempo or a faster one, and once earned
 * it stays open even if an earlier one slips. A skill mastered up to 10% slower stays open too,
 * so small tempo steps don't close anything; bigger ones close the later skills again until
 * they are earned there. Nothing is forgotten.
 */
export function elementStates(p: Progress, bpm: number, toleranceMs: number): ElementInfo[] {
  let earned = true;
  return ELEMENTS.map((e, i) => {
    const override = p.overrides[e.id];
    const at = masteredAt(p, e.id, bpm, toleranceMs);
    const mastered = at !== null;
    const natural = i < INITIAL_ELEMENTS || earned || (p.opened?.[e.id] ?? 0) >= bpm || (!mastered && carrySource(p, e.id, bpm, toleranceMs) !== null);
    const open = override === 'locked' ? false : override === 'unlocked' ? true : natural;
    // A hand-locked element is skipped, so it doesn't hold up the ones after it.
    if (!(mastered || override === 'locked')) earned = false;
    const m = measures(statAt(p, e.id, bpm, toleranceMs));
    return {
      id: e.id,
      state: !open ? 'locked' : mastered ? 'mastered' : 'unlocked',
      // Once an element opens on its own merit the override has been earned.
      manual: override === 'locked' || (override === 'unlocked' && !natural),
      masteredAt: at,
      score: scoreOf(m, toleranceAt(toleranceMs, bpm)),
      raw: rawScore(m, toleranceAt(toleranceMs, bpm)),
      ...m,
    };
  });
}

export const openElements = (states: ElementInfo[]): string[] => states.filter((s) => s.state !== 'locked').map((s) => s.id);

/**
 * The skill lessons are built around: of the open skills not yet mastered, one with too few bars
 * to judge comes first (so a newly opened one), then the one furthest from mastery. Once it is
 * mastered, an older one that has slipped takes over. Null when everything open is mastered.
 */
export function focusOf(states: ElementInfo[]): string | null {
  const rank = (s: ElementInfo) => s.score ?? Infinity;
  let best: ElementInfo | null = null;
  for (const s of states) {
    if (s.state !== 'unlocked') continue;
    if (!best || rank(s) > rank(best)) best = s;
  }
  return best?.id ?? null;
}

/** Remember which elements have been earned at this tempo, so they stay open. */
export function keepOpened(p: Progress, bpm: number, toleranceMs: number): Progress {
  const opened = { ...p.opened };
  let changed = false;
  elementStates(p, bpm, toleranceMs).forEach((s, i) => {
    if (i < INITIAL_ELEMENTS || s.state === 'locked' || s.manual || (opened[s.id] ?? 0) >= bpm) return;
    opened[s.id] = bpm;
    changed = true;
  });
  return changed ? { ...p, opened } : p;
}

/** How often each open element should come up: the furthest from mastery most, unjudged ones a lot, mastered ones still now and then. */
export function elementWeights(states: ElementInfo[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of states) {
    if (s.state === 'locked') continue;
    out[s.id] = s.score === null ? 2 : Math.max(s.score, 0.3);
  }
  return out;
}

/** Click through the states of an element: locked by hand, open by hand, or back to automatic. */
export function toggleOverride(p: Progress, id: string, info: ElementInfo): Progress {
  const overrides = { ...p.overrides };
  const current = overrides[id];
  if (current) delete overrides[id];
  else overrides[id] = info.state === 'locked' ? 'unlocked' : 'locked';
  return { ...p, overrides };
}

/** The whole lesson's timing: the sum and count of every stroke's offset. */
export interface LessonTiming {
  offSum: number;
  offCount: number;
}

/** Blend one lesson into a skill. Its timing is measured against the lesson's other strokes. */
export function updateStat(old: SkillStat | undefined, t: Tally, lesson: LessonTiming, toleranceMs: number, bpm: number): SkillStat {
  const s: SkillStat = old ? { ...old } : { off: 0, sq: 0, tw: 0, err: 0, ew: 0, bars: 0, mastered: false };
  if (!t.bars) return s;
  const step = ALPHA * Math.min(1, t.bars / FULL_STEP_BARS);
  const others = lesson.offCount - t.m;
  if (t.m > 0 && others > 0) {
    const base = (lesson.offSum - t.off) / others;
    const mean = t.off / t.m - base;
    const meanSq = t.sq / t.m - 2 * base * (t.off / t.m) + base * base;
    s.off = step * mean + (1 - step) * s.off;
    s.sq = step * meanSq + (1 - step) * s.sq;
    s.tw = step + (1 - step) * s.tw;
  }
  s.err = step * (t.errBeats / t.beats) + (1 - step) * s.err;
  s.ew = step + (1 - step) * s.ew;
  s.bars += t.bars;
  s.mastered = judge(s, toleranceMs, bpm);
  return s;
}

export function applyLesson(p: Progress, bpm: number, tallies: Record<string, Tally>, lesson: LessonTiming, record: LessonRecord, toleranceMs: number): Progress {
  const elements = { ...p.elements };
  for (const [id, t] of Object.entries(tallies)) {
    const byTempo = { ...(elements[id] ?? {}) };
    byTempo[bpm] = updateStat(statAt(p, id, bpm, toleranceMs), t, lesson, toleranceMs, bpm);
    elements[id] = byTempo;
  }
  return { ...p, elements, history: [...p.history, record].slice(-HISTORY_LIMIT), lessons: p.lessons + 1 };
}

/** The recordings taken out of the lessons, by when each lesson was played, and the progress without them. */
export function splitTakes(p: Progress): { progress: Progress; takes: Map<number, Recording> } {
  const takes = new Map<number, Recording>();
  const history = p.history.map(({ take, raw, ...rest }) => {
    if (take) takes.set(rest.at, raw ? { take, raw } : { take });
    return rest;
  });
  return { progress: takes.size ? { ...p, history } : p, takes };
}

/** Put recordings back into the lessons they belong to, as they are in an export. */
export function joinTakes(p: Progress, takes: Map<number, Recording>): Progress {
  return { ...p, history: p.history.map((h) => (takes.has(h.at) ? { ...h, ...takes.get(h.at) } : h)) };
}

/** Lessons whose strokes are still kept. */
export const recordedLessons = (p: Progress): number => p.history.filter((h) => h.take).length;

/**
 * Save with `write`, which throws when it can't. If the whole of it won't go, the stroke recordings are
 * given up, oldest lessons first, as they are by far the biggest part. Returns what was saved, or null.
 */
export function saveFitting(p: Progress, write: (p: Progress) => void): Progress | null {
  const recorded = recordedLessons(p);
  for (let keep = recorded; ; keep = Math.floor(keep / 2)) {
    let drop = recorded - keep;
    const fitted = drop ? { ...p, history: p.history.map((h) => (h.take && drop-- > 0 ? { ...h, take: undefined } : h)) } : p;
    try {
      write(fitted);
      return fitted;
    } catch (error) {
      console.warn('Could not save progress.', error);
      if (!keep) return null;
    }
  }
}

/** Lessons in a row, up to the latest, without a bar with a mistake. */
export function streak(p: Progress): number {
  let n = 0;
  for (let i = p.history.length - 1; i >= 0 && p.history[i]!.failed === 0; i--) n++;
  return n;
}

/** The longest such run in the saved history. */
export function bestStreak(p: Progress): number {
  let best = 0;
  let run = 0;
  for (const h of p.history) {
    run = h.failed === 0 ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

export const todayKey = (at = Date.now()): string => {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export function addPlayTime(p: Progress, seconds: number, at = Date.now()): Progress {
  const date = todayKey(at);
  return { ...p, days: { ...p.days, [date]: (p.days[date] ?? 0) + seconds } };
}

export const secondsToday = (p: Progress, at = Date.now()): number => p.days[todayKey(at)] ?? 0;

/**
 * Fill in what older saves lack. Before the calendar only today's seconds were kept, so earlier days
 * are rebuilt from the lessons still in the history, and the lesson count starts from their number.
 */
export function completeProgress(p: Progress & { daily?: { date?: string; seconds?: number } }): Progress {
  const { daily, ...rest } = p;
  const days: Record<string, number> = { ...(rest.days ?? {}) };
  if (!rest.days) {
    for (const h of rest.history) if (Number.isFinite(h.seconds) && h.seconds > 0) days[todayKey(h.at)] = (days[todayKey(h.at)] ?? 0) + h.seconds;
    // Today's total also counted lessons stopped early, which the history doesn't hold.
    if (daily?.date && Number.isFinite(daily.seconds)) days[daily.date] = Math.max(days[daily.date] ?? 0, daily.seconds!);
  }
  const rudiments = Object.fromEntries(Object.entries(rest.rudiments ?? {}).filter(([, bpm]) => Number.isFinite(bpm) && bpm > 0));
  const { songs: songStats, ...kept } = rest;
  const songs = cleanSongStats(songStats);
  return { ...kept, days, lessons: rest.lessons ?? rest.history.length, rudiments, ...(songs ? { songs } : {}) };
}

/** Keep a rudiment's tempo if it is the fastest it has been played cleanly at. */
export function recordRudiment(p: Progress, id: string, bpm: number): Progress {
  if ((p.rudiments[id] ?? 0) >= bpm) return p;
  return { ...p, rudiments: { ...p.rudiments, [id]: bpm } };
}

/** Skills that have been renamed or split, as they were called in older saves, and what they are now. */
const RENAMED: Record<string, string> = {
  toms: 'tom-high',
  fill: 'fill-long',
  'fill-two': 'fill-long',
  'fill-bar': 'fill-long',
  flam: 'grace',
  drag: 'grace',
};
/** Where two skills became one, the one whose measures give way if a save has both. */
const GIVES_WAY = new Set(['fill-bar', 'drag']);
/** Skills that came and went again. Nothing of theirs is carried over. */
const REMOVED = new Set(['crash-ride', 'crash-beat', 'linear']);

function renameSkills(p: Progress): Progress {
  const move = <T,>(byId: Record<string, T>, join: (a: T, b: T) => T = (_, b) => b): Record<string, T> => {
    const out: Record<string, T> = {};
    // The ones that give way go first, so that the others are joined on top of them.
    for (const [id, v] of Object.entries(byId).sort(([a], [b]) => Number(GIVES_WAY.has(b)) - Number(GIVES_WAY.has(a)))) {
      if (REMOVED.has(id)) continue;
      const to = RENAMED[id] ?? id;
      out[to] = to in out ? join(out[to]!, v) : v;
    }
    return out;
  };
  type Counts = LessonRecord['elements'][string];
  const sum = (a: Counts, b: Counts): Counts => ({ n: a.n + b.n, ok: a.ok + b.ok, bars: (a.bars ?? 0) + (b.bars ?? 0), err: (a.err ?? 0) + (b.err ?? 0) });
  return {
    ...p,
    // Measures are joined tempo by tempo.
    elements: move(p.elements, (a, b) => ({ ...a, ...b })),
    overrides: move(p.overrides),
    opened: move(p.opened ?? {}, Math.max),
    history: p.history.map((h) => (h.elements && Object.keys(h.elements).some((id) => id in RENAMED || REMOVED.has(id)) ? { ...h, elements: move(h.elements, sum) } : h)),
  };
}

/** Saved progress as the app uses it: defaults for what is missing, and `completeProgress` for the rest. */
export function reviveProgress(saved: Partial<Progress> & { daily?: { date?: string; seconds?: number } }): Progress {
  // Take days and lessons from the save itself, so that the defaults don't hide that they are missing.
  return renameSkills(completeProgress({ ...newProgress(), ...saved, days: saved.days as Progress['days'], lessons: saved.lessons as number }));
}

export interface CalendarDay {
  date: string;
  seconds: number;
  /** 0 for no practice, up to 4 for a day that reached the daily goal. */
  level: 0 | 1 | 2 | 3 | 4;
  /** A day still to come, in the current week. */
  future: boolean;
}

const level = (seconds: number, goal: number): CalendarDay['level'] => {
  if (seconds <= 0) return 0;
  const share = seconds / goal;
  return share < 0.25 ? 1 : share < 0.5 ? 2 : share < 1 ? 3 : 4;
};

/**
 * The days practised, as columns of weeks ending with this one. It reaches back to the first
 * practice, but at least 12 and at most 26 weeks. `weekStart` is the weekday a week begins on, 0 for Sunday.
 */
export function practiceCalendar(p: Progress, goalSeconds: number, at = Date.now(), weekStart = 1): { weeks: CalendarDay[][]; practised: number } {
  const now = new Date(at);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const first = Object.keys(p.days).filter((d) => p.days[d]! > 0).sort()[0];
  const [y, m, d] = (first ?? todayKey(at)).split('-').map(Number) as [number, number, number];
  const spanDays = Math.round((today.getTime() - new Date(y, m - 1, d).getTime()) / 86_400_000);
  const weekCount = Math.min(26, Math.max(12, Math.ceil(spanDays / 7) + 1));
  // The first day shown: the start of the week that began weekCount - 1 weeks before this one.
  const back = (today.getDay() - weekStart + 7) % 7 + (weekCount - 1) * 7;
  const weeks: CalendarDay[][] = [];
  for (let w = 0; w < weekCount; w++) {
    const week: CalendarDay[] = [];
    for (let i = 0; i < 7; i++) {
      const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back + w * 7 + i);
      const date = todayKey(day.getTime());
      const seconds = p.days[date] ?? 0;
      week.push({ date, seconds, level: level(seconds, goalSeconds), future: day > today });
    }
    weeks.push(week);
  }
  // Every day ever practised, not only those in view.
  return { weeks, practised: Object.values(p.days).filter((s) => s > 0).length };
}

/** Tempos with any data, lowest first. */
export function playedTempos(p: Progress): number[] {
  const set = new Set<number>();
  for (const byTempo of Object.values(p.elements)) for (const t of Object.keys(byTempo)) set.add(Number(t));
  return [...set].sort((a, b) => a - b);
}
