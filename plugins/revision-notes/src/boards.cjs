'use strict';
// Boards: the drawn sections of revision notes. Claude describes each board as
// structure (never coordinates); this module checks it and enforces text limits
// so a wordy reply cannot turn a picture into a wall of text. Pure, no I/O.

const BOARD_TYPES = ['bigIdea', 'mindMap', 'conceptMap', 'process', 'cards', 'example', 'chart', 'mistakes', 'figure'];

const LABEL = { words: 6, chars: 48 };
const TEXT = { words: 20, chars: 160 };
const CAPTION = { words: 16, chars: 90 };
const CODE_LINES = 8, CODE_COLS = 70;
const MAX_BOARDS = 16;

/** Cut text to a word and character limit at a word boundary, ending with "…" when cut. */
function clip(text, { words, chars }) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  let parts = clean.split(' ');
  let cut = false;
  if (parts.length > words) { parts = parts.slice(0, words); cut = true; }
  // The "…" takes one character of the budget once anything is cut.
  const fits = () => parts.join(' ').length + (cut ? 1 : 0) <= chars;
  while (parts.length > 1 && !fits()) { parts.pop(); cut = true; }
  let out = parts.join(' ');
  if (!fits()) { out = out.slice(0, chars - 1); cut = true; }
  return cut ? `${out.replace(/[\s.,;:]+$/, '')}…` : out;
}

// Claude marks general-knowledge content "*(beyond the lesson)*". Kept as a flag so the
// text cap can never cut it off; the board draws its own marker.
const BEYOND = /\s*\*?\(\s*beyond the lesson\s*\)\*?\s*/gi;
const beyondOf = (...values) => values.some(v => typeof v === 'string' && /\(\s*beyond the lesson\s*\)/i.test(v));
const unbeyond = v => (typeof v === 'string' ? v.replace(BEYOND, ' ').trim() : v);

const label = v => clip(v, LABEL);
const text = v => clip(v, TEXT);
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
const code = v => (typeof v === 'string' && v.trim()
  ? v.replace(/\r/g, '').split('\n').slice(0, CODE_LINES).map(line => line.slice(0, CODE_COLS)).join('\n').trim()
  : undefined);
const nodeId = v => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(v) ? v : null);

/** One board's own fields, checked; null when nothing usable is left. */
const SHAPES = {
  bigIdea(raw) {
    const title = label(raw.title), body = text(raw.text);
    return title || body ? { title, text: body } : null;
  },
  mindMap(raw) {
    const branches = list(raw.branches, 6).map(b => ({ label: label(b?.label), leaves: list(b?.leaves, 4).map(label).filter(Boolean) })).filter(b => b.label);
    const root = label(raw.root);
    return root && branches.length >= 2 ? { root, branches } : null;
  },
  conceptMap(raw) {
    const seen = new Set();
    const nodes = list(raw.nodes, 12).map(n => ({ id: nodeId(n?.id), label: label(n?.label) }))
      .filter(n => n.id && n.label && !seen.has(n.id) && seen.add(n.id));
    if (nodes.length < 3) return null;
    const links = list(raw.links, 24).map(l => ({ from: nodeId(l?.from), to: nodeId(l?.to), label: clip(l?.label, { words: 3, chars: 24 }) }))
      .filter(l => seen.has(l.from) && seen.has(l.to) && l.from !== l.to);
    const path = list(raw.path, 12).filter(id => seen.has(id));
    return { nodes, links, path };
  },
  process(raw) {
    const lanes = list(raw.lanes, 4).map(label).filter(Boolean);
    const steps = list(raw.steps, 10).map(s => {
      const step = { label: label(s?.label), why: text(s?.why) };
      if (lanes.includes(s?.lane)) step.lane = s.lane;
      const snippet = code(s?.code);
      if (snippet) step.code = snippet;
      return step;
    }).filter(s => s.label);
    return steps.length ? { lanes, steps } : null;
  },
  cards(raw) {
    const cards = list(raw.cards, 12).map(c => {
      const card = { title: label(unbeyond(c?.title)), text: text(unbeyond(c?.text)) };
      if (c?.star === true) card.star = true;
      if (beyondOf(c?.title, c?.text)) card.beyond = true;
      const mono = code(c?.mono);
      if (mono) card.mono = mono;
      return card;
    }).filter(c => c.title);
    return cards.length ? { title: label(raw.title), cards } : null;
  },
  example(raw) {
    const steps = list(raw.steps, 8).map(s => ({ label: label(s?.label), result: text(s?.result) })).filter(s => s.label);
    return steps.length ? { steps } : null;
  },
  chart(raw) {
    const bars = list(raw.bars, 8).filter(b => typeof b?.value === 'number' && Number.isFinite(b.value))
      .map(b => ({ label: label(b.label), value: b.value })).filter(b => b.label);
    if (bars.length < 2) return null;
    const unit = label(raw.unit);
    return unit ? { unit, bars } : { bars };
  },
  mistakes(raw) {
    const items = list(raw.items, 6).map(i => ({ thought: text(i?.thought), truth: text(i?.truth), why: text(i?.why) })).filter(i => i.thought && i.truth);
    return items.length ? { items } : null;
  },
  figure(raw, { figureIds }) {
    return typeof raw.figure === 'string' && figureIds.has(raw.figure) ? { figure: raw.figure } : null;
  },
};

