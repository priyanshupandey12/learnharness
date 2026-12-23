import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { layoutBoard, measure, MAX_TEXT_WIDTH, MAX_CODE_WIDTH, CODE_FONT, HERO_WIDTH } from '../src/layout.js';

const require = createRequire(import.meta.url);
const { validateBoards } = require('../src/boards.cjs');

const fixtures = validateBoards([
  { id: 'b1', type: 'bigIdea', caption: 'The one thing', title: 'RAG', text: 'Put the facts the model needs into the prompt at question time.' },
  { id: 'b2', type: 'mindMap', caption: 'Map', root: 'Retrieval augmented generation', branches: [
    { label: 'Indexing', leaves: ['Chunk documents', 'Embed chunks', 'Store vectors'] },
    { label: 'Query', leaves: ['Embed question', 'Nearest search'] },
    { label: 'Answer', leaves: ['Build prompt', 'Generate'] },
    { label: 'Limits', leaves: ['Bad chunks', 'Stale index', 'Token budget', 'Cost'] },
    { label: 'Tools', leaves: [] },
  ] },
  { id: 'b3', type: 'conceptMap', caption: 'Ideas', nodes: [
    { id: 'a', label: 'Weights are fixed' }, { id: 'b', label: 'Prompt changes per call' }, { id: 'c', label: 'New facts go in prompt' },
    { id: 'd', label: 'Retrieval picks text' }, { id: 'e', label: 'Embeddings measure meaning' }, { id: 'f', label: 'RAG' },
  ], links: [
    { from: 'a', to: 'c', label: 'so' }, { from: 'b', to: 'c', label: 'enables' }, { from: 'c', to: 'd', label: 'needs' },
    { from: 'e', to: 'd', label: 'powers' }, { from: 'd', to: 'f', label: 'is core of' },
  ], path: ['a', 'c', 'd', 'f'] },
  { id: 'b4', type: 'process', caption: 'How it works', lanes: ['App', 'Vector DB', 'Model'], steps: [
    { label: 'Chunk documents', why: 'Small pieces match one idea each', lane: 'App' },
    { label: 'Store vectors', why: 'Search needs an index', lane: 'Vector DB', code: 'db.upsert(id, vector)\n# one row per chunk' },
    { label: 'Embed question', why: 'Compare by meaning', lane: 'App' },
    { label: 'Nearest search', why: 'Find the closest chunks', lane: 'Vector DB' },
    { label: 'Generate answer', why: 'Model reads chunks in the prompt', lane: 'Model' },
  ] },
  { id: 'b5', type: 'cards', caption: 'Terms', title: 'Terms', cards: Array.from({ length: 7 }, (_, i) => ({ title: `Term ${i + 1}`, text: 'A short plain meaning that a beginner understands, with one tiny example.', star: i === 2 })) },
  { id: 'b6', type: 'example', caption: 'Worked example', steps: [{ label: 'Question', result: '"Who wrote it?"' }, { label: 'Top chunk', result: 'score 0.91' }, { label: 'Answer', result: '"Ada"' }] },
  { id: 'b7', type: 'chart', caption: 'Scores', unit: 'score', bars: [{ label: 'Chunk A', value: 0.91 }, { label: 'Chunk B', value: 0.42 }, { label: 'Chunk C', value: 0.05 }] },
  { id: 'b8', type: 'mistakes', caption: 'Watch out', items: [
    { thought: 'Each call trains the model', truth: 'Calls only read the weights', why: 'Serving never writes weights' },
    { thought: 'Bigger chunks are always better', truth: 'Big chunks blur meaning', why: 'One vector per chunk' },
  ] },
  { id: 'b9', type: 'cards', caption: 'Wide text', title: 'शब्दावली', cards: [
    { title: 'पुनर्प्राप्ति संवर्धित जनरेशन तकनीक', text: 'मॉडल को प्रश्न के समय सही तथ्य देने के लिए प्रासंगिक दस्तावेज़ खोजकर प्रॉम्प्ट में जोड़ना' },
    { title: '检索增强生成技术的核心概念说明', text: '在提问时把相关文档片段放进提示里，让模型根据这些事实来回答问题而不是靠记忆' },
    { title: '🚀🔍📚 Emoji heavy label 🧠✨', text: '🔥 '.repeat(20).trim() },
  ] },
], { figureIds: new Set() });

