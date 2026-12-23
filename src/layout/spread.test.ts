import test from 'node:test';
import assert from 'node:assert/strict';
import { spread } from './spread.ts';

test('labels with room stay where they belong', () => {
  assert.deepEqual(spread([10, 40, 90], 20, 5, 100), [10, 40, 90]);
  assert.deepEqual(spread([], 20, 5, 100), []);
});

test('labels stay inside the strip', () => {
  assert.deepEqual(spread([-3], 20, 5, 100), [5]);
  assert.deepEqual(spread([140], 20, 5, 100), [100]);
});

test('labels that would cover each other move apart, no further than needed', () => {
  assert.deepEqual(spread([50, 60], 20, 5, 100), [50, 70]);
  // No room to the right: the first one gives way
  assert.deepEqual(spread([90, 97], 20, 5, 100), [80, 100]);
  assert.deepEqual(spread([95, 96, 130], 20, 5, 100), [60, 80, 100]);
});