/** Checked boards in the model's order. Throws when none survive. */
function validateBoards(raw, { figureIds = new Set() } = {}) {
  const boards = [];
  const ids = new Set();
  for (const item of list(raw, MAX_BOARDS * 2)) {
    if (!item || typeof item !== 'object' || !BOARD_TYPES.includes(item.type)) continue;
    const fields = SHAPES[item.type](item, { figureIds });
    if (!fields) continue;
    let id = typeof item.id === 'string' && /^b\d{1,2}$/.test(item.id) && !ids.has(item.id) ? item.id : null;
    for (let n = boards.length + 1; !id; n++) if (!ids.has(`b${n}`)) id = `b${n}`;
    ids.add(id);
    boards.push({ id, type: item.type, caption: clip(item.caption, CAPTION), ...fields });
    if (boards.length === MAX_BOARDS) break;
  }
  if (!boards.length) throw new Error('The model returned notes without boards.');
  return boards;
}

/** A plain-text outline of the boards: one line per caption or label. */
function boardsText(boards) {
  const lines = [];
  const add = (...parts) => { const line = parts.filter(Boolean).join(' — '); if (line) lines.push(line); };
  for (const b of boards) {
    add(`[${b.caption || b.type}]`);
    if (b.type === 'bigIdea') add(b.title, b.text);
    if (b.type === 'mindMap') { add(b.root); for (const br of b.branches) add(`- ${br.label}`, br.leaves.join(', ')); }
    if (b.type === 'conceptMap') {
      const name = id => b.nodes.find(n => n.id === id)?.label;
      for (const n of b.nodes) add(`- ${n.label}`);
      for (const l of b.links) add(`${name(l.from)} → ${name(l.to)}`, l.label);
    }
    if (b.type === 'process') b.steps.forEach((s, i) => add(`${i + 1}. ${s.label}`, s.why));
    if (b.type === 'cards') { add(b.title); for (const c of b.cards) add(`- ${c.star ? '★ ' : ''}${c.title}`, c.text, c.mono, c.beyond ? '(beyond the lesson)' : ''); }
    if (b.type === 'example') b.steps.forEach((s, i) => add(`${i + 1}. ${s.label}`, s.result));
    if (b.type === 'chart') for (const bar of b.bars) add(`- ${bar.label}`, `${bar.value}${b.unit ? ` ${b.unit}` : ''}`);
    if (b.type === 'mistakes') for (const m of b.items) add(`- I thought: ${m.thought}`, `Actually: ${m.truth}`, m.why);
  }
  return lines.join('\n');
}

module.exports = { BOARD_TYPES, validateBoards, clip, boardsText, LABEL, TEXT };
