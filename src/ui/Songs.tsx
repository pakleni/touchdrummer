import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { audio } from '../audio/engine.ts';
import { Runner, type LessonSummary, type RunnerState } from '../audio/runner.ts';
import type { BarStatus } from '../core/flow.ts';
import { clicksOf, INSTRUMENT_NAMES } from '../core/music.ts';
import { toleranceAt } from '../core/progress.ts';
import { type GpProblem, gpToSong } from '../core/gpsong.ts';
import { midiToSong, type MidiProblem, type MidiWarning } from '../core/midisong.ts';
import { type Played, playOrder, quarterBpm, type Song } from '../core/song.ts';
import { clock, duration, sectionSpans } from '../core/songinfo.ts';
import { MAX_SONGS } from '../core/sync.ts';
import type { Progress } from '../core/progress.ts';
import { useSetlists } from '../setlists.ts';
import { type Listed, songs, useSongs } from '../songs.ts';
import { type Key, lang, rich, t, tn, tx } from '../i18n/index.ts';
import { hits as padHits, keyFor, kitsInUse } from '../input/input.ts';
import { recordPracticeTime, type Settings, store, useStore } from '../store.ts';
import { NavIcon } from './icons.tsx';
import { Staff } from './Staff.tsx';
import { toast } from './Toasts.tsx';
import { BackButton, describeOffset, StripLead, TitleField, TopButton, useScrolledPast } from './common.tsx';
import { Sparkline } from './charts.tsx';
import { SetlistPlayer, Setlists } from './Setlist.tsx';
import { MAX_SPEED, MIN_SPEED, PAD_GUARD_MS, partLabels, SONG_DRAG, tempoText } from './songParts.ts';
import { BestBadge, SectionStrip, scoreTone, SongThumb } from './SongVisuals.tsx';
import { useMidi } from './useMidi.ts';
import { DEMO_TEXT, demoSong } from '../demo/demo.ts';
import { hasBest, recordSongRun, type SongRun, type SongStat } from '../core/songstats.ts';

/** Songs: bring your own song as a file, play it through, loop a section. Each song keeps its own record; lesson progress is never touched. */

