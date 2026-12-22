import type { JSX } from 'preact';
import { type Bar, barLen, type Instrument, INSTRUMENTS } from '../core/music.ts';
import type { Song } from '../core/song.ts';
import { hasBest, isMastered, type SongStat } from '../core/songstats.ts';
import { t } from '../i18n/index.ts';

/** The small pictures of a song: its groove as a step grid, its parts as a strip, and how its best run went. */

/** How an accuracy reads, by the theme's status colours: on target, close, or still a way off. */
export const scoreTone = (acc: number): 'good' | 'off' | 'miss' => (acc >= 0.9 ? 'good' : acc >= 0.7 ? 'off' : 'miss');

/** The kit colour each pad is drawn in. The open hi-hat is a hi-hat. */
const TOKEN: Record<Instrument, string> = {
  crash: 'crash',
  ride: 'ride',
  openhat: 'hihat',
  hihat: 'hihat',
  tom1: 'tom1',
  tom2: 'tom2',
  snare: 'snare',
  floor: 'floor',
  kick: 'kick',
  pedal: 'pedal',
};
const MAX_STEPS = 32;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * A bar as a grid: a row for each pad it uses, cymbals on top as on the staff, and a column for each step. A hit is
 * filled in its pad's colour, a ghost note faintly. Decorative: the same song is named in text beside it.
 */
export function SongThumb({ bar, big }: { bar: Bar | null; big?: boolean }) {
  const len = bar ? barLen(bar) : 0;
  const notes = bar?.notes ?? [];
  const rows = INSTRUMENTS.filter((i) => notes.some((n) => n.inst === i));
  // The finest step the notes need, but no finer than 32 to the bar, so a busy bar still reads at this size.
  const step = Math.max(len / MAX_STEPS, notes.reduce((g, n) => gcd(g, n.tick), len) || len);
  const cols = Math.max(1, Math.round(len / step));
  const lines = rows.length || 3;
  const cells: JSX.Element[] = [];
  for (let r = 0; r < lines; r++) {
    for (let c = 0; c < cols; c++) {
      const inst = rows[r];
      const hit = inst ? notes.find((n) => n.inst === inst && Math.round(n.tick / step) === c) : undefined;
      cells.push(
        <rect
          key={`${r}-${c}`}
          class={hit ? 'thumb-hit' : 'thumb-rest'}
          x={c * 10 + 1}
          y={r * 10 + 1}
          width={8}
          height={8}
          rx={1.5}
          style={hit ? { fill: `var(--${TOKEN[inst!]})`, opacity: hit.dyn === 'ghost' ? 0.45 : 1 } : undefined}
        />,
      );
    }
  }
  return (
    <span class={`song-thumb ${big ? 'big' : ''}`} aria-hidden="true">
      <svg viewBox={`0 0 ${cols * 10} ${lines * 10}`} preserveAspectRatio="none">{cells}</svg>
    </span>
  );
}

/** "×6" after a part played more than once. */
const times = (n: number) => (n > 1 ? <small>×{n}</small> : null);

interface StripProps {
  song: Song;
  /** The first and last bar of each section in the order played (see `sectionSpans`). */
  spans: [number, number][];
  /** The best share of clean bars each section has had, to fill it in by. */
  levels?: (number | null)[];
  /** Big: the strip at the top of the song, whose parts can be picked; mini: a line in the library row. */
  size: 'mini' | 'big';
  /** The section picked, for the big strip. */
  current?: number | null;
  onPick?: (section: number) => void;
  disabled?: boolean;
  /** Name the bars each part takes above it, as a ruler. */
  ruler?: boolean;
}

/** The song's parts side by side, each as wide as the bars it takes, filled in as far as its best run went. */
export function SectionStrip({ song, spans, levels, size, current = null, onPick, disabled, ruler }: StripProps) {
  const parts = song.sections.map((s, i) => ({ s, i, span: spans[i]!, bars: spans[i]![0] < 0 ? 0 : spans[i]![1] - spans[i]![0] + 1, level: levels?.[i] ?? null })).filter((p) => p.bars > 0);
  if (size === 'mini') {
    return (
      <span class="strip mini" aria-hidden="true">
        <span class="strip-bars">
          {parts.map((p) => (
            <i key={p.i} style={{ flexGrow: p.bars }} />
          ))}
        </span>
        <span class="strip-names">{parts.map((p) => p.s.name).join(' · ')}</span>
      </span>
    );
  }
  return (
    <div class="strip big" role="group" aria-label={t('Part of the song')}>
      {parts.map((p) => {
        const tone = p.level === null ? '' : scoreTone(p.level);
        const label = p.level === null ? p.s.name : `${p.s.name}: ${Math.round(p.level * 100)}%`;
        const [a, z] = [p.span[0] + 1, p.span[1] + 1];
        return (
          <span key={p.i} class="strip-cell" style={{ flexGrow: p.bars }}>
            {ruler && <span class="strip-ruler">{a === z ? t('Bar {n}', { n: a }) : t('Bars {a}–{b}', { a, b: z })}</span>}
          <button
            type="button"
            class={`strip-part ${tone}`}
            style={p.level === null ? undefined : { '--acc': `${Math.round(p.level * 100)}%` }}
            aria-pressed={current === p.i}
            aria-label={label}
            disabled={disabled || !onPick}
            onClick={() => onPick?.(p.i)}
          >
            <span class="strip-name">
              {p.s.name}
              {times(p.s.repeat)}
            </span>
            {p.level !== null && <span class="strip-level">{Math.round(p.level * 100)}%</span>}
          </button>
          </span>
        );
      })}
    </div>
  );
}

/** How a song's best run went: a hollow ring before it has a best, a dot after, teal once mastered; then the score and its tempo. */
export function BestBadge({ stat }: { stat: SongStat | undefined }) {
  if (!stat || !hasBest(stat)) {
    return (
      <span class="best-badge">
        <i class="best-dot" data-state={stat?.plays ? 'played' : 'none'} aria-hidden="true" />
        <span class="best-text">
          <strong>–</strong>
          <small>{stat?.plays ? t('No full run yet') : t('Not played')}</small>
        </span>
      </span>
    );
  }
  return (
    <span class="best-badge">
      <i class="best-dot" data-state={isMastered(stat) ? 'mastered' : 'played'} aria-hidden="true" />
      <span class="best-text">
        <strong class={scoreTone(stat.best)}>{Math.round(stat.best * 100)}%</strong>
        <small>{t('at {pct}%', { pct: Math.round(stat.bestAt) })}</small>
      </span>
    </span>
  );
}
