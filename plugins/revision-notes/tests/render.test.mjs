import test from 'node:test';
import assert from 'node:assert/strict';
import { displayWidth, MIN_SCALE } from '../src/render.js';

test('a board that fits is shown at its natural width', () => {
  assert.equal(displayWidth(500, 680), 500);
});

test('a wide board shrinks to the column, but never below 80% of its size', () => {
  assert.equal(MIN_SCALE, 0.8);
  assert.equal(displayWidth(800, 680), 680);
  assert.equal(displayWidth(1500, 680), 1200);
});

test('an unknown column width keeps the natural width', () => {
  assert.equal(displayWidth(900, 0), 900);
});
