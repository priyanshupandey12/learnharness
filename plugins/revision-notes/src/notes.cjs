'use strict';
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

const NOTES_FORMAT = 5;
const MAX_NOTES_MARKDOWN = 30000;
const CHECK_STATUSES = ['covered', 'partial', 'missed'];

const SYSTEM_PROMPT = `You write revision notes for one finished lesson: the kind of short, visual cheat sheet a top student makes to teach themselves the topic again. Notes TEACH the subject; they are not a report about the lesson.

Rules:
- Plain, direct English. Short lines. No filler, no "in this lesson", no "the learner".
- Use ONLY facts, numbers, formulas, examples and rules that appear in the lesson transcript. Never add numbers, thresholds or rules from general knowledge, even if true.
- Two exceptions, in the "Terms" and "Use cases" sections only: you may add definitions and real-world uses from general knowledge, but mark every such item with the tag "*(beyond the lesson)*". Never present them as taught.
- Build everything from first principles: start from the most basic facts and show how each idea follows from earlier ones. Never use a technical term before it is defined, either in the text or in "Terms".
- Prefer tables, numbered steps, diagrams and short code over paragraphs. No paragraph longer than 2 sentences.
- Reply with ONE JSON object and nothing else.`;

const NOTES_SPEC = `The "markdown" field holds the notes, using exactly these sections in this order (## headings). Leave out a section marked optional when the lesson gives nothing for it.

## The big idea
1-2 sentences: the one thing to remember.

## From first principles
A numbered chain of 4-8 short lines that rebuilds the topic from the ground up, the way the lesson's questions led there:
1. Start with the basic facts everything rests on (things a beginner can accept without the topic's jargon).
2. Each next line follows from the lines before it, and says which: "From 1 and 2: ..." or "So ...".
3. End at the main idea or technique of the lesson.
Every line is one sentence. Use the lesson's reasoning chains where they exist.

## Mind map
One \`\`\`mermaid block: "mindmap" with the topic as root, 3-6 branches, at most 4 leaves per branch. Labels are 1-4 plain words: no parentheses, brackets, quotes, colons or other punctuation. Indent with two spaces per level.

## Concept map
One \`\`\`mermaid block: "flowchart TD" with 6-10 nodes showing how the ideas lead to each other. Node ids are single letters/words; every label is in double quotes and at most 6 words; edge labels are 1-3 words in |"..."|. No parentheses or quotes inside labels. No styling lines.

## Key concepts
A table | Concept | What it is | Why it matters | with 5-8 rows; each cell at most 20 words.

## Terms
A glossary of EVERY technical term, acronym, library or tool name that appears in the lesson or in these notes, including ones the lesson used without explaining (for example names mentioned in passing). A table | Term | Plain meaning | Example or analogy |, sorted alphabetically:
- "Plain meaning" explains the term from simpler ideas a beginner already knows, in at most 25 words, without using other undefined jargon.
- "Example or analogy" is one short concrete example or everyday comparison.
- Start a term with "★ " when the learner got a question about it wrong or seemed unsure of it in the lesson.
- If the lesson only mentioned the term without explaining it, end its meaning with "*(beyond the lesson)*".

## How it works
1. First a \`\`\`mermaid diagram of the process itself (not a repeat of the concept map), with EVERY step below drawn and numbered:
   - When several parts talk to each other (for example app, model, database), use "sequenceDiagram" and put "autonumber" on the line right after it. Each numbered step below is exactly ONE arrow, in the same order, so arrow N is step N. Mark phases (for example indexing vs query) with "Note over A,B: Phase name" lines, which are not numbered.
   - Otherwise use "flowchart LR" whose node labels start with the step number, like A["1. Chunk"].
   - At most 10 steps. Participant names and labels are short plain words, no quotes, colons, semicolons or parentheses inside message text.
2. Then numbered steps whose numbers match the diagram exactly. Each step is formatted as:
   **N. Step name**: what happens, in one line.
   *Why:* what this step is for, or what breaks if you skip it, in one line.
   If the lesson used code for this step, follow it with a small code block (at most 8 lines, each under 70 characters) in the lesson's language. Comment the important lines. If the snippet calls a helper that is not defined in it, add a comment saying what that helper does.
   Do not put one big code block at the end.

## Worked example
Trace ONE concrete example through the steps above with real values: the input, what each step produces (numbers, scores, text), and the final output. Reuse an example or numbers from the lesson when it has them; if you must invent input values, keep them small and say "for example". A numbered list or a table with columns | Step | Result |.

## Use cases
A table | Use case | How the idea is used | Why it fits | with 3-6 rows of real-world uses of the lesson's main idea or technique. Use the lesson's own examples first; add common real-world uses the lesson did not mention, ending their "Use case" cell with "*(beyond the lesson)*". Each cell at most 20 words. Add one final row "When NOT to use it" if the lesson or common practice gives a clear limit.

## Formulas (optional)
For each formula taught in the lesson, a card:
### Formula name
$$ formula $$
- **Where:** one bullet per symbol, saying what it means.
- **Example:** a small calculation with real numbers, worked step by step, ending with the result and what it means.

## Rules of thumb (optional)
A table | Rule | When to use it | Why | with only rules, defaults and numbers stated in the lesson.

## Watch out (optional: only if the learner got questions wrong)
A table | What I thought | What's true | Why | with 3-6 rows based on the questions the learner got wrong, merging mistakes that share a root cause. "What I thought" is written in first person as the wrong belief; "Why" explains briefly why the true statement holds.

CHARTS: where the lesson compares numbers (for example sizes, scores, costs), you may add ONE \`\`\`mermaid "xychart-beta" chart (bar or line) in the section it explains, using only the lesson's numbers. Titles and axis labels in double quotes, short. Skip it when there is nothing numeric to compare.

FIGURES: place a figure on its own line as [[figure:ID|Short caption]] in the section it explains, right after the text it illustrates.
- LESSON FIGURES listed above are diagrams the teacher already drew; use each relevant one once (IDs fig1, fig2, ...).
- Also draw 1-3 NEW illustrations in "illustrations" for important ideas that no lesson figure or Mermaid diagram already shows well (for example a picture of the data, a before/after, an analogy), and place them the same way (IDs ill1, ill2, ...).
- Illustration rules: one standalone <svg> with xmlns="http://www.w3.org/2000/svg", a viewBox, width at most 760 and height at most 480, a white background rect, dark text at least 14px in a sans-serif font, clear labels, at most 3 colours plus grey. No scripts, no external images or fonts, no foreignObject, no animation. Keep each under 8000 characters. Accuracy beats decoration: every label and number must match the lesson.

Keep the prose short. Do not add any other sections; the app adds self-test questions, the summary check and review dates itself.`;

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
  "markdown": "the notes as described above",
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
const FIGURE_LINE = /^\[\[figure:([A-Za-z0-9_-]{1,20})(?:\|([^\]\n]*))?\]\]\s*$/;

