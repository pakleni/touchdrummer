import type { JSX } from 'preact';

type Glyph = 'hihat' | 'crash' | 'ride' | 'snare' | 'tom' | 'kick' | 'pedal' | 'fill';

const stand = <path d="M12 12v9M8.5 21h7" />;

/** Small line drawings of the kit, 24 × 24, drawn in the current text colour. */
const GLYPHS: Record<Glyph, JSX.Element> = {
  hihat: (
    <>
      <ellipse cx="12" cy="6.5" rx="8.5" ry="1.8" />
      <ellipse cx="12" cy="10" rx="8.5" ry="1.8" />
      {stand}
    </>
  ),
  crash: (
    <>
      <ellipse cx="12" cy="8" rx="9" ry="2.2" transform="rotate(-14 12 8)" />
      {stand}
    </>
  ),
  ride: (
    <>
      <ellipse cx="12" cy="9" rx="9.5" ry="2.3" />
      <path d="M9.8 7.4a2.2 2.2 0 0 1 4.4 0" />
      {stand}
    </>
  ),
  snare: (
    <>
      <ellipse cx="12" cy="9" rx="8.5" ry="2.6" />
      <path d="M3.5 9v6c0 1.45 3.8 2.6 8.5 2.6s8.5-1.15 8.5-2.6V9" />
    </>
  ),
  tom: (
    <>
      <ellipse cx="12" cy="6" rx="7" ry="2.3" />
      <path d="M5 6v10.5c0 1.3 3.1 2.3 7 2.3s7-1 7-2.3V6" />
    </>
  ),
  kick: (
    <>
      <circle cx="12" cy="11" r="8" />
      <circle cx="12" cy="11" r="3" />
      <path d="M7 18.5 5.5 21.5M17 18.5l1.5 3" />
    </>
  ),
  pedal: (
    <>
      <path d="M8 20.5h8L14.6 5h-5.2z" />
      <circle cx="12" cy="17" r="1.3" fill="currentColor" />
    </>
  ),
  fill: (
    <>
      <circle cx="5" cy="6" r="2.4" fill="currentColor" />
      <circle cx="12" cy="11.5" r="2.4" fill="currentColor" />
      <circle cx="19" cy="17" r="2.4" fill="currentColor" />
    </>
  ),
};

/** Each element as a piece of the kit plus the notation mark that sets it apart. */
const ELEMENT_ICONS: Record<string, { glyph: Glyph; mark?: string }> = {
  hat8: { glyph: 'hihat', mark: '8' },
  kick13: { glyph: 'kick', mark: '1 3' },
  snare24: { glyph: 'snare', mark: '2 4' },
  'kick-and': { glyph: 'kick', mark: '&' },
  crash1: { glyph: 'crash', mark: '>' },
  'snare-and': { glyph: 'snare', mark: '&' },
  hat16: { glyph: 'hihat', mark: '16' },
  'kick-ea': { glyph: 'kick', mark: 'e a' },
  snare16: { glyph: 'snare', mark: '16' },
  halftime: { glyph: 'snare', mark: '3' },
  'tom-high': { glyph: 'tom', mark: '1' },
  'tom-mid': { glyph: 'tom', mark: '2' },
  'tom-floor': { glyph: 'tom', mark: '3' },
  'fill-beat': { glyph: 'fill', mark: '1' },
  'fill-long': { glyph: 'fill', mark: '2+' },
  open: { glyph: 'hihat', mark: 'o' },
  ride: { glyph: 'ride' },
  ghost: { glyph: 'snare', mark: '( )' },
  accent: { glyph: 'snare', mark: '>' },
  pedal: { glyph: 'pedal' },
  dkick: { glyph: 'kick', mark: '2' },
  trip: { glyph: 'snare', mark: '3' },
  shuffle: { glyph: 'snare', mark: '♩♪' },
  grace: { glyph: 'snare', mark: '♪' },
};

export function ElementIcon({ id }: { id: string }) {
  const icon = ELEMENT_ICONS[id] ?? { glyph: 'snare' };
  return (
    <span class="element-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
        {GLYPHS[icon.glyph]}
      </svg>
      {icon.mark && <b>{icon.mark}</b>}
    </span>
  );
}

const NAV: Record<string, JSX.Element> = {
  practice: (
    <>
      <ellipse cx="12" cy="8" rx="8" ry="2.6" />
      <path d="M4 8v7c0 1.45 3.6 2.6 8 2.6s8-1.15 8-2.6V8M15.5 2.5 12 8M8.5 2.5 12 8" />
    </>
  ),
  stats: <path d="M4 20h16M7 16v-4M12 16V7M17 16v-6" />,
  songs: (
    <>
      <path d="M9 18V6l10-2v12" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="16" r="2.5" />
    </>
  ),
  // A pair of crossed sticks over a practice pad.
  rudiments: (
    <>
      <ellipse cx="12" cy="17" rx="8" ry="2.6" />
      <path d="M5 3.5l9.5 11M19 3.5l-9.5 11" />
    </>
  ),
  settings: <path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
    </>
  ),
  moon: <path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.4 2.3 3.5 5.2 3.5 8.5s-1.1 6.2-3.5 8.5c-2.4-2.3-3.5-5.2-3.5-8.5s1.1-6.2 3.5-8.5z" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8.5" r="3.6" />
      <path d="M4.8 20c.6-3.6 3.5-5.6 7.2-5.6s6.6 2 7.2 5.6" />
    </>
  ),
  expand: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  download: <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />,
  play: <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />,
  loop: <path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4" />,
  plus: <path d="M12 5v14M5 12h14" />,
  more: <path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="3" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  reset: <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4v4.5H9" />,
  upload: <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 15v4.5h14V15" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
  chevron: <path d="M7 10l5 5 5-5" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  trash: <path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.9 12.2h9.2l.9-12.2M10 10.5v5.5M14 10.5v5.5" />,
  shrink: <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />,
};

export function NavIcon({ page }: { page: string }) {
  return (
    <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {NAV[page]}
    </svg>
  );
}

/** The mark: a drum seen from above, its head inside the rim and six tension rods around it. */
export function Logo() {
  const lugs = [0, 60, 120, 180, 240, 300];
  return (
    <svg class="logo" viewBox="0 0 32 32" aria-hidden="true">
      <circle class="logo-rim" cx="16" cy="16" r="12.5" />
      <circle class="logo-head" cx="16" cy="16" r="8.6" />
      <circle class="logo-dot" cx="16" cy="16" r="2.4" />
      {lugs.map((a) => (
        <rect key={a} class="logo-lug" x="15" y="1.2" width="2" height="3.6" rx="1" transform={`rotate(${a} 16 16)`} />
      ))}
    </svg>
  );
}
