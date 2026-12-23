# Visual Revision Notes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Revision notes cheat sheet (Markdown + Mermaid) with hand-drawn Excalidraw boards that Claude describes as structure, a layout engine places, and the learner can edit.

**Architecture:** The backend asks Claude for typed boards (no coordinates) and validates them in a pure module (`boards.cjs`). The frontend lays each board out (`layout.js`, elkjs where a graph needs it) into Excalidraw element skeletons, renders them read-only as SVG with Excalidraw's `exportToSvg`, and opens the full Excalidraw editor on Edit. Excalidraw + React load lazily from a split chunk; fonts ship in `dist/fonts`.

**Tech Stack:** `@excalidraw/excalidraw` 0.18.1, `react` / `react-dom` 19.2.x, `elkjs` 0.12.2, esbuild 0.28.2 (code splitting), `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-23-visual-revision-notes-design.md`

All paths below are relative to `plugins/revision-notes/` unless they start with `docs/`.

## Global Constraints

- Branch `visual-revision-notes`; nothing pushed until the fork's owner says so.
- No Mermaid anywhere in revision notes (prompt, rendering, export).
- Claude never writes coordinates; all positions come from `layout.js`.
- Nothing fetched from the internet at runtime: `window.EXCALIDRAW_ASSET_PATH` points at the plugin's own asset URL; fonts copied into `dist/fonts`.
- Excalidraw/React load only when a notes page renders a board (dynamic import), never at plugin activation.
- Licences: plugin AGPL-3.0-only; new deps MIT (Excalidraw, React) and EPL-2.0 OR GPL-3.0-or-later (elkjs).
- Text limits enforced in code: label ≤ 6 words and ≤ 48 chars; card text ≤ 20 words and ≤ 160 chars; caption ≤ 90 chars; code ≤ 8 lines × 70 chars. Over-long text is cut at a word boundary and ends with "…".
- Boards draw on a light background (`#ffffff`) with at most 3 colours plus grey, in every app theme and in print.
- `NOTES_FORMAT` goes from 5 to 6; old notes keep showing the existing "make them again" message.
- Kept unchanged in behaviour: lesson figures and Claude SVG illustrations (as images), 5 self-test questions with hidden answers, review dates, summary check, Download PDF, Download Markdown.

## Review Focus

1. A lesson with no extracted graph ideas: the concept map comes from the transcript; a concept map with fewer than 3 nodes is dropped and the page still renders the other boards. (Task 2 test `drops a concept map with fewer than 3 nodes`.)
2. Long or non-Latin labels (Hindi, CJK, emoji): wrapped and cut to the limits, never wider than their box. (Task 4 test `wide and non-Latin labels stay inside their boxes`.)
3. Offline/desktop: no request to `esm.sh`, `unpkg.com` or `jsdelivr`. (Task 1 Step 6 browser network check; Task 1 test `built bundle names no CDN`.)
4. Edits made, then "Make new notes": old edits are discarded, not applied to new boards. (Task 6 test `new notes discard edits from the previous notes`.)
5. A huge edited board (pasted images): refused with a readable error; pasted image files are not stored. (Task 6 test `save-board refuses scenes over 2,000,000 characters and strips files`.)

---

### Task 1: Bundle Excalidraw lazily with local fonts

**Files:**
- Modify: `package.json`, `scripts/build.mjs`
- Create: `src/excalidraw.js`
- Test: `tests/build.test.mjs`

**Interfaces:**
- Produces: `loadExcalidraw(): Promise<{ React, createRoot, Excalidraw, exportToSvg, convertToExcalidrawElements }>` in `src/excalidraw.js` (memoised; sets `window.EXCALIDRAW_ASSET_PATH = new URL('./', import.meta.url).href` before the dynamic `import('./excalidraw-entry.js')`).
- Produces: build output `dist/main.js`, `dist/chunks/*.js`, `dist/fonts/**`, `dist/styles.css` (plugin CSS + Excalidraw `index.css` appended).

