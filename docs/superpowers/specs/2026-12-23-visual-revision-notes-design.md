# Visual revision notes (experiment)

Branch: `visual-revision-notes`. An experiment, not pushed or merged until the
owner of this fork says so.

## Intent

Revision notes today are a Markdown cheat sheet: text sections, four kinds of
Mermaid diagram (mind map, concept map, sequence diagram, one optional chart)
and 1-3 SVG pictures Claude draws. The learner wants to revise a lesson by
*looking*, not reading: every section drawn, few words, no Mermaid. They asked
for a real drawing package such as Excalidraw rather than more Mermaid.

## What the learner sees

The notes page becomes a column of **boards**, each a hand-drawn
(Excalidraw-style) picture with a one-line caption:

| Board | Replaces | Drawn as |
|---|---|---|
| Big idea | "The big idea" text | One large card: topic + one sentence |
| Mind map | Mermaid mindmap | Topic in the middle, branches and leaves around it |
| Concept map | Mermaid flowchart + first-principles chain | The lesson's ideas (its knowledge-graph nodes) as boxes, labelled arrows ("causes", "part of"); the first-principles chain drawn as a highlighted path |
| How it works | Mermaid sequence diagram + step list | Numbered boxes and arrows, one per step; the *why* as a small note under each box; optional lanes for the parts talking to each other |
| Key concepts, glossary, formulas, rules of thumb, use cases | Text sections | A grid of cards: a title and at most ~20 words each. ★ on terms the learner struggled with. Formulas and code as monospace text on the card |
| Worked example | Text | Numbered step cards left to right |
| Numbers | Mermaid xychart | Simple drawn bar chart from the lesson's numbers (only when there are numbers) |
| Watch out | Mistakes table | Red sticky notes: "You said … → Actually …" |

Kept as they are (not boards): the lesson's own figures and Claude's SVG
illustrations (shown as pictures between boards), the five self-test questions
with hidden answers, review dates, the write-your-summary check, Download PDF
and Download Markdown.

Each board has an **Edit** button. It opens that board full-screen in the
Excalidraw editor, where the learner can move things, draw, add text and
shapes. **Save** keeps the edited board with that lesson's notes; **Reset**
goes back to the generated drawing. Edits survive reloads.

Downloads: PDF prints the boards as pictures; Markdown embeds each board as an
SVG image with its caption.

Notes saved in the old format show the existing "make them again" message
(the format number goes up).

## Goals

- Every content section is a picture; text is labels and short captions.
- No Mermaid anywhere in revision notes.
- Boards are readable: no overlapping shapes, no text walls.
- Works offline (desktop app): nothing fetched from the internet at runtime.

## Non-goals

- No change to lessons, the knowledge graph page or any other plugin.
- No live collaboration, no drawing during a lesson.
- No change to how answers, review dates or the summary check work.

## Anti-goals (a failure even if it runs)

- Boards with overlapping boxes or cut-off labels.
- A page that is just text in boxes.
- Slowing the rest of the app: the drawing code loads only when a notes page
  opens.
- Fonts or scripts loaded from a CDN.

## Constraints

- The plugin's frontend is plain JavaScript using `ctx.ui` widgets; it is built
  with esbuild into `dist/` and served from `/api/plugins/revision-notes/assets/…`
  (nested paths allowed).
- Excalidraw (`@excalidraw/excalidraw` 0.18.1, MIT) is a React component, so the
  plugin bundles its own React 19 and React DOM. Large (several MB), so it is
  loaded on demand with a dynamic import (esbuild code splitting).
- Excalidraw loads its fonts from `window.EXCALIDRAW_ASSET_PATH` (a CDN by
  default). The build copies its font files into `dist/` and the plugin points
  that path at its own asset URL before loading Excalidraw.
- Licences: plugin is AGPL-3.0-only; Excalidraw, React and Rough.js are MIT;
  elkjs is EPL-2.0 OR GPL-3.0-or-later (GPL-3.0 is compatible with AGPL-3.0).
- Claude places shapes badly by coordinates, so **Claude never writes
  coordinates**.

## Approaches considered

1. **Claude writes structure, a layout engine places it, Excalidraw draws it**
   (chosen). Claude returns each board as data: nodes, labelled links, steps,
   cards. `elkjs` lays it out (layered for concept maps and processes, tree or
   radial for mind maps; a simple grid for cards). The plugin turns the layout
   into Excalidraw elements. Shown read-only as an exported SVG; the full editor
   opens only on Edit. Readable layouts, editable, no Mermaid.
2. **Claude writes Excalidraw scenes directly.** Simplest code, but the model
   must invent coordinates, so boxes overlap and labels clip. Rejected: fails
   the readability anti-goal.
3. **Rough.js hand-drawn SVG only, no Excalidraw.** Small and fast with the same
   look, but no editor; the learner asked for Excalidraw-style editing.
   Rejected. (tldraw also rejected: needs a paid licence key.)

## Decided

- Approach 1.
- On a separate branch, as an experiment.
- Boards and their mapping as in the table above; Edit/Save/Reset per board.

## Builder's calls (made here, open to change)

- Read-only boards render as SVG via Excalidraw's `exportToSvg` (fast,
  printable, same output for PDF and Markdown). The interactive editor mounts
  only after Edit.
- Saved edits are stored as the board's Excalidraw scene inside the lesson's
  existing notes JSON file, through a new backend call (`save-board`), size
  capped.
- The model's JSON changes from one Markdown body to a list of typed boards plus
  the existing fields (questions, checklist, illustrations). The validator
  rejects unknown board types and drops empty ones.
- Label limits enforced in code, not just in the prompt (long labels wrapped or
  truncated), so a wordy model reply can't produce a text wall.
- Colours: few, theme-neutral, on a light board background (boards are
  pictures, readable in dark and light themes and in print).

## Left to the builder

Exact prompt wording, element styling (roughness, stroke widths, card sizes),
ELK options, file layout inside `src/`, and test fixtures.
