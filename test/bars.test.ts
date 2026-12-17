import assert from 'node:assert/strict';
import { test } from 'node:test';
import { barElements, ELEMENTS, fillSkill, INITIAL_ELEMENTS, isPlayable, tagBar } from '../src/core/elements.ts';
import { generateBar, generateFill, planLesson } from '../src/core/generator.ts';
import { en } from '../src/i18n/en.ts';
import { MIN_BARS } from '../src/core/progress.ts';
import { parsePhrase, PHRASES } from '../src/core/library.ts';
import { BAR, type Bar, type Phrase, PPQ } from '../src/core/music.ts';

/** Places in a bar, written in twelfths of a quarter note below: 3 is a sixteenth, 12 a beat. */
const at = (twelfths: number) => (twelfths * PPQ) / 12;
import { spellBar } from '../src/core/notation.ts';
import { makeRng } from '../src/core/rng.ts';

const ALL = new Set(ELEMENTS.map((e) => e.id));
/** Everything up to and including an element, with the starting trio always open. */
const upTo = (id: string) =>
  new Set(ELEMENTS.slice(0, Math.max(INITIAL_ELEMENTS, ELEMENTS.findIndex((e) => e.id === id) + 1)).map((e) => e.id));

function check(bar: Bar, context: string) {
  assert.ok(isPlayable(bar), `${context}: not playable`);
  assert.ok(bar.notes.length > 0, `${context}: empty`);
  for (const n of bar.notes) {
    assert.ok(n.els.length > 0, `${context}: ${n.inst} at ${n.tick} has no element`);
    assert.ok(n.tick >= 0 && n.tick < BAR, `${context}: tick ${n.tick} outside the bar`);
  }
  assert.doesNotThrow(() => spellBar(bar.notes, 0), `${context}: cannot be written as notation`);
  const length = spellBar(bar.notes, 0).flatMap((g) => g.symbols).reduce((a, s) => a + s.length, 0);
  assert.equal(length, BAR, `${context}: bar does not add up`);
}

test('every skill has its name and tip in English, which the page needs to draw its tile', () => {
  for (const e of ELEMENTS) {
    assert.ok(e.name in en, `no English text for the name of ${e.id}: ${e.name}`);
    assert.ok(e.hint in en, `no English text for the tip of ${e.id}: ${e.hint}`);
  }
});

test('every curated phrase is tagged, playable and can be notated', () => {
  assert.ok(PHRASES.length >= 40);
  for (const phrase of PHRASES) phrase.forEach((bar, i) => check(bar, `${bar.source}[${i}]`));
});

test('every element has curated bars, and the first stage needs only the first three', () => {
  for (const e of ELEMENTS) {
    const count = PHRASES.filter((p) => p.some((b) => barElements(b).has(e.id))).length;
    assert.ok(count >= 1, `no curated bar for ${e.name}`);
  }
  const first = new Set(ELEMENTS.slice(0, INITIAL_ELEMENTS).map((e) => e.id));
  const basic = PHRASES.filter((p) => p.every((b) => [...barElements(b)].every((x) => first.has(x))));
  assert.ok(basic.length >= 3, `only ${basic.length} bars use just the starting elements`);
});

test('grooves filed under an element use it, and nothing that comes later', () => {
  const filed = PHRASES.filter((p) => p[0]!.source!.includes('+'));
  assert.ok(filed.length > 150);
  for (const phrase of filed) {
    const source = phrase[0]!.source!;
    const element = source.split('+')[0]!;
    const used = new Set(phrase.flatMap((b) => [...barElements(b)]));
    assert.ok(used.has(element), `${source} has no ${element}`);
    for (const el of used) assert.ok(upTo(element).has(el), `${source} uses ${el}`);
  }
});

test('hand-named bars use their skill, and nothing that comes later', () => {
  const named = PHRASES.filter((p) => !p[0]!.source!.includes('+') && ELEMENTS.some((e) => p[0]!.source!.replace(/-\d+$/, '') === e.id));
  assert.ok(named.length > 20, `${named.length}`);
  for (const phrase of named) {
    const source = phrase[0]!.source!;
    const element = source.replace(/-\d+$/, '');
    const used = new Set(phrase.flatMap((b) => [...barElements(b)]));
    for (const el of used) assert.ok(upTo(element).has(el), `${source} uses ${el}`);
  }
});

