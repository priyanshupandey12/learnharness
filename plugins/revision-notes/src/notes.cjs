'use strict';
const { validateBoards, boardsText } = require('./boards.cjs');
// Pure helpers: read a lesson record + graph, build the model prompt, validate
// the model's JSON, and render notes as Markdown. No I/O here.

const MAX_TRANSCRIPT_CHARS = 120000;
const REVIEW_OFFSETS_DAYS = [1, 7, 30];

const textOf = content => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(p => p && p.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n');
};

const optionLabels = (details, indices) => (Array.isArray(indices) ? indices : [])
  .map(i => (details.options ?? []).find(o => o.index === i)?.label)
  .filter(Boolean);

/** Graded questions the learner answered wrong, straight from saved tool results. */
function collectMistakes(session) {
  const mistakes = [];
  for (const message of session.messages ?? []) {
    if (message.role !== 'toolResult') continue;
    const d = message.details;
    if (!d || typeof d !== 'object' || d.kind !== 'quiz' || d.correct !== false) continue;
    if (typeof d.questionText !== 'string') continue;
    const chosen = (d.answers ?? []).map(a => a?.label).filter(Boolean);
    mistakes.push({
      question: d.questionText,
      yourAnswer: d.dontKnow ? "I don't know" : chosen.join('; ') || '(no answer)',
      correctAnswer: optionLabels(d, d.correctIndices).join('; '),
      explanation: typeof d.explanation === 'string' ? d.explanation : '',
      confidence: typeof d.confidence === 'number' ? d.confidence : null,
      thinking: typeof d.thinking === 'string' ? d.thinking : '',
    });
  }
  return mistakes;
}

/** Propositions and chains the extraction pipeline attributed to this lesson. */
function collectGraph(graph, chatId) {
  const propositions = (graph?.propositions ?? []).filter(p => (graph.nodeSessions?.[p.id] ?? []).includes(chatId)
    || (p.provenance ?? []).some(point => point.chatId === chatId));
  const ids = new Set(propositions.map(p => p.id));
  const name = id => propositions.find(p => p.id === id)?.name;
  const chains = (graph?.chains ?? [])
    .filter(c => (c.provenance ?? []).some(point => point.chatId === chatId) && ids.has(c.conclusion) && c.premises.every(id => ids.has(id)))
    .map(c => ({ premises: c.premises.map(name), conclusion: name(c.conclusion) }));
  return { ideas: propositions.map(p => ({ name: p.name, statement: p.statement })), chains };
}

/** The lesson as readable text: learner turns, teacher prose and questions. */
function renderTranscript(session) {
  const lines = [];
  for (const m of session.messages ?? []) {
    if (m.role === 'user') { const t = textOf(m.content).trim(); if (t) lines.push(`LEARNER: ${t}`); }
    else if (m.role === 'assistant') {
      for (const part of Array.isArray(m.content) ? m.content : []) {
        if (part?.type === 'text' && part.text?.trim()) lines.push(`TEACHER: ${part.text.trim()}`);
        else if (part?.type === 'toolCall' && part.name === 'send_to_user' && typeof part.arguments?.message === 'string') lines.push(`TEACHER: ${part.arguments.message.trim()}`);
      }
    } else if (m.role === 'toolResult' && m.details && typeof m.details === 'object' && typeof m.details.questionText === 'string') {
      const d = m.details;
      const chosen = (d.answers ?? []).map(a => a?.label ?? a?.text).filter(Boolean).join('; ');
      lines.push(`QUESTION: ${d.questionText}\nLEARNER ANSWERED: ${chosen || '(free text or none)'}${d.correct === true ? ' (correct)' : d.correct === false ? ' (wrong)' : ''}`);
    }
  }
  let text = lines.join('\n\n');
  if (text.length > MAX_TRANSCRIPT_CHARS) {
    const half = MAX_TRANSCRIPT_CHARS / 2;
    text = `${text.slice(0, half)}\n\n[… middle of the lesson omitted for length …]\n\n${text.slice(-half)}`;
  }
  return text;
}

