'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { BOARD_TYPES, validateBoards, clip, boardsText } = require('../src/boards.cjs');

const figureIds = new Set(['fig1', 'ill1']);
const all = [
  { id: 'b1', type: 'bigIdea', caption: 'The one thing', title: 'RAG', text: 'Put the facts in the prompt.' },
  { id: 'b2', type: 'mindMap', caption: 'Map', root: 'RAG', branches: [{ label: 'Index', leaves: ['Chunk', 'Embed'] }, { label: 'Query', leaves: ['Search'] }, { label: 'Answer', leaves: [] }] },
  { id: 'b3', type: 'conceptMap', caption: 'Ideas', nodes: [{ id: 'a', label: 'Weights fixed' }, { id: 'b', label: 'Prompt changes' }, { id: 'c', label: 'Facts in prompt' }], links: [{ from: 'a', to: 'c', label: 'so' }, { from: 'b', to: 'c', label: 'enables' }], path: ['a', 'c'] },
  { id: 'b4', type: 'process', caption: 'How it works', lanes: ['App', 'DB'], steps: [{ label: 'Embed query', why: 'Compare meaning', lane: 'App' }, { label: 'Search', why: 'Find nearest', lane: 'DB', code: 'db.search(v)' }] },
  { id: 'b5', type: 'cards', caption: 'Terms', title: 'Terms', cards: [{ title: 'Embedding', text: 'A list of numbers for meaning.', star: true }, { title: 'Cosine', text: 'Angle similarity.', mono: 'a·b/|a||b|' }] },
  { id: 'b6', type: 'example', caption: 'Worked example', steps: [{ label: 'Query', result: '"cats"' }, { label: 'Top hit', result: 'score 0.91' }] },
  { id: 'b7', type: 'chart', caption: 'Scores', unit: 'score', bars: [{ label: 'A', value: 0.91 }, { label: 'B', value: 0.4 }] },
  { id: 'b8', type: 'mistakes', caption: 'Watch out', items: [{ thought: 'Weights learn facts per call', truth: 'Only the prompt changes', why: 'No training at query time' }] },
  { id: 'b9', type: 'figure', caption: 'Lesson figure', figure: 'fig1' },
];

test('keeps valid boards of every type in order', () => {
  const boards = validateBoards(all, { figureIds });
  assert.deepEqual(boards.map(b => b.type), BOARD_TYPES);
  assert.deepEqual(boards.map(b => b.id), ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9']);
  assert.equal(boards[4].cards[0].star, true);
  assert.equal(boards[3].steps[1].code, 'db.search(v)');
});

test('drops unknown types and empty boards', () => {
  const boards = validateBoards([{ id: 'b1', type: 'poster', caption: 'x' }, { id: 'b2', type: 'cards', caption: 'Empty', title: 'T', cards: [] }, all[0]], { figureIds });
  assert.deepEqual(boards.map(b => b.id), ['b1']);
  assert.equal(boards[0].type, 'bigIdea');
});

test('drops a concept map with fewer than 3 nodes', () => {
  const small = { id: 'b3', type: 'conceptMap', caption: 'Ideas', nodes: [{ id: 'a', label: 'One' }, { id: 'b', label: 'Two' }], links: [{ from: 'a', to: 'b', label: 'so' }] };
  assert.deepEqual(validateBoards([all[0], small], { figureIds }).map(b => b.type), ['bigIdea']);
});

test('drops links to unknown nodes and path ids that are not nodes', () => {
  const map = { ...all[2], links: [...all[2].links, { from: 'a', to: 'zzz', label: 'lost' }], path: ['a', 'zzz', 'c'] };
  const [board] = validateBoards([map], { figureIds });
  assert.equal(board.links.length, 2);
  assert.deepEqual(board.path, ['a', 'c']);
});

test('clips labels to 6 words / 48 chars and card text to 20 words / 160 chars, ending with …', () => {
  assert.equal(clip('one two three four five six seven', { words: 6, chars: 48 }), 'one two three four five six…');
  const long = 'x'.repeat(60);
  assert.ok(clip(long, { words: 6, chars: 48 }).length <= 48);
  assert.ok(clip(long, { words: 6, chars: 48 }).endsWith('…'));
  const [board] = validateBoards([{ ...all[4], cards: [{ title: 'A very long card title that keeps going on', text: Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ') }] }], { figureIds });
  assert.equal(board.cards[0].title, 'A very long card title that…');
  assert.equal(board.cards[0].text.split(' ').length, 20);
  assert.ok(board.cards[0].text.endsWith('…'));
  assert.ok(board.cards[0].text.length <= 160);
});

test('drops chart bars that are not finite numbers', () => {
  const [board] = validateBoards([{ ...all[6], bars: [...all[6].bars, { label: 'C', value: 'high' }, { label: 'D', value: Infinity }] }], { figureIds });
  assert.deepEqual(board.bars.map(b => b.label), ['A', 'B']);
});

test('drops a figure board whose figure is not available', () => {
  const boards = validateBoards([all[0], { id: 'b2', type: 'figure', caption: 'Gone', figure: 'fig9' }], { figureIds });
  assert.deepEqual(boards.map(b => b.type), ['bigIdea']);
});

test('throws when no board survives', () => {
  assert.throws(() => validateBoards([{ id: 'b1', type: 'poster' }], { figureIds }), /without boards/);
  assert.throws(() => validateBoards('not a list', { figureIds }), /without boards/);
});

test('boardsText lists captions and labels', () => {
  const text = boardsText(validateBoards(all, { figureIds }));
  for (const piece of ['The one thing', 'Put the facts in the prompt.', 'Chunk', 'Facts in prompt', 'Embed query', 'Compare meaning', 'Embedding', 'score 0.91', 'Only the prompt changes']) {
    assert.ok(text.includes(piece), `missing ${piece}`);
  }
});

test('the "beyond the lesson" tag survives clipping as a flag, without asterisks', () => {
  const long = `${Array.from({ length: 24 }, (_, i) => `w${i}`).join(' ')} *(beyond the lesson)*`;
  const [board] = validateBoards([{ id: 'b1', type: 'cards', caption: 'Terms', title: 'Terms', cards: [
    { title: 'ANN', text: long },
    { title: 'Cosine', text: 'Angle similarity.' },
  ] }], { figureIds: new Set() });
  assert.equal(board.cards[0].beyond, true);
  assert.doesNotMatch(board.cards[0].text, /beyond|\*/);
  assert.equal(board.cards[1].beyond, undefined);
  assert.ok(boardsText([board]).includes('(beyond the lesson)'));
});
