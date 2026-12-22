import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { ELEMENTS } from '../core/elements.ts';
import { bestStreak, type ElementInfo, elementStates, playedTempos, practiceCalendar, type Progress, streak, todayKey, toggleOverride } from '../core/progress.ts';
import { lang, t, tn, tx } from '../i18n/index.ts';
import { store, useStore } from '../store.ts';
import { percent } from './common.tsx';
import { LineChart } from './charts.tsx';
import { ElementIcon } from './icons.tsx';
import { bare, describeBias, tone } from './Metrics.tsx';

/** A skill's accuracy over its latest lessons at a tempo, from the lesson history. */
function accuracyAt(p: Progress, id: string, bpm: number): number | null {
  const lessons = p.history.filter((h) => h.bpm === bpm && h.elements[id]?.n).slice(-10);
  const n = lessons.reduce((a, h) => a + h.elements[id]!.n, 0);
  return n ? lessons.reduce((a, h) => a + h.elements[id]!.ok, 0) / n : null;
}

const STATE_LABEL = { locked: 'Locked', unlocked: 'Unlocked', mastered: 'Mastered' } as const;

function ElementMap({ states, tempo, children }: { states: ElementInfo[]; tempo: number; children: ComponentChildren }) {
  return (
    <section class="panel">
      <div class="panel-head">
        <h2>{t('Skills at {bpm} BPM', { bpm: tempo })}</h2>
        {children}
      </div>
      <p class="muted small">{t('Master each skill at this tempo to open the next one. Click a skill to open or close it by hand.')}</p>
      <ol class="element-map">
        {ELEMENTS.map((e, i) => {
          const s = states[i]!;
          return (
            <li key={e.id}>
              <button
                type="button"
                class={`element ${s.state} ${s.manual ? 'manual' : ''}`}
                title={`${tx(e.hint)} ${t(s.manual ? 'Click to go back to automatic.' : s.state === 'locked' ? 'Click to unlock by hand.' : 'Click to lock by hand.')}`}
                onClick={() => store.progress((p) => toggleOverride(p, e.id, s))}
              >
                <span class={`skill ${tone(s)}`} aria-hidden="true"><ElementIcon id={e.id} /></span>
                <span class="element-name">{tx(e.name)}</span>
                <span class="element-state">
                  {t(STATE_LABEL[s.state])}
                  {s.manual && ` · ${t('manual')}`}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** The weekday a week starts on in the reader's locale (0 for Sunday), where the browser can tell. */
function weekStart(): number {
  const locale = new Intl.Locale(lang()) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
  const first = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay;
  return first === undefined ? 1 : first % 7;
}

/** Which days were practised, shaded by how close each came to the daily goal. */
function PracticeCalendar({ progress, goalMinutes }: { progress: Progress; goalMinutes: number }) {
  const start = weekStart();
  const today = todayKey();
  const { weeks, practised } = practiceCalendar(progress, goalMinutes * 60, Date.now(), start);
  const month = new Intl.DateTimeFormat(lang(), { month: 'short' });
  const weekday = new Intl.DateTimeFormat(lang(), { weekday: 'short' });
  const full = new Intl.DateTimeFormat(lang(), { dateStyle: 'medium' });
  const parse = (date: string) => new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
  // A month's name goes over the first week of it, if the last name has room to end.
  let lastLabel = -3;
  const labels = weeks.map((week, i) => {
    const m = parse(week[0]!.date).getMonth();
    const named = i === 0 || m !== parse(weeks[i - 1]![0]!.date).getMonth();
    if (!named || i - lastLabel < 3) return '';
    lastLabel = i;
    return month.format(parse(week[0]!.date));
  });
  return (
    <section class="panel">
      <h2>{t('Practice calendar')}</h2>
      <p class="muted small">{t('Stronger colour means closer to your daily goal.')}</p>
      <div class="calendar" role="img" aria-label={`${t('Practice calendar')}: ${t('Days practised: {n}', { n: practised })}`}>
        <div class="cal-days" aria-hidden="true">
          <span />
          {weeks[0]!.map((day, i) => <span key={day.date}>{i % 2 === 0 ? weekday.format(parse(day.date)) : ''}</span>)}
        </div>
        {weeks.map((week, w) => (
          <div class="cal-week" key={week[0]!.date}>
            <span class="cal-month" aria-hidden="true">{labels[w]}</span>
            {week.map((day) => (
              <i
                key={day.date}
                class={`day lvl-${day.level} ${day.future ? 'future' : ''} ${day.date === today ? 'today' : ''}`}
                title={day.future ? undefined : `${full.format(parse(day.date))}: ${day.seconds > 0 ? tn('{n} minutes', Math.max(1, Math.round(day.seconds / 60))) : t('No practice')}`}
              />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

export function Stats() {
  const { progress, settings } = useStore();
  const tempos = playedTempos(progress);
  const [tempo, setTempo] = useState(progress.tempo);
  const [chart, setChart] = useState('all');
  const states = elementStates(progress, tempo, settings.toleranceMs);
  const options = [...new Set([...tempos, progress.tempo])].sort((a, b) => a - b);
  const when = (at: number) => new Date(at).toLocaleString(lang(), { dateStyle: 'medium', timeStyle: 'short' });

  const history = progress.history.slice(-60);
  const series = history.flatMap((h) => {
    if (chart === 'all') return [{ at: h.at, value: Math.round(h.accuracy * 100) }];
    const e = h.elements[chart];
    return e?.n ? [{ at: h.at, value: Math.round((e.ok / e.n) * 100) }] : [];
  });

  const recent = progress.history.slice(-10);
  const average = recent.length ? recent.reduce((a, h) => a + h.accuracy, 0) / recent.length : null;
  const practised = practiceCalendar(progress, settings.dailyGoalMinutes * 60, Date.now(), 1).practised;

  return (
    <div class="page">
      {!progress.history.length && <p class="muted">{t('Finish a lesson and your accuracy shows up here.')}</p>}

      {progress.history.length > 0 && (
        <dl class="summary">
          <div>
            <dt>{t('Lessons')}</dt>
            <dd>{progress.lessons}</dd>
          </div>
          <div>
            <dt>{t('Accuracy')}</dt>
            <dd>{percent(average)} <small>{bare(t('Last {n}:', { n: recent.length }))}</small></dd>
          </div>
          <div>
            <dt>{bare(t('Streak:'))}</dt>
            <dd>{streak(progress)} <small>{t('Best: {n}', { n: bestStreak(progress) })}</small></dd>
          </div>
          <div>
            <dt>{t('Days practised')}</dt>
            <dd>{practised}</dd>
          </div>
        </dl>
      )}

      <ElementMap states={states} tempo={tempo}>
        <label class="field">
          <span class="field-label">{t('Tempo')}</span>
          <select value={tempo} onChange={(e) => setTempo(Number(e.currentTarget.value))}>
            {options.map((o) => (
              <option key={o} value={o}>{o} BPM</option>
            ))}
          </select>
        </label>
      </ElementMap>

      <div class="panel-pair">
        <PracticeCalendar progress={progress} goalMinutes={settings.dailyGoalMinutes} />
        <section class="panel">
          <div class="panel-head">
            <h2>{t('Accuracy over time')}</h2>
            <label class="field">
              <span class="field-label">{t('Show')}</span>
              <select value={chart} onChange={(e) => setChart(e.currentTarget.value)}>
                <option value="all">{t('All lessons')}</option>
                {ELEMENTS.map((e) => (
                  <option key={e.id} value={e.id}>{tx(e.name)}</option>
                ))}
              </select>
            </label>
          </div>
          <LineChart
            title={t('Accuracy')}
            unit="%"
            domain={[0, 100]}
            values={series.map((s) => s.value)}
            labels={series.map((s) => when(s.at))}
          />
        </section>
      </div>

      {states.some((s) => s.bars > 0) && (
        <section class="panel">
          <h2>{t('Mastery at {bpm} BPM', { bpm: tempo })}</h2>
          <p class="muted small">{t('Timing is measured against the rest of the groove. A skill is mastered once it has been in enough bars and all three are within their limits.')}</p>
          <div class="table-scroll">
            <table>
              <thead>
                <tr><th>{t('Skill')}</th><th>{t('Timing')}</th><th>{t('Steadiness')}</th><th>{t('Mistakes')}</th><th>{t('Bars')}</th><th /></tr>
              </thead>
              <tbody>
                {states.filter((s) => s.bars > 0).map((s) => (
                  <tr key={s.id}>
                    <td>{tx(ELEMENTS.find((e) => e.id === s.id)!.name)}</td>
                    <td>{describeBias(s.bias)}</td>
                    <td>{s.spread === null ? '–' : `±${Math.round(s.spread)} ms`}</td>
                    <td>{percent(s.errorRate)}</td>
                    <td>{Math.floor(s.bars)}</td>
                    <td><span class={`state-pill ${s.state}`}>{t(STATE_LABEL[s.state])}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tempos.length > 0 && (
        <section class="panel">
          <h2>{t('Accuracy by skill and tempo')}</h2>
          <div class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{t('Skill')}</th>
                  {tempos.map((bpm) => (
                    <th key={bpm}>{bpm}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ELEMENTS.filter((e) => tempos.some((bpm) => progress.elements[e.id]?.[bpm])).map((e) => (
                  <tr key={e.id}>
                    <td>{tx(e.name)}</td>
                    {tempos.map((bpm) => {
                      const a = accuracyAt(progress, e.id, bpm);
                      return <td key={bpm} class={a === null ? '' : a >= 0.8 ? 'good' : 'weak'}>{percent(a)}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {progress.history.length > 0 && (
        <section class="panel">
          <h2>{t('Recent lessons')}</h2>
          <div class="table-scroll">
            <table>
              <thead>
                <tr><th>{t('When')}</th><th>{t('Tempo')}</th><th>{t('Accuracy')}</th><th>{t('Bars')}</th><th>{t('With mistakes')}</th></tr>
              </thead>
              <tbody>
                {progress.history.slice(-15).reverse().map((h) => (
                  <tr key={h.at}>
                    <td>{when(h.at)}</td>
                    <td>{h.bpm} BPM</td>
                    <td>{percent(h.accuracy)}</td>
                    <td>{h.bars}</td>
                    <td>{h.failed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
