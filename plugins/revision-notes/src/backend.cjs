'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const notesLib = require('./notes.cjs');

const FORMAT_VERSION = notesLib.NOTES_FORMAT;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_SUMMARY_CHARS = 4000;
const MAX_BOARD_CHARS = 2_000_000; // one edited board's elements, as JSON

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

function openStore(dataDirectory) {
  const dir = path.join(dataDirectory, 'notes');
  fs.mkdirSync(dir, { recursive: true });
  const file = id => path.join(dir, `${id}.json`);
  return {
    get(id) {
      try {
        const record = JSON.parse(fs.readFileSync(file(id), 'utf8'));
        if (record.version > FORMAT_VERSION) fail('These notes were saved by a newer version of Revision notes.');
        return record;
      } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    },
    put(record) { atomicWrite(file(record.chatId), JSON.stringify(record, null, 2)); },
    remove(id) { try { fs.unlinkSync(file(id)); } catch (error) { if (error.code !== 'ENOENT') throw error; } },
    list() {
      return fs.readdirSync(dir).filter(n => n.endsWith('.json')).map(n => {
        try { const r = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); return { chatId: r.chatId, title: r.title, lessonDate: r.lessonDate, createdAt: r.createdAt }; }
        catch { return null; }
      }).filter(Boolean).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    },
  };
}

