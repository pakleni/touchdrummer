import { type BarStatus, LessonFlow } from '../core/flow.ts';
import { type Bar, barLen, type Phrase, PPQ, tickToMs } from '../core/music.ts';
import { type BarPick, type BarTake, type RawHit, type GradeOptions, gradeBar, type Hit, type Result, takeBar, type Tally, tally, usedHitIds } from '../core/scoring.ts';
import { GRACE_GAP_MS } from '../core/scoring.ts';
import { dropped as padDropped, hits as padHits } from '../input/input.ts';
import { audio } from './engine.ts';

export interface RunnerConfig {
  bpm: number;
  units: Phrase[];
  /** Why each bar is there, to be kept with how it was played. */
  picks?: BarPick[];
  /** Play the written bars once, to listen to them. Nothing is graded. */
  demo: boolean;
  /** Ticks between clicks: a quarter note unless the song counts in eighths. */
  clickTicks?: number;
  grade: GradeOptions;
  latencyMs: number;
}

export type Phase = 'countin' | 'playing' | 'done';

export interface RunnerState {
  phase: Phase;
  /** The beat of the count-in, 1 to 4. */
  count: number | null;
  bars: Bar[];
  /** The bar being played. */
  pointer: number;
  status: BarStatus[];
  /** How each bar was played. */
  results: Record<number, Result[]>;
  /** Hits no stroke asked for, per bar. */
  extras: Record<number, Hit[]>;
  failedAttempts: number;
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
  private clickMs: number;
  private countBeats: number;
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

  constructor(cfg: RunnerConfig) {
    this.cfg = cfg;
    this.flow = new LessonFlow(cfg.units);
    const click = cfg.clickTicks ?? PPQ;
    this.clickMs = tickToMs(click, cfg.bpm);
    for (const bar of this.flow.bars) this.starts.push(this.starts.at(-1)! + tickToMs(barLen(bar), cfg.bpm));
    // The count-in is one bar of clicks, the first one stressed, then each bar clicks the same way.
    this.countBeats = Math.max(1, Math.round(barLen(this.flow.bars[0]!) / click));
    for (let i = -this.countBeats; i < 0; i++) this.clicks.push({ ms: i * this.clickMs, bar: i === -this.countBeats });
    this.flow.bars.forEach((bar, b) => {
      for (let k = 0; k * click < barLen(bar); k++) this.clicks.push({ ms: this.starts[b]! + k * this.clickMs, bar: k === 0 });
    });
    this.state = {
      phase: 'countin',
      count: null,
      bars: this.flow.bars,
      pointer: 0,
      status: [...this.flow.status],
      results: {},
      extras: {},
      failedAttempts: 0,
    };
  }