interface Finished {
  summary: LessonSummary;
  order: Played[];
  /** The run set the song's best. */
  newBest?: boolean;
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

/** How a song is opened from the library: as it is, started straight away, or with one section looped. */
export interface SongOpen {
  play?: boolean;
  section?: number;
}

type Sort = Settings['songSort'];
/** Each order, and which way it runs. */
const SORTS: [Sort, Key, Key][] = [
  ['recent', 'Recent', 'Last played first'],
  ['title', 'Title', 'A to Z'],
  ['tempo', 'Tempo', 'Slowest first'],
  ['best', 'Best', 'Highest first'],
  ['mine', 'My order', 'Drag rows to arrange'],
];

/** The library in the order picked: recently played first (the rest in the person's own order), by title, tempo, best run, or as arranged. */
function sorted(list: Listed[], sort: Sort, stats: Progress['songs'] = {}): Listed[] {
  const by = (score: (s: Listed) => number) => [...list].sort((a, b) => score(b) - score(a));
  if (sort === 'recent') return by((s) => stats[s.id]?.last ?? -1);
  if (sort === 'title') return [...list].sort((a, b) => a.song.title.localeCompare(b.song.title, lang()));
  if (sort === 'tempo') return [...list].sort((a, b) => a.song.bpm - b.song.bpm);
  if (sort === 'best') return by((s) => (hasBest(stats[s.id]) ? stats[s.id]!.best : -1));
  return list;
}

/** The order to pick, as a group of options: arrow keys move between them, as with radio buttons. */
/** How the library is sorted: one quiet button naming the order, opening the orders to pick from. */
function SortControl({ value, onChange }: { value: Sort; onChange: (s: Sort) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const name = t(SORTS.find(([id]) => id === value)![1]);
  const close = () => {
    setOpen(false);
    box.current?.querySelector<HTMLElement>('.sort-open')?.focus();
  };
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      const items = [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];
      const at = items.indexOf(document.activeElement as HTMLElement);
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <span class="row-menu sort-menu" ref={box}>
      <button type="button" class="sort-open" aria-haspopup="menu" aria-expanded={open} aria-label={t('Sort songs: {order}', { order: name })} onClick={() => (open ? close() : setOpen(true))}>
        <span class="sort-label">{t('Sort')}</span>
        <span>{name}</span>
        <NavIcon page="chevron" />
      </button>
      {open && (
        <span class="row-menu-pop" role="menu" aria-label={t('Sort songs')}>
          {SORTS.map(([id, label, how]) => (
            <button key={id} type="button" role="menuitemradio" aria-checked={value === id} onClick={() => {
                onChange(id);
                close();
              }}>
              <span class="sort-tick">{value === id && <NavIcon page="check" />}</span>
              <span class="sort-item">
                <span>{t(label)}</span>
                <small>{t(how)}</small>
              </span>
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

/** "Played today", "yesterday", or the date. */
function playedWhen(at: number): string {
  const day = (ms: number) => Math.floor((ms - new Date(ms).getTimezoneOffset() * 60_000) / 86_400_000);
  const ago = day(Date.now()) - day(at);
  if (ago <= 0) return t('Played today');
  if (ago === 1) return t('Played yesterday');
  return t('Played {date}', { date: new Date(at).toLocaleDateString(lang(), { day: 'numeric', month: 'short' }) });
}

/** The section played least cleanly, to loop next. Null when there is nothing to choose from. */
function weakestSection(song: Song, stat: SongStat | undefined): number | null {
  if (song.sections.length < 2) return null;
  let weakest: number | null = null;
  stat?.sections?.forEach((level, i) => {
    if (level !== null && i < song.sections.length && (weakest === null || level < stat.sections![weakest]!)) weakest = i;
  });
  return weakest;
}

/** The song played last, to pick up where it was left: its groove, tempo, best run, and the section to work on. */
function ContinueHero({ song, stat, onOpen }: { song: Listed; stat: SongStat; onOpen: (id: string, how?: SongOpen) => void }) {
  const weakest = weakestSection(song.song, stat);
  return (
    <section class="lesson song-hero" aria-label={t('Continue')}>
      <div class="hero-top">
        <div class="hero-song">
          <span class="eyebrow">{t('Continue')} · {playedWhen(stat.last)}</span>
          <div class="hero-title">
            <SongThumb bar={song.thumb} />
            <div class="hero-name">
              <h2>{song.song.title}</h2>
              <p class="song-meta">
                <span class="song-sig">{song.song.time.text}</span>
                {tn('{n} bars', song.bars)} · {clock(song.seconds)} · {tn('{n} plays', stat.plays)}
              </p>
            </div>
          </div>
        </div>
        <dl class="hero-figures">
          <div class="figure">
            <dt>{t('Tempo')}</dt>
            <dd><strong class="figure-value">{Math.round(song.song.bpm)}</strong> <small>BPM</small></dd>
          </div>
          <div class="figure">
            <dt>{t('Best')}</dt>
            <dd>
              {hasBest(stat) ? (
                <>
                  <strong class="figure-value">{Math.round(stat.best * 100)}%</strong>
                </>
              ) : (
                <small>{t('No full run yet')}</small>
              )}
            </dd>
          </div>
        </dl>
        <div class="hero-actions">
          <button type="button" class="primary" onClick={() => onOpen(song.id, { play: true })}>
            <NavIcon page="play" /> {t('Play')}
          </button>
          {weakest !== null && (
            <button type="button" onClick={() => onOpen(song.id, { section: weakest })}>
              <NavIcon page="loop" /> {t('Loop {name}', { name: song.song.sections[weakest]!.name })}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

/** A row's less used actions, behind a button so the row keeps its room: a small menu that closes on Escape or a click elsewhere. */
function RowMenu({ title, children }: { title: string; children: ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      box.current?.querySelector<HTMLElement>('.row-more')?.focus();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <span class="row-menu" ref={box}>
      <button type="button" class="row-more" aria-haspopup="menu" aria-expanded={open} aria-label={t('More for {title}', { title })} title={t('More')} onClick={() => setOpen(!open)}>
        <NavIcon page="more" />
      </button>
      {open && (
        // biome-ignore lint/a11y/useKeyWithClickEvents: picking an item, by click or by Enter on its button, closes the menu.
        <span class="row-menu-pop" role="menu" onClick={() => setOpen(false)}>
          {children}
        </span>
      )}
    </span>
  );
}

/** One song in the library. The whole row opens it; its title is the button the keyboard reaches. */
function SongRow({ song, stat, at, grip, onOpen, onNudge, onGrab }: {
  song: Listed;
  stat: SongStat | undefined;
  at: number;
  grip: boolean;
  onOpen: (id: string, how?: SongOpen) => void;
  onNudge: (e: KeyboardEvent, id: string, at: number) => void;
  onGrab: (e: PointerEvent, id: string) => void;
}) {
  const spans = useMemo(() => sectionSpans(song.song), [song.song]);
  const bpm = Math.round(song.song.bpm);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the click is a shortcut for the mouse; the keyboard opens the song with the title button inside.
    <li
      data-id={song.id}
      draggable
      onDragStart={(e) => {
        e.dataTransfer?.setData(SONG_DRAG, song.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
      }}
      onClick={(e) => {
        // Clicks on the row's own buttons do what those buttons do.
        if (!(e.target as HTMLElement).closest('button, a, input')) onOpen(song.id);
      }}
    >
      <span class="row-grip">
        {grip && (
          <button type="button" class="song-grip" aria-label={t('Move {title}', { title: song.song.title })} title={t('Drag to reorder, or use the arrow keys')} onPointerDown={(e) => onGrab(e, song.id)} onKeyDown={(e) => onNudge(e, song.id, at)}>
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
          </button>
        )}
      </span>
      <SongThumb bar={song.thumb} />
      <span class="row-song">
        <button type="button" class="song-pick" onClick={() => onOpen(song.id)}>
          <strong>{song.song.title}</strong>
        </button>
        <span class="row-meta">
          <span class="song-sig">{song.song.time.text}</span>
          <span>{clock(song.seconds)}</span>
          <span class="row-meta-bars">{tn('{n} bars', song.bars)}</span>
          <span class="row-meta-bpm">{bpm} BPM</span>
        </span>
      </span>
      <span class="row-strip"><SectionStrip song={song.song} spans={spans} /></span>
      <span class="row-bpm"><strong>{bpm}</strong> <small>BPM</small></span>
      <span class="row-best"><BestBadge stat={stat} /></span>
      <span class="row-end">
        <RowMenu title={song.song.title}>
          <button type="button" role="menuitem" onClick={() => download(song)}>
            <NavIcon page="download" /> {t('Export')}
          </button>
          <button type="button" role="menuitem" class="danger" onClick={() => confirm(t('Delete "{title}"?', { title: song.song.title })) && songs.remove(song.id)}>
            <NavIcon page="trash" /> {t('Delete')}
          </button>
        </RowMenu>
      </span>
    </li>
  );
}

/** The library as a rack: a row per song, in the order picked. In the person's own order a grip drags a row, or moves it with the arrow keys. */
function SongList({ list, sort, onOpen }: { list: Listed[]; sort: Sort; onOpen: (id: string, how?: SongOpen) => void }) {
  const { progress } = useStore();
  /** The song being dragged and the place it would land. */
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null);
  const host = useRef<HTMLUListElement>(null);
  const ordered = sorted(list, sort, progress.songs);
  const shown = drag ? (() => {
    const rest = ordered.filter((s) => s.id !== drag.id);
    rest.splice(drag.to, 0, ordered.find((s) => s.id === drag.id)!);
    return rest;
  })() : ordered;
  const mine = sort === 'mine' && list.length > 1;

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
    <div class={`rack${mine ? ' mine' : ''}`}>
      <div class="rack-head" aria-hidden="true">
        <span />
        <span />
        <span class="eyebrow">{t('Song')}</span>
        <span class="eyebrow">{t('Sections')}</span>
        <span class="eyebrow">{t('Tempo')}</span>
        <span class="eyebrow">{t('Best')}</span>
        <span />
      </div>
      <ul class={`song-list song-library-list song-rack${drag ? ' dragging' : ''}`} ref={host}>
        {shown.map((s, at) => (
          <SongRow key={s.id} song={s} stat={progress.songs?.[s.id]} at={at} grip={mine} onOpen={onOpen} onNudge={nudge} onGrab={grab} />
        ))}
      </ul>
    </div>
  );
}

function Library({ onOpen }: { onOpen: (id: string, how?: SongOpen) => void }) {
  const list = useSongs();
  const { settings } = useStore();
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
      onOpen(r.id);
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

  /** A file dragged over the library: highlighted while it is over, opened when it is let go. */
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
  const picker = (label: string) => (
    <label class="button" title={t('Song files, MIDI or Guitar Pro (.gp)')}>
      {label}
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

  const problems = errors.length > 0 && (
    <div class="notice" role="alert">
      <strong>{errors[0]}</strong>
      <ul class="song-errors">
        {errors.slice(1).map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
    </div>
  );

  // No songs yet: the way to bring one in takes the whole module.
  if (list.length === 0) {
    return (
      <section class={`lesson song-start${over ? ' dropping' : ''}`} aria-label={t('Your songs')} {...drop}>
        <span class="eyebrow">{t('Songs')}</span>
        <h2>{t('Bring a song to practise')}</h2>
        <p class="song-start-lead">{t('Import a drum part and touchdrummer grades it bar by bar, like a lesson. Loop the bar that trips you up, then play the whole song at full tempo.')}</p>
        <div class="song-drop">
          <NavIcon page="upload" />
          <p class="song-drop-lead">{t('Drop a song file here')}</p>
          <p class="format-tags">
            <span>MIDI .mid</span>
            <span>Guitar Pro .gp</span>
            <span>{t('Song JSON')}</span>
          </p>
          {picker(t('Import a song'))}
          <p class="song-drop-formats">
            <a href="https://github.com/pakleni/touchdrummer/blob/main/docs/song-format.md" target="_blank" rel="noreferrer">{t('How the song format works')}</a>
          </p>
        </div>
        {problems}
      </section>
    );
  }

  return (
    <section class={`lesson song-library${over ? ' dropping' : ''}`} aria-label={t('Your songs')} {...drop}>
      <div class="song-head">
        <h2>{t('Your songs')}</h2>
        <span class="song-count">{t('{n} of {max}', { n: list.length, max: MAX_SONGS })}</span>
        <span class="song-head-end">
          {list.length > 1 && <SortControl value={settings.songSort} onChange={(songSort) => store.settings({ songSort })} />}
          {picker(t('Import'))}
        </span>
      </div>

      {problems}

      <SongList list={list} sort={list.length > 1 ? settings.songSort : 'mine'} onOpen={onOpen} />
      <p class="song-foot">
        <span>{t('Drop a MIDI, Guitar Pro or song file anywhere here to add it.')}</span>
        <span title={t('Songs stay on this device unless you sign in, then they follow your account.')}>{t('Songs never change your lesson progress.')}</span>
      </p>
    </section>
  );
}

/** `onAdd` marks a song that isn't saved, the demo: it keeps no record, can't be renamed, and offers to be added. */
function Player({ song, onClose, start, onAdd }: { song: Listed; onClose: () => void; start?: SongOpen; onAdd?: () => void }) {
  const midi = useMidi();
  const kit = kitsInUse(midi).length > 0;
  const { settings, progress } = useStore();
  const stat = progress.songs?.[song.id];
  /** What to hit: the pad's name with a kit, its key on the keyboard without one. */
  const padName = (i: typeof settings.padRetry) => (kit ? tx(INSTRUMENT_NAMES[i]) : (keyFor(i) ?? tx(INSTRUMENT_NAMES[i])));
  const all = useMemo(() => playOrder(song.song), [song.id]);
  const bars = useMemo(() => all.map((p) => p.bar), [all]);
  const [speed, setSpeed] = useState(100);
  /** A bar's tempo in quarter notes a minute, scaled by the speed. */
  const tempoOf = (i: number) => ((bars[i]!.bpm ?? quarterBpm(song.song)) * speed) / 100;
  /** The bars to play, first and last, counted from 0 over the whole song with its repeats. */
  // Opened on one section, the player loops it; otherwise it starts on the whole song.
  const [range, setRange] = useState<[number, number]>(() => {
    const span = start?.section === undefined ? null : sectionSpans(song.song)[start.section];
    return span && span[0] >= 0 ? span : [0, all.length - 1];
  });
  const [loop, setLoop] = useState(start?.section !== undefined);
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
  const recordRun = (summary: LessonSummary, order: Played[], tempoPct: number, full: boolean): boolean => {
    if (summary.hits === 0 || onAdd) return false;
    const was = store.get().progress.songs?.[song.id];
    const sections: SongRun['sections'] = {};
    order.forEach((p, k) => {
      const s = (sections[p.section] ??= { plays: 0, clean: 0 });
      s.plays += summary.barPlays[k] ?? 0;
      s.clean += summary.barClean[k] ?? 0;
    });
    store.progress((p) => recordSongRun(p, song.id, { accuracy: summary.accuracy, seconds: summary.seconds, tempoPct, full, sections }));
    const now = store.get().progress.songs?.[song.id];
    return full && !!now && (now.best !== was?.best || now.bestAt !== was?.bestAt);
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
      const newBest = recordRun(summary, played, pct, whole && summary.barPlays.every((n) => n === 1));
      setDone({ summary, order: played, newBest });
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
  // Opened with Play, the song starts at once; the click that opened it lets the sound start.
  useEffect(() => {
    if (start?.play) void act.current.begin(false);
  }, []);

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

  /** Back to the whole song. Loop stays as it was set. */
  const clear = () => setRange([0, all.length - 1]);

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
      <div class="player-head">
        <div class="player-title" ref={head}>
          <div class="player-eyebrow">
            <BackButton onClick={onClose} />
            <span class="eyebrow">{t('Song')}{stat ? ` · ${playedWhen(stat.last)}` : ''}</span>
          </div>
          {running || onAdd ? <h2>{song.song.title}</h2> : <TitleField id="song-name" label={t('Song name')} value={song.song.title} max={80} onRename={(name) => songs.rename(song.id, name)} />}
          <p class="song-meta">
            <span class="song-sig" title={t('Time signature')}>{song.song.time.text}</span>
            {tn('{n} bars', all.length)} · {t('{time} at this tempo', { time: clock(duration(song.song, speed)) })} · {t('written at {bpm}', { bpm: tempoText(song.song) })}
          </p>
          {onAdd && !running && (
            <p class="player-demo">
              <span class="muted">{t('A demo groove: it is not in your songs.')}</span>
              <button type="button" onClick={onAdd}>{t('Add to my songs')}</button>
            </p>
          )}
        </div>
      </div>

      {stat && stat.plays > 0 && (
        <dl class="player-stats">
          <div class="figure">
            <dt>{t('Best')}</dt>
            <dd>
              {hasBest(stat) ? (
                <>
                  <strong class="figure-value">{Math.round(stat.best * 100)}%</strong>
                </>
              ) : (
                <small>{t('No full run yet')}</small>
              )}
            </dd>
          </div>
          <div class="figure">
            <dt>{t('Last')}</dt>
            <dd><strong class="figure-value">{stat.lastAcc === undefined ? '–' : `${Math.round(stat.lastAcc * 100)}%`}</strong></dd>
          </div>
          <div class="figure">
            <dt>{t('Plays')}</dt>
            <dd><strong class="figure-value">{stat.plays}</strong></dd>
          </div>
          <div class="figure">
            <dt>{t('Time practised')}</dt>
            <dd><strong class="figure-value">{Math.round((stat.seconds ?? 0) / 60)}</strong> <small>{t('min')}</small></dd>
          </div>
          {(stat.runs?.length ?? 0) > 0 && (
            <div class="figure player-runs">
              <dt>
                <span>{tn('Last {n} runs', stat.runs!.length)}</span>
                <span class="player-goal">{t('dashed line: {pct}%', { pct: 95 })}</span>
              </dt>
              <dd><Sparkline values={stat.runs!} label={tn('Last {n} runs', stat.runs!.length)} goal={95} width={560} /></dd>
            </div>
          )}
        </dl>
      )}

      <div class="song-strip">
        {away && <StripLead title={song.song.title} onBack={onClose} />}
        <div class="song-group">
          <RangePicker
            song={song.song}
            spans={spans}
            range={range}
            total={all.length}
            levels={stat?.sections}
            disabled={running}
            onRange={setRange}
            onWhole={clear}
          />
        </div>
        <div class="song-group strip-tempo">
          <span class="stepper song-tempo" role="group" aria-label={t('Tempo')} title={countedIn(song.song.time.den)}>
            <button type="button" disabled={running || speed <= MIN_SPEED} onClick={() => setSpeed(Math.max(MIN_SPEED, speed - 5))} aria-label={t('Slower')}>−</button>
            <output aria-live="polite">
              <span>{tempoText(song.song, speed)}</span>
              {/* The widest this song's tempo can read, unseen, so the box never changes width and − and + stay put. */}
              <span class="tempo-sizer" aria-hidden="true">{tempoText(song.song, MAX_SPEED)}</span>
            </output>
            <button type="button" disabled={running || speed >= MAX_SPEED} onClick={() => setSpeed(Math.min(MAX_SPEED, speed + 5))} aria-label={t('Faster')}>+</button>
            {/* Always there beside − and +, so nothing moves; it does nothing until the tempo has been changed. */}
            <button type="button" class="tempo-reset" disabled={running || speed === 100} onClick={() => setSpeed(100)} aria-label={t('Back to the written tempo, {bpm}', { bpm: tempoText(song.song) })} title={t('Back to the written tempo, {bpm}', { bpm: tempoText(song.song) })}>
              <NavIcon page="reset" />
            </button>
          </span>
        </div>
        <button type="button" class="song-loop" aria-pressed={loop} onClick={() => {
            setLoop(!loop);
            if (runner.current) runner.current.loop = !loop;
          }}>
          <NavIcon page="loop" />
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

/**
 * Which bars to play: a button naming what is picked, that opens the song's sections to pick from, with the whole song
 * first and From/To fields last for an exact range. Picking bars never changes Loop; a range can also be clicked on the staff.
 */
function RangePicker({ song, spans, range, total, levels, disabled, onRange, onWhole }: {
  song: Song;
  spans: [number, number][];
  range: [number, number];
  total: number;
  levels?: (number | null)[];
  disabled: boolean;
  onRange: (range: [number, number], section?: number) => void;
  onWhole: () => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [from, to] = range;
  const whole = from === 0 && to === total - 1;
  const section = whole ? -1 : spans.findIndex(([a, z]) => a === from && z === to);
  const bars = (a: number, z: number) => (a === z ? t('Bar {n}', { n: a + 1 }) : t('Bars {a}–{b}', { a: a + 1, b: z + 1 }));
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) box.current?.querySelector<HTMLElement>('.range-open')?.focus();
  };
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[aria-checked="true"], .range-list button')?.focus();
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && close(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), close());
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key, true);
    };
  }, [open]);
  const pick = (fn: () => void) => () => {
    fn();
    close();
  };
  // A part named by its own bars, as imports often are, is named once.
  const named = (i: number) => song.sections[i]!.name !== bars(spans[i]![0], spans[i]![1]);
  /** A bar number typed in: digits only, kept within the song when it is left or Enter is pressed, and stepped with the arrow keys. */
  const field = (id: string, label: string, value: number, change: (n: number) => void) => {
    const set = (n: number) => change(Math.max(0, Math.min(total - 1, n - 1)));
    return (
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={value + 1}
        aria-label={label}
        onInput={(e) => {
          const el = e.currentTarget;
          const digits = el.value.replace(/\D/g, '');
          if (digits !== el.value) el.value = digits;
        }}
        onChange={(e) => {
          const n = Number(e.currentTarget.value);
          if (e.currentTarget.value && n > 0) set(n);
          else e.currentTarget.value = String(value + 1);
        }}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
          if (by) {
            e.preventDefault();
            set(value + 1 + by);
          } else if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    );
  };
  return (
    <div class="range" ref={box}>
      <button type="button" class="range-open" aria-haspopup="dialog" aria-expanded={open} disabled={disabled} onClick={() => (open ? close() : setOpen(true))}>
        <strong>{whole ? t('Whole song') : section >= 0 && named(section) ? song.sections[section]!.name : bars(from, to)}</strong>
        <small>{!whole && section >= 0 && named(section) ? bars(from, to) : ''}</small>
        <NavIcon page="chevron" />
      </button>
      {open && (
        <div class="range-pop" role="dialog" aria-label={t('Bars')}>
          <div class="range-list" role="radiogroup" aria-label={t('Part of the song')}>
              <button type="button" role="radio" aria-checked={whole} onClick={pick(onWhole)}>
                <span class="range-name">{t('Whole song')}</span>
                <span class="range-bars" />
              </button>
            {song.sections.map((s, i) => {
              const [a, z] = spans[i]!;
              if (a < 0) return null;
              const level = levels?.[i] ?? null;
              return (
                  <button key={i} type="button" role="radio" aria-checked={section === i} onClick={pick(() => onRange([a, z], i))}>
                    <span class="range-name">
                      {s.name}
                    </span>
                    <span class="range-bars">{named(i) ? bars(a, z) : ''}</span>
                    {level !== null && <strong class={`range-level ${scoreTone(level)}`}>{Math.round(level * 100)}%</strong>}
                  </button>
                  );
            })}
          </div>
          <div class="range-exact">
            <label for="range-from">{t('Bars')}</label>
            {field('range-from', t('First bar'), from, (n) => onRange([n, Math.max(to, n)]))}
            <span>{t('to')}</span>
            {field('range-to', t('Last bar'), to, (n) => onRange([Math.min(from, n), n]))}
          </div>
        </div>
      )}
    </div>
  );
}

function Score({ done, song }: { done: Finished; song: Listed }) {
  const { summary, order } = done;
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const clean = sum(summary.barClean);
  const total = sum(summary.barPlays);
  const rows = song.song.sections.flatMap((s, i) => {
    const idx = order.flatMap((p, k) => (p.section === i ? [k] : []));
    const played = sum(idx.map((k) => summary.barPlays[k]!));
    return played ? [{ name: s.name, clean: sum(idx.map((k) => summary.barClean[k]!)), total: played }] : [];
  });
  return (
    <div class="results song-results" aria-live="polite">
      <div class="results-head">
        <div>
          <span class="big-number">{Math.round(summary.accuracy * 100)}%</span>
          <span class="muted"> {t('accurate')}</span>
        </div>
        <ul class="facts">
          <li>
            <strong>{clean} / {total}</strong>
            <span>{t('clean bars')}</span>
          </li>
          <li>
            <strong>{summary.meanOffset === null ? '–' : describeOffset(summary.meanOffset)}</strong>
            <span>{t('on average')}</span>
          </li>
          {done.newBest && (
            <li class="new-best">
              <strong>{t('New best')}</strong>
            </li>
          )}
        </ul>
      </div>
      {rows.length > 1 && (
        <ul class="elements">
          {rows.map((r) => (
            <li key={r.name} class={r.clean / r.total >= 0.8 ? 'good' : 'weak'}>
              <span>{r.name}</span>
              <strong>{r.clean} / {r.total}</strong>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}


/** The demo groove, to try before importing a song: play it straight away, or keep it in the library. */
function DemoCard({ onPlay, onAdd }: { onPlay: () => void; onAdd: () => void }) {
  const demo = useMemo(demoSong, []);
  const spans = useMemo(() => (demo ? sectionSpans(demo.song) : []), [demo]);
  if (!demo) return null;
  const pads = new Set(demo.song.sections.flatMap((s) => s.bars.flatMap((b) => b.notes.map((n) => n.inst)))).size;
  return (
    <section class="lesson demo-card" aria-label={t('Try a demo groove')}>
      <span class="eyebrow">{t('Try a demo groove')}</span>
      <SongThumb bar={demo.thumb} big />
      <div class="demo-name">
        <h3>{demo.song.title}</h3>
        <p class="song-meta">
          <span class="song-sig">{demo.song.time.text}</span>
          {tn('{n} bars', demo.bars)} · {clock(demo.seconds)} · {t('made in touchdrummer')}
        </p>
      </div>
      <SectionStrip song={demo.song} spans={spans} />
      <dl class="demo-figures">
        <div class="figure">
          <dt>{t('Tempo')}</dt>
          <dd><strong class="figure-value">{demo.song.bpm}</strong> <small>BPM</small></dd>
        </div>
        <div class="figure">
          <dt>{t('Pads')}</dt>
          <dd><strong class="figure-value">{pads}</strong></dd>
        </div>
        <div class="figure">
          <dt>{t('Length')}</dt>
          <dd><strong class="figure-value">{clock(demo.seconds)}</strong></dd>
        </div>
      </dl>
      <div class="demo-actions">
        <button type="button" class="primary" onClick={onPlay}>
          <NavIcon page="play" /> {t('Play the demo')}
        </button>
        <button type="button" onClick={onAdd}>{t('Add to my songs')}</button>
      </div>
    </section>
  );
}

/** What the songs page is for, in three steps, for someone who hasn't brought a song yet. */
function SongSteps() {
  const steps: [Key, Key, Key][] = [
    ['Import', 'Bring your own part', 'MIDI and Guitar Pro drum tracks are turned into a song with sections.'],
    ['Loop the hard bar', 'Practise one section', 'Pick a section or a bar, slow it down, and loop it until it is clean.'],
    ['Play the set', 'Put songs in order', 'A setlist plays songs back to back, each with its own count-in.'],
  ];
  return (
    <ol class="song-steps">
      {steps.map(([label, title, line], i) => (
        <li key={label}>
          <span class="song-step-no" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
          <span class="song-step-text">
            <span class="eyebrow">{t(label)}</span>
            <strong>{t(title)}</strong>
            <span>{t(line)}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

export function Songs() {
  const list = useSongs();
  const lists = useSetlists();
  const { progress } = useStore();
  /** A song or a setlist, shown in place of the lists until the way back is taken, and how it was opened. */
  const [picked, setPicked] = useState<{ song: string; how?: SongOpen } | { setlist: string; play?: boolean } | { demo: true; play?: boolean } | null>(null);
  const demo = useMemo(() => (picked && 'demo' in picked ? demoSong() : null), [picked]);
  /** Keeps the demo in the library and opens it there, as the person's own song. */
  const addDemo = () => {
    const r = songs.add(DEMO_TEXT);
    if (r.ok) setPicked({ song: r.id });
    else toast(t('{name} cannot be used:', { name: t('Try a demo groove') }), r.errors);
  };
  const song = picked && 'song' in picked ? (list.find((s) => s.id === picked.song) ?? null) : null;
  const setlist = picked && 'setlist' in picked ? (lists.find((s) => s.id === picked.setlist) ?? null) : null;
  // The song played last, to carry on with. None until a song has been played.
  const recent = list.reduce<Listed | null>((best, s) => ((progress.songs?.[s.id]?.last ?? 0) > (best ? (progress.songs?.[best.id]?.last ?? 0) : 0) ? s : best), null);
  const recentStat = recent ? progress.songs?.[recent.id] : undefined;
  // The player takes the page, so a pick from far down the lists starts at its top.
  useEffect(() => {
    if (!picked) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  }, [picked]);
  const openSong = (id: string, how?: SongOpen) => setPicked({ song: id, how });
  return (
    <div class="practice songs">
      {song ? (
        <Player key={song.id} song={song} start={'how' in picked! ? picked.how : undefined} onClose={() => setPicked(null)} />
      ) : demo ? (
        <Player key={demo.id} song={demo} start={{ play: 'play' in picked! && picked.play }} onClose={() => setPicked(null)} onAdd={addDemo} />
      ) : setlist ? (
        <SetlistPlayer key={setlist.id} setlist={setlist} start={'play' in picked! ? picked.play : false} onClose={() => setPicked(null)} />
      ) : (
        <div class="songs-page">
          {recent && recentStat && <ContinueHero song={recent} stat={recentStat} onOpen={openSong} />}
          {list.length === 0 ? (
            <>
              <div class="songs-start">
                <Library onOpen={openSong} />
                <DemoCard onPlay={() => setPicked({ demo: true, play: true })} onAdd={addDemo} />
              </div>
              <SongSteps />
              <section class="lesson setlists-empty" aria-label={t('Setlists')}>
                <span>
                  <h2>{t('Setlists')}</h2>
                  <p>{t('Once you have two songs, line them up here for a run-through.')}</p>
                </span>
                <button type="button" disabled>{t('New setlist')}</button>
              </section>
              <p class="songs-note">{t('Songs stay on this device unless you sign in. They never change your lesson progress.')}</p>
            </>
          ) : (
            <div class="songs-columns">
              <Library onOpen={openSong} />
              <Setlists onOpen={(id, play) => setPicked({ setlist: id, play })} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