test('no phrase is written twice', () => {
  const seen = new Map<string, string>();
  for (const phrase of PHRASES) {
    const key = JSON.stringify(phrase.map((b) => b.notes.map((n) => [n.tick, n.inst, n.dyn, n.grace])));
    const source = phrase[0]!.source!;
    assert.equal(seen.get(key), undefined, `${source} repeats ${seen.get(key)}`);
    seen.set(key, source);
  }
});

test('a single crash is a crash hit, whatever is under it', () => {
  const tagged = (lanes: Record<string, string>) => parsePhrase({ id: 't', lanes })[0]!.notes.find((n) => n.inst === 'crash')!.els;
  assert.deepEqual(tagged({ hihat: 'xxxx-xxx', crash: '----x---', snare: '--x---x-', kick: 'x---x---' }), ['crash1']);
  assert.deepEqual(tagged({ hihat: 'xxxx-xxx', crash: '----x---', snare: '--x---x-', kick: 'x-------' }), ['crash1'], 'with nothing under it');
});

test('a crash that keeps the time counts as the ride', () => {
  const crash = parsePhrase({ id: 't', lanes: { crash: 'xxxxxxxx', snare: '--x---x-', kick: 'x---x---' } })[0]!.notes.find((n) => n.inst === 'crash')!;
  assert.deepEqual(crash.els, ['ride']);
  // A ride skill with the crash in it is something lessons can draw once it is open.
  assert.ok(generateBar(makeRng(3), new Set(upTo('ride')), 'ride'));
});

test('a crash that keeps the time takes the place of the other cymbals', () => {
  const bar = (lanes: Record<string, string>) => parsePhrase({ id: 't', lanes })[0]!;
  assert.ok(isPlayable(bar({ crash: 'xxxxxxxx', snare: '--x---x-', kick: 'x---x---' })));
  assert.ok(!isPlayable(bar({ crash: 'xxxxxxxx', hihat: 'xxxxxxxx', snare: '--x---x-', kick: 'x---x---' })));
  assert.ok(!isPlayable(bar({ crash: 'xxxxxxxx', ride: 'xxxxxxxx', snare: '--x---x-', kick: 'x---x---' })));
});

test('no cymbal is written where both hands are busy', () => {
  const bar = (lanes: Record<string, string>) => parsePhrase({ id: 't', lanes })[0]!;
  const run = { snare: '----x-------xxxx', kick: 'x-------x-------' };
  assert.ok(!isPlayable(bar({ ...run, hihat: 'x-x-x-x-x-x-x-x-' })), 'hat over a snare run');
  assert.ok(isPlayable(bar({ ...run, hihat: 'x-x-x-x-x-x-----' })));
  assert.ok(!isPlayable(bar({ hihat: 'xxxxxxxxxxxxxxxx', snare: '----x-------x---' })), 'snare on top of sixteenths');
  assert.ok(isPlayable(bar({ hihat: 'xxxx-xxxxxxx-xxx', snare: '----x-------x---' })));
});

test('nothing needs a second bass pedal', () => {
  const kicks = (kick: string) => parsePhrase({ id: 't', lanes: { kick } })[0]!;
  assert.ok(isPlayable(kicks('xx------x-------')));
  assert.ok(!isPlayable(kicks('xxx-----x-------')));
});

test('the skills that were short of written bars have at least as many as it takes to judge one', () => {
  for (const id of ['fill-long', 'trip', 'grace']) {
    const count = PHRASES.filter((p) => p.some((b) => barElements(b).has(id))).length;
    assert.ok(count >= MIN_BARS, `${id} has only ${count} written phrases`);
  }
});

