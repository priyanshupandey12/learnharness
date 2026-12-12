'use strict';
// Pure helpers: interviewer instructions, briefings, report extraction/rendering.
const lessonData = require('../../revision-notes/src/notes.cjs');

const LESSON_QUESTIONS = 6;
const PREP_QUESTIONS = 8;
const RATINGS = ['strong', 'partial', 'missed'];
const MAX_BRIEF_TRANSCRIPT = 60000;
const FINISH_TOOL = 'finish_interview';

const INSTRUCTIONS = `You are a technical interviewer running a realistic mock interview. The first user message is a briefing written by the app, not by the candidate: it tells you the format and what to cover. Every later user message is the candidate speaking.

How to run the interview:
- Start with one short greeting line, then ask question 1.
- Ask exactly ONE question per message, then stop and wait. Number main questions like "Question 2 of 6:".
- Prefer questions that make the candidate explain, reason or apply ideas to a realistic situation ("how would you…", "why does…", "what happens if…"). No multiple choice.
- Do not give hints, teach, or reveal whether an answer was right during the interview. A brief neutral acknowledgement is fine.
- If an answer is vague, incomplete or wrong, you may ask ONE follow-up probing the same point before moving on. Follow-ups do not count as main questions.
- Keep each message short, as a real interviewer would speak.
- When the candidate has answered the last main question (and any follow-up), call ${FINISH_TOOL} immediately without writing a closing message first.
- If the candidate asks to stop early, call ${FINISH_TOOL} with the questions asked so far.

Feedback in ${FINISH_TOOL} must be honest and specific to what the candidate actually said. Rate each main question:
- strong: correct and well reasoned
- partial: partly correct, vague, or needed the follow-up
- missed: wrong, or "I don't know"`;

const FINISH_TOOL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['results', 'overall', 'revise'],
  properties: {
    results: {
      type: 'array', minItems: 1,
      items: {
        type: 'object', additionalProperties: false,
        required: ['question', 'rating', 'feedback', 'strongAnswer'],
        properties: {
          question: { type: 'string', description: 'The main question as asked' },
          rating: { type: 'string', enum: RATINGS },
          feedback: { type: 'string', description: '1-3 sentences on what the candidate said: what was right, what was missing or wrong' },
          strongAnswer: { type: 'string', description: 'What a strong answer would include, 1-3 sentences' },
        },
      },
    },
    overall: { type: 'string', description: '2-4 sentences: overall performance and the single most important thing to work on' },
    revise: { type: 'array', items: { type: 'string' }, description: 'Specific topics to revise, most important first' },
  },
};

function clip(text, max) {
  if (text.length <= max) return text;
  const half = Math.floor(max / 2);
  return `${text.slice(0, half)}\n\n[… omitted for length …]\n\n${text.slice(-half)}`;
}

function lessonSummary(session, graph) {
  const part = lessonData.collectGraph(graph, session.id);
  const mistakes = lessonData.collectMistakes(session);
  return [
    `Lesson: ${session.title}`,
    `Plan topics:\n${lessonData.planTopics(session).map(t => `- ${t}`).join('\n') || '(none)'}`,
    `Key ideas:\n${part.ideas.map(i => `- ${i.name}: ${i.statement}`).join('\n') || '(none extracted; use the transcript)'}`,
    `Reasoning chains:\n${part.chains.map(c => `- ${c.premises.join(' + ')} => ${c.conclusion}`).join('\n') || '(none)'}`,
    `Questions the candidate got wrong during the lesson:\n${mistakes.map(m => `- ${lessonData.oneLine(m.question)} (they answered: ${m.yourAnswer}; correct: ${m.correctAnswer})`).join('\n') || '(none)'}`,
  ].join('\n\n');
}