- [ ] **Step 1:** Add dependencies `@excalidraw/excalidraw@0.18.1`, `react@19.2.8`, `react-dom@19.2.8`, `elkjs@0.12.2` (exact versions) and run `npm install` in the plugin folder. Change the test script to `node --test tests/*.test.cjs tests/*.test.mjs`.
- [ ] **Step 2: Write the failing test** `tests/build.test.mjs`: runs `node scripts/build.mjs`, then asserts `dist/main.js` exists and does not contain `@excalidraw` code (size under 200 KB), at least one file in `dist/chunks/` contains `exportToSvg`, `dist/fonts` contains a `.woff2` file, `dist/styles.css` contains `.excalidraw`, and test `built bundle names no CDN`: `dist/main.js` assigns `window.EXCALIDRAW_ASSET_PATH` before its first dynamic `import(` (string-position check), so Excalidraw's built-in CDN fallback is never used. (The runtime proof is the network check in Step 6.)
- [ ] **Step 3:** Run `npm test`; expect FAIL (no chunks, no fonts).
- [ ] **Step 4:** Implement: `src/excalidraw-entry.js` re-exports the five names; `src/excalidraw.js` as in Interfaces; `scripts/build.mjs` builds `main.js` with `splitting: true, outdir: dist, entryNames: '[name]', chunkNames: 'chunks/[name]-[hash]', format: 'esm'`, copies `node_modules/@excalidraw/excalidraw/dist/prod/fonts` → `dist/fonts`, and writes `dist/styles.css` as `src/styles.css` + Excalidraw `dist/prod/index.css`. Keep the existing safety checks (no symlinked `dist`, no `dist/data`).
- [ ] **Step 5:** Run `npm test`; expect PASS.
- [ ] **Step 6: Verify in the app.** From the repo root run `npm run plugins:build-core` and `npx next dev -H localhost`; temporarily call `loadExcalidraw()` from the library view and render one `exportToSvg` rectangle with text. In Chrome confirm: the SVG shows in the hand-drawn font, and the network list shows chunk and font requests only to `/api/plugins/revision-notes/assets/…`. Remove the temporary call.
- [ ] **Step 7: Commit** `git add package.json package-lock.json scripts/build.mjs src/excalidraw.js src/excalidraw-entry.js tests/build.test.mjs && git commit -m "Bundle Excalidraw lazily with local fonts in Revision notes"`

### Task 2: Board schema and validation

**Files:**
- Create: `src/boards.cjs`
- Test: `tests/boards.test.cjs`

**Interfaces:**
- Produces `BOARD_TYPES = ['bigIdea','mindMap','conceptMap','process','cards','example','chart','mistakes','figure']` and these shapes (every board has `id: string` matching `^b\d{1,2}$` and `caption: string`):
  - `bigIdea { title, text }`
  - `mindMap { root, branches: [{ label, leaves: string[] }] }` (3-6 branches, ≤ 4 leaves each)
  - `conceptMap { nodes: [{ id, label }], links: [{ from, to, label }], path: string[] }` (3-12 nodes; `path` = first-principles chain as node ids, optional)
  - `process { lanes: string[], steps: [{ label, why, lane?, code? }] }` (1-10 steps; `lane` must be in `lanes`)
  - `cards { title, cards: [{ title, text, star?: boolean, mono?: string }] }` (1-12 cards; used for key concepts, terms, formulas, rules of thumb, use cases)
  - `example { steps: [{ label, result }] }` (1-8)
  - `chart { unit?, bars: [{ label, value: number }] }` (2-8 finite numbers)
  - `mistakes { items: [{ thought, truth, why }] }` (1-6)
  - `figure { figure }` (an id present in the available figures)
- Produces `validateBoards(raw: unknown, { figureIds: Set<string> }): Board[]` (throws `The model returned notes without boards.` when nothing valid remains), `clip(text, { words, chars }): string`, `boardsText(boards): string` (plain-text outline, one line per label, used for the summary-check prompt and as Markdown captions).

- [ ] **Step 1: Write the failing tests** in `tests/boards.test.cjs`: `keeps valid boards of every type in order`; `drops unknown types and empty boards`; `drops a concept map with fewer than 3 nodes`; `drops links to unknown nodes and path ids that are not nodes`; `clips labels to 6 words / 48 chars and card text to 20 words / 160 chars, ending with …`; `drops chart bars that are not finite numbers`; `drops a figure board whose figure is not available`; `throws when no board survives`; `boardsText lists captions and labels`.
- [ ] **Step 2:** Run `npm test`; expect FAIL (module missing).
- [ ] **Step 3:** Implement `src/boards.cjs` with the limits in Global Constraints and the counts above (extra items are cut, not rejected).
- [ ] **Step 4:** Run `npm test`; expect PASS.
- [ ] **Step 5: Commit** `git add src/boards.cjs tests/boards.test.cjs && git commit -m "Validate Revision notes boards"`

### Task 3: Ask Claude for boards instead of Markdown

**Files:**
- Modify: `src/notes.cjs`, `src/backend.cjs`
- Test: `tests/notes.test.cjs`

