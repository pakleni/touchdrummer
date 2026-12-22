import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { audio } from '../audio/engine.ts';
import { Runner, type LessonSummary, type RunnerState } from '../audio/runner.ts';
import type { BarStatus } from '../core/flow.ts';
import { clicksOf, INSTRUMENT_NAMES } from '../core/music.ts';
import { toleranceAt } from '../core/progress.ts';
import { type GpProblem, gpToSong } from '../core/gpsong.ts';
import { midiToSong, type MidiProblem, type MidiWarning } from '../core/midisong.ts';
import { type Played, playOrder, quarterBpm, type Song } from '../core/song.ts';
import { useSetlists } from '../setlists.ts';
import { type Listed, songs, useSongs } from '../songs.ts';
import { rich, t, tn, tx } from '../i18n/index.ts';
import { hits as padHits, keyFor, kitsInUse } from '../input/input.ts';
import { recordPracticeTime, store, useStore } from '../store.ts';
import { NavIcon } from './icons.tsx';
import { Staff } from './Staff.tsx';
import { toast } from './Toasts.tsx';
import { BackButton, NumberField, Step, StripLead, TitleField, TopButton, useScrolledPast } from './common.tsx';
import { SetlistPlayer, Setlists } from './Setlist.tsx';
import { MAX_SPEED, MIN_SPEED, PAD_GUARD_MS, partLabels, tempoText } from './songParts.ts';
import { useMidi } from './useMidi.ts';
import { recordSongRun, type SongRun } from '../core/songstats.ts';

/** Songs: bring your own song as a file, play it through, loop a section. Each song keeps its own record; lesson progress is never touched. */

interface Finished {
  summary: LessonSummary;
  order: Played[];
}

/** What the import button offers to open: song files, MIDI, and Guitar Pro, old versions included so they hear why they can't be read. */
const ACCEPT = '.json,application/json,.mid,.midi,audio/midi,audio/x-midi,.gp,.gpx,.gp5,.gp4,.gp3';

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'song';

function save(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}

const download = (song: Listed) => save(`${slug(song.song.title)}.json`, song.text);

/** Names a section that the file doesn't, by the bars it takes. */
const sectionName = (a: number, b: number) => (a === b ? t('Bar {n}', { n: a }) : t('Bars {a}–{b}', { a, b }));

/** What a MIDI file that can't be turned into a song is told. */
function midiProblem(p: MidiProblem): string[] {
  if (p.code === 'not-midi') return [t('This is not a MIDI file.')];
  if (p.code === 'smpte') return [t('This MIDI file counts time in SMPTE frames rather than beats, which cannot be read. Export it from your editor with bars and beats.')];
  if (p.code === 'no-drums') return [t('There are no drum notes in this file. Drums are read as General MIDI notes, on channel 10.')];
  if (p.code === 'time') return [t('The time signature {sig} cannot be written here.', { sig: p.sig })];
  return p.errors;
}

/** What a .gp file that can't be turned into a song is told. */
function gpProblem(p: GpProblem): string[] {
  if (p.code === 'not-gp') return [t('This is not a Guitar Pro file.')];
  if (p.code === 'old-gp') return [t('This is an older Guitar Pro file (.gpx, .gp5 or before), which cannot be read. Save it as .gp, or export it as MIDI, and import that.')];
  if (p.code === 'no-drums') return [t('There is no drum track in this score.')];
  return midiProblem(p);
}

