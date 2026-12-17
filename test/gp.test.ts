import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { gpToSong, playedOrder, type RepeatMarks } from '../src/core/gpsong.ts';
import { parseSong, playOrder, quarterBpm } from '../src/core/song.ts';
import { parseXml } from '../src/core/xml.ts';
import { unzip } from '../src/core/zip.ts';

/** A zip archive of these files, each deflated, the way Guitar Pro writes a .gp file. */
function zip(files: Record<string, string>): Uint8Array {
  const le = (n: number, size: number) => Array.from({ length: size }, (_, i) => (n >>> (8 * i)) & 255);
  const local: number[] = [];
  const central: number[] = [];
  for (const [name, text] of Object.entries(files)) {
    const raw = new TextEncoder().encode(text);
    const data = [...deflateRawSync(raw)];
    const path = [...new TextEncoder().encode(name)];
    const head = [...le(20, 2), ...le(0, 2), ...le(8, 2), ...le(0, 4), ...le(0, 4), ...le(data.length, 4), ...le(raw.length, 4), ...le(path.length, 2)];
    central.push(...le(0x02014b50, 4), ...le(20, 2), ...head, ...le(0, 2), ...le(0, 2), ...le(0, 2), ...le(0, 2), ...le(0, 4), ...le(local.length, 4), ...path);
    local.push(...le(0x04034b50, 4), ...head, ...le(0, 2), ...path, ...data);
  }
  const count = Object.keys(files).length;
  const end = [...le(0x06054b50, 4), 0, 0, 0, 0, ...le(count, 2), ...le(count, 2), ...le(central.length, 4), ...le(local.length, 4), 0, 0];
  return new Uint8Array([...local, ...central, ...end]);
}

interface Hit {
  /** The drum's place in the kit below: 0 snare, 1 closed hi-hat, 2 kick, 3 cowbell. */
  art: number;
  ghost?: boolean;
  accent?: boolean;
  tied?: boolean;
}
/** A beat: a value from the score's rhythms, and the drums struck on it (none is a rest). */
interface Beat {
  rhythm: 'Quarter' | 'Eighth' | '16th' | '32nd' | '64th';
  hits?: Hit[];
  grace?: boolean;
}
interface Bar {
  time?: string;
  voices: Beat[][];
  section?: string;
  repeat?: { start?: boolean; end?: boolean; count?: number };
  endings?: string;
  jump?: boolean;
  /** A bar written as a simile mark (%), with nothing in it. */
  simile?: 'Simple' | 'FirstOfDouble' | 'SecondOfDouble';
}

