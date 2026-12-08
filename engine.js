/** @typedef {{id: string | number, text: string, weight: number}} Item */
/** @typedef {{dwell: number, react: number}} Timing */
/** @typedef {'press' | 'wait'} Step */
/** @typedef {Item & {type: 'leaf'}} Leaf */
/** @typedef {{type: 'branch', press: TreeNode, wait: TreeNode}} Branch */
/** @typedef {Leaf | Branch} TreeNode */
/** @typedef {Timing & {root: TreeNode | null}} Tree */
/** @typedef {{cols: number, rows: Item[][]}} Grid */
/** @typedef {{path: Step[], time: number}} TimedPath */

const DEFAULT_TIMING = { dwell: 1, react: 0.6 };
const MAX_TREE_ITEMS = 60;
const MAX_COST_TICKS = 5;
// Six bits hold the node count at each tick. Five counts fit in 30 bits.
const BUCKET_BITS = 6;
const BUCKET_BASE = 2 ** BUCKET_BITS;
const BUCKET_MASK = BUCKET_BASE - 1;

function readTiming(options = {}, defaults = DEFAULT_TIMING) {
  const { dwell = defaults.dwell, react = defaults.react } = options;
  if (!Number.isFinite(dwell) || dwell <= 0 || !Number.isFinite(react) || react <= 0) {
    throw new RangeError('dwell and react must be positive finite seconds');
  }
  return { dwell, react };
}

function copyItems(items) {
  if (!Array.isArray(items)) throw new TypeError('items must be an array');
  const ids = new Set();
  return Array.from(items, (item) => {
    const { id, text, weight } = item ?? {};
    if (typeof id !== 'string' && !Number.isFinite(id)) {
      throw new TypeError('item id must be a string or a finite number');
    }
    if (ids.has(id)) throw new RangeError('item ids must be unique');
    if (typeof text !== 'string') throw new TypeError('item text must be a string');
    if (!Number.isFinite(weight) || weight <= 0) {
      throw new RangeError('item weight must be a positive finite number');
    }
    ids.add(id);
    return { id: id === 0 ? 0 : id, text, weight };
  });
}

function integerCosts({ dwell, react }) {
  const cheapStep = react <= dwell ? 'press' : 'wait';
  const dearStep = cheapStep === 'press' ? 'wait' : 'press';
  const ratio = Math.min(react, dwell) / Math.max(react, dwell);
  const logRatio = Math.log(ratio);
  let nearest = { cheapTicks: 1, dearTicks: MAX_COST_TICKS };
  let error = Infinity;
  for (let dearTicks = 1; dearTicks <= MAX_COST_TICKS; dearTicks++) {
    for (let cheapTicks = 1; cheapTicks <= dearTicks; cheapTicks++) {
      const distance = Math.abs(logRatio - Math.log(cheapTicks / dearTicks));
      if (distance < error) {
        error = distance;
        nearest = { cheapTicks, dearTicks };
      }
    }
  }
  return { ...nearest, cheapStep, dearStep };
}

/**
 * Minimize weighted time by dynamic programming over integer edge costs.
 * Ratios outside the integer grid are rounded as described in the README.
 * @param {Item[]} items Up to 60 items with unique IDs.
 * @param {Partial<Timing>} [options]
 * @returns {Tree} An empty input has a null root.
 */
export function buildOptimalTree(items, options) {
  const timing = readTiming(options);
  const ranked = copyItems(items).sort((a, b) => b.weight - a.weight);
  const size = ranked.length;
  if (size > MAX_TREE_ITEMS) throw new RangeError('a tree supports up to 60 items');
  if (size === 0) return { ...timing, root: null };

  const { cheapTicks, dearTicks, cheapStep, dearStep } = integerCosts(timing);
  const suffix = Array(size + 1).fill(0);
  for (let i = size - 1; i >= 0; i--) {
    suffix[i] = suffix[i + 1] + ranked[i].weight / ranked[0].weight;
  }
  const childBuckets = BUCKET_BASE ** (cheapTicks - 1) + BUCKET_BASE ** (dearTicks - 1);
  const memo = Array.from({ length: size }, () => new Map());

  // Buckets store counts of pending nodes from the current tick onward.
  // A tick of delay costs the total weight that has yet to reach a leaf.
  function solve(assigned, buckets, pending, choose = false) {
    const spare = size - assigned - pending;
    if (spare === 0) {
      // Every pending node must be a leaf, so there is no choice to cache.
      if (choose) return 0;
      let cost = 0;
      while (buckets > BUCKET_MASK) {
        assigned += buckets & BUCKET_MASK;
        buckets >>>= BUCKET_BITS;
        cost += suffix[assigned];
      }
      return cost;
    }

    const cache = memo[assigned];
    const known = cache.get(buckets);
    if (!choose && known !== undefined) return known;

    const here = buckets & BUCKET_MASK;
    const later = buckets >>> BUCKET_BITS;
    const minBranches = pending === here ? 1 : 0;
    const maxBranches = Math.min(here, spare);
    let bestCost = Infinity;
    let bestBranches = minBranches;
    for (let branches = minBranches; branches <= maxBranches; branches++) {
      const used = assigned + here - branches;
      let next = later + childBuckets * branches;
      let delay = 1;
      while ((next & BUCKET_MASK) === 0) {
        next >>>= BUCKET_BITS;
        delay++;
      }
      const remaining = pending - here + 2 * branches;
      const cost = delay * suffix[used] + solve(used, next, remaining);
      if (cost < bestCost) {
        bestCost = cost;
        bestBranches = branches;
      }
    }

    if (choose) return bestBranches;
    cache.set(buckets, bestCost);
    return bestCost;
  }

  const root = {};
  const nodesByTick = [[root]];
  let assigned = 0;
  let buckets = 1;
  let pending = 1;
  for (let tick = 0; assigned < size; tick++) {
    const nodes = nodesByTick[tick];
    if (!nodes) {
      buckets >>>= BUCKET_BITS;
      continue;
    }
    const branches = solve(assigned, buckets, pending, true);
    const leaves = nodes.length - branches;
    for (let i = 0; i < leaves; i++) {
      Object.assign(nodes[i], { type: 'leaf', ...ranked[assigned++] });
    }
    for (let i = leaves; i < nodes.length; i++) {
      const node = nodes[i];
      Object.assign(node, { type: 'branch', press: {}, wait: {} });
      (nodesByTick[tick + cheapTicks] ??= []).push(node[cheapStep]);
      (nodesByTick[tick + dearTicks] ??= []).push(node[dearStep]);
    }
    pending += 2 * branches - nodes.length;
    buckets = (buckets >>> BUCKET_BITS) + childBuckets * branches;
  }
  return { ...timing, root };
}

