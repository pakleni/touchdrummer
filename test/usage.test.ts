import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accuracyBand, tempoBand } from '../src/core/usage.ts';
import { EVENTS } from '../server/src/events.ts';

test('every band the app reports is one the server accepts', () => {
  for (const a of [0, 0.49, 0.5, 0.69, 0.7, 0.89, 0.9, 1]) assert.ok(EVENTS.lesson_accuracy!.detail.includes(accuracyBand(a)), String(a));
  for (const b of [20, 69, 70, 99, 100, 129, 130, 240]) assert.ok(EVENTS.lesson_tempo!.detail.includes(tempoBand(b)), String(b));
});

test('bands change at their edges', () => {
  assert.equal(accuracyBand(0.49), '0-49');
  assert.equal(accuracyBand(0.5), '50-69');
  assert.equal(accuracyBand(0.9), '90-100');
  assert.equal(tempoBand(69), '<70');
  assert.equal(tempoBand(70), '70-99');
  assert.equal(tempoBand(130), '130+');
});