**Interfaces:**
- Consumes: `validateBoards`, `boardsText` (Task 2); `cleanSvg` (existing).
- Produces: `validateNotes(raw, { lessonFigures }) → { boards: Board[], selfTest, checklist, figures }` (no `markdown`); `NOTES_FORMAT = 6`; `buildSummaryCheckPrompt` uses `boardsText(record.notes.boards)` where it used `record.notes.markdown`.

- [ ] **Step 1: Update the failing tests** in `tests/notes.test.cjs`: `prompt asks for boards and never mentions mermaid` (assert `buildPrompt(...)` includes `"boards"` and every type name from `BOARD_TYPES`, and does not match `/mermaid/i`); rewrite `parses fenced JSON and validates notes` and `figures: …` to the boards shape (figure boards keep only available figures; `notes.figures` holds only placed figures); `summary check prompt carries the boards outline`; drop the Markdown-body tests that no longer apply.
- [ ] **Step 2:** Run `npm test`; expect FAIL.
- [ ] **Step 3:** Replace `NOTES_SPEC` with a boards spec: one entry per board type saying what it is for and its counts; the order bigIdea, mindMap, conceptMap (with `path` from the first-principles chain), process, cards (key concepts), cards (terms, ★ rules and "*(beyond the lesson)*" kept from today's spec), example, chart (only when the lesson has numbers), cards (formulas, rules of thumb, use cases; optional), mistakes (only when there are wrong answers), figure boards placed after the board they explain; "no coordinates, no Mermaid, labels are 1-6 plain words". Keep `illustrations`, `selfTest`, `checklist` as today. Update the reply JSON example in `buildPrompt`. Remove `splitFigures`, `bodyMarkdown`'s Markdown body and `MAX_NOTES_MARKDOWN` uses that only served Markdown notes.
- [ ] **Step 4:** Run `npm test`; expect PASS.
- [ ] **Step 5: Commit** `git add src/notes.cjs src/backend.cjs tests/notes.test.cjs && git commit -m "Ask for Revision notes as boards, not Markdown"`

### Task 4: Lay out boards

**Files:**
- Create: `src/layout.js`
- Test: `tests/layout.test.mjs`

**Interfaces:**
- Consumes: `Board` (Task 2).
- Produces: `layoutBoard(board: Board): Promise<{ skeletons: ExcalidrawElementSkeleton[], width: number, height: number }>` (pure data; no DOM, no Excalidraw import). Skeletons are rectangles/ellipses with `label: { text }`, text elements, and arrows with `start: { id }`, `end: { id }`, `label`. `measure(text, fontSize): { width, height }` estimates by character count (wide characters — CJK and emoji — count as 2) and wraps at a max box width of 220 px.
- Layout per type: `conceptMap` elkjs `layered`, direction DOWN, `path` nodes and links stroked in the accent colour; `mindMap` elkjs `mrtree` with the root in the centre; `process` steps left to right numbered "1."…, one row per lane, `why` as small grey text under each box, `code` as monospace text under it; `cards` and `mistakes` a 3-column grid (mistakes red `#e03131` stroke, light red fill); `example` a row of numbered cards; `chart` bars scaled to the largest value with value labels; `bigIdea` one large card. Colours: stroke `#1e1e1e`, accent `#1971c2`, grey `#868e96`, mistake red `#e03131`; background `#ffffff`.

- [ ] **Step 1: Write the failing tests** in `tests/layout.test.mjs`, using one fixture board per type: `every board lays out inside its width and height`; `no two boxes overlap` (axis-aligned rectangle intersection on all non-arrow skeletons); `every concept-map link becomes an arrow bound to existing ids`; `process steps are numbered in order`; `wide and non-Latin labels stay inside their boxes` (fixture labels in Hindi, Chinese and with emoji at the length limit); `figure boards are not laid out` (throws or returns empty, callers skip them).
- [ ] **Step 2:** Run `npm test`; expect FAIL.
- [ ] **Step 3:** Implement `src/layout.js` (import `elkjs/lib/elk.bundled.js`).
- [ ] **Step 4:** Run `npm test`; expect PASS.
- [ ] **Step 5: Commit** `git add src/layout.js tests/layout.test.mjs && git commit -m "Lay out Revision notes boards"`

### Task 5: Show boards on the notes page and in downloads

**Files:**
- Create: `src/render.js`
- Modify: `src/main.js`, `src/notes.cjs` (`toMarkdown`), `src/styles.css`
- Test: `tests/notes.test.cjs`

**Interfaces:**
- Consumes: `loadExcalidraw` (Task 1), `layoutBoard` (Task 4), `boardsText` (Task 2), `record.edits?.[boardId]?.elements` (Task 6 writes it; absent until then).
- Produces: `renderBoardSvg(board, edited?: ExcalidrawElement[]): Promise<string>` in `src/render.js` (edited elements win over the generated layout; `exportToSvg` with `exportBackground: true`, `viewBackgroundColor: '#ffffff'`, embedded fonts); `toMarkdown(record, boardSvgs: Record<string, string>)` embeds each board as `![caption](data:image/svg+xml…)` in board order, figures as today, then summary and answers.

- [ ] **Step 1: Write the failing test** `markdown download embeds board pictures in order with captions`: `toMarkdown(record, { b1: '<svg…>', b2: '<svg…>' })` contains both data URIs in order, each preceded by its caption, contains no `mermaid`, and still ends with `## Answers`.
- [ ] **Step 2:** Run `npm test`; expect FAIL.
- [ ] **Step 3:** Implement `toMarkdown` and `renderBoardSvg`. In `main.js` `renderRecord`: for each board create `figure.rn-board` with a placeholder ("Drawing…"), then fill it with `<img>` from `renderBoardSvg` (data URI) and a `figcaption`; figure boards render the stored SVG as today; keep self-test, answers toggle, review line and summary. Download PDF prints the same `<img>`s; Download Markdown passes the rendered SVGs. Update the form's lead text to describe the boards. CSS: boards full width, `max-width: 100%`, white rounded panel.
- [ ] **Step 4:** Run `npm test`; expect PASS. Rebuild and open a lesson's notes page in the app: the "make them again" message shows for old notes.
- [ ] **Step 5: Commit** `git add src/render.js src/main.js src/notes.cjs src/styles.css tests/notes.test.cjs && git commit -m "Show Revision notes as drawn boards"`

### Task 6: Edit, save and reset a board

**Files:**
- Create: `src/editor.js`
- Modify: `src/backend.cjs`, `src/main.js`
- Test: `tests/backend.test.cjs`

**Interfaces:**
- Consumes: `loadExcalidraw` (Task 1), `layoutBoard` (Task 4), `renderBoardSvg` (Task 5).
- Produces backend calls `save-board { chatId, boardId, createdAt, elements } → state` and `reset-board { chatId, boardId, createdAt } → state`. Stored as `record.edits[boardId] = { elements, savedAt }`. `createdAt` must equal the record's `createdAt` or the call fails with `These notes changed. Reopen them and try again.`; `elements` JSON over 2,000,000 characters fails with `This drawing is too big to save.`; any `files` / `fileId` image data is stripped before saving. A new `generate` writes a record without `edits`.
- Produces `openBoardEditor({ board, elements, onSave(elements), onReset(), signal })` in `src/editor.js`: opens `ctx.ui.openSurface` (opaque) holding the Excalidraw React component (light theme, `initialData: { elements, appState: { viewBackgroundColor: '#ffffff' } }`) with Save, Reset and Close buttons.

- [ ] **Step 1: Write the failing tests** in `tests/backend.test.cjs` (activate the backend with a fake `ctx` exposing `handle`, `events.emit`, `dataDirectory`, `learning.getSession`, `signal`): `save-board stores elements and get returns them`; `reset-board removes the edit`; `save-board refuses a stale createdAt`; `save-board refuses scenes over 2,000,000 characters and strips files`; `new notes discard edits from the previous notes`.
- [ ] **Step 2:** Run `npm test`; expect FAIL.
- [ ] **Step 3:** Implement the two backend calls and `src/editor.js`; in `main.js` add an **Edit** button under each drawn board that opens the editor with the saved edit or the generated layout (converted with `convertToExcalidrawElements`), and re-renders the board after Save/Reset.
- [ ] **Step 4:** Run `npm test`; expect PASS.
- [ ] **Step 5: Commit** `git add src/editor.js src/backend.cjs src/main.js tests/backend.test.cjs && git commit -m "Edit, save and reset Revision notes boards"`

### Task 7: README and end-to-end check

**Files:**
- Modify: `README.md`, `manifest.json` (description only, version `0.2.0`), `package.json` (version `0.2.0`)

- [ ] **Step 1:** Update the README bullets to describe boards, Edit/Save/Reset, no Mermaid, offline fonts, and the format bump.
- [ ] **Step 2:** Run `npm test` in the plugin and `npx tsc --noEmit` at the repo root; expect both clean.
- [ ] **Step 3: End-to-end (needs the owner's OK: it uses their model and costs tokens).** Build core plugins, start the app, open a finished lesson, Make notes, and check in Chrome: every board draws without overlaps; Edit → move a box → Save survives a reload; Reset restores; Download PDF and Markdown contain the boards; network shows no CDN requests; no console errors.
- [ ] **Step 4: Commit** `git add README.md manifest.json package.json && git commit -m "Describe visual Revision notes"`
