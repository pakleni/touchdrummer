import { useEffect, useRef, useState } from 'preact/hooks';
import type { BarStatus } from '../core/flow.ts';
import { BAR, type Bar, barLen, barMs, type Instrument, parseTime, PPQ } from '../core/music.ts';
import { spellBar } from '../core/notation.ts';
import type { Hit, Result } from '../core/scoring.ts';
import { t } from '../i18n/index.ts';

type VF = typeof import('vexflow');

/** Positions on the five-line staff, matching the note bar. */
const KEYS: Record<Instrument, string> = {
  crash: 'a/5/x2',
  ride: 'f/5/x2',
  openhat: 'g/5/x2',
  hihat: 'g/5/x2',
  tom1: 'e/5',
  tom2: 'd/5',
  snare: 'c/5',
  floor: 'a/4',
  kick: 'f/4',
  pedal: 'd/4/x2',
};
/** Height of a pad's position on the staff, from the top of its row. The top line is F5, lines 10 apart. */
function padY(inst: Instrument): number {
  const [letter, octave] = KEYS[inst].split('/') as [string, string];
  const steps = 'cdefgab'.indexOf(letter) + Number(octave) * 7;
  return STAVE_Y + 40 + (3 + 5 * 7 - steps) * 5;
}

/** Where a tick falls across a drawn bar. */
function xAt(anchors: { tick: number; x: number }[], tick: number): number {
  let i = anchors.findLastIndex((p) => p.tick <= tick);
  if (i < 0) i = 0;
  const from = anchors[i]!;
  const to = anchors[i + 1];
  return to && to.tick > from.tick ? from.x + ((to.x - from.x) * (tick - from.tick)) / (to.tick - from.tick) : from.x;
}

const STAFF_ORDER: Instrument[] = ['pedal', 'kick', 'floor', 'snare', 'tom2', 'tom1', 'ride', 'hihat', 'openhat', 'crash'];

const ROW_H = 118;
/** Where a stave starts within its row. Its top line is 40 below this. */
const STAVE_Y = 20;
/** Extra room above each line for the names of parts, when there are any. */
const LABEL_GAP = 16;
/** Extra room below each line for the sticking, when the bars have it. */
const HAND_H = 22;
const CLEF_W = 72;
/** The narrowest a bar is drawn, so a very short one (1/16, 7/32) still has room for its signature and notes. */
const MIN_BAR_W = 110;
/** The room a time signature takes at the start of a bar. */
const SIG_W = 40;
/** Four bars to a line from this width, two from WIDE_PX, and one below that so the notes stay readable. */
const FULL_PX = 860;
const WIDE_PX = 520;
/** The notation is drawn this much smaller than VexFlow's default size, so a whole lesson fits. */
const scaleFor = (perRow: number) => (perRow === 4 ? 0.78 : 0.88);

interface Geometry {
  /** In notation units; the page shows them `scale` times as large. */
  width: number;
  height: number;
  scale: number;
  /** `len` is the bar's length in ticks and `beat` the ticks between beats. */
  bars: { index: number; x: number; w: number; row: number; len: number; clicks: number[]; pulse: number; anchors: { tick: number; x: number }[] }[];
  markers: { key: string; x: number; y: number; row: number; hand?: 'R' | 'L'; buzz?: boolean; stem: number }[];
  /** Extra height above each line, for part names. */
  gap: number;
  /** The height of a line, the sticking under it included. */
  rowH: number;
}

let loading: Promise<VF> | null = null;
const loadVexFlow = () =>
  (loading ??= import('vexflow').then(async (vf) => {
    await document.fonts.ready;
    return vf;
  }));

