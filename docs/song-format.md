# Song file format

The Songs page plays songs you bring yourself, as a small JSON file. Start from the example below, or import a MIDI or Guitar Pro file and export the song it makes.

Only import files you have the right to use. touchdrummer does not provide songs.

## A whole song

```json
{
  "format": "touchdrummer-song",
  "version": 2,
  "title": "My groove",
  "bpm": 90,
  "time": "4/4",
  "sections": [
    {
      "name": "Verse",
      "repeat": 2,
      "bars": [
        { "hihat": "xxxxxxxx", "snare": "--x---x-", "kick": "x---x---" }
      ]
    },
    {
      "name": "Fill",
      "bars": [
        { "hihat": "xxxx----", "snare": "--x-xxxx", "kick": "x-------" }
      ]
    }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `format` | Always `"touchdrummer-song"`. |
| `version` | `2`. Files written as `1` still open, but only version 2 can give a section or a bar its own tempo. |
| `title` | The name shown in your list, up to 80 characters. |
| `bpm` | Tempo, counted in the note on the bottom of the signature. Sections and bars can have their own. See [Tempo](#tempo-and-time-signatures). |
| `time` | Time signature. Optional, `"4/4"` if left out. |
| `sections` | The parts of the song, in playing order (up to 32). |

A section has a `name`, an optional `repeat` (1 to 32, how many times in a row it is played), an optional `time`, an optional `bpm`, and `bars`, the bars written out once.

A song can have up to 1,000 bars written out and 2,000 bars when the repeats are counted. The file may be at most 150 KB. You can keep up to 30 songs, and together they can take up to 600 KB, so a few long songs fit where many short ones would.

## Writing a bar

A bar is an object with one text string per pad. Each string is cut into equal steps across the bar, one character per step.

| Character | Stroke |
| --- | --- |
| `x` | a hit |
| `X` | an accent |
| `g` | a ghost note (quiet) |
| `f` | a flam (a quiet grace note just before the hit) |
| `d` | a drag (two quiet grace notes before the hit) |
| `-` | nothing |

Spaces inside a string are ignored, so you can group the steps: `"x-x- x-x- x-x- x-x-"`.

The pads are `hihat`, `openhat`, `crash`, `ride`, `snare`, `tom1` (high tom), `tom2` (mid tom), `floor` (floor tom), `kick` and `pedal` (the hi-hat foot). Leave out the pads a bar doesn't use. Every bar needs at least one.

How many steps a string has decides what each step is worth. In 4/4:

| Steps | Each step is |
| --- | --- |
| 4 | a quarter note |
| 8 | an eighth note |
| 16 | a sixteenth note |
| 32 | a 32nd note |
| 12 | an eighth-note triplet |
| 24 | a sixteenth-note triplet |

The steps have to divide the bar evenly. Different pads in the same bar can have different numbers of steps, so a kick can be written in 4 steps over hi-hats in 16: `"kick": "x-x-"`, `"hihat": "xxxxxxxxxxxxxxxx"`.

A flam or a drag replaces a hi-hat, open hi-hat or ride on the same step, because that hand has left the cymbal.

A bar that two hands and two feet can't play, such as three tom hits on one step or three kicks in a row, still opens. The page says which bars they are, and in those bars the strokes no one could reach count only if you play them: missing them is not a mistake. Cymbals give way first, then the pad with the fewest strokes in the bar.

### Several bars in one string

Put `|` between bars to write more than one bar at once. Every pad in that bar object must have the same number of bars:

```json
{ "hihat": "xxxxxxxx|xxxxxxxx", "snare": "--x---x-|--x---xx", "kick": "x---x---|x-x-x---" }
```

## Tempo and time signatures

`time` can be `4/4`, `3/4`, `6/8`, `12/8`, `7/8`, `2/2`, `3/2`, `7/16` and so on: a top number from 1 to 32 over a 1, 2, 4, 8, 16 or 32. A bar can be at most 32 quarter notes long, so `32/4` and `16/2` fit but `17/2` and `9/1` do not. A section can have its own `time`, and so can a single bar, for the odd bar:

```json
{ "hihat": "x-x", "kick": "x--", "time": "3/8" }
```

`bpm` counts the note on the bottom of the song's signature: quarter notes in 4/4 and 3/4, **eighth notes** in 6/8, **half notes** in 2/2, **sixteenths** in 7/16 and **32nds** in 7/32. Chart tempo marks such as "♪ = 142" go in as `142`.

A tempo can be from 30 to 240 of that note, or from 30 to 240 quarter notes a minute, whichever reaches further:

| Signature | `bpm` from | to |
| --- | --- | --- |
| x/4 | 30 | 240 |
| x/8 | 30 | 480 |
| x/16 | 30 | 960 |
| x/2 | 15 | 240 |
| x/1 | 7.5 | 240 |
| x/32 | 30 | 1,920 |

A section or a single bar can set its own `bpm` for a part at another tempo, counted in its own signature. It holds for that section or bar only; the next section goes back to the song's `bpm` unless it sets one too:

```json
{ "name": "Interlude", "time": "4/4", "bpm": 60, "bars": [{ "ride": "xxxx", "kick": "x---" }] }
```

The tempo on the page is a percentage of what the file says, so every tempo in the song speeds up or slows down together.

A step is an equal share of the bar, so in 6/8:

| Steps | Each step is |
| --- | --- |
| 6 | an eighth note |
| 12 | a sixteenth note |
| 18 | a sixteenth triplet |
| 24 | a 32nd note |

In 6/8 and other compound signatures the staff beams the eighths in threes. Odd signatures such as 5/8 and 7/8 group them as twos with a three at the end. Sixteenths over 16 and 32nds over 32 group the same way, so 7/16 is 2+2+3 and 12/16 is four groups of three. Signatures over 2 or 1 are beamed a quarter note at a time.

The click follows the signature: every beat over 4 or 8, every half note over 2 or 1, and the start of each group over 16 or 32, so 7/16 clicks three times a bar.

## From a MIDI file

**Import a song** on the Songs page, or dropping the file onto your song list, turns a Standard MIDI File (`.mid`) into a song in this format. Export it afterwards to fix anything by hand.

- The drums are read from channel 10 as General MIDI notes (kick 35–36, snare 37–40, hi-hat 42, open hi-hat 46, foot 44, toms 41–50, crash 49/52/55/57, ride 51/53/59). If nothing is on channel 10, every channel is read. Sounds with no pad here, such as a cowbell, are left out and listed.
- The file's time signatures cut it into bars, and each bar keeps its signature as the file writes it, 2/2 and 7/16 included. Signatures over 32 can't be written.
- Each bar goes on the coarsest grid that holds its strokes, so a slightly loose performance still lands on its eighths or sixteenths, and written 32nds and sixteenth triplets stay as they are. A bar that fits no grid at all is put on sixteenths. Two strokes on one step of the snare or a tom make a flam, three make a drag. A stroke much softer than that pad usually is becomes a ghost note, and one much harder an accent.
- The tempo map is kept: a bar whose tempo differs from the song's gets its own `bpm`.
- Markers in the file name the sections. Without them, a run of one bar played again and again becomes one section with a `repeat`. Bars of silence before the drums come in are left out.

## From a Guitar Pro file

**Import a song** also reads the drum track of a `.gp` file, the format Guitar Pro 7 and 8 save. Older files (`.gpx`, `.gp5` and before) can't be read: save them as `.gp`, or export them as MIDI.

- Each drum sound is read by the General MIDI note the file gives it, so it lands on the same pads as a MIDI file's would. Sounds with no pad here, such as a cowbell or a shaker, are left out and named.
- The notes are put where the score writes them, so nothing has to be guessed from timing or loudness. Ghost notes and accents are kept as marked, and a grace note before a snare or tom hit makes a flam, two a drag.
- The song's title, its sections and its tempo changes come from the score. Repeats, alternate endings and bars written as a simile mark (%) are played out, and a pickup becomes a short first bar. Jumps such as D.S. al Coda are not followed: the bars play in the order they are written.
- Strokes finer than a 32nd note, such as 64th notes or 32nd-note triplets, move to the nearest sixteenth.

## Setlists

A setlist plays songs back to back. Each song starts with a count-in bar at its own tempo. The tempo setting scales every song in the list. Click a song to start from it. At the end you see how each song went. Setlists are saved with your songs and follow your account when you are signed in.

## If a file is refused

The page lists every problem it found and where, for example `sections[1].bars[0] (Verse): "cowbell" is not a pad`. Fix those and import again.

Songs stay on your device. If you are signed in they are saved with your account like your progress, and removed with it when you delete the account. Playing a song never changes which skills you have mastered, but the time you spend counts toward your daily goal and streak.