test('elements are tagged by what is played', () => {
  const tags = (id: string) => [...new Set(PHRASES.find((p) => p[0]!.source === id)!.flatMap((b) => [...barElements(b)]))].sort();
  assert.deepEqual(tags('basic-1'), ['hat8', 'kick13', 'snare24']);
  assert.ok(tags('kick-and-1').includes('kick-and'));
  assert.ok(tags('crash-1').includes('crash1'));
  assert.ok(tags('hat16-1').includes('hat16') && !tags('hat16-1').includes('hat8'));
  assert.ok(tags('ghost-1').includes('ghost'));
  assert.ok(tags('trip-1').includes('trip') && !tags('trip-1').includes('shuffle'));
  assert.ok(tags('shuffle-1').includes('shuffle') && !tags('shuffle-1').includes('trip'));
  assert.ok(tags('flam-1').includes('grace') && tags('flam-2').includes('grace'), 'flams and drags are both grace notes');
  assert.ok(tags('dkick-1').includes('dkick'));
  assert.ok(tags('crash1+13').includes('crash1'), 'a crash hit with the kick on beat 3');
  // A fill is tagged by how much of the bar it takes.
  assert.ok(tags('fill-8').includes('fill-long'));
  assert.ok(tags('fill-16').includes('fill-beat'));
  assert.ok(tags('fill-full').includes('fill-long'));
  // The crash that resolves a fill belongs to the fill as well as to "crash on 1".
  const resolve = PHRASES.find((p) => p[0]!.source === 'fill-8')![1]!;
  assert.deepEqual(resolve.notes.find((n) => n.inst === 'crash')!.els.sort(), ['crash1', 'fill-long']);
});

test('lessons stay on the sixteenth and eighth-triplet grid, however fine the app can write', () => {
  const onGrid = (bar: Bar) => bar.notes.every((n) => n.tick % (PPQ / 4) === 0 || n.tick % (PPQ / 3) === 0);
  for (const phrase of PHRASES) for (const bar of phrase) assert.ok(onGrid(bar), bar.source);
  for (let seed = 0; seed < 300; seed++) {
    const bar = generateBar(makeRng(seed), ALL);
    if (bar) assert.ok(onGrid(bar), `seed ${seed}`);
    for (const b of generateFill(makeRng(seed), ALL) ?? []) assert.ok(onGrid(b), `fill seed ${seed}`);
  }
});

test('a fill is by its length: one beat, or longer', () => {
  assert.equal(fillSkill(at(36)), 'fill-beat', 'one beat');
  assert.equal(fillSkill(at(24)), 'fill-long', 'two beats');
  assert.equal(fillSkill(at(12)), 'fill-long', 'three beats');
  assert.equal(fillSkill(0), 'fill-long', 'the whole bar');
});

test('fill phrases are a fill bar followed by a resolving bar', () => {
  const fills = PHRASES.filter((p) => p.length === 2);
  assert.ok(fills.length >= 6);
  for (const [fill, resolve] of fills) {
    assert.ok(fill!.fillFrom !== undefined);
    assert.ok(resolve!.notes.some((n) => n.inst === 'crash' && n.tick === 0 && n.inst === 'crash'));
    assert.ok(resolve!.notes.some((n) => n.inst === 'kick' && n.tick === 0));
  }
});

test('generated bars only use unlocked elements and contain the target', () => {
  for (const e of ELEMENTS) {
    if (e.id.startsWith('fill-')) continue;
    const unlocked = upTo(e.id);
    for (let seed = 0; seed < 60; seed++) {
      const bar = generateBar(makeRng(seed), unlocked, e.id);
      assert.ok(bar, `no bar for ${e.id} seed ${seed}`);
      check(bar, `${e.id}/${seed}`);
      assert.ok(barElements(bar).has(e.id), `${e.id} missing, seed ${seed}`);
      for (const el of barElements(bar)) assert.ok(unlocked.has(el), `${el} not unlocked in ${e.id} bar`);
    }
  }
});

test('with only the starting elements, generated bars stay simple', () => {
  const unlocked = upTo('snare24');
  for (let seed = 0; seed < 100; seed++) {
    const bar = generateBar(makeRng(seed), unlocked)!;
    assert.ok(bar);
    assert.ok(bar.notes.every((n) => ['hihat', 'kick', 'snare'].includes(n.inst)));
  }
});

