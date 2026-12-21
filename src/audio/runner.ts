import { type BarStatus, LessonFlow } from '../core/flow.ts';
import { type Bar, barLen, type Phrase, PPQ, tickToMs } from '../core/music.ts';
import { type BarGrade, type BarPick, type BarTake, type RawHit, type GradeOptions, gradeBar, type Hit, type Result, takeBar, type Tally, tally, usedHitIds } from '../core/scoring.ts';
import { GRACE_GAP_MS } from '../core/scoring.ts';
import { dropped as padDropped, hits as padHits } from '../input/input.ts';
import { audio } from './engine.ts';

export interface RunnerConfig {
  /** Quarter notes a minute, for every bar that doesn't give its own (songs can). */
  bpm: number;
  units: Phrase[];
  /** Why each bar is there, to be kept with how it was played. */
  picks?: BarPick[];
  /** Play the written bars once, to listen to them. Nothing is graded. */
  demo: boolean;
  /** Where each bar clicks, in ticks from its start: every quarter note unless given (songs click by each bar's signature). */
  clicks?: (bar: Bar) => number[];
  /** A bar of clicks before the first bar. On unless false. */
  countIn?: boolean;
  /** Go round again after the last bar, with no gap and no new count-in, until `loop` is turned off. Can be changed while running. */
  loop?: boolean;
  grade: GradeOptions;
  /** The timing tolerance at a tempo, in quarter notes a minute, for a run whose tempo can change. */
  toleranceAt?: (bpm: number) => number;
  latencyMs: number;
}

export type Phase = 'countin' | 'playing' | 'done';

export interface RunnerState {
  phase: Phase;
  /** The beat of the count-in, 1 to 4. */
  count: number | null;
  /** How many times round the bars the run has completed. */
  pass: number;
  bars: Bar[];
  /** The bar being played. */
  pointer: number;
  status: BarStatus[];
  /** How each bar was played. */
  results: Record<number, Result[]>;
  /** Hits no stroke asked for, per bar. */
  extras: Record<number, Hit[]>;
  failedAttempts: number;
  /** How fast the pass being played goes, as a multiple of the tempo the run started at. */
  speed: number;
}

export interface LessonSummary {
  bpm: number;
  bars: number;
  failedAttempts: number;
  /** How many hits were detected, however well placed. */
  hits: number;
  strokes: number;
  accurate: number;
  accuracy: number;
  /** Average early/late over all strokes, ms (positive is late), or null if nothing was hit. */
  meanOffset: number | null;
  /** Sum and count of every stroke's offset, so each skill can be timed against the others. */
  offSum: number;
  offCount: number;
  tallies: Record<string, Tally>;
  /** Every bar as it was played, in order. */
  take: BarTake[];
  /** Every hit as it arrived, including those left out and those on unassigned pads. */
  raw: RawHit[];
  seconds: number;
  /** How many times each bar was judged and how many of those it was played cleanly, over every pass. */
  barPlays: number[];
  barClean: number[];
}

const LOOKAHEAD_S = 0.15;
const INTERVAL_MS = 25;
const START_DELAY_S = 0.12;
/** Wait this long after a bar ends before judging it, for hits still on their way. */
const FINALIZE_DELAY_MS = 35;
const RESCORE_MS = 60;
/** Hits this close to a bar's edges can belong to it. */
const CLAIM_MS = 130;

/**
 * Plays the click and grades what you play, one bar at a time. A bar is judged when it
 * ends, and the result decides which bar comes next.
 */
export class Runner {
  state: RunnerState;
  onChange: () => void = () => {};
  /** Called every frame with the bar being played and how far through it we are, in ticks. */
  onFrame: (bar: number, tick: number | null) => void = () => {};
  onDone: (summary: LessonSummary) => void = () => {};
  /** Called with each bar as it is judged, and the tempo it was played at, in quarter notes a minute. */
  onBar: (grade: BarGrade, bpm: number) => void = () => {};

