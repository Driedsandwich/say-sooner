'use strict';

const APP_NAME = 'Say Sooner';
const API_NAME = 'SaySooner';

function initialize(engine) {
  const {
    buildOptimalTree: buildTree, pathTo, expectedTime, buildGrid, gridTime,
    gridExpectedTime, treeToJSON, treeFromJSON, defaultPhrases,
  } = engine;

  window[API_NAME] = Object.freeze({ buildTree, pathTo, expectedTime, treeToJSON, treeFromJSON });

  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const storageKey = 'single-switch-phrases-v1';
  const maxPhrases = 60;
  const pages = [...document.querySelectorAll('main > section')];
  const nav = [...document.querySelectorAll('.site-nav button')];
  const nativeControl = 'button, a[href], input, select, textarea, summary, [contenteditable="true"]';
  const synth = window.speechSynthesis;
  const settings = { dwell: 1, react: 0.6, voice: '', rate: 1, theme: 'b', large: false, contrast: false, gridOrder: 'weight' };
  let items = defaultPhrases();
  let tree;
  let grid;
  let importedJSON = null;
  let phraseListVersion = 0;
  let savedText;
  let currentPage = 'speak';
  let raceTarget;
  let diagramTarget;
  let lastSelected;
  let comparisonPhrase;
  let sequence = 0;
  let voices = [];
  let utterance;
  let scan = { mode: 'ready' };
  let scanTimer;
  let heldPress;
  let race;
  const pendingEdits = new Set();

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const use = document.createElementNS(ns, 'use');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', '#i-' + name);
    svg.append(use);
    return svg;
  }

  function notice(id, text) {
    const node = $(id);
    node.textContent = text;
    node.hidden = !text;
  }

  function positive(value) {
    return Number.isFinite(value) && value > 0;
  }

  function timeValue(value) {
    if (value === null || value === undefined) return '—';
    return Number.isFinite(value) ? value.toFixed(1) + ' s' : '∞ s';
  }

  function timing() {
    return { dwell: settings.dwell, react: settings.react };
  }

  function leaves(node) {
    if (!node) return [];
    return node.type === 'leaf' ? [node] : [...leaves(node.press), ...leaves(node.wait)];
  }

  function itemById(id) {
    return items.find((item) => item.id === id);
  }

  function samplePhrase() {
    return itemById(lastSelected) ?? itemById('need-help') ?? items[0];
  }

  function syncTargets() {
    if (!itemById(raceTarget)) raceTarget = samplePhrase()?.id;
    if (!itemById(diagramTarget)) diagramTarget = samplePhrase()?.id;
  }

  function rebuild(restored) {
    tree = restored ?? buildTree(items, timing());
    grid = buildGrid(items, { order: settings.gridOrder });
    syncTargets();
  }

  function makeTree(phrases, options = timing()) {
    if (!Array.isArray(phrases) || phrases.some((item) => typeof item?.text !== 'string' || !item.text.trim())) {
      throw new TypeError('Every phrase needs non-empty text.');
    }
    return buildTree(phrases, options);
  }

  function restoreLocal() {
    try {
      savedText = localStorage.getItem(storageKey);
    } catch {
      notice('storage-message', 'Browser storage is unavailable. Changes last until this page is closed.');
      return;
    }
    if (!savedText) return;
    try {
      const saved = JSON.parse(savedText);
      const storedSettings = saved.settings ?? {};
      for (const name of ['dwell', 'react']) {
        if (positive(storedSettings[name])) settings[name] = storedSettings[name];
      }
      if (storedSettings.rate >= 0.5 && storedSettings.rate <= 2) settings.rate = Number(storedSettings.rate);
      if (typeof storedSettings.voice === 'string') settings.voice = storedSettings.voice;
      if (['a', 'b', 'c'].includes(storedSettings.theme)) settings.theme = storedSettings.theme;
      if (['weight', 'text'].includes(storedSettings.gridOrder)) settings.gridOrder = storedSettings.gridOrder;
      settings.large = storedSettings.large === true;
      settings.contrast = storedSettings.contrast === true;
      const savedTree = makeTree(saved.items);
      items = saved.items;
      rebuild(savedTree);
      if (typeof saved.treeJSON === 'string') {
        const restored = treeFromJSON(saved.treeJSON);
        const restoredItems = leaves(restored.root);
        if (restored.dwell === settings.dwell && restored.react === settings.react
            && restoredItems.length === items.length && restoredItems.every((item) => {
              const savedItem = itemById(item.id);
              return savedItem?.text === item.text && savedItem.weight === item.weight;
            })) {
          rebuild(restored);
          importedJSON = saved.treeJSON;
        }
      }
    } catch {
      notice('app-message', 'Some saved data could not be restored.');
    }
  }

  function storageIsCurrent() {
    try {
      return localStorage.getItem(storageKey) === savedText;
    } catch {
      return false;
    }
  }

  function persist(onlyIfCurrent = false) {
    try {
      if (onlyIfCurrent && !storageIsCurrent()) return;
      const next = JSON.stringify({ items, settings, treeJSON: importedJSON });
      localStorage.setItem(storageKey, next);
      savedText = next;
    } catch {
      notice('storage-message', 'Browser storage is unavailable. Changes last until this page is closed.');
    }
  }

  function replacePhrases(nextItems, nextTree, json = null, onlyIfCurrent = false) {
    items = nextItems;
    importedJSON = json;
    rebuild(nextTree);
    persist(onlyIfCurrent);
  }

  function readPhraseLink() {
    const raw = new URLSearchParams(location.hash.slice(1)).get('phrases');
    if (raw === null) return false;
    try {
      const payload = JSON.parse(raw);
      if (!Array.isArray(payload)) throw new TypeError('Use a JSON array.');
      const nextItems = payload.map((item, index) => typeof item === 'string'
        ? { id: 'link-' + (index + 1), text: item, weight: 1 }
        : { ...item, id: item?.id ?? 'link-' + (index + 1), weight: item?.weight ?? 1 });
      const nextTree = makeTree(nextItems);
      phraseListVersion++;
      stopScan(false);
      replacePhrases(nextItems, nextTree);
      notice('app-message', 'Phrases loaded from this link.');
      // Consume the link so a reload keeps edits made after importing.
      const fragment = new URLSearchParams(location.hash.slice(1));
      fragment.delete('phrases');
      const clean = new URL(location.href);
      clean.hash = fragment.toString();
      try { history.replaceState(null, '', clean); } catch { /* The loaded list is still usable. */ }
      return true;
    } catch (error) {
      notice('app-message', 'Could not load phrases from this link. ' + error.message);
      return false;
    }
  }

  function applyAppearance() {
    root.dataset.theme = settings.theme;
    root.dataset.large = String(settings.large);
    root.dataset.contrast = String(settings.contrast);
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--bg').trim();
  }

  function showPage(page, focus = true) {
    if (currentPage !== page) {
      if (currentPage === 'speak' && page === 'how' && comparisonPhrase) diagramTarget = comparisonPhrase.id;
      if (currentPage === 'speak' && scan.mode === 'scan') stopScan(false);
      if (currentPage === 'race') pauseRace();
    }
    currentPage = page;
    for (const section of pages) section.hidden = section.id !== 'page-' + page;
    for (const button of nav) {
      if (button.dataset.page === page) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    renderPage();
    if (focus) $('heading-' + page).focus({ preventScroll: true });
    if (focus) window.scrollTo(0, 0);
  }

  function renderPage() {
    if (currentPage === 'speak') renderSpeak();
    else if (currentPage === 'race') prepareRace();
    else if (currentPage === 'phrases') renderPhrases();
    else if (currentPage === 'how') renderDiagram();
    else renderSettings();
  }

  function gridOrderLabel() {
    return settings.gridOrder === 'text' ? 'A to Z' : 'most used first';
  }

  function renderComparison(phrase, isGroup) {
    $('speak-grid-order').textContent = gridOrderLabel();
    const gridSeconds = phrase ? gridTime(grid, phrase.id, timing()) : null;
    const treeSeconds = phrase ? pathTo(tree, phrase.id)?.time : null;
    $('speak-grid-time').textContent = timeValue(gridSeconds);
    $('speak-tree-time').textContent = timeValue(treeSeconds);
    $('time-caption').textContent = isGroup && phrase ? 'For “' + phrase.text + '”' : 'Estimated selection time';
    const difference = $('time-difference');
    const gain = gridSeconds - treeSeconds;
    difference.hidden = !phrase || !Number.isFinite(gain);
    difference.classList.toggle('neutral', gain <= 0.05);
    if (Math.abs(gain) < 0.05) difference.textContent = 'Same time';
    else difference.textContent = timeValue(Math.abs(gain)) + (gain > 0 ? ' faster' : ' slower');
  }

  function renderSpeak(announce = false) {
    const card = $('choice-card');
    const mode = tree.root ? scan.mode : 'empty';
    const scanning = mode === 'scan';
    card.dataset.mode = mode;
    $('page-speak').classList.toggle('scanning', scanning);
    const list = $('choice-list');
    const choice = $('choice-text');
    let choices = [];
    let detail;
    let state;
    let action;
    let label = 'Phrase preview';
    if (mode === 'empty') {
      choice.textContent = 'No phrases yet';
      detail = 'Add a phrase in My phrases to start scanning.';
      state = 'Empty phrase list';
      action = 'Start scanning';
    } else if (scanning) {
      choices = leaves(scan.node.press).sort((a, b) => b.weight - a.weight);
      action = 'Choose highlighted';
      const other = leaves(scan.node.wait);
      detail = other.length === 1 ? 'Wait for “' + other[0].text + '”' : 'Wait to see the other ' + other.length + ' phrases';
      label = choices.length === 1 ? 'Current choice' : 'Highlighted group';
    } else if (mode === 'result') {
      choices = [itemById(scan.item.id) ?? scan.item];
      state = 'Phrase selected';
      detail = 'Press again to start a new selection.';
      action = tree.root.type === 'leaf' ? 'Speak again' : 'Scan again';
      label = 'Current choice';
    } else {
      choices = [samplePhrase()];
      state = tree.root.type === 'leaf' ? 'Ready to speak' : 'Ready to scan';
      detail = tree.root.type === 'leaf' ? 'Press once to say this phrase.' : 'Preview from your phrase tree';
      action = tree.root.type === 'leaf' ? 'Speak phrase' : 'Start scanning';
    }
    $('choice-label').textContent = label;
    $('choice-state').textContent = state ?? '';
    $('choice-state').hidden = scanning;
    $('scan-guidance').hidden = !scanning;
    $('choice-detail').hidden = scanning;
    $(scanning ? 'choice-wait' : 'choice-detail').textContent = detail;
    $('switch-label').textContent = action;
    $('switch-button').disabled = mode === 'empty';
    $('switch-start-hint').hidden = mode !== 'ready' || tree.root.type === 'leaf';
    $('stop-scan').hidden = !scanning;
    const isGroup = choices.length > 1;
    list.hidden = !isGroup;
    choice.hidden = isGroup;
    if (isGroup) list.replaceChildren(...choices.map((item) => element('li', '', item.text)));
    else if (choices.length === 1) choice.textContent = choices[0].text;
    const preview = samplePhrase();
    comparisonPhrase = choices.find((item) => item.id === preview?.id) ?? choices[0];
    renderComparison(comparisonPhrase, isGroup);
    $('speak-intro').textContent = tree.root?.type === 'leaf'
      ? 'Press your switch once to say the phrase.'
      : 'Press when your phrase is highlighted.';
    if (announce) {
      const phrases = choices.map((item) => item.text);
      const announcement = scanning ? [$('choice-press').textContent, detail, ...phrases] : [state, ...phrases, detail];
      $('scan-announcement').textContent = announcement.join('. ');
    }
  }

  function stopScan(announce = true) {
    clearTimeout(scanTimer);
    scan = { mode: 'ready' };
    if (currentPage === 'speak' && tree) {
      const hadFocus = document.activeElement === $('stop-scan');
      renderSpeak(announce);
      if (hadFocus) $('switch-button').focus({ preventScroll: true });
    }
  }

  function startDwell() {
    const deadline = scan.deadline;
    const track = $('dwell-track');
    track.style.setProperty('--dwell', settings.dwell + 's');
    track.replaceChildren(element('span'));
    function checkDeadline() {
      if (scan.mode !== 'scan' || scan.deadline !== deadline) return;
      if (heldPress?.scan === scan) {
        heldPress.resume = checkDeadline;
        return;
      }
      const remaining = deadline - performance.now();
      if (remaining > 0) {
        scanTimer = setTimeout(checkDeadline, Math.min(remaining, 2_147_483_647));
      } else {
        advanceScan('wait');
      }
    }
    checkDeadline();
  }

  function enterNode(node) {
    clearTimeout(scanTimer);
    if (node.type === 'leaf') {
      lastSelected = node.id;
      diagramTarget = node.id;
      scan = { mode: 'result', item: node };
      renderSpeak(true);
      speakText(node.text, 'speech-message', () => countSpeech(node.id));
      return;
    }
    scan = { mode: 'scan', node, deadline: performance.now() + settings.dwell * 1000 };
    renderSpeak(true);
    startDwell();
  }

  function advanceScan(step) {
    enterNode(scan.node[step]);
  }

  function useSwitch(event) {
    if (!tree.root) return;
    const press = event.type === 'click' && heldPress;
    if (press) {
      if (press.control === $('stop-scan')) return;
      heldPress = undefined;
      if (press.scan !== scan) return;
    }
    notice('speech-message', '');
    if (scan.mode === 'scan') {
      if (!press && performance.now() >= scan.deadline) advanceScan('wait');
      else advanceScan('press');
    } else {
      enterNode(tree.root);
    }
  }

  function countSpeech(id) {
    const item = itemById(id);
    if (!item) return;
    const updated = items.map((entry) => entry.id === id ? { ...entry, weight: entry.weight + 1 } : entry);
    replacePhrases(updated, makeTree(updated), null, true);
    // A new scan may already be underway. Its current path keeps the same tree.
    if (currentPage === 'speak' && scan.mode !== 'scan') renderSpeak();
    if (currentPage === 'phrases') {
      const row = $('phrase-rows').children[items.indexOf(itemById(id))];
      if (row && row.children[1] !== document.activeElement) row.children[1].value = itemById(id).weight;
      renderAverages();
    }
    if (currentPage === 'how') renderDiagram();
  }

  function refreshVoices() {
    voices = (synth?.getVoices() ?? []).filter((voice) => voice.localService);
    const voiceSelect = $('setting-voice');
    const defaultVoice = preferredVoice();
    voiceSelect.replaceChildren(new Option(defaultVoice ? 'Automatic (' + defaultVoice.name + ')' : 'No on-device voice available', ''));
    for (const voice of voices) voiceSelect.add(new Option(voice.name + ' · ' + voice.lang, voice.voiceURI));
    voiceSelect.value = voices.some((voice) => voice.voiceURI === settings.voice) ? settings.voice : '';
    voiceSelect.disabled = !voices.length;
    $('voice-preview').disabled = !voices.length;
    $('voice-info').textContent = voices.length
      ? 'Only voices that run on this device are listed.'
      : 'No on-device voice is available. Install an offline voice in your device’s speech settings to enable audio.';
  }

  function preferredVoice() {
    const english = voices.filter((voice) => /^en(?:-|$)/i.test(voice.lang));
    return english.find((voice) => voice.default) ?? english[0] ?? voices.find((voice) => voice.default) ?? voices[0];
  }

  function speakText(text, messageId, onStart) {
    const voice = voices.find((entry) => entry.voiceURI === settings.voice) ?? preferredVoice();
    notice(messageId, '');
    if (!synth || !window.SpeechSynthesisUtterance || !voice) {
      notice(messageId, 'Audio unavailable. Choose or install an on-device voice in Settings.');
      return;
    }
    let started = false;
    try {
      synth.cancel();
      const next = new SpeechSynthesisUtterance(text);
      utterance = next;
      next.voice = voice;
      next.lang = voice.lang;
      next.rate = settings.rate;
      next.onstart = () => {
        if (!started) {
          started = true;
          onStart?.();
        }
      };
      next.onend = () => {
        if (utterance === next) utterance = undefined;
      };
      next.onerror = (event) => {
        if (utterance !== next) return;
        utterance = undefined;
        if (event.error !== 'canceled' && event.error !== 'interrupted') {
          notice(messageId, 'The on-device voice could not read this phrase. Try another voice in Settings.');
        }
      };
      synth.speak(next);
    } catch {
      notice(messageId, 'The on-device voice could not read this phrase.');
    }
  }

  function fillSelect(select, id) {
    select.replaceChildren(...items.map((item, index) => new Option(item.text, index)));
    select.disabled = !items.length;
    if (!items.length) select.add(new Option('No phrases yet', ''));
    else select.value = String(items.findIndex((item) => item.id === id));
  }

  function buildRacePlans(target) {
    const gridSteps = [];
    const treeSteps = [];
    const treePath = pathTo(tree, target.id);
    const row = grid.rows.findIndex((line) => line.some((item) => item.id === target.id));
    const col = grid.rows[row].findIndex((item) => item.id === target.id);
    let elapsed = 0;
    function add(list, step, duration) {
      elapsed += duration;
      list.push({ ...step, end: elapsed });
    }
    for (let index = 0; index <= row; index++) {
      const action = index === row ? 'press' : 'wait';
      add(gridSteps, { row: index, col: null, action }, action === 'press' ? settings.react : settings.dwell);
    }
    for (let index = 0; index <= col; index++) {
      const action = index === col ? 'press' : 'wait';
      add(gridSteps, { row, col: index, action }, action === 'press' ? settings.react : settings.dwell);
    }
    elapsed = 0;
    let node = tree.root;
    for (const action of treePath.path) {
      add(treeSteps, { node, action }, action === 'press' ? settings.react : settings.dwell);
      node = node[action];
    }
    return { gridSteps, treeSteps, row, col, gridTime: gridTime(grid, target.id, timing()), treeTime: treePath.time };
  }

  function prepareRace() {
    if (race) cancelAnimationFrame(race.frame);
    fillSelect($('race-target'), raceTarget);
    $('grid-order').value = settings.gridOrder;
    $('grid-subtitle').textContent = 'Row → column · ' + gridOrderLabel();
    const target = itemById(raceTarget);
    race = { target, plan: target && buildRacePlans(target), mode: 'ready', elapsed: 0, visual: {} };
    const rows = grid.rows.map((row) => {
      const rowElement = element('div', 'grid-row');
      for (const item of row) {
        const cell = element('span', 'grid-cell', item.text);
        if (item.id === target?.id) {
          cell.classList.add('target-cell');
          cell.append(element('span', 'sr-only', ', target'));
        }
        rowElement.append(cell);
      }
      return rowElement;
    });
    $('race-grid').replaceChildren(...rows);
    $('race-play').disabled = !target;
    $('grid-finish').textContent = timeValue(race.plan?.gridTime);
    $('tree-finish').textContent = timeValue(race.plan?.treeTime);
    $('race-route').hidden = !race.plan?.treeSteps.length;
    $('race-steps').replaceChildren(...(race.plan?.treeSteps ?? []).map(({ action }) => {
      const label = action === 'press' ? 'Press' : 'Wait';
      const seconds = timeValue(action === 'press' ? settings.react : settings.dwell);
      return element('li', action, label + ' ' + seconds);
    }));
    renderRaceControl();
    drawRace();
  }

  function renderRaceControl() {
    const labels = { ready: 'Play race', running: 'Pause race', paused: 'Resume race', done: 'Replay race' };
    $('race-play-label').textContent = labels[race.mode];
    $('race-play-icon').setAttribute('href', race.mode === 'running' ? '#i-pause' : '#i-play');
    if (!race.target) $('race-summary').textContent = 'Add a phrase in My phrases to run the race.';
    else if (race.mode === 'ready') $('race-summary').textContent = 'Both scans follow the correct route automatically. Times end when the phrase is selected.';
    else {
      const delta = race.plan.gridTime - race.plan.treeTime;
      const finish = race.mode === 'done' ? ' finished ' : ' finishes ';
      const result = Math.abs(delta) < 0.05
        ? 'Same time'
        : (delta > 0 ? 'Tree' : 'Grid') + finish + timeValue(Math.abs(delta)) + ' sooner';
      $('race-summary').textContent = '“' + race.target.text + '” · ' + result + (race.mode === 'paused' ? ' · Race paused' : '');
    }
  }

  function branchOption(node, label, action, selected = false) {
    const box = element('div', 'race-option');
    box.classList.toggle('active-option', action === 'press');
    box.classList.toggle('selected-option', selected);
    const head = element('div', 'race-option-heading');
    head.append(element('strong', '', label));
    box.append(head);
    if (!selected) {
      const phrases = leaves(node).sort((a, b) => b.weight - a.weight);
      head.append(element('small', '', phrases.length + (phrases.length === 1 ? ' phrase' : ' phrases')));
      const examples = phrases.slice(0, 4).map((item) => item.text).join(' · ');
      box.append(element('p', '', phrases.length > 4 ? examples + ' · …' : examples));
    }
    return box;
  }

  function drawRace() {
    const { target, plan, mode, elapsed, visual } = race;
    const active = mode !== 'ready';
    for (const lane of ['grid', 'tree']) {
      const total = plan?.[lane + 'Time'] ?? 0;
      const time = Math.min(elapsed, total);
      const value = Number.isFinite(time) ? time.toFixed(1) : '∞';
      if ($(lane + '-clock').textContent !== value) $(lane + '-clock').textContent = value;
      const fill = active ? (total === 0 ? 1 : time / total) : 0;
      $(lane + '-progress').style.transform = 'scaleX(' + (Number.isFinite(fill) ? fill : 0) + ')';
    }
    if (!target) {
      $('grid-state').textContent = 'No phrases to scan';
      $('tree-state').textContent = 'No phrases to scan';
      $('grid-status').dataset.done = 'false';
      $('tree-status').dataset.done = 'false';
      $('race-tree').replaceChildren();
      return;
    }
    const gridDone = active && elapsed >= plan.gridTime;
    const gridStep = plan.gridSteps.findIndex((step) => elapsed < step.end);
    const gridIndex = gridDone ? -2 : active ? Math.max(0, gridStep) : -1;
    if (gridIndex !== visual.gridIndex) {
      visual.gridIndex = gridIndex;
      const step = plan.gridSteps[Math.max(0, gridIndex)];
      const row = gridDone ? plan.row : step.row;
      const col = gridDone ? plan.col : step.col;
      const rows = $('race-grid').children;
      for (let i = 0; i < rows.length; i++) {
        rows[i].classList.toggle('active-row', i === row && col === null);
        for (let j = 0; j < rows[i].children.length; j++) {
          rows[i].children[j].classList.toggle('active-cell', i === row && j === col);
        }
      }
      $('grid-status').dataset.done = String(gridDone);
      $('grid-state').textContent = gridDone ? 'Selected “' + target.text + '”' : active
        ? (col === null ? 'Row ' + (row + 1) : 'Row ' + (row + 1) + ' · Column ' + (col + 1))
          + ' · ' + (step.action === 'press' ? 'Press' : 'Wait')
        : 'Ready to scan rows';
    }
    const treeDone = active && elapsed >= plan.treeTime;
    const treeStep = plan.treeSteps.findIndex((step) => elapsed < step.end);
    const treeIndex = treeDone ? -2 : active ? Math.max(0, treeStep) : -1;
    if (treeIndex !== visual.treeIndex) {
      visual.treeIndex = treeIndex;
      const step = plan.treeSteps[Math.max(0, treeIndex)];
      for (const [index, stepMarker] of [...$('race-steps').children].entries()) {
        stepMarker.classList.toggle('is-past', treeDone || (active && index < treeIndex));
        if (active && index === treeIndex) stepMarker.setAttribute('aria-current', 'step');
        else stepMarker.removeAttribute('aria-current');
      }
      const deck = $('race-tree');
      const selected = 'Selected “' + target.text + '”';
      $('tree-status').dataset.done = String(treeDone);
      $('tree-state').textContent = treeDone ? selected : active
        ? 'Step ' + (treeIndex + 1) + ' of ' + plan.treeSteps.length + ' · ' + (step.action === 'press' ? 'Press upper group' : 'Wait for lower group')
        : 'Ready at the root';
      if (treeDone || !step) deck.replaceChildren(branchOption(tree.root, treeDone ? selected : 'Only phrase', '', treeDone));
      else deck.replaceChildren(
        branchOption(step.node.press, 'Press · Upper group', 'press'),
        branchOption(step.node.wait, 'Wait · Lower group', ''),
      );
    }
  }

  function animateRace(now) {
    if (race.mode !== 'running') return;
    race.elapsed = Math.min((now - race.started) / 1000, Math.max(race.plan.gridTime, race.plan.treeTime));
    drawRace();
    if (race.elapsed >= Math.max(race.plan.gridTime, race.plan.treeTime)) {
      race.mode = 'done';
      renderRaceControl();
    } else race.frame = requestAnimationFrame(animateRace);
  }

  function pauseRace() {
    if (race?.mode !== 'running') return;
    cancelAnimationFrame(race.frame);
    race.mode = 'paused';
    renderRaceControl();
  }

  function toggleRace() {
    if (race.mode === 'running') {
      pauseRace();
      return;
    }
    if (race.mode !== 'paused') race.elapsed = 0;
    race.mode = 'running';
    race.started = performance.now() - race.elapsed * 1000;
    renderRaceControl();
    race.frame = requestAnimationFrame(animateRace);
  }

  function renderAverages() {
    const options = timing();
    let linear = 0;
    if (items.length) {
      const max = Math.max(...items.map((item) => item.weight));
      const total = items.reduce((sum, item) => sum + item.weight / max, 0);
      const meanIndex = items.reduce((sum, item, index) => sum + index * (item.weight / max), 0) / total;
      linear = options.react + meanIndex * options.dwell;
    }
    $('average-tree').textContent = timeValue(expectedTime(tree));
    $('average-grid').textContent = timeValue(gridExpectedTime(buildGrid(items, { order: 'weight' }), options));
    $('average-grid-az').textContent = timeValue(gridExpectedTime(buildGrid(items, { order: 'text' }), options));
    $('average-linear').textContent = timeValue(linear);
  }

  function rowInput(type, value, label, commit) {
    const version = phraseListVersion;
    const input = element('input');
    input.type = type;
    input.value = value;
    input.required = true;
    input.setAttribute('aria-label', label);
    if (type === 'number') input.step = 'any';
    let pending;
    function apply() {
      clearTimeout(pending);
      pendingEdits.delete(apply);
      if (version !== phraseListVersion) return;
      const next = type === 'number' ? input.valueAsNumber : input.value.trim();
      const valid = type === 'number' ? positive(next) : Boolean(next);
      input.setCustomValidity(valid ? '' : type === 'number' ? 'Enter a frequency greater than zero.' : 'Enter a phrase.');
      if (!valid) return;
      commit(next);
    }
    input.addEventListener('input', () => {
      input.setCustomValidity('');
      clearTimeout(pending);
      pendingEdits.add(apply);
      pending = setTimeout(apply, 240);
    });
    input.addEventListener('change', () => {
      apply();
      input.reportValidity();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      apply();
      input.reportValidity();
    });
    return input;
  }

  function editPhrase(id, key, next) {
    const item = itemById(id);
    if (!item || item[key] === next) return;
    const updated = items.map((entry) => entry.id === id ? { ...entry, [key]: next } : entry);
    replacePhrases(updated, makeTree(updated));
    if (key === 'text') {
      if (scan.mode === 'result' && scan.item.id === id) stopScan(false);
      const index = items.findIndex((entry) => entry.id === id);
      $('phrase-rows').children[index]?.querySelector('button').setAttribute('aria-label', 'Remove phrase ' + (index + 1) + ': ' + next);
    }
    renderAverages();
  }

  function renderPhrases() {
    renderAverages();
    $('phrase-total').textContent = items.length + ' of ' + maxPhrases + ' phrases';
    $('add-button').disabled = items.length >= maxPhrases;
    $('phrase-rows').replaceChildren(...items.map((item, index) => {
      const row = element('div', 'phrase-row');
      const number = index + 1;
      const text = rowInput('text', item.text, 'Phrase ' + number, (value) => editPhrase(item.id, 'text', value));
      const weight = rowInput('number', item.weight, 'Frequency for phrase ' + number, (value) => editPhrase(item.id, 'weight', value));
      const remove = element('button', 'button remove-button');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove phrase ' + number + ': ' + item.text);
      remove.title = 'Remove phrase';
      remove.append(icon('bin'));
      remove.addEventListener('click', () => {
        const updated = items.filter((entry) => entry.id !== item.id);
        if (lastSelected === item.id) stopScan(false);
        replacePhrases(updated, makeTree(updated));
        renderPhrases();
        const nextRow = $('phrase-rows').children[Math.min(index, items.length - 1)];
        (nextRow?.querySelector('button') ?? $('new-phrase')).focus();
        $('editor-message').textContent = 'Phrase removed.';
      });
      row.append(text, weight, remove);
      return row;
    }));
  }

  function addPhrase(event) {
    event.preventDefault();
    if (items.length >= maxPhrases) return;
    const nameField = $('new-phrase');
    const weightField = $('new-weight');
    const text = nameField.value.trim();
    const weight = weightField.valueAsNumber;
    nameField.setCustomValidity(text ? '' : 'Enter a phrase.');
    weightField.setCustomValidity(positive(weight) ? '' : 'Enter a frequency greater than zero.');
    if (!event.currentTarget.reportValidity()) return;
    let id;
    do {
      id = 'phrase-' + Date.now().toString(36) + '-' + (++sequence);
    } while (itemById(id));
    const updated = [...items, { id, text, weight }];
    replacePhrases(updated, makeTree(updated));
    nameField.value = '';
    weightField.value = '1';
    renderPhrases();
    nameField.focus();
    $('editor-message').textContent = 'Phrase added.';
  }

  function renderDiagram() {
    fillSelect($('diagram-target'), diagramTarget);
    $('legend-press').textContent = 'Press · ' + timeValue(settings.react);
    $('legend-wait').textContent = 'Wait · ' + timeValue(settings.dwell);
    const item = itemById(diagramTarget);
    const diagram = $('diagram');
    const steps = $('path-steps');
    $('diagram-scroll').hidden = !item;
    $('diagram-empty').hidden = Boolean(item);
    if (!item) {
      steps.replaceChildren();
      $('path-summary').textContent = '';
      return;
    }

    const route = pathTo(tree, item.id);
    const nodes = [];
    const edges = [];
    let offset = 0;
    let deepest = 0;
    const spacing = 29;
    const xMargin = 38;

    function layout(node, depth, selected) {
      deepest = Math.max(deepest, depth);
      const y = 24 + depth * 49;
      let x;
      if (node.type === 'leaf') {
        x = xMargin + offset++ * spacing;
      } else {
        const left = layout(node.press, depth + 1, selected && route.path[depth] === 'press');
        const right = layout(node.wait, depth + 1, selected && route.path[depth] === 'wait');
        x = (left.x + right.x) / 2;
        edges.push({ x, y, child: left, action: 'press' }, { x, y, child: right, action: 'wait' });
      }
      const pos = { x, y, node, selected };
      nodes.push(pos);
      return pos;
    }
    layout(tree.root, 0, true);

    const ns = 'http://www.w3.org/2000/svg';
    function draw(tag, attributes, text) {
      const shape = document.createElementNS(ns, tag);
      for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, value);
      if (text !== undefined) shape.textContent = text;
      return shape;
    }
    diagram.replaceChildren(draw('title', { id: 'diagram-title' }, 'Phrase tree, path to ' + item.text + ': ' + (route.path.join(', ') || 'already at the only leaf')));
    const labels = [];
    edges.sort((a, b) => Number(a.child.selected) - Number(b.child.selected));
    for (const { x, y, child, action } of edges) {
      const middle = (y + child.y) / 2;
      const classes = ['tree-edge', action === 'wait' ? 'is-wait' : '', child.selected ? 'selected-edge' : ''];
      diagram.append(draw('path', {
        class: classes.join(' '),
        d: 'M ' + x + ' ' + y + ' C ' + x + ' ' + middle + ' ' + child.x + ' ' + middle + ' ' + child.x + ' ' + child.y,
      }));
      if (child.selected) labels.push(draw('text', {
        class: 'tree-edge-label', x: (x + child.x) / 2, y: middle + 3, 'text-anchor': 'middle',
      }, action === 'press' ? 'Press' : 'Wait'));
    }
    for (const { x, y, node, selected } of nodes) {
      const isTarget = node.type === 'leaf' && node.id === item.id;
      const dot = draw('circle', { cx: x, cy: y, r: isTarget ? 8 : selected ? 5 : 3.5, class: 'tree-dot' + (selected ? ' selected-dot' : '') });
      if (node.type === 'leaf') dot.append(draw('title', {}, node.text));
      diagram.append(dot);
    }
    diagram.append(...labels);
    const target = nodes.find((node) => node.selected && node.node.type === 'leaf');
    const labelX = target.x + 12;
    const targetLabel = draw('text', { class: 'tree-target-label', x: labelX, y: target.y + 17 }, item.text);
    diagram.append(targetLabel);
    const labelEnd = Math.ceil(labelX + targetLabel.getComputedTextLength()) + 12;
    const width = Math.max(xMargin * 2 + (offset - 1) * spacing, labelEnd);
    const height = 48 + deepest * 49;
    diagram.setAttribute('width', width);
    diagram.setAttribute('height', height);
    diagram.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    const viewport = $('diagram-scroll');
    const centerTarget = target.x - viewport.clientWidth * .5;
    const revealLabel = Math.min(target.x - 12, labelEnd - viewport.clientWidth);
    viewport.scrollLeft = Math.max(0, centerTarget, revealLabel);
    viewport.scrollTop = 0;

    let presses = 0;
    steps.replaceChildren(...route.path.map((action) => {
      const isPress = action === 'press';
      presses += Number(isPress);
      return element('li', action, (isPress ? 'Press' : 'Wait') + ' ' + timeValue(isPress ? settings.react : settings.dwell));
    }));
    $('path-summary').textContent = route.path.length
      ? presses + (presses === 1 ? ' press' : ' presses') + ' · ' + (route.path.length - presses)
        + (route.path.length - presses === 1 ? ' wait' : ' waits') + ' · ' + timeValue(route.time) + ' to select “' + item.text + '”'
      : '“' + item.text + '” is the only phrase. The tree has no scanning steps.';
  }

  function renderSettings() {
    $('setting-dwell').value = settings.dwell;
    $('setting-react').value = settings.react;
    $('setting-rate').value = settings.rate;
    $('rate-value').textContent = settings.rate.toFixed(1) + '×';
    $('setting-large').checked = settings.large;
    $('setting-contrast').checked = settings.contrast;
    for (const radio of document.querySelectorAll('input[name="theme"]')) radio.checked = radio.value === settings.theme;
    refreshVoices();
  }

  function updateTiming(field, key) {
    const value = field.valueAsNumber;
    field.setCustomValidity(positive(value) ? '' : 'Enter a time greater than zero.');
    if (!field.reportValidity() || value === settings[key]) return;
    const nextTree = makeTree(items, { ...timing(), [key]: value });
    settings[key] = value;
    stopScan(false);
    replacePhrases(items, nextTree);
  }

  function exportTree() {
    try {
      const json = treeToJSON(tree);
      $('tree-json').value = json;
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const download = element('a');
      download.href = url;
      download.download = APP_NAME.toLowerCase().replace(/\s+/g, '-') + '-tree.json';
      document.body.append(download);
      download.click();
      download.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      $('data-message').textContent = 'Tree exported to the JSON field and downloaded.';
    } catch (error) {
      $('data-message').textContent = 'Could not export the tree. ' + error.message;
    }
  }

  function importTree() {
    const raw = $('tree-json').value;
    try {
      const restored = treeFromJSON(raw);
      const restoredItems = leaves(restored.root).map(({ id, text, weight }) => ({ id, text, weight }));
      if (restoredItems.some(({ text }) => !text.trim())) throw new TypeError('Every phrase needs non-empty text.');
      const json = treeToJSON(restored);
      settings.dwell = restored.dwell;
      settings.react = restored.react;
      lastSelected = undefined;
      phraseListVersion++;
      stopScan(false);
      replacePhrases(restoredItems, restored, json);
      renderSettings();
      $('data-message').textContent = 'Tree loaded. Phrases, timing and paths have been restored.';
    } catch (error) {
      $('data-message').textContent = 'Could not load the tree. ' + error.message;
    }
  }

  document.querySelector('.site-header').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-page]');
    if (button) showPage(button.dataset.page);
  });
  $('about-link').addEventListener('click', () => {
    showPage('settings', false);
    $('about-heading').focus();
    $('about').scrollIntoView({ block: 'center' });
  });
  document.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0 || scan.mode !== 'scan' || performance.now() >= scan.deadline) return;
    if (!(event.target instanceof Element)) return;
    const control = event.target.closest(nativeControl);
    if (control && control !== $('switch-button') && control !== $('stop-scan')) return;
    heldPress = { scan, control, id: event.pointerId, resume: undefined };
  });
  function releasePress(event) {
    const press = heldPress;
    if (!press || (event.type !== 'blur' && event.pointerId !== press.id)) return;
    // A native click follows pointerup. Otherwise resume the original deadline.
    setTimeout(() => {
      if (heldPress !== press) return;
      heldPress = undefined;
      if (scan === press.scan) press.resume?.();
    }, 0);
  }
  document.addEventListener('pointerup', releasePress);
  document.addEventListener('pointercancel', releasePress);
  window.addEventListener('blur', releasePress);
  $('switch-button').addEventListener('click', useSwitch);
  $('stop-scan').addEventListener('click', () => {
    const press = heldPress;
    heldPress = undefined;
    if (!press || press.scan === scan) stopScan();
  });
  document.addEventListener('click', (event) => {
    if (currentPage === 'speak' && !event.defaultPrevented && !event.target.closest(nativeControl)) useSwitch(event);
  });
  document.addEventListener('keydown', (event) => {
    if (currentPage !== 'speak' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape' && scan.mode === 'scan') {
      event.preventDefault();
      stopScan();
    }
    if (event.key !== ' ' && event.key !== 'Enter') return;
    const control = event.target.closest(nativeControl);
    if (control === $('stop-scan')) {
      event.preventDefault();
      if (!event.repeat) stopScan();
      return;
    }
    if (control && control !== $('switch-button')) return;
    event.preventDefault();
    if (!event.repeat) useSwitch(event);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && scan.mode === 'scan') stopScan(false);
    if (document.hidden) pauseRace();
  });
  window.addEventListener('pagehide', () => {
    if (!storageIsCurrent()) return;
    for (const apply of pendingEdits) apply();
    if (currentPage === 'settings') {
      for (const key of ['dwell', 'react']) {
        const field = $('setting-' + key);
        if (field instanceof HTMLInputElement && positive(field.valueAsNumber)) updateTiming(field, key);
      }
    }
  });
  window.addEventListener('hashchange', () => {
    if (readPhraseLink()) renderPage();
  });

  $('race-target').addEventListener('change', (event) => {
    raceTarget = items[Number(event.currentTarget.value)]?.id;
    prepareRace();
  });
  $('grid-order').addEventListener('change', (event) => {
    settings.gridOrder = event.currentTarget.value === 'text' ? 'text' : 'weight';
    grid = buildGrid(items, { order: settings.gridOrder });
    persist();
    prepareRace();
  });
  $('race-play').addEventListener('click', toggleRace);
  $('diagram-target').addEventListener('change', (event) => {
    diagramTarget = items[Number(event.currentTarget.value)]?.id;
    renderDiagram();
  });
  $('add-form').addEventListener('submit', addPhrase);
  for (const id of ['new-phrase', 'new-weight', 'setting-dwell', 'setting-react']) {
    $(id).addEventListener('input', (event) => event.currentTarget.setCustomValidity(''));
  }

  $('setting-dwell').addEventListener('change', (event) => updateTiming(event.currentTarget, 'dwell'));
  $('setting-react').addEventListener('change', (event) => updateTiming(event.currentTarget, 'react'));
  $('setting-rate').addEventListener('input', (event) => {
    settings.rate = event.currentTarget.valueAsNumber;
    $('rate-value').textContent = settings.rate.toFixed(1) + '×';
    persist();
  });
  $('setting-voice').addEventListener('change', (event) => {
    settings.voice = event.currentTarget.value;
    persist();
  });
  $('voice-preview').addEventListener('click', () => speakText('Hello, this is my voice.', 'voice-message'));
  synth?.addEventListener('voiceschanged', refreshVoices);
  for (const radio of document.querySelectorAll('input[name="theme"]')) {
    radio.addEventListener('change', () => {
      settings.theme = radio.value;
      applyAppearance();
      persist();
    });
  }
  for (const key of ['large', 'contrast']) {
    $('setting-' + key).addEventListener('change', (event) => {
      settings[key] = event.currentTarget.checked;
      applyAppearance();
      persist();
    });
  }

  $('export-tree').addEventListener('click', exportTree);
  $('import-tree').addEventListener('click', importTree);
  $('pick-tree').addEventListener('click', () => $('tree-file').click());
  $('tree-file').addEventListener('change', async (event) => {
    const file = event.currentTarget.files[0];
    if (!file) return;
    try {
      $('tree-json').value = await file.text();
      $('data-message').textContent = 'JSON file opened. Choose Load tree to apply it.';
    } catch {
      $('data-message').textContent = 'The JSON file could not be read.';
    }
    $('tree-file').value = '';
  });

  restoreLocal();
  if (!tree) rebuild();
  readPhraseLink();
  applyAppearance();
  refreshVoices();
  showPage('speak', false);
}