test('generated fills resolve onto a crash and respect what is unlocked', () => {
  for (let seed = 0; seed < 80; seed++) {
    const unlocked = seed % 2 ? ALL : upTo('fill-long');
    const phrase = generateFill(makeRng(seed), unlocked)!;
    assert.ok(phrase, `no fill for seed ${seed}`);
    const [fill, resolve] = phrase as [Bar, Bar];
    check(fill, `fill ${seed}`);
    check(resolve, `resolve ${seed}`);
    assert.ok(fill.fillFrom !== undefined);
    assert.ok(resolve.notes.some((n) => n.inst === 'crash' && n.tick === 0));
    for (const bar of phrase) for (const el of barElements(bar)) assert.ok(unlocked.has(el), `${el} used in fill ${seed}`);
  }
});

function count(units: Phrase[]) {
  return units.reduce((a, u) => a + u.length, 0);
}

test('lessons have exactly the requested number of bars', () => {
  for (const bars of [8, 12, 16]) {
    for (let seed = 0; seed < 60; seed++) {
      const weights = Object.fromEntries(ELEMENTS.map((e) => [e.id, 1]));
      const plan = planLesson({ unlocked: [...ALL], weights, bars, seed });
      assert.equal(count(plan.units), bars, `bars=${bars} seed=${seed}`);
      for (const unit of plan.units) unit.forEach((bar) => check(bar, `lesson ${seed}`));
    }
  }
});

test('lessons only use unlocked elements and lean on the weak one', () => {
  const unlocked = [...upTo('hat16')];
  const weights = Object.fromEntries(unlocked.map((e) => [e, e === 'kick-and' ? 20 : 1]));
  let withTarget = 0;
  for (let seed = 0; seed < 60; seed++) {
    const plan = planLesson({ unlocked, weights, bars: 8, seed });
    const elements = new Set(plan.units.flatMap((u) => u.flatMap((b) => [...barElements(b)])));
    for (const el of elements) assert.ok(unlocked.includes(el), `${el} leaked into a lesson`);
    assert.equal(plan.focus, 'kick-and');
    if (elements.has('kick-and')) withTarget++;
  }
  assert.ok(withTarget >= 55, `kick-and appeared in only ${withTarget} of 60 lessons`);
});

test('a written fill lands on any crash-on-1 bar, not only the one it was written with', () => {
  const unlocked = ELEMENTS.map((e) => e.id);
  const weights = Object.fromEntries(unlocked.map((e) => [e, 1]));
  const seen = new Set<string>();
  for (let seed = 0; seed < 120; seed++) {
    const plan = planLesson({ unlocked, weights, bars: 8, seed, focus: 'fill-long' });
    for (const unit of plan.units.filter((u) => u.length === 2 && u[0]!.source !== 'gen-fill')) {
      const [fill, land] = unit as [Bar, Bar];
      assert.ok(fill.fillFrom !== undefined);
      const crash = land.notes.find((n) => n.inst === 'crash' && n.tick === 0)!;
      assert.ok(crash && land.notes.some((n) => n.inst === 'kick' && n.tick === 0), 'the landing is a crash and kick on 1');
      assert.ok(crash.els.includes('crash1'), 'it still counts as crash on 1');
      assert.ok(crash.els.some((e) => e.startsWith('fill-')), 'and as part of the fill');
      seen.add(JSON.stringify(land.notes.map((n) => [n.tick, n.inst])));
    }
  }
  assert.ok(seen.size >= 8, `only ${seen.size} different landing bars`);
});