const byType = type => fixtures.find(b => b.type === type);
const boxes = skeletons => skeletons.filter(s => s.type !== 'arrow');
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('every board lays out inside its width and height', async () => {
  for (const board of fixtures) {
    const { skeletons, width, height } = await layoutBoard(board);
    assert.ok(skeletons.length > 0, board.type);
    for (const s of boxes(skeletons)) {
      assert.ok(s.x >= 0 && s.y >= 0, `${board.type}: ${s.id} starts inside`);
      assert.ok(s.x + s.width <= width && s.y + s.height <= height, `${board.type}: ${s.id} ends inside`);
    }
  }
});

test('no two boxes overlap', async () => {
  for (const board of fixtures) {
    const list = boxes((await layoutBoard(board)).skeletons);
    const nested = (a, b) => a.customData?.inside === b.id || b.customData?.inside === a.id;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      if (nested(list[i], list[j])) continue;
      assert.ok(!overlaps(list[i], list[j]), `${board.type}: ${list[i].id} overlaps ${list[j].id}`);
    }
  }
});

test('every concept-map link becomes an arrow bound to existing ids', async () => {
  const board = byType('conceptMap');
  const { skeletons } = await layoutBoard(board);
  const ids = new Set(skeletons.map(s => s.id));
  const arrows = skeletons.filter(s => s.type === 'arrow');
  assert.equal(arrows.length, board.links.length);
  for (const a of arrows) assert.ok(ids.has(a.start.id) && ids.has(a.end.id), a.id);
  const accent = arrows.filter(a => a.strokeColor === '#1971c2').length;
  assert.equal(accent, 3, 'the three links along the path a→c→d→f are highlighted');
});

test('process steps are numbered in order', async () => {
  const { skeletons } = await layoutBoard(byType('process'));
  const labels = skeletons.filter(s => s.label?.text && /^\d+\. /.test(s.label.text)).map(s => s.label.text.split('.')[0]);
  assert.deepEqual(labels, ['1', '2', '3', '4', '5']);
  assert.equal(skeletons.filter(s => s.type === 'arrow').length, 4);
});

test('wide and non-Latin labels stay inside their boxes', async () => {
  for (const board of fixtures) {
    for (const s of (await layoutBoard(board)).skeletons) {
      const text = s.label?.text ?? (s.type === 'text' ? s.text : null);
      if (text == null) continue;
      const size = measure(text, s.label?.fontSize ?? s.fontSize);
      const limit = s.fontFamily === CODE_FONT ? MAX_CODE_WIDTH : board.type === 'bigIdea' ? HERO_WIDTH : MAX_TEXT_WIDTH;
      assert.ok(size.width <= limit + 1, `${board.type}: text wider than the wrap width`);
      if (s.type === 'arrow') continue; // arrow labels sit on the line, not in a box
      if (s.label) assert.ok(size.width < s.width && size.height < s.height, `${board.type}: "${text.slice(0, 20)}" fits its box`);
      else assert.ok(size.width <= s.width + 1 && size.height <= s.height + 1, `${board.type}: text element sized to its text`);
    }
  }
});

// A point is on a box's border when it is inside the box grown by 3 px but not inside it shrunk by 3 px.
const onBorder = (p, box) => {
  const inside = (pad) => p.x >= box.x - pad && p.x <= box.x + box.width + pad && p.y >= box.y - pad && p.y <= box.y + box.height + pad;
  if (box.type === 'ellipse') {
    const rx = box.width / 2, ry = box.height / 2, cx = box.x + rx, cy = box.y + ry;
    const r = ((p.x - cx) / rx) ** 2 + ((p.y - cy) / ry) ** 2;
    return r > 0.85 && r < 1.15;
  }
  return inside(3) && !inside(-3);
};

