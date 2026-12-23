'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const notes = require('../src/notes.cjs');
const { BOARD_TYPES } = require('../src/boards.cjs');
const { openStore } = require('../src/backend.cjs');

const quiz = (correct, extra = {}) => ({
  role: 'toolResult', toolName: 'quiz',
  details: {
    kind: 'quiz', questionText: 'Where must new facts come from?',
    options: [{ index: 1, label: 'Weights' }, { index: 2, label: 'The prompt' }],
    answers: [{ label: correct ? 'The prompt' : 'Weights', index: correct ? 2 : 1 }],
    correctIndices: [2], correct, explanation: 'Only the prompt changes per call.', confidence: 90, ...extra,
  },
});

const session = {
  id: 'chat_a', title: 'Learn RAG', updatedAt: '2026-12-11T10:00:00.000Z',
  tree: { nodes: [{ id: 'x', title: 'Embeddings' }] },
  messages: [
    { role: 'user', content: 'teach me rag' },
    { role: 'assistant', content: [{ type: 'text', text: 'RAG puts text in the prompt.' }, { type: 'toolCall', name: 'send_to_user', arguments: { message: 'Quick check.' } }] },
    quiz(false),
    quiz(true),
    { role: 'toolResult', toolName: 'probe', details: { kind: 'quiz', questionText: 'Q2', options: [], answers: [], correctIndices: [], correct: false, dontKnow: true } },
  ],
};

const graph = {
  propositions: [
    { id: 'n1', name: 'Context only', statement: 'A model uses only weights and prompt.', provenance: [{ chatId: 'chat_a', messageId: '' }] },
    { id: 'n2', name: 'Retrieval', statement: 'RAG selects text for the prompt.', provenance: [{ chatId: 'chat_a', messageId: '' }] },
    { id: 'n3', name: 'Other', statement: 'Unrelated.', provenance: [{ chatId: 'chat_b', messageId: '' }] },
  ],
  chains: [
    { id: 'c1', premises: ['n1'], conclusion: 'n2', provenance: [{ chatId: 'chat_a', messageId: '' }] },
    { id: 'c2', premises: ['n3'], conclusion: 'n2', provenance: [{ chatId: 'chat_b', messageId: '' }] },
  ],
  nodeSessions: { n1: ['chat_a'], n2: ['chat_a'], n3: ['chat_b'] },
};

const modelOutput = {
  boards: [
    { id: 'b1', type: 'bigIdea', caption: 'The big idea', title: 'RAG', text: 'Only the prompt is new.' },
    { id: 'b2', type: 'mistakes', caption: 'Watch out', items: [{ thought: 'Calls train it', truth: 'Calls only read weights', why: 'Serving never writes' }] },
  ],
  selfTest: [1, 2, 3, 4, 5].map(i => ({ question: `Q${i}?`, answer: `A${i}` })),
  checklist: ['Model sees weights plus prompt', 'Chunk before embedding', 'Same embedding model'],
};

test('collects only wrong graded answers, including "I don\'t know"', () => {
  const mistakes = notes.collectMistakes(session);
  assert.equal(mistakes.length, 2);
  assert.deepEqual(mistakes[0], { question: 'Where must new facts come from?', yourAnswer: 'Weights', correctAnswer: 'The prompt', explanation: 'Only the prompt changes per call.', confidence: 90, thinking: '' });
  assert.equal(mistakes[1].yourAnswer, "I don't know");
});

test('keeps only this lesson\'s propositions and chains', () => {
  const part = notes.collectGraph(graph, 'chat_a');
  assert.deepEqual(part.ideas.map(i => i.name), ['Context only', 'Retrieval']);
  assert.deepEqual(part.chains, [{ premises: ['Context only'], conclusion: 'Retrieval' }]);
});