function activate(ctx) {
  if (!ctx.learning?.getSession || !ctx.inference?.complete) fail('This app build does not provide what Revision notes needs.');
  const store = openStore(ctx.dataDirectory);
  /** chatId → { status: 'generating' } | { status: 'failed', error } — in memory only. */
  const jobs = new Map();
  const alive = () => { if (ctx.signal.aborted) fail('Revision notes is disabled.'); };
  const notify = chatId => { if (!ctx.signal.aborted) ctx.events.emit('changed', { chatId }); };
  const checkId = id => (typeof id === 'string' && ID_PATTERN.test(id) ? id : fail('Invalid lesson id.'));

  function state(chatId) {
    const session = ctx.learning.getSession(chatId);
    const job = jobs.get(chatId);
    const saved = store.get(chatId);
    const current = saved?.version === FORMAT_VERSION;
    return {
      chatId,
      title: session?.title ?? saved?.title ?? 'Lesson',
      exists: !!session,
      job: job ?? null,
      record: current ? saved : null,
      outdated: !!saved && !current,
    };
  }

  async function resolveModel() {
    const catalog = await ctx.inference.catalog(); alive();
    const pin = catalog.slots?.strong;
    if (!pin?.model) fail('Choose a model in Settings → Models first.');
    const entry = catalog.models.find(m => m.provider === pin.model.provider && m.id === pin.model.id);
    if (!entry) fail('Your selected model is not available right now.');
    const level = pin.thinkingLevel && entry.supportedLevels?.includes(pin.thinkingLevel) ? pin.thinkingLevel : undefined;
    return { ...pin.model, ...(level ? { thinkingLevel: level } : {}) };
  }

  async function ask(systemPrompt, content) {
    const model = await resolveModel();
    const message = await ctx.inference.complete({
      model,
      purpose: 'user',
      context: { systemPrompt, messages: [{ role: 'user', content, timestamp: Date.now() }] },
      options: { maxRetries: 1 },
    });
    alive();
    if (message.stopReason === 'error' || message.stopReason === 'aborted') fail(message.errorMessage || 'The model request failed.');
    return { model, text: (message.content ?? []).filter(p => p.type === 'text').map(p => p.text).join('') };
  }

  /** Verified figures the teacher drew in this lesson (host visual jobs, read-only). */
  function lessonFigures(chatId) {
    const dir = path.join(ctx.learning.directory, 'jobs');
    let names = [];
    try { names = fs.readdirSync(dir).filter(n => n.endsWith('.json')); } catch { return []; }
    const found = [];
    for (const name of names) {
      try {
        const job = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
        if (job.kind !== 'visual' || job.chatId !== chatId || job.status !== 'done') continue;
        const svg = notesLib.cleanSvg(job.result?.svg);
        if (svg) found.push({ createdAt: String(job.createdAt ?? ''), brief: String(job.input?.brief ?? '').replace(/\s+/g, ' ').slice(0, 600), svg });
      } catch { /* skip unreadable job */ }
    }
    return found.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, 12)
      .map((f, i) => ({ id: `fig${i + 1}`, brief: f.brief, svg: f.svg }));
  }

  async function generate(chatId) {
    const session = ctx.learning.getSession(chatId) ?? fail('Lesson not found.');
    const graphPart = notesLib.collectGraph(ctx.learning.graph(), chatId);
    const mistakes = notesLib.collectMistakes(session);
    const figures = lessonFigures(chatId);
    const { model, text } = await ask(notesLib.SYSTEM_PROMPT, notesLib.buildPrompt({ session, graphPart, mistakes, figures }));
    const notes = notesLib.validateNotes(notesLib.parseModelJson(text), { lessonFigures: figures });
    const lessonDate = String(session.updatedAt ?? session.createdAt ?? new Date().toISOString()).slice(0, 10);
    store.put({
      version: FORMAT_VERSION,
      chatId,
      title: session.title,
      lessonDate,
      createdAt: new Date().toISOString(),
      model: `${model.provider}:${model.id}`,
      notes,
      summaryCheck: null,
      reviewDates: notesLib.reviewDates(lessonDate),
    });
  }

  function register(name, handler) {
    ctx.handle(name, (input = {}) => {
      alive();
      if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Invalid input.');
      return handler(input);
    });
  }

  register('get', ({ chatId }) => state(checkId(chatId)));
  register('list', () => ({ notes: store.list() }));
  register('generate', ({ chatId }) => {
    checkId(chatId);
    if (jobs.get(chatId)?.status === 'generating') return state(chatId);
    if (!ctx.learning.getSession(chatId)) fail('Lesson not found.');
    jobs.set(chatId, { status: 'generating' });
    notify(chatId);
    generate(chatId).then(
      () => { jobs.delete(chatId); notify(chatId); },
      error => { if (!ctx.signal.aborted) { jobs.set(chatId, { status: 'failed', error: error?.message || String(error) }); notify(chatId); } },
    );
    return state(chatId);
  });
  register('check-summary', async ({ chatId, summary }) => {
    checkId(chatId);
    const text = typeof summary === 'string' ? summary.trim().slice(0, MAX_SUMMARY_CHARS) : '';
    if (!text) fail('Write your summary first.');
    const record = store.get(chatId);
    if (record?.version !== FORMAT_VERSION) fail('Make the notes first.');
    const reply = await ask(notesLib.SUMMARY_SYSTEM_PROMPT, notesLib.buildSummaryCheckPrompt(record, text));
    const check = notesLib.validateSummaryCheck(notesLib.parseModelJson(reply.text), record.notes.checklist);
    const latest = store.get(chatId);
    if (latest?.createdAt !== record.createdAt) fail('The notes changed while checking. Try again.');
    store.put({ ...latest, summaryCheck: { summary: text, ...check, checkedAt: new Date().toISOString() } });
    notify(chatId);
    return state(chatId);
  });
  /** The current notes for a board edit, refusing stale notes and unknown or figure boards. */
  function editable(chatId, boardId, createdAt) {
    checkId(chatId);
    const record = store.get(chatId);
    if (record?.version !== FORMAT_VERSION) fail('Make the notes first.');
    if (record.createdAt !== createdAt) fail('These notes changed. Reopen them and try again.');
    const board = record.notes.boards.find(b => b.id === boardId);
    if (!board || board.type === 'figure') fail('That board is not in these notes.');
    return record;
  }
  register('save-board', ({ chatId, boardId, createdAt, elements }) => {
    const record = editable(chatId, boardId, createdAt);
    if (!Array.isArray(elements)) fail('The drawing could not be read.');
    // Pasted pictures are not stored: drop image elements (their files are never sent on).
    const kept = elements.filter(e => e && typeof e === 'object' && e.type !== 'image');
    if (JSON.stringify(kept).length > MAX_BOARD_CHARS) fail('This drawing is too big to save.');
    store.put({ ...record, edits: { ...record.edits, [boardId]: { elements: kept, savedAt: new Date().toISOString() } } });
    notify(chatId);
    return state(chatId);
  });
  register('reset-board', ({ chatId, boardId, createdAt }) => {
    const record = editable(chatId, boardId, createdAt);
    const { [boardId]: _removed, ...edits } = record.edits ?? {};
    store.put({ ...record, edits });
    notify(chatId);
    return state(chatId);
  });
  register('delete', ({ chatId }) => { checkId(chatId); store.remove(chatId); jobs.delete(chatId); notify(chatId); return state(chatId); });
}

module.exports = { activate, openStore };
