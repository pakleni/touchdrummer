import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { audio } from '../audio/engine.ts';
import { type LessonSummary, Runner, type RunnerState } from '../audio/runner.ts';
import { clicksOf, INSTRUMENT_NAMES } from '../core/music.ts';
import { toleranceAt } from '../core/progress.ts';
import { playOrder, quarterBpm } from '../core/song.ts';
import { MAX_SETLISTS, type SavedSetlist } from '../core/sync.ts';
import { rich, t, tn, tx } from '../i18n/index.ts';
import { hits as padHits, keyFor, kitsInUse } from '../input/input.ts';
import { setlists, useSetlists } from '../setlists.ts';
import { type Listed, useSongs } from '../songs.ts';
import { recordPracticeTime, store, useStore } from '../store.ts';
import { BackButton, Step, StripLead, TitleField, TopButton, useScrolledPast } from './common.tsx';
import { MAX_SPEED, MIN_SPEED, PAD_GUARD_MS, partLabels, tempoText } from './songParts.ts';
import { NavIcon } from './icons.tsx';
import { Staff } from './Staff.tsx';
import { useMidi } from './useMidi.ts';

/** A setlist: songs played back to back, each with its own count-in. */

interface Played {
  title: string;
  summary: LessonSummary;
}

/** The songs of a setlist that are still in the library, with where each sits in the list. */
function entriesOf(list: SavedSetlist, library: Listed[]) {
  return list.songs.flatMap((id, at) => {
    const song = library.find((s) => s.id === id);
    return song ? [{ at, song }] : [];
  });
}