function draw(vf: VF, host: HTMLDivElement, shown: { index: number; bar: Bar }[], pixels: number, perRow: number, gap: number, rowH: number): Geometry {
  const { Renderer, Stave, StaveNote, Voice, Formatter, Beam, Tuplet, Dot, Articulation, Annotation, Parenthesis, ModifierPosition, GraceNote, GraceNoteGroup } = vf;
  host.replaceChildren();
  const ink = getComputedStyle(host).getPropertyValue('--notation').trim() || '#191919';
  const inked = { fillStyle: ink, strokeStyle: ink };
  const renderer = new Renderer(host, Renderer.Backends.SVG);
  const scale = scaleFor(perRow);
  const width = pixels / scale;
  // A line holds up to `perRow` bars and no more music than that many bars of 4/4, so a long bar (12/8, 7/4) starts a new line
  // or takes one to itself rather than squeezing the others.
  const rows: number[] = [];
  for (let k = 0, row = 0, count = 0, ticks = 0; k < shown.length; k++) {
    const len = barLen(shown[k]!.bar);
    if (count && (count === perRow || ticks + len > perRow * BAR)) {
      row++;
      count = 0;
      ticks = 0;
    }
    rows.push(row);
    count++;
    ticks += len;
  }
  const height = ((rows.at(-1) ?? 0) + 1) * (rowH + gap);
  renderer.resize(width, height);
  const context = renderer.getContext();
  context.setFillStyle(ink);
  context.setStrokeStyle(ink);

  const barW = (width - 20 - CLEF_W) / perRow;
  const geometry: Geometry = { width, height, scale, bars: [], markers: [], gap, rowH };

  // A bar is as wide as it is long, so the playhead keeps one speed across a short bar. A full line of equal bars
  // splits evenly; a line that isn't full borrows the scale of the one before it.
  /** Whether a bar starts with its signature written: the first bar, and wherever it changes. */
  const signed = (k: number) => k === 0 || (shown[k - 1]!.bar.time ?? '4/4') !== (shown[k]!.bar.time ?? '4/4');
  const xs: number[] = [];
  const ws: number[] = [];
  let unit = 0;
  for (let from = 0; from < shown.length; ) {
    let to = from;
    while (to < shown.length && rows[to] === rows[from]) to++;
    const lens = shown.slice(from, to).map((s) => barLen(s.bar));
    const sum = lens.reduce((a, b) => a + b, 0);
    // A full line fills the width; a last line that isn't full keeps the scale of the one before, as far as it fits.
    if (to < shown.length || lens.length === perRow) unit = (barW * perRow) / sum;
    else unit = Math.min(unit || (barW * lens.length) / sum, (barW * perRow) / sum);
    // A bar too short to read is widened, more so when it starts with a signature, and the others on its line give up
    // that room between them.
    const raw = lens.map((len) => unit * len);
    const least = lens.map((_, c) => MIN_BAR_W + (signed(from + c) ? SIG_W : 0));
    const narrow = raw.map((w, c) => w < least[c]!);
    const short = least.reduce((n, w, c) => n + (narrow[c] ? w : 0), 0);
    const wide = raw.reduce((n, w, c) => n + (narrow[c] ? 0 : w), 0);
    const squeeze = short && wide ? Math.max(0.5, (raw.reduce((a, b) => a + b, 0) - short) / wide) : 1;
    from = to;
    let at = 10;
    lens.forEach((_, c) => {
      const w = (narrow[c] ? least[c]! : raw[c]! * squeeze) + (c === 0 ? CLEF_W : 0);
      xs.push(at);
      ws.push(w);
      at += w;
    });
  }

  shown.forEach(({ index, bar }, k) => {
    const row = rows[k]!;
    const col = k > 0 && rows[k - 1] === row ? 1 : 0;
    const w = ws[k]!;
    const x = xs[k]!;
    const stave = new Stave(x, row * (rowH + gap) + gap + STAVE_Y, w);
    if (col === 0) stave.addClef('percussion');
    const sig = parseTime(bar.time ?? '4/4')!;
    // The signature is written first, and again wherever it changes.
    if (signed(k)) stave.addTimeSignature(sig.text);
    stave.setStyle(inked);
    stave.setContext(context).draw();

    const beams: InstanceType<VF['Beam']>[] = [];
    const tuplets: InstanceType<VF['Tuplet']>[] = [];
    const placed: { tick: number; note: InstanceType<VF['StaveNote']>; chord: Bar['notes'] }[] = [];
    const timeline: { tick: number; note: InstanceType<VF['StaveNote']> }[] = [];

    const tickables = spellBar(bar.notes, 0, sig.groups).flatMap((group) => {
      const staveNotes = group.symbols.map((symbol) => {
        const chord = [...symbol.notes].sort((a, b) => STAFF_ORDER.indexOf(a.inst) - STAFF_ORDER.indexOf(b.inst));
        const rest = chord.length === 0;
        const staveNote = new StaveNote({
          keys: rest ? [symbol.duration === 'w' ? 'd/5' : 'b/4'] : chord.map((n) => KEYS[n.inst]),
          duration: symbol.duration + (rest ? 'r' : ''),
          dots: symbol.dotted ? 1 : 0,
          stemDirection: 1,
          clef: 'percussion',
          alignCenter: symbol.duration === 'w',
        });
        if (symbol.dotted) Dot.buildAndAttach([staveNote], { all: true });
        staveNote.setStyle(inked);
        staveNote.setStemStyle(inked);
        staveNote.setFlagStyle(inked);
        chord.forEach((n, i) => {
          if (n.dyn === 'ghost') {
            staveNote.addModifier(new Parenthesis(ModifierPosition.LEFT), i);
            staveNote.addModifier(new Parenthesis(ModifierPosition.RIGHT), i);
          }
          if (n.grace) {
            // In a rudiment the other hand plays them, on its own pad.
            const graces = Array.from({ length: n.grace }, () => new GraceNote({ keys: [KEYS[n.graceInst ?? n.inst]], duration: n.grace === 1 ? '8' : '16', slash: n.grace === 1 }));
            const group = new GraceNoteGroup(graces, true);
            if (n.grace === 2) group.beamNotes();
            staveNote.addModifier(group, i);
          }
        });
        if (chord.some((n) => n.dyn === 'accent')) staveNote.addModifier(new Articulation('a>').setPosition(ModifierPosition.ABOVE), 0);
        if (chord.some((n) => n.inst === 'openhat')) {
          staveNote.addModifier(new Annotation('o').setVerticalJustification(Annotation.VerticalJustify.TOP), 0);
        }
        if (!rest) placed.push({ tick: symbol.tick, note: staveNote, chord });
        // A rest for the whole bar sits in the middle of it; the playhead starts at the bar's edge instead.
        if (symbol.duration !== 'w') timeline.push({ tick: symbol.tick, note: staveNote });
        return staveNote;
      });
      if (group.triplet) tuplets.push(new Tuplet(staveNotes, { numNotes: 3, notesOccupied: 2 }));
      for (const [a, b] of group.runs ?? []) tuplets.push(new Tuplet(staveNotes.slice(a, b), { numNotes: 3, notesOccupied: 2 }));
      const beamable = staveNotes.filter((n, i) => !n.isRest() && group.symbols[i]!.length < PPQ && group.symbols[i]!.duration !== 'q');
      if (beamable.length > 1) beams.push(new Beam(beamable));
      return staveNotes;
    });

    const voice = new Voice({ numBeats: sig.num, beatValue: sig.den }).setMode(Voice.Mode.SOFT);
    voice.addTickables(tickables);
    new Formatter().joinVoices([voice]).format([voice], Math.max(20, stave.getNoteEndX() - stave.getNoteStartX() - 14));
    voice.draw(context, stave);
    for (const beam of beams) {
      beam.setStyle(inked);
      beam.setContext(context).draw();
    }
    for (const tuplet of tuplets) tuplet.setContext(context).draw();

    // The playhead runs from symbol to symbol, rests included, so it keeps pace with the notation.
    const anchors: { tick: number; x: number }[] = [];
    for (const { tick, note } of timeline) {
      if (anchors.at(-1)?.tick === tick) continue;
      anchors.push({ tick, x: note.getAbsoluteX() + 5 });
    }
    if (anchors[0]?.tick !== 0) anchors.unshift({ tick: 0, x: stave.getNoteStartX() });
    for (const { note, chord } of placed) {
      const ys = note.getYs();
      // Where the stem ends, at the beam: a buzz mark goes halfway up it.
      const stem = Math.min(...ys) - note.getStemLength();
      chord.forEach((n, i) => geometry.markers.push({ key: `${index}:${n.tick}:${n.inst}`, x: note.getAbsoluteX() + 5, y: ys[i]!, row, hand: n.hand, buzz: n.buzz, stem }));
    }
    geometry.bars.push({ index, x, w, row, len: sig.len, clicks: sig.clicks, pulse: sig.pulse, anchors });
  });
  // A bar ends where the next one's first symbol is, so the playhead crosses the barline without
  // slowing down. At the end of a line it carries on at the bar's own pace, up to the barline.
  geometry.bars.forEach((b, k) => {
    const next = geometry.bars[k + 1];
    const last = b.anchors.at(-1)!;
    if (next && next.row === b.row) b.anchors.push({ tick: b.len, x: next.anchors[0]!.x });
    else {
      const first = b.anchors[0]!;
      const pace = last.tick > first.tick ? (last.x - first.x) / (last.tick - first.tick) : (b.w - 20) / b.len;
      b.anchors.push({ tick: b.len, x: Math.min(b.x + b.w - 2, last.x + pace * (b.len - last.tick)) });
    }
  });
  const svg = host.querySelector('svg');
  // VexFlow sizes the host to the unscaled notation; the page shows it scaled down.
  host.style.width = '';
  host.style.height = '';
  if (svg) {
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.style.width = `${pixels}px`;
    svg.style.height = `${height * scale}px`;
  }
  return geometry;
}