  private slotMs(slot: number): number {
    return this.starts[slot + 1]! - this.starts[slot]!;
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
    this.start = ctx.currentTime + START_DELAY_S + (this.countBeats * this.clickMs) / 1000;
    this.origin = audio.perfTimeOf(this.start);
    this.timer = window.setInterval(() => this.schedule(), INTERVAL_MS);
    this.schedule();
    if (!this.cfg.demo) {
      const offHits = padHits.on((h) => {
        const at = this.position(h.time);
        this.raw.push([Math.round(at), h.note ?? null, h.inst ?? null, h.velocity]);
        if (!h.inst) return;
        this.hits.push({ inst: h.inst, velocity: h.velocity, time: at - this.cfg.latencyMs, id: this.nextId++ });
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

  /** End early. Reports how long you played and whether you played at all. */
  stop(): { seconds: number; played: boolean } {
    const seconds = Math.max(0, (this.position() + this.countBeats * this.clickMs) / 1000);
    const played = this.hits.length > 0;
    this.halt();
    this.finished = true;
    return { seconds, played };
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
    const spb = 60 / this.cfg.bpm;
    while (!this.finished && this.nextClick < this.clicks.length) {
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
      for (const n of this.flow.bars[this.demoSlot]!.notes) {
        const when = t + (n.tick / PPQ) * spb;
        for (let g = 1; g <= (n.grace ?? 0); g++) this.queued.push(audio.drum(n.inst, when - ((n.grace! - g + 1) * GRACE_GAP_MS) / 1000, 'normal'));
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
      const count = Math.min(this.countBeats, Math.floor((pos + this.countBeats * this.clickMs) / this.clickMs) + 1);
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
      while (!this.finished && pos >= this.starts[this.slot + 1]! + FINALIZE_DELAY_MS) this.finalize();
      if (this.finished) return;
      const now = performance.now();
      if (!this.cfg.demo && (this.dirty || now - this.scoredAt > RESCORE_MS)) {
        this.dirty = false;
        this.scoredAt = now;
        const grade = gradeBar(this.flow.bars[this.index]!, this.relative(this.slot), this.cfg.bpm, this.cfg.grade, pos - this.cfg.latencyMs - this.starts[this.slot]!);
        this.state.results[this.index] = grade.results;
        this.state.extras[this.index] = grade.extras;
        this.emit();
      }
      const into = pos - this.starts[this.slot]!;
      const here = this.slotMs(this.slot);
      const ticks = barLen(this.flow.bars[this.index]!);
      // The bar is judged a moment after it ends; meanwhile the playhead already moves on.
      const last = this.index + 1 >= this.flow.bars.length;
      if (into < here) this.onFrame(this.index, (into / here) * ticks);
      else if (last) this.onFrame(this.index, ticks);
      else this.onFrame(this.index + 1, ((into - here) / this.slotMs(this.slot + 1)) * barLen(this.flow.bars[this.index + 1]!));
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  /** Hits that may belong to a slot, with times measured from its start. */
  private relative(slot: number): Hit[] {
    const start = this.starts[slot]!;
    const from = start - CLAIM_MS;
    const to = this.starts[slot + 1]! + CLAIM_MS;
    return this.hits.filter((h) => !this.claimed.has(h.id!) && h.time >= from && h.time < to).map((h) => ({ ...h, time: h.time - start }));
  }

  private finalize() {
    const bar = this.flow.bars[this.index]!;
    let passed = true;
    if (!this.cfg.demo) {
      const grade = gradeBar(bar, this.relative(this.slot), this.cfg.bpm, this.cfg.grade);
      passed = grade.passed;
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
      this.take.push({ ...takeBar(bar, grade), ...this.cfg.picks?.[this.index] });
      this.state.results[this.index] = grade.results;
      this.state.extras[this.index] = grade.extras;
    }
    const was = this.index;
    this.flow.complete(passed);
    this.state.bars = this.flow.bars;
    this.state.status = [...this.flow.status];
    this.state.failedAttempts = this.flow.failedAttempts;
    if (this.flow.finished) {
      this.state.pointer = was;
      this.finish();
      return;
    }
    this.index = this.flow.pointer;
    delete this.state.results[this.index];
    delete this.state.extras[this.index];
    this.state.pointer = this.index;
    this.slot++;
    this.emit();
  }

  private finish() {
    this.halt();
    this.finished = true;
    this.state.phase = 'done';
    this.state.count = null;
    this.onFrame(this.index, null);
    this.emit();
    this.onDone({
      bpm: this.cfg.bpm,
      bars: this.flow.bars.length,
      failedAttempts: this.flow.failedAttempts,
      hits: this.hits.length,
      strokes: this.strokes,
      accurate: this.accurate,
      accuracy: this.strokes ? this.accurate / this.strokes : 0,
      meanOffset: this.offCount ? this.offSum / this.offCount : null,
      offSum: this.offSum,
      offCount: this.offCount,
      tallies: this.tallies,
      take: this.take,
      raw: this.raw,
      seconds: (this.starts[this.slot + 1]! + this.countBeats * this.clickMs) / 1000,
    });
  }
}