  private cfg: RunnerConfig;
  private flow: LessonFlow;
  private hits: Hit[] = [];
  private claimed = new Set<number>();
  private nextId = 0;
  private slot = 0;
  private index = 0;
  private finished = false;
  private start = 0;
  private origin = 0;
  private samples: number[] = [];
  private locked = false;
  private raf = 0;
  private timer = 0;
  private offHits: () => void = () => {};
  private queued: (() => void)[] = [];
  /** Where each bar starts, in ms from the first bar's start, and where the last one ends. */
  private starts: number[] = [0];
  private clicks: { ms: number; bar: boolean }[] = [];
  private nextClick = 0;
  /** The count-in's click: the first bar's. */
  /** How long the count-in bar takes, and when each of its clicks sounds, in ms before the first bar. */
  private countInMs: number;
  private countClicks: number[];
  private demoSlot = 0;
  private scoredAt = 0;
  private dirty = true;
  private tallies: Record<string, Tally> = {};
  private take: BarTake[] = [];
  private raw: RawHit[] = [];
  private strokes = 0;
  private accurate = 0;
  private offSum = 0;
  private offCount = 0;
  private hitCount = 0;
  private barPlays: number[];
  private barClean: number[];
  /** Whether to go round again; the person can change it while playing. */
  loop: boolean;
  /** How long one pass is at the starting tempo, in ms, and how many passes of clicks have been written out. */
  private total = 0;
  private clickPass = 0;
  /** How much longer each pass takes than at the starting tempo, set once the pass is first needed, and where each pass starts. */
  private stretch: number[] = [];
  private passAt: number[] = [0];
  /** The tempo passes not yet set will take, in quarter notes a minute; the person can change it while playing. */
  tempo: number;

  constructor(cfg: RunnerConfig) {
    this.cfg = cfg;
    this.loop = cfg.loop === true && !cfg.demo;
    this.tempo = cfg.bpm;
    this.flow = new LessonFlow(cfg.units);
    this.barPlays = this.flow.bars.map(() => 0);
    this.barClean = this.flow.bars.map(() => 0);
    for (const bar of this.flow.bars) this.starts.push(this.starts.at(-1)! + tickToMs(barLen(bar), this.bpmOf(bar)));
    this.total = this.starts.at(-1)!;
    // The count-in is the first bar's clicks, the first one stressed, then each bar clicks the same way.
    const first = this.flow.bars[0]!;
    this.countInMs = cfg.countIn === false ? 0 : tickToMs(barLen(first), this.bpmOf(first));
    this.countClicks = cfg.countIn === false ? [] : this.clicksOf(first).map((tick) => tickToMs(tick, this.bpmOf(first)) - this.countInMs);
    this.countClicks.forEach((ms, i) => this.clicks.push({ ms, bar: i === 0 }));
    this.addClicks(0);
    this.state = {
      phase: 'countin',
      count: null,
      pass: 0,
      bars: this.flow.bars,
      pointer: 0,
      status: [...this.flow.status],
      results: {},
      extras: {},
      failedAttempts: 0,
      speed: 1,
    };
  }

  /** A bar's tempo in quarter notes a minute: its own, or the lesson's. */
  private bpmOf(bar: Bar): number {
    return bar.bpm ?? this.cfg.bpm;
  }

  /** Where a bar clicks, in ticks from its start. */
  private clicksOf(bar: Bar): number[] {
    if (this.cfg.clicks) return this.cfg.clicks(bar);
    return Array.from({ length: Math.ceil(barLen(bar) / PPQ) }, (_, k) => k * PPQ);
  }

  /** How much longer a pass takes than at the starting tempo. The first time it is asked, it takes the tempo set then. */
  private stretchOf(pass: number): number {
    while (this.stretch.length <= pass) this.stretch.push(this.cfg.bpm / this.tempo);
    return this.stretch[pass]!;
  }

  /** Where a pass starts, in ms from the first bar's start. */
  private passStart(pass: number): number {
    while (this.passAt.length <= pass) {
      const p = this.passAt.length - 1;
      this.passAt.push(this.passAt[p]! + this.total * this.stretchOf(p));
    }
    return this.passAt[pass]!;
  }

  /** The tempo a slot's bar is played at, in quarter notes a minute. */
  private bpmAt(slot: number): number {
    const n = this.flow.bars.length;
    return this.bpmOf(this.flow.bars[slot % n]!) / this.stretchOf(Math.floor(slot / n));
  }

  /** How a bar is graded at the tempo it is played at. */
  private gradeAt(slot: number): GradeOptions {
    return this.cfg.toleranceAt ? { ...this.cfg.grade, toleranceMs: this.cfg.toleranceAt(this.cfg.bpm / this.stretchOf(Math.floor(slot / this.flow.bars.length))) } : this.cfg.grade;
  }

  /** The clicks of one pass round the bars. */
  private addClicks(pass: number) {
    const from = this.passStart(pass);
    const k = this.stretchOf(pass);
    this.flow.bars.forEach((bar, b) => {
      this.clicksOf(bar).forEach((tick, c) => this.clicks.push({ ms: from + (this.starts[b]! + tickToMs(tick, this.bpmOf(bar))) * k, bar: c === 0 }));
    });
    this.clickPass = pass;
  }

  /** Where a slot begins, in ms from the first bar's start. Slots go on counting through the passes. */
  private at(slot: number): number {
    const n = this.flow.bars.length;
    const pass = Math.floor(slot / n);
    return this.passStart(pass) + this.starts[slot % n]! * this.stretchOf(pass);
  }

