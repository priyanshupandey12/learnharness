import { ratingLabel, scoreLine } from './interview.cjs';

const icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8"/><path d="M8 13h5"/></svg>';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
const message = error => (error && error.message) || String(error);
const newId = () => `r_${crypto.randomUUID().replace(/-/g, '')}`;
const escapeHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inline = v => escapeHtml(v).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
const fileName = (title, suffix) => `${String(title).replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'interview'}-${suffix}`;

export function printHtml(meta, report, conversation) {
  const rows = report.results.map((r, i) => `<section class="q"><h2>${i + 1}. <span class="rating ${escapeHtml(r.rating)}">${escapeHtml(ratingLabel(r.rating))}</span></h2><p><strong>Question:</strong> ${inline(r.question)}</p><p><strong>Feedback:</strong> ${inline(r.feedback)}</p><p><strong>A strong answer:</strong> ${inline(r.strongAnswer)}</p></section>`).join('');
  const revise = report.revise?.length ? `<h2>Revise next</h2><ul>${report.revise.map(t => `<li>${inline(t)}</li>`).join('')}</ul>` : '';
  const transcript = conversation.map(t => `<p><strong>${t.who === 'you' ? 'You' : 'Interviewer'}:</strong> ${inline(t.text)}</p>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(meta.title)} – mock interview</title><style>
    :root{color-scheme:light}html,body{background:#fff}
    body{font:11pt/1.5 Georgia,'Times New Roman',serif;color:#111;margin:0;padding:0 4mm}
    h1{font-size:20pt;margin:0 0 2pt}h2{font-size:13pt;margin:14pt 0 4pt}.meta{color:#555;margin:0 0 10pt}
    .score{font-size:12pt;font-weight:bold}.q{border-top:1px solid #bbb;padding-top:4pt;break-inside:avoid}.q p{margin:3pt 0}
    .rating{font-size:10pt;padding:1pt 6pt;border-radius:8pt;border:1px solid #888}.strong{background:#e6f4ea}.partial{background:#fff4e0}.missed{background:#fde8e8}
    .transcript{page-break-before:always}.transcript p{margin:4pt 0}code{font-family:Consolas,monospace;font-size:10pt}@page{margin:16mm}
  </style></head><body><h1>Mock interview: ${inline(meta.title)}</h1><p class="meta">${escapeHtml(meta.createdAt.slice(0, 10))}</p>
  <p class="score">${escapeHtml(scoreLine(report))}</p><p>${inline(report.overall)}</p>${rows}${revise}
  <section class="transcript"><h2>Transcript</h2>${transcript}</section></body></html>`;
}

function printDocument(html) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  frame.srcdoc = html;
  frame.addEventListener('load', () => {
    try { frame.contentWindow.focus(); frame.contentWindow.print(); } finally { setTimeout(() => frame.remove(), 60000); }
  }, { once: true });
  document.body.append(frame);
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const link = el('a'); link.href = url; link.download = name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function activate(ctx) {
  for (const capability of ['mountMarkdown', 'mountButton', 'mountComposer', 'mountDictation', 'openSurface']) {
    if (typeof ctx.ui?.[capability] !== 'function') throw new Error(`Mock interview needs a newer app with ctx.ui.${capability}.`);
  }
  const listeners = new Set();
  ctx.cleanup(ctx.onNotification(event => {
    if (event.pluginId && event.pluginId !== ctx.manifest.id) return;
    for (const fn of listeners) fn();
  }));
  ctx.cleanup(ctx.onResync(() => { for (const fn of listeners) fn(); }));
  const onChange = (fn, signal) => { listeners.add(fn); signal.addEventListener('abort', () => listeners.delete(fn), { once: true }); };

  function widget(handle, signal) {
    if (signal.aborted) handle.dispose(); else signal.addEventListener('abort', () => handle.dispose(), { once: true });
    return handle;
  }
  function button(parent, label, onClick, signal, props = {}) {
    const slot = el('span', 'mi-button'); parent.append(slot);
    return widget(ctx.ui.mountButton(slot, { label, size: 'sm', variant: 'outline', ...props, onClick }, { signal }), signal);
  }
  function markdown(parent, text, signal, className = 'mi-markdown') {
    const slot = el('div', className); parent.append(slot);
    return widget(ctx.ui.mountMarkdown(slot, { text }, { signal }), signal);
  }

  /** One interview: conversation + answer box, then the report. */
  function mountInterview(container, id, signal, { onBack } = {}) {
    const root = el('div', 'mi-root'); container.append(root);
    const head = el('div', 'mi-head'); root.append(head);
    if (onBack) button(head, 'Back', onBack, signal, { variant: 'ghost' });
    const title = el('h2', 'mi-title', 'Mock interview'); head.append(title);
    const errorBox = el('p', 'mi-error'); errorBox.setAttribute('role', 'alert'); root.append(errorBox);
    const body = el('div', 'mi-body'); root.append(body);
    const answerArea = el('div', 'mi-answer'); root.append(answerArea);

    let state = null, draft = '', sending = false, composer = null, dictation = null, answerControls = null;
    let bodyController = null, lastKey = '', poll = null;
    const busy = () => sending || state?.status === 'running';

    function renderBody() {
      const key = JSON.stringify([state.conversation.length, state.partialText, state.status, !!state.report, state.error]);
      if (key === lastKey) return;
      lastKey = key;
      bodyController?.abort(); bodyController = new AbortController();
      const local = AbortSignal.any([signal, bodyController.signal]);
      body.replaceChildren();
      title.textContent = `Mock interview · ${state.meta.title}`;
      if (state.report) { renderReport(local); return; }
      const list = el('div', 'mi-chat'); body.append(list);
      for (const turn of state.conversation) addTurn(list, turn, local);
      if (state.partialText) addTurn(list, { who: 'interviewer', text: state.partialText }, local);
      else if (state.status === 'running') list.append(el('p', 'mi-muted', state.conversation.length ? 'Interviewer is thinking…' : 'Preparing your interview…'));
      if (state.status === 'error' || state.status === 'interrupted') {
        const row = el('div', 'mi-actions');
        row.append(el('span', 'mi-error', state.error ? `The interviewer stopped: ${state.error}` : 'The interviewer stopped.'));
        button(row, 'Try again', () => act('retry', {}), local);
        body.append(row);
      }
    }
    function addTurn(list, turn, local) {
      const item = el('div', `mi-turn mi-${turn.who}`);
      item.append(el('div', 'mi-who', turn.who === 'you' ? 'You' : 'Interviewer'));
      if (turn.who === 'you') item.append(el('div', 'mi-text', turn.text));
      else markdown(item, turn.text, local);
      list.append(item);
    }
    function renderReport(local) {
      const bar = el('div', 'mi-actions');
      button(bar, 'Download PDF', () => printDocument(printHtml(state.meta, state.report, state.conversation)), local, { variant: 'default' });
      button(bar, 'Download Markdown', () => download(fileName(state.meta.title, 'interview.md'), `${state.reportMarkdown}\n---\n\n${state.transcriptMarkdown}`), local);
      body.append(bar);
      markdown(body, state.reportMarkdown.replace(/^# .*\n\n\*.*\*\n\n/, ''), local);
      const transcript = el('div', 'mi-transcript'); body.append(transcript);
      let shown = false;
      const toggle = button(transcript, 'Show transcript', () => {
        shown = !shown; toggle.update({ label: shown ? 'Hide transcript' : 'Show transcript' });
        transcript.querySelector('.mi-chat')?.remove();
        if (shown) { const list = el('div', 'mi-chat'); transcript.append(list); for (const t of state.conversation) addTurn(list, t, local); }
      }, local);
    }

    function composerProps() {
      return {
        value: draft,
        onChange: value => { draft = value; sync(); },
        onSend: () => void submit(),
        busy: busy(),
        onStop: () => act('stop', {}),
        canSend: !!state && !busy() && !!draft.trim(),
        placeholder: 'Answer as you would in a real interview. Type or use the microphone.',
        autoFocus: true,
      };
    }
    function sync() {
      if (!state || signal.aborted) return;
      if (state.report) {
        answerControls?.abort(); answerControls = null; composer = null; dictation = null;
        answerArea.replaceChildren(); return;
      }
      if (!composer) {
        answerControls = new AbortController();
        const local = AbortSignal.any([signal, answerControls.signal]);
        const box = el('div', 'mi-composer'); answerArea.append(box);
        composer = widget(ctx.ui.mountComposer(box, composerProps(), { signal: local }), local);
        const row = el('div', 'mi-actions'); answerArea.append(row);
        const mic = el('span', 'mi-button'); row.append(mic);
        dictation = widget(ctx.ui.mountDictation(mic, { onTranscript: text => { draft += (draft && !/\s$/.test(draft) ? ' ' : '') + text; sync(); } }, { signal: local }), local);
        button(row, 'End interview early', () => act('finish-early', { requestId: newId() }), local, { variant: 'ghost' });
      }
      composer.update(composerProps());
      dictation?.update({ disabled: busy() });
    }
    async function submit() {
      if (!composerProps().canSend) return;
      const text = draft;
      sending = true; sync();
      try {
        await dictation?.finish?.();
        const next = await ctx.call('send', { id, text: draft || text, requestId: newId() });
        if (draft === text) draft = '';
        show(next);
      } catch (e) { errorBox.textContent = message(e); }
      finally { sending = false; sync(); }
    }
    async function act(operation, input) {
      errorBox.textContent = '';
      try { show(await ctx.call(operation, { id, ...input })); } catch (e) { errorBox.textContent = message(e); }
    }
    function show(next) {
      if (signal.aborted || !next) return;
      state = next;
      root.dataset.status = state.report ? 'finished' : state.status;
      renderBody(); sync();
      clearTimeout(poll);
      if (state.status === 'running') poll = setTimeout(load, 1200);
    }
    async function load() {
      try { const next = await ctx.call('get', { id }); show(next); } catch (e) { if (!signal.aborted) errorBox.textContent = message(e); }
    }
    onChange(() => void load(), signal);
    void load();
    return () => { clearTimeout(poll); bodyController?.abort(); answerControls?.abort(); root.remove(); };
  }

  function interviewList(parent, items, onOpen) {
    const ul = el('ul', 'mi-list');
    for (const item of items) {
      const li = el('li'); const open = el('button', 'mi-item'); open.type = 'button';
      const status = item.status === 'finished' ? item.score : item.status === 'running' ? 'In progress' : item.status === 'waiting' || item.status === 'idle' ? 'Waiting for your answer' : item.status === 'missing' ? 'Unavailable' : 'Stopped';
      open.append(el('span', 'mi-item-title', item.title), el('span', 'mi-muted', `${item.kind === 'lesson' ? 'Lesson interview' : 'Interview prep'} · ${item.createdAt.slice(0, 10)} · ${status}`));
      open.addEventListener('click', () => onOpen(item.id));
      li.append(open); ul.append(li);
    }
    parent.append(ul);
  }

  /** Top-bar surface for one lesson: past interviews + start. */
  function mountLessonPanel(container, chatId, signal) {
    const root = el('div', 'mi-root'); container.append(root);
    let inner = null;
    async function home() {
      inner?.abort(); inner = new AbortController();
      const local = AbortSignal.any([signal, inner.signal]);
      root.replaceChildren();
      root.append(el('h2', 'mi-title', 'Mock interview'));
      root.append(el('p', 'mi-lead', 'Claude interviews you on this lesson: about 6 questions, one at a time, including the ideas you got wrong. No hints during the interview. You get feedback at the end.'));
      const err = el('p', 'mi-error'); root.append(err);
      const row = el('div', 'mi-actions'); root.append(row);
      button(row, 'Start interview', async () => {
        try { const v = await ctx.call('start-lesson', { chatId }); open(v.meta.id); } catch (e) { err.textContent = message(e); }
      }, local, { variant: 'default' });
      try {
        const { interviews } = await ctx.call('list', { chatId });
        if (local.aborted || !interviews.length) return;
        root.append(el('h3', 'mi-subtitle', 'Past interviews for this lesson'));
        interviewList(root, interviews, open);
      } catch (e) { if (!local.aborted) err.textContent = message(e); }
    }
    function open(id) {
      inner?.abort(); inner = new AbortController();
      root.replaceChildren();
      mountInterview(root, id, AbortSignal.any([signal, inner.signal]), { onBack: () => void home() });
    }
    void home();
    return () => { inner?.abort(); root.remove(); };
  }

  /** Sidebar page: interview prep form + every past interview. */
  function mountLibrary(container, signal) {
    const root = el('div', 'mi-root'); container.append(root);
    let inner = null;
    const form = { role: '', topic: '', lessonIds: new Set() };
    async function home() {
      inner?.abort(); inner = new AbortController();
      const local = AbortSignal.any([signal, inner.signal]);
      root.replaceChildren();
      root.append(el('h2', 'mi-title', 'Mock interview'));
      root.append(el('p', 'mi-lead', 'Practise for a real interview. Claude asks about 8 questions for the role and topic you choose, one at a time, then gives you feedback.'));
      const err = el('p', 'mi-error'); root.append(err);
      const fields = el('div', 'mi-form'); root.append(fields);
      for (const [key, label, placeholder] of [['role', 'Role', 'e.g. AI engineer'], ['topic', 'Topic', 'e.g. RAG and evaluation']]) {
        const wrap = el('label', 'mi-field'); const input = el('input', 'mi-input');
        input.value = form[key]; input.placeholder = placeholder; input.maxLength = 300;
        input.addEventListener('input', () => { form[key] = input.value; });
        wrap.append(el('span', 'mi-label', label), input); fields.append(wrap);
      }
      const lessonsBox = el('fieldset', 'mi-lessons');
      lessonsBox.append(el('legend', 'mi-label', 'Use my lessons as background (optional, up to 5)'));
      fields.append(lessonsBox);
      const row = el('div', 'mi-actions'); root.append(row);
      button(row, 'Start interview', async () => {
        err.textContent = '';
        try { const v = await ctx.call('start-prep', { role: form.role, topic: form.topic, lessonIds: [...form.lessonIds] }); open(v.meta.id); }
        catch (e) { err.textContent = message(e); }
      }, local, { variant: 'default' });
      try {
        const [{ lessons }, { interviews }] = await Promise.all([ctx.call('lessons'), ctx.call('list')]);
        if (local.aborted) return;
        if (!lessons.length) lessonsBox.append(el('p', 'mi-muted', 'No lessons yet.'));
        for (const lesson of lessons) {
          const label = el('label', 'mi-check'); const box = el('input'); box.type = 'checkbox';
          box.checked = form.lessonIds.has(lesson.id);
          box.addEventListener('change', () => {
            if (box.checked && form.lessonIds.size >= 5) { box.checked = false; err.textContent = 'Choose up to 5 lessons.'; return; }
            if (box.checked) form.lessonIds.add(lesson.id); else form.lessonIds.delete(lesson.id);
          });
          label.append(box, el('span', '', lesson.title)); lessonsBox.append(label);
        }
        if (interviews.length) { root.append(el('h3', 'mi-subtitle', 'Past interviews')); interviewList(root, interviews, open); }
      } catch (e) { if (!local.aborted) err.textContent = message(e); }
    }
    function open(id) {
      inner?.abort(); inner = new AbortController();
      root.replaceChildren();
      mountInterview(root, id, AbortSignal.any([signal, inner.signal]), { onBack: () => void home() });
    }
    void home();
    return () => { inner?.abort(); root.remove(); };
  }

  ctx.registerView({ id: 'library', name: 'Mock interview', mount: mountLibrary });
  ctx.registerAction({ id: 'open-library', name: 'Mock interview', icon, run: () => ctx.app.openView('library') });
  ctx.placeAction({ id: 'library-sidebar', actionId: 'open-library', location: 'sidebar' });
  ctx.registerAction({
    id: 'lesson-interview', name: 'Interview me', icon,
    run(context) {
      if (context.surface !== 'session') return;
      const chatId = context.sessionId;
      ctx.ui.openSurface({ title: 'Mock interview', background: 'opaque', content: (container, signal) => mountLessonPanel(container, chatId, signal) }, { signal: ctx.signal });
    },
  });
  ctx.placeAction({ id: 'lesson-interview-top-bar', actionId: 'lesson-interview', location: 'top-bar', sessions: ['teaching'] });
}