export function SetlistPlayer({ setlist, onClose }: { setlist: SavedSetlist; onClose: () => void }) {
  const midi = useMidi();
  const kit = kitsInUse(midi).length > 0;
  const { settings } = useStore();
  const padName = (i: typeof settings.padRetry) => (kit ? tx(INSTRUMENT_NAMES[i]) : (keyFor(i) ?? tx(INSTRUMENT_NAMES[i])));
  const library = useSongs();
  const entries = entriesOf(setlist, library);
  const [speed, setSpeed] = useState(100);
  /** The song shown, and the one a run starts from. */
  const [current, setCurrent] = useState(0);
  const [snap, setSnap] = useState<RunnerState | null>(null);
  const [played, setPlayed] = useState<Played[] | null>(null);
  const [blocked, setBlocked] = useState(false);
  const runner = useRef<Runner | null>(null);
  const head = useRef<HTMLDivElement>(null);
  const away = useScrolledPast(head);
  const active = useRef(false);
  const starting = useRef(false);
  const endedAt = useRef(-Infinity);
  const done = useRef<Played[]>([]);
  const playhead = useRef<(bar: number, tick: number | null) => void>(null);
  const reveal = useRef<((bar: number) => void) | null>(null);
  const live = useRef({ entries, speed });
  live.current = { entries, speed };

  const at = Math.min(current, Math.max(0, entries.length - 1));
  const shown = entries[at]?.song ?? null;
  const order = useMemo(() => (shown ? playOrder(shown.song) : []), [shown?.id]);
  const bars = useMemo(() => order.map((p) => p.bar), [order]);
  const labels = useMemo(() => (shown ? partLabels(shown.song, order) : {}), [order]);
  const running = snap !== null && snap.phase !== 'done';

  const finish = () => {
    active.current = false;
    endedAt.current = performance.now();
    setSnap(null);
    if (done.current.length) setPlayed([...done.current]);
  };

  /** Plays one song of the list, then goes on to the next. */
  const play = (i: number) => {
    const { entries: list, speed: pct } = live.current;
    const entry = list[i];
    if (!entry || !active.current) return finish();
    const song = entry.song.song;
    const tempoOf = (bpm: number | undefined) => ((bpm ?? quarterBpm(song)) * pct) / 100;
    const units = playOrder(song).map((p) => ({ ...p.bar, bpm: tempoOf(p.bar.bpm) }));
    const quarters = units[0]!.bpm;
    const s = store.get().settings;
    audio.setVolumes(s.clickVolume, s.drumVolume);
    const r = new Runner({
      bpm: quarters,
      clicks: clicksOf,
      units: [units],
      demo: false,
      countIn: true,
      grade: { toleranceMs: toleranceAt(s.toleranceMs, quarters), ghostMax: s.ghostMax, accentMin: s.accentMin, mergeHats: s.mergeHats },
      latencyMs: s.latencyMs,
    });
    runner.current = r;
    r.onChange = () => setSnap(r.state);
    r.onFrame = (bar, tick) => playhead.current?.(bar, tick);
    r.onDone = (summary) => {
      runner.current = null;
      recordPracticeTime(summary.seconds);
      done.current.push({ title: song.title, summary });
      next(i + 1);
    };
    setCurrent(i);
    setSnap(r.state);
    reveal.current?.(0);
    r.begin();
  };

  /** Song `i`, straight after the last one: its own count-in is the gap between them. */
  const next = (i: number) => {
    const { entries: list } = live.current;
    if (!active.current) return finish();
    // Played to the end: the next run starts from the top again.
    if (i >= list.length) {
      setCurrent(0);
      return finish();
    }
    play(i);
  };

  const begin = async () => {
    if (active.current || starting.current || !live.current.entries.length) return;
    starting.current = true;
    const ok = await audio.resume();
    starting.current = false;
    if (!ok) return setBlocked(true);
    setBlocked(false);
    (document.activeElement as HTMLElement | null)?.blur();
    active.current = true;
    done.current = [];
    setPlayed(null);
    play(Math.min(current, live.current.entries.length - 1));
  };

  const stop = () => {
    if (!active.current) return;
    const r = runner.current;
    runner.current = null;
    if (r) {
      const { seconds, played: hit, summary } = r.stop();
      if (hit) recordPracticeTime(seconds);
      // The song cut short still shows, with the bars judged so far.
      if (summary.barPlays.some((n) => n > 0)) done.current.push({ title: live.current.entries[current]?.song.song.title ?? '', summary });
    }
    finish();
  };

  const act = useRef({ begin, stop });
  act.current = { begin, stop };

  useEffect(
    () =>
      padHits.on((h) => {
        const s = store.get().settings;
        if (!h.inst || active.current || starting.current) return;
        if (performance.now() - endedAt.current < PAD_GUARD_MS) return;
        if (s.calibration === 'none' && kit) return;
        if (h.inst === s.padNext || h.inst === s.padRetry) void act.current.begin();
      }),
    [kit],
  );

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement).closest('input, select, textarea, a, summary, button')) return;
      if (e.code === 'Escape') act.current.stop();
      else if (e.code === 'Enter' && !active.current) {
        e.preventDefault();
        void act.current.begin();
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

  useEffect(() => {
    if (running) document.body.dataset.playing = 'true';
    return () => {
      delete document.body.dataset.playing;
    };
  }, [running]);

  const scoreAt = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!played) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scoreAt.current?.scrollIntoView({ block: 'end', behavior: reduced ? 'auto' : 'smooth' });
  }, [played]);

  return (
    <section class="lesson song-player setlist-player" aria-label={setlist.name}>
      <div class="song-head">
        <div class="song-title" ref={head}>
          <BackButton onClick={onClose} />
          {running ? <h2>{setlist.name}</h2> : <TitleField id="setlist-name" label={t('Setlist name')} value={setlist.name} max={60} onRename={(name) => setlists.rename(setlist.id, name)} />}
        </div>
        <div class="setlist-head-end">
          <p class="song-meta">{tn('{n} songs', entries.length)}</p>
          {!running && <SongPicker library={library} counts={setlist.songs} startOpen={setlist.songs.length === 0} onPick={(id) => setlists.push(setlist.id, id)} />}
        </div>
      </div>

      <ol class="setlist-songs">
        {entries.map(({ at: place, song }, i) => (
          <li key={`${song.id}-${place}`} aria-current={i === at ? 'true' : undefined}>
            <button type="button" class="song-pick" disabled={running} onClick={() => setCurrent(i)}>
              <strong>{song.song.title}</strong>
              <span>{song.song.time.text} · {tempoText(song.song, speed)} · {tn('{n} bars', song.bars)}</span>
            </button>
            {!running && (
              <span class="setlist-tools">
                <button type="button" aria-label={t('Move up')} title={t('Move up')} disabled={place === 0} onClick={() => setlists.move(setlist.id, place, -1)}>↑</button>
                <button type="button" aria-label={t('Move down')} title={t('Move down')} disabled={place === setlist.songs.length - 1} onClick={() => setlists.move(setlist.id, place, 1)}>↓</button>
                <button type="button" aria-label={t('Take out of the setlist')} title={t('Take out of the setlist')} onClick={() => setlists.drop(setlist.id, place)}>×</button>
              </span>
            )}
          </li>
        ))}
      </ol>
      {entries.length > 0 && (
        <div class="song-strip">
          {away && <StripLead title={setlist.name} onBack={onClose} />}
          <div class="song-group">
            <span class="song-label">{t('Tempo')}</span>
            <Step label={t('Tempo')} value={speed} min={MIN_SPEED} max={MAX_SPEED} step={5} disabled={running} onChange={setSpeed} />
            <span class="song-count">%</span>
          </div>
        </div>
      )}
      {!running && entries.length > 1 && <p class="song-help">{t('Each song starts with a count-in at its own tempo. Click a song to start from it.')}</p>}

      {shown && (
        <Staff
          key={`${shown.id}-${at}`}
          bars={bars}
          pointer={snap?.pointer ?? 0}
          status={snap?.status ?? []}
          results={snap?.results ?? {}}
          extras={snap?.extras ?? {}}
          bpm={quarterBpm(shown.song)}
          speed={speed}
          playing={running && snap?.phase === 'playing'}
          running={running}
          playhead={playhead}
          selection={null}
          labels={labels}
          reveal={reveal}
          follow={running}
        />
      )}

      {entries.length === 0 ? (
        <p class="song-empty">{t('Add songs from your library, in the order you want to play them.')}</p>
      ) : !running ? (
        <div class="idle">
          <p>
            {at > 0 ? t('From song {n}, {title}.', { n: at + 1, title: shown!.song.title }) : ''}{' '}
            {rich(kit ? 'Hit {pad} to start.' : 'Hit {pad} to start (or press Enter).', { pad: <strong>{padName(settings.padNext)}</strong> })}
          </p>
          <span class="idle-actions">
            {away && <TopButton />}
            <button type="button" class="primary" onClick={() => void begin()}>{played ? t('Play again') : t('Start')}</button>
          </span>
        </div>
      ) : (
        <div class="running">
          <span class="song-now">
            {snap?.phase === 'countin' && snap.count !== null && snap.count >= 1 && <b class="song-count-in" aria-live="assertive">{snap.count}</b>}
            <span>
              {t('Song {n} of {m}', { n: at + 1, m: entries.length })} · {shown?.song.title}
              {snap ? ` · ${t('Bar {n}', { n: Math.min(snap.pointer + 1, snap.bars.length) })}` : ''}
            </span>
          </span>
          <button type="button" class="link" onClick={stop}>{t('Stop (Esc)')}</button>
        </div>
      )}
      {blocked && <p class="notice">{t('Your browser blocked the sound. Click Start with the mouse once to allow it.')}</p>}

      {played && !running && (
        <div ref={scoreAt}>
          <SetScore played={played} />
        </div>
      )}
    </section>
  );
}

