(function (root) {
  "use strict";

  const ALLOWED_INPUT_TYPES = new Set(["text", "search", "email", "url"]);
  const NON_TEXT_INPUT_TYPES = new Set([
    "password",
    "hidden",
    "number",
    "range",
    "date",
    "time",
    "datetime-local",
    "month",
    "week",
    "color",
    "file",
    "checkbox",
    "radio",
    "submit",
    "reset",
    "button",
    "image",
    "tel",
  ]);
  const SKIPPED_AUTOCOMPLETE = new Set([
    "username",
    "current-password",
    "new-password",
    "one-time-code",
    "cc-number",
    "cc-csc",
  ]);
  const CODE_EDITOR_SELECTOR =
    ".monaco-editor, .CodeMirror, .cm-editor, .ace_editor";

  const EDITABLE_CE_VALUES = new Set(["", "true", "plaintext-only"]);

  const BLOCK_TAGS = new Set([
    "DIV",
    "P",
    "LI",
    "UL",
    "OL",
    "BLOCKQUOTE",
    "PRE",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "TR",
    "SECTION",
    "ARTICLE",
  ]);

  const SKIPPED_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG"]);

  /**
   * Walk up DOM ancestors including across ShadowRoot host boundaries.
   */
  function closestAcrossShadow(node, selector) {
    let curr = node;
    while (curr) {
      if (curr.nodeType === 1 && typeof curr.matches === "function") {
        if (curr.matches(selector)) return curr;
      }
      if (curr.parentElement) {
        curr = curr.parentElement;
      } else {
        const rootNode =
          typeof curr.getRootNode === "function" ? curr.getRootNode() : null;
        curr = rootNode && rootNode.host ? rootNode.host : null;
      }
    }
    return null;
  }

  function isElementContentEditable(el) {
    if (!el || el.nodeType !== 1) return false;
    if (typeof el.getAttribute === "function") {
      const attr = el.getAttribute("contenteditable");
      if (attr !== null) {
        return EDITABLE_CE_VALUES.has(String(attr).trim().toLowerCase());
      }
      if (
        el.getAttribute("g_editable") === "true" ||
        el.getAttribute("data-lexical-editor") === "true"
      ) {
        return true;
      }
    }
    if (el.isContentEditable) return true;
    return false;
  }

  function hasMeaningfulText(text) {
    if (typeof text !== "string" || !text) return false;
    const stripped = text
      .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
      .trim();
    return stripped.length > 0;
  }

  /**
   * Resolve an element or child node to its editable root (<textarea>,
   * text-like <input>, root contenteditable container, or designMode body),
   * or null if ineligible.
   */
  function getEditableRoot(node) {
    if (!node) return null;
    const el = node.nodeType === 3 ? node.parentElement : node;
    if (!el || el.nodeType !== 1) return null;

    if (closestAcrossShadow(el, CODE_EDITOR_SELECTOR)) {
      return null;
    }

    const tag = (el.tagName || "").toUpperCase();
    if (tag === "TEXTAREA") {
      if (el.disabled || el.readOnly) return null;
      return el;
    }

    if (tag === "INPUT") {
      if (el.disabled || el.readOnly) return null;
      const typeAttr =
        (typeof el.getAttribute === "function" && el.getAttribute("type")) ||
        el.type ||
        "text";
      const normalizedType = String(typeAttr).trim().toLowerCase();
      if (NON_TEXT_INPUT_TYPES.has(normalizedType)) return null;

      const autocomplete = String(
        (typeof el.getAttribute === "function" &&
          el.getAttribute("autocomplete")) ||
          el.autocomplete ||
          ""
      )
        .trim()
        .toLowerCase();
      if (SKIPPED_AUTOCOMPLETE.has(autocomplete)) return null;

      return el;
    }

    if (isElementContentEditable(el)) {
      let curr = el;
      while (
        curr.parentElement &&
        isElementContentEditable(curr.parentElement)
      ) {
        curr = curr.parentElement;
      }
      if (
        typeof curr.getAttribute === "function" &&
        curr.getAttribute("contenteditable") === "false"
      ) {
        return null;
      }
      if (closestAcrossShadow(curr, CODE_EDITOR_SELECTOR)) {
        return null;
      }
      return curr;
    }

    if (el.ownerDocument && el.ownerDocument.designMode === "on") {
      return el.ownerDocument.body || el;
    }

    return null;
  }

  const EDGE_PUNCT_RE =
    /^[\s.,!?;:()\[\]{}<>«»„"“”'‘’\-–—…]+|[\s.,!?;:()\[\]{}<>«»„"“”'‘’\-–—…]+$/g;

  function stripEdgePunctuation(word) {
    if (typeof word !== "string") return "";
    return word.replace(EDGE_PUNCT_RE, "");
  }

  /**
   * Decide whether a suggestion word should be looked up in the dictionary.
   * Skips 1-char words, ALL-CAPS acronyms (e.g. "AI", "API"), and contractions.
   */
  function shouldLookupDefinition(rawWord) {
    const cleaned = stripEdgePunctuation(String(rawWord || "").trim());
    if (!cleaned || cleaned.length <= 1) return false;
    if (/^[A-Z]{2,6}$/.test(cleaned)) return false;
    if (/['\u2019]/.test(cleaned) && /[a-zA-Z]/.test(cleaned)) return false;
    return true;
  }

  function makeIgnoreKey(offset, length, flaggedText) {
    return `${offset}:${length}:${flaggedText}`;
  }

  /**
   * Normalize LanguageTool matches: validate bounds, filter personal dictionary
   * and ignored entries, deduplicate top 3 suggestions, and resolve overlaps.
   */
  function normalizeMatches(
    rawMatches,
    text,
    personalDictionarySet,
    ignoredKeysSet
  ) {
    if (!Array.isArray(rawMatches) || typeof text !== "string" || !text) {
      return [];
    }

    const dict =
      personalDictionarySet instanceof Set ? personalDictionarySet : new Set();
    const ignored =
      ignoredKeysSet instanceof Set ? ignoredKeysSet : new Set();

    const candidates = [];

    for (let i = 0; i < rawMatches.length; i++) {
      const m = rawMatches[i];
      if (!m || typeof m.offset !== "number" || typeof m.length !== "number") {
        continue;
      }
      const offset = m.offset;
      const length = m.length;
      if (offset < 0 || length <= 0 || offset + length > text.length) {
        continue;
      }

      const flaggedText = text.slice(offset, offset + length);
      if (!flaggedText.trim()) continue;

      if (dict.has(flaggedText.trim().toLowerCase())) {
        continue;
      }

      const ignoreKey = makeIgnoreKey(offset, length, flaggedText);
      if (ignored.has(ignoreKey)) {
        continue;
      }

      const seen = new Set();
      const suggestions = [];
      if (Array.isArray(m.replacements)) {
        for (let j = 0; j < m.replacements.length; j++) {
          const val = m.replacements[j] && m.replacements[j].value;
          if (typeof val === "string" && val.length > 0 && !seen.has(val)) {
            seen.add(val);
            suggestions.push(val);
            if (suggestions.length >= 3) break;
          }
        }
      }

      const rule = m.rule || {};
      const ruleId = String(rule.id || "");
      const catId = String((rule.category && rule.category.id) || "");
      const isSpelling =
        rule.issueType === "misspelling" ||
        ruleId.includes("MORFOLOGIK") ||
        catId === "TYPOS";

      const isAiContext =
        ruleId === "AI_CONTEXT" || ruleId === "AI_PUNCTUATION";
      const category = isAiContext
        ? m.shortMessage || "AI Context"
        : isSpelling
        ? "Spelling"
        : m.shortMessage ||
          (rule.category && rule.category.name) ||
          "Grammar";

      let sentenceFix = null;
      if (
        m.sentenceFix &&
        typeof m.sentenceFix.offset === "number" &&
        typeof m.sentenceFix.length === "number" &&
        m.sentenceFix.offset >= 0 &&
        m.sentenceFix.length > 0 &&
        m.sentenceFix.offset + m.sentenceFix.length <= text.length &&
        typeof m.sentenceFix.correctedText === "string"
      ) {
        sentenceFix = {
          offset: m.sentenceFix.offset,
          length: m.sentenceFix.length,
          originalText: text.slice(
            m.sentenceFix.offset,
            m.sentenceFix.offset + m.sentenceFix.length
          ),
          correctedText: m.sentenceFix.correctedText,
          explanation: m.sentenceFix.explanation || "",
        };
      }

      candidates.push({
        id: `${offset}:${length}:${i}`,
        offset,
        length,
        flaggedText,
        message: m.message || "Possible grammar or spelling issue.",
        shortMessage: m.shortMessage || category,
        category,
        isSpelling,
        isAiContext,
        suggestions,
        sentenceFix,
      });
    }

    // Sort by offset ascending, longer match first on ties, then drop overlaps.
    candidates.sort((a, b) => a.offset - b.offset || b.length - a.length);

    const resolved = [];
    let lastEnd = -1;
    for (let i = 0; i < candidates.length; i++) {
      const item = candidates[i];
      if (item.offset >= lastEnd) {
        resolved.push(item);
        lastEnd = item.offset + item.length;
      }
    }

    return resolved;
  }

  /**
   * Splice a replacement string into text and return updated text, caret, and delta.
   */
  function applyTextReplacement(text, offset, length, replacement) {
    const newText =
      text.slice(0, offset) + replacement + text.slice(offset + length);
    return {
      newText,
      newCaretOffset: offset + replacement.length,
      delta: replacement.length - length,
    };
  }

  /**
   * Remove matches overlapping [editOffset, editOffset + removedLength) and
   * shift downstream match offsets (and sentenceFix metadata) by delta.
   */
  function shiftMatchesAfterEdit(
    matches,
    editOffset,
    removedLength,
    insertedLength,
    replacementText
  ) {
    if (!Array.isArray(matches)) return [];
    const editEnd = editOffset + removedLength;
    const delta = insertedLength - removedLength;
    const updated = [];

    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const mEnd = m.offset + m.length;
      // Drop any match overlapping or touching the edited span
      if (mEnd > editOffset && m.offset < editEnd) {
        continue;
      }

      let nextSentenceFix = m.sentenceFix || null;
      if (nextSentenceFix) {
        const sfStart = nextSentenceFix.offset;
        const sfEnd = sfStart + nextSentenceFix.length;
        if (sfStart >= editEnd) {
          nextSentenceFix = Object.assign({}, nextSentenceFix, {
            offset: sfStart + delta,
          });
        } else if (editOffset >= sfStart && editEnd <= sfEnd) {
          if (typeof replacementText === "string") {
            const relStart = editOffset - sfStart;
            const newOrig =
              nextSentenceFix.originalText.slice(0, relStart) +
              replacementText +
              nextSentenceFix.originalText.slice(relStart + removedLength);
            if (newOrig === nextSentenceFix.correctedText) {
              nextSentenceFix = null;
            } else {
              nextSentenceFix = Object.assign({}, nextSentenceFix, {
                originalText: newOrig,
                length: nextSentenceFix.length + delta,
              });
            }
          } else {
            nextSentenceFix = null;
          }
        }
      }

      if (m.offset >= editEnd) {
        updated.push(
          Object.assign({}, m, {
            offset: m.offset + delta,
            sentenceFix: nextSentenceFix,
          })
        );
      } else {
        updated.push(
          Object.assign({}, m, {
            sentenceFix: nextSentenceFix,
          })
        );
      }
    }

    return updated;
  }

  /**
   * Keep existing highlights alive while typing by finding the changed word span
   * between oldText and newText, clearing only matches touching that word, and
   * shifting all downstream matches by delta.
   */
  function reconcileMatchesWithNewText(oldText, newText, matches) {
    if (oldText === newText) return Array.isArray(matches) ? matches : [];
    if (
      typeof newText !== "string" ||
      !newText.trim() ||
      !Array.isArray(matches) ||
      matches.length === 0
    ) {
      return [];
    }
    if (typeof oldText !== "string") return [];

    const minLen = Math.min(oldText.length, newText.length);
    let pref = 0;
    while (pref < minLen && oldText[pref] === newText[pref]) {
      pref++;
    }

    let suff = 0;
    const maxSuff = minLen - pref;
    while (
      suff < maxSuff &&
      oldText[oldText.length - 1 - suff] === newText[newText.length - 1 - suff]
    ) {
      suff++;
    }

    let editStart = pref;
    let oldEditEnd = oldText.length - suff;

    while (editStart > 0 && !/\s/.test(oldText[editStart - 1])) {
      editStart--;
    }
    while (oldEditEnd < oldText.length && !/\s/.test(oldText[oldEditEnd])) {
      oldEditEnd++;
    }

    const removedLength = Math.max(0, oldEditEnd - editStart);
    const tailLen = oldText.length - oldEditEnd;
    const newEditEnd = Math.max(editStart, newText.length - tailLen);
    const insertedLength = Math.max(0, newEditEnd - editStart);
    const replacementSlice = newText.slice(editStart, newEditEnd);

    return shiftMatchesAfterEdit(
      matches,
      editStart,
      removedLength,
      insertedLength,
      replacementSlice
    );
  }

  /**
   * Walk a contenteditable root DOM tree and build a flat plain-text string
   * alongside text-node offset segments for exact Range reconstruction.
   */
  function buildTextMap(rootEl) {
    const segments = [];
    let text = "";

    function walk(node) {
      if (!node) return;
      if (node.nodeType === 3) {
        const val = node.nodeValue || "";
        if (val.length > 0) {
          const start = text.length;
          text += val;
          segments.push({ node, start, end: text.length });
        }
        return;
      }

      if (node.nodeType !== 1) return;
      const tag = (node.tagName || "").toUpperCase();
      if (SKIPPED_TAGS.has(tag)) return;

      if (node !== rootEl && typeof node.getAttribute === "function") {
        if (
          node.getAttribute("contenteditable") === "false" ||
          node.getAttribute("aria-hidden") === "true"
        ) {
          return;
        }
      }

      if (tag === "BR") {
        text += "\n";
        return;
      }

      const isBlock = node !== rootEl && BLOCK_TAGS.has(tag);
      if (isBlock && text.length > 0 && !text.endsWith("\n")) {
        text += "\n";
      }

      const children = node.childNodes || [];
      for (let i = 0; i < children.length; i++) {
        walk(children[i]);
      }

      if (isBlock && text.length > 0 && !text.endsWith("\n")) {
        text += "\n";
      }
    }

    walk(rootEl);
    return { text, segments };
  }

  /**
   * Map [startOffset, endOffset] in buildTextMap().text back to DOM Range
   * endpoints { startNode, startOffset, endNode, endOffset }.
   */
  function findDomRangePoints(segments, startOffset, endOffset) {
    if (
      !Array.isArray(segments) ||
      segments.length === 0 ||
      startOffset < 0 ||
      endOffset <= startOffset
    ) {
      return null;
    }

    let startNode = null;
    let localStart = 0;
    let endNode = null;
    let localEnd = 0;

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (!startNode && startOffset >= seg.start && startOffset < seg.end) {
        startNode = seg.node;
        localStart = startOffset - seg.start;
      }
      if (!endNode && endOffset > seg.start && endOffset <= seg.end) {
        endNode = seg.node;
        localEnd = endOffset - seg.start;
      }
      if (startNode && endNode) break;
    }

    // Handle spans that begin right before a trailing newline/segment gap
    if (!startNode || !endNode) {
      return null;
    }

    return {
      startNode,
      startOffset: localStart,
      endNode,
      endOffset: localEnd,
    };
  }

  /**
   * Parse response JSON from api.dictionaryapi.dev/api/v2/entries/en/<word>.
   */
  function parseDictionaryResponse(apiJson) {
    if (!Array.isArray(apiJson) || apiJson.length === 0) {
      return null;
    }
    const entry = apiJson[0];
    if (!entry || !Array.isArray(entry.meanings)) {
      return null;
    }

    let phonetic = typeof entry.phonetic === "string" ? entry.phonetic : "";
    if (!phonetic && Array.isArray(entry.phonetics)) {
      for (let i = 0; i < entry.phonetics.length; i++) {
        const p = entry.phonetics[i];
        if (p && typeof p.text === "string" && p.text.trim()) {
          phonetic = p.text.trim();
          break;
        }
      }
    }

    for (let i = 0; i < entry.meanings.length; i++) {
      const meaning = entry.meanings[i];
      if (!meaning || !Array.isArray(meaning.definitions)) continue;
      for (let j = 0; j < meaning.definitions.length; j++) {
        const def = meaning.definitions[j];
        if (def && typeof def.definition === "string" && def.definition.trim()) {
          return {
            word: String(entry.word || "").trim(),
            phonetic,
            partOfSpeech: String(meaning.partOfSpeech || "").trim(),
            definition: def.definition.trim(),
            example:
              typeof def.example === "string" ? def.example.trim() : "",
          };
        }
      }
    }

    return null;
  }

  const exported = {
    ALLOWED_INPUT_TYPES,
    NON_TEXT_INPUT_TYPES,
    SKIPPED_AUTOCOMPLETE,
    closestAcrossShadow,
    getEditableRoot,
    hasMeaningfulText,
    stripEdgePunctuation,
    shouldLookupDefinition,
    makeIgnoreKey,
    normalizeMatches,
    applyTextReplacement,
    shiftMatchesAfterEdit,
    reconcileMatchesWithNewText,
    buildTextMap,
    findDomRangePoints,
    parseDictionaryResponse,
  };

  root.RightGrammerUtils = exported;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
