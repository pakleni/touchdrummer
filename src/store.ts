import { useEffect, useState } from 'preact/hooks';
import { takes } from './takes.ts';
import { cleanSettings } from './core/settings.ts';
import { defaultKeyMap, type KeyMap } from './core/keymap.ts';
import { defaultNoteMap, type NoteMap } from './core/midimap.ts';
import type { Instrument } from './core/music.ts';
import { addPlayTime, newProgress, type Progress, recordedLessons, reviveProgress, saveFitting, splitTakes } from './core/progress.ts';

export interface Settings {
  midiInput: string;
  /** What `midiInput` was before the keyboard was chosen. */
  lastKit: string;
  latencyMs: number;
  /** One-time timing check: not done, done, or skipped. */
  calibration: 'none' | 'done' | 'skipped';
  lessonBars: 8 | 12 | 16;
  /** A stroke this close to the click counts as accurate. It also sets how hard mastery is. */
  toleranceMs: number;
  dailyGoalMinutes: number;
  /** Pads that work as buttons between lessons. */
  padRetry: Instrument;
  padNext: Instrument;
  padListen: Instrument;
  clickVolume: number;
  drumVolume: number;
  /** Play a synth sound for MIDI hits. Leave off if the module makes its own. */
  monitorMidi: boolean;
  mergeHats: boolean;
  ghostMax: number;
  accentMin: number;
  minVelocity: number;
  debounceMs: number;
  /** Follow the system, or force light or dark. */
  theme: 'system' | 'light' | 'dark';
  /** A language code, or 'auto' to follow the browser. */
  language: string;
  /** How the song library is ordered: by when last played, title, tempo, best run, or the person's own order. */
  songSort: 'recent' | 'title' | 'tempo' | 'best' | 'mine';
}

export const DEFAULT_SETTINGS: Settings = {
  midiInput: '',
  lastKit: '',
  latencyMs: 0,
  calibration: 'none',
  lessonBars: 8,
  toleranceMs: 50,
  dailyGoalMinutes: 10,
  padRetry: 'snare',
  padNext: 'kick',
  padListen: 'tom1',
  clickVolume: 0.8,
  drumVolume: 0.7,
  monitorMidi: false,
  mergeHats: false,
  ghostMax: 60,
  accentMin: 95,
  minVelocity: 5,
  debounceMs: 15,
  theme: 'system',
  language: 'auto',
  songSort: 'recent',
};

export interface State {
  version: 3;
  settings: Settings;
  noteMap: NoteMap;
  keyMap: KeyMap;
  progress: Progress;
}

const KEY = 'touch-drummer';

export const initialState = (): State => ({
  version: 3,
  settings: { ...DEFAULT_SETTINGS },
  noteMap: defaultNoteMap(),
  keyMap: defaultKeyMap(),
  progress: newProgress(),
});

/** Accept saved or imported data, filling in anything missing. Throws if it isn't ours. */
export function reviveState(data: unknown): State {
  const d = data as { version?: number; settings?: Partial<Settings> & { calibrated?: boolean; lessonsToMaster?: number; preferMusical?: boolean; visualClick?: boolean }; noteMap?: NoteMap; keyMap?: KeyMap; progress?: Partial<Progress> } | null;
  if (!d || typeof d !== 'object' || ![1, 2, 3].includes(d.version!)) throw new Error('Not a touchdrummer save file');
  const base = initialState();
  if (d.version === 1) {
    // The first version graded differently, so only the kit setup carries over.
    const old = d.settings ?? {};
    return {
      ...base,
      settings: {
        ...base.settings,
        midiInput: old.midiInput ?? '',
        latencyMs: old.latencyMs ?? 0,
        calibration: old.calibrated ? 'done' : 'none',
      },
      noteMap: d.noteMap ?? base.noteMap,
    };
  }
  const { lessonsToMaster: _, calibrated: __, preferMusical: ___, visualClick: ____, ...settings } = d.settings ?? {};
  const progress = reviveProgress(d.progress ?? {});
  if (!Array.isArray(progress.history) || typeof progress.elements !== 'object') throw new Error('Damaged progress data');
  // Version 2 measured skills by accuracy over the last few lessons. Those numbers don't carry over,
  // so skills are measured afresh; everything else, opened skills included, is kept.
  if (d.version === 2) progress.elements = {};
  return { version: 3, settings: cleanSettings(settings, base.settings), noteMap: d.noteMap ?? base.noteMap, keyMap: d.keyMap ?? base.keyMap, progress };
}

