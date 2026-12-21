import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { audio } from '../audio/engine.ts';
import { Runner, type RunnerState } from '../audio/runner.ts';
import { clicksOf, INSTRUMENT_NAMES, type Instrument } from '../core/music.ts';
import { MAX_BPM, MIN_BPM, recordRudiment, toleranceAt } from '../core/progress.ts';
import { dealPads, FAMILIES, type Hand, type Pads, type Readout, readout, RUDIMENTS, type Rudiment, type RudimentFamily, rudimentById, rudimentBar } from '../core/rudiments.ts';
import type { BarGrade } from '../core/scoring.ts';
import { type Key, rich, t, tx } from '../i18n/index.ts';
import { hits as padHits, keyFor, kitsInUse } from '../input/input.ts';
import { recordPracticeTime, store, useStore } from '../store.ts';
import { describeOffset, Step } from './common.tsx';
import { PAD_GUARD_MS } from './songParts.ts';
import { Staff } from './Staff.tsx';
import { useMidi } from './useMidi.ts';

/** Rudiments: one bar looped until you stop, each hand on its own pad so the sticking can be judged. It never touches skill progress. */

/** The readout covers this many bars, so it shows how the playing is going now rather than since the start. */
const WINDOW = 8;
/** Clean bars in a row that count as a tempo played cleanly, and that the speed-up waits for. */
const STREAK = 4;
const SPEED_STEP = 5;

const FAMILY_NAMES: Record<RudimentFamily, Key> = { rolls: 'Rolls', diddles: 'Diddles', flams: 'Flams', drags: 'Drags' };

const LAST = 'touchdrummer-rudiment';
const remembered = (): Rudiment => {
  try {
    return rudimentById(localStorage.getItem(LAST) ?? '') ?? rudimentById('single-paradiddle')!;
  } catch {
    return rudimentById('single-paradiddle')!;
  }
};

/** One hand and the pad it plays, coloured as the kit is everywhere else. */
function HandCard({ hand, inst, kit }: { hand: Hand; inst: Instrument; kit: boolean }) {
  const key = kit ? undefined : keyFor(inst);
  return (
    <div class={`hand-card hand-${hand}`} style={{ '--pad': `var(--${inst})` }}>
      <b class="hand-letter" aria-hidden="true">{hand}</b>
      <span class="hand-what">
        <span class="hand-name">{t(hand === 'R' ? 'Right hand' : 'Left hand')}</span>
        <strong>{tx(INSTRUMENT_NAMES[inst])}</strong>
      </span>
      {key && <kbd>{key}</kbd>}
    </div>
  );
}

const offsetText = (ms: number | null) => (ms === null ? '–' : describeOffset(ms));
/** How far off a hand is on average, as a state: within a few ms is even. */
const tone = (ms: number | null, limit: number) => (ms === null ? '' : Math.abs(ms) <= limit / 4 ? 'good' : Math.abs(ms) <= limit / 2 ? 'off' : 'miss');

function ReadoutRow({ r, limit }: { r: Readout; limit: number }) {
  return (
    <dl class="rud-readout" aria-live="polite">
      <div>
        <dt>{t('Clean bars')}</dt>
        <dd>
          <strong>{r.clean}</strong> / {r.bars}
        </dd>
      </div>
      <div>
        <dt>{t('Accuracy')}</dt>
        <dd>
          <strong>{Math.round(r.accuracy * 100)}%</strong>
        </dd>
      </div>
      <div>
        <dt>{t('Evenness')}</dt>
        <dd class={tone(r.spread, limit)}>
          <strong>{r.spread === null ? '–' : `±${Math.round(r.spread)}`}</strong> ms
        </dd>
      </div>
      <div>
        <dt>{t('Right hand')}</dt>
        <dd class={tone(r.hands.R, limit)}>{offsetText(r.hands.R)}</dd>
      </div>
      <div>
        <dt>{t('Left hand')}</dt>
        <dd class={tone(r.hands.L, limit)}>{offsetText(r.hands.L)}</dd>
      </div>
      <div>
        <dt>{t('Wrong hand')}</dt>
        <dd class={r.wrong ? 'miss' : 'good'}>
          <strong>{r.wrong}</strong>
        </dd>
      </div>
    </dl>
  );
}

