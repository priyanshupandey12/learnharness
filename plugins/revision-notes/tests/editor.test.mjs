import test from 'node:test';
import assert from 'node:assert/strict';
import { pictureWarning } from '../src/editor.js';

test('saving a board with a pasted picture is stopped with a message', () => {
  const message = pictureWarning([{ type: 'rectangle' }, { type: 'image', fileId: 'f1' }]);
  assert.equal(message, "Pictures can't be kept in saved boards. Remove them, then save.");
});

test('a board without pictures saves normally', () => {
  assert.equal(pictureWarning([{ type: 'rectangle' }, { type: 'text' }]), null);
});

test('deleted pictures do not block saving', () => {
  assert.equal(pictureWarning([{ type: 'image', isDeleted: true }]), null);
});
