# RightGrammer (Chrome Extension — Manifest V3)

RightGrammer checks your grammar and spelling as you type across `<textarea>`, `<input>`, and rich-text (`contenteditable`) editors—including Shadow DOM composers such as LinkedIn's post editor, Quill, Lexical, ProseMirror, Slate, and Draft.js. Mistakes are highlighted in red; hovering over a highlighted word opens a tooltip with the grammar/spelling explanation, a short dictionary definition of the suggested word, up to 3 one-click replacement pills, plus **Ignore** and **+ Dictionary** actions.

## Features

- **Live Debounced Checking**: Automatically checks text ~750ms after you pause typing, with response caching to avoid unnecessary API calls.
- **Hebrew (`עברית`) & Multi-Language Support**: Includes an offline bundled Hspell `he_IL` morphological spellchecker + Hebrew grammar rules + Hebrew Wiktionary definitions (`he.wiktionary.org`) with RTL tooltip layout, alongside LanguageTool support for English, Auto-detect (including mixed Hebrew + English text), Spanish, French, German, and more.
- **Broad Website & Shadow DOM Compatibility**: Pierces Shadow DOM boundaries (e.g. LinkedIn post modal), supports `MutationObserver`-backed rich-text frameworks, modal `<dialog>` top-layer overlays, and `designMode` iframes.
- **Non-Intrusive Red Highlights**: Uses a Shadow DOM overlay with soft red background tint and red underline—never mutating host-page rich-text DOM nodes.
- **Hover Card with Explanation & Definition**: Shows why the word was flagged, a short dictionary meaning for the suggested word, and clickable suggestion pills.
- **One-Click Replacement**: Click a suggestion pill to replace the word in-place while preserving focus, cursor position, and undo history.
- **Toolbar Controls**: Global On/Off toggle, per-site enable/disable switch, language selector (`en-US` default, `auto`, `he`, `en-GB`, `es`, `fr`, `de-DE`, etc.), and a Personal Dictionary manager.

## Installation (Load Unpacked in Chrome)

1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked** and select your `$HOME/RightGrammer` folder.
4. Pin **RightGrammer** to your Chrome toolbar if desired.

## Testing with `demo.html`

Serve the folder locally so the extension runs on a standard `http://localhost` origin:

```bash
cd "$HOME/RightGrammer"
python3 -m http.server 8080
```

Then open [http://localhost:8080/demo.html](http://localhost:8080/demo.html) in Chrome, click into any of the test fields (including Hebrew RTL and the Shadow DOM LinkedIn-style composer), hover over the red-highlighted words, and click a suggestion pill to replace.

*(Alternatively, enable **"Allow access to file URLs"** in RightGrammer's extension details page in `chrome://extensions` to open `demo.html` directly.)*

## Running Automated Tests

```bash
node --test "$HOME/RightGrammer/tests/text-utils.test.js" "$HOME/RightGrammer/tests/hebrew-engine.test.js"
```

## Privacy & Attribution

- Non-Hebrew text in active editable fields is sent to the public [LanguageTool API](https://api.languagetool.org/v2/check) for grammar/spelling analysis, English definitions are looked up via [Free Dictionary API](https://api.dictionaryapi.dev/), and Hebrew definitions are looked up via [Hebrew Wiktionary](https://he.wiktionary.org/).
- Hebrew spellchecking runs locally using the bundled [Hspell](http://hspell.ivrix.org.il/) `he_IL` dictionary ([AGPL-3.0](data/LICENSE.he_IL)).
- You can pause checking globally or disable specific domains anytime from the toolbar popup.