function* leafPaths(node, path = []) {
  if (node === null) return;
  if (node.type === 'leaf') {
    yield { node, path };
    return;
  }
  yield* leafPaths(node.press, [...path, 'press']);
  yield* leafPaths(node.wait, [...path, 'wait']);
}

function countPresses(path) {
  return path.filter((step) => step === 'press').length;
}

function scanTime(presses, waits, { react, dwell }) {
  return presses * react + waits * dwell;
}

function pathTime(path, timing) {
  const presses = countPresses(path);
  return scanTime(presses, path.length - presses, timing);
}

function averageTime(entries, timing) {
  if (entries.length === 0) return 0;
  let maxWeight = 0;
  for (const { weight } of entries) maxWeight = Math.max(maxWeight, weight);
  let totalWeight = 0;
  let totalPresses = 0;
  let totalWaits = 0;
  for (const { weight, presses, waits } of entries) {
    const scaled = weight / maxWeight;
    totalWeight += scaled;
    totalPresses += scaled * presses;
    totalWaits += scaled * waits;
  }
  return scanTime(totalPresses / totalWeight, totalWaits / totalWeight, timing);
}

/**
 * Return the weighted mean in seconds, using the tree's timing by default.
 * Changing the timing here evaluates the same tree.
 * @param {Tree} tree
 * @param {Partial<Timing>} [options]
 * @returns {number}
 */
export function expectedTime(tree, options) {
  const timing = readTiming(options, tree);
  const entries = Array.from(leafPaths(tree.root), ({ node, path }) => {
    const presses = countPresses(path);
    return { weight: node.weight, presses, waits: path.length - presses };
  });
  return averageTime(entries, timing);
}

/**
 * Find the action sequence and elapsed seconds for an ID.
 * @param {Tree} tree
 * @param {Item['id']} id
 * @returns {TimedPath | null} Null for an unknown ID.
 */
export function pathTo(tree, id) {
  for (const { node, path } of leafPaths(tree.root)) {
    if (node.id === id) return { path, time: pathTime(path, tree) };
  }
  return null;
}

/**
 * Fill a row-major scanning grid. Ties retain the input order.
 * @param {Item[]} items
 * @param {{cols?: number, order?: 'text' | 'weight'}} [options]
 * @returns {Grid}
 */
export function buildGrid(items, { cols = 6, order = 'text' } = {}) {
  if (!Number.isSafeInteger(cols) || cols < 1) throw new RangeError('cols must be a positive integer');
  const ordered = copyItems(items);
  if (order === 'weight') ordered.sort((a, b) => b.weight - a.weight);
  else if (order === 'text') {
    ordered.sort((a, b) => {
      if (a.text === b.text) return 0;
      return a.text < b.text ? -1 : 1;
    });
  }
  else throw new RangeError('order must be text or weight');
  const rows = [];
  for (let i = 0; i < ordered.length; i += cols) rows.push(ordered.slice(i, i + cols));
  return { cols, rows };
}

function* gridPositions(grid) {
  for (const [rowIndex, row] of grid.rows.entries()) {
    for (const [colIndex, item] of row.entries()) {
      yield { id: item.id, weight: item.weight, presses: 2, waits: rowIndex + colIndex };
    }
  }
}

/**
 * Return seconds for one row press and one column press, plus skipped slots.
 * @param {Grid} grid
 * @param {Item['id']} id
 * @param {Partial<Timing>} [options]
 * @returns {number | null} Null for an unknown ID.
 */
