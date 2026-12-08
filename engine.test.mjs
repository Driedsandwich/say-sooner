import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOptimalTree, expectedTime, pathTo,
  buildGrid, gridTime, gridExpectedTime, linearTime,
  treeToJSON, treeFromJSON, defaultPhrases,
} from './engine.js';

const DEFAULTS = { dwell: 1, react: 0.6 };
const EPSILON = 1e-12;

function itemsWithWeights(weights) {
  return weights.map((weight, i) => ({ id: i, text: `Phrase ${i}`, weight }));
}

function closeTo(actual, expected) {
  assert.ok(Math.abs(actual - expected) < EPSILON, `expected ${actual} to be near ${expected}`);
}

function weightedMean(items, timeFor) {
  return items.reduce((sum, item) => sum + item.weight * timeFor(item.id), 0)
    / items.reduce((sum, item) => sum + item.weight, 0);
}

// Each split enumerates all ordered full binary shapes, including their mirrors.
function enumerateLeafCosts(size, timing, memo) {
  if (size === 1) return [[0]];
  if (memo.has(size)) return memo.get(size);
  const shapes = [];
  for (let pressCount = 1; pressCount < size; pressCount++) {
    for (const press of enumerateLeafCosts(pressCount, timing, memo)) {
      for (const wait of enumerateLeafCosts(size - pressCount, timing, memo)) {
        const costs = [...press.map((time) => timing.react + time),
          ...wait.map((time) => timing.dwell + time)];
        shapes.push(costs.sort((a, b) => a - b));
      }
    }
  }
  memo.set(size, shapes);
  return shapes;
}

function exhaustiveBest(weights, timing, memo) {
  const descending = [...weights].sort((a, b) => b - a);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let best = Infinity;
  for (const costs of enumerateLeafCosts(weights.length, timing, memo)) {
    // For a fixed shape, exchanging an inverted pair can only improve its cost.
    const cost = costs.reduce((sum, time, i) => sum + time * descending[i], 0);
    best = Math.min(best, cost);
  }
  return best / total;
}

function weightProfiles(size) {
  return [
    Array(size).fill(1),
    Array.from({ length: size }, (_, i) => (i === size - 1 ? 30 : 1)),
    Array.from({ length: size }, (_, i) => 0.25 + ((i * 11 + size) % 17) / 3),
  ];
}

test('60 items have one reachable leaf each and prefix-free paths', () => {
  const items = itemsWithWeights(Array.from({ length: 60 }, (_, i) => i + 1));
  const original = structuredClone(items);
  const tree = buildOptimalTree(items);
  const paths = [];
  const reached = [];

  function visit(node, path) {
    if (node.type === 'leaf') {
      assert.deepEqual(pathTo(tree, node.id)?.path, path);
      reached.push({ id: node.id, text: node.text, weight: node.weight });
      paths.push(path.join('/'));
      return;
    }
    assert.equal(node.type, 'branch');
    visit(node.press, [...path, 'press']);
    visit(node.wait, [...path, 'wait']);
  }

  visit(tree.root, []);
  assert.equal(paths.length, 60);
  assert.equal(new Set(paths).size, 60);
  for (const first of paths) assert.ok(!paths.some((other) => other.startsWith(first + '/')));
  assert.deepEqual(reached.sort((a, b) => a.id - b.id), original);
  assert.deepEqual(items, original);
  closeTo(expectedTime(tree), weightedMean(items, (id) => pathTo(tree, id).time));
});

test('exact ratios match all ordered tree shapes for 2 to 8 items', () => {
  const catalan = [1, 2, 5, 14, 42, 132, 429];
  for (const timing of [DEFAULTS, { dwell: 0.7, react: 0.35 }, { dwell: 0.8, react: 0.8 }]) {
    const memo = new Map();
    for (let size = 2; size <= 8; size++) {
      assert.equal(enumerateLeafCosts(size, timing, memo).length, catalan[size - 2]);
      for (const weights of weightProfiles(size)) {
        const tree = buildOptimalTree(itemsWithWeights(weights), timing);
        closeTo(expectedTime(tree), exhaustiveBest(weights, timing, memo));
      }
    }
  }
});

