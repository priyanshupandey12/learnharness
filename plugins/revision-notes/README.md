# Revision notes

Turns a finished lesson into a short, visual cheat sheet that teaches the topic again.

- **Revision notes** button in a lesson's top bar, and a **Revision notes** page in the sidebar listing every saved note.
- Sections: the big idea, a first-principles chain, mind map, concept map, key concepts, a glossary of every term (★ marks terms you struggled with), how it works (numbered sequence diagram + steps with *why* and small commented code), a worked example, formula cards, rules of thumb, use cases, and a "watch out" table built from the questions you got wrong.
- Figures: the lesson's own verified figures are reused, and Claude draws 1-3 extra SVG illustrations. Figures render as images, so their SVG never runs as code.
- Five self-test questions with hidden answers, review dates (1 day, 1 week, 1 month), and a summary you write *after* reading, checked against the lesson's must-know points.
- **Download PDF** (prints what you see, answers last) or **Download Markdown** (figures embedded).

Notes use only what the lesson taught, except glossary definitions and use cases, which may add general knowledge marked *(beyond the lesson)*. Generation uses the strong model slot and takes about 2-3 minutes. Notes are saved as one JSON file per lesson under the plugin's data directory; older formats ask to be remade.
