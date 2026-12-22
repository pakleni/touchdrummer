import { render } from 'preact';
import { audio } from './audio/engine.ts';
import { connectMidi, listenToKeyboard } from './input/input.ts';
import { isRtl, lang } from './i18n/index.ts';
import { store } from './store.ts';
import { startSync } from './sync.ts';
import { report } from './usage.ts';
import { App } from './ui/App.tsx';
import '@fontsource-variable/bricolage-grotesque/standard.css';
import './ui/styles.css';

// Set before any component redraws, so the notation picks up the new colours.
function applyDocument() {
  const root = document.documentElement;
  const { theme } = store.get().settings;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  root.lang = lang();
  root.dir = isRtl() ? 'rtl' : 'ltr';
}
applyDocument();
store.subscribe(applyDocument);

listenToKeyboard();
// Wake the audio device on the first click or key press, so the clock has settled before a lesson.
for (const type of ['pointerdown', 'keydown'] as const) {
  window.addEventListener(type, () => void audio.resume(), { once: true, capture: true });
}
void connectMidi();
// The stroke recordings are opened first, so that the first lesson knows where to put its own.
void store.ready().finally(() => {
  render(<App />, document.getElementById('app')!);
  startSync();
  report([{ event: 'app_open', detail: lang() }]);
});