function planTopics(session) {
  return (session.tree?.nodes ?? []).map(n => n?.title).filter(t => typeof t === 'string');
}

const NOTES_FORMAT = 6;
const CHECK_STATUSES = ['covered', 'partial', 'missed'];

const SYSTEM_PROMPT = `You write revision notes for one finished lesson: the kind of short, fully visual cheat sheet a top student makes to teach themselves the topic again. Notes TEACH the subject; they are not a report about the lesson.

Rules:
- Plain, direct English. Short lines. No filler, no "in this lesson", no "the learner".
- Use ONLY facts, numbers, formulas, examples and rules that appear in the lesson transcript. Never add numbers, thresholds or rules from general knowledge, even if true.
- Two exceptions, in the "Terms" and "Use cases" sections only: you may add definitions and real-world uses from general knowledge, but mark every such item with the tag "*(beyond the lesson)*". Never present them as taught.
- Build everything from first principles: start from the most basic facts and show how each idea follows from earlier ones. Never use a technical term before it is defined, either in the text or in "Terms".
- Show, don't tell: everything becomes a drawn board with short labels. No sentence longer than 20 words.
- Reply with ONE JSON object and nothing else.`;

const NOTES_SPEC = `The "boards" field holds the notes as a list of BOARDS: pictures the app draws by hand. You describe only WHAT is on each board and how things connect; the app places everything, so give no coordinates, sizes or colours, and no diagram code or Markdown tables. Every label is 1-6 plain words; card and note text is at most 20 words.

Each board is an object with "id" ("b1", "b2", ... in order), "type", a "caption" (one short line saying what the picture shows) and the fields of its type. Use these boards in this order; leave out a board marked optional when the lesson gives nothing for it:

1. "bigIdea": {"title": "the topic in 1-6 words", "text": "the one thing to remember, one sentence"}.
2. "mindMap": {"root": "topic", "branches": [{"label": "...", "leaves": ["...", "..."]}]} with 3-6 branches and at most 4 leaves each.
3. "conceptMap": {"nodes": [{"id": "a", "label": "..."}], "links": [{"from": "a", "to": "b", "label": "1-3 words, like causes or part of"}], "path": ["a", "c", "f"]} with 4-12 nodes built from the KEY IDEAS above. "path" is the first-principles chain: the node ids, in order, that rebuild the topic from basic facts to the main idea, the way the lesson's questions led there. Use the lesson's reasoning chains where they exist.
4. "process": {"lanes": ["App", "Model", "Database"], "steps": [{"label": "...", "why": "what this step is for, or what breaks without it", "lane": "one of lanes", "code": "optional, at most 8 short lines, only if the lesson used code here"}]} for how the main technique works, at most 10 steps in order. "lanes" are the parts that talk to each other; use [] when there is only one.
5. "cards" titled "Key concepts": {"title": "Key concepts", "cards": [{"title": "...", "text": "what it is and why it matters"}]} with 5-8 cards.
6. "cards" titled "Terms": every technical term, acronym, library or tool name in the lesson or these notes, sorted alphabetically. "text" explains it from simpler ideas a beginner knows, plus one tiny example or analogy. Set "star": true (the app marks it ★) when the learner got a question about it wrong or seemed unsure. If the lesson only mentioned the term without explaining it, end its text with "*(beyond the lesson)*".
7. "example": {"steps": [{"label": "...", "result": "real values: numbers, scores, text"}]} tracing ONE concrete example through the process. Reuse the lesson's example or numbers; if you must invent input values, keep them small and say "for example".
8. "chart" (optional): {"unit": "...", "bars": [{"label": "...", "value": 0.91}]} only where the lesson compares numbers, using only the lesson's numbers.
9. "cards" titled "Formulas" (optional): one card per formula taught; "mono" holds the formula, "text" says what each symbol means and a tiny worked calculation.
10. "cards" titled "Rules of thumb" (optional): only rules, defaults and numbers stated in the lesson; "text" says when to use it and why.
11. "cards" titled "Use cases": 3-6 real-world uses of the main idea; the lesson's own examples first, other common uses ending with "*(beyond the lesson)*". Add a last card "When NOT to use it" if there is a clear limit.
12. "mistakes" (optional: only if the learner got questions wrong): {"items": [{"thought": "the wrong belief, in first person", "truth": "what is true", "why": "why it holds"}]} with 3-6 items, merging mistakes that share a root cause.

FIGURES: a "figure" board {"figure": "ID"} shows a picture; put it right after the board it explains.
- LESSON FIGURES listed above are diagrams the teacher already drew; use each relevant one once (IDs fig1, fig2, ...).
- Also draw 1-3 NEW illustrations in "illustrations" for important ideas no board already shows well (for example a picture of the data, a before/after, an analogy), and place them the same way (IDs ill1, ill2, ...).
- Illustration rules: one standalone <svg> with xmlns="http://www.w3.org/2000/svg", a viewBox, width at most 760 and height at most 480, a white background rect, dark text at least 14px in a sans-serif font, clear labels, at most 3 colours plus grey. No scripts, no external images or fonts, no foreignObject, no animation. Keep each under 8000 characters. Accuracy beats decoration: every label and number must match the lesson.

Do not add any other boards; the app adds self-test questions, the summary check and review dates itself.`;

