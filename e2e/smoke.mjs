// Drives the built app in Chrome with a simulated MIDI kit.
// Needs Google Chrome installed. Run `npm run build` first.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { PPQ } from '../src/core/music.ts';

const SHOTS = new URL('./shots/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });

const server = await preview({ preview: { port: 4317, strictPort: false }, logLevel: 'silent' });
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required'] });

/** Stands in for the hardware, and notes when the count-in starts on the audio clock. */
function fakeKit() {
  const input = { id: 'kit-1', name: 'Test Kit', state: 'connected', onmidimessage: null };
  navigator.requestMIDIAccess = async () => ({ inputs: new Map([[input.id, input]]), onstatechange: null });
  const start = AudioScheduledSourceNode.prototype.start;
  AudioScheduledSourceNode.prototype.start = function (when, ...rest) {
    if (window.__waiting && this instanceof OscillatorNode) {
      window.__waiting = false;
      window.__first = { when, ctx: this.context };
    }
    return start.call(this, when, ...rest);
  };
  window.__send = (note, velocity, timeStamp) => input.onmidimessage?.({ data: [0x99, note, velocity], timeStamp });
}
const noKit = () => {
  navigator.requestMIDIAccess = async () => ({ inputs: new Map(), onstatechange: null });
};

const PAD = { kick: 36, snare: 38, hihat: 42, openhat: 46, pedal: 44, tom1: 48, tom2: 45, floor: 43, crash: 49, ride: 51 };
const errors = [];
const step = (name) => console.log(`✓ ${name}`);
/** Loading a save doesn't write it back; flipping the theme twice does. */
const persist = async (page) => {
  const toggle = page.locator('.tools button.tool').first();
  await toggle.click();
  await toggle.click();
};
// Settings are saved a moment after the last change, so give a pending save time to land.
const saved = async (page) => {
  await page.waitForTimeout(400);
  return page.evaluate(() => JSON.parse(localStorage.getItem('touch-drummer')));
};

/** The stroke recordings, as [lesson time, recording] pairs. */
const recordings = async (page) => {
  await page.waitForTimeout(400);
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('touch-drummer-recordings');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('takes');
          const keys = tx.objectStore('takes').getAllKeys();
          const values = tx.objectStore('takes').getAll();
          tx.oncomplete = () => resolve(keys.result.map((key, i) => [key, values.result[i]]));
        };
      }),
  );
};

/** Every anonymous count the app sent, from any page. Each page also keeps its own list, as `page.counted`. */
const counted = [];
async function newPage(options = {}, init = fakeKit) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
  await context.addInitScript(init);
  const mine = [];
  await context.route('**/api/event', (route) => {
    const events = JSON.parse(route.request().postData()).events;
    counted.push(...events);
    mine.push(...events);
    return route.fulfill({ status: 204 });
  });
  const page = await context.newPage();
  page.counted = mine;
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()));
  page.on('dialog', (d) => d.accept());
  return page;
}

const hitPad = (page, name) => page.evaluate(([, note]) => window.__send(note, 90, performance.now()), [name, PAD[name]]);
const readPlan = (page) =>
  page.locator('[data-testid="plan"] li').evaluateAll((items) =>
    items.map((li) => [...li.querySelectorAll('span')].map((s) => ({ tick: +s.dataset.tick, inst: s.dataset.inst, dyn: s.dataset.dyn, grace: +s.dataset.grace }))),
  );
const setTempo = async (page, bpm) => {
  const input = page.getByLabel('Tempo in beats per minute');
  await input.fill(String(bpm));
  await input.press('Enter');
  await page.waitForFunction((v) => JSON.parse(localStorage.getItem('touch-drummer')).progress.tempo === v, bpm);
  assert.equal(await page.getByLabel('Tempo in beats per minute').inputValue(), String(bpm));
};

/**
 * Start a lesson with `start()`, then play it back by following the plan. `slots` lists which bar
 * is played in each bar-long slot (so a repeated bar appears twice), `skip` drops notes to make
 * mistakes ('first' drops a bar's first note, which every bar has), and `late` is how far behind the click the "kit" is.
 */
async function play(page, { start, bpm, slots, skip = {}, late = 0, shot, stray = false }) {
  await page.evaluate(() => (window.__waiting = true));
  await start();
  await page.waitForFunction(() => window.__first && !window.__waiting);
  const plan = await readPlan(page);
  const order = slots ? slots(plan.length) : plan.map((_, i) => i);
  const countIn = 4 * (60000 / bpm);
  // Read the output clock late in the count-in, and only once it agrees with the context's own clock. A new
  // page's audio device can take seconds to start, and until then the output timestamp is nonsense.
  await page.waitForFunction((lead) => {
    const { when, ctx } = window.__first;
    const stamp = ctx.getOutputTimestamp();
    const exact = stamp.performanceTime + (when - stamp.contextTime) * 1000;
    const rough = performance.now() + (when - ctx.currentTime + (ctx.outputLatency || 0)) * 1000;
    return ctx.currentTime >= when + lead && stamp.performanceTime > 0 && Math.abs(exact - rough) < 100;
  }, (2.5 * 60) / bpm);
  await page.evaluate(
    ({ plan, order, skip, late, bpm, PAD, stray, PPQ }) => {
      const { when, ctx } = window.__first;
      const stamp = ctx.getOutputTimestamp();
      const beat = 60000 / bpm;
      const origin = stamp.performanceTime + (when - stamp.contextTime) * 1000 + 4 * beat;
      order.forEach((bar, slot) => {
        for (const n of plan[bar]) {
          const s = skip[slot];
          if (s === 'first' ? n === plan[bar][0] : (s ?? []).includes(`${n.tick}:${n.inst}`)) continue;
          const velocity = n.dyn === 'ghost' ? 30 : n.dyn === 'accent' ? 115 : 80;
          const times = [];
          for (let g = n.grace; g >= 1; g--) times.push(-35 * g);
          times.push(0);
          for (const offset of times) {
            const due = origin + slot * 4 * beat + (n.tick / PPQ) * beat + offset + late;
            setTimeout(() => window.__send(PAD[n.inst], velocity, due), Math.max(0, due - performance.now()));
          }
        }
      });
      // A hit on a note with no pad, in the middle of the first bar.
      if (stray) setTimeout(() => window.__send(99, 90, origin + 2 * beat), Math.max(0, origin + 2 * beat - performance.now()));
      window.__first = null;
    },
    { plan, order, skip, late, bpm, PAD, stray, PPQ },
  );
  if (shot) {
    await page.waitForTimeout(countIn + 2.4 * 4 * (60000 / bpm));
    await page.screenshot({ path: SHOTS + shot });
  }
  await page.getByTestId('results').waitFor({ timeout: 120_000 });
  const text = (id) => page.getByTestId(id).textContent();
  return { plan, accuracy: parseInt(await text('accuracy'), 10), mistakes: Number(await text('mistakes')) };
}


