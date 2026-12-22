import { useEffect, useRef, useState } from 'preact/hooks';
import { INSTRUMENT_NAMES, type Instrument } from '../core/music.ts';
import { hits, isFirefox, keyFor, kitsInUse } from '../input/input.ts';
import { t, tx } from '../i18n/index.ts';
import { useMidi } from './useMidi.ts';

/** y for each piece: the standard drum notation key, spaced half a staff step (8 px) apart. */
const PIECES: { inst: Instrument; x: number; y: number; cymbal: boolean }[] = [
  { inst: 'pedal', x: 60, y: 142, cymbal: true },
  { inst: 'hihat', x: 138, y: 62, cymbal: true },
  { inst: 'crash', x: 216, y: 54, cymbal: true },
  { inst: 'snare', x: 294, y: 94, cymbal: false },
  { inst: 'kick', x: 372, y: 126, cymbal: false },
  { inst: 'tom1', x: 450, y: 78, cymbal: false },
  { inst: 'tom2', x: 528, y: 86, cymbal: false },
  { inst: 'floor', x: 606, y: 110, cymbal: false },
  { inst: 'ride', x: 684, y: 70, cymbal: true },
];
const LINES = [70, 86, 102, 118, 134];
const FLASH_MS = 160;
const NOTICE_MS = 4000;

/**
 * The drum notation key: each piece of the kit at its place on a five-line staff.
 * A piece lights up when you hit it. Without a kit it shows which key plays what.
 */
export function NoteBar() {
  const midi = useMidi();
  const keyboard = kitsInUse(midi).length === 0;
  const noKit = midi.inputs.length === 0;
  const [lit, setLit] = useState<Instrument[]>([]);
  const [notice, setNotice] = useState('');
  const timers = useRef(new Set<number>());

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  useEffect(
    () =>
      hits.on((hit) => {
        const later = (fn: () => void, ms: number) => {
          const t = window.setTimeout(() => {
            timers.current.delete(t);
            fn();
          }, ms);
          timers.current.add(t);
        };
        if (!hit.inst) {
          setNotice(t("That pad (note {note}) isn't assigned. Set it up in Settings.", { note: hit.note ?? '' }));
          later(() => setNotice(''), NOTICE_MS);
          return;
        }
        const piece: Instrument = hit.inst === 'openhat' ? 'hihat' : hit.inst;
        setLit((l) => [...l, piece]);
        later(
          () =>
            setLit((l) => {
              const i = l.indexOf(piece);
              return i < 0 ? l : [...l.slice(0, i), ...l.slice(i + 1)];
            }),
          FLASH_MS,
        );
      }),
    [],
  );

  return (
    <div class="notebar" data-testid="notebar">
      <svg viewBox="0 0 744 196" role="img" aria-label={t('Drum kit on a five-line staff')}>
        {LINES.map((y) => (
          <line key={y} class="nb-line" x1={12} x2={732} y1={y} y2={y} />
        ))}
        <line class="nb-line ledger" x1={196} x2={236} y1={54} y2={54} />
        {PIECES.map((p) => {
          const on = lit.includes(p.inst);
          return (
            <g key={p.inst} class={`nb-piece ${on ? 'lit' : ''}`} data-piece={p.inst}>
              {p.cymbal ? <ellipse class="pad" cx={p.x} cy={p.y} rx={28} ry={6} /> : <circle class="pad" cx={p.x} cy={p.y} r={p.inst === 'kick' ? 17 : 14} />}
              {p.cymbal ? (
                <path class="head" d={`M${p.x - 6} ${p.y - 6}L${p.x + 6} ${p.y + 6}M${p.x - 6} ${p.y + 6}L${p.x + 6} ${p.y - 6}`} />
              ) : (
                <ellipse class="head solid" cx={p.x} cy={p.y} rx={6.5} ry={5} transform={`rotate(-20 ${p.x} ${p.y})`} />
              )}
              <text class="label" x={p.x} y={170}>{tx(INSTRUMENT_NAMES[p.inst])}</text>
              {keyboard && <text class="key" x={p.x} y={188}>{keyFor(p.inst)}</text>}
            </g>
          );
        })}
      </svg>
      <p class="notebar-help" role="status">
        {notice || (
          <>
            {noKit && <span>{t('No kit found, so the keyboard plays the drums')}</span>}
            {noKit && isFirefox && <span>{t('Firefox needs a restart to find a newly plugged-in kit')}</span>}
          </>
        )}
      </p>
    </div>
  );
}