export interface StaffProps {
  /** Every bar of the lesson, in order. */
  bars: Bar[];
  /** The bar being played, or the first one when nothing is playing. */
  pointer: number;
  status: BarStatus[];
  results: Record<number, Result[]>;
  /** Hits no stroke asked for, per bar, drawn as crosses. */
  extras: Record<number, Hit[]>;
  /** Quarter notes a minute, for bars without a tempo of their own. */
  bpm: number;
  /** Songs: how fast the bars are played, as a percentage of their written tempo. */
  speed?: number;
  /** Flash the bar being played on every beat. */
  playing: boolean;
  /** A run is under way, count-in included. On a phone the staff then keeps to the next few bars. */
  running?: boolean;
  /** The staff registers a function here that moves its playhead. */
  playhead: { current: ((bar: number, tick: number | null) => void) | null };
  /** Songs: the bars picked to be played, first and last, and a way to pick them. */
  selection?: [number, number] | null;
  onPick?: (bar: number, extend: boolean) => void;
  /** A name written over the first bar of a part, by bar. */
  labels?: Record<number, string>;
  /** Songs: the staff registers a function here that scrolls a bar into view. */
  reveal?: { current: ((bar: number) => void) | null };
  /** Songs: scroll to keep the bar being played in view. */
  follow?: boolean;
  /** Rudiments: one bar to a line at every width, so a single bar fills the staff. */
  wide?: boolean;
}

