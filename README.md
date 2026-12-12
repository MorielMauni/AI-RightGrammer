# RightGrammer (Chrome Extension — Manifest V3)

RightGrammer checks your grammar and spelling as you type across `<textarea>`, `<input>`, and rich-text (`contenteditable`) editors—including Shadow DOM composers such as LinkedIn's post editor, Quill, Lexical, ProseMirror, Slate, and Draft.js. Mistakes are highlighted in red; hovering over a highlighted word opens a tooltip with the grammar/spelling explanation, a short dictionary definition of the suggested word, up to 3 one-click replacement pills, plus **Ignore** and **+ Dictionary** actions.

## Features

- **✨ AI Sentence Mode (Toggleable)**: Powered by Google's free-tier Gemini API (`gemini-2.5-flash-lite` / Flash). Understands the full sentence meaning, context, and punctuation (for example, turning `"Hellu hoi are joi"` into `"Hello, how are you?"`), highlights each faulty word in red with contextual suggestions, and adds a 1-click **"✨ Fix whole sentence"** button in the hover card. Automatically falls back to Classic Mode if AI Mode is toggled off, no key is set, or rate-limited.
- **Classic Mode (Zero Setup)**: Uses LanguageTool API + the bundled offline Hspell `he_IL` morphological spellchecker and Hebrew grammar rules.
- **Hebrew (`עברית`) & Multi-Language Support**: Includes offline Hebrew spelling, Hebrew grammar rules, and Hebrew Wiktionary definitions (`he.wiktionary.org`) with RTL tooltip layout, alongside English, Auto-detect (including mixed Hebrew + English), Spanish, French, German, and more.
- **Broad Website & Shadow DOM Compatibility**: Pierces Shadow DOM boundaries (e.g. LinkedIn post modal), supports `MutationObserver`-backed rich-text frameworks, modal `<dialog>` top-layer overlays, and `designMode` iframes.
- **Non-Intrusive Red Highlights & One-Click Replacement**: Uses a Shadow DOM overlay and replaces words or whole sentences in-place while preserving focus, cursor position, and undo history.
- **Toolbar Controls**: Global On/Off toggle, per-site enable/disable switch, **AI Sentence Mode** toggle + API key manager, language selector (`en-US` default, `auto`, `he`, `en-GB`, `es`, `fr`, `de-DE`, etc.), and a Personal Dictionary manager.

## How to Get a Free Google Gemini API Key (1 Minute)

1. Open [Google AI Studio](https://aistudio.google.com/apikey) and sign in with any Google account.
2. Click **Create API key** (free tier — no credit card required).
3. Copy the key (starts with `AIza...`).
4. Click the **RightGrammer** icon in Chrome's toolbar, paste the key into **✨ AI Sentence Mode**, and click **Save**.

You can toggle **✨ AI Sentence Mode** on or off anytime to switch between AI whole-sentence understanding and Classic Mode.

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

Then open [http://localhost:8080/demo.html](http://localhost:8080/demo.html) in Chrome, click into any of the test fields (including the AI Sentence Mode `"Hellu hoi are joi"` box, Hebrew RTL, and the Shadow DOM LinkedIn-style composer), hover over the red-highlighted words, and click either a word pill or **✨ Fix whole sentence**.

*(Alternatively, enable **"Allow access to file URLs"** in RightGrammer's extension details page in `chrome://extensions` to open `demo.html` directly.)*

## Running Automated Tests

```bash
node --test "$HOME/RightGrammer/tests/text-utils.test.js" "$HOME/RightGrammer/tests/hebrew-engine.test.js" "$HOME/RightGrammer/tests/ai-sentence.test.js"
```

## Privacy & Attribution

- When **AI Sentence Mode** is enabled with your Gemini API key, active sentences are sent directly from the extension's background worker to Google's Gemini API (`generativelanguage.googleapis.com`).
- In **Classic Mode**, non-Hebrew text is sent to the public [LanguageTool API](https://api.languagetool.org/v2/check), English definitions are looked up via [Free Dictionary API](https://api.dictionaryapi.dev/), and Hebrew definitions are looked up via [Hebrew Wiktionary](https://he.wiktionary.org/).
- Hebrew spellchecking runs locally using the bundled [Hspell](http://hspell.ivrix.org.il/) `he_IL` dictionary ([AGPL-3.0](data/LICENSE.he_IL)).
- You can pause checking globally or disable specific domains anytime from the toolbar popup.