test('prompt carries ideas, mistakes and transcript, and asks for boards', () => {
  const prompt = notes.buildPrompt({ session, graphPart: notes.collectGraph(graph, 'chat_a'), mistakes: notes.collectMistakes(session) });
  for (const piece of ['Context only: A model uses only weights', '1. Q: Where must new facts come from?', 'TEACHER: RAG puts text in the prompt.', 'LEARNER: teach me rag', '- Embeddings',
    '"boards"', '"checklist"', '"illustrations"', '"selfTest"', 'LESSON FIGURES', '*(beyond the lesson)*', '★', 'no coordinates']) assert.ok(prompt.includes(piece), piece);
  for (const type of BOARD_TYPES) assert.ok(prompt.includes(`"${type}"`), type);
  assert.ok(notes.SYSTEM_PROMPT.includes('Use ONLY facts, numbers'));
});

test('prompt asks for boards and never mentions mermaid', () => {
  const prompt = notes.buildPrompt({ session, graphPart: notes.collectGraph(graph, 'chat_a'), mistakes: [] });
  assert.doesNotMatch(prompt, /mermaid/i);
  assert.doesNotMatch(notes.SYSTEM_PROMPT, /mermaid/i);
});

test('parses fenced JSON and validates notes', () => {
  const parsed = notes.parseModelJson('```json\n' + JSON.stringify(modelOutput) + '\n```');
  const result = notes.validateNotes(parsed);
  assert.equal(result.selfTest.length, 5);
  assert.equal(result.checklist.length, 3);
  assert.deepEqual(result.boards.map(b => b.type), ['bigIdea', 'mistakes']);
  assert.equal(result.markdown, undefined);
  assert.throws(() => notes.validateNotes({ ...modelOutput, boards: [{ type: 'poster' }] }), /without boards/);
  assert.throws(() => notes.validateNotes({ ...modelOutput, selfTest: [] }), /self-test/);
  assert.throws(() => notes.validateNotes({ ...modelOutput, checklist: ['one'] }), /checklist/);
  assert.throws(() => notes.parseModelJson('no json here'), /expected format/);
});

test('summary check: prompt, validation and markdown', () => {
  const record = { title: 'Learn RAG', notes: notes.validateNotes(modelOutput) };
  const prompt = notes.buildSummaryCheckPrompt(record, 'RAG pastes chunks.');
  assert.ok(prompt.includes('2. Chunk before embedding') && prompt.includes('RAG pastes chunks.'));
  assert.ok(prompt.includes('Calls only read weights'), 'summary check prompt carries the boards outline');
  const check = notes.validateSummaryCheck({ items: [{ status: 'covered', note: 'Yes' }, { status: 'missed', note: 'Not mentioned' }, { status: 'partial', note: 'Vague' }], feedback: 'Add chunking.' }, record.notes.checklist);
  assert.deepEqual(check.items.map(i => i.point), record.notes.checklist);
  const md = notes.summaryCheckMarkdown({ summary: 'RAG pastes chunks.', ...check });
  for (const piece of ['> RAG pastes chunks.', '**1 of 3 points covered**, 1 partly', '| ✓ Covered | Model sees weights plus prompt | Yes |', '| ✗ Missed |', '**Next:** Add chunking.']) assert.ok(md.includes(piece), piece);
  assert.throws(() => notes.validateSummaryCheck({ items: [{ status: 'covered' }] }, record.notes.checklist), /every point/);
  assert.throws(() => notes.validateSummaryCheck({ items: [{ status: 'great' }, {}, {}] }, record.notes.checklist), /wrong format/);
});

test('figures: figure boards keep only available figures; bad SVG and unknown ids dropped', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#fff"/></svg>';
  const raw = {
    ...modelOutput,
    boards: [
      ...modelOutput.boards,
      { id: 'b3', type: 'figure', caption: 'Vectors', figure: 'fig1' },
      { id: 'b4', type: 'figure', caption: 'Chunks', figure: 'ill1' },
      { id: 'b5', type: 'figure', caption: 'Bad', figure: 'ill2' },
      { id: 'b6', type: 'figure', caption: 'Missing', figure: 'nope' },
    ],
    illustrations: [{ id: 'ill1', svg }, { id: 'ill2', svg: '<svg><script>alert(1)</script></svg>' }, { id: 'evil', svg }],
  };
  const notesOut = notes.validateNotes(raw, { lessonFigures: [{ id: 'fig1', brief: 'b', svg }, { id: 'fig2', brief: 'unused', svg }] });
  assert.deepEqual(notesOut.boards.filter(b => b.type === 'figure').map(b => [b.figure, b.caption]), [['fig1', 'Vectors'], ['ill1', 'Chunks']]);
  assert.deepEqual(Object.keys(notesOut.figures).sort(), ['fig1', 'ill1'], 'only placed figures are kept');
  assert.equal(notesOut.figures.fig1.source, 'lesson');
  assert.equal(notesOut.figures.ill1.source, 'claude');
  assert.equal(notes.cleanSvg('<svg viewBox="0 0 1 1"></svg>').startsWith('<svg xmlns='), true);
  assert.equal(notes.cleanSvg('<svg onload="x()"></svg>'), null);
  assert.equal(notes.cleanSvg('<div></div>'), null);
});