/** Adds songs to a setlist: a button by the song count that opens the library, searchable, and stays open to add several. */
/** Opens by itself on a setlist with nothing in it yet, since adding songs is the only thing to do there. */
function SongPicker({ library, counts, startOpen, onPick }: { library: Listed[]; counts: string[]; startOpen: boolean; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(startOpen && library.length > 0);
  const [query, setQuery] = useState('');
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = (refocus = true) => {
    setOpen(false);
    setQuery('');
    if (refocus) trigger.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    // The person opened it to pick, so the search (or the first song) takes the keyboard.
    wrap.current?.querySelector<HTMLElement>('.song-picker-find, .song-picker-list button')?.focus();
    const outside = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && close(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), close());
    document.addEventListener('pointerdown', outside);
    wrap.current?.addEventListener('keydown', key);
    const el = wrap.current;
    return () => {
      document.removeEventListener('pointerdown', outside);
      el?.removeEventListener('keydown', key);
    };
  }, [open]);
  const words = query.trim().toLowerCase();
  const shown = words ? library.filter((s) => s.song.title.toLowerCase().includes(words)) : library;
  const times = (id: string) => counts.filter((c) => c === id).length;
  return (
    <div class="song-picker" ref={wrap}>
      <button type="button" ref={trigger} class="song-picker-open" aria-expanded={open} aria-haspopup="dialog" disabled={!library.length} onClick={() => (open ? close() : setOpen(true))}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        {t('Add songs')}
      </button>
      {open && (
        <div class="song-picker-pop" role="dialog" aria-label={t('Add songs')}>
          {library.length > 6 && (
            <input id="song-picker-find" class="song-picker-find" type="search" placeholder={t('Find a song')} aria-label={t('Find a song')} value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
          )}
          <ul class="song-picker-list">
            {shown.map((s) => {
              const n = times(s.id);
              return (
                <li key={s.id}>
                  <button type="button" onClick={() => onPick(s.id)}>
                    <span class="song-picker-name">
                      <strong>{s.song.title}</strong>
                      <span>{s.song.time.text} · {tempoText(s.song)} · {tn('{n} bars', s.bars)}</span>
                    </span>
                    {n > 0 ? (
                      <span class="song-picker-in" title={t('Already in this setlist')}>×{n}</span>
                    ) : (
                      <svg class="song-picker-plus" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                    )}
                  </button>
                </li>
              );
            })}
            {!shown.length && <li class="song-picker-none">{t('No songs match.')}</li>}
          </ul>
          <div class="song-picker-foot">
            <button type="button" onClick={() => close()}>{t('Done')}</button>
          </div>
        </div>
      )}
    </div>
  );
}