function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return reviveState(JSON.parse(raw));
  } catch (error) {
    console.warn('Could not load saved data, starting fresh.', error);
    // Keep the unreadable save so it isn't silently destroyed by the next write.
    const raw = localStorage.getItem(KEY);
    if (raw) localStorage.setItem(`${KEY}-unreadable`, raw);
  }
  return initialState();
}

let state = load();
const listeners = new Set<() => void>();
let unsaved = false;
/** How many lessons' stroke recordings were given up to make saves fit, since the page opened. */
let dropped = 0;

// Pick up changes saved by another tab, so this one doesn't overwrite them.
globalThis.addEventListener?.('storage', (e: StorageEvent) => {
  if (e.key !== KEY) return;
  state = load();
  for (const fn of [...listeners]) fn();
});

/** A settings change is saved this long after the last one, so dragging a slider doesn't rewrite everything on every move. */
const SAVE_DELAY_MS = 300;
let pending: ReturnType<typeof setTimeout> | undefined;

/** Write the state to the browser's storage now, and drop any save that was waiting. */
function persist() {
  clearTimeout(pending);
  pending = undefined;
  const before = [unsaved, dropped];
  const saved = saveFitting(state.progress, (progress) => localStorage.setItem(KEY, JSON.stringify({ ...state, progress })));
  unsaved = !saved;
  // If nothing could be saved, everything stays here, so that an export still has it all.
  if (saved) {
    dropped += recordedLessons(state.progress) - recordedLessons(saved);
    state = { ...state, progress: saved };
  }
  // A save that waited for its turn finishes after the screen was drawn, so tell it what happened.
  if (before[0] !== unsaved || before[1] !== dropped) for (const fn of [...listeners]) fn();
}

// Don't lose a change that was still waiting when the page goes away.
globalThis.addEventListener?.('pagehide', () => pending && persist());
globalThis.document?.addEventListener('visibilitychange', () => document.hidden && pending && persist());

/**
 * Open the place the stroke recordings are kept, and move any that are still in the save into it
 * (older saves kept them there). Done before the first screen is drawn.
 */
async function ready(): Promise<void> {
  await takes.open();
  if (!takes.available()) return;
  const { progress, takes: found } = splitTakes(state.progress);
  if (found.size && (await takes.put(found))) {
    state = { ...state, progress };
    persist();
    for (const fn of [...listeners]) fn();
  }
}

export const store = {
  ready,
  get: () => state,
  /** True while the latest changes are only in this tab, because the browser wouldn't store them. */
  unsaved: () => unsaved,
  /** Whether recordings had to be given up to keep saving. */
  dropped: () => dropped > 0,
  /** Change the state and save it, or with `later`, soon. */
  set(next: Partial<State>, later = false) {
    state = { ...state, ...next };
    if (later) {
      clearTimeout(pending);
      pending = setTimeout(persist, SAVE_DELAY_MS);
    } else persist();
    for (const fn of [...listeners]) fn();
  },
  settings(patch: Partial<Settings>) {
    store.set({ settings: { ...state.settings, ...patch } }, true);
  },
  progress(update: (p: Progress) => Progress) {
    store.set({ progress: update(state.progress) });
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

/** Count playing time towards today's goal. */
export function recordPracticeTime(seconds: number) {
  if (seconds <= 0) return;
  store.progress((p) => addPlayTime(p, seconds));
  // Ask the browser not to evict the save when it is short of space.
  void navigator.storage?.persist?.();
}

export function useStore(): State {
  const [, setTick] = useState(0);
  useEffect(() => {
    const update = () => setTick((t) => t + 1);
    const off = store.subscribe(update);
    // The store may have changed between render and subscribe.
    update();
    return off;
  }, []);
  return store.get();
}
