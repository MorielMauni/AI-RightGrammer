# RightGrammer (Chrome Extension — Manifest V3)

RightGrammer checks your grammar and spelling as you type across `<textarea>`, `<input>`, and rich-text (`contenteditable`) editors. Mistakes are highlighted in red; hovering over a highlighted word opens a tooltip with the grammar/spelling explanation, a short dictionary definition of the suggested word, up to 3 one-click replacement pills, plus **Ignore** and **+ Dictionary** actions.

## Features

- **Live Debounced Checking**: Automatically checks text ~750ms after you pause typing, with response caching to avoid unnecessary API calls.
- **Non-Intrusive Red Highlights**: Uses a Shadow DOM overlay with soft red background tint and red underline—never mutating host-page rich-text DOM nodes.
- **Hover Card with Explanation & Definition**: Shows why the word was flagged (via LanguageTool), a short dictionary meaning for the suggested word (via Free Dictionary API), and clickable suggestion pills.
- **One-Click Replacement**: Click a suggestion pill to replace the word in-place while preserving focus, cursor position, and undo history.
- **Toolbar Controls**: Global On/Off toggle, per-site enable/disable switch, language selector (`en-US`, `auto`, `en-GB`, `es`, `fr`, `de-DE`, etc.), and a Personal Dictionary manager.

## Installation (Load Unpacked in Chrome)

1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked** and select the `/home/eithan/RightGrammer` folder.
4. Pin **RightGrammer** to your Chrome toolbar if desired.

## Testing with `demo.html`

Serve the folder locally so the extension runs on a standard `http://localhost` origin:

```bash
cd /home/eithan/RightGrammer
python3 -m http.server 8080
```

Then open [http://localhost:8080/demo.html](http://localhost:8080/demo.html) in Chrome, click into any of the three test fields, hover over the red-highlighted words, and click a suggestion pill to replace.

*(Alternatively, enable **"Allow access to file URLs"** in RightGrammer's extension details page in `chrome://extensions` to open `demo.html` directly.)*

## Running Automated Tests

```bash
node --test /home/eithan/RightGrammer/tests/text-utils.test.js
```

## Privacy Note

Typed text in active editable fields is sent to the public [LanguageTool API](https://api.languagetool.org/v2/check) for grammar/spelling analysis, and single-word suggestions are looked up via [Free Dictionary API](https://api.dictionaryapi.dev/). You can pause checking globally or disable specific domains anytime from the toolbar popup.
