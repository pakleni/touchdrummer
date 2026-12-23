import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { audio } from '../audio/engine.ts';
import { defaultKeyMap, isBindable } from '../core/keymap.ts';
import { defaultNoteMap } from '../core/midimap.ts';
import { INSTRUMENT_NAMES, INSTRUMENTS, type Instrument } from '../core/music.ts';
import { joinTakes, newProgress, splitTakes } from '../core/progress.ts';
import { libraryOf } from '../core/sync.ts';
import { setlists } from '../setlists.ts';
import { songs } from '../songs.ts';
import { connectMidi, hits, isFirefox, keyName, type PadHit } from '../input/input.ts';
import { takes } from '../takes.ts';
import { reviveState, type Settings as Values, store, useStore } from '../store.ts';
import { rich, t, tn, tx } from '../i18n/index.ts';
import { Calibration } from './Calibration.tsx';
import { Field, SourceLink, Toggle } from './common.tsx';
import { DeviceSelect } from './DeviceSelect.tsx';
import { useMidi } from './useMidi.ts';

type NumberKey = { [K in keyof Values]: Values[K] extends number ? K : never }[keyof Values];

function Slider(props: { label: string; setting: NumberKey; min: number; max: number; step?: number; format?: (v: number) => string; help?: string }) {
  const { settings } = useStore();
  const value = settings[props.setting];
  return (
    <label class="slider">
      <span>{props.label}: <strong>{props.format ? props.format(value) : value}</strong></span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={value}
        onInput={(e) => {
          store.settings({ [props.setting]: Number(e.currentTarget.value) });
          audio.setVolumes(store.get().settings.clickVolume, store.get().settings.drumVolume);
        }}
      />
      {props.help && <span class="muted small">{props.help}</span>}
    </label>
  );
}

function PadSelect({ label, setting }: { label: string; setting: 'padRetry' | 'padNext' | 'padListen' }) {
  const { settings } = useStore();
  return (
    <Field label={label}>
      <select value={settings[setting]} onChange={(e) => store.settings({ [setting]: e.currentTarget.value as Instrument })}>
        {INSTRUMENTS.map((i) => (
          <option key={i} value={i}>{tx(INSTRUMENT_NAMES[i])}</option>
        ))}
      </select>
    </Field>
  );
}

function Lessons() {
  const { settings } = useStore();
  return (
    <section>
      <h2>{t('Lessons')}</h2>
      <div class="settings-grid">
        <Field label={t('Bars per lesson')}>
          <select value={settings.lessonBars} onChange={(e) => store.settings({ lessonBars: Number(e.currentTarget.value) as 8 | 12 | 16 })}>
            <option value={8}>8</option>
            <option value={12}>12</option>
            <option value={16}>16</option>
          </select>
        </Field>
        <Field label={t('Daily goal')}>
          <select value={settings.dailyGoalMinutes} onChange={(e) => store.settings({ dailyGoalMinutes: Number(e.currentTarget.value) })}>
            {[5, 10, 15, 20, 30, 45, 60].map((m) => (
              <option key={m} value={m}>{tn('{n} minutes', m)}</option>
            ))}
          </select>
        </Field>
      </div>
      <Slider label={t('Timing tolerance')} setting="toleranceMs" min={20} max={100} format={(v) => `±${v} ms`} help={`${t('How close to the click counts as accurate. It also sets how hard mastery is: a skill must keep within a quarter of it on average, and its strokes within half of it.')} ${t('This is for 100 BPM: slower tempos allow more, and faster ones less, in proportion to the beat.')}`} />
    </section>
  );
}

function Pads() {
  return (
    <section>
      <h2>{t('Pad buttons')}</h2>
      <p class="muted small">{t('Between lessons, these pads work as buttons. With no kit, the same keys on the keyboard do.')}</p>
      <div class="settings-grid">
        <PadSelect label={t('Replay')} setting="padRetry" />
        <PadSelect label={t('Next lesson')} setting="padNext" />
        <PadSelect label={t('Listen')} setting="padListen" />
      </div>
    </section>
  );
}

