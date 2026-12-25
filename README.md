# Say Sooner

Say Sooner is a communication prototype for selecting and speaking phrases with one switch. Open `index.html` in a browser or publish this directory as the root of a GitHub Pages site. Everything required to run the app is in this directory. It uses English for its interface and comes with 36 editable example phrases.

## Screens

| Screen | What it does |
| --- | --- |
| Speak | Previews an example phrase and compares its estimated time in the grid and tree. Press Space, Enter or the large switch button, or tap the Speak screen, to start. Each branch highlights the upper group. Press before the dwell window ends to take that group, or wait for the lower group. Reaching a leaf speaks the phrase. Each selection ends the scan. Press again to start another selection. Escape or Stop scan cancels the current scan. |
| Race | Select a target and play both scans side by side. The grid highlights rows first and then cells within a selected row. The tree takes the correct press or wait at every branch. Both clocks use the same timing model and stop when their scan reaches the target. With the default phrase and timing, the grid takes 4.2 seconds and the tree 3.2 seconds. |
| My phrases | Add, edit or remove phrases and their frequency weights. Editing updates the tree and the expected selection times for the tree, grid and a one-at-a-time scan. Speech adds one to the phrase’s weight when its utterance starts. |
| How it works | Draws the full tree in SVG, highlights a chosen phrase’s route, and shows its ordered steps in text. It explains the timing model and cites the switch-scanning research. |
| Settings | Sets dwell, reaction time, local speech voice and speech rate. Select a color theme or enable larger text or high contrast. Tree data exports or restores a version 1 JSON file. About describes the prototype and its privacy model. |

Tab and Shift+Tab move between controls. Space and Enter activate the focused control. On Speak, they also work as the switch when the focus is on the page or the switch button. A scan stops if you leave Speak or hide the tab.

## Browser features and privacy

The app uses HTML, CSS, JavaScript, SVG, Web Speech API, `localStorage`, the File and Blob APIs, and URL fragments. It runs without a build step, external libraries, external requests, an account or a server-side component. Phrases and settings are saved in browser storage. Storage for pages opened from disk depends on the browser. A notice appears if storage is unavailable.

Speech uses only voices reported as local by the Web Speech API. If the browser offers no on-device voice, phrase selection and the demo still work, and the app shows how to enable audio.

GitHub Pages loads the supplied `engine.js` ES module. For direct `file://` opening, `app.js` includes a mechanically generated copy of the same engine with its export declarations adapted to a classic script. This handles browsers that block ES module imports from local files. The supplied engine and its tests are unchanged.

## Timing model

Each press costs the configured reaction time and each wait costs the configured dwell time. The row-major grid has six columns. By default it puts the most used phrases first, which is the strongest grid baseline; Race can switch it to A to Z order. My phrases shows both grid averages. Its selection time is two presses plus one wait for each preceding row and preceding column. The one-at-a-time baseline scans the phrase list in its displayed order. Expected times are weighted means across phrases. Individual estimates cover the scanning steps up to selection. Starting a session and playing the speech are outside those estimates. A tree holding one phrase has zero scanning steps.

The tree is a binary prefix code. As in Huffman coding, frequency weights influence which items get shorter routes. The dynamic program minimizes weighted time on an integer grid of edge costs from one to five ticks. It takes the cheaper to more expensive cost ratio and picks the representable ratio nearest in log space. On a representable ratio this is exact. For other ratios the chosen tree is an approximation, and display times use the original dwell and reaction seconds. For true ratio `r` and quantized ratio `q`, the optimality factor is bounded by `max(r/q, q/r)` as tested on small exhaustive trees.

Research

- Roark, de Villiers, Gibbons and Fried-Oken (2010), *Scanning methods and language modeling for binary switch typing*. [ACL Anthology W10-1304](https://aclanthology.org/W10-1304/)
- Roark, Beckley, Gibbons and Fried-Oken (2013), *Huffman scanning: using language models within fixed-grid keyboard emulation*. [PubMed 24244070](https://pubmed.ncbi.nlm.nih.gov/24244070/)

## Three color themes

- **Forest** is the default theme.
- **Indigo** (`data-theme="a"`) uses a cool light canvas and a deep indigo focus card to give the screen a steady visual center.
- **Forest** (`data-theme="b"`) uses pale green and dark evergreen for a calm, softer daytime screen.
- **Ember** (`data-theme="c"`) uses a dark plum canvas and rose highlights for a low-light setting with a clearly visible focus.

All palettes use CSS variables. The tested foreground and background color pairs meet the WCAG AA threshold of 4.5:1 for normal text. The high-contrast switch adds a black base and stronger boundaries. Reduced-motion settings suppress the moving dwell bar and continuous race progress bars.

## Data and maintenance

See [llms.txt](llms.txt) for the browser API, JSON format and `#phrases=` URL import. To rename the app, change the `APP_NAME` and `API_NAME` constants at the top of `app.js` and the title and wordmark in `index.html`.

## Verification

- Engine tests: `node --test engine.test.mjs` — **12 passed, 0 failed** (Node 26). They cover exhaustive comparison with every tree shape of 2 to 8 leaves, rounded timing ratios, 60-phrase trees, the grid and one-at-a-time baselines, invalid inputs and JSON round trips.
- Browser checks (headless Chromium, December 2026): selecting a phrase by pressing and by waiting, speech calls, the race in both grid orders, `#phrases=` import, keyboard tab order, and a 390 px phone width without horizontal scrolling. No console errors.
- Automated accessibility checks: axe-core 4.14 (WCAG 2.0 A/AA and 2.1 AA rules) on all five screens in all three themes, with and without high contrast — 0 violations. A deliberately low-contrast control element was detected, so the check was working.
- Not yet checked: people who use switches, real hardware switches, or a person using a screen reader.

## How it was made

Built solo for the BUILD 4 ALL student hackathon (December 2026). AI coding assistants (Claude by Anthropic and Codex by OpenAI) helped with ideas, code, tests and text. The comparison baseline, the engine, the accessibility and the research citations were checked with automated tests, an exhaustive search on small trees, axe-core scans and lookups of the cited papers. The scanning idea builds on published research (see Research above); this project does not claim to have invented it.

Say Sooner is a communication prototype, not a medical device.

## License

MIT — see [LICENSE](LICENSE).