function SetScore({ played }: { played: Played[] }) {
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const strokes = sum(played.map((p) => p.summary.strokes));
  const accurate = sum(played.map((p) => p.summary.accurate));
  const clean = sum(played.map((p) => sum(p.summary.barClean)));
  const total = sum(played.map((p) => sum(p.summary.barPlays)));
  return (
    <div class="song-score" aria-live="polite">
      <p class="song-total">
        {rich('{pct} accurate · {clean} of {total} bars clean', { pct: <strong>{Math.round((strokes ? accurate / strokes : 0) * 100)}%</strong>, clean, total })}
      </p>
      <ul class="setlist-score">
        {played.map((p, i) => (
          <li key={i}>
            <span>{p.title}</span>
            <span>
              {Math.round(p.summary.accuracy * 100)}% · {sum(p.summary.barClean)} / {sum(p.summary.barPlays)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The setlists, under the songs: pick one to play it or change it. */
export function Setlists({ picked, onPicked }: { picked: string | null; onPicked: (id: string) => void }) {
  const lists = useSetlists();
  const library = useSongs();
  if (!library.length && !lists.length) return null;
  const create = () => {
    const id = setlists.add(t('Setlist {n}', { n: lists.length + 1 }));
    if (id) onPicked(id);
  };
  return (
    <section class="lesson song-library" aria-label={t('Setlists')}>
      <div class="song-head">
        <h2>{t('Setlists')}</h2>
        <div class="song-actions">
          <button type="button" disabled={lists.length >= MAX_SETLISTS} title={lists.length >= MAX_SETLISTS ? t('You can keep up to {n} setlists. Delete one first.', { n: MAX_SETLISTS }) : undefined} onClick={create}>{t('New setlist')}</button>
        </div>
      </div>
      {lists.length === 0 ? (
        <p class="song-empty">{t('A setlist plays songs back to back, with a count-in before each one.')}</p>
      ) : (
        <ul class="song-list">
          {lists.map((l) => {
            const entries = entriesOf(l, library);
            return (
              <li key={l.id}>
                <button type="button" class="song-pick" aria-current={picked === l.id ? 'true' : undefined} onClick={() => onPicked(l.id)}>
                  <strong>{l.name}</strong>
                  <span>{tn('{n} songs', entries.length)} · {tn('{n} bars', entries.reduce((n, e) => n + e.song.bars, 0))}</span>
                </button>
                <span class="row-tools">
                  <button type="button" class="row-tool danger" aria-label={t('Delete')} title={t('Delete')} onClick={() => confirm(t('Delete "{title}"?', { title: l.name })) && setlists.remove(l.id)}>
                    <NavIcon page="trash" />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
