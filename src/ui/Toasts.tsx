import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n/index.ts';

/** Short notes about something that just happened, such as a song being added. They leave on their own; hovering keeps them. */

export interface Toast {
  id: number;
  title: string;
  /** Anything worth checking, a sentence each. */
  lines: string[];
}

let list: Toast[] = [];
let next = 0;
const listeners = new Set<() => void>();
const set = (to: Toast[]) => {
  list = to;
  for (const fn of [...listeners]) fn();
};

/** At most this many at once; the oldest goes first. */
const MAX = 3;
/** How long a toast stays: longer when it has more to read. */
const stay = (t: Toast) => 5000 + t.lines.join(' ').length * 45;

export function toast(title: string, lines: string[] = []) {
  set([...list, { id: next++, title, lines }].slice(-MAX));
}

const dismiss = (id: number) => set(list.filter((t) => t.id !== id));

function Item({ item }: { item: Toast }) {
  const [held, setHeld] = useState(false);
  const left = useRef(stay(item));
  useEffect(() => {
    if (held) return;
    const from = performance.now();
    const timer = setTimeout(() => dismiss(item.id), left.current);
    return () => {
      clearTimeout(timer);
      left.current = Math.max(1500, left.current - (performance.now() - from));
    };
  }, [held]);
  const check = item.lines.length > 0;
  return (
    <li class="toast" data-tone={check ? 'check' : 'done'} onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocusIn={() => setHeld(true)} onFocusOut={() => setHeld(false)}>
      <span class="toast-icon" aria-hidden="true">
        {check ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 7v6M12 17h.01" /></svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.5l4 4 8-9" /></svg>
        )}
      </span>
      <div class="toast-body">
        <strong>{item.title}</strong>
        {item.lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
      <button type="button" class="toast-close" aria-label={t('Dismiss')} title={t('Dismiss')} onClick={() => dismiss(item.id)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </li>
  );
}

export function Toasts() {
  const [, tick] = useState(0);
  useEffect(() => {
    const fn = () => tick((n) => n + 1);
    listeners.add(fn);
    return () => void listeners.delete(fn);
  }, []);
  return (
    <div class="toasts" role="status" aria-live="polite">
      <ol>
        {list.map((item) => (
          <Item key={item.id} item={item} />
        ))}
      </ol>
    </div>
  );
}
