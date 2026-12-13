# Song file format

The Songs page plays songs you bring yourself, as a small JSON file. Press **Copy a template** on that page for a song you can edit, or start from the example below.

Only import files you have the right to use. touchdrummer does not provide songs.

## A whole song

```json
{
  "format": "touchdrummer-song",
  "version": 1,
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
| `version` | Always `1`. |
| `title` | The name shown in your list, up to 80 characters. |
| `bpm` | Tempo from 30 to 240. See [Tempo](#tempo-and-time-signatures). |
| `time` | Time signature. Optional, `"4/4"` if left out. |
| `sections` | The parts of the song, in playing order (up to 32). |

A section has a `name`, an optional `repeat` (1 to 32, how many times in a row it is played), an optional `time`, and `bars`, the bars written out once.

A song can have up to 128 bars written out and 512 bars when the repeats are counted. The file may be at most 60 KB, and you can keep up to 30 songs.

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
| 12 | an eighth-note triplet |

The steps have to divide the bar evenly. Different pads in the same bar can have different numbers of steps, so a kick can be written in 4 steps over hi-hats in 16: `"kick": "x-x-"`, `"hihat": "xxxxxxxxxxxxxxxx"`.

A flam or a drag replaces a hi-hat, open hi-hat or ride on the same step, because that hand has left the cymbal.

Every bar must be playable by two hands and two feet. A bar the app can't play, such as three tom hits on one step, is refused with a message saying which bar.

### Several bars in one string

Put `|` between bars to write more than one bar at once. Every pad in that bar object must have the same number of bars:

```json
{ "hihat": "xxxxxxxx|xxxxxxxx", "snare": "--x---x-|--x---xx", "kick": "x---x---|x-x-x---" }
```

## Tempo and time signatures

`time` can be `4/4`, `3/4`, `6/8`, `12/8`, `5/8`, `7/8` and so on: a top number from 1 to 16 over a 4 or an 8. A section can have its own `time`, and so can a single bar, for the odd bar:

```json
{ "hihat": "x-x", "kick": "x--", "time": "3/8" }
```

`bpm` counts the note on the bottom of the song's signature: quarter notes in 4/4 and 3/4, **eighth notes** in 6/8. Chart tempo marks such as "♪ = 142" go in as `142`. You can change the tempo on the page without editing the file.

A step is an equal share of the bar, so in 6/8:

| Steps | Each step is |
| --- | --- |
| 6 | an eighth note |
| 12 | a sixteenth note |
| 18 | a sixteenth triplet |

In 6/8 and other compound signatures the staff beams the eighths in threes. Odd signatures such as 5/8 and 7/8 group them as twos with a three at the end.

## If a file is refused

The page lists every problem it found and where, for example `sections[1].bars[0] (Verse): "cowbell" is not a pad`. Fix those and import again.

Songs stay on your device. If you are signed in they are saved with your account like your progress, and removed with it when you delete the account. Playing a song never changes which skills you have mastered, but the time you spend counts toward your daily goal and streak.