/** A .gp file with one guitar track (empty) and one drum track holding these bars. */
function gp(bars: Bar[], { title = 'Test song', tempo = '100 2', pickup = false } = {}): Uint8Array {
  const rhythms = ['Quarter', 'Eighth', '16th', '32nd', '64th'];
  const notes: string[] = [];
  const beats: string[] = [];
  const voices: string[] = [];
  const barEls: string[] = [];
  const masters: string[] = [];
  bars.forEach((bar, b) => {
    const voiceIds = bar.voices.map((vb) => {
      const beatIds = vb.map((beat) => {
        const noteIds = (beat.hits ?? []).map((h) => {
          notes.push(
            `<Note id="${notes.length}">${h.tied ? '<Tie origin="false" destination="true"/>' : ''}${h.ghost ? '<AntiAccent>normal</AntiAccent>' : ''}${h.accent ? '<Accent>8</Accent>' : ''}<InstrumentArticulation>${h.art}</InstrumentArticulation></Note>`,
          );
          return notes.length - 1;
        });
        beats.push(`<Beat id="${beats.length}">${beat.grace ? '<GraceNotes>BeforeBeat</GraceNotes>' : ''}<Rhythm ref="${rhythms.indexOf(beat.rhythm)}"/>${noteIds.length ? `<Notes>${noteIds.join(' ')}</Notes>` : ''}</Beat>`);
        return beats.length - 1;
      });
      voices.push(`<Voice id="${voices.length}"><Beats>${beatIds.join(' ')}</Beats></Voice>`);
      return voices.length - 1;
    });
    barEls.push(`<Bar id="${2 * b}"><Voices>-1 -1 -1 -1</Voices></Bar>`, `<Bar id="${2 * b + 1}">${bar.simile ? `<SimileMark>${bar.simile}</SimileMark>` : ''}<Voices>${[...voiceIds, -1, -1, -1].slice(0, 4).join(' ')}</Voices></Bar>`);
    const r = bar.repeat;
    masters.push(
      `<MasterBar><Time>${bar.time ?? '4/4'}</Time>${r ? `<Repeat start="${!!r.start}" end="${!!r.end}" count="${r.count ?? 0}"/>` : ''}${bar.endings ? `<AlternateEndings>${bar.endings}</AlternateEndings>` : ''}<Bars>${2 * b} ${2 * b + 1}</Bars>${bar.section ? `<Section><Letter><![CDATA[A]]></Letter><Text><![CDATA[${bar.section}]]></Text></Section>` : ''}${bar.jump ? '<Directions><Jump>DaCapoAlFine</Jump></Directions>' : ''}</MasterBar>`,
    );
  });
  const art = (name: string, midi: number) => `<Articulation><Name>${name}</Name><OutputMidiNumber>${midi}</OutputMidiNumber></Articulation>`;
  const kit = `<InstrumentSet><Name>Drums</Name><Type>drumKit</Type><Elements>
    <Element><Name>Snare</Name><Articulations>${art('Snare (hit)', 38)}</Articulations></Element>
    <Element><Name>Charley</Name><Articulations>${art('Hi-Hat (closed)', 42)}</Articulations></Element>
    <Element><Name>Kick Drum</Name><Articulations>${art('Kick (hit)', 36)}</Articulations></Element>
    <Element><Name>Cowbell Medium</Name><Articulations>${art('Cowbell medium (hit)', 56)}</Articulations></Element>
  </Elements></InstrumentSet>`;
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<GPIF><GPVersion>8</GPVersion><Score><Title><![CDATA[${title}]]></Title></Score>
<MasterTrack>${pickup ? '<Anacrusis/>' : ''}<Tracks>0 1</Tracks><Automations><Automation><Type>Tempo</Type><Bar>0</Bar><Position>0</Position><Value>${tempo}</Value></Automation></Automations></MasterTrack>
<Tracks><Track id="0"><Name>Guitar &amp; amp</Name><InstrumentSet><Type>electricGuitar</Type></InstrumentSet></Track><Track id="1"><Name>Drums</Name>${kit}<MidiConnection><PrimaryChannel>9</PrimaryChannel></MidiConnection></Track></Tracks>
<MasterBars>${masters.join('')}</MasterBars><Bars>${barEls.join('')}</Bars><Voices>${voices.join('')}</Voices><Beats>${beats.join('')}</Beats><Notes>${notes.join('')}</Notes>
<Rhythms>${rhythms.map((v, i) => `<Rhythm id="${i}"><NoteValue>${v}</NoteValue></Rhythm>`).join('')}</Rhythms></GPIF>`;
  return zip({ VERSION: '7.0', 'Content/score.gpif': xml });
}

const eighths = (first: Hit[] = [], rest: Hit[] = []): Beat[] => Array.from({ length: 8 }, (_, i) => ({ rhythm: 'Eighth', hits: [{ art: 1 }, ...(i ? rest : first)] }));
/** Hi-hat eighths over kick on 1 and 3, snare on 2 and 4, as hands and feet in two voices. */
const rock: Bar = {
  voices: [
    eighths(),
    [
      { rhythm: 'Quarter', hits: [{ art: 2 }] },
      { rhythm: 'Quarter', hits: [{ art: 0 }] },
      { rhythm: 'Quarter', hits: [{ art: 2 }] },
      { rhythm: 'Quarter', hits: [{ art: 0 }] },
    ],
  ],
};

const name = (a: number, b: number) => `Bars ${a}-${b}`;

async function convert(bytes: Uint8Array) {
  const r = await gpToSong(bytes, 'file', name);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.problem));
  if (!r.ok) throw new Error();
  const parsed = parseSong(r.text);
  assert.ok(parsed.ok);
  if (!parsed.ok) throw new Error();
  return { ...r, song: parsed.song };
}

test('a drum part written and saved in Guitar Pro 8 reads as it was written', async () => {
  // Written for these tests in Guitar Pro 8: a pickup; a groove with a ghost note and an accent; a flam and a drag; every
  // pad; a repeat with two endings; and a bar at a new tempo with 32nds and a cowbell, which has no pad.
  const r = await gpToSong(new Uint8Array(readFileSync(new URL('./fixtures/guitar-pro-8-drums.gp', import.meta.url))), 'file', name);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.problem));
  if (!r.ok) return;
  assert.deepEqual(r.warnings, [{ code: 'dropped', count: 1, notes: [56], names: ['Cowbell Medium'] }]);
  const groove = { hihat: 'xxxxxxxx', kick: 'xx', snare: '-x-x' };
  const fill = { hihat: 'xxxxxx--', kick: 'xx' };
  assert.deepEqual(JSON.parse(r.text).sections.flatMap((s: { bars: unknown[] }) => s.bars), [
    { snare: 'xx', time: '1/4' },
    groove,
    { ...groove, snare: '----x--g----X---' },
    { ...groove, snare: '-f-d' },
    { crash: 'x', kick: 'x', ride: '-xx-----', openhat: '---x----', pedal: '-x', tom1: '-----x--', tom2: '---x', floor: '-------x' },
    // Bar 5, then the first ending, bar 5 again and the second ending: the repeat is played out.
    groove,
    { ...fill, snare: '--x---xx' },
    groove,
    { ...fill, snare: '----x-------xxxx' },
    { ...fill, snare: '--------x---------------xxxxxxxx', bpm: 140 },
  ]);
});

test('zip and XML: a deflated file comes out whole, with CDATA, entities and attributes', async () => {
  const bytes = zip({ 'a.txt': 'first', 'Content/score.gpif': '<r a="1 &amp; 2"><b><![CDATA[x < y]]></b><!-- note --><c/>&lt;ok&gt;</r>' });
  const xml = parseXml(new TextDecoder().decode((await unzip(bytes, 'Content/score.gpif'))!));
  assert.equal(xml.attrs.a, '1 & 2');
  assert.equal(xml.children[0]!.text, 'x < y');
  assert.equal(xml.children[1]!.name, 'c');
  assert.equal(xml.text, '<ok>');
  assert.equal(await unzip(bytes, 'missing'), null);
  // A file that unpacks to more than the limit is refused rather than read to the end.
  const big = zip({ 'Content/score.gpif': ' '.repeat(5000) });
  await assert.rejects(unzip(big, 'Content/score.gpif', 1000), /too large/);
  assert.equal((await unzip(big, 'Content/score.gpif', 10_000))!.length, 5000);
});

test('a drum track becomes a song: its sounds by their General MIDI notes, the title and tempo from the score', async () => {
  const r = await convert(gp([rock, rock], { title: 'Hotel test', tempo: '60 3' }));
  assert.equal(r.title, 'Hotel test');
  // 60 dotted quarters a minute is 90 quarters.
  assert.equal(quarterBpm(r.song), 90);
  assert.deepEqual(r.warnings, []);
  const bar = JSON.parse(r.text).sections[0];
  assert.equal(bar.repeat, 2);
  assert.deepEqual(bar.bars[0], { hihat: 'xxxxxxxx', kick: 'xx', snare: '-x-x' });
});

test('ghost notes, accents and grace notes are read as written, and tied notes are not struck again', async () => {
  const bar: Bar = {
    voices: [
      [
        { rhythm: 'Quarter', hits: [{ art: 0, accent: true }] },
        { rhythm: 'Eighth', grace: true, hits: [{ art: 0 }] },
        { rhythm: 'Quarter', hits: [{ art: 0 }] },
        { rhythm: 'Quarter', hits: [{ art: 0, ghost: true }] },
        { rhythm: 'Quarter', hits: [{ art: 0, tied: true }, { art: 2 }] },
      ],
    ],
  };
  const r = await convert(gp([bar]));
  assert.deepEqual(JSON.parse(r.text).sections[0].bars[0], { snare: 'Xfg-', kick: '---x' });
});

test('a 32nd-note roll is written as 32nds, and one too fast to write is one stroke a step, not a run of flams', async () => {
  const rest: Beat[] = [{ rhythm: 'Quarter' }, { rhythm: 'Quarter' }, { rhythm: 'Quarter' }];
  const roll = (rhythm: Beat['rhythm'], n: number): Beat[] => Array.from({ length: n }, () => ({ rhythm, hits: [{ art: 0 }] }));
  const thirtySeconds = await convert(gp([{ voices: [[...roll('32nd', 8), ...rest]] }]));
  assert.deepEqual(JSON.parse(thirtySeconds.text).sections[0].bars[0], { snare: `${'x'.repeat(8)}${'-'.repeat(24)}` });
  assert.deepEqual(thirtySeconds.warnings, []);
  const sixtyFourths = await convert(gp([{ voices: [[...roll('64th', 16), ...rest]] }]));
  // Each stroke goes to the nearest sixteenth, so the last 64th, closer to beat 2 than to the last sixteenth of beat 1, lands on 2.
  assert.deepEqual(JSON.parse(sixtyFourths.text).sections[0].bars[0], { snare: 'xxxxx-----------' }, 'sixteenths, as the finest grid a loose bar is put on');
  assert.deepEqual(sixtyFourths.warnings, [{ code: 'rough', bars: 1 }]);
});

test('a bar written as a simile mark plays the bar, or the two bars, before it', async () => {
  const one = (art: number): Bar => ({ voices: [[{ rhythm: 'Quarter', hits: [{ art }] }, { rhythm: 'Quarter' }, { rhythm: 'Quarter' }, { rhythm: 'Quarter' }]] });
  const bars: Bar[] = [one(2), { voices: [], simile: 'Simple' }, one(0), one(1), { voices: [], simile: 'FirstOfDouble' }, { voices: [], simile: 'SecondOfDouble' }];
  const r = await convert(gp(bars));
  assert.deepEqual(playOrder(r.song).map((p) => p.bar.notes[0]!.inst), ['kick', 'kick', 'snare', 'hihat', 'snare', 'hihat']);
});

test('a score that starts on a pickup has a short first bar, and the bars after it start on the beat', async () => {
  const r = await convert(gp([{ voices: [[{ rhythm: 'Eighth', hits: [{ art: 0 }] }, { rhythm: 'Eighth', hits: [{ art: 0 }] }]] }, rock], { pickup: true }));
  const bars = JSON.parse(r.text).sections.flatMap((s: { bars: unknown[] }) => s.bars);
  assert.deepEqual(bars, [{ snare: 'xx', time: '1/4' }, { hihat: 'xxxxxxxx', kick: 'xx', snare: '-x-x' }]);
});

test('repeats and alternate endings are played out, and a section is named where it is first reached', async () => {
  const tagged = (art: number): Bar => ({ voices: [[{ rhythm: 'Quarter', hits: [{ art }] }, { rhythm: 'Quarter' }, { rhythm: 'Quarter' }, { rhythm: 'Quarter' }]] });
  const bars: Bar[] = [
    { ...tagged(2), section: 'Verse', repeat: { start: true } },
    { ...tagged(0), endings: '1', repeat: { end: true, count: 2 } },
    { ...tagged(1), endings: '2' },
    { ...tagged(2), section: 'Out' },
  ];
  const r = await convert(gp(bars));
  assert.deepEqual(playOrder(r.song).map((p) => p.bar.notes[0]!.inst), ['kick', 'snare', 'kick', 'hihat', 'kick']);
  assert.deepEqual(JSON.parse(r.text).sections.map((s: { name: string }) => s.name), ['Verse', 'Out']);
});

test('repeats and alternate endings are played in the order Guitar Pro plays them', () => {
  // Written as in alphaTab's own playback tests, which follow Guitar Pro: "ro" opens a repeat, "rc N" closes it to be
  // played N times, "ae 1 3" is an alternate ending for passes 1 and 3, and "." is a plain bar.
  const marks = (score: string): RepeatMarks[] =>
    score.split('|').map((bar) => {
      const end = /rc (\d+)/.exec(bar);
      const endings = /ae ([\d ]+)/.exec(bar);
      return { start: bar.includes('ro'), end: end ? Number(end[1]) : 0, endings: endings ? endings[1]!.trim().split(/\s+/).map(Number) : [] };
    });
  const cases: [string, string, number[]][] = [
    ['a repeat', 'ro | rc 2 | .', [0, 1, 0, 1, 2]],
    ['played four times', 'ro | rc 4 | .', [0, 1, 0, 1, 0, 1, 0, 1, 2]],
    ['no start mark: from the first bar', '. | rc 2', [0, 1, 0, 1]],
    ['an end on the first bar', 'rc 2 | .', [0, 0, 1]],
    ['a start with no end', 'ro | . | .', [0, 1, 2]],
    ['a start with no end, then a repeat', 'ro | . | ro | rc 2 | .', [0, 1, 2, 3, 2, 3, 4]],
    ['two endings', 'ro | ae 1 rc 2 | ae 2 | .', [0, 1, 0, 2, 3]],
    ['an ending of two bars', 'ro | ae 1 | ae 1 rc 2 | ae 2 | .', [0, 1, 2, 0, 3, 4]],
    ['a second ending of two bars', 'ro | ae 1 rc 2 | ae 2 | ae 2 rc 2 | .', [0, 1, 0, 2, 3, 4]],
    ['the sign on every ending', 'ro | ae 1 rc 3 | ae 2 rc 3 | ae 3 rc 3 | .', [0, 1, 0, 2, 0, 3, 4]],
    ['the sign only on the last ending', 'ro | ae 1 | ae 2 | ae 3 rc 3 | .', [0, 1, 0, 2, 0, 3, 4]],
    ['one ending for two passes', 'ro | ae 1 2 rc 3 | ae 3 | .', [0, 1, 0, 1, 0, 2, 3]],
    ['endings with no start mark', '. | ae 1 rc 2 | ae 2 | .', [0, 1, 0, 2, 3]],
    ['endings with no end mark', 'ro | ae 1 | ae 2 | .', [0, 1, 2, 3]],
    ['endings at the end of the score', 'ro | ae 1 rc 2 | ae 2', [0, 1, 0, 2]],
    ['a closing in an ending, then a second repeat', 'ro | ae 1 | ae 2 rc 2 | ro | ae 1 | ae 2 3 4 rc 4 | .', [0, 1, 0, 2, 3, 4, 3, 5, 3, 5, 3, 5, 6]],
    // Once a repeat has closed, the bars after it stay in it: a second end goes round the whole stretch again.
    ['two ends', '. | ro | rc 2 | . | . | rc 2 | . | ro | rc 2 | . | .', [0, 1, 2, 1, 2, 3, 4, 5, 1, 2, 1, 2, 3, 4, 5, 6, 7, 8, 7, 8, 9, 10]],
    ['nested repeats', 'ro | ro | rc 2 | . | rc 2 | . | ro | ro | rc 2 | . | rc 2', [0, 1, 2, 1, 2, 3, 4, 0, 1, 2, 1, 2, 3, 4, 5, 6, 7, 8, 7, 8, 9, 10, 6, 7, 8, 7, 8, 9, 10]],
    // The review's case: endings, then a repeat with no start of its own, stays in the first repeat, whose passes are done.
    ['endings, then an end with no start', '. | ro | ae 1 rc 2 | ae 2 | . | rc 2', [0, 1, 2, 1, 3, 4, 5]],
  ];
  for (const [what, score, order] of cases) assert.deepEqual(playedOrder(marks(score)), order, what);
});

test('sounds with no pad are left out by name, and jumps that are not followed are said', async () => {
  const bar: Bar = { voices: [[{ rhythm: 'Quarter', hits: [{ art: 3 }, { art: 2 }] }, { rhythm: 'Quarter', hits: [{ art: 3 }] }, { rhythm: 'Quarter' }, { rhythm: 'Quarter' }]], jump: true };
  const r = await convert(gp([bar]));
  assert.deepEqual(r.warnings, [{ code: 'dropped', count: 2, notes: [56], names: ['Cowbell Medium'] }, { code: 'jumps' }]);
});

test('files that are not .gp scores, older Guitar Pro files and scores with no drums are refused', async () => {
  assert.deepEqual(await gpToSong(new TextEncoder().encode('MThd'), 'x', name), { ok: false, problem: { code: 'not-gp' } });
  assert.deepEqual(await gpToSong(zip({ 'other.txt': 'hi' }), 'x', name), { ok: false, problem: { code: 'not-gp' } });
  assert.deepEqual(await gpToSong(new TextEncoder().encode('BCFZ....'), 'x', name), { ok: false, problem: { code: 'old-gp' } });
  assert.deepEqual(await gpToSong(new TextEncoder().encode('\x18FICHIER GUITAR PRO v5.00'), 'x', name), { ok: false, problem: { code: 'old-gp' } });
  const cowbell: Bar = { voices: [[{ rhythm: 'Quarter', hits: [{ art: 3 }] }]] };
  assert.deepEqual(await gpToSong(gp([cowbell]), 'x', name), { ok: false, problem: { code: 'no-drums' } });
});