function Mapping() {
  const { noteMap } = useStore();
  const [learning, setLearning] = useState<Instrument | null>(null);
  const [last, setLast] = useState<PadHit | null>(null);

  useEffect(
    () =>
      hits.on((h) => {
        setLast(h);
        if (!learning || h.note === undefined) return;
        store.set({ noteMap: { ...store.get().noteMap, [h.note]: learning } });
        setLearning(null);
      }),
    [learning],
  );

  const notesFor = (inst: Instrument) =>
    Object.entries(noteMap)
      .filter(([, i]) => i === inst)
      .map(([n]) => Number(n));

  return (
    <div class="keymap">
      <h3>{t('Pad mapping')}</h3>
      <p class="muted small" data-testid="monitor">
        {last
          ? `${t('Last hit: {pad}', { pad: last.inst ? tx(INSTRUMENT_NAMES[last.inst]) : t('unassigned') })}${last.note === undefined ? ` (${t('keyboard')})` : ` · ${t('note {n}', { n: last.note })}`} · ${t('velocity {v}', { v: last.velocity })}. `
          : `${t('Hit a pad to see which note it sends.')} `}
        {t('Common Roland, Alesis and General MIDI notes are already set. To fix a pad, press Learn and hit it.')}
      </p>
      <table>
        <tbody>
          {INSTRUMENTS.map((inst) => (
            <tr key={inst}>
              <td>{tx(INSTRUMENT_NAMES[inst])}</td>
              <td>
                {notesFor(inst).map((n) => (
                  <button
                    type="button"
                    key={n}
                    class="note-chip"
                    title={t('Remove note {n}', { n })}
                    onClick={() => {
                      const next = { ...noteMap };
                      delete next[n];
                      store.set({ noteMap: next });
                    }}
                  >
                    {n} ×
                  </button>
                ))}
                {!notesFor(inst).length && <span class="muted">{t('none')}</span>}
              </td>
              <td>
                <button type="button" aria-pressed={learning === inst} onClick={() => setLearning(learning === inst ? null : inst)}>
                  {t(learning === inst ? 'Hit the pad…' : 'Learn')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={() => store.set({ noteMap: defaultNoteMap() })}>{t('Restore default mapping')}</button>
    </div>
  );
}

function Keys() {
  const { keyMap } = useStore();
  const [learning, setLearning] = useState<Instrument | null>(null);

  // A layout effect, so that no key can get in between the button changing and the listening starting.
  useLayoutEffect(() => {
    if (!learning) return;
    // Caught on the way down, so the key neither plays a drum nor works the page.
    const learn = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      if (e.code === 'Escape' || e.code === 'Tab') return setLearning(null);
      if (!isBindable(e.code)) return;
      e.preventDefault();
      e.stopPropagation();
      store.set({ keyMap: { ...store.get().keyMap, [e.code]: learning } });
      setLearning(null);
    };
    window.addEventListener('keydown', learn, true);
    return () => window.removeEventListener('keydown', learn, true);
  }, [learning]);

  const codesFor = (inst: Instrument) => Object.keys(keyMap).filter((code) => keyMap[code] === inst);

  return (
    <section class="keymap">
      <h2>{t('Keyboard keys')}</h2>
      <p class="muted small">{t('The keyboard plays the drums when no kit is connected. To add a key, press Learn and then the key.')}</p>
      <table data-testid="keys">
        <tbody>
          {INSTRUMENTS.map((inst) => (
            <tr key={inst}>
              <td>{tx(INSTRUMENT_NAMES[inst])}</td>
              <td>
                {codesFor(inst).map((code) => (
                  <button
                    type="button"
                    key={code}
                    class="note-chip"
                    title={t('Remove key {key}', { key: keyName(code) })}
                    onClick={() => {
                      const next = { ...keyMap };
                      delete next[code];
                      store.set({ keyMap: next });
                    }}
                  >
                    {keyName(code)} ×
                  </button>
                ))}
                {!codesFor(inst).length && <span class="muted">{t('none')}</span>}
              </td>
              <td>
                <button
                  type="button"
                  aria-pressed={learning === inst}
                  onClick={(e) => {
                    // A focused button would take Space as a click.
                    e.currentTarget.blur();
                    setLearning(learning === inst ? null : inst);
                  }}
                >
                  {t(learning === inst ? 'Press a key…' : 'Learn')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={() => store.set({ keyMap: defaultKeyMap() })}>{t('Restore default keys')}</button>
    </section>
  );
}

function Kit() {
  const { settings } = useStore();
  const midi = useMidi();
  const connected = midi.inputs.length > 0;
  return (
    <section>
      <h2>{t('Kit and timing')}</h2>
      {connected ? (
        <p class="found">✓ {t('Connected:')} <strong>{midi.inputs.map((i) => i.name).join(', ')}</strong></p>
      ) : (
        <p class="notice">
          {t(
            midi.status === 'unsupported'
              ? "This browser can't connect to drums. Use Chrome, Edge or Firefox on a computer. The keyboard works as a stand-in."
              : midi.status === 'denied'
                ? "MIDI access is blocked. Allow it in your browser's site settings, then look again."
                : midi.status === 'pending'
                  ? 'Waiting for you to allow MIDI access…'
                  : 'No kit found. Plug your drum module in with USB and switch it on. Meanwhile the keyboard plays the drums.',
          )}
          {isFirefox && midi.status !== 'unsupported' && <> {t('Firefox only finds a kit that was plugged in before it started. After plugging your kit in or out, restart Firefox.')}</>}
        </p>
      )}
      <div class="row">
        {connected && (
          <Field label={t('Listen to')}>
            <DeviceSelect midi={midi} />
          </Field>
        )}
        {!connected && midi.status !== 'unsupported' && <button type="button" onClick={() => void connectMidi()}>{t('Look again')}</button>}
      </div>

      <h3>{t('Timing check')}</h3>
      <p>
        {settings.calibration === 'done' ? (
          <>✓ {rich('Corrected by {ms}.', { ms: <strong>{settings.latencyMs} ms</strong> })}</>
        ) : settings.calibration === 'skipped' ? (
          t('Skipped. Grading assumes no delay.')
        ) : (
          t('Not done yet.')
        )}
      </p>
      <Calibration />
      <Slider label={t('Timing correction')} setting="latencyMs" min={-150} max={300} format={(v) => `${v} ms`} help={t('If everything reads late, raise this. If it reads early, lower it.')} />
      <Mapping />
    </section>
  );
}

function Advanced() {
  const { settings } = useStore();
  return (
    <section>
      <h2>{t('Advanced')}</h2>
      <div class="settings-grid pairs">
        <Slider label={t('Ghost note ceiling')} setting="ghostMax" min={10} max={100} help={t('Ghost notes must be at or below this velocity.')} />
        <Slider label={t('Accent floor')} setting="accentMin" min={40} max={127} help={t('Accents must be at or above this velocity.')} />
        <Slider label={t('Ignore hits softer than')} setting="minVelocity" min={0} max={40} help={t('Raise this if pads trigger each other.')} />
        <Slider label={t('Double-trigger filter')} setting="debounceMs" min={0} max={80} format={(v) => `${v} ms`} help={t('Raise this if one hit counts twice. Flams need it low.')} />
      </div>
      <Toggle label={t('Treat open and closed hi-hat as the same pad')} checked={settings.mergeHats} onChange={(mergeHats) => store.settings({ mergeHats })} />
    </section>
  );
}

/** How loud the click and the drums are, and whether the app plays drums for a kit at all. */
function Sound() {
  const { settings } = useStore();
  return (
    <section>
      <h2>{t('Sound')}</h2>
      <div class="settings-grid">
        <Slider label={t('Metronome volume')} setting="clickVolume" min={0} max={1.5} step={0.05} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label={t('Drum sound volume')} setting="drumVolume" min={0} max={1.5} step={0.05} format={(v) => `${Math.round(v * 100)}%`} />
      </div>
      <Toggle
        label={t('Play drum sounds for my kit')}
        help={t('Leave off if your module makes its own sound.')}
        checked={settings.monitorMidi}
        onChange={(monitorMidi) => store.settings({ monitorMidi })}
      />
    </section>
  );
}

function Data() {
  const [message, setMessage] = useState('');
  const download = async () => {
    // The recordings are kept apart; they go back into their lessons for the file.
    const state = store.get();
    const recorded = await takes.all();
    if (!recorded) setMessage(t('The stroke recordings could not be read, so this export has none.'));
    // Songs and setlists are kept apart from progress; the file has them too, so it holds everything.
    const whole = { ...state, progress: joinTakes(state.progress, recorded ?? new Map()), songs: songs.saved(), setlists: setlists.list() };
    const url = URL.createObjectURL(new Blob([JSON.stringify(whole)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `touchdrummer-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <section>
      <h2>{t('Your data')}</h2>
      <p class="muted small">{t('Everything is stored in this browser unless you sign in. Export a copy to back it up or move it to another computer.')}</p>
      <div class="row">
        <button type="button" onClick={download}>{t('Export')}</button>
        <label class="button">
          {t('Import')}
          <input
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (e) => {
              const input = e.currentTarget;
              const file = input.files?.[0];
              if (!file) return;
              try {
                const raw = JSON.parse(await file.text());
                const next = reviveState(raw);
                const library = libraryOf(raw);
                const ask = library.songs ? t('Replace your progress, settings, songs and setlists with this file?') : t('Replace your current progress and settings with this file?');
                if (confirm(ask)) {
                  // The file has its recordings inside the lessons; they are kept apart again here.
                  const { progress, takes: found } = splitTakes(next.progress);
                  // All or nothing: if the recordings can't be put away, they stay in the lessons and nothing is lost.
                  if (takes.available() && (await takes.replaceAll(found))) store.set({ ...next, progress });
                  else store.set(next);
                  if (library.songs) songs.replace(library.songs);
                  if (library.setlists) setlists.replace(library.setlists);
                  setMessage(t('Imported.'));
                }
              } catch (error) {
                setMessage(t('Import failed: {msg}', { msg: (error as Error).message }));
              }
              input.value = '';
            }}
          />
        </label>
        <button
          type="button"
          class="danger"
          onClick={() => {
            if (confirm(t('Erase all progress? Your settings and kit setup are kept.'))) {
              void takes.clear();
              store.set({ progress: newProgress() });
              setMessage(t('Progress erased.'));
            }
          }}
        >
          {t('Reset progress')}
        </button>
        <span role="status">{message}</span>
      </div>
    </section>
  );
}

const TABS = [
  ['kit', 'Kit and timing'],
  ['keys', 'Keyboard keys'],
  ['lessons', 'Lessons'],
  ['sound', 'Sound'],
  ['advanced', 'Advanced'],
  ['data', 'Your data'],
] as const;
type Tab = (typeof TABS)[number][0];
/** The tab open, kept while the app is open so coming back to Settings finds the same one. Shared with the navigation, which lists the tabs on a wide screen. */
let lastTab: Tab = 'kit';
const tabListeners = new Set<() => void>();
const pick = (id: Tab) => {
  lastTab = id;
  for (const fn of [...tabListeners]) fn();
};
function useTab(): Tab {
  const [, tick] = useState(0);
  useEffect(() => {
    const fn = () => tick((n) => n + 1);
    tabListeners.add(fn);
    return () => void tabListeners.delete(fn);
  }, []);
  return lastTab;
}

/** Wide enough that the navigation is a column, and Settings' tabs stand in it under Settings. */
const WIDE = '(min-width: 1101px)';
export function useWide(): boolean {
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  useEffect(() => {
    const query = matchMedia(WIDE);
    const fn = () => setWide(query.matches);
    query.addEventListener('change', fn);
    return () => query.removeEventListener('change', fn);
  }, []);
  return wide;
}

/** Settings' tabs: above the page on a narrow screen, under Settings in the navigation column on a wide one. */
export function SettingsTabs({ inNav }: { inNav?: boolean }) {
  const tab = useTab();
  return (
    <div class={`settings-tabs${inNav ? ' in-nav' : ''}`} role="tablist" aria-label={t('Settings')} aria-orientation={inNav ? 'vertical' : 'horizontal'}>
      {TABS.map(([id, name]) => (
        <button key={id} type="button" role="tab" id={`tab-${id}`} class="settings-tab" aria-selected={tab === id} aria-controls="settings-panel" onClick={() => pick(id)}>
          {t(name)}
        </button>
      ))}
    </div>
  );
}

export function Settings() {
  const tab = useTab();
  const wide = useWide();
  return (
    <div class="page settings-page">
      {!wide && <SettingsTabs />}
      <div class="settings" id="settings-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'kit' && <Kit />}
        {tab === 'keys' && <Keys />}
        {tab === 'lessons' && (
          <>
            <Lessons />
            <Pads />
          </>
        )}
        {tab === 'sound' && <Sound />}
        {tab === 'advanced' && <Advanced />}
        {tab === 'data' && <Data />}
        <p class="settings-source"><SourceLink /></p>
      </div>
    </div>
  );
}