function Player({ rudiment, pads, onDeal }: { rudiment: Rudiment; pads: Pads; onDeal: () => void }) {
  const midi = useMidi();
  const kit = kitsInUse(midi).length > 0;
  const { settings, progress } = useStore();
  const padName = (i: Instrument) => (kit ? tx(INSTRUMENT_NAMES[i]) : (keyFor(i) ?? tx(INSTRUMENT_NAMES[i])));
  const bar = useMemo(() => rudimentBar(rudiment, pads), [rudiment, pads]);
  const [tempo, setTempo] = useState(rudiment.bpm);
  const [speedUp, setSpeedUp] = useState(false);
  const [snap, setSnap] = useState<RunnerState | null>(null);
  const [recent, setRecent] = useState<BarGrade[]>([]);
  const [best, setBest] = useState<number | null>(null);
  const [blocked, setBlocked] = useState(false);
  const runner = useRef<Runner | null>(null);
  const starting = useRef(false);
  const endedAt = useRef(-Infinity);
  const playhead = useRef<(bar: number, tick: number | null) => void>(null);
  const streak = useRef(0);
  /** The tempo the run started at, which the runner's speed is a multiple of. */
  const startedAt = useRef(tempo);
  const live = useRef({ tempo, speedUp });
  live.current = { tempo, speedUp };
  const running = snap !== null && snap.phase !== 'done';
  const record = progress.rudiments[rudiment.id];

  // Another rudiment starts at its own tempo, with nothing to show yet.
  useEffect(() => {
    setTempo(rudiment.bpm);
    setRecent([]);
    setBest(null);
  }, [rudiment.id]);

  const changeTempo = (bpm: number) => {
    setTempo(bpm);
    // While playing, the next bars take it.
    if (runner.current) runner.current.tempo = bpm;
    streak.current = 0;
  };

  const begin = async (demo: boolean) => {
    if (runner.current || starting.current) return;
    starting.current = true;
    const ok = await audio.resume();
    starting.current = false;
    if (!ok) return setBlocked(true);
    setBlocked(false);
    (document.activeElement as HTMLElement | null)?.blur();
    const s = store.get().settings;
    audio.setVolumes(s.clickVolume, s.drumVolume);
    const r = new Runner({
      bpm: tempo,
      clicks: clicksOf,
      units: [[bar]],
      demo,
      countIn: !demo,
      loop: !demo,
      grade: { toleranceMs: toleranceAt(s.toleranceMs, tempo), ghostMax: s.ghostMax, accentMin: s.accentMin, mergeHats: s.mergeHats },
      toleranceAt: (bpm) => toleranceAt(s.toleranceMs, bpm),
      latencyMs: s.latencyMs,
    });
    runner.current = r;
    startedAt.current = tempo;
    streak.current = 0;
    r.onChange = () => setSnap(r.state);
    r.onFrame = (b, tick) => playhead.current?.(b, tick);
    r.onBar = (grade, bpm) => {
      setRecent((list) => [...list, grade].slice(-WINDOW));
      streak.current = grade.passed ? streak.current + 1 : 0;
      if (streak.current < STREAK) return;
      // Clean for long enough: the tempo counts as played, and the speed-up moves on.
      streak.current = 0;
      const played = Math.round(bpm);
      setBest((b) => Math.max(b ?? 0, played));
      store.progress((p) => recordRudiment(p, rudiment.id, played));
      const { tempo: now, speedUp: faster } = live.current;
      if (faster && now < MAX_BPM) changeTempo(Math.min(MAX_BPM, now + SPEED_STEP));
    };
    r.onDone = () => {
      runner.current = null;
      endedAt.current = performance.now();
      setSnap(r.state);
    };
    if (!demo) {
      setRecent([]);
      setBest(null);
    }
    setSnap(r.state);
    r.begin();
  };

  const stop = () => {
    const r = runner.current;
    if (!r) return;
    const { seconds, played } = r.stop();
    runner.current = null;
    endedAt.current = performance.now();
    setSnap(null);
    if (played) recordPracticeTime(seconds);
  };

  const act = useRef({ begin, stop });
  act.current = { begin, stop };

  // The drums start it, as on the other pages: the pad for listening listens, the next and retry pads start.
  useEffect(
    () =>
      padHits.on((h) => {
        const s = store.get().settings;
        if (!h.inst || runner.current || starting.current) return;
        if (performance.now() - endedAt.current < PAD_GUARD_MS) return;
        if (s.calibration === 'none' && kit) return;
        if (h.inst === s.padListen) void act.current.begin(true);
        else if (h.inst === s.padNext || h.inst === s.padRetry) void act.current.begin(false);
      }),
    [kit],
  );

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement).closest('input, select, textarea, a, summary, button')) return;
      if (e.code === 'Escape') act.current.stop();
      else if (e.code === 'Enter' && !runner.current) {
        e.preventDefault();
        void act.current.begin(false);
      }
    };
    window.addEventListener('keydown', key);
    const hidden = () => document.hidden && act.current.stop();
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('keydown', key);
      document.removeEventListener('visibilitychange', hidden);
      act.current.stop();
    };
  }, []);

  // A new rudiment or new pads while playing stops the loop; the bar it was playing is gone.
  useEffect(() => () => act.current.stop(), [rudiment.id, pads]);

  useEffect(() => {
    if (running) document.body.dataset.playing = 'true';
    return () => {
      delete document.body.dataset.playing;
    };
  }, [running]);

  const shown = recent.length ? readout(recent) : null;
  const limit = toleranceAt(settings.toleranceMs, tempo);
  const playing = running && snap!.phase === 'playing';
  /** The tempo of the bar being played, which trails the stepper by a bar or two after a change. */
  const now = running ? Math.round(snap!.speed * startedAt.current) : tempo;

  return (
    <section class="lesson rud-player" aria-label={rudiment.name} style={{ '--hand-R': `var(--${pads.R})`, '--hand-L': `var(--${pads.L})` }}>
      <div class="rud-head">
        <div class="rud-title">
          <span class="rud-no">{t('PAS No. {n}', { n: rudiment.pas })}</span>
          <h2>{rudiment.name}</h2>
        </div>
        <p class="rud-best">
          {best !== null && best >= (record ?? 0) ? (
            <span class="rud-new">{t('New best: {bpm} BPM', { bpm: best })}</span>
          ) : record ? (
            t('Best clean tempo: {bpm} BPM', { bpm: record })
          ) : (
            t('Not played cleanly yet')
          )}
        </p>
      </div>

      <div class="rud-hands">
        <HandCard hand="R" inst={pads.R} kit={kit} />
        <HandCard hand="L" inst={pads.L} kit={kit} />
        <button type="button" class="rud-deal" disabled={running} onClick={onDeal}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
          </svg>
          {t('Randomize pads')}
        </button>
      </div>

      <div class="song-strip rud-strip">
        <div class="song-group">
          <span class="song-label">{t('Tempo')}</span>
          <Step label={t('Tempo')} value={tempo} min={MIN_BPM} max={MAX_BPM} step={5} onChange={changeTempo} />
          <span class="song-count">BPM</span>
        </div>
        <button type="button" class="song-loop" aria-pressed={speedUp} title={t('{bpm} BPM faster after every {n} clean bars in a row', { bpm: SPEED_STEP, n: STREAK })} onClick={() => setSpeedUp(!speedUp)}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 17l6-6 4 4 6-8M15 7h5v5" /></svg>
          {t('Speed up')}
        </button>
      </div>
      <p class="song-help">
        {speedUp
          ? t('{bpm} BPM faster after every {n} clean bars in a row', { bpm: SPEED_STEP, n: STREAK })
          : t('Each hand has its own pad, so the sticking counts: a stroke with the wrong hand lands on the wrong pad.')}
        {bar.notes.some((n) => n.buzz) && ` ${t('Only the strokes are judged: a buzz has no set number of bounces, so any bounces after a stroke are allowed.')}`}
      </p>

      <Staff
        bars={[bar]}
        pointer={0}
        status={snap?.status ?? ['todo']}
        results={snap?.results ?? {}}
        extras={snap?.extras ?? {}}
        bpm={now}
        playing={playing}
        playhead={playhead}
        wide
      />

      {!running ? (
        <div class="idle">
          <p>
            {t('One bar, looped until you stop.')}{' '}
            {rich(kit ? 'Hit {pad} to start.' : 'Hit {pad} to start (or press Enter).', { pad: <strong>{padName(settings.padNext)}</strong> })}{' '}
            <button type="button" class="link" onClick={() => void begin(true)}>{t('Listen first ({pad})', { pad: padName(settings.padListen) })}</button>
          </p>
          <span class="idle-actions">
            <button type="button" class="primary" onClick={() => void begin(false)}>{shown ? t('Play again') : t('Start')}</button>
          </span>
        </div>
      ) : (
        <div class="running">
          <span class="song-now">
            {snap!.phase === 'countin' && snap!.count !== null && snap!.count >= 1 && <b class="song-count-in" aria-live="assertive">{snap!.count}</b>}
            <span>{t('Bar {n}', { n: snap!.pass + 1 })} · {now} BPM</span>
          </span>
          <button type="button" class="link" onClick={stop}>{t('Stop (Esc)')}</button>
        </div>
      )}
      {blocked && <p class="notice">{t('Your browser blocked the sound. Click Start with the mouse once to allow it.')}</p>}

      {shown && (
        <div class="rud-score">
          <p class="rud-score-head">{t('Recent bars')}</p>
          <ReadoutRow r={shown} limit={limit} />
        </div>
      )}
    </section>
  );
}

