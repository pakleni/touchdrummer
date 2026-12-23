import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { secondsToday } from '../core/progress.ts';
import { type Key, LANGUAGES, lang, t, tn } from '../i18n/index.ts';
import { store, useStore } from '../store.ts';
import { chooseDevice, KEYBOARD, kitsInUse } from '../input/input.ts';
import { AccountMenu } from './AccountMenu.tsx';
import { SourceLink } from './common.tsx';
import { Logo, NavIcon } from './icons.tsx';
import { Practice } from './Practice.tsx';
import { Rudiments } from './Rudiments.tsx';
import { Settings, SettingsTabs, useWide } from './Settings.tsx';
import { Songs } from './Songs.tsx';
import { Stats } from './Stats.tsx';
import { Toasts } from './Toasts.tsx';
import { useMidi } from './useMidi.ts';

const PAGES = [
  ['practice', 'Practice'],
  ['songs', 'Songs'],
  ['rudiments', 'Rudiments'],
  ['stats', 'Stats'],
  ['settings', 'Settings'],
] as const;

function useRoute() {
  const read = () => {
    const page = location.hash.slice(1);
    return PAGES.some(([id]) => id === page) ? page : 'practice';
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const change = () => {
      setRoute(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  return route;
}

function useFullscreen() {
  const [on, setOn] = useState(() => !!document.fullscreenElement);
  useEffect(() => {
    const change = () => setOn(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  const toggle = () => {
    const done = on ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    done.catch((e: unknown) => console.warn('Fullscreen was refused.', e));
  };
  return { on, toggle, supported: document.fullscreenEnabled };
}

/** Light/dark, fullscreen and language, as one group of small icon buttons in the top bar. */
function Tools() {
  const { settings } = useStore();
  const full = useFullscreen();
  const dark = settings.theme === 'dark' || (settings.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  const [, rerender] = useState(0);
  useEffect(() => {
    // While following the system, keep the icon right when the system flips.
    const query = matchMedia('(prefers-color-scheme: dark)');
    const change = () => rerender((n) => n + 1);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  const themeLabel = t(dark ? 'Switch to light mode' : 'Switch to dark mode');
  const fullLabel = t(full.on ? 'Exit fullscreen' : 'Enter fullscreen');
  const current = lang();
  return (
    <div class="tools">
      <button type="button" class="tool" aria-label={themeLabel} title={themeLabel} onClick={() => store.settings({ theme: dark ? 'light' : 'dark' })}>
        <NavIcon page={dark ? 'sun' : 'moon'} />
      </button>
      {full.supported && (
        <button type="button" class="tool" aria-label={fullLabel} title={fullLabel} onClick={full.toggle}>
          <NavIcon page={full.on ? 'shrink' : 'expand'} />
        </button>
      )}
      <label class="tool lang" title={t('Language')}>
        <NavIcon page="globe" />
        <span aria-hidden="true">{current.toUpperCase()}</span>
        <select aria-label={t('Language')} value={current} onChange={(e) => store.settings({ language: e.currentTarget.value })}>
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code} lang={l.code}>{l.name}</option>
          ))}
        </select>
      </label>
    </div>
  );
}

/** Today's practice against the daily goal, in the column on a wide screen, where it is in sight on every page. */
function RailGoal() {
  const { progress, settings } = useStore();
  const goal = settings.dailyGoalMinutes * 60;
  const done = secondsToday(progress);
  return (
    <div class={`rail-goal ${done >= goal ? 'met' : ''}`}>
      <span class="eyebrow">{t('Daily goal')}</span>
      <span class="rail-goal-text">{tn('{done}/{goal} minutes', settings.dailyGoalMinutes, { done: Math.floor(done / 60), goal: settings.dailyGoalMinutes })}</span>
      <span class="meter"><i style={{ width: `${Math.min(100, (done / goal) * 100)}%` }} /></span>
    </div>
  );
}

export function App() {
  // Read the store here so a change of language redraws every page.
  useStore();
  const page = useRoute();
  const pageName = t(PAGES.find(([id]) => id === page)![1]);
  useEffect(() => {
    document.title = `Touchdrummer: ${pageName}`;
  }, [pageName]);
  const midi = useMidi();
  const wide = useWide();
  const kits = kitsInUse(midi);
  const kit = kits[0];
  const deviceName = kit ? `${kit.name}${kits.length > 1 ? ` +${kits.length - 1}` : ''}` : t('Keyboard');
  const { lastKit, midiInput } = store.get().settings;
  return (
    <div class="shell">
      <header class="topbar">
        <div class="topbar-in">
          <a class="brand" href="#practice" aria-label="touchdrummer">
            <Logo />
            <span class="brand-word">touch<span>drummer</span></span>
          </a>
          <nav class="links" aria-label={t('Pages')}>
            {PAGES.map(([id, name]) => (
              <Fragment key={id}>
                <a href={`#${id}`} aria-current={page === id ? 'page' : undefined}>
                  <NavIcon page={id} />
                  <span>{t(name as Key)}</span>
                </a>
                {id === 'settings' && page === 'settings' && wide && <SettingsTabs inNav />}
              </Fragment>
            ))}
          </nav>
          <div class="topbar-end">
            {midi.inputs.length ? (
              // With a kit connected, a click changes between it and the keyboard.
              <button type="button" class={`device ${kit ? 'on' : ''}`} data-testid="device" title={t('Listen to')} onClick={() => chooseDevice(midiInput === KEYBOARD ? lastKit : KEYBOARD)}>
                <i />
                <span class="device-name">{deviceName}</span>
              </button>
            ) : (
              <a class="device" href="#settings" data-testid="device" title={t('No kit found: the keyboard plays the drums')}>
                <i />
                <span class="device-name">{deviceName}</span>
              </a>
            )}
            <Tools />
            <RailGoal />
            <AccountMenu />
            <SourceLink />
          </div>
        </div>
      </header>
      <main>
        {store.dropped() && <p class="notice" role="alert">{t('Your browser ran out of space, so the stroke recordings of your older lessons were removed to keep saving. Export a copy to keep the rest.')}</p>}
        {store.unsaved() && <p class="notice" role="alert">{t('Your browser could not save your progress. Export a copy from Settings so you do not lose it.')}</p>}
        {page === 'practice' && <Practice />}
        {page === 'songs' && <Songs />}
        {page === 'rudiments' && <Rudiments />}
        {page === 'stats' && <Stats />}
        {page === 'settings' && <Settings />}
      </main>
      <Toasts />
    </div>
  );
}
