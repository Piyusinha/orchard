'use strict';
// A tab's panes as a tree: a leaf is a pane, a split holds two or more children side by
// side ('row', split right) or stacked ('column', split down), with their share of space.

const pane = (id) => ({ type: 'pane', id });

function panes(node) {
  if (!node) return [];
  if (node.type === 'pane') return [node.id];
  return node.children.flatMap(panes);
}

/** Split pane `id` in direction 'row' or 'column'; the new pane goes after it. */
function split(node, id, dir, newId) {
  if (!node) return pane(newId);
  if (node.type === 'pane') {
    if (node.id !== id) return node;
    return { type: 'split', dir, children: [node, pane(newId)], sizes: [0.5, 0.5] };
  }
  // Splitting a pane inside a split of the same direction adds a sibling instead of nesting.
  const i = node.children.findIndex((c) => c.type === 'pane' && c.id === id);
  if (i >= 0 && node.dir === dir) {
    const children = node.children.slice();
    const sizes = node.sizes.slice();
    const half = sizes[i] / 2;
    children.splice(i + 1, 0, pane(newId));
    sizes.splice(i, 1, half, half);
    return { ...node, children, sizes };
  }
  return { ...node, children: node.children.map((c) => split(c, id, dir, newId)) };
}

/** Add pane `newId` along the right edge of the whole tab, taking `share` of its width. */
function addRight(node, newId, share = 0.4) {
  if (!node) return pane(newId);
  if (node.type === 'split' && node.dir === 'row') {
    return { ...node, children: [...node.children, pane(newId)], sizes: [...node.sizes.map((x) => x * (1 - share)), share] };
  }
  return { type: 'split', dir: 'row', children: [node, pane(newId)], sizes: [1 - share, share] };
}

/** Remove pane `id`; its space goes to its neighbours. Returns null when nothing is left. */
function remove(node, id) {
  if (!node) return null;
  if (node.type === 'pane') return node.id === id ? null : node;
  const children = [];
  const sizes = [];
  node.children.forEach((c, i) => {
    const r = remove(c, id);
    if (r) {
      children.push(r);
      sizes.push(node.sizes[i]);
    }
  });
  if (!children.length) return null;
  if (children.length === 1) return children[0];
  const total = sizes.reduce((a, b) => a + b, 0) || 1;
  return { ...node, children, sizes: sizes.map((s) => s / total) };
}

/** Set the sizes of the split that directly holds `firstChildPaneOrPath`. path = indexes from the root. */
function resize(node, path, sizes) {
  if (!path.length) {
    if (node.type !== 'split' || sizes.length !== node.children.length) return node;
    const clean = sizes.map((s) => Math.max(0.05, s));
    const total = clean.reduce((a, b) => a + b, 0);
    return { ...node, sizes: clean.map((s) => s / total) };
  }
  if (node.type !== 'split') return node;
  const [i, ...rest] = path;
  return { ...node, children: node.children.map((c, j) => (j === i ? resize(c, rest, sizes) : c)) };
}

/** Rectangles of each pane inside `box` {x,y,w,h}. */
function rects(node, box = { x: 0, y: 0, w: 1, h: 1 }, out = {}) {
  if (!node) return out;
  if (node.type === 'pane') {
    out[node.id] = box;
    return out;
  }
  let offset = 0;
  node.children.forEach((c, i) => {
    const share = node.sizes[i];
    const b = node.dir === 'row'
      ? { x: box.x + box.w * offset, y: box.y, w: box.w * share, h: box.h }
      : { x: box.x, y: box.y + box.h * offset, w: box.w, h: box.h * share };
    rects(c, b, out);
    offset += share;
  });
  return out;
}

/** The pane next to `id` in direction left/right/up/down, or null. */
function neighbor(node, id, direction) {
  const r = rects(node);
  const me = r[id];
  if (!me) return null;
  const cx = me.x + me.w / 2;
  const cy = me.y + me.h / 2;
  const eps = 1e-9;
  let best = null;
  let bestScore = Infinity;
  for (const [other, o] of Object.entries(r)) {
    if (other === id) continue;
    let ok = false;
    let dist = 0;
    let overlap = 0;
    if (direction === 'left' && o.x + o.w <= me.x + eps) {
      ok = true; dist = me.x - (o.x + o.w); overlap = Math.min(me.y + me.h, o.y + o.h) - Math.max(me.y, o.y);
    } else if (direction === 'right' && o.x >= me.x + me.w - eps) {
      ok = true; dist = o.x - (me.x + me.w); overlap = Math.min(me.y + me.h, o.y + o.h) - Math.max(me.y, o.y);
    } else if (direction === 'up' && o.y + o.h <= me.y + eps) {
      ok = true; dist = me.y - (o.y + o.h); overlap = Math.min(me.x + me.w, o.x + o.w) - Math.max(me.x, o.x);
    } else if (direction === 'down' && o.y >= me.y + me.h - eps) {
      ok = true; dist = o.y - (me.y + me.h); overlap = Math.min(me.x + me.w, o.x + o.w) - Math.max(me.x, o.x);
    }
    if (!ok || overlap <= eps) continue;
    const ocx = o.x + o.w / 2;
    const ocy = o.y + o.h / 2;
    const off = direction === 'left' || direction === 'right' ? Math.abs(ocy - cy) : Math.abs(ocx - cx);
    const score = dist * 1000 + off;
    if (score < bestScore) {
      bestScore = score;
      best = other;
    }
  }
  return best;
}

/** Next/previous pane in reading order, wrapping around. */
function cycle(node, id, step) {
  const list = panes(node);
  if (!list.length) return null;
  const i = list.indexOf(id);
  if (i < 0) return list[0];
  return list[(i + step + list.length) % list.length];
}

/** Map every pane id through fn (for saving and restoring). */
function mapPanes(node, fn) {
  if (!node) return null;
  if (node.type === 'pane') return fn(node);
  return { ...node, children: node.children.map((c) => mapPanes(c, fn)) };
}

/** Check a tree read from disk: returns it when well formed, else null. */
function validate(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 32) return null;
  if (node.type === 'pane') return typeof node.id === 'string' && node.id ? node : null;
  if (node.type !== 'split' || (node.dir !== 'row' && node.dir !== 'column')) return null;
  if (!Array.isArray(node.children) || node.children.length < 2) return null;
  if (!Array.isArray(node.sizes) || node.sizes.length !== node.children.length) return null;
  if (!node.sizes.every((s) => typeof s === 'number' && s > 0)) return null;
  const kids = node.children.map((c) => validate(c, depth + 1));
  return kids.every(Boolean) ? node : null;
}

module.exports = { pane, panes, split, addRight, remove, resize, rects, neighbor, cycle, mapPanes, validate };
