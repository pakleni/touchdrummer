import { ELEMENT_IDS } from '../../src/core/elements.ts';

/**
 * The only things counted. Every event has a short fixed list of allowed details, so what is stored can't
 * grow or carry anything about a person: a request with anything else is refused.
 */
interface Rule {
  detail: readonly string[];
  /** The most a carried number may be; none if the event carries no number. */
  max?: number;
  /** Whether the app may report it. The others are counted by the server itself. */
  app: boolean;
}

const LANGUAGES = ['en', 'de', 'es', 'fr', 'pt', 'ru', 'sr', 'zh', 'hi', 'ar', 'bn', 'ur'];

export const EVENTS: Record<string, Rule> = {
  app_open: { detail: LANGUAGES, app: true },
  lesson_finished: { detail: ['kit', 'keyboard'], max: 3600, app: true },
  lesson_accuracy: { detail: ['0-49', '50-69', '70-89', '90-100'], app: true },
  lesson_tempo: { detail: ['<70', '70-99', '100-129', '130+'], app: true },
  skill_mastered: { detail: ELEMENT_IDS, app: true },
  sign_in: { detail: ['new', 'returning'], app: false },
  account_deleted: { detail: [''], app: false },
};

export interface Counted {
  event: string;
  detail: string;
  value: number;
}

const MAX_PER_REQUEST = 8;
export const MAX_EVENT_BYTES = 2000;

/** What the app sent, if every part of it is allowed; otherwise null. */
export function parseEvents(body: unknown): Counted[] | null {
  const list = (body as { events?: unknown } | null)?.events;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_PER_REQUEST) return null;
  const out: Counted[] = [];
  for (const item of list as Record<string, unknown>[]) {
    const rule = typeof item?.event === 'string' ? EVENTS[item.event] : undefined;
    if (!rule?.app) return null;
    const detail = item.detail ?? '';
    if (typeof detail !== 'string' || !rule.detail.includes(detail)) return null;
    const value = item.value ?? 0;
    if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > (rule.max ?? 0)) return null;
    out.push({ event: item.event as string, detail, value: value as number });
  }
  return out;
}