async function start() {
  try {
    // Browsers block ES module imports when index.html is opened from disk.
    const engine = location.protocol === 'file:' ? fileEngine() : await import('./engine.js');
    initialize(engine);
  } catch (error) {
    const message = document.getElementById('app-message');
    message.textContent = 'The phrase engine could not start. Reload this page to try again.';
    message.hidden = false;
    console.error(error);
  }
}

start();

// Generated from engine.js for direct file:// use.
function fileEngine() {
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
  function buildOptimalTree(items, options) {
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
  function expectedTime(tree, options) {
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
  function pathTo(tree, id) {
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
  function buildGrid(items, { cols = 6, order = 'text' } = {}) {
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
  function gridTime(grid, id, options) {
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
  function gridExpectedTime(grid, options) {
    return averageTime([...gridPositions(grid)], readTiming(options));
  }

  /**
   * Return seconds to select an item by scanning the supplied order once.
   * @param {Item[]} items
   * @param {Item['id']} id
   * @param {Partial<Timing>} [options]
   * @returns {number | null} Null for an unknown ID.
   */
  function linearTime(items, id, options) {
    const timing = readTiming(options);
    const index = copyItems(items).findIndex((item) => item.id === id);
    return index === -1 ? null : scanTime(1, index, timing);
  }

  /**
   * Serialize a tree's timing, leaf items, paths and seconds as version 1 JSON.
   * @param {Tree} tree
   * @returns {string}
   */
  function treeToJSON(tree) {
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
  function treeFromJSON(json) {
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
  function defaultPhrases() {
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

  return { buildOptimalTree, expectedTime, pathTo, buildGrid, gridTime, gridExpectedTime, linearTime, treeToJSON, treeFromJSON, defaultPhrases };
}
