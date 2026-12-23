import test from 'node:test';
import assert from 'node:assert/strict';
import { drawInOrder } from '../src/render.js';

const tick = () => new Promise(r => setTimeout(r, 5));

test('boards draw one at a time, top to bottom', async () => {
  const log = [];
  let running = 0, most = 0;
  await drawInOrder(['b1', 'b2', 'b3'], async id => {
    running++; most = Math.max(most, running);
    log.push(`start ${id}`); await tick(); log.push(`end ${id}`);
    running--;
  });
  assert.equal(most, 1);
  assert.deepEqual(log, ['start b1', 'end b1', 'start b2', 'end b2', 'start b3', 'end b3']);
});

test('one board failing does not stop the rest', async () => {
  const done = [];
  await drawInOrder(['b1', 'b2', 'b3'], async id => { if (id === 'b2') throw new Error('x'); done.push(id); });
  assert.deepEqual(done, ['b1', 'b3']);
});

test('leaving the page stops drawing the remaining boards', async () => {
  const controller = new AbortController();
  const done = [];
  await drawInOrder(['b1', 'b2', 'b3'], async id => { done.push(id); if (id === 'b1') controller.abort(); }, controller.signal);
  assert.deepEqual(done, ['b1']);
});
