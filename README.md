# touchdrummer

Adaptive drum practice for MIDI e-kits, in the browser. A click at the tempo you set, a count-in bar,
and every stroke graded against the click. Skills unlock one by one as you master them.

**Live at [touchdrummer.com](https://touchdrummer.com)**, hosted on Cloudflare Pages. Nothing to install; the
steps below are for running your own copy while you work on the code.

## Run it

You need Node 22.18 or newer.

```sh
npm install
npm run dev        # then open the printed http://localhost:5173 address
```

Use **Chrome, Edge or Firefox** on a computer (Safari and iOS browsers have no Web MIDI). Plug the kit in by
USB and allow MIDI access. The first time, a 20-click timing check measures the delay of your setup; you can
skip it. With no kit connected, the keyboard plays the drums and the note bar shows the keys.

## How it works

- **Lessons** are 8 bars by default (8, 12 or 16 in Settings). Each lesson starts with a count-in bar.
- **A lesson plays straight through.** A bar with a missed note or an extra hit is marked and the lesson
  carries on; replay the lesson to try again. Extra hits show as red crosses. The hi-hat foot is only
  counted in bars that write it, so you can keep time with it.
- **Accuracy** is the share of strokes within the timing tolerance of the click (±50 ms at 100 BPM by default).
  The tolerance follows the length of the beat: ±62 ms at 80 BPM, ±33 ms at 150 BPM, never below ±20 ms or above ±100 ms.
  Ghost notes and accents also have to be at the right strength. It is the lesson's score.
- **You set the tempo.** Nothing changes it. Everyone starts with closed hi-hat, kick and snare.
- **Mastery** is measured per skill and per tempo with three numbers:
  - *timing*: how early or late the skill sits against the rest of the groove (so a setup delay cancels
    out), under a quarter of the tolerance (12.5 ms at ±50, which is 100 BPM by default);
  - *steadiness*: how much its strokes scatter, under half the tolerance (25 ms);
  - *mistakes*: the share of its beats with a missed stroke or a ghost note or accent at the wrong strength,
    under 10%. Counting beats rather than bars keeps one slip from writing off a whole bar of a busy skill.

  Each lesson moves the numbers a tenth of the way toward what you played (so a lesson fades over about ten),
  a full step for a skill in four or more bars and less for fewer, and a skill is judged only once it has been in 16 bars. A skill that is mastered
  keeps it until a number goes 1.5 times over its limit, so one rough lesson doesn't undo it. The tolerance
  setting is the one control for how hard this is. A steady player masters a focus skill in about four
  lessons.
- **Unlocking:** when every open skill is mastered, the next one opens, and it stays open even if an
  earlier one slips. Mastering at a faster tempo counts at slower ones. Up to 10% faster, mastered skills
  stay open and start from their old numbers at half weight; beyond that, the later skills close until
  they are earned at the new tempo. When all 24 are mastered, the results offer +5 BPM.
- **Focus:** every lesson is built around one skill: an open one that hasn't been in enough bars to judge
  comes first, then the one furthest from mastery. The focus is in the first bar and never missing from two
  bars in a row, so at least half the lesson; the other bars lean on weak skills, with mastered ones still
  coming up now and then. A skill that is new, with fewer than 16 bars played, is eased in: it gets about a
  third of the lesson (3 or 4 bars of 8) and the rest are built only from skills you have mastered, so it is
  the only hard thing in the lesson.
- **Skill tiles:** hover a skill on the practice page for its timing, steadiness and mistakes, a chart of
  recent lessons and what stands between it and mastery. Locked skills can be opened by hand from there or
  from the Stats page.
- **Streak:** lessons in a row without a bar with a mistake.
- **Bars:** hand-written grooves come first, and bars are generated only to fill gaps and aim at weak
  skills. Generated bars follow limb rules so they can be played.
- **Crash hits:** mostly on 1 with the kick, sometimes elsewhere with the kick or on 2 and 4 with the snare,
  and now and then with nothing under it. While the skill is new, every crash comes with the kick.
- **Daily goal:** every second played today adds up toward a goal you set (10 minutes by default).
- **Practice calendar:** on the Stats page, one square per day, darker the closer you came to the goal. The
  minutes of every day are kept for good, and so is the lesson count, though the lesson list keeps only the latest 300.
- **Rudiments:** all 40 PAS International Drum Rudiments, each as one bar looped until you stop. The 15 a kit
  player learns first are listed up front and the rest of the sheet is folded away below; on the buzz roll only
  the strokes are judged, since a buzz has no set number of bounces. Each hand gets its own pad, dealt at random from snare and toms without crossing the arms, so the
  sticking is graded too: a stroke with the wrong hand lands on the wrong pad, and a flam's grace note comes
  from the other pad. Under the staff: clean bars, evenness and each hand's timing over the last 8 bars. The tempo can
  be changed while it plays, and the fastest tempo played cleanly (4 clean bars in a row) is kept per rudiment.
  It never changes skill progress, but the time counts toward the daily goal.
- **Saved strokes:** each of those lessons also keeps every stroke as played (how early or late, how hard, and
  any extra hits), so the way skills are judged can be tuned on real playing. With them go why each bar was
  chosen, what the lesson was built around, whether it was a replay, the grading settings and the build.
  They are kept in the browser's IndexedDB, apart from the rest of the save, and an export carries them inside
  their lessons.

The 24 skills, in order: hi-hat 8ths, kick 1 & 3, snare 2 & 4 (open from the start) · kick on the "&" ·
crash hits · snare on the "&" · hi-hat 16ths · kick on "e"/"a" · snare 16ths · half-time · high tom · mid tom · floor
tom · one-beat fills · open hi-hat · ride · long fills · ghost notes · accents · hi-hat
foot · kick doubles · triplets · shuffle · grace notes (flams and drags). Everything can be played on a standard kit with one bass pedal.

## Controls

The drums are the controls. Between lessons: **snare** replays the lesson, **kick** starts the next one and
**high tom** lets you listen to it first (all three can be changed in Settings). On the keyboard (no kit) the
keys of those pads do the same: F, Space and A. Enter also starts a lesson and Esc stops one.

The keyboard sits on the home row, with kick on Space:

| A | S | D | F | G | H, J | K | L | ; |
|---|---|---|---|---|------|---|---|---|
| high tom | mid tom | floor tom | snare | hi-hat foot | hi-hat | open hi-hat | ride | crash |

With a kit connected, click its name under the logo to change to the keyboard, and again to change back. With several kits, pick
one, or all of them, under Settings → Kit and timing.

Hold Shift for an accent or Alt for a ghost note. To change keys, use Settings → Advanced → Keyboard keys.

The bar being played flashes on every click, brighter on the first beat, for when the click is hard to hear
over the drums. The timing check flashes too.

The note bar under the lesson is the drum notation key: each piece of the kit at its place on a five-line
staff, lighting up when you hit it.

The buttons under the logo switch between light and dark mode, enter fullscreen and change the language.
The app is in English, Chinese, Hindi, Spanish, Arabic, French, Bengali, Portuguese, Russian, Urdu, German
and Serbian; it starts in your browser's language when it has it. Corrections from native speakers are
welcome: each language is one file in `src/i18n`.

To look around with some progress already made, import `demo-data.json` under Settings → Your data. It
replaces your own progress, so export that first.

## Limits

- The app has a single ride pad, so the ride bell and the ride bow count as the same stroke, even if your kit
  sends the bell as a separate note. MIDI also can't tell which hand struck a pad.
- Open versus closed hi-hat relies on the module sending different notes. If yours doesn't, turn on "same
  pad" under Advanced.
- A flam or drag is graded as extra strokes about 35 ms apart, so keep the double-trigger filter low
  (default 15 ms).
- Everything is in 4/4. Progress lives in this browser's local storage; export it from Settings to back it up.

## Development

```sh
npm test           # unit tests: bar tagging, generation, grading, lesson flow and unlock rules
npm run build      # type check and production build into dist/
npm run e2e        # drives the built app in Google Chrome with a simulated kit (about 5 minutes)
```

`src/core` is plain TypeScript with no browser dependencies. `src/audio` holds the synth and the lesson
runner (click, clock and per-bar grading), `src/input` MIDI and keyboard, `src/ui` the Preact interface and
`src/i18n` the translations.

## License

MIT. See [LICENSE](LICENSE).

## The API

`server/` is a Cloudflare Worker (Hono) with a D1 database, serving `touchdrummer.com/api/*` for optional Google
sign-in and sync. The app works fully without it, and a device that never signs in never contacts it.

- `GET /api/health`
- Sign-in: `POST /api/auth/google`, `GET /api/me`, `POST /api/auth/logout`, `DELETE /api/account`
- Usage: `POST /api/event` adds to anonymous daily totals (opens, lessons and seconds, skills mastered, and the
  server's own sign-in and delete counts). Only a fixed list of names and details is accepted, nothing identifies a
  person, and the app sends nothing when the browser says Do Not Track. `npm run stats` (in `server/`) prints them from the live database.
- Sync: `GET /api/data` and `PUT /api/data`, one JSON document per person with a version, so a device that is
  behind is refused (409) instead of overwriting a newer save. Stroke recordings and kit settings are never sent.

```sh
cd server
npm install
npx wrangler d1 migrations apply touchdrummer --local   # once
npm run dev                                             # http://localhost:8787/api/health
npm test
```

Deploying: `npx wrangler d1 migrations apply touchdrummer --remote`, then `npm run deploy`. The Google client id
(public) is `GOOGLE_CLIENT_ID` in `server/wrangler.toml` and in `src/account.ts`.
