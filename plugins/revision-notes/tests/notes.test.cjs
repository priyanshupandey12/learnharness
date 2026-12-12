'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const notes = require('../src/notes.cjs');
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
  markdown: '# Learn RAG\n\n## The big idea\nOnly the prompt is new.\n\n## Watch out\n| What I thought | What\'s true | Why |\n|---|---|---|\n| Calls train it | Calls only read weights | Serving never writes |',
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

test('prompt carries ideas, mistakes, transcript and the section spec', () => {
  const prompt = notes.buildPrompt({ session, graphPart: notes.collectGraph(graph, 'chat_a'), mistakes: notes.collectMistakes(session) });
  for (const piece of ['Context only: A model uses only weights', '1. Q: Where must new facts come from?', 'TEACHER: RAG puts text in the prompt.', 'LEARNER: teach me rag', '- Embeddings',
    '## How it works', 'sequenceDiagram', '*Why:*', '## Worked example', '$$ formula $$', '**Where:**', '| Rule | When to use it | Why |', '| What I thought | What\'s true | Why |', '"checklist"', '## Mind map', '"mindmap"', 'autonumber', 'arrow N is step N', 'xychart-beta', '[[figure:ID|Short caption]]', '"illustrations"', 'LESSON FIGURES', '## From first principles', '## Terms', '| Term | Plain meaning | Example or analogy |', '## Use cases', '*(beyond the lesson)*']) assert.ok(prompt.includes(piece), piece);
  assert.ok(notes.SYSTEM_PROMPT.includes('Use ONLY facts, numbers'));
});

test('parses fenced JSON and validates notes', () => {
  const parsed = notes.parseModelJson('```json\n' + JSON.stringify(modelOutput) + '\n```');
  const result = notes.validateNotes(parsed);
  assert.equal(result.selfTest.length, 5);
  assert.equal(result.checklist.length, 3);
  assert.ok(result.markdown.startsWith('## The big idea'), 'model title is dropped');
  assert.throws(() => notes.validateNotes({ ...modelOutput, markdown: 'just text' }), /without sections/);
  assert.throws(() => notes.validateNotes({ ...modelOutput, selfTest: [] }), /self-test/);
  assert.throws(() => notes.validateNotes({ ...modelOutput, checklist: ['one'] }), /checklist/);
  assert.throws(() => notes.parseModelJson('no json here'), /expected format/);
});

test('summary check: prompt, validation and markdown', () => {
  const record = { title: 'Learn RAG', notes: notes.validateNotes(modelOutput) };
  const prompt = notes.buildSummaryCheckPrompt(record, 'RAG pastes chunks.');
  assert.ok(prompt.includes('2. Chunk before embedding') && prompt.includes('RAG pastes chunks.'));
  const check = notes.validateSummaryCheck({ items: [{ status: 'covered', note: 'Yes' }, { status: 'missed', note: 'Not mentioned' }, { status: 'partial', note: 'Vague' }], feedback: 'Add chunking.' }, record.notes.checklist);
  assert.deepEqual(check.items.map(i => i.point), record.notes.checklist);
  const md = notes.summaryCheckMarkdown({ summary: 'RAG pastes chunks.', ...check });
  for (const piece of ['> RAG pastes chunks.', '**1 of 3 points covered**, 1 partly', '| ✓ Covered | Model sees weights plus prompt | Yes |', '| ✗ Missed |', '**Next:** Add chunking.']) assert.ok(md.includes(piece), piece);
  assert.throws(() => notes.validateSummaryCheck({ items: [{ status: 'covered' }] }, record.notes.checklist), /every point/);
  assert.throws(() => notes.validateSummaryCheck({ items: [{ status: 'great' }, {}, {}] }, record.notes.checklist), /wrong format/);
});

test('figures: lesson and Claude figures placed, bad SVG and unknown ids dropped', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#fff"/></svg>';
  const raw = {
    ...modelOutput,
    markdown: '## The big idea\nX\n[[figure:fig1|Vectors]]\n\n```ts\n[[figure:ill1]]\n```\n[[figure:ill1|Chunks]]\n[[figure:ill2|Bad]]\n[[figure:nope|Missing]]',
    illustrations: [{ id: 'ill1', svg }, { id: 'ill2', svg: '<svg><script>alert(1)</script></svg>' }, { id: 'evil', svg }],
  };
  const notesOut = notes.validateNotes(raw, { lessonFigures: [{ id: 'fig1', brief: 'b', svg }, { id: 'fig2', brief: 'unused', svg }] });
  assert.deepEqual(Object.keys(notesOut.figures).sort(), ['fig1', 'ill1']);
  assert.equal(notesOut.figures.fig1.source, 'lesson');
  assert.equal(notesOut.figures.ill1.source, 'claude');
  const parts = notes.splitFigures(notesOut.markdown, notesOut.figures);
  assert.deepEqual(parts.filter(p => p.type === 'figure').map(p => [p.id, p.caption]), [['fig1', 'Vectors'], ['ill1', 'Chunks']]);
  assert.ok(parts.some(p => p.type === 'markdown' && p.text.includes('[[figure:ill1]]')), 'placeholders inside code stay as code');
  assert.ok(!parts.some(p => p.type === 'markdown' && /figure:(ill2|nope)\|/.test(p.text)), 'unknown placeholders are removed');
  assert.equal(notes.cleanSvg('<svg viewBox="0 0 1 1"></svg>').startsWith('<svg xmlns='), true);
  assert.equal(notes.cleanSvg('<svg onload="x()"></svg>'), null);
  assert.equal(notes.cleanSvg('<div></div>'), null);
  const record = { title: 'T', lessonDate: '2026-12-11', notes: notesOut, reviewDates: notes.reviewDates('2026-12-11'), summaryCheck: null };
  const md = notes.toMarkdown(record);
  assert.ok(md.includes('![Vectors](data:image/svg+xml;charset=utf-8,%3Csvg') && !md.includes('[[figure:fig1'));
});

test('review dates are 1, 7 and 30 days after the lesson', () => {
  assert.deepEqual(notes.reviewDates('2026-12-11'), [{ days: 1, date: '2026-12-12' }, { days: 7, date: '2026-12-18' }, { days: 30, date: '2027-01-10' }]);
});

test('markdown: body hides answers, download adds summary check and answers last', () => {
  const record = { title: 'Learn RAG', lessonDate: '2026-12-11', notes: notes.validateNotes(modelOutput), reviewDates: notes.reviewDates('2026-12-11'), summaryCheck: null };
  const body = notes.bodyMarkdown(record);
  assert.ok(body.startsWith('## The big idea') && body.includes('## Test yourself') && !body.includes('A1'));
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
