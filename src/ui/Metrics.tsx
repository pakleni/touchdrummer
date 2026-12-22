import { ELEMENTS, elementById } from '../core/elements.ts';
import { bestStreak, type ElementInfo, elementStates, limits, MIN_BARS, secondsToday, streak, toggleOverride, toleranceAt } from '../core/progress.ts';
import { t, tn, tx } from '../i18n/index.ts';
import { store, useStore } from '../store.ts';
import { BpmStepper, describeOffset, percent } from './common.tsx';
import { Sparkline } from './charts.tsx';
import { ElementIcon } from './icons.tsx';

const RECENT = 10;
/** How many lessons the hover charts go back. */
const CHART_LESSONS = 30;

/** How a tile is coloured: by state, and once an open element has been played, by how close it is to mastery. */
export function tone(s: ElementInfo): string {
  if (s.state === 'locked') return 'locked';
  if (s.state === 'mastered') return 'mastered';
  if (s.raw === null) return 'new';
  return s.raw < 1 ? 'good' : s.raw < 1.5 ? 'fair' : 'weak';
}

const STATE_TEXT = { locked: 'Locked', unlocked: 'Open', mastered: 'Mastered' } as const;
const stateText = (s: ElementInfo['state']) => t(STATE_TEXT[s]);
const ms = (v: number) => Math.round(Math.abs(v));

/** Timing against the rest of the groove, in words. */
export const describeBias = (bias: number | null) => (bias === null ? '–' : describeOffset(bias));

/** What still stands between an open skill and mastery, most pressing first. */
export function reasons(s: ElementInfo, toleranceMs: number, bpm: number): string[] {
  const l = limits(toleranceAt(toleranceMs, bpm));
  const out: string[] = [];
  if (s.bias !== null && Math.abs(s.bias) >= l.bias)
    out.push(t(s.bias > 0 ? 'Drags {n} ms behind the rest of the groove' : 'Rushes {n} ms ahead of the rest of the groove', { n: ms(s.bias) }));
  if (s.spread !== null && s.spread >= l.spread) out.push(t('Uneven: strokes scatter ±{n} ms, aim for ±{m}', { n: ms(s.spread), m: ms(l.spread) }));
  if (s.errorRate !== null && s.errorRate >= l.error) out.push(t('Mistakes in {p} of its beats, aim for under {m}', { p: percent(s.errorRate), m: percent(l.error) }));
  if (s.bars < MIN_BARS) out.push(tn('{n} more bars to judge it', MIN_BARS - Math.floor(s.bars)));
  return out;
}