test('quantized ratios meet the distortion bound for 2 to 8 items', () => {
  const examples = [
    { timing: { dwell: 1, react: 0.53 }, quantizedRatio: 1 / 2 },
    { timing: { dwell: 0.73, react: 1 }, quantizedRatio: 3 / 4 },
    { timing: { dwell: 1, react: 0.08 }, quantizedRatio: 1 / 5 },
  ];
  for (const { timing, quantizedRatio } of examples) {
    const memo = new Map();
    const ratio = Math.min(timing.react, timing.dwell) / Math.max(timing.react, timing.dwell);
    const factor = Math.max(ratio / quantizedRatio, quantizedRatio / ratio);
    for (let size = 2; size <= 8; size++) {
      for (const weights of weightProfiles(size)) {
        const approximate = expectedTime(buildOptimalTree(itemsWithWeights(weights), timing));
        const optimal = exhaustiveBest(weights, timing, memo);
        assert.ok(approximate >= optimal - EPSILON);
        assert.ok(approximate - optimal <= (factor - 1) * optimal + EPSILON);
      }
    }
  }

  const weights = [1, 1, 1, 1];
  const { timing } = examples[0];
  const approximate = expectedTime(buildOptimalTree(itemsWithWeights(weights), timing));
  const optimal = exhaustiveBest(weights, timing, new Map());
  closeTo(approximate, 1.545);
  closeTo(optimal, 1.53);
  closeTo(approximate - optimal, 0.015);
});

test('swapping dwell and react mirrors the paths at the same optimal cost', () => {
  const weights = [3, 8, 2, 15, 6, 20, 1, 4];
  const items = itemsWithWeights(weights);
  const swapped = { dwell: DEFAULTS.react, react: DEFAULTS.dwell };
  const original = buildOptimalTree(items);
  const mirrored = buildOptimalTree(items, swapped);
  closeTo(expectedTime(mirrored), exhaustiveBest(weights, swapped, new Map()));
  closeTo(expectedTime(mirrored), expectedTime(original));
  for (const { id } of items) {
    const { path, time } = pathTo(original, id);
    assert.deepEqual(pathTo(mirrored, id), {
      path: path.map((step) => (step === 'press' ? 'wait' : 'press')),
      time,
    });
  }
});

test('greater skew decreases tree time and widens its lead for fixed scan order', () => {
  const measurements = [1, 6, 30, 150].map((weight) => {
    const items = itemsWithWeights([1, 1, 1, 1, 1, 1, 1, weight]);
    return {
      tree: expectedTime(buildOptimalTree(items)),
      byText: gridExpectedTime(buildGrid(items, { cols: 3 })),
      byWeight: gridExpectedTime(buildGrid(items, { cols: 3, order: 'weight' })),
      linear: weightedMean(items, (id) => linearTime(items, id)),
    };
  });
  for (const [i, current] of measurements.entries()) {
    assert.ok(current.tree < Math.min(current.byText, current.byWeight, current.linear));
    if (i === 0) continue;
    const previous = measurements[i - 1];
    assert.ok(current.tree < previous.tree);
    for (const baseline of ['byText', 'linear']) {
      assert.ok(current[baseline] - current.tree > previous[baseline] - previous.tree);
    }
  }
});

test('grid scans row and column, supports both orderings, and averages times', () => {
  const items = [
    { id: 'b', text: 'B', weight: 6 },
    { id: 'c', text: 'C', weight: 6 },
    { id: 'a', text: 'A', weight: 2 },
    { id: 'e', text: 'E', weight: 1 },
    { id: 'd', text: 'D', weight: 3 },
  ];
  const textGrid = buildGrid(items, { cols: 3 });
  const weightGrid = buildGrid(items, { cols: 3, order: 'weight' });
  const ids = (grid) => grid.rows.map((row) => row.map(({ id }) => id));
  assert.deepEqual(ids(textGrid), [['a', 'b', 'c'], ['d', 'e']]);
  assert.deepEqual(ids(weightGrid), [['b', 'c', 'd'], ['a', 'e']]);
  assert.equal(buildGrid(items).cols, 6);
  closeTo(gridTime(textGrid, 'a'), 1.2);
  closeTo(gridTime(textGrid, 'd'), 2.2);
  closeTo(gridTime(textGrid, 'e', { dwell: 2, react: 0.25 }), 4.5);
  closeTo(gridExpectedTime(textGrid), weightedMean(items, (id) => gridTime(textGrid, id)));
  assert.equal(gridTime(textGrid, 'missing'), null);
});

test('linear scanning pays for earlier slots and one press', () => {
  const items = itemsWithWeights([1, 10, 100]);
  closeTo(linearTime(items, 0), 0.6);
  closeTo(linearTime(items, 2), 2.6);
  closeTo(linearTime(items, 2, { dwell: 0.75 }), 2.1);
  assert.equal(linearTime(items, 'missing'), null);
});