  private slotMs(slot: number): number {
    return this.at(slot + 1) - this.at(slot);
  }

  /** Milliseconds from the start of the first bar, as heard. Negative during the count-in. */
  position(perf = performance.now()): number {
    if (!this.locked) {
      this.samples.push(audio.perfTimeOf(this.start));
      if (this.samples.length > 31) this.samples.shift();
      this.origin = [...this.samples].sort((a, b) => a - b)[this.samples.length >> 1]!;
      // Once the first bar is close, stop re-measuring so the clock holds still.
      this.locked = perf - this.origin > -250 && this.samples.length > 5;
    }
    return perf - this.origin;
  }

  begin(): void {
    const ctx = audio.ctx;
    this.start = ctx.currentTime + START_DELAY_S + this.countInMs / 1000;
    this.origin = audio.perfTimeOf(this.start);
    this.timer = window.setInterval(() => this.schedule(), INTERVAL_MS);
    this.schedule();
    if (!this.cfg.demo) {
      const offHits = padHits.on((h) => {
        const at = this.position(h.time);
        this.raw.push([Math.round(at), h.note ?? null, h.inst ?? null, h.velocity]);
        if (!h.inst) return;
        this.hits.push({ inst: h.inst, velocity: h.velocity, time: at - this.cfg.latencyMs, id: this.nextId++ });
        this.hitCount++;
        this.dirty = true;
      });
      const offDropped = padDropped.on((h) => this.raw.push([Math.round(this.position(h.time)), h.note ?? null, h.inst ?? null, h.velocity, h.why]));
      this.offHits = () => {
        offHits();
        offDropped();
      };
    }
    this.raf = requestAnimationFrame(this.frame);
  }

  /** End early. Reports how long you played, whether you played at all and how the bars judged so far went. */
  stop(): { seconds: number; played: boolean; summary: LessonSummary } {
    const seconds = Math.max(0, (this.position() + this.countInMs) / 1000);
    const played = this.hitCount > 0;
    this.halt();
    this.finished = true;
    return { seconds, played, summary: this.summary(seconds) };
  }

  private halt() {
    clearInterval(this.timer);
    cancelAnimationFrame(this.raf);
    this.offHits();
    for (const cancel of this.queued) cancel();
    this.queued = [];
  }

  private schedule() {
    const ctx = audio.ctx;
    while (!this.finished) {
      // Going round again: write out the next pass's clicks as the last of this one is reached.
      if (this.nextClick >= this.clicks.length) {
        if (!this.loop) break;
        this.addClicks(this.clickPass + 1);
      }
      const click = this.clicks[this.nextClick]!;
      const t = this.start + click.ms / 1000;
      if (t > ctx.currentTime + LOOKAHEAD_S) break;
      this.queued.push(audio.click(Math.max(t, ctx.currentTime), click.bar ? 'bar' : 'beat'));
      this.nextClick++;
    }
    if (!this.cfg.demo) return;
    while (this.demoSlot < this.flow.bars.length) {
      const t = this.start + this.starts[this.demoSlot]! / 1000;
      if (t > ctx.currentTime + LOOKAHEAD_S) break;
      const bar = this.flow.bars[this.demoSlot]!;
      const spb = 60 / this.bpmOf(bar);
      for (const n of bar.notes) {
        const when = t + (n.tick / PPQ) * spb;
        for (let g = 1; g <= (n.grace ?? 0); g++) this.queued.push(audio.drum(n.graceInst ?? n.inst, when - ((n.grace! - g + 1) * GRACE_GAP_MS) / 1000, 'normal'));
        this.queued.push(audio.drum(n.inst, Math.max(when, ctx.currentTime), n.dyn));
      }
      this.demoSlot++;
    }
  }

  private emit() {
    this.state = { ...this.state };
    this.onChange();
  }

