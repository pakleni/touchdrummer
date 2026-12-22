import { elementById } from '../core/elements.ts';
import type { LessonSummary } from '../audio/runner.ts';
import { t, tn, tx } from '../i18n/index.ts';
import { describeOffset, percent } from './common.tsx';

export interface LessonResult {
  summary: LessonSummary;
  /** Elements that opened because of this lesson. */
  unlocked: string[];
  /** Elements that became mastered. */
  mastered: string[];
  /** Every skill is mastered at this tempo, so a faster one is worth a try. */
  allMastered: boolean;
  /** Lessons in a row without a bar with a mistake, this one included. */
  streak: number;
}

interface Props {
  result: LessonResult;
  /** What each pad does now, for the buttons. */
  pads: { retry: string; next: string; listen: string };
  onRetry: () => void;
  onNext: () => void;
  onListen: () => void;
  onFaster: () => void;
}

const name = (id: string) => tx(elementById(id)?.name ?? id);

export function Results({ result, pads, onRetry, onNext, onListen, onFaster }: Props) {
  const { summary, unlocked, mastered, allMastered, streak } = result;
  if (summary.hits === 0) {
    return (
      <div class="results" data-testid="results">
        <h2>{t("I didn't hear anything")}</h2>
        <p class="muted">{t('Play along when the count-in ends. If you did, check your kit in Settings.')}</p>
        <Buttons pads={pads} onRetry={onRetry} onNext={onNext} onListen={onListen} again />
      </div>
    );
  }
  const practised = Object.entries(summary.tallies)
    .filter(([, t]) => t.n >= 3)
    .sort((a, b) => a[1].ok / a[1].n - b[1].ok / b[1].n);
  return (
    <div class="results" data-testid="results">
      <div class="results-head">
        <div>
          <span class="big-number" data-testid="accuracy">{percent(summary.accuracy)}</span>
          <span class="muted"> {t('accurate')}</span>
        </div>
        <ul class="facts">
          <li>
            <strong>{summary.meanOffset === null ? '–' : describeOffset(summary.meanOffset)}</strong>
            <span>{t('on average')}</span>
          </li>
          <li>
            <strong data-testid="mistakes">{summary.failedAttempts}</strong>
            <span>{tn('bars with mistakes', summary.failedAttempts)}</span>
          </li>
          <li>
            <strong>{summary.bars}</strong>
            <span>{tn('bars at {bpm} BPM', summary.bars, { bpm: summary.bpm })}</span>
          </li>
        </ul>
      </div>

      {allMastered && (
        <div class="offer">
          <p>{t('Every skill is mastered at {bpm} BPM.', { bpm: summary.bpm })}</p>
          <button type="button" class="primary" onClick={onFaster}>{t('Try {bpm} BPM', { bpm: summary.bpm + 5 })}</button>
        </div>
      )}

      {(unlocked.length > 0 || mastered.length > 0 || streak >= 2) && (
        <ul class="news">
          {streak >= 2 && <li class="news-streak" data-testid="streak-news">{tn('{n} lessons in a row without mistakes', streak)}</li>}
          {unlocked.map((id) => (
            <li key={`u${id}`} class="news-unlock"><strong>{t('Unlocked:')}</strong> {name(id)}</li>
          ))}
          {mastered.map((id) => (
            <li key={`m${id}`} class="news-master"><strong>{t('Mastered:')}</strong> {name(id)}</li>
          ))}
        </ul>
      )}

      <ul class="elements">
        {practised.map(([id, t]) => (
          <li key={id} class={t.ok / t.n >= 0.8 ? 'good' : 'weak'}>
            <span>{name(id)}</span>
            <strong>{percent(t.ok / t.n)}</strong>
          </li>
        ))}
      </ul>
      <Buttons pads={pads} onRetry={onRetry} onNext={onNext} onListen={onListen} />
    </div>
  );
}

/** With `again`, nothing was heard, so playing the same lesson again is what is offered first. */
function Buttons({ pads, onRetry, onNext, onListen, again }: Omit<Props, 'result' | 'onFaster'> & { again?: boolean }) {
  return (
    <div class="actions">
      <button type="button" class={again ? 'primary' : ''} onClick={onRetry}>{t('Replay')} <kbd>{pads.retry}</kbd></button>
      <button type="button" class={again ? '' : 'primary'} onClick={onNext}>{t('Next lesson')} <kbd>{pads.next}</kbd></button>
      <button type="button" onClick={onListen}>{t('Listen')} <kbd>{pads.listen}</kbd></button>
    </div>
  );
}