/** A standalone SVG document, or null. Figures are shown as <img>, so scripts never run. */
function cleanSvg(svg) {
  if (typeof svg !== 'string' || svg.length > MAX_SVG_CHARS) return null;
  const text = svg.trim().replace(/^<\?xml[^>]*>\s*/, '');
  if (!/^<svg[\s>]/.test(text) || !/<\/svg>\s*$/.test(text)) return null;
  if (/<script|<foreignObject|\son\w+\s*=/i.test(text)) return null;
  return /xmlns=/.test(text.slice(0, 400)) ? text : text.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
}

const svgDataUri = svg => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Split notes into Markdown runs and figure slots (placeholders on their own line, outside code). */
function splitFigures(markdown, figures = {}) {
  const parts = [];
  let buffer = [], inFence = false;
  const flush = () => { if (buffer.join('').trim()) parts.push({ type: 'markdown', text: buffer.join('\n') }); buffer = []; };
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const match = !inFence && FIGURE_LINE.exec(line.trim());
    if (match && figures[match[1]]) { flush(); parts.push({ type: 'figure', id: match[1], caption: (match[2] ?? '').trim() || figures[match[1]].caption || '' }); }
    else if (!match) buffer.push(line);
  }
  flush();
  return parts;
}

function validateNotes(raw, { lessonFigures = [] } = {}) {
  if (!raw || typeof raw !== 'object') throw new Error('The model returned empty notes.');
  const markdown = str(raw.markdown, 'notes', MAX_NOTES_MARKDOWN)
    .replace(/^#\s+.*\n+/, '') // the app shows its own title
    .replace(/\n{3,}/g, '\n\n');
  const available = {};
  for (const f of lessonFigures) available[f.id] = { svg: f.svg, source: 'lesson' };
  for (const item of Array.isArray(raw.illustrations) ? raw.illustrations.slice(0, 4) : []) {
    const id = typeof item?.id === 'string' && /^ill\d{1,2}$/.test(item.id) ? item.id : null;
    const svg = cleanSvg(item?.svg);
    if (id && svg && !available[id]) available[id] = { svg, source: 'claude' };
  }
  // Keep only figures the notes actually place.
  const figures = {};
  for (const part of splitFigures(markdown, available)) if (part.type === 'figure') figures[part.id] = available[part.id];
  if (!/^##\s/m.test(markdown)) throw new Error('The model returned notes without sections.');
  if (!Array.isArray(raw.selfTest) || !raw.selfTest.length) throw new Error('Model output is missing self-test questions.');
  const checklist = (Array.isArray(raw.checklist) ? raw.checklist : []).filter(c => typeof c === 'string' && c.trim()).map(c => c.trim().slice(0, 300)).slice(0, 10);
  if (checklist.length < 3) throw new Error('Model output is missing the summary checklist.');
  return {
    markdown,
    selfTest: raw.selfTest.slice(0, 8).map(q => ({ question: str(q?.question, 'self-test question'), answer: str(q?.answer, 'self-test answer') })),
    checklist,
    figures,
  };
}

const SUMMARY_SYSTEM_PROMPT = `You check a learner's own summary of a lesson against a checklist of must-know points. Be fair: credit an idea when it is clearly expressed in the learner's own words, even briefly. Do not credit an idea that is only hinted at. Reply with ONE JSON object and nothing else.`;

function buildSummaryCheckPrompt(record, summary) {
  return `LESSON: ${record.title}

NOTES (for context):
${record.notes.markdown}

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

/** Notes body without title, answers, summary check or review line. */
function bodyMarkdown(record) {
  const out = [record.notes.markdown, '', '## Test yourself', ''];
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

/** Complete Markdown file for download. */
function toMarkdown(record) {
  return [
    `# ${record.title}`, '', `*Lesson date: ${record.lessonDate} · Review: ${reviewLine(record)}*`, '',
    splitFigures(bodyMarkdown(record), record.notes.figures).map(p => (p.type === 'figure' ? `![${p.caption.replace(/[\[\]]/g, '')}](${svgDataUri(record.notes.figures[p.id].svg)})` : p.text.trim())).join('\n\n'),
    ...(record.summaryCheck ? ['', '## Your summary', '', summaryCheckMarkdown(record.summaryCheck)] : []),
    '', '## Answers', '', answersMarkdown(record), '',
  ].join('\n');
}

module.exports = {
  NOTES_FORMAT, planTopics, oneLine, collectMistakes, collectGraph, renderTranscript, buildPrompt, SYSTEM_PROMPT,
  parseModelJson, validateNotes, SUMMARY_SYSTEM_PROMPT, buildSummaryCheckPrompt, validateSummaryCheck,
  reviewDates, reviewLabel, reviewLine, bodyMarkdown, answersMarkdown, summaryCheckMarkdown, toMarkdown,
  cleanSvg, svgDataUri, splitFigures,
};
