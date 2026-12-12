'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const iv = require('../src/interview.cjs');

const session = {
  id: 'chat_a', title: 'Learn RAG',
  tree: { nodes: [{ id: 'x', title: 'Embeddings' }] },
  messages: [
    { role: 'user', content: 'teach me rag' },
    { role: 'assistant', content: [{ type: 'text', text: 'RAG puts text in the prompt.' }] },
    { role: 'toolResult', details: { kind: 'quiz', questionText: 'Where do\\nnew facts come from?', options: [{ index: 1, label: 'Weights' }, { index: 2, label: 'The prompt' }], answers: [{ label: 'Weights' }], correctIndices: [2], correct: false } },
  ],
};
const graph = {
  propositions: [{ id: 'n1', name: 'Context only', statement: 'A model uses only weights and prompt.', provenance: [{ chatId: 'chat_a' }] }],
  chains: [], nodeSessions: { n1: ['chat_a'] },
};
const report = {
  results: [
    { question: 'Q1', rating: 'strong', feedback: 'Good.', strongAnswer: 'A1' },
    { question: 'Q2', rating: 'missed', feedback: 'Wrong.', strongAnswer: 'A2' },
    { question: 'Q3', rating: 'partial', feedback: 'Vague.', strongAnswer: 'A3' },
  ],
  overall: 'Decent.', revise: ['Chunking'],
};

test('lesson briefing covers ideas, mistakes and transcript', () => {
  const text = iv.lessonBriefing(session, graph);
  for (const piece of [`${iv.LESSON_QUESTIONS}-question`, 'Context only: A model uses only weights', 'Where do new facts come from? (they answered: Weights; correct: The prompt)', 'TEACHER: RAG puts text in the prompt.', '- Embeddings', 'Begin the interview now.']) assert.ok(text.includes(piece), piece);
});

test('prep briefing includes role, topic and optional lessons', () => {
  const bare = iv.prepBriefing({ role: 'AI engineer', topic: 'RAG', lessons: [] });
  assert.ok(bare.includes('Role: AI engineer') && bare.includes('Topic: RAG') && bare.includes('No lesson background'));
  assert.ok(bare.includes(`${iv.PREP_QUESTIONS}-question`));
  assert.ok(iv.prepBriefing({ role: 'r', topic: 't', lessons: [{ session, graph }] }).includes('Lesson: Learn RAG'));
});

test('conversation hides the briefing and tool calls', () => {
  const messages = [
    { role: 'user', content: 'BRIEFING …' },
    { role: 'assistant', content: [{ type: 'text', text: 'Hi. Question 1 of 6: why?' }] },
    { role: 'user', content: [{ type: 'text', text: 'Because.' }] },
    { role: 'assistant', content: [{ type: 'toolCall', name: iv.FINISH_TOOL, arguments: report }] },
    { role: 'toolResult', content: [{ type: 'text', text: 'Report saved.' }] },
  ];
  assert.deepEqual(iv.conversation(messages), [{ who: 'interviewer', text: 'Hi. Question 1 of 6: why?' }, { who: 'you', text: 'Because.' }]);
  assert.deepEqual(iv.findReport(messages), report);
  assert.equal(iv.findReport(messages.slice(0, 3)), null);
});

test('report markdown has score, each answer and revise list', () => {
  const md = iv.reportMarkdown({ title: 'Learn RAG', createdAt: '2026-12-12T10:00:00Z' }, report);
  assert.equal(iv.scoreLine(report), '1 strong · 1 partial · 1 missed');
  for (const piece of ['# Mock interview: Learn RAG', '**Score:** 1 strong · 1 partial · 1 missed', '## 2. Missed', '**A strong answer:** A3', '- Chunking']) assert.ok(md.includes(piece), piece);
});

test('finish tool schema requires valid ratings', () => {
  assert.deepEqual(iv.FINISH_TOOL_SCHEMA.properties.results.items.properties.rating.enum, ['strong', 'partial', 'missed']);
  assert.ok(iv.INSTRUCTIONS.includes(iv.FINISH_TOOL));
});