/**
 * A tempo mark such as "♩ = 60" or "♪ = 120", counted in the bar's own beat, for a song bar whose tempo
 * differs from the bar before it (or the first bar). Lesson bars have no tempo of their own and get none.
 */
/** The note a tempo counts, by its length in ticks, as the music font's metronome marks: whole, half, quarter, eighth, sixteenth, 32nd. */
const NOTE_GLYPHS: Record<number, string> = { [4 * PPQ]: '\uECA2', [2 * PPQ]: '\uECA3', [PPQ]: '\uECA5', [PPQ / 2]: '\uECA7', [PPQ / 4]: '\uECA9', [PPQ / 8]: '\uECAB' };

function tempoMark(bars: Bar[], i: number, speed: number): { note: string; bpm: number } | null {
  const bpm = bars[i]?.bpm;
  if (bpm === undefined || (i > 0 && bars[i - 1]!.bpm === bpm)) return null;
  const beat = parseTime(bars[i]!.time ?? '4/4')!.beat;
  return { note: NOTE_GLYPHS[beat] ?? NOTE_GLYPHS[PPQ]!, bpm: Math.round((bpm * speed * PPQ) / beat / 100) };
}

/** The whole lesson, four bars to a line on a wide screen. A phone shows the bar being played and the three after it. */
export function Staff({ bars, pointer, status, results, extras, bpm, speed = 100, playing, running, playhead, selection, onPick, labels, reveal, follow, wide }: StaffProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const line = useRef<SVGLineElement>(null);
  const beat = useRef<SVGRectElement>(null);
  const geometry = useRef<Geometry | null>(null);
  const [layout, setLayout] = useState<Geometry | null>(null);
  const [width, setWidth] = useState(0);
  const [theme, setTheme] = useState(0);
  const [error, setError] = useState('');
  const perRow = wide ? 1 : !width || width >= FULL_PX ? 4 : width >= WIDE_PX ? 2 : 1;
  const rowH = ROW_H + (bars.some((b) => b.notes.some((n) => n.hand)) ? HAND_H : 0);
  // Every bar, however long. On a phone, one bar to a line, and while it plays only the next four, so they stay in view.
  const count = perRow === 1 && running ? Math.min(4, bars.length) : bars.length;
  const first = Math.max(0, Math.min(Math.floor(pointer / perRow) * perRow, bars.length - count));
  const shown = bars.slice(first, first + count).map((bar, k) => ({ index: first + k, bar }));

  useEffect(() => {
    const el = wrap.current!;
    const observer = new ResizeObserver(() => setWidth(Math.max(280, Math.floor(el.clientWidth))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)');
    const change = () => setTheme((t) => t + 1);
    query.addEventListener('change', change);
    // The light/dark switch in the nav sets data-theme on <html>.
    const observer = new MutationObserver(change);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      query.removeEventListener('change', change);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!width) return;
    let cancelled = false;
    loadVexFlow()
      .then((vf) => {
        if (cancelled || !host.current) return;
        const g = draw(vf, host.current, shown, width, perRow, labels ? LABEL_GAP : 0, rowH);
        geometry.current = g;
        setLayout(g);
        setError('');
      })
      .catch((e: unknown) => {
        console.error(e);
        setError(t('The notation could not be drawn.'));
      });
    return () => {
      cancelled = true;
    };
  }, [bars, bars.length, first, width, perRow, theme]);

  const followed = useRef(-1);
  useEffect(() => {
    if (!reveal) return;
    /** Scroll so the line of this bar sits a third of the way down the window. */
    reveal.current = (bar) => {
      const g = geometry.current;
      const b = g?.bars.find((x) => x.index === bar);
      if (!g || !b || !host.current) return;
      const top = host.current.getBoundingClientRect().top + window.scrollY + (b.row * (g.rowH + g.gap) + g.gap + STAVE_Y) * g.scale;
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: Math.max(0, top - window.innerHeight * 0.3), behavior: calm ? 'auto' : 'smooth' });
      followed.current = b.row;
    };
    return () => {
      reveal.current = null;
    };
  });

  useEffect(() => {
    playhead.current = (bar, tick) => {
      const g = geometry.current;
      const el = line.current;
      const lit = beat.current;
      if (!g || !el || !lit) return;
      const b = g.bars.find((x) => x.index === bar);
      if (!b || tick === null) {
        el.style.display = 'none';
        lit.style.display = 'none';
        if (!playing) followed.current = -1;
        return;
      }
      if (follow && b.row !== followed.current) reveal?.current?.(bar);
      const x = xAt(b.anchors, tick);
      const top = b.row * (g.rowH + g.gap) + g.gap + STAVE_Y;
      el.style.display = '';
      el.setAttribute('x1', String(x));
      el.setAttribute('x2', String(x));
      el.setAttribute('y1', String(top - 20));
      el.setAttribute('y2', String(top + 70));
      // The first fifth of every click, the first of the bar brightest. In 6/8 the start of each group of three is a little brighter than the clicks between.
      const k = b.clicks.findLastIndex((c) => c <= tick);
      const from = b.clicks[k] ?? 0;
      const gap = (b.clicks[k + 1] ?? b.len) - from;
      const on = tick < b.len && tick - from < gap * 0.2;
      lit.style.display = on ? '' : 'none';
      if (!on) return;
      lit.classList.toggle('downbeat', k === 0);
      lit.classList.toggle('pulse', k > 0 && b.pulse > gap && from % b.pulse === 0);
      lit.setAttribute('x', String(b.x));
      lit.setAttribute('y', String(top - 16));
      lit.setAttribute('width', String(b.w));
    };
    return () => {
      playhead.current = null;
    };
  });

  const byKey = new Map<string, Result>();
  for (const [index, rs] of Object.entries(results)) for (const r of rs) if (!r.exp.grace) byKey.set(`${index}:${r.exp.note.tick}:${r.exp.note.inst}`, r);

  return (
    <div class="staff" ref={wrap} data-testid="staff">
      {error && <p class="notice">{error}</p>}
      <div class="staff-inner" style={{ height: layout ? layout.height * layout.scale : Math.ceil(count / perRow) * (rowH + (labels ? LABEL_GAP : 0)) * scaleFor(perRow) }}>
        <div ref={host} />
        {layout && (
          <svg class="staff-overlay" viewBox={`0 0 ${layout.width} ${layout.height}`} width={layout.width * layout.scale} height={layout.height * layout.scale} aria-hidden="true">
            {layout.bars.map((b) => {
              const current = playing && b.index === pointer;
              const s = status[b.index];
              const rowY = b.row * (layout.rowH + layout.gap);
              const top = rowY + layout.gap + STAVE_Y;
              const picked = selection && b.index >= selection[0] && b.index <= selection[1];
              const mark = tempoMark(bars, b.index, speed);
              return (
                <g key={b.index}>
                  {picked && <rect class="bar-picked" x={b.x} y={top - 16} width={b.w} height={98} rx={6} />}
                  {current && <rect class="bar-now" x={b.x} y={top - 16} width={b.w} height={98} rx={6} />}
                  {/* A label stays inside its bar, so the names over narrow bars don't run into each other. */}
                  <clipPath id={`bar-label-${b.index}`}>
                    <rect x={b.x} y={rowY} width={Math.max(0, b.w - 4)} height={layout.gap ? layout.gap + 2 : top} />
                  </clipPath>
                  <text class="bar-number" x={b.x + 4} y={layout.gap ? rowY + 12 : top - 6} clip-path={`url(#bar-label-${b.index})`}>
                    {b.index + 1}
                    {labels?.[b.index] ? ` · ${labels[b.index]}` : ''}
                    {mark && (
                      <tspan class="tempo-mark">
                        {' · '}
                        <tspan class="tempo-note">{mark.note}</tspan>
                        {` = ${mark.bpm}`}
                      </tspan>
                    )}
                  </text>
                  {onPick && (
                    <rect class="bar-hit" x={b.x} y={top - 16} width={b.w} height={98} onClick={(e) => onPick(b.index, e.shiftKey)} />
                  )}
                  {s === 'pass' && <text class="bar-mark pass" x={b.x + b.w - 8} y={top - 4} text-anchor="end">✓</text>}
                  {s === 'fail' && <text class="bar-mark fail" x={b.x + b.w - 8} y={top - 4} text-anchor="end">✗</text>}
                </g>
              );
            })}
            {/* A buzz stroke is written with a z across its stem (the music font's buzz roll mark). */}
            {layout.markers.map((m) =>
              m.buzz ? (
                <text key={`z${m.key}`} class="buzz" x={m.x + 6} y={(m.y + m.stem) / 2 + 3} text-anchor="middle">
                  {'\uE22A'}
                </text>
              ) : null,
            )}
            {/* The sticking, under the staff: which hand plays each stroke. */}
            {layout.markers.map((m) =>
              m.hand ? (
                <text key={`h${m.key}`} class={`hand hand-${m.hand}`} x={m.x} y={m.row * (layout.rowH + layout.gap) + layout.gap + STAVE_Y + 40 + 40 + 24} text-anchor="middle">
                  {m.hand}
                </text>
              ) : null,
            )}
            {layout.markers.map((m) => {
              const r = byKey.get(m.key);
              if (!r || r.grade === 'pending') return null;
              return <circle key={m.key} class={`mark ${r.grade}`} cx={m.x} cy={m.y} r={9} />;
            })}
            {layout.bars.flatMap((b) =>
              (extras[b.index] ?? []).map((h) => {
                const x = xAt(b.anchors, (h.time / barMs(((bars[b.index]?.bpm ?? bpm) * speed) / 100, b.len)) * b.len);
                const y = b.row * (layout.rowH + layout.gap) + layout.gap + padY(h.inst);
                return <path key={`x${b.index}:${h.id ?? h.time}`} class="mark extra" d={`M${x - 6} ${y - 6}L${x + 6} ${y + 6}M${x + 6} ${y - 6}L${x - 6} ${y + 6}`} />;
              }),
            )}
            <rect ref={beat} class="beat-flash" height={98} rx={6} style={{ display: 'none' }} />
            <line ref={line} class="playhead" style={{ display: 'none' }} />
          </svg>
        )}
      </div>
      <ol class="sr-only" data-testid="plan" aria-label={t('The bars of this lesson')}>
        {bars.map((bar, i) => (
          <li key={i} data-bar={i}>
            {bar.notes.map((n) => (
              <span key={`${n.tick}${n.inst}`} data-tick={n.tick} data-inst={n.inst} data-dyn={n.dyn} data-grace={n.grace ?? 0} data-grace-inst={n.graceInst} />
            ))}
          </li>
        ))}
      </ol>
    </div>
  );
}
