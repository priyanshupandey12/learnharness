'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { activate, openStore } = require('../src/backend.cjs');
const { NOTES_FORMAT } = require('../src/notes.cjs');

const boards = [
  { id: 'b1', type: 'bigIdea', caption: 'Idea', title: 'RAG', text: 'Facts go in the prompt.' },
  { id: 'b2', type: 'mistakes', caption: 'Watch out', items: [{ thought: 'Calls train it', truth: 'Calls only read weights', why: 'Serving never writes' }] },
];
const reply = { boards, selfTest: [1, 2, 3, 4, 5].map(i => ({ question: `Q${i}?`, answer: `A${i}` })), checklist: ['One', 'Two', 'Three'] };

/** The backend activated against a fake app, with one saved format-6 note. */
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-backend-'));
  const handlers = new Map();
  const changed = [];
  const ctx = {
    dataDirectory: dir,
    signal: new AbortController().signal,
    handle: (name, fn) => handlers.set(name, fn),
    events: { emit: (name, data) => changed.push(data?.chatId) },
    learning: { directory: dir, getSession: id => (id === 'chat_a' ? { id, title: 'Learn RAG', updatedAt: '2026-12-11T10:00:00.000Z', messages: [] } : null), graph: () => ({}) },
    inference: {
      catalog: async () => ({ slots: { strong: { model: { provider: 'p', id: 'm' } } }, models: [{ provider: 'p', id: 'm' }] }),
      complete: async () => ({ stopReason: 'stop', content: [{ type: 'text', text: JSON.stringify(reply) }] }),
    },
  };
  activate(ctx);
  const store = openStore(dir);
  store.put({ version: NOTES_FORMAT, chatId: 'chat_a', title: 'Learn RAG', lessonDate: '2026-12-11', createdAt: 'T1', model: 'p:m', notes: { boards, selfTest: reply.selfTest, checklist: reply.checklist, figures: {} }, summaryCheck: null, reviewDates: [] });
  const call = (name, input) => handlers.get(name)(input);
  return { dir, store, call, changed, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const rect = { id: 'r1', type: 'rectangle', x: 0, y: 0, width: 10, height: 10 };

test('save-board stores elements and get returns them', async () => {
  const { call, cleanup } = setup();
  try {
    const state = await call('save-board', { chatId: 'chat_a', boardId: 'b1', createdAt: 'T1', elements: [rect] });
    assert.deepEqual(state.record.edits.b1.elements, [rect]);
    assert.ok(state.record.edits.b1.savedAt);
    assert.deepEqual((await call('get', { chatId: 'chat_a' })).record.edits.b1.elements, [rect]);
  } finally { cleanup(); }
});

test('reset-board removes the edit', async () => {
  const { call, cleanup } = setup();
  try {
    await call('save-board', { chatId: 'chat_a', boardId: 'b1', createdAt: 'T1', elements: [rect] });
    const state = await call('reset-board', { chatId: 'chat_a', boardId: 'b1', createdAt: 'T1' });
    assert.equal(state.record.edits?.b1, undefined);
  } finally { cleanup(); }
});

test('save-board refuses a stale createdAt', async () => {
  const { call, cleanup } = setup();
  try {
    await assert.rejects(async () => call('save-board', { chatId: 'chat_a', boardId: 'b1', createdAt: 'OLD', elements: [rect] }), /These notes changed\. Reopen them and try again\./);
  } finally { cleanup(); }
});

test('save-board refuses an unknown board or a non-list of elements', async () => {
  const { call, cleanup } = setup();
  try {
    await assert.rejects(async () => call('save-board', { chatId: 'chat_a', boardId: 'b9', createdAt: 'T1', elements: [rect] }), /board/i);
    await assert.rejects(async () => call('save-board', { chatId: 'chat_a', boardId: 'b1', createdAt: 'T1', elements: 'x' }), /drawing/i);
  } finally { cleanup(); }
});

test('save-board refuses scenes over 2,000,000 characters and strips files', async () => {
  const { call, store, cleanup } = setup();
  try {
    const huge = [{ ...rect, customData: { blob: 'x'.repeat(2_000_001) } }];
    await assert.rejects(async () => call('save-board', { chatId: 'chat_a', boardId: 'b1', createdAt: 'T1', elements: huge }), /This drawing is too big to save\./);
    const image = { id: 'i1', type: 'image', fileId: 'f1', x: 0, y: 0, width: 5, height: 5 };
    await call('save-board', { chatId: 'chat_a', boardId: 'b1', createdAt: 'T1', elements: [rect, image], files: { f1: { dataURL: 'data:image/png;base64,AAAA' } } });
    const saved = store.get('chat_a');
    assert.deepEqual(saved.edits.b1.elements.map(e => e.type), ['rectangle']);
    assert.ok(!JSON.stringify(saved).includes('dataURL'));
  } finally { cleanup(); }
});

test('new notes discard edits from the previous notes', async () => {
  const { call, store, changed, cleanup } = setup();
  try {
    await call('save-board', { chatId: 'chat_a', boardId: 'b1', createdAt: 'T1', elements: [rect] });
    const before = changed.length;
    await call('generate', { chatId: 'chat_a' });
    for (let i = 0; i < 100 && !(store.get('chat_a').createdAt !== 'T1' && changed.length >= before + 2); i++) await new Promise(r => setTimeout(r, 10));
    const fresh = store.get('chat_a');
    assert.notEqual(fresh.createdAt, 'T1');
    assert.equal(fresh.edits, undefined);
  } finally { cleanup(); }
});
