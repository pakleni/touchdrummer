import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { MAX_BPM, MIN_BPM } from '../core/progress.ts';
import { t } from '../i18n/index.ts';

export const clampBpm = (v: number) => Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(v) || MIN_BPM));

export function BpmStepper(props: { value: number; onChange: (v: number) => void; disabled?: boolean; big?: boolean }) {
  const { value, onChange, disabled, big } = props;
  const set = (v: number) => onChange(clampBpm(v));
  // What is being typed, so a re-render in the middle of typing doesn't wipe it.
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null) set(Number(draft));
    setDraft(null);
  };
  return (
    <div class={`stepper ${big ? 'big' : ''}`} role="group" aria-label={t('Tempo')}>
      <button type="button" disabled={disabled} onClick={() => set(value - 5)} aria-label={t('Tempo down 5')}>−</button>
      <label>
        <input
          type="number"
          min={MIN_BPM}
          max={MAX_BPM}
          value={draft ?? value}
          disabled={disabled}
          aria-label={t('Tempo in beats per minute')}
          onInput={(e) => setDraft(e.currentTarget.value)}
          onChange={commit}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
          }}
        />
        <span>BPM</span>
      </label>
      <button type="button" disabled={disabled} onClick={() => set(value + 5)} aria-label={t('Tempo up 5')}>+</button>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <label class="field">
      <span class="field-label">{label}</span>
      {children}
    </label>
  );
}

export function Toggle(props: { label: string; help?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label class="toggle">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.currentTarget.checked)} />
      <span>
        {props.label}
        {props.help && <small>{props.help}</small>}
      </span>
    </label>
  );
}

export const describeOffset = (ms: number) =>
  Math.abs(ms) < 0.5 ? t('dead on') : t(ms > 0 ? '{ms} ms late' : '{ms} ms early', { ms: Math.round(Math.abs(ms)) });

export const percent = (v: number | null) => (v === null ? '–' : `${Math.round(v * 100)}%`);

/** The app's round stepper: − and + around a number that can also be typed. */
export function Step(props: { label: string; value: number; min: number; max: number; step?: number; disabled?: boolean; onChange: (n: number) => void }) {
  const { value, min, max, step = 1 } = props;
  const set = (n: number) => props.onChange(Math.max(min, Math.min(max, Math.round(n))));
  return (
    <span class="stepper" role="group" aria-label={props.label}>
      <button type="button" aria-label={t('{label}: less', { label: props.label })} disabled={props.disabled || value <= min} onClick={() => set(value - step)}>−</button>
      <input type="number" min={min} max={max} value={value} disabled={props.disabled} aria-label={props.label} onChange={(e) => e.currentTarget.value !== '' && set(e.currentTarget.valueAsNumber)} />
      <button type="button" aria-label={t('{label}: more', { label: props.label })} disabled={props.disabled || value >= max} onClick={() => set(value + step)}>+</button>
    </span>
  );
}

/** Leaves the song or setlist being shown and goes back to the list. */
export function BackButton({ onClick }: { onClick: () => void }) {
  const label = t('Back to your songs');
  return (
    <button type="button" class="back" aria-label={label} title={label} onClick={onClick}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
    </button>
  );
}

/** Whether an element has scrolled up out of view, such as a player's title row once the staff is being read. */
export function useScrolledPast(ref: RefObject<HTMLElement | null>): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(([e]) => setPast(!e!.isIntersecting && e!.boundingClientRect.top < 0));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return past;
}

/** What the sticky strip carries once the title row is out of view: the way back, and whose controls these are. */
export function StripLead({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <span class="strip-lead">
      <BackButton onClick={onBack} />
      <span class="strip-title">{title}</span>
    </span>
  );
}

/** Goes back up to the title row, from anywhere down the staff. */
export function TopButton() {
  const label = t('Back to the top');
  const top = () => window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  return (
    <button type="button" class="to-top" aria-label={label} title={label} onClick={top}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
    </button>
  );
}

/** A number typed straight in, kept within its range when it is left. */
export function NumberField(props: { id: string; label: string; value: number; min: number; max: number; disabled?: boolean; onChange: (n: number) => void }) {
  const { value, min, max } = props;
  // Dressed as the steppers' number, without their buttons.
  return (
    <span class="stepper">
      <input
        id={props.id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        disabled={props.disabled}
        aria-label={props.label}
        onChange={(e) => {
          const n = e.currentTarget.valueAsNumber;
          if (Number.isFinite(n)) props.onChange(Math.max(min, Math.min(max, Math.round(n))));
          else e.currentTarget.value = String(value);
        }}
      />
    </span>
  );
}

/** A name that is edited where it stands: it looks like the heading until it is hovered or focused. Enter keeps the change, Esc undoes it. */
export function TitleField({ id, value, label, max, onRename }: { id: string; value: string; label: string; max: number; onRename: (name: string) => void }) {
  return (
    <input
      id={id}
      class="title-edit"
      aria-label={label}
      value={value}
      maxLength={max}
      spellcheck={false}
      onChange={(e) => {
        const next = e.currentTarget.value.trim();
        if (next && next !== value) onRename(next);
        else e.currentTarget.value = value;
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          e.currentTarget.value = value;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** Where the code lives: under the account in the column, and at the end of Settings where there is no column. */
export function SourceLink() {
  return <a class="source" href="https://github.com/pakleni/touchdrummer" target="_blank" rel="noreferrer">{t('Source on GitHub')}</a>;
}