test('lines start and end on box borders, never at box centres', async () => {
  for (const board of fixtures) {
    const { skeletons } = await layoutBoard(board);
    const byId = new Map(skeletons.map(s => [s.id, s]));
    for (const a of skeletons.filter(s => s.type === 'arrow')) {
      const pts = a.points ?? [[0, 0], [a.width, a.height]];
      const start = { x: a.x + pts[0][0], y: a.y + pts[0][1] };
      const end = { x: a.x + pts.at(-1)[0], y: a.y + pts.at(-1)[1] };
      assert.ok(onBorder(start, byId.get(a.start.id)), `${board.type}: ${a.id} starts on ${a.start.id}'s border`);
      assert.ok(onBorder(end, byId.get(a.end.id)), `${board.type}: ${a.id} ends on ${a.end.id}'s border`);
    }
  }
});

test('a card from beyond the lesson says so on the board', async () => {
  const [board] = validateBoards([{ id: 'b1', type: 'cards', caption: 'Uses', title: 'Use cases', cards: [{ title: 'Search', text: 'Find similar products. *(beyond the lesson)*' }] }], { figureIds: new Set() });
  const { skeletons } = await layoutBoard(board);
  const card = skeletons.find(s => s.id === 'b1-c0');
  assert.match(card.label.text, /\(beyond the lesson\)$/);
  assert.doesNotMatch(card.label.text, /\*/);
});

test('formula cards: padded text and monospace code inside the card, grouped with it', async () => {
  const [board] = validateBoards([{ id: 'b1', type: 'cards', caption: 'Formulas', title: 'Formulas', cards: [
    { title: 'Cosine similarity', text: 'Angle between two vectors.', mono: 'cos(a, b) = a·b / (|a| |b|)' },
    { title: 'Plain', text: 'No formula here.' },
  ] }], { figureIds: new Set() });
  const { skeletons } = await layoutBoard(board);
  const card = skeletons.find(s => s.id === 'b1-c0');
  const words = skeletons.find(s => s.id === 'b1-c0-text');
  const code = skeletons.find(s => s.id === 'b1-c0-code');
  assert.equal(card.label, undefined, 'the card itself carries no label');
  assert.ok(words.text.startsWith('Cosine similarity\n\n'));
  assert.equal(words.text.replace(/\s+/g, ' '), 'Cosine similarity Angle between two vectors.');
  assert.equal(code.fontFamily, CODE_FONT);
  assert.equal(code.text, 'cos(a, b) = a·b / (|a| |b|)');
  const inside = el => el.x >= card.x + 10 && el.y >= card.y + 10 && el.x + el.width <= card.x + card.width - 10 && el.y + el.height <= card.y + card.height - 10;
  assert.ok(inside(words) && inside(code), 'padded inside the card');
  assert.ok(code.y >= words.y + words.height, 'code below the words');
  for (const el of [card, words, code]) assert.deepEqual(el.groupIds, ['b1-c0'], `${el.id} moves with the card`);
  assert.ok(skeletons.find(s => s.id === 'b1-c1').label, 'cards without a formula keep their label');
});

// Excalidraw re-measures text with real fonts and can grow a box; the second layout pass
// takes those measured sizes. Simulate boxes coming back 40% wider and taller.
test('measured sizes override the estimates and boards still never overlap', async () => {
  for (const board of fixtures) {
    const first = await layoutBoard(board);
    const sizes = Object.fromEntries(boxes(first.skeletons).map(s => [s.id, { width: Math.ceil(s.width * 1.4), height: Math.ceil(s.height * 1.4) }]));
    const { skeletons, width, height } = await layoutBoard(board, { sizes });
    const list = boxes(skeletons);
    for (const s of list) {
      // Only boxes and texts with words are re-measured; chart bars are drawn to scale.
      if (s.label || s.type === 'text') assert.ok(s.width >= sizes[s.id].width && s.height >= sizes[s.id].height, `${board.type}: ${s.id} takes its measured size`);
      assert.ok(s.x >= 0 && s.y >= 0 && s.x + s.width <= width && s.y + s.height <= height, `${board.type}: ${s.id} inside the board`);
    }
    const nested = (a, b) => a.customData?.inside === b.id || b.customData?.inside === a.id;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      if (nested(list[i], list[j])) continue;
      assert.ok(!overlaps(list[i], list[j]), `${board.type}: ${list[i].id} overlaps ${list[j].id} after measuring`);
    }
  }
});

test('figure boards are not laid out', async () => {
  await assert.rejects(layoutBoard({ id: 'b1', type: 'figure', caption: 'x', figure: 'fig1' }), /figure/);
});
