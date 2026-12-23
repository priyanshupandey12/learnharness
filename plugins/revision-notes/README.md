# Revision notes

Turns a finished lesson into a fully visual cheat sheet: hand-drawn boards that teach the topic again.

- **Revision notes** button in a lesson's top bar, and a **Revision notes** page in the sidebar listing every saved note.
- Boards, drawn in Excalidraw's hand-drawn style with a one-line caption each: the big idea, a mind map, a concept map of the lesson's ideas (the first-principles chain highlighted), how it works (numbered steps with *why* notes and small code), cards for key concepts, terms (★ marks terms you struggled with), formulas, rules of thumb and use cases, a worked example, a bar chart when the lesson compares numbers, and red "watch out" notes built from the questions you got wrong.
- Claude only describes what is on each board; the plugin lays it out (elkjs for concept maps) so boxes never overlap. No Mermaid.
- **Edit** opens a board in the Excalidraw editor: move things, draw, add notes. **Save** keeps your version with the lesson's notes; **Reset to generated** goes back. Pasted pictures are not saved. Making new notes starts fresh.
- Figures: the lesson's own verified figures are reused, and Claude draws 1-3 extra SVG illustrations. Figures render as images, so their SVG never runs as code.
- Five self-test questions with hidden answers, review dates (1 day, 1 week, 1 month), and a summary you write *after* reading, checked against the lesson's must-know points.
- **Download PDF** (prints what you see, answers last) or **Download Markdown** (boards and figures embedded as pictures).

Notes use only what the lesson taught, except term definitions and use cases, which may add general knowledge marked *(beyond the lesson)*. Generation uses the strong model slot and takes about 2-3 minutes. Notes are saved as one JSON file per lesson under the plugin's data directory; older formats ask to be remade.

Excalidraw, React and elkjs load only when a notes page draws a board, and their fonts ship with the plugin, so nothing is fetched from the internet.