function buildPrompt({ session, graphPart, mistakes, figures = [] }) {
  return [
    `LESSON FIGURES (diagrams drawn during the lesson):\n${figures.length ? figures.map(f => `- ${f.id}: ${f.brief}`).join('\n') : '(none)'}`,
    `LESSON TITLE: ${session.title}`,
    `PLAN TOPICS:\n${planTopics(session).map(t => `- ${t}`).join('\n') || '(none)'}`,
    `KEY IDEAS EXTRACTED FROM THIS LESSON:\n${graphPart.ideas.length ? graphPart.ideas.map(i => `- ${i.name}: ${i.statement}`).join('\n') : '(none yet; use the transcript)'}`,
    `REASONING CHAINS (premises jointly imply the conclusion):\n${graphPart.chains.length ? graphPart.chains.map(c => `- ${c.premises.join(' + ')} => ${c.conclusion}`).join('\n') : '(none)'}`,
    `QUESTIONS THE LEARNER GOT WRONG:\n${mistakes.length ? mistakes.map((m, i) => `${i + 1}. Q: ${oneLine(m.question)}\n   Their answer: ${m.yourAnswer}\n   Correct: ${m.correctAnswer}\n   Explanation: ${m.explanation}`).join('\n') : '(none)'}`,
    `TRANSCRIPT:\n${renderTranscript(session)}`,
    NOTES_SPEC,
    `Return JSON with exactly these fields:
{
  "boards": [{"id": "b1", "type": "bigIdea", "caption": "...", "title": "...", "text": "..."}],
  "selfTest": [{"question": "a recall or explain question, not multiple choice", "answer": "short model answer, 1-2 sentences"}],
  "checklist": ["5-8 must-know points from the lesson, each a short statement; the learner's own summary will be checked against these"],
  "illustrations": [{"id": "ill1", "svg": "<svg ...>...</svg>"}]
}
Exactly 5 selfTest items; prefer "why" and "what happens if" questions, and include at least one on a mistake.`,
  ].join('\n\n');
}

const str = (v, field, max = 2000) => {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`Model output is missing ${field}.`);
  return v.trim().slice(0, max);
};

function parseModelJson(text) {
  const cleaned = String(text ?? '').replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The model did not return notes in the expected format.');
  try { return JSON.parse(cleaned.slice(start, end + 1)); }
  catch { throw new Error('The model returned notes that could not be read.'); }
}