test('the focus is in the first bar and never missing from two bars in a row', () => {
  const weights = Object.fromEntries(ELEMENTS.map((e) => [e.id, 1]));
  let broken = 0;
  let lessons = 0;
  for (const el of ELEMENTS.slice(INITIAL_ELEMENTS)) {
    const unlocked = [...upTo(el.id)];
    for (const bars of [8, 12, 16]) {
      for (let seed = 0; seed < 8; seed++) {
        const plan = planLesson({ unlocked, weights, bars, seed, focus: el.id });
        const flat = plan.units.flat();
        assert.equal(flat.length, bars);
        assert.equal(plan.focus, el.id);
        const has = flat.map((bar) => barElements(bar).has(el.id));
        lessons++;
        if (!has[0] || has.some((h, i) => !h && i > 0 && !has[i - 1]) || has.filter(Boolean).length * 2 < bars) {
          // A two-bar fill can't fit into the last bar, so that one bar may go without.
          if (el.id.startsWith('fill-') && has.slice(0, -1).every((h, i) => h || has[i - 1] || has[i + 1])) continue;
          broken++;
        }
      }
    }
  }
  assert.equal(broken, 0, `${broken} of ${lessons} lessons broke the rule`);
});

test('a new focus is eased in: a third of the bars, among skills already mastered', () => {
  const unlocked = [...upTo('tom-high')];
  const weights = Object.fromEntries(unlocked.map((e) => [e, e === 'hat16' || e === 'kick-ea' ? 5 : 1]));
  const familiar = unlocked.filter((e) => e !== 'tom-high');
  let familiarBars = 0;
  let otherBars = 0;
  for (let seed = 0; seed < 60; seed++) {
    for (const bars of [8, 12, 16]) {
      const plan = planLesson({ unlocked, weights, bars, seed, focus: 'tom-high', settling: true, familiar });
      const flat = plan.units.flat();
      const has = flat.map((bar) => barElements(bar).has('tom-high'));
      assert.ok(has[0], 'the focus is in the first bar');
      assert.ok(!has.some((h, i) => i >= 2 && !h && !has[i - 1] && !has[i - 2]), 'never missing from three bars in a row');
      assert.ok(has.filter(Boolean).length >= Math.floor(bars / 3), 'about a third of the bars');
      for (const [i, bar] of flat.entries()) {
        if (has[i]) continue;
        otherBars++;
        if ([...barElements(bar)].every((e) => familiar.includes(e))) familiarBars++;
      }
    }
  }
  assert.ok(familiarBars / otherBars > 0.8, `only ${familiarBars} of ${otherBars} other bars were built from mastered skills`);
});

test('lessons are reproducible and survive every element being locked', () => {
  const weights = { hat8: 1 };
  const a = planLesson({ unlocked: ['hat8', 'kick13', 'snare24'], weights, bars: 8, seed: 5 });
  assert.deepEqual(a, planLesson({ unlocked: ['hat8', 'kick13', 'snare24'], weights, bars: 8, seed: 5 }));
  assert.equal(count(planLesson({ unlocked: [], weights: {}, bars: 8, seed: 1 }).units), 8);
});

test('while crash hits are new, every crash has the kick under it', () => {
  const unlocked = [...upTo('crash1')];
  const weights = Object.fromEntries(unlocked.map((e) => [e, 1]));
  const familiar = unlocked.filter((e) => e !== 'crash1');
  const bare = (settling: boolean) => {
    let n = 0;
    for (let seed = 0; seed < 80; seed++) {
      const bars = planLesson({ unlocked, weights, bars: 16, seed, focus: 'crash1', settling, familiar }).units.flat();
      for (const bar of bars) {
        for (const c of bar.notes.filter((x) => x.inst === 'crash')) {
          if (!bar.notes.some((k) => k.inst === 'kick' && k.tick === c.tick)) n++;
        }
      }
    }
    return n;
  };
  assert.equal(bare(true), 0);
  assert.ok(bare(false) > 0, 'once it is settled, other crashes come up');
});

test('generated crash hits are mostly on 1 with the kick', () => {
  const count = { one: 0, other: 0 };
  for (let seed = 0; seed < 400; seed++) {
    const bar = generateBar(makeRng(seed), upTo('crash1'), 'crash1')!;
    const crash = bar.notes.find((n) => n.inst === 'crash')!;
    count[crash.tick === 0 && bar.notes.some((n) => n.inst === 'kick' && n.tick === 0) ? 'one' : 'other']++;
  }
  assert.ok(count.one > count.other && count.other > 80, JSON.stringify(count));
});