export function gridTime(grid, id, options) {
  const timing = readTiming(options);
  for (const position of gridPositions(grid)) {
    if (position.id === id) return scanTime(position.presses, position.waits, timing);
  }
  return null;
}

/**
 * Return the weighted mean scanning time of a grid in seconds.
 * @param {Grid} grid
 * @param {Partial<Timing>} [options]
 * @returns {number}
 */
export function gridExpectedTime(grid, options) {
  return averageTime([...gridPositions(grid)], readTiming(options));
}

/**
 * Return seconds to select an item by scanning the supplied order once.
 * @param {Item[]} items
 * @param {Item['id']} id
 * @param {Partial<Timing>} [options]
 * @returns {number | null} Null for an unknown ID.
 */
export function linearTime(items, id, options) {
  const timing = readTiming(options);
  const index = copyItems(items).findIndex((item) => item.id === id);
  return index === -1 ? null : scanTime(1, index, timing);
}

/**
 * Serialize a tree's timing, leaf items, paths and seconds as version 1 JSON.
 * @param {Tree} tree
 * @returns {string}
 */
export function treeToJSON(tree) {
  const { dwell, react } = tree;
  const leaves = Array.from(leafPaths(tree.root), ({ node, path }) => {
    const { id, text, weight } = node;
    const time = pathTime(path, tree);
    if (!Number.isFinite(time)) throw new RangeError('leaf time exceeds the JSON number range');
    return { id, text, weight, path, time };
  });
  return JSON.stringify({ version: 1, dwell, react, leaves });
}

/**
 * Restore a tree from version 1 JSON, checking that paths form a full tree.
 * @param {string} json
 * @returns {Tree}
 */
export function treeFromJSON(json) {
  const data = JSON.parse(json);
  if (data?.version !== 1 || !Array.isArray(data.leaves)) throw new TypeError('invalid tree JSON');
  const { dwell, react, leaves } = data;
  if (!Number.isFinite(dwell) || !Number.isFinite(react)) throw new TypeError('missing tree timing');
  const timing = readTiming({ dwell, react });
  if (leaves.length > MAX_TREE_ITEMS) throw new RangeError('a tree supports up to 60 items');
  const items = copyItems(leaves);
  if (items.length === 0) return { ...timing, root: null };

  const root = {};
  for (const [i, { path, time }] of leaves.entries()) {
    if (!Array.isArray(path) || path.length >= items.length) throw new TypeError('invalid leaf path');
    let node = root;
    for (const step of path) {
      if (step !== 'press' && step !== 'wait') throw new TypeError('invalid path step');
      if (node.type === 'leaf') throw new TypeError('leaf paths overlap');
      node.type = 'branch';
      node[step] ??= {};
      node = node[step];
    }
    if (node.type) throw new TypeError('leaf paths overlap');
    if (!Number.isFinite(time) || time !== pathTime(path, timing)) throw new TypeError('invalid leaf time');
    Object.assign(node, { type: 'leaf', ...items[i] });
  }

  function checkFull(node) {
    if (node.type === 'leaf') return;
    if (!node.press || !node.wait) throw new TypeError('each branch must have two children');
    checkFull(node.press);
    checkFull(node.wait);
  }

  checkFull(root);
  return { ...timing, root };
}

/** @returns {Item[]} A fresh set of example English phrases and provisional weights. */
export function defaultPhrases() {
  return [
    ['yes', 'Yes', 100],
    ['no', 'No', 90],
    ['thank-you', 'Thank you', 45],
    ['need-help', 'I need help', 40],
    ['wait', 'Please wait', 38],
    ['more-time', 'I need more time', 36],
    ['try-again', 'Please try again', 28],
    ['stop', 'Please stop', 25],
    ['repeat', 'Please say that again', 24],
    ['understand', 'I understand', 23],
    ['dont-understand', "I don't understand", 22],
    ['hello', 'Hello', 21],
    ['goodbye', 'Goodbye', 14],
    ['thirsty', "I'm thirsty", 22],
    ['hungry', "I'm hungry", 18],
    ['bathroom', 'I need to use the bathroom', 16],
    ['tired', "I'm tired", 16],
    ['rest', 'I would like to rest', 10],
    ['pain', "I'm in pain", 13],
    ['uncomfortable', "I'm uncomfortable", 11],
    ['move', 'Please help me change position', 10],
    ['hot', "I'm too hot", 8],
    ['cold', "I'm too cold", 8],
    ['family', 'Please call my family', 8],
    ['phone', 'Please bring me my phone', 7],
    ['light-on', 'Please turn the light on', 6],
    ['light-off', 'Please turn the light off', 6],
    ['music', 'I would like to listen to music', 5],
    ['quiet', 'I would like some quiet', 5],
    ['talk', 'I want to talk', 5],
    ['question', 'I have a question', 5],
    ['choose', 'I would like to choose', 4],
    ['show-me', 'Please show me', 4],
    ['like-it', 'I like it', 4],
    ['something-else', 'I want something else', 4],
    ['stay', 'Please stay with me', 3],
  ].map(([id, text, weight]) => ({ id, text, weight }));
}