function lessonBriefing(session, graph) {
  return `BRIEFING (from the app, not the candidate)

Format: a ${LESSON_QUESTIONS}-question interview on the lesson below only. Cover the most important key ideas, and include at least two questions that re-test, in a new form, the ideas the candidate got wrong. Do not repeat the lesson's quiz questions word for word.

${lessonSummary(session, graph)}

Lesson transcript (for context; questions must stay within what was taught):
${clip(lessonData.renderTranscript(session), MAX_BRIEF_TRANSCRIPT)}

Begin the interview now.`;
}

function prepBriefing({ role, topic, lessons }) {
  const background = lessons.length
    ? `The candidate has studied these lessons. Use them to choose relevant questions and to probe known weak spots, but the interview is not limited to them:\n\n${lessons.map(({ session, graph }) => lessonSummary(session, graph)).join('\n\n---\n\n')}`
    : 'No lesson background was selected.';
  return `BRIEFING (from the app, not the candidate)

Format: a ${PREP_QUESTIONS}-question interview for this role and topic, at the level a real interviewer for that role would expect. Mix conceptual questions with practical scenario questions.

Role: ${role}
Topic: ${topic}

${background}

Begin the interview now.`;
}

/** The finish_interview arguments, if the interview has ended. */
function findReport(messages) {
  for (let i = (messages ?? []).length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role !== 'assistant' || !Array.isArray(m.content)) continue;
    const call = m.content.find(p => p?.type === 'toolCall' && p.name === FINISH_TOOL);
    if (call && call.arguments && Array.isArray(call.arguments.results)) return call.arguments;
  }
  return null;
}

const textOf = content => (typeof content === 'string' ? content
  : Array.isArray(content) ? content.filter(p => p?.type === 'text').map(p => p.text).join('\n') : '');

/** Visible conversation: drops the app briefing (first user message) and tool plumbing. */
function conversation(messages) {
  const out = [];
  let briefingSkipped = false;
  for (const m of messages ?? []) {
    if (m.role === 'user') {
      if (!briefingSkipped) { briefingSkipped = true; continue; }
      const text = textOf(m.content).trim();
      if (text) out.push({ who: 'you', text });
    } else if (m.role === 'assistant') {
      const text = textOf(m.content).trim();
      if (text) out.push({ who: 'interviewer', text });
    }
  }
  return out;
}

const ratingLabel = r => ({ strong: 'Strong', partial: 'Partial', missed: 'Missed' }[r] ?? r);

function scoreLine(report) {
  const count = r => report.results.filter(x => x.rating === r).length;
  return `${count('strong')} strong · ${count('partial')} partial · ${count('missed')} missed`;
}

function reportMarkdown(meta, report, { includeTitle = true } = {}) {
  const out = [];
  if (includeTitle) out.push(`# Mock interview: ${meta.title}`, '', `*${meta.createdAt.slice(0, 10)}*`, '');
  out.push(`**Score:** ${scoreLine(report)}`, '', report.overall, '');
  report.results.forEach((r, i) => {
    out.push(`## ${i + 1}. ${ratingLabel(r.rating)}`, '', `**Question:** ${r.question}`, '', `**Feedback:** ${r.feedback}`, '', `**A strong answer:** ${r.strongAnswer}`, '');
  });
  if (report.revise?.length) { out.push('## Revise next', ''); for (const t of report.revise) out.push(`- ${t}`); }
  return out.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

function transcriptMarkdown(meta, messages) {
  return [`# Mock interview transcript: ${meta.title}`, '', ...conversation(messages).map(t => `**${t.who === 'you' ? 'You' : 'Interviewer'}:** ${t.text}\n`)].join('\n');
}

module.exports = {
  LESSON_QUESTIONS, PREP_QUESTIONS, RATINGS, FINISH_TOOL, FINISH_TOOL_SCHEMA, INSTRUCTIONS,
  lessonBriefing, prepBriefing, findReport, conversation, ratingLabel, scoreLine, reportMarkdown, transcriptMarkdown,
};