/** Rudiments by family, each with the fastest tempo it has been played cleanly at. */
function Families({ list, picked, onPick }: { list: Rudiment[]; picked: string; onPick: (r: Rudiment) => void }) {
  const { progress } = useStore();
  return (
    <div class="rud-families">
      {FAMILIES.map((family) => {
        const mine = list.filter((r) => r.family === family);
        return mine.length ? (
          <div key={family} class="rud-family">
            <h3>{t(FAMILY_NAMES[family])}</h3>
            <ul>
              {mine.map((r) => (
                <li key={r.id}>
                  <button type="button" class="rud-pick" aria-pressed={r.id === picked} onClick={() => onPick(r)}>
                    <span class="rud-pick-no">{r.pas}</span>
                    <span class="rud-pick-name">{r.name}</span>
                    {progress.rudiments[r.id] && <span class="rud-pick-best">{progress.rudiments[r.id]}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null;
      })}
    </div>
  );
}

/** The core rudiments first, as the PAS sheet groups them; the rest of the sheet folded away below. */
function Index({ picked, onPick }: { picked: Rudiment; onPick: (r: Rudiment) => void }) {
  const rest = RUDIMENTS.filter((r) => !r.core);
  return (
    <section class="lesson rud-index" aria-label={t('Rudiments')}>
      <h2>{t('Core rudiments')}</h2>
      <Families list={RUDIMENTS.filter((r) => r.core)} picked={picked.id} onPick={onPick} />
      <p class="song-hint">{t('The core rudiments are the ones drum kit teachers start with. The number next to a rudiment is the fastest tempo you have played it cleanly at.')}</p>
      {/* Open from the start when the rudiment being played is one of these. */}
      <details class="rud-more" open={!picked.core}>
        <summary>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          {t('The rest of the PAS sheet')}
          <span class="rud-more-count">{rest.length}</span>
        </summary>
        <Families list={rest} picked={picked.id} onPick={onPick} />
      </details>
    </section>
  );
}

export function Rudiments() {
  const [rudiment, setRudiment] = useState(remembered);
  const [pads, setPads] = useState<Pads>(() => dealPads(null));
  const pick = (r: Rudiment) => {
    setRudiment(r);
    try {
      localStorage.setItem(LAST, r.id);
    } catch {
      // Without storage the page opens on the paradiddle next time.
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  };
  return (
    <div class="practice rudiments">
      <Player rudiment={rudiment} pads={pads} onDeal={() => setPads((p) => dealPads(p))} />
      <Index picked={rudiment} onPick={pick} />
    </div>
  );
}