/** A skill as a tile; hovering or focusing it shows where you stand on it and how to open it. */
function SkillTile({ info, current, end }: { info: ElementInfo; current: boolean; end: boolean }) {
  const { progress, settings } = useStore();
  const e = elementById(info.id)!;
  const override = progress.overrides[info.id];
  const toggle = () => store.progress((p) => toggleOverride(p, info.id, info));
  const action =
    override === 'locked' ? 'Unlock' : override === 'unlocked' && info.manual ? 'Lock again' : info.state === 'locked' ? 'Unlock now' : null;
  const name = tx(e.name);
  const todo = info.state === 'mastered' ? [] : reasons(info, settings.toleranceMs, progress.tempo);
  const trend = progress.history
    .flatMap((h) => {
      const x = h.elements[info.id];
      // Lessons from before beats were counted show their bars instead.
      const share = x?.beats ? (x.errBeats ?? 0) / x.beats : x?.bars ? (x.err ?? 0) / x.bars : null;
      return share === null ? [] : [Math.round((1 - share) * 100)];
    })
    .slice(-CHART_LESSONS);
  const closeness = info.raw === null ? 0 : Math.min(1, 1 / Math.max(info.raw, 1e-6)) * Math.min(1, info.bars / MIN_BARS);
  return (
    <li class={`skill-wrap ${end ? 'end' : ''}`}>
      <button type="button" class={`skill ${tone(info)} ${current ? 'current' : ''}`} aria-label={`${name}: ${stateText(info.state)}`} aria-describedby={`skill-${info.id}`}>
        <ElementIcon id={info.id} />
      </button>
      <div class="skill-card" id={`skill-${info.id}`} role="tooltip">
        <div class="skill-card-head">
          <strong>{name}</strong>
          <span class={`skill-state ${tone(info)}`}>{stateText(info.state)}{info.manual ? ` ${t('by hand')}` : ''}</span>
        </div>
        <p class="muted">{tx(e.hint)}</p>
        {info.state === 'locked' && !override ? (
          <p>{t('Opens when every skill before it is mastered at {bpm} BPM.', { bpm: progress.tempo })}</p>
        ) : (
          <dl class="skill-figures">
            <dt>{t('Timing')}</dt>
            <dd>{describeBias(info.bias)}</dd>
            <dt>{t('Steadiness')}</dt>
            <dd>{info.spread === null ? '–' : `±${ms(info.spread)} ms`}</dd>
            <dt>{t('Mistakes')}</dt>
            <dd>{percent(info.errorRate)}</dd>
          </dl>
        )}
        {trend.length > 0 && (
          <div class="card-chart">
            <span class="card-chart-label">{tn('Beats without mistakes, last {n} lessons', trend.length)}</span>
            <Sparkline values={trend} label={t('{name}: beats without mistakes by lesson', { name })} goal={(1 - limits(settings.toleranceMs).error) * 100} />
          </div>
        )}
        {info.state !== 'locked' && (
          <>
            <span class={`meter ${info.state === 'mastered' ? 'full' : ''}`}><i style={{ width: `${info.state === 'mastered' ? 100 : Math.round(closeness * 100)}%` }} /></span>
            {info.state === 'mastered' ? (
              <p>{t('Mastered at {bpm} BPM.', { bpm: info.masteredAt! })}</p>
            ) : todo.length ? (
              <>
                <p>{t('To master:')}</p>
                <ul class="reasons">
                  {todo.map((r) => <li key={r}>{r}</li>)}
                </ul>
              </>
            ) : null}
          </>
        )}
        {action && <button type="button" class={action.startsWith('Lock') ? '' : 'primary'} onClick={toggle}>{t(action)}</button>}
      </div>
    </li>
  );
}

function Delta({ now, before }: { now: number; before: number | undefined }) {
  if (before === undefined) return null;
  const d = Math.round((now - before) * 100);
  if (d === 0) return <span class="delta">(±0%)</span>;
  return <span class={`delta ${d > 0 ? 'up' : 'down'}`}>({d > 0 ? '↑' : '↓'}{Math.abs(d)}%)</span>;
}

/** "Tempo:" as a heading over its figure: the label without the colon the language puts after it. */
export const bare = (label: string) => label.replace(/\s*[:：]\s*$/, '');