const MAX_SVG_CHARS = 120000;

/** A standalone SVG document, or null. Figures are shown as <img>, so scripts never run. */
function cleanSvg(svg) {
  if (typeof svg !== 'string' || svg.length > MAX_SVG_CHARS) return null;
  const text = svg.trim().replace(/^<\?xml[^>]*>\s*/, '');
  if (!/^<svg[\s>]/.test(text) || !/<\/svg>\s*$/.test(text)) return null;
  if (/<script|<foreignObject|\son\w+\s*=/i.test(text)) return null;
  return /xmlns=/.test(text.slice(0, 400)) ? text : text.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
}

const svgDataUri = svg => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

function validateNotes(raw, { lessonFigures = [] } = {}) {
  if (!raw || typeof raw !== 'object') throw new Error('The model returned empty notes.');
  const available = {};
  for (const f of lessonFigures) available[f.id] = { svg: f.svg, source: 'lesson' };
  for (const item of Array.isArray(raw.illustrations) ? raw.illustrations.slice(0, 4) : []) {
    const id = typeof item?.id === 'string' && /^ill\d{1,2}$/.test(item.id) ? item.id : null;
    const svg = cleanSvg(item?.svg);
    if (id && svg && !available[id]) available[id] = { svg, source: 'claude' };
  }
  const boards = validateBoards(raw.boards, { figureIds: new Set(Object.keys(available)) });
  // Keep only figures the boards actually place.
  const figures = {};
  for (const b of boards) if (b.type === 'figure') figures[b.figure] = available[b.figure];
  if (!Array.isArray(raw.selfTest) || !raw.selfTest.length) throw new Error('Model output is missing self-test questions.');
  const checklist = (Array.isArray(raw.checklist) ? raw.checklist : []).filter(c => typeof c === 'string' && c.trim()).map(c => c.trim().slice(0, 300)).slice(0, 10);
  if (checklist.length < 3) throw new Error('Model output is missing the summary checklist.');
  return {
    boards,
    selfTest: raw.selfTest.slice(0, 8).map(q => ({ question: str(q?.question, 'self-test question'), answer: str(q?.answer, 'self-test answer') })),
    checklist,
    figures,
  };
}

const SUMMARY_SYSTEM_PROMPT = `You check a learner's own summary of a lesson against a checklist of must-know points. Be fair: credit an idea when it is clearly expressed in the learner's own words, even briefly. Do not credit an idea that is only hinted at. Reply with ONE JSON object and nothing else.`;

function buildSummaryCheckPrompt(record, summary) {
  return `LESSON: ${record.title}

NOTES (for context):
${boardsText(record.notes.boards)}

CHECKLIST (numbered):
${record.notes.checklist.map((c, i) => `${i + 1}. ${c}`).join('\n')}

LEARNER'S SUMMARY:
${summary}

Return JSON:
{
  "items": [{"status": "covered | partial | missed", "note": "under 20 words: what they said, or what is missing or wrong"}],
  "feedback": "1-2 sentences: the most important thing to fix or add"
}
"items" has exactly one entry per checklist point, in the same order. If the summary states something wrong, mark that point "partial" or "missed" and say what is wrong in the note.`;
}

function validateSummaryCheck(raw, checklist) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) throw new Error('The summary check came back in the wrong format.');
  if (raw.items.length !== checklist.length) throw new Error('The summary check did not cover every point.');
  return {
    items: checklist.map((point, i) => {
      const item = raw.items[i] ?? {};
      if (!CHECK_STATUSES.includes(item.status)) throw new Error('The summary check came back in the wrong format.');
      return { point, status: item.status, note: typeof item.note === 'string' ? item.note.trim().slice(0, 300) : '' };
    }),
    feedback: typeof raw.feedback === 'string' ? raw.feedback.trim().slice(0, 1000) : '',
  };
}

