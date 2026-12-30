import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('./app.js', import.meta.url), 'utf8');

// Run the browser's disk entry point with a controlled clock, storage and speech.
class Control extends EventTarget {
  constructor(id = '') {
    super();
    this.id = id;
  }
  value = '';
  textContent = '';
  dataset = {};
  /** @type {Control[]} */
  children = [];
  classList = { toggle() {}, add() {} };
  style = { setProperty() {} };
  get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); }
  append(...nodes) { this.children.push(...nodes); }
  add(node) { this.append(node); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute() {}
  removeAttribute() {}
  setCustomValidity() {}
  reportValidity() { return true; }
  focus() {}
  querySelector() { return this.children.at(-1); }
  /** @returns {Control} */
  closest() { return this; }
  click() { this.dispatchEvent(new Event('click')); }
}

function app(phrases, storage = { text: null }) {
  const controls = new Map();
  /** @param {string} id @returns {Control} */
  function get(id) {
    if (!controls.has(id)) controls.set(id, new Control(id));
    return controls.get(id);
  }
  const document = Object.assign(new Control(), {
    documentElement: new Control(), getElementById: get, querySelector: get,
    querySelectorAll: () => [], createElement: () => new Control(), createElementNS: () => new Control(),
  });
  class Utterance {
    constructor(text) { this.text = text; }
    onstart = () => {};
  }
  /** @type {Utterance[]} */
  const spoken = [];
  const window = Object.assign(new EventTarget(), {
    scrollTo() {},
    SpeechSynthesisUtterance: Utterance,
    speechSynthesis: {
      getVoices: () => [{ localService: true, lang: 'en' }],
      addEventListener() {},
      cancel() {},
      speak: (utterance) => spoken.push(utterance),
    },
  });
  let now = 0;
  const timers = new Map();
  const location = new URL('file:///index.html');
  function link(items) {
    location.hash = 'phrases=' + encodeURIComponent(JSON.stringify(items));
    window.dispatchEvent(new Event('hashchange'));
  }
  if (phrases) link(phrases);
  runInNewContext(source, {
    window, document, location, console, URL, URLSearchParams, Option: Control,
    Element: Control, HTMLInputElement: Control, SpeechSynthesisUtterance: Utterance,
    history: { replaceState: (_, __, next) => { location.href = next.href; } },
    localStorage: { getItem: () => storage.text, setItem: (_, value) => { storage.text = value; } },
    performance: { now: () => now },
    cancelAnimationFrame() {},
    setTimeout(fn, ms) { timers.set(fn, now + ms); return fn; },
    clearTimeout: (fn) => timers.delete(fn),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
  });
  return {
    get, link, spoken, document,
    page(name) {
      const header = get('.site-header');
      header.dataset.page = name;
      header.click();
    },
    tick(ms) {
      now += ms;
      for (const [fn, due] of timers) {
        if (due <= now) {
          timers.delete(fn);
          fn();
        }
      }
    },
    leave: () => window.dispatchEvent(new Event('pagehide')),
    saved: () => JSON.parse(storage.text),
  };
}

function enter(field, value) {
  field.value = String(value);
  field.dispatchEvent(new Event('input'));
}

test('F01: a switch held across the deadline selects the phrase it highlighted on press', () => {
  const { get, document, tick, spoken } = app(['Yes', 'No']);
  const button = get('switch-button');
  button.click();
  tick(850);
  document.closest = () => button;
  document.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerId: 1, button: 0, isPrimary: true }));
  tick(230);
  document.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 1 }));
  button.click();
  assert.deepEqual(spoken.map(({ text }) => text), ['Yes']);
});

test('F03: leaving immediately keeps the valid phrase text or frequency still being edited', () => {
  const storage = { text: null };
  const first = app(['Yes'], storage);
  first.page('phrases');
  enter(first.get('phrase-rows').children[0].children[0], 'もう一度');
  first.leave();

  const reopened = app(null, storage);
  reopened.page('phrases');
  assert.equal(reopened.get('phrase-rows').children[0].children[0].value, 'もう一度');
  enter(reopened.get('phrase-rows').children[0].children[1], 7.5);
  reopened.leave();
  assert.equal(reopened.saved().items[0].weight, 7.5);
});

test('F04: a queued edit cannot change a newly loaded phrase that reuses the same ID', () => {
  const { page, get, saved, link, tick } = app(['Old list']);
  page('phrases');
  enter(get('phrase-rows').children[0].children[0], 'Previous draft');
  link(['New list']);
  tick(300);
  assert.equal(saved().items[0].text, 'New list');
});

test('F06: leaving Settings keeps valid timing before the input loses focus', () => {
  const { page, get, saved, leave } = app(['Yes']);
  page('settings');
  enter(get('setting-dwell'), 0.875);
  leave();
  assert.equal(saved().settings.dwell, 0.875);
});

test('F07: editing the phrase just spoken returns Speak to its preview', () => {
  const { page, get, spoken } = app(['Original']);
  get('switch-button').click();
  page('phrases');
  const input = get('phrase-rows').children[0].children[0];
  enter(input, 'Edited');
  input.dispatchEvent(new Event('change'));
  page('speak');
  assert.deepEqual(spoken.map(({ text }) => text), ['Original']);
  assert.equal(get('choice-text').textContent, 'Edited');
  assert.equal(get('choice-card').dataset.mode, 'ready');
});

test('F11: a delayed speech start cannot overwrite a phrase saved from another window', () => {
  const storage = { text: null };
  const first = app(['Old phrase'], storage);
  const second = app(null, storage);
  first.get('switch-button').click();
  second.link(['New phrase']);
  first.spoken[0].onstart();
  assert.equal(first.saved().items[0].text, 'New phrase');
});

test('F17: Race shows the count and text of the only phrase before starting', () => {
  const { page, get } = app(['Water']);
  page('race');
  const [heading, example] = get('race-tree').children[0].children;
  assert.equal(heading.children[1].textContent, '1 phrase');
  assert.equal(example.textContent, 'Water');
});