test('about three grace-note bars in four are flams', () => {
  const flams = (bars: Bar[]) => bars.filter((b) => b.notes.every((n) => n.grace !== 2)).length / bars.length;
  const written = PHRASES.flat().filter((b) => b.notes.some((n) => n.grace));
  const made = Array.from({ length: 400 }, (_, seed) => generateBar(makeRng(seed), ALL, 'grace')!);
  for (const share of [flams(written), flams(made)]) assert.ok(share > 0.68 && share < 0.82, `${share}`);
});

test('tagging a copy of a bar gives the same answer', () => {
  const bar = structuredClone(PHRASES.find((p) => p[0]!.source === 'ghost-1')![0]!);
  const before = JSON.stringify(bar);
  tagBar(bar);
  assert.equal(JSON.stringify(bar), before);
});

test('each bar says why the planner put it there', () => {
  const unlocked = ['hat8', 'kick13', 'snare24'];
  const seen = new Set<string>();
  for (let seed = 1; seed <= 100; seed++) {
    const plan = planLesson({ unlocked, weights: {}, bars: 16, seed, focus: 'kick13' });
    const bars = plan.units.flat();
    assert.equal(plan.picks.length, bars.length);
    bars.forEach((bar, i) => {
      const { why, target } = plan.picks[i]!;
      seen.add(why);
      assert.ok(unlocked.includes(target!), `bar ${i} of seed ${seed} aims at ${target}`);
      if (why !== 'repeat') assert.equal(why, bar.source!.startsWith('gen-') ? 'generated' : 'written', bar.source);
      else assert.equal(bar, bars[i - 1]);
    });
  }
  assert.deepEqual([...seen].sort(), ['generated', 'repeat', 'written']);
});

test('broken-up sixteenths on the snare are snare 16ths, and the backbeat and ghost notes keep their own skill', () => {
  const tagsOf = (snare: string) => {
    const [bar] = parsePhrase({ id: 't', lanes: { hihat: 'x-x-x-x-x-x-x-x-', snare, kick: 'x-------x-------' } });
    return new Map(bar!.notes.filter((n) => n.inst === 'snare').map((n) => [n.tick, n.els.filter((e) => ['snare16', 'snare24', 'ghost'].includes(e))]));
  };
  assert.deepEqual(tagsOf('----x--x--------').get(at(21)), ['snare16'], 'a lone "a"');
  const gap = tagsOf('----x-------xx-x');
  assert.deepEqual([gap.get(at(36)), gap.get(at(39)), gap.get(at(45))], [['snare24'], ['snare16'], ['snare16']], 'XX_X, with the backbeat still on 2 & 4');
  const other = tagsOf('----x-------x-xx');
  assert.deepEqual([other.get(at(36)), other.get(at(42)), other.get(at(45))], [['snare24'], ['snare16'], ['snare16']], 'X_XX');
  assert.deepEqual([...tagsOf('----x-------x---').values()], [['snare24'], ['snare24']], 'a backbeat on its own');
  assert.deepEqual(tagsOf('----x--g--------').get(at(21)), ['ghost'], 'a ghost note on an "a" stays a ghost note');
});

test('strokes keep their own skill inside triplet bars and fills', () => {
  const one = (lanes: Record<string, string>, fillFrom?: number) => parsePhrase({ id: 't', lanes, ...(fillFrom ? { fillFrom } : {}) } as never)[0]!;
  const tags = (bar: Bar, inst: string, tick: number) => bar.notes.find((n) => n.inst === inst && n.tick === tick)!.els;
  const trip = one({ crash: 'x-----------', hihat: '-xxxxxxxxxxx', snare: '---x-----x--', kick: 'x-----x-----', pedal: '--x---------' });
  assert.ok(tags(trip, 'crash', 0).includes('crash1') && tags(trip, 'crash', 0).includes('trip'), 'a crash');
  assert.ok(tags(trip, 'pedal', at(8)).includes('pedal'), 'the foot');
  assert.ok(tags(trip, 'snare', at(12)).includes('snare24'), 'the backbeat');
  const fill = one({ hihat: 'x-x-x-x-x-x-----', snare: '----x-------xx-x', kick: 'x-------x-----x-' }, 4);
  assert.ok(tags(fill, 'kick', at(42)).includes('kick-and') || tags(fill, 'kick', at(42)).includes('fill-beat'), 'a kick in a fill');
  const hand = one({ hihat: 'x-x-x-x-x-x-x-x-', snare: '----x-------x---', kick: 'x-------x-----x-' }, 4);
  assert.ok(tags(hand, 'kick', at(42)).includes('kick-and'), 'a kick on the "&" in a fill is kick-and');
});

