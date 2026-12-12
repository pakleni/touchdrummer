import type { Progress } from './progress.ts';

/** The settings that follow a person between devices. Kit, pad, volume and grading settings belong to a device. */
export const SYNCED_SETTINGS = ['lessonBars', 'toleranceMs', 'dailyGoalMinutes', 'theme', 'language'] as const;

export interface Payload {
  settings: Record<string, unknown>;
  progress: Progress;
}

/** What goes to the server: the synced settings and the progress without its stroke recordings. */
export function payloadOf(settings: Record<string, unknown>, progress: Progress): Payload {
  const picked: Record<string, unknown> = {};
  for (const key of SYNCED_SETTINGS) picked[key] = settings[key];
  return { settings: picked, progress: { ...progress, history: progress.history.map(({ take: _take, raw: _raw, ...lesson }) => lesson) } };
}

/** The same text for the same data, whatever order the keys were added in. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Whether nothing has been practised here yet. */
export const isBlank = (p: Progress): boolean => p.lessons === 0 && p.history.length === 0 && Object.keys(p.days).length === 0 && Object.keys(p.elements).length === 0;

export interface Meta {
  version: number;
  hash: string;
}

export type Plan = 'nothing' | 'push' | 'pull' | 'conflict';

/**
 * What to do when this device and the server may differ. `meta` is where they last agreed (null if never).
 * A device that has nothing yet, or has changed nothing since it last agreed, takes the server's data without asking;
 * only when both sides have moved on is the person asked to choose.
 */
export function plan(server: { hasData: boolean; version: number; hash: string }, meta: Meta | null, localHash: string, localBlank: boolean): Plan {
  if (!server.hasData) return localBlank ? 'nothing' : 'push';
  if (server.hash === localHash) return 'nothing';
  if (meta && meta.version === server.version) return localHash === meta.hash ? 'nothing' : 'push';
  if (localBlank) return 'pull';
  if (meta && localHash === meta.hash) return 'pull';
  return 'conflict';
}
