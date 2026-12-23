import { useState } from 'preact/hooks';
import { t } from '../i18n/index.ts';

const W = 560;
const H = 190;

/** A single line over time, with a hover readout. */
export function LineChart({ title, values, labels, domain, unit = '' }: { title: string; values: number[]; labels: string[]; domain: [number, number]; unit?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const left = 36;
  const right = 40;
  const top = 12;
  const bottom = H - 22;
  const [lo, hi] = domain;
  const x = (i: number) => (values.length === 1 ? (left + W - right) / 2 : left + (i * (W - left - right)) / (values.length - 1));
  const y = (v: number) => bottom - ((v - lo) / (hi - lo || 1)) * (bottom - top);
  const shown = hover ?? values.length - 1;
  return (
    <figure class="chart">
      {/* The section around the chart names it; the caption only reads out the lesson under the pointer. */}
      <figcaption class="sr-only">{title}</figcaption>
      <p class="chart-readout muted" aria-hidden="true">{hover === null ? '\u00a0' : `${labels[hover]}: ${values[hover]}${unit}`}</p>
      {values.length === 0 ? (
        <p class="muted">{t('Nothing yet.')}</p>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={title}
          onMouseMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - box.left) / box.width) * W;
            const i = Math.round(((px - left) / (W - left - right)) * (values.length - 1));
            setHover(Math.max(0, Math.min(values.length - 1, i)));
          }}
          onMouseLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient id="chart-fill" x1="0" x2="0" y1="0" y2="1">
              <stop class="fill-top" offset="0" />
              <stop class="fill-end" offset="1" />
            </linearGradient>
          </defs>
          {[lo, (lo + hi) / 2, hi].map((v) => (
            <g key={v}>
              <line class="gridline" x1={left} x2={W - right} y1={y(v)} y2={y(v)} />
              <text class="tick" x={left - 6} y={y(v) + 4} text-anchor="end">{Math.round(v)}{unit}</text>
            </g>
          ))}
          <text class="tick" x={left} y={H - 5}>{t('oldest')}</text>
          <text class="tick" x={W - right} y={H - 5} text-anchor="end">{t('latest')}</text>
          {hover !== null && <line class="axis" x1={x(hover)} x2={x(hover)} y1={top} y2={bottom} />}
          {values.length > 1 && <polygon class="area" points={`${x(0)},${bottom} ${values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} ${x(values.length - 1)},${bottom}`} />}
          <polyline class="line" points={values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
          <circle class="dot" cx={x(shown)} cy={y(values[shown]!)} r={4.5} />
          <text class="value" x={x(values.length - 1) + 9} y={y(values.at(-1)!) + 4}>{values.at(-1)}{unit}</text>
        </svg>
      )}
    </figure>
  );
}

const SW = 240;
const SH = 64;

/** A small accuracy line for hover cards: one point per lesson, with the mastery mark dashed. `width` draws it wider, for a row rather than a card. */
export function Sparkline({ values, label, goal, width = SW }: { values: number[]; label: string; goal?: number; width?: number }) {
  if (values.length === 0) return <p class="muted small">{t('No lessons with this yet.')}</p>;
  const pad = 6;
  const right = 30;
  // Zoom in on the range the scores actually cover, in steps of 10, so small changes show.
  const lo = Math.max(0, Math.floor((Math.min(...values, goal ?? 100) - 5) / 10) * 10);
  const x = (i: number) => (values.length === 1 ? (width - right) / 2 : pad + (i * (width - right - 2 * pad)) / (values.length - 1));
  const y = (v: number) => SH - pad - ((v - lo) / (100 - lo)) * (SH - 2 * pad);
  const last = values.at(-1)!;
  return (
    <svg class="sparkline" viewBox={`0 0 ${width} ${SH}`} role="img" aria-label={`${label}: ${values.join('%, ')}%`}>
      <line class="gridline" x1={0} x2={width - right} y1={y(100)} y2={y(100)} />
      <line class="gridline" x1={0} x2={width - right} y1={y(lo)} y2={y(lo)} />
      <text class="tick" x={width - right + 5} y={y(100) + 4}>100%</text>
      <text class="tick" x={width - right + 5} y={y(lo) + 4}>{lo}%</text>
      {goal !== undefined && <line class="goal" x1={0} x2={width - right} y1={y(goal)} y2={y(goal)} />}
      {values.length > 1 && <polyline class="line" points={values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />}
      <circle class="dot" cx={x(values.length - 1)} cy={y(last)} r={3.5} />
    </svg>
  );
}