test('a double kick on a triplet counts as kick doubles, and three in a row are not playable', () => {
  const [bar] = parsePhrase({ id: 't', lanes: { hihat: 'xxxxxxxxxxxx', snare: '---x-----x--', kick: 'xx----x-----' } });
  assert.ok(bar!.notes.filter((n) => n.inst === 'kick' && n.tick < at(8)).every((n) => n.els.includes('dkick')));
  const [three] = parsePhrase({ id: 't', lanes: { hihat: 'xxxxxxxxxxxx', snare: '---x-----x--', kick: 'xxx---------' } });
  assert.equal(isPlayable(three!), false);
});

test('a flam or drag takes a hand, so it never sits on a cymbal stroke', () => {
  for (const id of ['flam-1', 'flam-2', 'flam-3']) {
    const [bar] = PHRASES.find((p) => p[0]!.source === id)!;
    for (const g of bar!.notes.filter((n) => n.grace)) assert.ok(!bar!.notes.some((n) => n.tick === g.tick && ['hihat', 'openhat', 'ride'].includes(n.inst)), `${id} at ${g.tick}`);
  }
  const [bar] = parsePhrase({ id: 't', lanes: { crash: 'x-------', snare: '--f---f-', kick: 'x---x---' } });
  bar!.notes.find((n) => n.inst === 'crash')!.tick = at(12);
  assert.equal(isPlayable(bar!), false, 'a crash under a flam is three hands');
  for (let seed = 0; seed < 300; seed++) {
    const g = generateBar(makeRng(seed), ALL, 'grace');
    if (g) assert.ok(isPlayable(g), `seed ${seed}`);
  }
});

test('one opening on an "e" or "a" does not turn an eighth-note groove into hi-hat 16ths', () => {
  const [bar] = parsePhrase({ id: 't', lanes: { hihat: 'x-x-x-x-x-x-x-x-', openhat: '---------------x', snare: '----x-------x---', kick: 'x-------x-----x-' } });
  const els = new Set(bar!.notes.filter((n) => n.inst === 'hihat' || n.inst === 'openhat').flatMap((n) => n.els));
  assert.ok(els.has('open') && els.has('hat8') && !els.has('hat16'), [...els].join());
  assert.ok(isPlayable(bar!));
  const sixteenths = parsePhrase({ id: 't', lanes: { hihat: 'xxxxxxxxxxxxxxxx', snare: '----x-------x---', kick: 'x-------x-------' } })[0]!;
  assert.ok(sixteenths.notes.some((n) => n.els.includes('hat16')), 'two or more closed strokes on e/a still are');
});

test('generated open hi-hats sometimes sit on an "e" or "a"', () => {
  const ticks = new Set<number>();
  for (let seed = 0; seed < 400; seed++) {
    const bar = generateBar(makeRng(seed), ALL, 'open');
    for (const n of bar?.notes ?? []) if (n.inst === 'openhat') ticks.add(n.tick % PPQ);
  }
  assert.ok(ticks.has(at(6)) && (ticks.has(at(3)) || ticks.has(at(9))), [...ticks].join());
});