function reviewDates(fromIso) {
  const base = new Date(fromIso);
  const start = Number.isNaN(base.getTime()) ? new Date() : base;
  return REVIEW_OFFSETS_DAYS.map(days => {
    const d = new Date(start); d.setDate(d.getDate() + days);
    return { days, date: d.toISOString().slice(0, 10) };
  });
}

// Saved question text can hold real newlines or literal "\n" escapes.
const oneLine = text => String(text).replace(/\\n/g, '\n').replace(/\s*\n\s*/g, ' ').trim();

const reviewLabel = days => (days === 1 ? 'Tomorrow' : days === 7 ? 'In 1 week' : days === 30 ? 'In 1 month' : `In ${days} days`);
const reviewLine = record => record.reviewDates.map(r => `${reviewLabel(r.days)} (${r.date})`).join(' · ');
const STATUS_MARK = { covered: '✓', partial: '◐', missed: '✗' };
const STATUS_LABEL = { covered: 'Covered', partial: 'Partly', missed: 'Missed' };

/** The self-test questions, without answers. */
function bodyMarkdown(record) {
  const out = ['## Test yourself', ''];
  record.notes.selfTest.forEach((q, i) => out.push(`${i + 1}. ${q.question}`));
  return out.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

function answersMarkdown(record) {
  return record.notes.selfTest.map((q, i) => `${i + 1}. **${q.question}**\n   ${q.answer}`).join('\n');
}

function summaryCheckMarkdown(check) {
  const count = s => check.items.filter(i => i.status === s).length;
  const rows = check.items.map(i => `| ${STATUS_MARK[i.status]} ${STATUS_LABEL[i.status]} | ${i.point.replace(/\|/g, '\\|')} | ${i.note.replace(/\|/g, '\\|')} |`);
  return [
    `> ${check.summary.replace(/\n/g, '\n> ')}`, '',
    `**${count('covered')} of ${check.items.length} points covered**${count('partial') ? `, ${count('partial')} partly` : ''}.`, '',
    '| | Must-know point | Your summary |', '|---|---|---|', ...rows,
    ...(check.feedback ? ['', `**Next:** ${check.feedback}`] : []),
  ].join('\n');
}

const altText = caption => String(caption ?? '').replace(/[[\]]/g, '');

/** One board as Markdown: its drawn picture (boardSvgs from the browser), a figure, or a text outline. */
function boardMarkdown(board, record, boardSvgs) {
  const svg = board.type === 'figure' ? record.notes.figures[board.figure]?.svg : boardSvgs[board.id];
  const heading = `### ${board.caption || board.type}`;
  if (svg) return [heading, '', `![${altText(board.caption)}](${svgDataUri(svg)})`].join('\n');
  return [heading, '', '```text', boardsText([board]).split('\n').slice(1).join('\n'), '```'].join('\n');
}

/** Complete Markdown file for download. boardSvgs: board id → SVG drawn in the browser. */
function toMarkdown(record, boardSvgs = {}) {
  return [
    `# ${record.title}`, '', `*Lesson date: ${record.lessonDate} · Review: ${reviewLine(record)}*`, '',
    record.notes.boards.map(board => boardMarkdown(board, record, boardSvgs)).join('\n\n'), '',
    bodyMarkdown(record).trim(),
    ...(record.summaryCheck ? ['', '## Your summary', '', summaryCheckMarkdown(record.summaryCheck)] : []),
    '', '## Answers', '', answersMarkdown(record), '',
  ].join('\n');
}

module.exports = {
  NOTES_FORMAT, planTopics, oneLine, collectMistakes, collectGraph, renderTranscript, buildPrompt, SYSTEM_PROMPT,
  parseModelJson, validateNotes, SUMMARY_SYSTEM_PROMPT, buildSummaryCheckPrompt, validateSummaryCheck,
  reviewDates, reviewLabel, reviewLine, bodyMarkdown, answersMarkdown, summaryCheckMarkdown, toMarkdown,
  cleanSvg, svgDataUri,
};