  private frame = () => {
    if (this.finished) return;
    const pos = this.position();
    if (pos < 0) {
      // Without a count-in there is only the moment before the first bar, with nothing to count.
      // The count is how many count-in clicks have sounded.
      const count = this.countClicks.length ? Math.max(1, this.countClicks.filter((ms) => ms <= pos).length) : null;
      if (count !== this.state.count) {
        this.state.count = count;
        this.emit();
      }
      this.onFrame(this.index, null);
    } else {
      if (this.state.phase !== 'playing') {
        this.state.phase = 'playing';
        this.state.count = null;
        this.emit();
      }
      while (!this.finished && pos >= this.at(this.slot + 1) + FINALIZE_DELAY_MS) this.finalize();
      if (this.finished) return;
      const now = performance.now();
      if (!this.cfg.demo && (this.dirty || now - this.scoredAt > RESCORE_MS)) {
        this.dirty = false;
        this.scoredAt = now;
        const bar = this.flow.bars[this.index]!;
        const grade = gradeBar(bar, this.relative(this.slot), this.bpmAt(this.slot), this.gradeAt(this.slot), pos - this.cfg.latencyMs - this.at(this.slot));
        this.state.results[this.index] = grade.results;
        this.state.extras[this.index] = grade.extras;
        this.emit();
      }
      const into = pos - this.at(this.slot);
      const here = this.slotMs(this.slot);
      const ticks = barLen(this.flow.bars[this.index]!);
      // The bar is judged a moment after it ends; meanwhile the playhead already moves on.
      const n = this.flow.bars.length;
      const last = this.index + 1 >= n && !this.loop;
      const next = (this.index + 1) % n;
      if (into < here) this.onFrame(this.index, (into / here) * ticks);
      else if (last) this.onFrame(this.index, ticks);
      else this.onFrame(next, ((into - here) / this.slotMs(this.slot + 1)) * barLen(this.flow.bars[next]!));
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  /** Hits that may belong to a slot, with times measured from its start. */
  private relative(slot: number): Hit[] {
    const start = this.at(slot);
    const from = start - CLAIM_MS;
    const to = this.at(slot + 1) + CLAIM_MS;
    return this.hits.filter((h) => !this.claimed.has(h.id!) && h.time >= from && h.time < to).map((h) => ({ ...h, time: h.time - start }));
  }

  private finalize() {
    const bar = this.flow.bars[this.index]!;
    let passed = true;
    if (!this.cfg.demo) {
      const grade = gradeBar(bar, this.relative(this.slot), this.bpmAt(this.slot), this.gradeAt(this.slot));
      passed = grade.passed;
      this.onBar(grade, this.bpmAt(this.slot));
      // A hit this bar used, even as a wrong pad, is not for the next bar to count again.
      for (const id of usedHitIds(grade.results)) this.claimed.add(id);
      for (const r of grade.results) {
        this.strokes++;
        if (r.accurate) this.accurate++;
        if (r.offset !== undefined) {
          this.offSum += r.offset;
          this.offCount++;
        }
      }
      // An extra hit counts against the lesson's accuracy, though not against any one skill.
      this.strokes += grade.extras.length;
      tally(grade.results, this.tallies);
      this.barPlays[this.index]!++;
      if (passed) this.barClean[this.index]!++;
      this.take.push({ ...takeBar(bar, grade), ...this.cfg.picks?.[this.index] });
      this.state.results[this.index] = grade.results;
      this.state.extras[this.index] = grade.extras;
    }
    const was = this.index;
    this.flow.complete(passed);
    this.state.bars = this.flow.bars;
    this.state.status = [...this.flow.status];
    this.state.failedAttempts = this.flow.failedAttempts;
    if (this.flow.finished && this.loop) {
      // Round again with no break: the clock and the clicks carry on, and only the marks start afresh.
      this.flow.pointer = 0;
      this.flow.finished = false;
      this.flow.status.fill('todo');
      this.state.status = [...this.flow.status];
      this.state.results = {};
      this.state.extras = {};
      this.state.pass++;
    } else if (this.flow.finished) {
      this.state.pointer = was;
      this.finish();
      return;
    }
    // Hits that no later bar can claim are not kept, so a long loop stays light.
    if (this.hits.length > 400) {
      const keep = this.at(this.slot + 1) - CLAIM_MS * 2;
      this.hits = this.hits.filter((h) => h.time >= keep);
      this.claimed = new Set([...this.claimed].filter((id) => this.hits.some((h) => h.id === id)));
    }
    this.index = this.flow.pointer;
    delete this.state.results[this.index];
    delete this.state.extras[this.index];
    this.state.pointer = this.index;
    this.slot++;
    this.state.speed = 1 / this.stretchOf(Math.floor(this.slot / this.flow.bars.length));
    this.emit();
  }

  private finish() {
    this.halt();
    this.finished = true;
    this.state.phase = 'done';
    this.state.count = null;
    this.onFrame(this.index, null);
    this.emit();
    this.onDone(this.summary((this.at(this.slot + 1) + this.countInMs) / 1000));
  }

  /** How it went so far, over every bar judged and every pass. */
  private summary(seconds: number): LessonSummary {
    return {
      bpm: this.cfg.bpm,
      bars: this.flow.bars.length,
      failedAttempts: this.flow.failedAttempts,
      hits: this.hitCount,
      strokes: this.strokes,
      accurate: this.accurate,
      accuracy: this.strokes ? this.accurate / this.strokes : 0,
      meanOffset: this.offCount ? this.offSum / this.offCount : null,
      offSum: this.offSum,
      offCount: this.offCount,
      tallies: this.tallies,
      take: this.take,
      raw: this.raw,
      seconds,
      barPlays: [...this.barPlays],
      barClean: [...this.barClean],
    };
  }
}