test('markdown download embeds board pictures in order with captions', () => {
  const svg = n => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text>board${n}</text></svg>`;
  const record = { title: 'Learn RAG', lessonDate: '2026-12-11', notes: notes.validateNotes(modelOutput), reviewDates: notes.reviewDates('2026-12-11'), summaryCheck: null };
  const md = notes.toMarkdown(record, { b1: svg(1), b2: svg(2) });
  const first = md.indexOf(`![The big idea](${notes.svgDataUri(svg(1))})`), second = md.indexOf(`![Watch out](${notes.svgDataUri(svg(2))})`);
  assert.ok(first > 0 && second > first, 'both boards embedded, in order');
  assert.ok(md.lastIndexOf('The big idea', first) < first && md.indexOf('### The big idea') >= 0 && md.indexOf('### The big idea') < first, 'caption precedes its picture');
  assert.doesNotMatch(md, /mermaid/i);
  assert.ok(md.trimEnd().endsWith('A5') && md.indexOf('## Answers') > second);
});

test('markdown download falls back to a board outline when its picture is missing', () => {
  const record = { title: 'Learn RAG', lessonDate: '2026-12-11', notes: notes.validateNotes(modelOutput), reviewDates: notes.reviewDates('2026-12-11'), summaryCheck: null };
  const md = notes.toMarkdown(record, {});
  assert.ok(md.includes('### Watch out') && md.includes('Calls only read weights'));
});

test('review dates are 1, 7 and 30 days after the lesson', () => {
  assert.deepEqual(notes.reviewDates('2026-12-11'), [{ days: 1, date: '2026-12-12' }, { days: 7, date: '2026-12-18' }, { days: 30, date: '2027-01-10' }]);
});

test('markdown: body hides answers, download adds summary check and answers last', () => {
  const record = { title: 'Learn RAG', lessonDate: '2026-12-11', notes: notes.validateNotes(modelOutput), reviewDates: notes.reviewDates('2026-12-11'), summaryCheck: null };
  const body = notes.bodyMarkdown(record);
  assert.ok(body.startsWith('## Test yourself') && body.includes('1. Q1?') && !body.includes('A1'));
  assert.ok(!notes.toMarkdown(record).includes('## Your summary'));
  record.summaryCheck = { summary: 'Mine.', items: record.notes.checklist.map(point => ({ point, status: 'covered', note: '' })), feedback: '' };
  const full = notes.toMarkdown(record);
  assert.ok(full.startsWith('# Learn RAG') && full.includes('Review: Tomorrow (2026-12-12)'));
  assert.ok(full.indexOf('## Your summary') > full.indexOf('## Test yourself') && full.indexOf('## Answers') > full.indexOf('## Your summary') && full.includes('A5'));
});

test('store saves, lists and refuses newer formats', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-'));
  try {
    const store = openStore(dir);
    store.put({ version: 1, chatId: 'chat_a', title: 'A', lessonDate: '2026-12-11', createdAt: '2026-12-11T00:00:00Z' });
    assert.equal(store.get('chat_a').title, 'A');
    assert.deepEqual(store.list().map(n => n.chatId), ['chat_a']);
    store.put({ version: 99, chatId: 'chat_b', title: 'B', createdAt: 'x' });
    assert.throws(() => store.get('chat_b'), /newer version/);
    store.remove('chat_a');
    assert.equal(store.get('chat_a'), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