/** A song's name from its file's: "a-history-of-bad-men.mid" becomes "A history of bad men". */
function titleOf(file: string): string {
  let name = file.replace(/\.(midi?|gp)$/i, '').replace(/_+/g, ' ');
  if (!name.includes(' ')) name = name.replace(/-+/g, ' ');
  name = name.replace(/\s+/g, ' ').trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The bars, counted as the staff counts them, that two hands and two feet can't play as written. */
function unplayableBars(song: Song): number[] {
  return playOrder(song).flatMap((p, i) => (p.bar.notes.some((n) => n.optional) ? [i + 1] : []));
}

/** "4, 9–16, 20": runs of bars as ranges, the first few of them and how many bars more. */
function barList(bars: number[]): string {
  const runs: [number, number][] = [];
  for (const b of bars) {
    const last = runs.at(-1);
    if (last && b === last[1] + 1) last[1] = b;
    else runs.push([b, b]);
  }
  const shown = runs.slice(0, 4);
  const text = shown.map(([a, z]) => (a === z ? String(a) : `${a}–${z}`)).join(', ');
  const rest = runs.slice(4).reduce((n, [a, z]) => n + z - a + 1, 0);
  return rest ? t('{list} and {n} more', { list: text, n: rest }) : text;
}

/** What the tempo counts: the note on the bottom of the song's signature. */
function countedIn(den: number): string {
  if (den === 1) return t('Counted in whole notes, as the song is written');
  if (den === 2) return t('Counted in half notes, as the song is written');
  if (den === 8) return t('Counted in eighth notes, as the song is written');
  if (den === 16) return t('Counted in sixteenth notes, as the song is written');
  if (den === 32) return t('Counted in 32nd notes, as the song is written');
  return t('Counted in quarter notes, as the song is written');
}

/** What to check in a song made from a MIDI or Guitar Pro file. */
function midiWarning(w: MidiWarning): string {
  if (w.code === 'dropped' && w.names) return t('Sounds with no pad here were left out: {names}.', { names: w.names.join(', ') });
  if (w.code === 'dropped') return t('Notes on sounds with no pad here were left out (MIDI notes {notes}).', { notes: w.notes.join(', ') });
  if (w.code === 'rough') return t('Some strokes fell between the steps that can be written and were moved to the nearest one.');
  if (w.code === 'jumps') return t('Jumps such as D.S. al Coda were not followed, so the bars play in the order they are written.');
  if (w.code === 'tempo') return t('Some tempos were too slow or too fast to write, and were brought to the nearest that can be.');
  return t('Nothing was on the drum channel (10), so every channel was read as drums.');
}

/** The library, in the person's own order: a grip on each row drags it to another place, or moves it with the arrow keys. */
function SongList({ list, onPicked }: { list: Listed[]; onPicked: (id: string) => void }) {
  /** The song being dragged and the place it would land. */
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null);
  const host = useRef<HTMLUListElement>(null);
  const shown = drag ? (() => {
    const rest = list.filter((s) => s.id !== drag.id);
    rest.splice(drag.to, 0, list.find((s) => s.id === drag.id)!);
    return rest;
  })() : list;

  /** Where a pointer at height `y` would drop the song: after every other row whose middle is above it. */
  const placeAt = (id: string, y: number) =>
    [...host.current!.children].filter((li) => (li as HTMLElement).dataset.id !== id).filter((li) => {
      const r = li.getBoundingClientRect();
      return r.top + r.height / 2 < y;
    }).length;

  const grab = (e: PointerEvent, id: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const grip = e.currentTarget as HTMLElement;
    grip.setPointerCapture(e.pointerId);
    grip.focus();
    setDrag({ id, to: list.findIndex((s) => s.id === id) });
    const move = (m: PointerEvent) => setDrag({ id, to: placeAt(id, m.clientY) });
    const drop = (u: PointerEvent) => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', drop);
      grip.removeEventListener('pointercancel', drop);
      if (u.type === 'pointerup') songs.move(id, placeAt(id, u.clientY));
      setDrag(null);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', drop);
    grip.addEventListener('pointercancel', drop);
  };

  const nudge = (e: KeyboardEvent, id: string, at: number) => {
    const by = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!by) return;
    e.preventDefault();
    songs.move(id, at + by);
    // The grip keeps the keyboard after the row has moved.
    requestAnimationFrame(() => host.current?.querySelector<HTMLElement>(`[data-id="${id}"] .song-grip`)?.focus());
  };

  return (
    <ul class={`song-list song-library-list${drag ? ' dragging' : ''}`} ref={host}>
      {shown.map((s, at) => (
        <li key={s.id} data-id={s.id} class={drag?.id === s.id ? 'lifted' : undefined}>
          {list.length > 1 && (
            <button type="button" class="song-grip" aria-label={t('Move {title}', { title: s.song.title })} title={t('Drag to reorder, or use the arrow keys')} onPointerDown={(e) => grab(e, s.id)} onKeyDown={(e) => nudge(e, s.id, at)}>
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
            </button>
          )}
          <button type="button" class="song-pick" onClick={() => onPicked(s.id)}>
            <strong>{s.song.title}</strong>
            <span>{s.song.time.text} · {tempoText(s.song)} · {tn('{n} bars', s.bars)} · {tn('{n} sections', s.song.sections.length)}</span>
          </button>
          <span class="row-tools">
            <button type="button" class="row-tool" aria-label={t('Export')} title={t('Export')} onClick={() => download(s)}>
              <NavIcon page="download" />
            </button>
            <button type="button" class="row-tool danger" aria-label={t('Delete')} title={t('Delete')} onClick={() => confirm(t('Delete "{title}"?', { title: s.song.title })) && songs.remove(s.id)}>
              <NavIcon page="trash" />
            </button>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Library({ onPicked }: { onPicked: (id: string) => void }) {
  const list = useSongs();
  const [errors, setErrors] = useState<string[]>([]);

  const add = (source: string, name = t('This file'), converted: MidiWarning[] = []) => {
    const r = songs.add(source);
    if (r.ok) {
      const added = songs.list().find((s) => s.id === r.id)!;
      const hard = unplayableBars(added.song);
      toast(t('{name} was added.', { name: added.song.title }), [
        ...converted.map(midiWarning),
        ...(hard.length ? [t('Some bars need more than two hands or a double pedal: {list}. The strokes no one could reach there do not count as misses.', { list: barList(hard) })] : []),
      ]);
      setErrors([]);
      onPicked(r.id);
    } else setErrors([t('{name} cannot be used:', { name }), ...r.errors]);
  };

  /** Turns a MIDI file into a song and adds it. */
  const convert = (file: string, bytes: Uint8Array) => {
    const r = midiToSong(bytes, titleOf(file), sectionName);
    if (r.ok) return add(r.text, file, r.warnings);
    setErrors([t('{name} cannot be used:', { name: file }), ...midiProblem(r.problem)]);
  };

  /** Turns a Guitar Pro file's drums into a song and adds it. */
  const convertGp = async (file: string, bytes: Uint8Array) => {
    const r = await gpToSong(bytes, titleOf(file), sectionName);
    if (r.ok) return add(r.text, file, r.warnings);
    setErrors([t('{name} cannot be used:', { name: file }), ...gpProblem(r.problem)]);
  };

  /** Any file the page can read, told apart by what it holds rather than by its name. */
  const open = async (file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const head = new TextDecoder().decode(bytes.subarray(0, 32));
    if (head.startsWith('MThd') || /\.midi?$/i.test(file.name)) return convert(file.name, bytes);
    if (head.startsWith('PK') || /^BCF[SZ]/.test(head) || head.includes('FICHIER GUITAR PRO') || /\.gp\w*$/i.test(file.name)) return convertGp(file.name, bytes);
    add(new TextDecoder().decode(bytes), file.name);
  };

  /** A file dragged over the list: highlighted while it is over, opened when it is let go. */
  const [over, setOver] = useState(false);
  const holdsFile = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  const drop = {
    onDragOver: (e: DragEvent) => {
      if (!holdsFile(e)) return;
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.currentTarget as Node).contains(e.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (e: DragEvent) => {
      if (!holdsFile(e)) return;
      e.preventDefault();
      setOver(false);
      const file = e.dataTransfer?.files[0];
      if (file) void open(file);
    },
  };

  /** The one way in: song files, MIDI and Guitar Pro all go through the same picker. */
  const picker = (
    <label class="button" title={t('Song files, MIDI or Guitar Pro (.gp)')}>
      {t('Import a song')}
      <input
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) void open(file);
        }}
      />
    </label>
  );

  return (
    <section class={`lesson song-library${over ? ' dropping' : ''}`} aria-label={t('Your songs')} {...drop}>
      <div class="song-head">
        <h2>{t('Your songs')}</h2>
        {list.length > 0 && picker}
      </div>

      {list.length === 0 && (
        <div class="song-drop">
          <p class="song-drop-lead">{rich('Drop a song here, or {button}', { button: picker })}</p>
          <p class="song-drop-formats">{t('Song files, MIDI or Guitar Pro (.gp)')}</p>
        </div>
      )}

      {errors.length > 0 && (
        <div class="notice" role="alert">
          <strong>{errors[0]}</strong>
          <ul class="song-errors">
            {errors.slice(1).map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      {list.length > 0 && <SongList list={list} onPicked={onPicked} />}
      <p class="song-hint">
        {t('Songs are kept apart from your lesson progress: playing one never changes what you have mastered. They stay on this device unless you sign in, then they follow your account.')}
      </p>
    </section>
  );
}

function Player({ song, onClose }: { song: Listed; onClose: () => void }) {
  const midi = useMidi();
  const kit = kitsInUse(midi).length > 0;
  const { settings } = useStore();
  /** What to hit: the pad's name with a kit, its key on the keyboard without one. */
  const padName = (i: typeof settings.padRetry) => (kit ? tx(INSTRUMENT_NAMES[i]) : (keyFor(i) ?? tx(INSTRUMENT_NAMES[i])));
  const all = useMemo(() => playOrder(song.song), [song.id]);
  const bars = useMemo(() => all.map((p) => p.bar), [all]);
  const [speed, setSpeed] = useState(100);
  /** A bar's tempo in quarter notes a minute, scaled by the speed. */
  const tempoOf = (i: number) => ((bars[i]!.bpm ?? quarterBpm(song.song)) * speed) / 100;
  /** The bars to play, first and last, counted from 0 over the whole song with its repeats. */
  const [range, setRange] = useState<[number, number]>([0, all.length - 1]);
  const [loop, setLoop] = useState(false);
  const [snap, setSnap] = useState<RunnerState | null>(null);
  const [done, setDone] = useState<Finished | null>(null);
  const [blocked, setBlocked] = useState(false);
  const runner = useRef<Runner | null>(null);
  const starting = useRef(false);
  const endedAt = useRef(-Infinity);
  const head = useRef<HTMLDivElement>(null);
  const away = useScrolledPast(head);
  /** The bars of the run in progress, if it is one that is graded, and the tempo it started at. */
  const ran = useRef<Played[] | null>(null);
  const ranAt = useRef(100);
  /** Adds a graded run to the song's own record, with how each section it covered went. Nothing heard, nothing recorded. */
  const recordRun = (summary: LessonSummary, order: Played[], tempoPct: number, full: boolean) => {
    if (summary.hits === 0) return;
    const sections: SongRun['sections'] = {};
    order.forEach((p, k) => {
      const s = (sections[p.section] ??= { plays: 0, clean: 0 });
      s.plays += summary.barPlays[k] ?? 0;
      s.clean += summary.barClean[k] ?? 0;
    });
    store.progress((p) => recordSongRun(p, song.id, { accuracy: summary.accuracy, seconds: summary.seconds, tempoPct, full, sections }));
  };
  const playhead = useRef<(bar: number, tick: number | null) => void>(null);
  const reveal = useRef<((bar: number) => void) | null>(null);
  const anchor = useRef(0);
  const looping = useRef(loop);
  looping.current = loop;
  const [from, to] = range;

  /** The tempo the run starts at, in quarter notes a minute; each bar then keeps its own. */
  const quarters = tempoOf(from);
  const running = snap !== null && snap.phase !== 'done';

  // The first bar of each part, with its name.
  const labels = useMemo(() => partLabels(song.song, all), [all]);
  /** The bars each section takes, with all its repeats. */
  const spans = useMemo(() => song.song.sections.map((_, i) => [all.findIndex((p) => p.section === i), all.findLastIndex((p) => p.section === i)] as [number, number]), [all]);
  const whole = range[0] === 0 && range[1] === all.length - 1;
  const picked = whole ? '' : String(spans.findIndex(([a, z]) => a === range[0] && z === range[1]));

  // Another selection or tempo is another run.
  useEffect(() => {
    if (runner.current) return;
    setSnap(null);
    setDone(null);
  }, [song.id, range, speed]);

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
    const grade = { toleranceMs: toleranceAt(s.toleranceMs, quarters), ghostMax: s.ghostMax, accentMin: s.accentMin, mergeHats: s.mergeHats };
    const played = all.slice(from, to + 1);
    // Kept as the run started, for its record.
    const pct = speed;
    const whole = from === 0 && to === all.length - 1;
    const r = new Runner({
      bpm: quarters,
      clicks: clicksOf,
      units: [played.map((p, i) => ({ ...p.bar, bpm: tempoOf(from + i) }))],
      demo,
      // Listening is not a try, so it starts straight away.
      countIn: !demo,
      // A loop goes round again on the same clock, with no count-in and no gap, until Loop is turned off.
      loop: looping.current,
      grade,
      latencyMs: s.latencyMs,
    });
    runner.current = r;
    r.onChange = () => setSnap(r.state);
    // The runner counts from the first bar played; the staff shows the whole song.
    r.onFrame = (bar, tick) => playhead.current?.(bar + from, tick);
    r.onDone = (summary) => {
      runner.current = null;
      endedAt.current = performance.now();
      setSnap(r.state);
      if (demo) return;
      recordPracticeTime(summary.seconds);
      // Only the whole song played through once can set its best; a loop goes round more than once.
      recordRun(summary, played, pct, whole && summary.barPlays.every((n) => n === 1));
      setDone({ summary, order: played });
    };
    ran.current = demo ? null : played;
    ranAt.current = pct;
    setDone(null);
    setSnap(r.state);
    reveal.current?.(from);
    r.begin();
  };

  const stop = () => {
    const r = runner.current;
    if (!r) return;
    const { seconds, played, summary } = r.stop();
    runner.current = null;
    endedAt.current = performance.now();
    setSnap(null);
    // Stopping early still counts what was played; listening first does not.
    if (played) recordPracticeTime(seconds);
    // The results are everything judged so far, over every pass.
    if (ran.current && summary.barPlays.some((n) => n > 0)) {
      recordRun(summary, ran.current, ranAt.current, false);
      setDone({ summary, order: ran.current });
    }
  };

  // When a run ends for good, the results are at the bottom: scroll to them. A loop carries straight on instead.
  const scoreAt = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!done || looping.current) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scoreAt.current?.scrollIntoView({ block: 'end', behavior: reduced ? 'auto' : 'smooth' });
  }, [done]);

  const act = useRef({ begin, stop });
  act.current = { begin, stop };

  // The drums start it, as on the Practice page: the pad for listening listens, the next and retry pads start.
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

  useEffect(() => {
    if (running) document.body.dataset.playing = 'true';
    return () => {
      delete document.body.dataset.playing;
    };
  }, [running]);

  const pick = (bar: number, extend: boolean) => {
    // Clicking the one bar that is already picked puts the whole song back.
    if (!extend && !whole && from === to && bar === from) return setRange([0, all.length - 1]);
    if (!extend) anchor.current = bar;
    setRange([Math.min(anchor.current, bar), Math.max(anchor.current, bar)]);
  };

  // The runner counts from the first bar played; the staff counts from the start of the song.
  const shifted = <T,>(byBar: Record<number, T>) => Object.fromEntries(Object.entries(byBar).map(([k, v]) => [Number(k) + from, v])) as Record<number, T>;
  const here = snap && all[Math.min(from + snap.pointer, all.length - 1)];
  const sectionName = (p: Played) => {
    const s = song.song.sections[p.section]!;
    return s.repeat > 1 ? t('{name}, time {n} of {m}', { name: s.name, n: p.round + 1, m: s.repeat }) : s.name;
  };

  return (
    <section class="lesson song-player" aria-label={song.song.title}>
      <div class="song-head">
        <div class="song-title" ref={head}>
          <BackButton onClick={onClose} />
          {running ? <h2>{song.song.title}</h2> : <TitleField id="song-name" label={t('Song name')} value={song.song.title} max={80} onRename={(name) => songs.rename(song.id, name)} />}
        </div>
        <p class="song-meta">
          <span class="song-sig" title={t('Time signature')}>{song.song.time.text}</span>
          {tn('{n} bars', all.length)}
        </p>
      </div>

      {/* A song of one part has nothing to pick between: that part is the whole song. */}
      {(song.song.sections.length > 1 || picked === '-1') && (
        <div class="song-parts" role="group" aria-label={t('Part of the song')}>
          <button type="button" class="chip" aria-pressed={whole} disabled={running} onClick={() => setRange([0, all.length - 1])}>{t('Whole song')}</button>
          {song.song.sections.map((s, i) => (
            <button key={i} type="button" class="chip" aria-pressed={picked === String(i)} disabled={running} onClick={() => setRange(picked === String(i) ? [0, all.length - 1] : spans[i]!)}>
              {s.name}
              {s.repeat > 1 && <small>×{s.repeat}</small>}
            </button>
          ))}
          {picked === '-1' && <span class="chip" aria-pressed="true">{from === to ? t('Bar {n}', { n: from + 1 }) : t('Bars {a}–{b}', { a: from + 1, b: to + 1 })}</span>}
        </div>
      )}

      <div class="song-strip">
        {away && <StripLead title={song.song.title} onBack={onClose} />}
        <div class="song-group">
          <span class="song-label">{t('Bars')}</span>
          <NumberField id="first-bar" label={t('First bar')} value={from + 1} min={1} max={all.length} disabled={running} onChange={(n) => setRange([n - 1, Math.max(to, n - 1)])} />
          <span class="song-label">{t('to')}</span>
          <NumberField id="last-bar" label={t('Last bar')} value={to + 1} min={1} max={all.length} disabled={running} onChange={(n) => setRange([Math.min(from, n - 1), n - 1])} />
        </div>
        <div class="song-group">
          <span class="song-label">{t('Tempo')}</span>
          <Step label={t('Tempo')} value={speed} min={MIN_SPEED} max={MAX_SPEED} step={5} disabled={running} onChange={setSpeed} />
          <span class="song-count" title={countedIn(song.song.time.den)}>% · {tempoText(song.song, speed)}</span>
        </div>
        <button type="button" class="song-loop" aria-pressed={loop} onClick={() => {
            setLoop(!loop);
            if (runner.current) runner.current.loop = !loop;
          }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4" /></svg>
          {t('Loop')}
        </button>
      </div>
      {!running && <p class="song-help">{t('Click a bar on the staff to practise just that one. Shift-click another to take everything in between.')}</p>}

      <Staff
        bars={bars}
        pointer={from + (snap?.pointer ?? 0)}
        status={[...Array<BarStatus>(from).fill('todo'), ...(snap?.status ?? [])]}
        results={shifted(snap?.results ?? {})}
        extras={shifted(snap?.extras ?? {})}
        bpm={quarterBpm(song.song)}
        speed={speed}
        playing={running && snap!.phase === 'playing'}
        running={running}
        playhead={playhead}
        selection={whole ? null : range}
        onPick={running ? undefined : pick}
        labels={labels}
        reveal={reveal}
        follow={running}
      />

      {!running ? (
        <div class="idle">
          <p>
            {rich(kit ? 'Hit {pad} to start.' : 'Hit {pad} to start (or press Enter).', { pad: <strong>{padName(settings.padNext)}</strong> })}{' '}
            <button type="button" class="link" onClick={() => void begin(true)}>{t('Listen first ({pad})', { pad: padName(settings.padListen) })}</button>
          </p>
          <span class="idle-actions">
            {away && <TopButton />}
            <button type="button" class="primary" onClick={() => void begin(false)}>{done ? t('Play again') : t('Start')}</button>
          </span>
        </div>
      ) : (
        <div class="running">
          {/* The count sits in the bar that follows the page, so it can be seen wherever the staff is scrolled to. */}
          <span class="song-now">
            {snap!.phase === 'countin' && snap!.count !== null && snap!.count >= 1 && <b class="song-count-in" aria-live="assertive">{snap!.count}</b>}
            <span>
              {t('Bar {n}', { n: from + Math.min(snap!.pointer + 1, snap!.bars.length) })}
              {here ? ` · ${sectionName(here)}` : ''}
            </span>
          </span>
          <button type="button" class="link" onClick={stop}>{t('Stop (Esc)')}</button>
        </div>
      )}
      {blocked && <p class="notice">{t('Your browser blocked the sound. Click Start with the mouse once to allow it.')}</p>}

      {done && !running && (
        <div ref={scoreAt}>
          <Score done={done} song={song} />
        </div>
      )}
    </section>
  );
}

function Score({ done, song }: { done: Finished; song: Listed }) {
  const { summary, order } = done;
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const clean = sum(summary.barClean);
  const total = sum(summary.barPlays);
  const offset = summary.meanOffset;
  const rows = song.song.sections.flatMap((s, i) => {
    const idx = order.flatMap((p, k) => (p.section === i ? [k] : []));
    const played = sum(idx.map((k) => summary.barPlays[k]!));
    return played ? [{ name: s.name, clean: sum(idx.map((k) => summary.barClean[k]!)), total: played }] : [];
  });
  return (
    <div class="song-score" aria-live="polite">
      <p class="song-total">
        {rich('{pct} accurate · {clean} of {total} bars clean', { pct: <strong>{Math.round(summary.accuracy * 100)}%</strong>, clean, total })}
        {offset !== null && Math.abs(offset) >= 3 ? ` · ${t(offset > 0 ? '{ms} ms late on average' : '{ms} ms early on average', { ms: Math.round(Math.abs(offset)) })}` : ''}
      </p>
      {rows.length > 1 && (
        <ul>
          {rows.map((r) => (
            <li key={r.name}>
              <span>{r.name}</span>
              <span>{r.clean} / {r.total}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Songs() {
  const list = useSongs();
  const lists = useSetlists();
  /** A song or a setlist, shown in place of the lists until the way back is taken. */
  const [picked, setPicked] = useState<{ song: string } | { setlist: string } | null>(null);
  const song = picked && 'song' in picked ? (list.find((s) => s.id === picked.song) ?? null) : null;
  const setlist = picked && 'setlist' in picked ? (lists.find((s) => s.id === picked.setlist) ?? null) : null;
  // The player takes the page, so a pick from far down the lists starts at its top.
  useEffect(() => {
    if (!picked) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  }, [picked]);
  return (
    <div class="practice songs">
      {song ? (
        <Player key={song.id} song={song} onClose={() => setPicked(null)} />
      ) : setlist ? (
        <SetlistPlayer key={setlist.id} setlist={setlist} onClose={() => setPicked(null)} />
      ) : (
        <>
          <Library onPicked={(id) => setPicked({ song: id })} />
          <Setlists picked={null} onPicked={(id) => setPicked({ setlist: id })} />
        </>
      )}
    </div>
  );
}
