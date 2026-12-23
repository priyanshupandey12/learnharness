import { toMarkdown, answersMarkdown, bodyMarkdown, reviewLine, summaryCheckMarkdown, svgDataUri } from './notes.cjs';
import { renderBoardSvg, displayWidth, sceneElements, drawInOrder } from './render.js';
import { openBoardEditor } from './editor.js';

const notesIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h5"/></svg>';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const message = error => (error && error.message) || String(error);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const PRINT_CSS = `
  :root{color-scheme:light;--background:#fff;--foreground:#111;--muted-foreground:#555;--border:#bbb;--card:#fff;--muted:#f3f3f3}
  html,body{background:#fff!important;color:#111!important}
  body{margin:0;padding:0 2mm;font-size:10.5pt;line-height:1.45}
  .rn-print h1{font-size:20pt;margin:0 0 2pt}.rn-print .meta{color:#555;margin:0 0 8pt}
  .rn-print h2{font-size:13pt;margin:12pt 0 4pt;padding-bottom:2pt;border-bottom:1px solid #bbb}
  .rn-print table{width:100%;border-collapse:collapse;break-inside:avoid}.rn-print th,.rn-print td{border:1px solid #bbb;padding:4pt 6pt;vertical-align:top;text-align:left}
  .rn-print th{background:#f3f3f3}.rn-print pre{white-space:pre-wrap;break-inside:avoid;border:1px solid #ddd;border-radius:4pt;padding:6pt}
  .rn-print svg{max-width:100%;max-height:150mm;height:auto}.rn-print .rn-figure{margin:8pt 0;text-align:center;break-inside:avoid}.rn-print .rn-figure img{max-width:100%!important;width:auto!important;max-height:120mm}.rn-print figcaption{font-size:9pt;color:#555}.rn-print figure{break-inside:avoid}
  .rn-print .rn-board-badge,.rn-print .rn-board-hint{display:none!important}
  .rn-print .rn-board{width:auto!important;left:auto!important;transform:none!important}
  .rn-print button:not(.rn-board-picture),.rn-print [role="button"]{display:none!important}
  .rn-print .rn-board-picture{display:block;width:100%;border:0;background:none;padding:0;font:inherit;color:inherit}
  .rn-print .answers{break-before:page}
  @page{margin:14mm}`;

/** Print what the learner sees: the rendered notes (diagram included) plus answers. */
function printRecord(record, notesEl, answersEl, summaryEl) {
  const head = [...document.querySelectorAll('link[rel="stylesheet"], style')].map(n => n.outerHTML).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(record.title)} – revision notes</title>${head}<style>${PRINT_CSS}</style></head>
    <body><div class="rn-print"><h1>${escapeHtml(record.title)}</h1><p class="meta">Lesson date ${escapeHtml(record.lessonDate)} · Review: ${escapeHtml(reviewLine(record))}</p>
    ${notesEl.innerHTML}${summaryEl ? `<h2>Your summary</h2>${summaryEl.innerHTML}` : ''}<section class="answers"><h2>Answers</h2>${answersEl.innerHTML}</section></div></body></html>`;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  frame.srcdoc = html;
  frame.addEventListener('load', () => {
    setTimeout(() => {
      try { frame.contentWindow.focus(); frame.contentWindow.print(); }
      finally { setTimeout(() => frame.remove(), 60000); }
    }, 300); // let copied stylesheets apply
  }, { once: true });
  document.body.append(frame);
}

function downloadMarkdown(record, boardSvgs) {
  const blob = new Blob([toMarkdown(record, boardSvgs)], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = el('a');
  link.href = url;
  link.download = `${record.title.replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'lesson'}-notes.md`;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function activate(ctx) {
  for (const capability of ['mountMarkdown', 'mountButton', 'openSurface']) {
    if (typeof ctx.ui?.[capability] !== 'function') throw new Error(`Revision notes needs a newer app with ctx.ui.${capability}.`);
  }
  const listeners = new Set();
  ctx.cleanup(ctx.onNotification(event => {
    if (event.pluginId && event.pluginId !== ctx.manifest.id) return;
    for (const fn of listeners) fn(event.data?.chatId);
  }));
  const onChange = (fn, signal) => { listeners.add(fn); signal.addEventListener('abort', () => listeners.delete(fn), { once: true }); };
  ctx.cleanup(ctx.onResync?.(() => { for (const fn of listeners) fn(undefined); }) ?? (() => {}));

  function widget(handle, signal) {
    if (signal.aborted) handle.dispose(); else signal.addEventListener('abort', () => handle.dispose(), { once: true });
    return handle;
  }
  function button(parent, label, onClick, signal, props = {}) {
    const slot = el('span', 'rn-button'); parent.append(slot);
    return widget(ctx.ui.mountButton(slot, { label, size: 'sm', variant: 'outline', ...props, onClick }, { signal }), signal);
  }
  function markdown(parent, text, signal) {
    const slot = el('div', 'rn-markdown'); parent.append(slot);
    return widget(ctx.ui.mountMarkdown(slot, { text }, { signal }), signal);
  }

  /** Notes for one lesson: start → generating → notes → summary check. */
  function mountLessonNotes(container, chatId, signal, { onBack } = {}) {
    const root = el('div', 'rn-root'); container.append(root);
    let summaryDraft = '', renderController = null, showForm = false;

    function render(state, error) {
      renderController?.abort();
      renderController = new AbortController();
      const local = AbortSignal.any([signal, renderController.signal]);
      root.replaceChildren();
      const head = el('div', 'rn-head');
      if (onBack) button(head, 'All notes', onBack, local, { variant: 'ghost' });
      head.append(el('h2', 'rn-title', state ? `Revision notes · ${state.title}` : 'Revision notes'));
      root.append(head);
      if (error) root.append(el('p', 'rn-error', error));
      if (!state) return;

      if (state.job?.status === 'generating') {
        root.append(el('p', 'rn-status', 'Writing your notes… this usually takes about a minute. You can close this and come back.'));
        return;
      }
      if (state.record && !showForm) { renderRecord(state.record, local); return; }
      if (!state.exists) { root.append(el('p', 'rn-muted', 'This lesson no longer exists.')); return; }

      if (state.job?.status === 'failed') root.append(el('p', 'rn-error', `Notes could not be made: ${state.job.error}`));
      const form = el('div', 'rn-form');
      form.append(el('p', 'rn-lead', state.record
        ? 'Make new notes for this lesson? They replace the current notes and your summary check.'
        : state.outdated
          ? 'Notes for this lesson use an older format. Make them again to get the new drawn boards.'
          : 'Claude turns this lesson into hand-drawn boards: a mind map, a concept map of its ideas, how it works step by step, key concepts and terms as cards, a worked example and your mistakes, plus a self-test. At the end you write your own summary and get it checked.'));
      const actions = el('div', 'rn-actions');
      button(actions, 'Make notes', async () => {
        try { showForm = false; render(await ctx.call('generate', { chatId })); }
        catch (e) { render(state, message(e)); }
      }, local, { variant: 'default' });
      if (state.record) button(actions, 'Cancel', () => { showForm = false; render(state); }, local, { variant: 'ghost' });
      form.append(actions);
      root.append(form);
    }

    function renderRecord(record, local) {
      const bar = el('div', 'rn-actions');
      root.append(bar);
      root.append(el('p', 'rn-muted', `Lesson date ${record.lessonDate} · Review: ${reviewLine(record)}`));
      const notesEl = el('div', 'rn-notes'); root.append(notesEl);
      const boardSvgs = {};
      const toDraw = [];
      for (const board of record.notes.boards) {
        const figure = el('figure', board.type === 'figure' ? 'rn-figure' : 'rn-figure rn-board');
        figure.dataset.board = board.id;
        notesEl.append(figure);
        // A drawn board is one big button: click (or Enter) opens it full screen.
        const picture = el(board.type === 'figure' ? 'div' : 'button', 'rn-board-picture');
        figure.append(picture);
        const row = el('div', 'rn-board-row'); figure.append(row);
        if (board.caption) row.append(el('figcaption', '', board.caption));
        const show = svg => {
          const img = el('img');
          img.src = svgDataUri(svg);
          img.alt = board.caption || 'Board';
          // Keep small text readable: shrink at most to 80%, then scroll sideways.
          img.addEventListener('load', () => {
            const width = displayWidth(img.naturalWidth, picture.clientWidth - 16);
            Object.assign(img.style, { width: `${width}px`, maxWidth: 'none' });
          }, { once: true });
          picture.replaceChildren(img);
        };
        if (board.type === 'figure') { show(record.notes.figures[board.figure].svg); continue; }
        const edited = record.edits?.[board.id]?.elements;
        if (edited) row.append(el('span', 'rn-board-badge', 'Edited'));
        row.append(el('span', 'rn-board-hint', 'Click to open'));
        picture.type = 'button';
        picture.title = 'Open full screen';
        picture.setAttribute('aria-label', `Open board full screen: ${board.caption || board.type}`);
        picture.addEventListener('click', async () => {
          try {
            const elements = await sceneElements(board, edited);
            const ids = { chatId, boardId: board.id, createdAt: record.createdAt };
            openBoardEditor(ctx.ui, {
              title: board.caption || 'Board', elements, signal,
              onSave: async next => { const state = await ctx.call('save-board', { ...ids, elements: next }); if (!signal.aborted) render(state); },
              onReset: async () => { const state = await ctx.call('reset-board', ids); if (!signal.aborted) render(state); },
            });
          } catch (error) { if (!local.aborted) row.append(el('span', 'rn-error', `Could not open: ${message(error)}`)); }
        }, { signal: local });
        picture.append(el('span', 'rn-muted', 'Drawing…'));
        toDraw.push({ board, edited, picture, show });
      }
      // One board at a time, top to bottom, so the first appear quickly.
      void drawInOrder(toDraw, async ({ board, edited, picture, show }) => {
        try {
          const svg = await renderBoardSvg(board, edited);
          if (!local.aborted) { boardSvgs[board.id] = svg; show(svg); }
        } catch (error) {
          if (!local.aborted) picture.replaceChildren(el('span', 'rn-error', `This board could not be drawn: ${message(error)}`));
        }
      }, local);
      markdown(notesEl, bodyMarkdown(record), local);
      const answers = el('div', 'rn-answers'); root.append(answers);
      // Answers stay rendered (hidden) so the PDF can include them.
      const answersEl = el('div', 'rn-answers-body'); answersEl.hidden = true;
      const toggle = button(answers, 'Show answers', () => {
        answersEl.hidden = !answersEl.hidden;
        toggle.update({ label: answersEl.hidden ? 'Show answers' : 'Hide answers' });
      }, local);
      answers.append(answersEl);
      markdown(answersEl, answersMarkdown(record), local);
      const summaryEl = renderSummary(record, local);
      button(bar, 'Download PDF', () => printRecord(record, notesEl, answersEl, summaryEl.querySelector('.rn-summary-result')), local, { variant: 'default' });
      button(bar, 'Download Markdown', () => downloadMarkdown(record, boardSvgs), local);
      button(bar, 'Make new notes', () => { showForm = true; void load(); }, local, { variant: 'ghost' });
    }

    /** Write-after-reading summary, checked against the notes' must-know points. */
    function renderSummary(record, local) {
      const section = el('section', 'rn-summary'); root.append(section);
      section.append(el('h3', 'rn-subtitle', 'Your summary'));
      const check = record.summaryCheck;
      let editing = !check;
      const draw = () => {
        section.querySelectorAll('.rn-summary-body').forEach(n => n.remove());
        const body = el('div', 'rn-summary-body'); section.append(body);
        const bodySignal = AbortSignal.any([local, drawController.signal]);
        if (!editing && check) {
          const result = el('div', 'rn-summary-result'); body.append(result);
          markdown(result, summaryCheckMarkdown(check), bodySignal);
          const row = el('div', 'rn-actions'); body.append(row);
          button(row, 'Write it again', () => { editing = true; summaryDraft = summaryDraft || ''; redraw(); }, bodySignal);
          return;
        }
        body.append(el('p', 'rn-lead', `Close the notes in your head and write what you learned in your own words. Claude checks it against ${record.notes.checklist.length} must-know points.`));
        const area = el('textarea', 'rn-textarea');
        area.rows = 5; area.placeholder = 'In 3–5 lines: what did you learn, and why does it matter?'; area.value = summaryDraft;
        area.addEventListener('input', () => { summaryDraft = area.value; });
        body.append(area);
        const err = el('p', 'rn-error'); body.append(err);
        const row = el('div', 'rn-actions'); body.append(row);
        const submit = button(row, 'Check my summary', async () => {
          err.textContent = '';
          submit.update({ disabled: true, label: 'Checking…' });
          try { const next = await ctx.call('check-summary', { chatId, summary: summaryDraft }); summaryDraft = ''; if (!signal.aborted) render(next); }
          catch (e) { if (!bodySignal.aborted) { err.textContent = message(e); submit.update({ disabled: false, label: 'Check my summary' }); } }
        }, bodySignal, { variant: 'default' });
        if (check) button(row, 'Cancel', () => { editing = false; redraw(); }, bodySignal, { variant: 'ghost' });
      };
      let drawController = new AbortController();
      const redraw = () => { drawController.abort(); drawController = new AbortController(); draw(); };
      draw();
      return section;
    }

    async function load() {
      try { const state = await ctx.call('get', { chatId }); if (!signal.aborted) render(state); }
      catch (e) { if (!signal.aborted) render(null, message(e)); }
    }
    onChange(changed => { if (!changed || changed === chatId) void load(); }, signal);
    render(null);
    void load();
    return () => { renderController?.abort(); root.remove(); };
  }

  function mountLibrary(container, signal) {
    const root = el('div', 'rn-library'); container.append(root);
    let selected = null, inner = null;
    async function render() {
      inner?.abort(); inner = new AbortController();
      const local = AbortSignal.any([signal, inner.signal]);
      root.replaceChildren();
      if (selected) {
        const bar = el('div', 'rn-actions');
        const id = selected;
        button(bar, 'Open lesson', () => ctx.app.openSession(id), local);
        mountLessonNotes(root, selected, local, { onBack: () => { selected = null; void render(); } });
        root.prepend(bar);
        return;
      }
      root.append(el('h2', 'rn-title', 'Revision notes'));
      let list;
      try { list = (await ctx.call('list')).notes; } catch (e) { if (!local.aborted) root.append(el('p', 'rn-error', message(e))); return; }
      if (local.aborted) return;
      if (!list.length) { root.append(el('p', 'rn-muted', 'No notes yet. Open a lesson and choose Revision notes in its top bar.')); return; }
      const ul = el('ul', 'rn-list');
      for (const item of list) {
        const li = el('li', 'rn-item');
        const open = el('button', 'rn-item-button');
        open.type = 'button';
        open.append(el('span', 'rn-item-title', item.title), el('span', 'rn-muted', `Lesson date ${item.lessonDate}`));
        open.addEventListener('click', () => { selected = item.chatId; void render(); });
        li.append(open); ul.append(li);
      }
      root.append(ul);
    }
    onChange(() => { if (!selected) void render(); }, signal);
    void render();
    return () => { inner?.abort(); root.remove(); };
  }

  ctx.registerView({ id: 'library', name: 'Revision notes', mount: mountLibrary });
  ctx.registerAction({ id: 'open-library', name: 'Revision notes', icon: notesIcon, run: () => ctx.app.openView('library') });
  ctx.placeAction({ id: 'library-sidebar', actionId: 'open-library', location: 'sidebar' });
  ctx.registerAction({
    id: 'lesson-notes',
    name: 'Revision notes',
    icon: notesIcon,
    run(context) {
      if (context.surface !== 'session') return;
      const chatId = context.sessionId;
      ctx.ui.openSurface({
        title: 'Revision notes',
        background: 'opaque',
        content: (container, signal) => mountLessonNotes(container, chatId, signal),
      }, { signal: ctx.signal });
    },
  });
  ctx.placeAction({ id: 'lesson-notes-top-bar', actionId: 'lesson-notes', location: 'top-bar', sessions: ['teaching'] });
}


