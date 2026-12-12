'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const iv = require('./interview.cjs');

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_FIELD = 300;
const MAX_ANSWER = 8000;
const MAX_LESSONS = 5;
const STOP_TEXT = "I'd like to stop the interview here. Please finish it now and give me my feedback.";

function fail(message) { throw new Error(message); }

function atomicWrite(file, content) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  let fd;
  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(fd, content); fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined;
    fs.renameSync(temporary, file);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

function activate(ctx) {
  if (!ctx.agents?.register || !ctx.learning?.getSession) fail('This app build does not provide what Mock interview needs.');
  fs.mkdirSync(ctx.dataDirectory, { recursive: true });
  const definitionsFile = path.join(ctx.dataDirectory, 'definitions.json');
  const interviewsFile = path.join(ctx.dataDirectory, 'interviews.json');
  let definitions = readJson(definitionsFile, []);
  let interviews = readJson(interviewsFile, {});
  if (!Array.isArray(definitions) || !interviews || typeof interviews !== 'object') fail('Mock interview data is damaged.');
  const alive = () => { if (ctx.signal.aborted) fail('Mock interview is disabled.'); };

  const finishTool = {
    name: iv.FINISH_TOOL,
    description: 'End the interview and record the feedback report. Call once, after the last main question has been answered or when the candidate asks to stop.',
    parameters: iv.FINISH_TOOL_SCHEMA,
    endRun: true,
    execute: async (_id, _args, signal) => {
      if (ctx.signal.aborted || signal?.aborted) throw new Error('Interview cancelled');
      return { content: [{ type: 'text', text: 'Report saved. The interview is over.' }], details: null };
    },
  };
  const register = entry => ctx.agents.register({ id: entry.id, model: entry.model, instructions: iv.INSTRUCTIONS, tools: [finishTool], maxTurns: 60 });
  for (const entry of definitions) ctx.cleanup(register(entry));

  async function definitionFor() {
    const catalog = await ctx.inference.catalog(); alive();
    const pin = catalog.slots?.strong;
    if (!pin?.model) fail('Choose a model in Settings → Models first.');
    const entry = catalog.models.find(m => m.provider === pin.model.provider && m.id === pin.model.id);
    if (!entry) fail('Your selected model is not available right now.');
    const level = pin.thinkingLevel && entry.supportedLevels?.includes(pin.thinkingLevel) ? pin.thinkingLevel : undefined;
    const model = { provider: pin.model.provider, id: pin.model.id, ...(level ? { thinkingLevel: level } : {}) };
    const id = `interviewer_${createHash('sha256').update(JSON.stringify(model)).digest('hex').slice(0, 20)}`;
    if (!definitions.some(d => d.id === id)) {
      const next = [...definitions, { id, model }];
      atomicWrite(definitionsFile, JSON.stringify(next, null, 2));
      definitions = next;
      ctx.cleanup(register({ id, model }));
    }
    return id;
  }

  function saveMeta(meta) {
    const next = { ...interviews, [meta.id]: meta };
    atomicWrite(interviewsFile, JSON.stringify(next, null, 2));
    interviews = next;
  }

  async function start(meta, briefing) {
    const definitionId = await definitionFor();
    const snapshot = ctx.agents.create(definitionId);
    saveMeta({ ...meta, id: snapshot.id, createdAt: new Date().toISOString() });
    await ctx.agents.send(snapshot.id, briefing, { requestId: `brief_${snapshot.id}`, purpose: 'user' });
    return view(snapshot.id);
  }

  function view(id) {
    const meta = interviews[id] ?? fail('Interview not found.');
    const snapshot = ctx.agents.get(id);
    const report = iv.findReport(snapshot.messages);
    const partialText = snapshot.partial && Array.isArray(snapshot.partial.content)
      ? snapshot.partial.content.filter(p => p.type === 'text').map(p => p.text).join('') : '';
    return {
      meta,
      status: snapshot.status,
      error: snapshot.error ?? null,
      conversation: iv.conversation(snapshot.messages),
      partialText,
      report,
      reportMarkdown: report ? iv.reportMarkdown(meta, report) : null,
      transcriptMarkdown: iv.transcriptMarkdown(meta, snapshot.messages),
    };
  }

  const checkId = id => (typeof id === 'string' && ID_PATTERN.test(id) && Object.hasOwn(interviews, id) ? id : fail('Interview not found.'));
  const field = (v, name) => { const s = typeof v === 'string' ? v.trim() : ''; if (!s) fail(`Enter a ${name}.`); return s.slice(0, MAX_FIELD); };
  const requestId = v => (typeof v === 'string' && ID_PATTERN.test(v) ? v : fail('Invalid request.'));

  function handle(name, fn) {
    ctx.handle(name, (input = {}) => {
      alive();
      if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Invalid input.');
      return fn(input);
    });
  }

  handle('list', ({ chatId }) => {
    const items = Object.values(interviews)
      .filter(m => !chatId || m.chatId === chatId)
      .map(m => {
        let status = 'missing', score = null;
        try { const s = ctx.agents.get(m.id); status = s.status; const r = iv.findReport(s.messages); if (r) { status = 'finished'; score = iv.scoreLine(r); } } catch { /* record removed */ }
        return { id: m.id, kind: m.kind, title: m.title, createdAt: m.createdAt, status, score };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { interviews: items };
  });
  handle('lessons', () => ({
    lessons: ctx.learning.listSessions().filter(s => (s.kind ?? 'teach') === 'teach')
      .map(s => ({ id: s.id, title: s.title, updatedAt: s.updatedAt }))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))),
  }));
  handle('get', ({ id }) => view(checkId(id)));
  handle('start-lesson', ({ chatId }) => {
    if (typeof chatId !== 'string' || !ID_PATTERN.test(chatId)) fail('Invalid lesson.');
    const session = ctx.learning.getSession(chatId) ?? fail('Lesson not found.');
    return start({ kind: 'lesson', chatId, title: session.title }, iv.lessonBriefing(session, ctx.learning.graph()));
  });
  handle('start-prep', ({ role, topic, lessonIds }) => {
    const r = field(role, 'role'), t = field(topic, 'topic');
    const ids = Array.isArray(lessonIds) ? [...new Set(lessonIds)].slice(0, MAX_LESSONS) : [];
    const graph = ctx.learning.graph();
    const lessons = ids.map(id => {
      if (typeof id !== 'string' || !ID_PATTERN.test(id)) fail('Invalid lesson.');
      return { session: ctx.learning.getSession(id) ?? fail('A selected lesson no longer exists.'), graph };
    });
    return start({ kind: 'prep', title: `${r} · ${t}`, role: r, topic: t, lessonIds: ids }, iv.prepBriefing({ role: r, topic: t, lessons }));
  });
  handle('send', async ({ id, text, requestId: rid }) => {
    checkId(id);
    const answer = typeof text === 'string' ? text.trim() : '';
    if (!answer) fail('Write an answer first.');
    if (iv.findReport(ctx.agents.get(id).messages)) fail('This interview has finished.');
    await ctx.agents.send(id, answer.slice(0, MAX_ANSWER), { requestId: requestId(rid), purpose: 'user' });
    return view(id);
  });
  handle('finish-early', async ({ id, requestId: rid }) => {
    checkId(id);
    await ctx.agents.send(id, STOP_TEXT, { requestId: requestId(rid), purpose: 'user' });
    return view(id);
  });
  handle('retry', async ({ id, requestId: rid }) => {
    checkId(id);
    await ctx.agents.run(id, { requestId: requestId(rid), purpose: 'user' });
    return view(id);
  });
  handle('stop', ({ id }) => { ctx.agents.abort(checkId(id)); return view(id); });
}

module.exports = { activate };
