// Lay out a board as Excalidraw element skeletons. Claude never gives
// coordinates: every position comes from here. Pure data — no DOM, no
// Excalidraw import — so it runs in tests and before Excalidraw has loaded.
import ELK from 'elkjs/lib/elk.bundled.js';

export const MAX_TEXT_WIDTH = 220;
export const MAX_CODE_WIDTH = 420;
export const HERO_WIDTH = 360; // the big-idea card
export const CARD_CODE_WIDTH = 300; // a formula or code line on a card
export const HERO_FONT_SIZE = 24;
export const HAND_FONT = 5; // Excalifont
export const CODE_FONT = 3; // Cascadia
const PAD = 14; // inside a box
const MARGIN = 24; // around the board
const LINE = 1.35;
const COLOR = { ink: '#1e1e1e', accent: '#1971c2', accentFill: '#e7f5ff', grey: '#868e96', note: '#495057', red: '#e03131', redFill: '#ffe3e3', card: '#f8f9fa' };

/** How many "narrow character" widths a character takes: CJK and emoji 2, combining marks 0. */
function units(char) {
  const c = char.codePointAt(0);
  if ((c >= 0x0300 && c <= 0x036f) || (c >= 0x0900 && c <= 0x0903) || (c >= 0x093a && c <= 0x094f) || (c >= 0x0951 && c <= 0x0957)
    || (c >= 0x0962 && c <= 0x0963) || c === 0x200d || (c >= 0xfe00 && c <= 0xfe0f)) return 0;
  if ((c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff)
    || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0x1f000 && c <= 0x1faff) || (c >= 0x20000 && c <= 0x3fffd)) return 2;
  return 1;
}
const lineWidth = (line, fontSize) => [...line].reduce((sum, ch) => sum + units(ch), 0) * fontSize * 0.6;

/** Size of already-wrapped text (lines split on "\n"). */
export function measure(text, fontSize) {
  const lines = String(text).split('\n');
  return { width: Math.max(0, ...lines.map(l => lineWidth(l, fontSize))), height: lines.length * fontSize * LINE };
}

/** Wrap each paragraph to maxWidth, breaking inside words that are wider on their own (CJK has no spaces). */
export function wrap(text, fontSize, maxWidth = MAX_TEXT_WIDTH) {
  const out = [];
  for (const paragraph of String(text).split('\n')) {
    let line = '';
    const push = () => { out.push(line); line = ''; };
    for (const word of paragraph.split(' ')) {
      const candidate = line ? `${line} ${word}` : word;
      if (lineWidth(candidate, fontSize) <= maxWidth) { line = candidate; continue; }
      if (line) push();
      if (lineWidth(word, fontSize) <= maxWidth) { line = word; continue; }
      for (const ch of word) {
        if (lineWidth(line + ch, fontSize) > maxWidth && line) push();
        line += ch;
      }
    }
    push();
  }
  return out.join('\n');
}

// Sizes Excalidraw measured on a first pass (id → {width, height}), set only while a
// layout creates its boxes (synchronously, before any await) — see layoutBoard.
let MEASURED = null;
/** Grow an element to its measured size: real fonts can need more room than the estimate. */
function measured(el) {
  const m = MEASURED?.[el.id];
  if (m) { el.width = Math.max(el.width, Math.ceil(m.width)); el.height = Math.max(el.height, Math.ceil(m.height)); }
  return el;
}

const textSize = (text, fontSize, maxWidth) => { const wrapped = wrap(text, fontSize, maxWidth); return { wrapped, ...measure(wrapped, fontSize) }; };