test('empty and single-item trees incur no time, and unknown IDs return null', () => {
  const empty = buildOptimalTree([]);
  assert.equal(empty.root, null);
  assert.equal(expectedTime(empty), 0);
  assert.equal(pathTo(empty, 0), null);
  assert.equal(gridExpectedTime(buildGrid([])), 0);
  const singleton = buildOptimalTree(itemsWithWeights([7]));
  assert.deepEqual(pathTo(singleton, 0), { path: [], time: 0 });
  assert.equal(expectedTime(singleton), 0);
  assert.equal(pathTo(singleton, '0'), null);
  assert.deepEqual(treeFromJSON(treeToJSON(empty)), empty);
  assert.deepEqual(treeFromJSON(treeToJSON(singleton)), singleton);
});

test('timing overrides evaluate the same tree and large finite weights do not overflow', () => {
  const weighted = buildOptimalTree(itemsWithWeights([3, 1]));
  closeTo(expectedTime(weighted), 0.7);
  closeTo(expectedTime(weighted, { dwell: 2 }), 0.95);
  assert.deepEqual(pathTo(weighted, 0), { path: ['press'], time: 0.6 });
  const large = itemsWithWeights([Number.MAX_VALUE, Number.MAX_VALUE]);
  closeTo(expectedTime(buildOptimalTree(large)), 0.8);
  closeTo(gridExpectedTime(buildGrid(large)), 1.7);
});

test('JSON contains exact leaf paths and times and restores the same tree', () => {
  const items = [
    { id: 0, text: 'Yes', weight: 5 },
    { id: '0', text: 'いいえ', weight: 2 },
    { id: 'other', text: 'Something else', weight: 1 },
  ];
  const tree = buildOptimalTree(items, { dwell: 0.8, react: 1.2 });
  const json = treeToJSON(tree);
  const data = JSON.parse(json);
  assert.equal(data.version, 1);
  assert.equal(data.dwell, 0.8);
  assert.equal(data.react, 1.2);
  assert.equal(data.leaves.length, items.length);
  for (const item of items) {
    assert.deepEqual(data.leaves.find(({ id }) => id === item.id), { ...item, ...pathTo(tree, item.id) });
  }
  const restored = treeFromJSON(json);
  assert.deepEqual(restored, tree);
  assert.equal(treeToJSON(restored), json);
  assert.equal(expectedTime(restored), expectedTime(tree));
});

test('invalid inputs and inconsistent JSON paths are rejected', () => {
  const items = itemsWithWeights([1, 2]);
  assert.throws(() => buildOptimalTree([...items, items[0]]), /unique/);
  assert.throws(() => buildOptimalTree(itemsWithWeights([1, 0])), /weight/);
  assert.throws(() => buildOptimalTree(items, { react: Infinity }), /positive finite/);
  assert.throws(() => buildGrid(items, { cols: 0 }), /cols/);
  assert.throws(() => buildGrid(items, { order: 'unexpected' }), /order/);
  const duplicatePath = JSON.parse(treeToJSON(buildOptimalTree(items)));
  Object.assign(duplicatePath.leaves[1], {
    path: duplicatePath.leaves[0].path,
    time: duplicatePath.leaves[0].time,
  });
  assert.throws(() => treeFromJSON(JSON.stringify(duplicatePath)), /overlap/);
  const incomplete = JSON.parse(treeToJSON(buildOptimalTree(itemsWithWeights([3, 2, 1]))));
  Object.assign(incomplete.leaves[0], { path: ['press', 'press'], time: 1.2 });
  Object.assign(incomplete.leaves[1], { path: ['press', 'wait'], time: 1.6 });
  Object.assign(incomplete.leaves[2], { path: ['wait', 'press'], time: 1.6 });
  assert.throws(() => treeFromJSON(JSON.stringify(incomplete)), /two children/);
});

test('default phrases provide 36 fresh, selectable communication items', () => {
  const phrases = defaultPhrases();
  assert.equal(phrases.length, 36);
  const tree = buildOptimalTree(phrases);
  assert.ok(phrases.every((item) => item.weight > 0 && pathTo(tree, item.id) !== null));
  for (const sample of ['Yes', 'No', 'Thank you', 'I need help', "I'm in pain", 'Please call my family', "I'm thirsty"]) {
    assert.ok(phrases.some((item) => item.text === sample));
  }
  phrases[0].weight = 0;
  assert.equal(defaultPhrases()[0].weight, 100);
});