/** The scenarios are independent, so they run side by side; each opens its own pages. */
const scenarios = [];
const scenario = (name, fn) => scenarios.push({ name, fn });
const JOBS = Number(process.env.E2E_JOBS) || 4;

// The first lesson, played from a kick hit, and everything that builds on the progress it leaves behind.
  scenario('lessons', async () => {
    // ---- First visit with a kit: one-time timing check, then practice -------------------------
    const page = await newPage();
    await page.goto(url);
    await page.getByRole('heading', { name: 'One quick timing check' }).waitFor();
    await page.screenshot({ path: SHOTS + '01-timing-check.png', fullPage: true });
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await page.getByTestId('staff').locator('svg').first().waitFor();
    await page.waitForTimeout(600);
    assert.equal((await saved(page)).settings.calibration, 'skipped');
    await page.screenshot({ path: SHOTS + '02-ready.png', fullPage: true });
    assert.deepEqual([...new Set((await readPlan(page)).flat().map((n) => n.inst))].sort(), ['hihat', 'kick', 'snare']);
    step('first visit: timing check can be skipped, and the first lesson uses only hi-hat, kick and snare');

    await setTempo(page, 220);
    assert.equal((await saved(page)).progress.tempo, 220);
    await page.evaluate(() => window.__send(99, 90, performance.now()));
    assert.match(await page.getByTestId('unmapped').textContent(), /99/, 'a hit on an unassigned note is reported');
    await page.evaluate(() => window.__send(99, 90, performance.now()));
    assert.equal(await page.getByTestId('unmapped').count(), 1, 'once for each note');
    // Dragging a slider saves once it settles, not on every move.
    await page.goto(url + '#settings');
    const writes = await page.evaluate(async () => {
      let n = 0;
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (...args) {
        if (args[0] === 'touch-drummer') n++;
        return original.apply(this, args);
      };
      const slider = document.querySelector('input[type=range]');
      const was = slider.value;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      for (const v of [slider.min, slider.max, slider.min, was]) {
        set.call(slider, v);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await new Promise((done) => setTimeout(done, 700));
      Storage.prototype.setItem = original;
      return n;
    });
    assert.equal(writes, 1, 'four slider moves, one save');
    await page.goto(url + '#practice');
    await page.getByTestId('staff').locator('svg').first().waitFor();

    // ---- Lesson 1: start with the kick pad, play it cleanly ---------------------------------
    const one = await play(page, { start: () => hitPad(page, 'kick'), bpm: 220, shot: '03-playing.png', stray: true });
    assert.equal(one.plan.length, 8);
    assert.equal(one.accuracy, 100);
    assert.equal(await page.getByTestId('unmapped').count(), 1, 'the notice stays for a hit during the lesson, which is not graded');
    assert.equal(one.mistakes, 0);
    await page.screenshot({ path: SHOTS + '04-results.png', fullPage: true });
    const afterOne = await saved(page);
    assert.equal(afterOne.progress.history.length, 1);
    assert.equal(afterOne.progress.tempo, 220, 'the tempo is only ever set by the player');
    const [record] = afterOne.progress.history;
    assert.deepEqual([record.replay, record.input, record.open], [false, 'kit', ['hat8', 'kick13', 'snare24']]);
    assert.ok(record.focus && record.version && Math.abs(record.grading.toleranceMs - 5000 / 220) < 0.01, JSON.stringify(record.grading));
    assert.equal(record.take, undefined, 'the recordings are kept apart from the save');
    const [[at, { take, raw }], ...others] = await recordings(page);
    assert.deepEqual([at, take.length, others.length], [record.at, 8, 0]);
    assert.ok(raw.length >= 8 && raw.every((h) => h.length >= 4 && typeof h[0] === 'number'), 'every hit was kept as it arrived');
    assert.ok(raw.some((h) => h[1] === 99 && h[2] === null), 'including the one on the unassigned note');
    assert.ok(take.every((bar) => bar.source && bar.why && bar.target && bar.strokes.every((s) => s[3] !== null)), 'every stroke was recorded as played');
    step(`lesson 1 played from a kick hit: 8 bars, ${one.accuracy}% accurate`);
    {
      const seen = (event) => page.counted.filter((c) => c.event === event);
      assert.ok(seen('app_open').some((c) => c.detail === 'en'), 'opening the app is counted, under its language');
      const finished = seen('lesson_finished');
      assert.equal(finished.length >= 1, true, 'a finished lesson is counted');
      assert.equal(finished[0].detail, 'kit');
      assert.ok(finished[0].value > 0 && Number.isInteger(finished[0].value), 'with the seconds it took');
      assert.match(seen('lesson_accuracy')[0].detail, /^(0-49|50-69|70-89|90-100)$/);
      assert.match(seen('lesson_tempo')[0].detail, /^(<70|70-99|100-129|130\+)$/);
      for (const c of counted) assert.deepEqual(Object.keys(c).filter((k) => !['event', 'detail', 'value'].includes(k)), [], 'nothing but a name, a detail and a number is sent');
    }
    step('opening the app and finishing a lesson are counted anonymously');

    // The recordings go into an export, and come back from an import.
    await page.goto(url + '#settings');
    await page.getByText('Your data').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export' }).click()]);
    const file = await download.path();
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).progress.history[0].take.length, 8, 'the export has the recordings in their lessons');
    assert.ok(Array.isArray(JSON.parse(readFileSync(file, 'utf8')).songs) && Array.isArray(JSON.parse(readFileSync(file, 'utf8')).setlists), 'and the songs and setlists');
    await page.getByRole('button', { name: 'Reset progress' }).click();
    assert.deepEqual(await recordings(page), [], 'resetting clears them');
    await page.locator('input[type=file]').setInputFiles(file);
    assert.deepEqual((await recordings(page)).map(([key, value]) => [key, value.take.length, value.raw.length > 0]), [[record.at, 8, true]], 'importing brings them back');
    assert.equal((await saved(page)).progress.history[0].take, undefined);
    step('recordings are kept apart from the save, exported with it and restored by an import');

    await page.goto(url + '#practice');
    await page.getByTestId('staff').locator('svg').first().waitFor();

    // ---- Lesson 2: kick = next lesson; a missed note marks the bar and the lesson goes on ----
    await page.waitForTimeout(1700);
    const planBefore = JSON.stringify(one.plan);
    const two = await play(page, {
      start: () => hitPad(page, 'kick'),
      bpm: 220,
      skip: { 2: 'first' },
    });
    assert.equal(two.mistakes, 1, 'one bar had a mistake');
    assert.equal(two.plan.length, 8, 'no bar was added or repeated');
    assert.ok(two.accuracy < 100 && two.accuracy > 90, `accuracy ${two.accuracy}`);
    assert.notEqual(JSON.stringify(two.plan), planBefore, 'next lesson is a new lesson');
    step(`kick = next lesson; a missed note marked the bar and the lesson carried on (${two.accuracy}% accurate)`);

    // ---- Lesson 3: snare = replay the same lesson; by now the first skills have enough bars ----
    await page.waitForTimeout(1700);
    const three = await play(page, { start: () => hitPad(page, 'snare'), bpm: 220 });
    assert.equal(JSON.stringify(three.plan), JSON.stringify(two.plan), 'replay plays the same bars');
    assert.equal(three.mistakes, 0);
    assert.equal(await page.getByTestId('streak').textContent(), '1', 'lesson 2 had a mistake, lesson 3 did not');
    assert.equal(await page.getByTestId('streak-news').count(), 0, 'a streak of one is not news');
    await page.screenshot({ path: SHOTS + '05-unlocked.png', fullPage: true });
    const opened = await page.evaluate(() => JSON.parse(localStorage.getItem('touch-drummer')).progress.opened);
    assert.equal(opened['kick-and'], 220, 'mastering the first three opened kick on the "&"');
    assert.deepEqual((await saved(page)).progress.history.map((h) => h.replay), [false, false, true]);
    step('snare = replay; once the first skills were mastered the next one opened');

    // ---- Stats: element map, manual lock, per-tempo accuracy --------------------------------
    await page.getByRole('link', { name: 'Stats' }).click();
    await page.getByRole('heading', { name: 'Skills at 220 BPM' }).waitFor();
    const element = (name) => page.locator('.element', { hasText: name });
    assert.match(await element('Kick on the "&"').textContent(), /Unlocked/);
    assert.match(await element('Hi-hat 8ths').textContent(), /Mastered/);
    assert.match(await element('Crash hits').textContent(), /Locked/);
    await element('Ride').click();
    assert.match(await element('Ride').textContent(), /Unlocked · manual/);
    await element('Ride').click();
    assert.match(await element('Ride').textContent(), /Locked/);
    await page.screenshot({ path: SHOTS + '06-stats.png', fullPage: true });
    step('stats show the element map; elements can be unlocked by hand and are marked manual');

    // ---- Raising the tempo locks elements again, and the old numbers stay -------------------
    await page.getByRole('link', { name: 'Practice' }).click();
    await setTempo(page, 240);
    await page.getByRole('link', { name: 'Stats' }).click();
    await page.getByRole('combobox', { name: 'Tempo' }).selectOption('240');
    await page.getByRole('heading', { name: 'Skills at 240 BPM' }).waitFor();
    assert.match(await element('Kick on the "&"').textContent(), /Locked/);
    assert.match(await element('Hi-hat 8ths').textContent(), /Unlocked/);
    await page.getByRole('combobox', { name: 'Tempo' }).selectOption('220');
    assert.match(await element('Hi-hat 8ths').textContent(), /Mastered/);
    assert.match(await page.locator('table').first().textContent(), /Hi-hat 8ths/);
    step('at 240 BPM mastered skills stay open but are judged afresh, the rest lock again, and 220 is kept');

    // ---- Daily goal ----------------------------------------------------------------------
    await page.getByRole('link', { name: 'Settings' }).click();
    const seconds = Object.values((await saved(page)).progress.days).reduce((a, b) => a + b, 0);
    // Three graded lessons of 8 bars at 220 BPM.
    assert.ok(seconds >= 3 * 8 * ((4 * 60) / 220), `only ${seconds} s counted`);
    await page.getByRole('link', { name: 'Practice' }).click();
    assert.ok((await page.locator('.daily .meter i').getAttribute('style')).includes('width'));
    step(`daily goal counted ${Math.round(seconds)} s of playing`);

  });

  scenario('privacy signals', async () => {
    // A browser that says Do Not Track is not counted at all.
    {
      const dnt = await newPage({}, noKit);
      await dnt.addInitScript(() => Object.defineProperty(navigator, 'doNotTrack', { value: '1' }));
      await dnt.goto(url + '#practice');
      await dnt.getByRole('button', { name: 'Start' }).waitFor();
      await dnt.waitForTimeout(500);
      assert.equal(dnt.counted.length, 0, 'Do Not Track sends nothing');
      const gpc = await newPage({}, noKit);
      await gpc.addInitScript(() => Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }));
      await gpc.goto(url + '#practice');
      await gpc.getByRole('button', { name: 'Start' }).waitFor();
      await gpc.waitForTimeout(500);
      assert.equal(gpc.counted.length, 0, 'Global Privacy Control sends nothing');
      await dnt.context().close();
      await gpc.context().close();
    }
    step('Do Not Track and Global Privacy Control are respected');


  });

  scenario('older recordings moved out of the save', async () => {
    // A save from before they were kept apart is moved over.
    const moved = await newPage();
    await moved.goto(url);
    await moved.evaluate(() =>
      localStorage.setItem('touch-drummer', JSON.stringify({ version: 3, progress: { history: [{ at: 5, bpm: 80, bars: 8, failed: 0, accuracy: 1, seconds: 30, elements: {}, take: [{ strokes: [] }] }] } })),
    );
    await moved.reload();
    await moved.getByTestId('device').waitFor();
    assert.equal((await saved(moved)).progress.history[0].take, undefined, 'taken out of the save');
    assert.deepEqual((await recordings(moved)).map(([key]) => key), [5], 'and put with the other recordings');
    step('an older save has its recordings moved out of the way');

  });

  scenario('a recording that cannot be stored apart', async () => {
    // A recording that can't be put away stays with its lesson, and a browser that never answers doesn't stop the app.
    const failing = await newPage();
    await failing.context().addInitScript(() => {
      IDBObjectStore.prototype.put = () => {
        throw new DOMException('full', 'QuotaExceededError');
      };
    });
    await failing.goto(url);
    await failing.getByRole('button', { name: 'Skip for now' }).click();
    await failing.getByTestId('staff').locator('svg').first().waitFor();
    await setTempo(failing, 220);
    await play(failing, { start: () => hitPad(failing, 'kick'), bpm: 220 });
    const kept = (await saved(failing)).progress.history[0];
    assert.ok(kept.take.length === 8 && kept.raw.length >= 8, 'the lesson kept its recording when it could not be stored apart');
    errors.splice(0, errors.length, ...errors.filter((e) => !e.startsWith('Could not use the stroke recordings.')));
    step('a recording that cannot be stored apart stays with its lesson');

  });

  scenario('an IndexedDB that never answers', async () => {
    const stuck = await newPage();
    await stuck.context().addInitScript(() => {
      indexedDB.open = () => ({});
    });
    await stuck.goto(url);
    await stuck.getByRole('button', { name: 'Skip for now' }).waitFor({ timeout: 15_000 });
    errors.splice(0, errors.length, ...errors.filter((e) => !e.startsWith('Stroke recordings will stay')));
    step('an IndexedDB that never answers does not keep the app from starting');
  });

  scenario('timing check against a late kit', async () => {
    // ---- Timing check against a kit that is 40 ms behind ------------------------------------
    const cal = await newPage();
    await cal.goto(url);
    await cal.getByRole('button', { name: 'Start the timing check' }).waitFor();
    await cal.evaluate(() => (window.__waiting = true));
    await cal.getByRole('button', { name: 'Start the timing check' }).click();
    await cal.waitForFunction(() => window.__first && !window.__waiting);
    await cal.waitForTimeout(1200);
    await cal.evaluate(() => {
      const { when, ctx } = window.__first;
      const stamp = ctx.getOutputTimestamp();
      const beat = 60000 / 90;
      const origin = stamp.performanceTime + (when - stamp.contextTime) * 1000 + 4 * beat;
      for (let i = 0; i < 20; i++) {
        const due = origin + i * beat + 40;
        setTimeout(() => window.__send(38, 80, due), due - performance.now());
      }
    });
    const use = cal.getByRole('button', { name: /^Use -?\d+ ms$/ });
    await use.waitFor({ timeout: 40_000 });
    const measured = Number((await use.textContent()).match(/-?\d+/)[0]);
    assert.ok(Math.abs(measured - 40) <= 10, `measured ${measured}`);
    await use.click();
    await cal.getByTestId('staff').locator('svg').first().waitFor();
    assert.equal((await saved(cal)).settings.calibration, 'done');
    step(`timing check measured ${measured} ms for a 40 ms delay, and then the lesson appears`);
  });

  scenario('the measured delay is allowed for when grading', async () => {
    // A save that already has the timing check done, with the delay the check above measures.
    const cal = await newPage();
    await cal.goto(url);
    await cal.evaluate(() => localStorage.setItem('touch-drummer', JSON.stringify({ version: 3, settings: { calibration: 'done', latencyMs: 40 } })));
    await cal.reload();
    await cal.getByTestId('staff').locator('svg').first().waitFor();
    await setTempo(cal, 220);
    const compensated = await play(cal, { start: () => hitPad(cal, 'kick'), bpm: 220, late: 40 });
    assert.equal(compensated.accuracy, 100);
    step('the measured delay is allowed for when grading');
  });

  scenario('listening is not graded', async () => {
    const page = await newPage();
    await page.goto(url);
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await page.getByTestId('staff').locator('svg').first().waitFor();
    await setTempo(page, 220);
    // ---- Listen: high tom plays the lesson without grading it -------------------------------
    await hitPad(page, 'tom1');
    await page.locator('body[data-playing]').waitFor();
    await page.locator('body[data-playing]').waitFor({ state: 'detached', timeout: 60_000 });
    assert.equal((await saved(page)).progress.history.length, 0, 'listening is not recorded');
    step('high tom = listen, and listening is not graded');
  });

  scenario('Enter starts a lesson', async () => {
    const page = await newPage();
    await page.goto(url);
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await page.getByTestId('staff').locator('svg').first().waitFor();
    await setTempo(page, 220);
    await page.getByTestId('staff').locator('svg').first().waitFor();
    const enter = await play(page, {
      start: async () => {
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.press('Enter');
      },
      bpm: 220,
      skip: { 1: 'first' },
    });
    assert.equal(enter.mistakes, 1);
    assert.match(await page.getByTestId('results').textContent(), /8\s*bars at 220 BPM/);
    step('Enter started the lesson; a bar with a mistake was marked and the lesson stayed 8 bars');
  });

  scenario('keyboard play and key mapping', async () => {
    // ---- No kit: the keyboard plays the drums -------------------------------------------------
    const keys = await newPage({}, noKit);
    await keys.goto(url);
    await keys.getByTestId('staff').locator('svg').first().waitFor();
    assert.equal(await keys.getByRole('heading', { name: 'One quick timing check' }).count(), 0, 'no timing check without a kit');
    await keys.getByTestId('notebar').getByText('Space').first().waitFor();
    await keys.keyboard.press('F');
    await keys.waitForTimeout(40);
    await keys.keyboard.press('Space');
    await keys.locator('body[data-playing]').waitFor();
    await keys.screenshot({ path: SHOTS + '08-keyboard-countin.png', fullPage: true });
    await keys.keyboard.press('Escape');
    await keys.locator('body[data-playing]').waitFor({ state: 'detached' });
    await keys.screenshot({ path: SHOTS + '09-keyboard.png', fullPage: true });
    step('without a kit the note bar shows the keys, and the keyboard starts and stops lessons');

    // ---- Keys can be remapped -----------------------------------------------------------------
    await keys.getByRole('link', { name: 'Settings' }).click();
    await keys.getByText('Keyboard keys').click();
    const kickRow = keys.getByTestId('keys').getByRole('row', { name: /Kick/ });
    // F moves from snare to kick, and Space, which would also click a button, can be learned.
    for (const [row, key] of [[kickRow, 'f'], [keys.getByTestId('keys').getByRole('row', { name: /Snare/ }), 'Space']]) {
      await row.getByRole('button', { name: 'Learn' }).click();
      await keys.keyboard.press(key);
    }
    assert.equal((await saved(keys)).keyMap.KeyF, 'kick');
    assert.equal((await saved(keys)).keyMap.Space, 'snare');
    await kickRow.getByRole('button', { name: 'Learn' }).waitFor();
    await keys.reload();
    assert.equal((await saved(keys)).keyMap.KeyF, 'kick');
    step('keyboard keys can be remapped, and the choice is kept');

  });

  scenario('switching kits', async () => {
    // ---- Switching between two kits and the keyboard ------------------------------------------
    const multi = await newPage({}, () => {
      const kits = ['A', 'B'].map((n) => ({ id: n, name: `Kit ${n}`, state: 'connected', onmidimessage: null }));
      navigator.requestMIDIAccess = async () => ({ inputs: new Map(kits.map((k) => [k.id, k])), onstatechange: null });
      window.__from = (i) => kits[i].onmidimessage?.({ data: [0x99, 49, 90], timeStamp: performance.now() });
    });
    await multi.goto(`${url}#settings`);
    const device = multi.getByTestId('device');
      const pick = (id) => multi.locator('label.field', { hasText: 'Listen to' }).locator('select').selectOption(id);
    const monitor = async () => multi.getByTestId('monitor').textContent();
    await multi.getByText('Pad mapping').click();
    await device.getByText('Kit A +1').waitFor();
    await pick('B');
    await multi.evaluate(() => window.__from(0));
    assert.match(await monitor(), /Hit a pad/, 'the kit not chosen is ignored');
    await multi.evaluate(() => window.__from(1));
    await multi.getByText(/Last hit: Crash · note 49/).waitFor();
    await device.click();
    // The clicked choice keeps focus; the keys must play all the same.
    await multi.keyboard.press('f');
    await multi.getByText(/Last hit: Snare \(keyboard\)/).waitFor();
    await multi.evaluate(() => window.__from(1));
    await multi.waitForTimeout(100);
    assert.match(await monitor(), /\(keyboard\)/, 'kits are ignored while the keyboard is chosen');
    await device.click();
    assert.equal((await saved(multi)).settings.midiInput, 'B', 'switching back returns to the kit chosen before');
    await multi.evaluate(() => window.__from(1));
    await multi.getByText(/note 49/).waitFor();
    await multi.screenshot({ path: SHOTS + '13-devices-narrow.png' });
    await multi.setViewportSize({ width: 1600, height: 900 });
    await multi.screenshot({ path: SHOTS + '14-devices-wide.png' });
    step('the switcher picks one kit, all kits or the keyboard');

  });

  scenario('first-version save', async () => {
    // ---- Data saved by the first version still opens -----------------------------------------
    const old = await newPage({}, () => {
      navigator.requestMIDIAccess = async () => ({ inputs: new Map(), onstatechange: null });
      localStorage.setItem('touch-drummer', JSON.stringify({ version: 1, settings: { latencyMs: 55, calibrated: true }, noteMap: { 70: 'snare' }, progress: { history: [{ at: 1 }], skills: {} } }));
    });
    await old.goto(url);
    await old.getByTestId('staff').locator('svg').first().waitFor();
    await persist(old);
    assert.equal((await saved(old)).version, 3);
    await old.getByRole('link', { name: 'Settings' }).click();
    await old.getByText('✓ Corrected by').waitFor();
    assert.match(await old.locator('main').textContent(), /55 ms/);
    step('settings from the first version carry over; its progress is dropped');

  });

  scenario('second-version save', async () => {
    // ---- Data saved by the second version keeps everything but the old skill measures --------
    const v2 = await newPage({}, () => {
      navigator.requestMIDIAccess = async () => ({ inputs: new Map(), onstatechange: null });
      const history = [{ at: 1, bpm: 80, bars: 8, failed: 0, accuracy: 0.9, seconds: 30, elements: { hat8: { n: 30, ok: 27 } } }];
      const elements = { hat8: { 80: { recent: [{ n: 30, ok: 27, off: 60, m: 30 }], n: 30, ok: 27 } } };
      localStorage.setItem('touch-drummer', JSON.stringify({
        version: 2,
        settings: { latencyMs: 30, calibration: 'done', lessonsToMaster: 4, lessonBars: 12 },
        noteMap: { 70: 'snare' },
        progress: { tempo: 80, elements, overrides: { ride: 'unlocked' }, opened: { 'kick-and': 80 }, history },
      }));
    });
    await v2.goto(url);
    await v2.getByTestId('staff').locator('svg').first().waitFor();
    await persist(v2);
    const migrated = await saved(v2);
    assert.equal(migrated.version, 3);
    assert.deepEqual(migrated.progress.elements, {}, 'skill measures start fresh');
    assert.deepEqual(migrated.progress.opened, { 'kick-and': 80 });
    assert.deepEqual(migrated.progress.overrides, { ride: 'unlocked' });
    assert.equal(migrated.progress.history.length, 1);
    assert.equal(migrated.settings.lessonBars, 12);
    assert.equal(migrated.settings.latencyMs, 30);
    assert.equal('lessonsToMaster' in migrated.settings, false);
    assert.equal(migrated.noteMap[70], 'snare');
    step('a second-version save keeps settings, history and opened skills, and measures skills afresh');

  });

  scenario('every kind of bar', async () => {
    // ---- Every kind of bar can be drawn -----------------------------------------------------
    const all = await newPage({}, () => {
      const input = { id: 'kit-1', name: 'Test Kit', state: 'connected', onmidimessage: null };
      navigator.requestMIDIAccess = async () => ({ inputs: new Map([[input.id, input]]), onstatechange: null });
      window.__send = (note, velocity, timeStamp) => input.onmidimessage?.({ data: [0x99, note, velocity], timeStamp });
      const overrides = Object.fromEntries(['kick-and','crash1','snare-and','hat16','kick-ea','snare16','tom-high','tom-mid','tom-floor','fill-beat','fill-long','open','ride','ghost','accent','pedal','dkick','trip','shuffle','grace'].map((id) => [id, 'unlocked']));
      localStorage.setItem('touch-drummer', JSON.stringify({
        version: 2,
        settings: { calibration: 'skipped', lessonBars: 16 },
        noteMap: { 36: 'kick', 38: 'snare', 48: 'tom1' },
        progress: { tempo: 240, elements: {}, overrides, history: [] },
      }));
    });
    await all.goto(url);
    await all.getByTestId('staff').locator('svg').first().waitFor();
    {
      const plan = await readPlan(all);
      assert.equal(plan.length, 16);
      await hitPad(all, 'tom1');
      await all.locator('body[data-playing]').waitFor();
      for (const part of ['a', 'b']) {
        await all.waitForTimeout(4500);
        assert.equal(await all.getByTestId('staff').locator('.notice').count(), 0, 'the notation could not be drawn');
        await all.screenshot({ path: SHOTS + `12-all-elements-${part}.png` });
      }
      // The drawing is checked; no need to sit through the rest of the lesson.
      await all.keyboard.press('Escape');
      await all.locator('body[data-playing]').waitFor({ state: 'detached', timeout: 10_000 });
      const kinds = new Set(plan.flat().map((n) => `${n.inst}${n.grace ? '*' : ''}${n.dyn !== 'normal' ? n.dyn : ''}`));
      step(`16-bar lesson with every element open drew cleanly: ${[...kinds].join(' ')}`);
    }

  });

  scenario('dark theme', async () => {
    // ---- Dark theme and a narrow screen --------------------------------------------------------
    const dark = await newPage({ colorScheme: 'dark', viewport: { width: 390, height: 800 } }, noKit);
    await dark.goto(url);
    await dark.getByTestId('staff').locator('svg').first().waitFor();
    await dark.waitForTimeout(500);
    await dark.screenshot({ path: SHOTS + '10-dark-narrow.png', fullPage: true });
    assert.ok((await dark.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 1, 'the page scrolls sideways on a phone');
    assert.ok((await dark.getByTestId('staff').locator('svg').first().boundingBox()).width <= 390, 'the staff is wider than the screen');
    await dark.setViewportSize({ width: 1280, height: 900 });
    await dark.waitForTimeout(500);
    await dark.screenshot({ path: SHOTS + '11-dark.png', fullPage: true });
    step('dark theme renders');

  });

  scenario('no IndexedDB', async () => {
    // ---- Without IndexedDB the recordings stay in the save, and giving them up is announced --
    const fb = await newPage();
    await fb.context().addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true }));
    await fb.goto(url);
    await fb.getByRole('button', { name: 'Skip for now' }).click();
    await fb.getByTestId('staff').locator('svg').first().waitFor();
    await setTempo(fb, 220);
    await play(fb, { start: () => hitPad(fb, 'kick'), bpm: 220 });
    // When the browser has no room for the recordings they are given up, and the player is told.
    assert.ok((await saved(fb)).progress.history[0].take, 'without IndexedDB the recordings stay with the save');
    await fb.evaluate(() => {
      const original = Storage.prototype.setItem;
      window.__restoreStorage = () => (Storage.prototype.setItem = original);
      Storage.prototype.setItem = function (key, value) {
        if (String(value).includes('"strokes"')) throw new DOMException('full', 'QuotaExceededError');
        return original.call(this, key, value);
      };
    });
    await fb.goto(url + '#settings');
    await fb.evaluate(() => {
      const slider = document.querySelector('input[type=range]');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(slider, slider.value);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await fb.getByRole('alert').filter({ hasText: 'ran out of space' }).waitFor();
    const trimmed = await saved(fb);
    assert.equal(trimmed.progress.history[0].take, undefined, 'the recordings were given up');
    assert.equal(trimmed.progress.history.length, 1, 'but not the lesson');
    await fb.evaluate(() => window.__restoreStorage());
    // The app logs the refused save, as it should; that is not an error in this run.
    errors.splice(0, errors.length, ...errors.filter((e) => !e.startsWith('Could not save progress.')));
    step('without IndexedDB the recordings stay in the save, and running out of space is announced');

  });

  scenario('account menu', async () => {
    // ---- Optional sign-in -----------------------------------------------------------------------
    const acct = await newPage({}, noKit);
    const calls = [];
    let signedIn = false;
    await acct.route('**/api/**', (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      // The anonymous count is not an account request.
      if (path === '/api/event') return route.fulfill({ status: 204 });
      calls.push(`${req.method()} ${path}`);
      const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (path === '/api/me') return json(signedIn ? { signedIn: true, accountId: '10203', createdAt: 1 } : { signedIn: false });
      if (path === '/api/auth/google') return ((signedIn = true), json({ signedIn: true }));
      if (path === '/api/auth/logout') return ((signedIn = false), json({ signedIn: false }));
      if (path === '/api/account') return ((signedIn = false), json({ deleted: true }));
      if (path === '/api/data') return json(req.method() === 'GET' ? { version: 0, updatedAt: 1, data: null } : { version: 1 });
      return json({ error: 'not found' }, 404);
    });
    // Google's script stands in for itself: a button that hands over a token.
    let googleLoads = 0;
    await acct.route(/^https:\/\/accounts\.google\.com\/gsi\/client\b/, (route) => {
      googleLoads++;
      return route.fulfill({
        contentType: 'text/javascript',
        body: `window.google = { accounts: { id: {
          initialize(o) { window.__credential = o.callback; },
          renderButton(el) { el.innerHTML = '<button type="button" id="google-stub">Sign in with Google</button>'; el.firstChild.onclick = () => window.__credential({ credential: 'token' }); },
        } } };`,
      });
    });
    await acct.goto(url + '#practice');
    await acct.getByTestId('account-chip').waitFor();
    await acct.waitForTimeout(500);
    assert.equal(calls.length, 0, 'a device that never signed in makes no account or sync request');
    assert.equal(googleLoads, 0, 'and does not load Google until the menu is opened');
    await acct.getByTestId('account-chip').click();
    await acct.locator('#google-stub').waitFor();
    assert.equal(googleLoads, 1);
    assert.deepEqual(calls, [], 'opening the menu while signed out asks the server nothing');
    await acct.locator('#google-stub').click();
    await acct.getByText('Signed in with Google.').waitFor();
    await acct.getByText('Account ID: 10203').waitFor();
    assert.equal(await acct.evaluate(() => localStorage.getItem('touchdrummer-account')), '1');
    await acct.screenshot({ path: SHOTS + '15-account.png' });
    // The next visit asks the server who is signed in.
    await acct.reload();
    await acct.getByTestId('account-chip').click();
    await acct.getByText('Account ID: 10203').waitFor();
    await acct.getByRole('button', { name: 'Sign out' }).click();
    assert.equal(signedIn, false);
    await acct.locator('#google-stub').waitFor();
    await acct.locator('#google-stub').click();
    await persist(acct);
    await saved(acct);
    // Clicking elsewhere closed the menu, as it should.
    await acct.getByRole('dialog').waitFor({ state: 'detached' });
    await acct.getByTestId('account-chip').click();
    await acct.getByRole('button', { name: 'Delete account' }).click();
    await acct.getByText('Account deleted.').waitFor();
    assert.equal(await acct.evaluate(() => localStorage.getItem('touchdrummer-account')), null);
    assert.ok((await saved(acct)).progress, 'the data in the browser is kept');
    step('sign-in is optional and always at hand: nothing is asked of the server or Google until the menu is used, and sign out and delete work');

    // Offline, or on a dev server with no API: the section says so.
    const away = await newPage({}, noKit);
    await away.addInitScript(() => localStorage.setItem('touchdrummer-account', '1'));
    await away.route('**/api/me', (route) => route.abort());
    await away.goto(url + '#settings');
    await away.getByTestId('account-chip').click();
    await away.getByText('Sign-in is not available right now.').waitFor();
    step('with the server out of reach the account menu says sign-in is not available');

  });

  scenario('sync between devices', async () => {
    // ---- Sync between devices -------------------------------------------------------------------
    // One pretend server shared by several pages.
    const cloud = { version: 0, data: null, puts: [] };
    const online = async (page, init) => {
      await page.addInitScript((seed) => {
        localStorage.setItem('touchdrummer-account', '1');
        if (seed) localStorage.setItem('touch-drummer', JSON.stringify(seed));
      }, init);
      await page.route('**/api/**', (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
        const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (path === '/api/event') return route.fulfill({ status: 204 });
        if (path === '/api/me') return json({ signedIn: true, accountId: '10203', createdAt: 1 });
        if (path === '/api/data' && req.method() === 'GET') return json({ version: cloud.version, updatedAt: 1, data: cloud.data });
        if (path === '/api/data' && req.method() === 'PUT') {
          const body = JSON.parse(req.postData());
          cloud.puts.push(body);
          if (body.baseVersion !== cloud.version) return json({ error: 'behind', version: cloud.version }, 409);
          cloud.data = body.data;
          return json({ version: ++cloud.version });
        }
        return json({ error: 'not found' }, 404);
      });
    };
    const until = async (what, fn) => {
      for (let i = 0; i < 100; i++) {
        if (await fn()) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.fail(`timed out waiting for ${what}`);
    };
    const lessons = (n, at) => ({
      version: 3,
      settings: { toleranceMs: 70 },
      progress: { tempo: 90, lessons: n, days: { '2026-12-12': 60 }, history: [{ at, bpm: 80, bars: 8, failed: 0, accuracy: 1, seconds: 30, elements: {}, take: [{ source: 'x', strokes: [] }] }] },
    });

    // A device with progress signs in to an empty account: it is saved there, without recordings.
    const devA = await newPage({}, noKit);
    await online(devA, lessons(3, 5));
    await devA.goto(url + '#settings');
    await until('the first save', () => cloud.version === 1);
    assert.equal(cloud.puts[0].baseVersion, 0);
    assert.equal(cloud.data.progress.lessons, 3);
    assert.equal(cloud.data.progress.history[0].take, undefined, 'recordings stay on the device');
    assert.equal(cloud.data.settings.toleranceMs, 70);
    assert.equal(cloud.data.settings.midiInput, undefined, 'kit settings stay on the device');
    await devA.getByTestId('account-chip').click();
    await devA.getByText('Your progress is backed up and in step across your devices.').waitFor();
    const quiet = cloud.puts.length;
    await devA.waitForTimeout(1500);
    assert.equal(cloud.puts.length, quiet, 'nothing changed, so nothing more is sent');

    // A new device with nothing yet takes it without asking.
    const devB = await newPage({}, noKit);
    await online(devB, null);
    await devB.goto(url + '#settings');
    await until('the pull', async () => (await saved(devB))?.progress?.lessons === 3);
    assert.equal((await saved(devB)).settings.toleranceMs, 70);

    // The second device practises; the first picks it up on its next visit, since it changed nothing.
    await devB.evaluate(() => {
      const save = JSON.parse(localStorage.getItem('touch-drummer'));
      save.progress.lessons = 4;
      localStorage.setItem('touch-drummer', JSON.stringify(save));
    });
    await devB.reload();
    await until('the second device pushing', () => cloud.version === 2);
    await devA.reload();
    await until('the first device pulling', async () => (await saved(devA)).progress.lessons === 4);
    step('progress is saved to the account without recordings, and a device that changed nothing takes newer progress');

    // Two devices that both moved on: the person chooses, and nothing is replaced until they do.
    const devC = await newPage({}, noKit);
    await online(devC, lessons(9, 20));
    await devC.goto(url + '#settings');
    await devC.getByRole('alert').filter({ hasText: 'Choose which to keep' }).waitFor();
    assert.equal(cloud.version, 2, 'nothing was sent while the choice is open');
    assert.equal((await saved(devC)).progress.lessons, 9);
    await devC.screenshot({ path: SHOTS + '16-account-conflict.png' });
    await devC.getByRole('button', { name: "Keep the account's progress" }).click();
    await until('the account progress arriving', async () => (await saved(devC)).progress.lessons === 4);
    assert.equal(cloud.version, 2);

    const devD = await newPage({}, noKit);
    await online(devD, lessons(9, 20));
    await devD.goto(url + '#settings');
    await devD.getByRole('button', { name: "Keep this device's progress" }).click();
    await until('this device replacing the account', () => cloud.version === 3 && cloud.data.progress.lessons === 9);
    step('when both sides changed the person chooses, and either choice is applied');

    // Songs: bring one in, pick bars on the staff, listen to them, and have the song follow the account.
    const devE = await newPage({}, noKit);
    await online(devE, lessons(9, 20));
    await devE.goto(url + '#songs');
    const easy = {
      format: 'touchdrummer-song',
      version: 2,
      title: 'Easy 6/8',
      bpm: 120,
      time: '6/8',
      sections: [
        {
          name: 'Groove',
          repeat: 2,
          bars: [
            { hihat: 'x-xx-x', snare: '---x--', kick: 'x-----' },
            { hihat: 'x-xx-x', snare: '---x--', kick: 'x--x--' },
            { hihat: 'x-x', snare: '--x', kick: 'x--', time: '3/8' },
          ],
        },
      ],
    };
    await devE.locator('.song-drop input[type=file]').setInputFiles({ name: 'easy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(easy)) });
    await devE.locator('.bar-hit').nth(5).waitFor();
    assert.equal(await devE.locator('.bar-hit').count(), 6, 'two rounds of a three-bar part');
    await devE.locator('.bar-hit').nth(1).click();
    await devE.locator('.bar-hit').nth(2).click({ modifiers: ['Shift'] });
    assert.match(await devE.locator('.range-open').textContent(), /Bars 2–3/, 'a shift-click takes the bars in between');
    assert.match(await devE.locator('.song-tempo output > span:first-child').textContent(), /^120 BPM$/, 'the tempo reads in BPM');
    await devE.getByRole('button', { name: 'Faster' }).click();
    assert.match(await devE.locator('.song-tempo output > span:first-child').textContent(), /^126 BPM$/, 'and steps by a twentieth of the written tempo');
    await devE.getByRole('button', { name: /^Back to the written tempo/ }).click();
    assert.match(await devE.locator('.song-tempo output > span:first-child').textContent(), /^120 BPM$/, 'and goes back to it in one click');
    await devE.screenshot({ path: SHOTS + '17-songs.png' });
    await devE.getByRole('button', { name: 'Listen first' }).click();
    await devE.getByRole('button', { name: 'Stop (Esc)' }).waitFor();
    await devE.getByRole('button', { name: 'Stop (Esc)' }).waitFor({ state: 'hidden', timeout: 40000 });
    await until('the song being saved to the account', () => cloud.data?.songs?.length === 1);
    assert.equal(JSON.parse(cloud.data.songs[0].text).title, 'Easy 6/8');
    const devF = await newPage({}, noKit);
    await online(devF, null);
    await devF.goto(url + '#songs');
    await until('the song arriving on a new device', async () => JSON.parse((await devF.evaluate(() => localStorage.getItem('touchdrummer-songs'))) ?? '[]').length === 1);
    await devF.locator('.song-list').waitFor();
    await devF.getByRole('button', { name: /^More for / }).click();
    await devF.getByRole('menuitem', { name: 'Delete' }).click();
    await until('the deletion reaching the account', () => cloud.data?.songs === undefined);
    step('a song can be imported, bars picked and listened to, and it follows the account');

  });


// A rudiment looped on two pads: played cleanly it keeps its tempo as the best, and the flams' grace notes come from the other pad.
  // A first visit to Songs offers a demo groove: it plays without being saved, and Add to my songs keeps it.
  scenario('songs demo', async () => {
    const page = await newPage({}, noKit);
    await page.goto(url + '#songs');
    await page.getByRole('heading', { name: 'Bring a song to practise' }).waitFor();
    await page.getByRole('button', { name: 'Play the demo' }).click();
    await page.getByRole('heading', { name: 'Backbeat in four' }).waitFor();
    await page.getByRole('button', { name: 'Stop (Esc)' }).click();
    assert.equal(await page.evaluate(() => localStorage.getItem('touchdrummer-songs')), null, 'playing the demo saves nothing');
    await page.getByRole('button', { name: 'Add to my songs' }).click();
    await page.locator('#song-name').waitFor();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('touchdrummer-songs')));
    assert.equal(saved.length, 1);
    assert.equal(JSON.parse(saved[0].text).title, 'Backbeat in four');
    await page.locator('.back').first().click();
    await page.locator('.song-rack').getByText('Backbeat in four').waitFor();
    step('the demo groove plays without being saved, and Add to my songs puts it in the library');
  });

  scenario('rudiments', async () => {
    const page = await newPage();
    await page.goto(url);
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await page.goto(url + '#rudiments');
    await page.getByRole('button', { name: /Flam Tap$/ }).first().click();
    await page.getByRole('heading', { name: 'Flam Tap' }).waitFor();
    await page.getByTestId('staff').locator('svg').first().waitFor();
    const notes = await page.locator('[data-testid="plan"] li span').evaluateAll((spans) =>
      spans.map((s) => ({ tick: +s.dataset.tick, inst: s.dataset.inst, dyn: s.dataset.dyn, grace: +s.dataset.grace, graceInst: s.dataset.graceInst })),
    );
    assert.equal(notes.length, 16);
    assert.ok(notes.every((n) => (n.grace ? n.graceInst && n.graceInst !== n.inst : true)), 'every flam is graced from the other pad');
    const bpm = 70;
    const passes = 6;
    await page.evaluate(() => (window.__waiting = true));
    await page.getByRole('button', { name: 'Start' }).click();
    await page.waitForFunction(() => window.__first && !window.__waiting);
    await page.waitForFunction((lead) => {
      const { when, ctx } = window.__first;
      const stamp = ctx.getOutputTimestamp();
      const exact = stamp.performanceTime + (when - stamp.contextTime) * 1000;
      const rough = performance.now() + (when - ctx.currentTime + (ctx.outputLatency || 0)) * 1000;
      return ctx.currentTime >= when + lead && stamp.performanceTime > 0 && Math.abs(exact - rough) < 100;
    }, (2.5 * 60) / bpm);
    await page.evaluate(
      ({ notes, bpm, passes, PAD, PPQ }) => {
        const { when, ctx } = window.__first;
        const stamp = ctx.getOutputTimestamp();
        const beat = 60000 / bpm;
        const origin = stamp.performanceTime + (when - stamp.contextTime) * 1000 + 4 * beat;
        for (let pass = 0; pass < passes; pass++) {
          for (const n of notes) {
            const at = origin + pass * 4 * beat + (n.tick / PPQ) * beat;
            const hits = [...Array.from({ length: n.grace }, (_, g) => [n.graceInst, at - 35 * (n.grace - g), 40]), [n.inst, at, n.dyn === 'accent' ? 115 : 80]];
            for (const [inst, due, velocity] of hits) setTimeout(() => window.__send(PAD[inst], velocity, due), Math.max(0, due - performance.now()));
          }
        }
        window.__first = null;
      },
      { notes, bpm, passes, PAD, PPQ },
    );
    await page.getByText('New best: 70 BPM').waitFor({ timeout: 60_000 });
    await page.waitForTimeout(((passes - 4) * 4 * 60000) / bpm);
    await page.screenshot({ path: SHOTS + '30-rudiment.png', fullPage: true });
    assert.equal((await saved(page)).progress.rudiments['flam-tap'], 70);
    const clean = await page.locator('.rud-readout div').first().locator('dd').textContent();
    assert.match(clean, /^[56] \/ [56]$/);
    await page.getByRole('button', { name: 'Stop (Esc)' }).click();
    assert.ok(Object.values((await saved(page)).progress.days)[0] > 20, 'the time played counts towards the day');
    await page.getByRole('button', { name: /Flam Tap\s*70$/ }).waitFor();
    step('a rudiment loops on two pads, its flams graced from the other pad, and its clean tempo is kept');
  });


try {
  // The slowest scenario starts first, and the rest take whichever worker is free.
  const queue = [...scenarios];
  const failures = [];
  await Promise.all(
    Array.from({ length: JOBS }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const began = Date.now();
        try {
          await next.fn();
          console.log(`  (${next.name}: ${Math.round((Date.now() - began) / 1000)} s)`);
        } catch (error) {
          failures.push(`${next.name}: ${error.stack ?? error}`);
        }
      }
    }),
  );
  if (failures.length) throw new Error(failures.join("\n\n"));
  // The page whose server was out of reach had its requests refused on purpose, and the browser logs that, maybe late.
  errors.splice(0, errors.length, ...errors.filter((e) => !e.includes('net::ERR_FAILED')));
  assert.deepEqual(errors, [], 'browser console was not clean');
  step('no console errors');
} catch (error) {
  console.log(errors.join('\n'));
  throw error;
} finally {
  await browser.close();
  await server.close();
}