/** A box sized to its label. Position is set later with place(). */
function box(id, text, { fontSize = 18, minWidth = 110, shape = 'rectangle', stroke = COLOR.ink, fill = COLOR.card, align = 'center', maxWidth } = {}) {
  const t = textSize(text, fontSize, maxWidth);
  const grow = shape === 'ellipse' ? 1.45 : 1;
  return measured({
    type: shape, id, x: 0, y: 0,
    width: Math.ceil(Math.max(minWidth, t.width * grow + 2 * PAD)), height: Math.ceil(t.height * grow + 2 * PAD),
    strokeColor: stroke, backgroundColor: fill, fillStyle: 'solid', roughness: 1, strokeWidth: 2, roundness: shape === 'rectangle' ? { type: 3 } : null,
    label: { text: t.wrapped, fontSize, fontFamily: HAND_FONT, textAlign: align, verticalAlign: 'middle', strokeColor: COLOR.ink },
  });
}

function textEl(id, text, { fontSize = 15, color = COLOR.grey, font = HAND_FONT, maxWidth = font === CODE_FONT ? MAX_CODE_WIDTH : MAX_TEXT_WIDTH } = {}) {
  const t = font === CODE_FONT ? { wrapped: text, ...measure(text, fontSize) } : textSize(text, fontSize, maxWidth);
  if (font === CODE_FONT && t.width > maxWidth) Object.assign(t, textSize(text, fontSize, maxWidth));
  return measured({ type: 'text', id, x: 0, y: 0, width: Math.ceil(t.width), height: Math.ceil(t.height), text: t.wrapped, fontSize, fontFamily: font, strokeColor: color, textAlign: 'left', verticalAlign: 'top' });
}

const place = (el, x, y) => Object.assign(el, { x: Math.round(x), y: Math.round(y) });

const centre = el => ({ x: el.x + el.width / 2, y: el.y + el.height / 2 });

/** Where the line from el's centre toward `toward` leaves el's border (rectangle or ellipse). */
function border(el, toward) {
  const c = centre(el), dx = toward.x - c.x, dy = toward.y - c.y;
  const rx = el.width / 2, ry = el.height / 2;
  if (!dx && !dy) return c;
  const t = el.type === 'ellipse'
    ? 1 / Math.sqrt((dx / rx) ** 2 + (dy / ry) ** 2)
    : Math.min(dx ? rx / Math.abs(dx) : Infinity, dy ? ry / Math.abs(dy) : Infinity);
  return { x: c.x + dx * t, y: c.y + dy * t };
}

/** A line from one box's border to another's, along `route` (absolute points) when given. */
function arrow(id, from, to, { label, color = COLOR.ink, head = 'arrow', route } = {}) {
  const pts = route ?? [border(from, centre(to)), border(to, centre(from))];
  const [a] = pts;
  const el = {
    type: 'arrow', id, x: a.x, y: a.y, width: pts.at(-1).x - a.x, height: pts.at(-1).y - a.y,
    points: pts.map(p => [p.x - a.x, p.y - a.y]), strokeColor: color, strokeWidth: 2, roughness: 1,
    start: { id: from.id }, end: { id: to.id }, endArrowhead: head,
  };
  if (label) el.label = { text: label, fontSize: 14, fontFamily: HAND_FONT, strokeColor: color };
  return el;
}

/** Shift everything so the board starts at MARGIN, and measure it. */
function finish(skeletons) {
  const solid = skeletons.filter(s => s.type !== 'arrow');
  const minX = Math.min(...solid.map(s => s.x)), minY = Math.min(...solid.map(s => s.y));
  for (const s of skeletons) { s.x += MARGIN - minX; s.y += MARGIN - minY; }
  return {
    skeletons,
    width: Math.ceil(Math.max(...solid.map(s => s.x + s.width)) + MARGIN),
    height: Math.ceil(Math.max(...solid.map(s => s.y + s.height)) + MARGIN),
  };
}

/** Lay boxes out in rows of `columns`, each row as tall as its tallest box. */
function grid(items, columns, gap = 24, top = 0) {
  const width = Math.max(...items.map(b => b.width));
  let y = top;
  for (let i = 0; i < items.length; i += columns) {
    const row = items.slice(i, i + columns);
    const height = Math.max(...row.map(b => b.height));
    row.forEach((b, j) => { b.width = width; b.height = height; place(b, j * (width + gap), y); });
    y += height + gap;
  }
  return y;
}

