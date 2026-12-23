import groove from './backbeat-in-four.json' with { type: 'json' };
import { parseSong } from '../core/song.ts';
import { duration, firstBar } from '../core/songinfo.ts';
import type { Listed } from '../songs.ts';

/** The demo groove: an original song bundled with the app, to try before importing one. It is not in the library until added. */
export const DEMO_TEXT = JSON.stringify(groove, null, 2);
export const DEMO_ID = 'demo-backbeat-in-four';

/** The demo as the library lists a song, for the player. Null only if the bundled file stopped being a valid song. */
export function demoSong(): Listed | null {
  const p = parseSong(DEMO_TEXT);
  if (!p.ok) return null;
  return { id: DEMO_ID, text: DEMO_TEXT, song: p.song, bars: p.bars, seconds: duration(p.song), thumb: firstBar(p.song) };
}