/** Where you stand, at the top of the practice page: the skill the lesson is built around, the tempo, how it went lately, and every skill. */
export function Metrics({ focus, running }: { focus: string; running: boolean }) {
  const { progress, settings } = useStore();
  const states = elementStates(progress, progress.tempo, settings.toleranceMs);
  const run = streak(progress);
  const history = progress.history;
  const last = history.at(-1);
  const recent = history.slice(-RECENT);
  const average = recent.length ? recent.reduce((s, h) => s + h.accuracy, 0) / recent.length : null;
  const open = states.filter((s) => s.state !== 'locked').length;
  const mastered = states.filter((s) => s.state === 'mastered').length;
  const focused = states.find((s) => s.id === focus);
  const goal = settings.dailyGoalMinutes * 60;
  const done = secondsToday(progress);
  const status = !focused
    ? ''
    : focused.bars === 0
      ? t('not played at {bpm} BPM yet', { bpm: progress.tempo })
      : focused.state === 'mastered'
        ? t('Mastered at {bpm} BPM.', { bpm: focused.masteredAt! })
        : (reasons(focused, settings.toleranceMs, progress.tempo)[0] ?? '');

  return (
    <div class="deck metrics">
      <div class="deck-top">
        <section class="deck-focus" aria-label={bare(t('Focus:'))}>
          <span class="eyebrow">{bare(t('Focus:'))}</span>
          {focused ? (
            <div class="focus-row">
              <span class={`skill big ${tone(focused)}`} aria-hidden="true"><ElementIcon id={focus} /></span>
              <div class="focus-text">
                <strong class="focus-name">{tx(elementById(focus)?.name ?? '')}</strong>
                <span class="focus-status">{status}</span>
              </div>
            </div>
          ) : null}
        </section>

        <dl class="deck-figures">
          <div class="figure">
            <dt>{t('Accuracy')}</dt>
            <dd>
              {last ? (
                <span class="hover-wrap" tabIndex={0}>
                  <strong class="figure-value">{percent(last.accuracy)}</strong> <Delta now={last.accuracy} before={history.at(-2)?.accuracy} />
                  <span class="hover-card" role="tooltip">
                    <span class="card-chart-label">{tn('Accuracy, last {n} lessons', Math.min(history.length, CHART_LESSONS))}</span>
                    <Sparkline values={history.slice(-CHART_LESSONS).map((h) => Math.round(h.accuracy * 100))} label={t('Accuracy by lesson')} />
                    <span class="muted small">{t('Best {best}, average of the last {n} {avg}', { best: percent(Math.max(...history.map((h) => h.accuracy))), n: recent.length, avg: percent(average) })}</span>
                    <span class="hover-facts">
                      <span>{bare(t('Last {n}:', { n: recent.length }))} <strong>{percent(average)}</strong></span>
                      <span>{bare(t('Lessons:'))} <strong>{progress.lessons}</strong></span>
                    </span>
                  </span>
                </span>
              ) : (
                <span class="figure-empty">{t('Play a lesson to see your accuracy.')}</span>
              )}
            </dd>
          </div>
          {last && (
            <div class="figure" title={t('Best: {n}', { n: bestStreak(progress) })}>
              <dt>{bare(t('Streak:'))}</dt>
              <dd><strong class="figure-value" data-testid="streak">{run}</strong></dd>
            </div>
          )}
          <div class={`figure daily ${done >= goal ? 'met' : ''}`}>
            <dt>{t('Daily goal')}</dt>
            <dd>
              <span class="daily-text">{tn('{done}/{goal} minutes', settings.dailyGoalMinutes, { done: Math.floor(done / 60), goal: settings.dailyGoalMinutes })}</span>
              <span class="meter"><i style={{ width: `${Math.min(100, (done / goal) * 100)}%` }} /></span>
            </dd>
          </div>
        </dl>

        <section class="deck-tempo" aria-label={t('Tempo')}>
          <span class="eyebrow">{t('Tempo')}</span>
          <BpmStepper value={progress.tempo} disabled={running} big onChange={(tempo) => store.progress((p) => ({ ...p, tempo }))} />
        </section>
      </div>

      <section class="deck-skills" aria-label={bare(t('Skills:'))}>
        <div class="deck-skills-head">
          <span class="eyebrow">{bare(t('Skills:'))}</span>
          <span class="deck-skills-count">{t('{open} of {total} skills open, {mastered} mastered at {bpm} BPM', { open, total: ELEMENTS.length, mastered, bpm: progress.tempo })}</span>
        </div>
        <ul class="skills" aria-label={t('{open} of {total} skills open, {mastered} mastered at {bpm} BPM', { open, total: ELEMENTS.length, mastered, bpm: progress.tempo })}>
          {ELEMENTS.map((e, i) => (
            <SkillTile key={e.id} info={states[i]!} current={e.id === focus} end={i >= ELEMENTS.length / 2} />
          ))}
        </ul>
      </section>
    </div>
  );
}