const LAYOUTS = {
  bigIdea(b) {
    const card = box(`${b.id}-idea`, [b.title, b.text].filter(Boolean).join('\n\n'), { fontSize: HERO_FONT_SIZE, stroke: COLOR.accent, fill: COLOR.accentFill, maxWidth: HERO_WIDTH });
    return [place(card, 0, 0)];
  },

  // Root in the middle, branches alternating right and left, leaves on the outer side.
  mindMap(b) {
    const root = box(`${b.id}-root`, b.root, { fontSize: 22, shape: 'ellipse', stroke: COLOR.accent, fill: COLOR.accentFill });
    const sides = { right: [], left: [] };
    const out = [root];
    b.branches.forEach((branch, i) => {
      const node = box(`${b.id}-br${i}`, branch.label, { fontSize: 18, stroke: COLOR.accent });
      const leaves = branch.leaves.map((leaf, j) => box(`${b.id}-br${i}-lf${j}`, leaf, { fontSize: 15, minWidth: 80, fill: '#ffffff' }));
      const leavesHeight = leaves.reduce((h, l) => h + l.height, 0) + Math.max(0, leaves.length - 1) * 10;
      sides[i % 2 ? 'left' : 'right'].push({ node, leaves, height: Math.max(node.height, leavesHeight) });
    });
    const heights = Object.values(sides).map(list => list.reduce((h, g) => h + g.height, 0) + Math.max(0, list.length - 1) * 24);
    place(root, -root.width / 2, Math.max(...heights) / 2 - root.height / 2);
    for (const [side, list] of Object.entries(sides)) {
      const sideHeight = list.reduce((h, g) => h + g.height, 0) + Math.max(0, list.length - 1) * 24;
      let y = Math.max(...heights) / 2 - sideHeight / 2;
      const dir = side === 'right' ? 1 : -1;
      for (const g of list) {
        const nodeX = dir > 0 ? root.x + root.width + 60 : root.x - 60 - g.node.width;
        place(g.node, nodeX, y + g.height / 2 - g.node.height / 2);
        out.push(g.node, arrow(`${g.node.id}-a`, root, g.node, { color: COLOR.accent, head: null }));
        const leavesHeight = g.leaves.reduce((h, l) => h + l.height, 0) + Math.max(0, g.leaves.length - 1) * 10;
        let ly = y + g.height / 2 - leavesHeight / 2;
        for (const leaf of g.leaves) {
          place(leaf, dir > 0 ? g.node.x + g.node.width + 40 : g.node.x - 40 - leaf.width, ly);
          ly += leaf.height + 10;
          out.push(leaf, arrow(`${leaf.id}-a`, g.node, leaf, { color: COLOR.grey, head: null }));
        }
        y += g.height + 24;
      }
    }
    return out;
  },

  // Layered top-down graph (elkjs); the first-principles path is drawn in the accent colour.
  async conceptMap(b) {
    const onPath = new Set(b.path);
    const pathLinks = new Set(b.path.slice(1).map((id, i) => `${b.path[i]}>${id}`));
    const nodes = new Map(b.nodes.map(n => [n.id, box(`${b.id}-n-${n.id}`, n.label, {
      fontSize: 17, stroke: onPath.has(n.id) ? COLOR.accent : COLOR.ink, fill: onPath.has(n.id) ? COLOR.accentFill : COLOR.card,
    })]));
    const graph = await new ELK().layout({
      id: 'root',
      layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'DOWN', 'elk.spacing.nodeNode': '40', 'elk.layered.spacing.nodeNodeBetweenLayers': '80' },
      children: [...nodes].map(([id, n]) => ({ id, width: n.width, height: n.height })),
      edges: b.links.map((l, i) => ({ id: `e${i}`, sources: [l.from], targets: [l.to] })),
    });
    for (const child of graph.children) Object.assign(nodes.get(child.id), { x: child.x, y: child.y });
    // elkjs routes each edge around the boxes; follow its start, bends and end.
    const routes = new Map(graph.edges.map(e => { const sec = e.sections?.[0]; return [e.id, sec && [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint]]; }));
    const arrows = b.links.map((l, i) => arrow(`${b.id}-l${i}`, nodes.get(l.from), nodes.get(l.to), {
      label: l.label, color: pathLinks.has(`${l.from}>${l.to}`) ? COLOR.accent : COLOR.ink, route: routes.get(`e${i}`),
    }));
    return [...nodes.values(), ...arrows];
  },

  // Steps left to right, one row per lane; the "why" (and any code) under each step.
  process(b) {
    const lanes = b.lanes.length ? b.lanes : [''];
    const laneOf = s => Math.max(0, lanes.indexOf(s.lane ?? lanes[0]));
    const labels = b.lanes.length ? lanes.map((name, i) => textEl(`${b.id}-lane${i}`, name, { fontSize: 16, color: COLOR.ink })) : [];
    const left = labels.length ? Math.max(...labels.map(l => l.width)) + 30 : 0;
    const columns = b.steps.map((s, i) => {
      const step = box(`${b.id}-s${i}`, `${i + 1}. ${s.label}`, { fontSize: 17 });
      const why = s.why ? textEl(`${b.id}-s${i}-why`, s.why, { fontSize: 15, color: COLOR.note, maxWidth: Math.max(step.width, 160) }) : null;
      const code = s.code ? textEl(`${b.id}-s${i}-code`, s.code, { fontSize: 13, font: CODE_FONT, color: COLOR.ink }) : null;
      const width = Math.max(step.width, why?.width ?? 0, code?.width ?? 0);
      const height = step.height + (why ? why.height + 8 : 0) + (code ? code.height + 8 : 0);
      return { step, why, code, width, height, lane: laneOf(s) };
    });
    const rowHeight = lanes.map((_, lane) => Math.max(60, ...columns.filter(c => c.lane === lane).map(c => c.height)));
    const rowTop = rowHeight.map((_, i) => rowHeight.slice(0, i).reduce((h, r) => h + r + 30, 0));
    labels.forEach((l, i) => place(l, 0, rowTop[i] + 10));
    const out = [...labels];
    let x = left;
    for (const c of columns) {
      let y = rowTop[c.lane];
      place(c.step, x + (c.width - c.step.width) / 2, y); y += c.step.height + 8;
      out.push(c.step);
      if (c.why) { out.push(place(c.why, x + (c.width - c.why.width) / 2, y)); y += c.why.height + 8; }
      if (c.code) out.push(place(c.code, x + (c.width - c.code.width) / 2, y));
      x += c.width + 60;
    }
    columns.slice(1).forEach((c, i) => out.push(arrow(`${b.id}-a${i}`, columns[i].step, c.step)));
    return out;
  },

  cards(b) {
    const title = b.title ? textEl(`${b.id}-title`, b.title, { fontSize: 22, color: COLOR.ink }) : null;
    // A formula or code goes below the card's text as monospace text inside the card.
    const codes = [];
    const cards = b.cards.map((c, i) => {
      const card = box(`${b.id}-c${i}`,
        [`${c.star ? '★ ' : ''}${c.title}`, c.text, c.beyond ? '(beyond the lesson)' : ''].filter(Boolean).join('\n\n'),
        { fontSize: 16, align: 'left', stroke: c.star ? COLOR.red : COLOR.ink });
      if (c.mono) {
        // Words and code as separate texts with real padding, grouped so they move with the card.
        const words = textEl(`${card.id}-text`, card.label.text, { fontSize: card.label.fontSize, color: COLOR.ink });
        const code = textEl(`${card.id}-code`, c.mono, { fontSize: 14, font: CODE_FONT, color: COLOR.ink, maxWidth: CARD_CODE_WIDTH });
        delete card.label;
        for (const el of [card, words, code]) el.groupIds = [card.id];
        for (const el of [words, code]) el.customData = { inside: card.id };
        card.width = Math.max(card.width, words.width + 2 * PAD, code.width + 2 * PAD);
        card.height = Math.max(card.height, Math.ceil(PAD + words.height + 10 + code.height + PAD));
        codes.push({ card, words, code });
      }
      return card;
    });
    grid(cards, 3, 24, title ? title.height + 16 : 0);
    for (const { card, words, code } of codes) {
      place(words, card.x + PAD, card.y + PAD);
      place(code, card.x + PAD, words.y + words.height + 10);
    }
    return [...(title ? [place(title, 0, 0)] : []), ...cards, ...codes.flatMap(c => [c.words, c.code])];
  },

  example(b) {
    const steps = b.steps.map((s, i) => box(`${b.id}-e${i}`, [`${i + 1}. ${s.label}`, s.result].filter(Boolean).join('\n\n'), { fontSize: 16 }));
    let x = 0;
    for (const s of steps) { place(s, x, 0); x += s.width + 60; }
    return [...steps, ...steps.slice(1).map((s, i) => arrow(`${b.id}-a${i}`, steps[i], s))];
  },

  // Bars scaled to the largest value; the value above each bar, its name below.
  chart(b) {
    const max = Math.max(...b.bars.map(bar => Math.abs(bar.value))) || 1;
    const out = [];
    const unit = b.unit ? textEl(`${b.id}-unit`, b.unit, { fontSize: 15 }) : null;
    if (unit) out.push(place(unit, 0, 0));
    const labels = b.bars.map((bar, i) => ({
      name: textEl(`${b.id}-name${i}`, bar.label, { fontSize: 14, color: COLOR.ink, maxWidth: 120 }),
      value: textEl(`${b.id}-val${i}`, String(bar.value), { fontSize: 14 }),
    }));
    // Room above the tallest bar for its value, below the unit line.
    const top = (unit ? unit.height + 10 : 0) + Math.max(...labels.map(l => l.value.height)) + 6, barMax = 180;
    let x = 0;
    b.bars.forEach((bar, i) => {
      const { name, value } = labels[i];
      const slot = Math.max(56, name.width, value.width);
      const h = Math.max(4, Math.round((Math.abs(bar.value) / max) * barMax));
      const rect = { type: 'rectangle', id: `${b.id}-bar${i}`, x: 0, y: 0, width: 56, height: h, strokeColor: COLOR.accent, backgroundColor: COLOR.accentFill, fillStyle: 'hachure', roughness: 1, strokeWidth: 2 };
      place(rect, x + (slot - 56) / 2, top + barMax - h);
      place(value, x + (slot - value.width) / 2, top + barMax - h - value.height - 6);
      place(name, x + (slot - name.width) / 2, top + barMax + 8);
      out.push(rect, value, name);
      x += slot + 36;
    });
    return out;
  },

  mistakes(b) {
    const notes = b.items.map((m, i) => box(`${b.id}-m${i}`,
      [`I thought: ${m.thought}`, `Actually: ${m.truth}`, m.why ? `Why: ${m.why}` : ''].filter(Boolean).join('\n\n'),
      { fontSize: 16, align: 'left', stroke: COLOR.red, fill: COLOR.redFill }));
    grid(notes, 2);
    return notes;
  },
};

/**
 * Lay out one board. Figure boards are pictures, not layouts.
 * sizes: what Excalidraw measured for each box on a first pass; boxes grow to fit them.
 */
export async function layoutBoard(board, { sizes } = {}) {
  if (board.type === 'figure' || !LAYOUTS[board.type]) throw new Error(`Board type ${board.type} is not laid out (figure boards show their picture).`);
  // Every layout creates all its boxes before its first await, so MEASURED is only
  // seen by this board's boxes even when several boards are laid out at once.
  MEASURED = sizes ?? null;
  let pending;
  try { pending = LAYOUTS[board.type](board); } finally { MEASURED = null; }
  return finish(await pending);
}
