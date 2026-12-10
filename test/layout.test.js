'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/shared/layout.js');

test('split right then down builds the expected tree', () => {
  let t = L.pane('a');
  t = L.split(t, 'a', 'row', 'b');
  t = L.split(t, 'b', 'column', 'c');
  assert.deepStrictEqual(L.panes(t), ['a', 'b', 'c']);
  assert.strictEqual(t.dir, 'row');
  assert.strictEqual(t.children[1].dir, 'column');
});

test('splitting in the same direction adds a sibling instead of nesting', () => {
  let t = L.split(L.pane('a'), 'a', 'row', 'b');
  t = L.split(t, 'b', 'row', 'c');
  assert.strictEqual(t.children.length, 3);
  assert.ok(Math.abs(t.sizes.reduce((x, y) => x + y) - 1) < 1e-9);
});

test('closing a pane gives its space back and collapses single splits', () => {
  let t = L.split(L.pane('a'), 'a', 'row', 'b');
  t = L.split(t, 'b', 'column', 'c');
  t = L.remove(t, 'c');
  assert.deepStrictEqual(t, { type: 'split', dir: 'row', children: [L.pane('a'), L.pane('b')], sizes: [0.5, 0.5] });
  assert.deepStrictEqual(L.remove(L.remove(t, 'a'), 'b'), null);
});

test('arrow navigation finds the pane on that side', () => {
  let t = L.split(L.pane('a'), 'a', 'row', 'b');
  t = L.split(t, 'b', 'column', 'c');
  assert.strictEqual(L.neighbor(t, 'a', 'right'), 'b');
  assert.strictEqual(L.neighbor(t, 'c', 'left'), 'a');
  assert.strictEqual(L.neighbor(t, 'b', 'down'), 'c');
  assert.strictEqual(L.neighbor(t, 'c', 'up'), 'b');
  assert.strictEqual(L.neighbor(t, 'a', 'left'), null);
  assert.strictEqual(L.cycle(t, 'c', 1), 'a');
  assert.strictEqual(L.cycle(t, 'a', -1), 'c');
});

test('resize keeps shares positive and summing to one', () => {
  const t = L.split(L.pane('a'), 'a', 'row', 'b');
  const r = L.resize(t, [], [0.9, 0.01]);
  assert.ok(r.sizes.every((s) => s > 0.04));
  assert.ok(Math.abs(r.sizes[0] + r.sizes[1] - 1) < 1e-9);
});

test('broken layouts from disk are rejected', () => {
  assert.strictEqual(L.validate({ type: 'split', dir: 'row', children: [L.pane('a')], sizes: [1] }), null);
  assert.strictEqual(L.validate({ type: 'pane' }), null);
  assert.strictEqual(L.validate({ type: 'split', dir: 'diag', children: [L.pane('a'), L.pane('b')], sizes: [0.5, 0.5] }), null);
  const ok = L.split(L.pane('a'), 'a', 'row', 'b');
  assert.deepStrictEqual(L.validate(ok), ok);
});