test('a snare on 3 with none on 2 or 4 is half-time, and a normal backbeat is not', () => {
  const tag = (snare: string) => {
    const [bar] = parsePhrase({ id: 't', lanes: { hihat: 'x-x-x-x-x-x-x-x-', snare, kick: 'x---------------' } });
    return [...new Set(bar!.notes.filter((n) => n.inst === 'snare').flatMap((n) => n.els))];
  };
  assert.deepEqual(tag('--------x-------'), ['halftime']);
  assert.deepEqual(tag('----x-------x---'), ['snare24']);
  assert.deepEqual(tag('----x---x-------'), ['snare24'], 'with a backbeat on 2 it is not half-time');
  assert.ok(ELEMENTS.findIndex((e) => e.id === 'halftime') === ELEMENTS.findIndex((e) => e.id === 'snare16') + 1, 'it comes right after snare16');
  assert.ok(ELEMENTS.findIndex((e) => e.id === 'halftime') + 1 === ELEMENTS.findIndex((e) => e.id === 'tom-high'), 'and right before the toms');
});

test('generated half-time bars have the snare on 3 alone, and only once the skill is open', () => {
  const open = upTo('halftime');
  let made = 0;
  for (let seed = 0; seed < 200; seed++) {
    const bar = generateBar(makeRng(seed), open, 'halftime');
    if (!bar) continue;
    made++;
    const snares = bar.notes.filter((n) => n.inst === 'snare' && n.dyn !== 'ghost').map((n) => n.tick);
    assert.deepEqual(snares.filter((t) => t % PPQ === 0 && t !== 0), [at(24)], `seed ${seed}`);
    assert.ok(isPlayable(bar));
  }
  assert.ok(made > 150, `${made}`);
  for (let seed = 0; seed < 200; seed++) {
    const bar = generateBar(makeRng(seed), upTo('snare16'));
    if (bar) assert.ok(!barElements(bar).has('halftime'), `seed ${seed}`);
  }
});

test('every skill has enough written bars to practise when it opens', () => {
  const bars = PHRASES.flat();
  ELEMENTS.forEach((e, i) => {
    const allowed = upTo(e.id);
    const usable = bars.filter((b) => barElements(b).has(e.id) && [...barElements(b)].every((x) => allowed.has(x)));
    const distinct = new Set(usable.map((b) => JSON.stringify(b.notes.map((n) => [n.tick, n.inst, n.dyn, n.grace])))).size;
    // The first three open together and share their bars; the generator makes up the rest for them.
    assert.ok(distinct >= (i < INITIAL_ELEMENTS ? 8 : MIN_BARS), `${e.id} has only ${distinct} distinct written bars`);
  });
});

test('generated hi-hat foot only plays under the ride, and a fill never starts on a rest', () => {
  for (let seed = 0; seed < 300; seed++) {
    const bar = generateBar(makeRng(seed), ALL, 'pedal');
    if (bar) assert.ok(!bar.notes.some((n) => n.inst === 'pedal') || !bar.notes.some((n) => n.inst === 'hihat'), `seed ${seed}`);
    const fill = generateFill(makeRng(seed), ALL, 'fill-long');
    if (fill) {
      const first = fill[0]!.fillFrom!;
      assert.ok(fill[0]!.notes.some((n) => n.tick === first), `seed ${seed}: the fill starts on a rest`);
    }
  }
});

test('a snare in a fill belongs to the fill, and the snare on 3 in half-time triplets is half-time', () => {
  const fill = parsePhrase({ id: 't', fillFrom: 3, lanes: { hihat: 'xxxx----', snare: '--x-x-x-', kick: 'x-------' } } as never)[0]!;
  for (const n of fill.notes.filter((x) => x.inst === 'snare' && x.tick >= at(24))) assert.ok(!n.els.includes('snare24'), `snare at ${n.tick}`);
  assert.ok(fill.notes.find((n) => n.inst === 'snare' && n.tick === at(12))!.els.includes('snare24'), 'the backbeat before the fill is still the backbeat');
  const half = parsePhrase({ id: 't', lanes: { hihat: 'xxxxxxxxxxxx', snare: '------x-----', kick: 'x-----------' } })[0]!;
  assert.deepEqual(half.notes.find((n) => n.inst === 'snare')!.els.filter((e) => e.startsWith('snare') || e === 'halftime'), ['halftime']);
});
