/* global chrome */
(function () {
  "use strict";

  if (window.__rightGrammerInjected) {
    if (typeof window.__rightGrammerTeardown === "function") {
      try {
        window.__rightGrammerTeardown();
      } catch {
        // Ignore teardown errors from an invalidated instance
      }
    } else {
      return;
    }
  }
  window.__rightGrammerInjected = true;

  const Utils = globalThis.RightGrammerUtils;
  if (!Utils) return;

  function isExtensionContextValid() {
    try {
      return Boolean(
        typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id
      );
    } catch {
      return false;
    }
  }

  const DEBOUNCE_MID_WORD_MS = 500;
  const DEBOUNCE_BOUNDARY_MS = 360;
  const AI_DEBOUNCE_MID_WORD_MS = 580;
  const AI_DEBOUNCE_BOUNDARY_MS = 420;
  const FOCUS_DEBOUNCE_MS = 160;
  const HIDE_DELAY_MS = 180;
  const SWITCH_DWELL_MS = 140;
  const HOST_ID = "rightgrammer-overlay-host";

  const state = {
    enabled: true,
    language: "en-US",
    aiEnabled: true,
    hasApiKey: false,
    disabledDomains: new Set(),
    personalDictionary: new Set(),
  };

  function getDebounceMs(text) {
    const isAi = state.aiEnabled && state.hasApiKey;
    const atBoundary =
      typeof text === "string" && /[\s.,!?;:]$/.test(text);
    if (isAi) {
      return atBoundary ? AI_DEBOUNCE_BOUNDARY_MS : AI_DEBOUNCE_MID_WORD_MS;
    }
    return atBoundary ? DEBOUNCE_BOUNDARY_MS : DEBOUNCE_MID_WORD_MS;
  }

  // Element -> { text, rawMatches, matches, ignoredKeys: Set, debounceTimer, requestSeq, rects }
  const tracked = new Map();

  let shadowHost = null;
  let shadowRoot = null;
  let highlightsLayer = null;
  let tooltipEl = null;
  let mirrorDiv = null;

  let activeTooltip = null; // { element, match, anchorRect, renderToken, dictWord }
  let hideTimer = null;
  let switchTimer = null;
  let pendingSwitch = null;
  let repositionRaf = null;
  let mouseRaf = null;
  let lastMouse = { x: -1, y: -1 };
  let isHoveringTooltip = false;

  let activeEditorObserver = null;
  let observedEl = null;
  let selectionRaf = null;
  let beforeInputRaf = null;

  const NAVIGATION_KEYS = new Set([
    "Shift",
    "Control",
    "Alt",
    "Meta",
    "CapsLock",
    "Tab",
    "Escape",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "Home",
    "End",
    "PageUp",
    "PageDown",
  ]);

  const MIRROR_STYLE_PROPS = [
    "fontFamily",
    "fontSize",
    "fontWeight",
    "fontStyle",
    "fontVariant",
    "letterSpacing",
    "wordSpacing",
    "lineHeight",
    "textTransform",
    "textIndent",
    "textAlign",
    "direction",
    "tabSize",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
  ];

  function isSiteActive() {
    if (!state.enabled) return false;
    const host = window.location.hostname || "";
    return !state.disabledDomains.has(host);
  }

  function getDeepEventTarget(e) {
    if (e && typeof e.composedPath === "function") {
      const path = e.composedPath();
      if (path && path.length > 0) return path[0];
    }
    return e ? e.target : null;
  }

  function getDeepActiveElement() {
    let curr = document.activeElement;
    while (curr && curr.shadowRoot && curr.shadowRoot.activeElement) {
      curr = curr.shadowRoot.activeElement;
    }
    return curr;
  }

  function getTopLayerHostFor(el) {
    if (document.fullscreenElement) {
      return document.fullscreenElement;
    }
    let curr = el;
    while (curr) {
      if (
        curr.nodeType === 1 &&
        curr.tagName &&
        curr.tagName.toUpperCase() === "DIALOG" &&
        curr.open
      ) {
        try {
          if (typeof curr.matches === "function" && curr.matches(":modal")) {
            return curr;
          }
        } catch {
          return curr;
        }
      }
      if (curr.parentElement) {
        curr = curr.parentElement;
      } else {
        const rootNode =
          typeof curr.getRootNode === "function" ? curr.getRootNode() : null;
        curr = rootNode && rootNode.host ? rootNode.host : null;
      }
    }
    return document.documentElement || document.body;
  }

  function ensureOverlayMount(targetEl) {
    ensureOverlay();
    const desiredHost = getTopLayerHostFor(targetEl || getDeepActiveElement());
    if (desiredHost && shadowHost.parentNode !== desiredHost) {
      desiredHost.appendChild(shadowHost);
    }
  }

  function attachEditorObserver(el) {
    if (!el || el === observedEl) return;
    if (activeEditorObserver) {
      activeEditorObserver.disconnect();
      activeEditorObserver = null;
    }
    observedEl = el;
    const tag = (el.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    activeEditorObserver = new MutationObserver(() => {
      if (!isSiteActive() || !el.isConnected) return;
      onEditableActivity(el);
    });

    activeEditorObserver.observe(el, {
      characterData: true,
      childList: true,
      subtree: true,
    });
  }

  function ensureOverlay() {
    if (shadowHost && shadowHost.isConnected) return;

    shadowHost = document.createElement("div");
    shadowHost.id = HOST_ID;
    shadowHost.style.cssText = [
      "position: fixed !important",
      "top: 0 !important",
      "left: 0 !important",
      "width: 0 !important",
      "height: 0 !important",
      "overflow: visible !important",
      "z-index: 2147483647 !important",
      "pointer-events: none !important",
    ].join("; ");

    shadowRoot = shadowHost.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      .rg-highlights-layer {
        position: fixed;
        top: 0;
        left: 0;
        width: 0;
        height: 0;
        overflow: visible;
        pointer-events: none;
      }

      .rg-highlight {
        position: fixed;
        background: rgba(239, 68, 68, 0.16);
        border-bottom: 2px solid #ef4444;
        border-radius: 3px;
        pointer-events: none;
        box-sizing: border-box;
        transition: background-color 0.12s ease;
      }

      .rg-highlight.rg-active {
        background: rgba(239, 68, 68, 0.28);
      }

      .rg-tooltip {
        position: fixed;
        pointer-events: auto;
        width: max-content;
        max-width: 340px;
        min-width: 240px;
        background: #ffffff;
        color: #0f172a;
        border: 1px solid #e2e8f0;
        border-radius: 12px;
        box-shadow: 0 12px 28px -4px rgba(15, 23, 42, 0.18),
                    0 4px 10px -2px rgba(15, 23, 42, 0.08);
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 13px;
        line-height: 1.45;
        padding: 12px;
        z-index: 2147483647;
        box-sizing: border-box;
      }

      .rg-tooltip[hidden] {
        display: none !important;
      }

      .rg-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 8px;
      }

      .rg-badge {
        display: inline-flex;
        align-items: center;
        padding: 2px 8px;
        border-radius: 9999px;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.02em;
      }

      .rg-badge-spelling {
        background: #fee2e2;
        color: #b91c1c;
      }

      .rg-badge-grammar {
        background: #fef3c7;
        color: #b45309;
      }

      .rg-badge-ai {
        background: #ede9fe;
        color: #6d28d9;
      }

      .rg-sentence-card {
        background: linear-gradient(135deg, #eef2ff 0%, #f5f3ff 100%);
        border: 1px solid #c7d2fe;
        border-radius: 9px;
        padding: 7px 9px;
        margin-bottom: 8px;
      }

      .rg-sentence-label {
        font-size: 11px;
        font-weight: 700;
        color: #4f46e5;
        margin-bottom: 4px;
        display: flex;
        align-items: center;
        gap: 4px;
      }

      .rg-sentence-btn {
        appearance: none;
        width: 100%;
        text-align: start;
        background: #4f46e5;
        color: #ffffff;
        border: none;
        border-radius: 7px;
        padding: 6px 9px;
        font-family: inherit;
        font-size: 13px;
        font-weight: 600;
        line-height: 1.4;
        cursor: pointer;
        transition: background-color 0.12s ease;
      }

      .rg-sentence-btn:hover {
        background: #4338ca;
      }

      .rg-wrong-word {
        font-size: 12px;
        color: #64748b;
        text-decoration: line-through;
        text-decoration-color: #ef4444;
        max-width: 160px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .rg-suggestions {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-bottom: 8px;
      }

      .rg-pill {
        appearance: none;
        border: 1px solid #c7d2fe;
        background: #eef2ff;
        color: #3730a3;
        font-family: inherit;
        font-size: 13px;
        font-weight: 600;
        padding: 4px 10px;
        border-radius: 8px;
        cursor: pointer;
        transition: background-color 0.12s ease, border-color 0.12s ease, transform 0.08s ease;
      }

      .rg-pill:hover {
        background: #4f46e5;
        border-color: #4f46e5;
        color: #ffffff;
      }

      .rg-pill-primary {
        background: #10b981;
        border-color: #10b981;
        color: #ffffff;
      }

      .rg-pill-primary:hover {
        background: #059669;
        border-color: #059669;
      }

      .rg-reason {
        color: #334155;
        font-size: 12.5px;
        margin-bottom: 8px;
      }

      .rg-dict-box {
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 8px;
        padding: 8px 10px;
        margin-bottom: 8px;
        font-size: 12px;
        color: #475569;
      }

      .rg-dict-head {
        display: flex;
        align-items: baseline;
        gap: 6px;
        margin-bottom: 2px;
      }

      .rg-dict-word {
        font-weight: 600;
        color: #0f172a;
      }

      .rg-dict-pos {
        font-style: italic;
        color: #6366f1;
        font-size: 11px;
      }

      .rg-dict-phonetic {
        color: #94a3b8;
        font-size: 11px;
      }

      .rg-dict-def {
        color: #334155;
      }

      .rg-actions {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 8px;
        border-top: 1px solid #f1f5f9;
        padding-top: 8px;
      }

      .rg-action-btn {
        appearance: none;
        background: transparent;
        border: 1px solid #e2e8f0;
        color: #64748b;
        font-family: inherit;
        font-size: 11.5px;
        font-weight: 500;
        padding: 3px 8px;
        border-radius: 6px;
        cursor: pointer;
        transition: background-color 0.12s ease, color 0.12s ease;
      }

      .rg-action-btn:hover {
        background: #f1f5f9;
        color: #0f172a;
      }

      .rg-ai-tip {
        margin-top: 6px;
        font-size: 11px;
        color: #6366f1;
        text-align: center;
      }
    `;

    highlightsLayer = document.createElement("div");
    highlightsLayer.className = "rg-highlights-layer";

    tooltipEl = document.createElement("div");
    tooltipEl.className = "rg-tooltip";
    tooltipEl.setAttribute("dir", "auto");
    tooltipEl.hidden = true;

    // Critical: prevent blurring the active input/editor when clicking inside tooltip
    tooltipEl.addEventListener("mousedown", (e) => {
      e.preventDefault();
    });
    tooltipEl.addEventListener("mouseenter", () => {
      isHoveringTooltip = true;
      clearHideTimer();
    });
    tooltipEl.addEventListener("mouseleave", () => {
      isHoveringTooltip = false;
      scheduleHideTooltip();
    });

    shadowRoot.appendChild(style);
    shadowRoot.appendChild(highlightsLayer);
    shadowRoot.appendChild(tooltipEl);

    (document.documentElement || document.body).appendChild(shadowHost);
  }

  function ensureMirrorDiv() {
    if (mirrorDiv && mirrorDiv.isConnected) return mirrorDiv;
    mirrorDiv = document.createElement("div");
    mirrorDiv.setAttribute("aria-hidden", "true");
    mirrorDiv.style.cssText = [
      "position: fixed",
      "visibility: hidden",
      "pointer-events: none",
      "overflow: hidden",
      "margin: 0",
      "border: 0",
      "box-sizing: border-box",
      "z-index: -1",
    ].join("; ");
    (document.body || document.documentElement).appendChild(mirrorDiv);
    return mirrorDiv;
  }

  function getElementText(el) {
    const tag = (el.tagName || "").toUpperCase();
    if (tag === "TEXTAREA" || tag === "INPUT") {
      return el.value || "";
    }
    return Utils.buildTextMap(el).text;
  }

  function clipRectToBox(rect, box) {
    const left = Math.max(rect.left, box.left);
    const right = Math.min(rect.right, box.right);
    const top = Math.max(rect.top, box.top);
    const bottom = Math.min(rect.bottom, box.bottom);
    const width = right - left;
    const height = bottom - top;
    if (width < 1 || height < 1) return null;
    return { left, top, right, bottom, width, height };
  }

  function isRectVisibleInViewport(r) {
    return (
      r.right > 0 &&
      r.bottom > 0 &&
      r.left < window.innerWidth &&
      r.top < window.innerHeight
    );
  }

  function measureInputOrTextareaRects(el, text, matches) {
    if (!matches.length) return [];

    const cs = window.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return [];

    const elRect = el.getBoundingClientRect();
    if (elRect.width < 2 || elRect.height < 2) return [];

    const borderLeft = parseFloat(cs.borderLeftWidth) || 0;
    const borderTop = parseFloat(cs.borderTopWidth) || 0;
    const borderRight = parseFloat(cs.borderRightWidth) || 0;
    const borderBottom = parseFloat(cs.borderBottomWidth) || 0;

    const visibleBox = {
      left: elRect.left + borderLeft,
      top: elRect.top + borderTop,
      right: elRect.right - borderRight,
      bottom: elRect.bottom - borderBottom,
    };

    const mirror = ensureMirrorDiv();
    for (let i = 0; i < MIRROR_STYLE_PROPS.length; i++) {
      const prop = MIRROR_STYLE_PROPS[i];
      mirror.style[prop] = cs[prop];
    }

    const isInput = (el.tagName || "").toUpperCase() === "INPUT";
    if (isInput) {
      mirror.style.whiteSpace = "pre";
      mirror.style.overflowWrap = "normal";
      mirror.style.wordWrap = "normal";
      mirror.style.width = "auto";
      mirror.style.minWidth = `${el.clientWidth}px`;
      mirror.style.height = `${el.clientHeight}px`;
    } else {
      mirror.style.whiteSpace = "pre-wrap";
      mirror.style.overflowWrap = "break-word";
      mirror.style.wordWrap = "break-word";
      mirror.style.width = `${el.clientWidth}px`;
      mirror.style.minWidth = "";
      mirror.style.height = "auto";
    }

    mirror.style.left = `${visibleBox.left - el.scrollLeft}px`;
    mirror.style.top = `${visibleBox.top - el.scrollTop}px`;

    const frag = document.createDocumentFragment();
    let cursor = 0;
    const spans = [];

    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      if (m.offset > cursor) {
        frag.appendChild(document.createTextNode(text.slice(cursor, m.offset)));
      }
      const span = document.createElement("span");
      span.dataset.rgIdx = String(i);
      span.textContent = text.slice(m.offset, m.offset + m.length);
      frag.appendChild(span);
      spans.push({ span, match: m });
      cursor = m.offset + m.length;
    }

    if (cursor < text.length) {
      frag.appendChild(document.createTextNode(text.slice(cursor)));
    }
    if (!isInput && text.endsWith("\n")) {
      frag.appendChild(document.createTextNode("\u200b"));
    }

    mirror.replaceChildren(frag);

    const results = [];
    for (let i = 0; i < spans.length; i++) {
      const { span, match } = spans[i];
      const clientRects = span.getClientRects();
      for (let j = 0; j < clientRects.length; j++) {
        const clipped = clipRectToBox(clientRects[j], visibleBox);
        if (clipped && isRectVisibleInViewport(clipped)) {
          results.push({ rect: clipped, match });
        }
      }
    }

    return results;
  }

  function getClippingBoxForElement(el) {
    let box = {
      left: 0,
      top: 0,
      right: window.innerWidth,
      bottom: window.innerHeight,
    };

    const elRect = el.getBoundingClientRect();
    if (elRect.width < 2 || elRect.height < 2) return null;

    // Pad by 2px so single-line chat bars (e.g. WhatsApp Web) don't clip bottom underlines
    box = {
      left: Math.max(box.left, elRect.left - 2),
      top: Math.max(box.top, elRect.top - 2),
      right: Math.min(box.right, elRect.right + 2),
      bottom: Math.min(box.bottom, elRect.bottom + 2),
    };

    let curr = el.parentElement;
    while (curr && curr !== document.documentElement) {
      const cs = window.getComputedStyle(curr);
      if (
        cs.overflowX !== "visible" ||
        cs.overflowY !== "visible"
      ) {
        const r = curr.getBoundingClientRect();
        box = {
          left: Math.max(box.left, r.left),
          top: Math.max(box.top, r.top),
          right: Math.min(box.right, r.right),
          bottom: Math.min(box.bottom, r.bottom),
        };
      }
      if (curr.parentElement) {
        curr = curr.parentElement;
      } else {
        const rootNode =
          typeof curr.getRootNode === "function" ? curr.getRootNode() : null;
        curr = rootNode && rootNode.host ? rootNode.host : null;
      }
    }

    return box.right > box.left && box.bottom > box.top ? box : null;
  }

  function measureContentEditableRects(el, matches) {
    if (!matches.length) return [];

    const cs = window.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return [];

    const elBox = getClippingBoxForElement(el);
    if (!elBox) return [];

    const { segments } = Utils.buildTextMap(el);
    if (!segments.length) return [];

    const results = [];
    for (let i = 0; i < matches.length; i++) {
      const match = matches[i];
      const pts = Utils.findDomRangePoints(
        segments,
        match.offset,
        match.offset + match.length
      );
      if (!pts) continue;

      try {
        const range = document.createRange();
        range.setStart(pts.startNode, pts.startOffset);
        range.setEnd(pts.endNode, pts.endOffset);
        const clientRects = range.getClientRects();
        for (let j = 0; j < clientRects.length; j++) {
          const clipped = clipRectToBox(clientRects[j], elBox);
          if (clipped && isRectVisibleInViewport(clipped)) {
            results.push({ rect: clipped, match });
          }
        }
      } catch {
        // Ignore stale DOM range errors while user edits
      }
    }

    return results;
  }

  function renderAllHighlights() {
    ensureOverlayMount();

    if (!isSiteActive()) {
      highlightsLayer.replaceChildren();
      hideTooltip();
      return;
    }

    const frag = document.createDocumentFragment();
    const activeMatchId = activeTooltip ? activeTooltip.match.id : null;

    for (const [el, entry] of tracked.entries()) {
      if (!el.isConnected) {
        if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
        tracked.delete(el);
        continue;
      }

      const tag = (el.tagName || "").toUpperCase();
      const currentText = getElementText(el);
      if (currentText !== entry.text) {
        entry.rects = [];
        continue;
      }

      const measured =
        tag === "TEXTAREA" || tag === "INPUT"
          ? measureInputOrTextareaRects(el, currentText, entry.matches)
          : measureContentEditableRects(el, entry.matches);

      entry.rects = measured;

      for (let i = 0; i < measured.length; i++) {
        const { rect, match } = measured[i];
        const box = document.createElement("div");
        box.className =
          match.id === activeMatchId
            ? "rg-highlight rg-active"
            : "rg-highlight";
        box.style.left = `${rect.left}px`;
        box.style.top = `${rect.top}px`;
        box.style.width = `${rect.width}px`;
        box.style.height = `${rect.height}px`;
        frag.appendChild(box);
      }
    }

    highlightsLayer.replaceChildren(frag);
  }

  function scheduleReposition() {
    if (repositionRaf) return;
    repositionRaf = window.requestAnimationFrame(() => {
      repositionRaf = null;
      renderAllHighlights();
      if (activeTooltip) {
        // Hide tooltip on scroll/resize if its anchor is no longer hovered
        positionTooltip(activeTooltip.anchorRect);
      }
    });
  }

  function clearHideTimer() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function clearSwitchTimer() {
    if (switchTimer) {
      clearTimeout(switchTimer);
      switchTimer = null;
    }
    pendingSwitch = null;
  }

  function scheduleHideTooltip() {
    clearHideTimer();
    clearSwitchTimer();
    hideTimer = setTimeout(() => {
      if (!isHoveringTooltip) {
        hideTooltip();
      }
    }, HIDE_DELAY_MS);
  }

  function hideTooltip() {
    clearHideTimer();
    clearSwitchTimer();
    if (!tooltipEl) return;
    tooltipEl.hidden = true;
    activeTooltip = null;
    isHoveringTooltip = false;
    renderAllHighlights();
  }

  function positionTooltip(anchorRect) {
    if (!tooltipEl || tooltipEl.hidden) return;
    const tipRect = tooltipEl.getBoundingClientRect();
    const margin = 8;
    const gap = 4;

    let left = anchorRect.left;
    if (left + tipRect.width > window.innerWidth - margin) {
      left = window.innerWidth - tipRect.width - margin;
    }
    left = Math.max(margin, left);

    let top = anchorRect.bottom + gap;
    if (top + tipRect.height > window.innerHeight - margin) {
      const aboveTop = anchorRect.top - tipRect.height - gap;
      if (aboveTop >= margin) {
        top = aboveTop;
      } else {
        top = Math.max(margin, window.innerHeight - tipRect.height - margin);
      }
    }

    tooltipEl.style.left = `${Math.round(left)}px`;
    tooltipEl.style.top = `${Math.round(top)}px`;
  }

  function isPointInCorridor(x, y, anchorRect) {
    if (!tooltipEl || tooltipEl.hidden || !anchorRect) return false;
    const tipRect = tooltipEl.getBoundingClientRect();
    const minX = Math.min(anchorRect.left, tipRect.left) - 6;
    const maxX = Math.max(anchorRect.right, tipRect.right) + 6;
    const minY = Math.min(anchorRect.top, tipRect.top) - 4;
    const maxY = Math.max(anchorRect.bottom, tipRect.bottom) + 4;
    return x >= minX && x <= maxX && y >= minY && y <= maxY;
  }

  function fetchDefinitionIntoBox(word, dictBox, renderToken) {
    if (!word || !Utils.shouldLookupDefinition(word)) {
      dictBox.hidden = true;
      return;
    }

    dictBox.hidden = false;
    const head = document.createElement("div");
    head.className = "rg-dict-head";
    const wordSpan = document.createElement("span");
    wordSpan.className = "rg-dict-word";
    wordSpan.textContent = word;
    head.appendChild(wordSpan);

    const loadingDef = document.createElement("div");
    loadingDef.className = "rg-dict-def";
    loadingDef.textContent = "Looking up meaning…";
    dictBox.replaceChildren(head, loadingDef);

    if (!isExtensionContextValid()) {
      dictBox.hidden = true;
      teardownInstance();
      return;
    }

    try {
      chrome.runtime.sendMessage(
        { type: "GET_DEFINITION", word, language: state.language },
        (res) => {
          if (!isExtensionContextValid()) {
            teardownInstance();
            return;
          }
          if (chrome.runtime.lastError) {
            dictBox.hidden = true;
            return;
          }
          if (!activeTooltip || activeTooltip.renderToken !== renderToken) return;

          const entry = res && res.entry;
          if (!entry || !entry.definition) {
            dictBox.hidden = true;
            return;
          }

          dictBox.hidden = false;
          dictBox.replaceChildren();

          const head = document.createElement("div");
          head.className = "rg-dict-head";

          const wordSpan = document.createElement("span");
          wordSpan.className = "rg-dict-word";
          wordSpan.textContent = entry.word || word;
          head.appendChild(wordSpan);

          if (entry.partOfSpeech) {
            const posSpan = document.createElement("span");
            posSpan.className = "rg-dict-pos";
            posSpan.textContent = entry.partOfSpeech;
            head.appendChild(posSpan);
          }

          if (entry.phonetic) {
            const phonSpan = document.createElement("span");
            phonSpan.className = "rg-dict-phonetic";
            phonSpan.textContent = entry.phonetic;
            head.appendChild(phonSpan);
          }

          const defDiv = document.createElement("div");
          defDiv.className = "rg-dict-def";
          defDiv.textContent = entry.definition;

          dictBox.appendChild(head);
          dictBox.appendChild(defDiv);

          if (activeTooltip) {
            positionTooltip(activeTooltip.anchorRect);
          }
        }
      );
    } catch {
      dictBox.hidden = true;
      teardownInstance();
    }
  }

  function showTooltip(element, match, anchorRect) {
    ensureOverlay();
    clearHideTimer();

    if (
      activeTooltip &&
      activeTooltip.element === element &&
      activeTooltip.match.id === match.id
    ) {
      activeTooltip.anchorRect = anchorRect;
      positionTooltip(anchorRect);
      return;
    }

    const renderToken = Symbol("tooltip");
    activeTooltip = {
      element,
      match,
      anchorRect,
      renderToken,
    };

    tooltipEl.replaceChildren();

    // Header: category badge + wrong word
    const header = document.createElement("div");
    header.className = "rg-header";

    const badge = document.createElement("span");
    badge.className = match.isAiContext
      ? "rg-badge rg-badge-ai"
      : match.isSpelling
      ? "rg-badge rg-badge-spelling"
      : "rg-badge rg-badge-grammar";
    badge.textContent = match.category || (match.isSpelling ? "Spelling" : "Grammar");

    const wrong = document.createElement("span");
    wrong.className = "rg-wrong-word";
    wrong.textContent = match.flaggedText;

    header.appendChild(badge);
    header.appendChild(wrong);
    tooltipEl.appendChild(header);

    // Whole-sentence AI fix card (when available and distinct from single word)
    const sf = match.sentenceFix;
    const showSentenceFix =
      sf &&
      sf.correctedText &&
      sf.correctedText !== sf.originalText &&
      (sf.originalText.trim().includes(" ") ||
        sf.correctedText !== (match.suggestions && match.suggestions[0]));

    if (showSentenceFix) {
      const sentenceCard = document.createElement("div");
      sentenceCard.className = "rg-sentence-card";

      const sentenceLabel = document.createElement("div");
      sentenceLabel.className = "rg-sentence-label";
      sentenceLabel.textContent = "✨ Fix whole sentence";

      const sentenceBtn = document.createElement("button");
      sentenceBtn.type = "button";
      sentenceBtn.className = "rg-sentence-btn";
      sentenceBtn.setAttribute("dir", "auto");
      sentenceBtn.textContent = sf.correctedText;
      sentenceBtn.title = "Replace the entire sentence with this fix";
      sentenceBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        applyRangeReplacement(
          element,
          sf.offset,
          sf.length,
          sf.originalText,
          sf.correctedText
        );
      });

      sentenceCard.appendChild(sentenceLabel);
      sentenceCard.appendChild(sentenceBtn);
      tooltipEl.appendChild(sentenceCard);
    }

    // Dictionary preview box (populated asynchronously)
    const dictBox = document.createElement("div");
    dictBox.className = "rg-dict-box";
    dictBox.setAttribute("dir", "auto");
    dictBox.hidden = true;

    // Suggestions pills
    if (match.suggestions && match.suggestions.length > 0) {
      const sugWrap = document.createElement("div");
      sugWrap.className = "rg-suggestions";
      sugWrap.setAttribute("dir", "auto");

      match.suggestions.forEach((suggestion, idx) => {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = idx === 0 ? "rg-pill rg-pill-primary" : "rg-pill";
        pill.textContent = suggestion;
        pill.title = `Replace "${match.flaggedText}" with "${suggestion}"`;

        pill.addEventListener("mouseenter", () => {
          if (activeTooltip && activeTooltip.renderToken === renderToken) {
            fetchDefinitionIntoBox(
              Utils.stripEdgePunctuation(suggestion),
              dictBox,
              renderToken
            );
          }
        });

        pill.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          applyRangeReplacement(
            element,
            match.offset,
            match.length,
            match.flaggedText,
            suggestion
          );
        });

        sugWrap.appendChild(pill);
      });

      tooltipEl.appendChild(sugWrap);
    }

    // Grammar / spelling explanation
    const reason = document.createElement("div");
    reason.className = "rg-reason";
    reason.setAttribute("dir", "auto");
    reason.textContent = match.message;
    tooltipEl.appendChild(reason);

    // Dictionary definition box
    tooltipEl.appendChild(dictBox);
    if (match.suggestions && match.suggestions.length > 0) {
      fetchDefinitionIntoBox(
        Utils.stripEdgePunctuation(match.suggestions[0]),
        dictBox,
        renderToken
      );
    }

    // Footer actions: Ignore & Add to Dictionary
    const actions = document.createElement("div");
    actions.className = "rg-actions";

    const ignoreBtn = document.createElement("button");
    ignoreBtn.type = "button";
    ignoreBtn.className = "rg-action-btn";
    ignoreBtn.textContent = "Ignore";
    ignoreBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      ignoreMatch(element, match);
    });
    actions.appendChild(ignoreBtn);

    const dictBtn = document.createElement("button");
    dictBtn.type = "button";
    dictBtn.className = "rg-action-btn";
    dictBtn.textContent = "+ Dictionary";
    dictBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      addToPersonalDictionary(match.flaggedText);
    });
    actions.appendChild(dictBtn);

    tooltipEl.appendChild(actions);

    if (state.aiEnabled && !state.hasApiKey) {
      const aiTip = document.createElement("div");
      aiTip.className = "rg-ai-tip";
      aiTip.textContent =
        "Tip: Add your free Gemini key in RightGrammer popup for AI sentence fixes";
      tooltipEl.appendChild(aiTip);
    }

    tooltipEl.hidden = false;
    positionTooltip(anchorRect);
    renderAllHighlights();
  }

  function setNativeInputValue(el, newValue) {
    const tag = (el.tagName || "").toUpperCase();
    const proto =
      tag === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor && typeof descriptor.set === "function") {
      descriptor.set.call(el, newValue);
    } else {
      el.value = newValue;
    }
  }

  function applyRangeReplacement(el, offset, length, expectedText, replacement) {
    if (!el || !el.isConnected) return;

    const tag = (el.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA") {
      const currentVal = el.value || "";
      if (currentVal.slice(offset, offset + length) !== expectedText) {
        hideTooltip();
        scheduleCheck(el, 50);
        return;
      }

      el.focus({ preventScroll: true });
      if (typeof el.setSelectionRange === "function") {
        el.setSelectionRange(offset, offset + length);
      }

      const { newText, newCaretOffset } = Utils.applyTextReplacement(
        currentVal,
        offset,
        length,
        replacement
      );

      let inserted = false;
      try {
        inserted = document.execCommand("insertText", false, replacement);
      } catch {
        inserted = false;
      }

      if (!inserted || el.value !== newText) {
        setNativeInputValue(el, newText);
        if (typeof el.setSelectionRange === "function") {
          el.setSelectionRange(newCaretOffset, newCaretOffset);
        }
        el.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            data: replacement,
            inputType: "insertReplacementText",
          })
        );
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }

      const entry = tracked.get(el);
      if (entry) {
        entry.text = el.value;
        entry.matches = Utils.shiftMatchesAfterEdit(
          entry.matches,
          offset,
          length,
          replacement.length,
          replacement
        );
      }
    } else {
      const { text, segments } = Utils.buildTextMap(el);
      if (text.slice(offset, offset + length) !== expectedText) {
        hideTooltip();
        scheduleCheck(el, 50);
        return;
      }

      const pts = Utils.findDomRangePoints(segments, offset, offset + length);
      if (!pts) {
        hideTooltip();
        return;
      }

      el.focus({ preventScroll: true });
      const range = document.createRange();
      range.setStart(pts.startNode, pts.startOffset);
      range.setEnd(pts.endNode, pts.endOffset);

      const rootNode =
        typeof el.getRootNode === "function" ? el.getRootNode() : document;
      const sel =
        (rootNode && typeof rootNode.getSelection === "function"
          ? rootNode.getSelection()
          : null) || window.getSelection();

      if (sel) {
        if (typeof sel.setBaseAndExtent === "function") {
          sel.setBaseAndExtent(
            pts.startNode,
            pts.startOffset,
            pts.endNode,
            pts.endOffset
          );
        } else {
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }

      let inserted = false;
      try {
        inserted = document.execCommand("insertText", false, replacement);
      } catch {
        inserted = false;
      }

      let afterText = Utils.buildTextMap(el).text;
      if (!inserted || afterText === text) {
        // Re-select range and dispatch ClipboardEvent("paste") for Lexical (WhatsApp Web / Meta)
        if (sel) {
          if (typeof sel.setBaseAndExtent === "function") {
            sel.setBaseAndExtent(
              pts.startNode,
              pts.startOffset,
              pts.endNode,
              pts.endOffset
            );
          } else {
            sel.removeAllRanges();
            sel.addRange(range);
          }
        }
        try {
          const dt = new DataTransfer();
          dt.setData("text/plain", replacement);
          el.dispatchEvent(
            new ClipboardEvent("paste", {
              clipboardData: dt,
              bubbles: true,
              cancelable: true,
              composed: true,
            })
          );
          afterText = Utils.buildTextMap(el).text;
        } catch {
          // DataTransfer / ClipboardEvent unsupported in some contexts
        }
      }

      if (afterText === text) {
        el.dispatchEvent(
          new InputEvent("beforeinput", {
            bubbles: true,
            composed: true,
            cancelable: true,
            data: replacement,
            inputType: "insertReplacementText",
          })
        );
        afterText = Utils.buildTextMap(el).text;
      }

      if (afterText === text) {
        range.deleteContents();
        const textNode = document.createTextNode(replacement);
        range.insertNode(textNode);
        range.setStartAfter(textNode);
        range.collapse(true);
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(range);
        }
        el.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            composed: true,
            data: replacement,
            inputType: "insertReplacementText",
          })
        );
      }

      const finalText = Utils.buildTextMap(el).text;
      const entry = tracked.get(el);
      if (entry) {
        entry.text = finalText;
        entry.checkedText = finalText;
        entry.matches = Utils.shiftMatchesAfterEdit(
          entry.matches,
          offset,
          length,
          replacement.length,
          replacement
        );
      }
    }

    hideTooltip();
    renderAllHighlights();
    scheduleCheck(el, 350);
  }

  function ignoreMatch(el, match) {
    const entry = tracked.get(el);
    if (entry) {
      entry.ignoredKeys.add(
        Utils.makeIgnoreKey(match.offset, match.length, match.flaggedText)
      );
      entry.matches = entry.matches.filter((m) => m.id !== match.id);
    }
    hideTooltip();
    renderAllHighlights();
  }

  function addToPersonalDictionary(word) {
    const normalized = String(word || "")
      .trim()
      .toLowerCase();
    if (!normalized) return;

    state.personalDictionary.add(normalized);
    if (!isExtensionContextValid()) {
      teardownInstance();
      return;
    }
    try {
      chrome.storage.local.set({
        personalDictionary: Array.from(state.personalDictionary),
      });
    } catch {
      teardownInstance();
      return;
    }

    for (const entry of tracked.values()) {
      entry.matches = entry.matches.filter(
        (m) => m.flaggedText.trim().toLowerCase() !== normalized
      );
    }

    hideTooltip();
    renderAllHighlights();
  }

  function getOrCreateEntry(el) {
    let entry = tracked.get(el);
    if (!entry) {
      entry = {
        text: "",
        checkedText: "",
        rawMatches: [],
        matches: [],
        ignoredKeys: new Set(),
        debounceTimer: null,
        requestSeq: 0,
        rects: [],
      };
      tracked.set(el, entry);
    }
    return entry;
  }

  function scheduleCheck(el, delayMs) {
    if (!isSiteActive() || !el || !el.isConnected) return;
    const entry = getOrCreateEntry(el);
    if (entry.debounceTimer) {
      clearTimeout(entry.debounceTimer);
    }
    entry.debounceTimer = setTimeout(() => {
      entry.debounceTimer = null;
      runCheck(el);
    }, delayMs);
  }

  function runCheck(el) {
    if (!isSiteActive() || !el || !el.isConnected) return;
    const entry = getOrCreateEntry(el);
    const text = getElementText(el);

    if (!Utils.hasMeaningfulText(text)) {
      entry.text = text;
      entry.checkedText = text;
      entry.rawMatches = [];
      entry.matches = [];
      entry.rects = [];
      renderAllHighlights();
      return;
    }

    const seq = ++entry.requestSeq;
    const tag = (el.tagName || "").toUpperCase();
    const isShortSearchInput =
      tag === "INPUT" &&
      (el.type === "search" || text.trim().split(/\s+/).length <= 4);

    if (!isExtensionContextValid()) {
      teardownInstance();
      return;
    }

    try {
      chrome.runtime.sendMessage(
        {
          type: "CHECK_GRAMMAR",
          text,
          language: state.language,
          isShortSearchInput,
        },
        (res) => {
          if (!isExtensionContextValid()) {
            teardownInstance();
            return;
          }
          if (chrome.runtime.lastError) return;
          if (!el.isConnected || entry.requestSeq !== seq) return;
          if (getElementText(el) !== text) return;
          if (!res || !res.ok) return;

          entry.text = text;
          entry.checkedText = text;
          entry.rawMatches = res.matches || [];
          entry.matches = Utils.normalizeMatches(
            entry.rawMatches,
            text,
            state.personalDictionary,
            entry.ignoredKeys
          );
          renderAllHighlights();
        }
      );
    } catch {
      teardownInstance();
    }
  }

  function hitTest(x, y) {
    const pad = 3;
    for (const [el, entry] of tracked.entries()) {
      if (!el.isConnected || !entry.rects) continue;
      for (let i = 0; i < entry.rects.length; i++) {
        const item = entry.rects[i];
        const r = item.rect;
        if (
          x >= r.left - pad &&
          x <= r.right + pad &&
          y >= r.top - pad &&
          y <= r.bottom + pad
        ) {
          return { element: el, match: item.match, rect: r };
        }
      }
    }
    return null;
  }

  function handleMouseMove(e) {
    lastMouse.x = e.clientX;
    lastMouse.y = e.clientY;
    if (mouseRaf) return;

    mouseRaf = window.requestAnimationFrame(() => {
      mouseRaf = null;
      if (!isSiteActive()) return;
      if (isHoveringTooltip) {
        clearHideTimer();
        clearSwitchTimer();
        return;
      }

      const hit = hitTest(lastMouse.x, lastMouse.y);

      if (!activeTooltip) {
        if (hit) {
          showTooltip(hit.element, hit.match, hit.rect);
        }
        return;
      }

      // Same word or inside the mouse corridor between word and tooltip -> keep open
      if (hit && hit.match.id === activeTooltip.match.id) {
        clearHideTimer();
        clearSwitchTimer();
        return;
      }

      if (isPointInCorridor(lastMouse.x, lastMouse.y, activeTooltip.anchorRect)) {
        clearHideTimer();
        if (hit && hit.match.id !== activeTooltip.match.id) {
          if (!pendingSwitch || pendingSwitch.match.id !== hit.match.id) {
            clearSwitchTimer();
            pendingSwitch = hit;
            switchTimer = setTimeout(() => {
              const target = pendingSwitch;
              switchTimer = null;
              pendingSwitch = null;
              if (target && !isHoveringTooltip) {
                showTooltip(target.element, target.match, target.rect);
              }
            }, SWITCH_DWELL_MS);
          }
        } else {
          clearSwitchTimer();
        }
        return;
      }

      clearSwitchTimer();
      if (hit) {
        showTooltip(hit.element, hit.match, hit.rect);
      } else {
        scheduleHideTooltip();
      }
    });
  }

  function onEditableActivity(root, explicitDelayMs) {
    if (!root || !root.isConnected || !isSiteActive()) return;
    ensureOverlayMount(root);
    attachEditorObserver(root);

    const currentText = getElementText(root);
    const entry = getOrCreateEntry(root);

    if (!Utils.hasMeaningfulText(currentText)) {
      entry.text = currentText;
      entry.checkedText = currentText;
      entry.rawMatches = [];
      entry.matches = [];
      entry.rects = [];
      if (activeTooltip && activeTooltip.element === root) {
        hideTooltip();
      } else {
        renderAllHighlights();
      }
      return;
    }

    if (currentText !== entry.text) {
      entry.matches = Utils.reconcileMatchesWithNewText(
        entry.text,
        currentText,
        entry.matches
      );
      entry.text = currentText;
      if (activeTooltip && activeTooltip.element === root) {
        hideTooltip();
      } else {
        renderAllHighlights();
      }
    }

    if (currentText !== entry.checkedText) {
      scheduleCheck(
        root,
        typeof explicitDelayMs === "number"
          ? explicitDelayMs
          : getDebounceMs(currentText)
      );
    }
  }

  function activateEditable(root, delayMs) {
    onEditableActivity(root, delayMs);
  }

  function handleFocusIn(e) {
    if (!isSiteActive()) return;
    const root = Utils.getEditableRoot(getDeepEventTarget(e));
    if (root) {
      activateEditable(root, FOCUS_DEBOUNCE_MS);
    }
  }

  function handlePointerUp(e) {
    if (!isSiteActive()) return;
    const root = Utils.getEditableRoot(getDeepEventTarget(e));
    if (root) {
      activateEditable(root, FOCUS_DEBOUNCE_MS);
    }
  }

  function handleBeforeInput(e) {
    if (!isSiteActive()) return;
    const root = Utils.getEditableRoot(getDeepEventTarget(e));
    if (!root) return;
    if (beforeInputRaf) window.cancelAnimationFrame(beforeInputRaf);
    beforeInputRaf = window.requestAnimationFrame(() => {
      beforeInputRaf = null;
      onEditableActivity(root);
    });
  }

  function handleInput(e) {
    if (!isSiteActive()) return;
    const root = Utils.getEditableRoot(getDeepEventTarget(e));
    if (root) {
      onEditableActivity(root);
    }
  }

  function handleKeyUp(e) {
    if (!isSiteActive()) return;
    if (e.key && NAVIGATION_KEYS.has(e.key)) return;
    const root = Utils.getEditableRoot(getDeepEventTarget(e));
    if (root) {
      onEditableActivity(root);
    }
  }

  function handleCompositionEnd(e) {
    if (!isSiteActive()) return;
    const root = Utils.getEditableRoot(getDeepEventTarget(e));
    if (root) {
      onEditableActivity(root);
    }
  }

  function handlePasteCut(e) {
    if (!isSiteActive()) return;
    const root = Utils.getEditableRoot(getDeepEventTarget(e));
    if (!root) return;
    attachEditorObserver(root);
    setTimeout(() => {
      if (!root.isConnected || !isSiteActive()) return;
      onEditableActivity(root, 250);
    }, 30);
  }

  function handleSelectionChange() {
    if (!isSiteActive() || selectionRaf) return;
    selectionRaf = window.requestAnimationFrame(() => {
      selectionRaf = null;
      if (!isSiteActive()) return;
      const deepActive = getDeepActiveElement();
      let root = deepActive ? Utils.getEditableRoot(deepActive) : null;
      if (!root) {
        const sel = window.getSelection();
        if (sel && sel.anchorNode) {
          root = Utils.getEditableRoot(sel.anchorNode);
        }
      }
      if (root) {
        onEditableActivity(root, FOCUS_DEBOUNCE_MS);
      }
    });
  }

  function scanVisibleEditables() {
    if (!isSiteActive()) return;
    const SELECTOR =
      'textarea, input, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="textbox"], [g_editable="true"], [data-lexical-editor="true"]';
    const seenRoots = new Set();

    function collectFromRoot(container) {
      if (!container || typeof container.querySelectorAll !== "function") return;
      const candidates = container.querySelectorAll(SELECTOR);
      for (let i = 0; i < candidates.length && seenRoots.size < 8; i++) {
        const root = Utils.getEditableRoot(candidates[i]);
        if (!root || seenRoots.has(root)) continue;
        const rect = root.getBoundingClientRect();
        if (rect.width < 20 || rect.height < 14) continue;
        if (Utils.hasMeaningfulText(getElementText(root))) {
          seenRoots.add(root);
          activateEditable(root, FOCUS_DEBOUNCE_MS);
        }
      }
    }

    collectFromRoot(document);
    // Check top-level shadow hosts (e.g. LinkedIn #interop-outlet)
    const allEls = document.querySelectorAll("*");
    for (let i = 0; i < allEls.length && seenRoots.size < 8; i++) {
      if (allEls[i].shadowRoot) {
        collectFromRoot(allEls[i].shadowRoot);
      }
    }
  }

  function renormalizeAllTracked() {
    for (const [el, entry] of tracked.entries()) {
      if (!el.isConnected) continue;
      entry.matches = Utils.normalizeMatches(
        entry.rawMatches,
        entry.text,
        state.personalDictionary,
        entry.ignoredKeys
      );
    }
    renderAllHighlights();
  }

  function handleStorageChanged(changes, areaName) {
    if (!isExtensionContextValid()) {
      teardownInstance();
      return;
    }
    if (areaName !== "local") return;
    let shouldRecheck = false;
    let shouldRenormalize = false;

    if (changes.enabled) {
      state.enabled = Boolean(changes.enabled.newValue);
      shouldRecheck = true;
    }
    if (changes.language) {
      state.language = changes.language.newValue || "en-US";
      shouldRecheck = true;
    }
    if (changes.aiEnabled) {
      state.aiEnabled = Boolean(changes.aiEnabled.newValue);
      shouldRecheck = true;
    }
    if (changes.geminiApiKey) {
      state.hasApiKey = Boolean(
        typeof changes.geminiApiKey.newValue === "string" &&
          changes.geminiApiKey.newValue.trim()
      );
      shouldRecheck = true;
    }
    if (changes.disabledDomains) {
      state.disabledDomains = new Set(changes.disabledDomains.newValue || []);
      shouldRecheck = true;
    }
    if (changes.personalDictionary) {
      state.personalDictionary = new Set(
        (changes.personalDictionary.newValue || []).map((w) =>
          String(w).trim().toLowerCase()
        )
      );
      shouldRenormalize = true;
    }

    if (!isSiteActive()) {
      hideTooltip();
      renderAllHighlights();
      return;
    }

    if (shouldRecheck) {
      for (const el of tracked.keys()) {
        if (el.isConnected) scheduleCheck(el, 80);
      }
      const deepActive = getDeepActiveElement();
      if (deepActive) {
        const active = Utils.getEditableRoot(deepActive);
        if (active) scheduleCheck(active, 80);
      }
    } else if (shouldRenormalize) {
      renormalizeAllTracked();
    }
  }

  function loadSettingsAndStart() {
    if (!isExtensionContextValid()) {
      teardownInstance();
      return;
    }

    try {
      chrome.storage.local.get(
        [
          "enabled",
          "language",
          "aiEnabled",
          "geminiApiKey",
          "disabledDomains",
          "personalDictionary",
        ],
        (data) => {
          if (!isExtensionContextValid()) {
            teardownInstance();
            return;
          }
          if (typeof data.enabled === "boolean") state.enabled = data.enabled;
          if (typeof data.language === "string") state.language = data.language;
          if (typeof data.aiEnabled === "boolean") state.aiEnabled = data.aiEnabled;
          state.hasApiKey = Boolean(
            typeof data.geminiApiKey === "string" && data.geminiApiKey.trim()
          );
          if (Array.isArray(data.disabledDomains)) {
            state.disabledDomains = new Set(data.disabledDomains);
          }
          if (Array.isArray(data.personalDictionary)) {
            state.personalDictionary = new Set(
              data.personalDictionary.map((w) => String(w).trim().toLowerCase())
            );
          }

          const deepActive = getDeepActiveElement();
          if (isSiteActive() && deepActive) {
            const active = Utils.getEditableRoot(deepActive);
            if (active) {
              activateEditable(active, FOCUS_DEBOUNCE_MS);
            }
          }
          scanVisibleEditables();
        }
      );

      chrome.storage.onChanged.addListener(handleStorageChanged);
    } catch {
      teardownInstance();
    }
  }

  function teardownInstance() {
    clearHideTimer();
    clearSwitchTimer();
    if (repositionRaf) {
      window.cancelAnimationFrame(repositionRaf);
      repositionRaf = null;
    }
    if (mouseRaf) {
      window.cancelAnimationFrame(mouseRaf);
      mouseRaf = null;
    }
    if (selectionRaf) {
      window.cancelAnimationFrame(selectionRaf);
      selectionRaf = null;
    }
    if (beforeInputRaf) {
      window.cancelAnimationFrame(beforeInputRaf);
      beforeInputRaf = null;
    }
    for (const entry of tracked.values()) {
      if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
    }
    tracked.clear();
    activeTooltip = null;

    if (activeEditorObserver) {
      activeEditorObserver.disconnect();
      activeEditorObserver = null;
    }
    observedEl = null;

    document.removeEventListener("focusin", handleFocusIn, true);
    document.removeEventListener("beforeinput", handleBeforeInput, true);
    document.removeEventListener("input", handleInput, true);
    document.removeEventListener("keyup", handleKeyUp, true);
    document.removeEventListener("compositionend", handleCompositionEnd, true);
    document.removeEventListener("paste", handlePasteCut, true);
    document.removeEventListener("cut", handlePasteCut, true);
    document.removeEventListener("mouseup", handlePointerUp, true);
    document.removeEventListener("click", handlePointerUp, true);
    document.removeEventListener("selectionchange", handleSelectionChange, true);
    document.removeEventListener("mousemove", handleMouseMove, { passive: true });
    window.removeEventListener("scroll", scheduleReposition, true);
    window.removeEventListener("resize", scheduleReposition, { passive: true });

    try {
      if (chrome?.storage?.onChanged) {
        chrome.storage.onChanged.removeListener(handleStorageChanged);
      }
    } catch {
      // Extension context already invalidated
    }

    if (shadowHost && shadowHost.isConnected) {
      shadowHost.remove();
    }
    if (mirrorDiv && mirrorDiv.isConnected) {
      mirrorDiv.remove();
    }
    shadowHost = null;
    shadowRoot = null;
    highlightsLayer = null;
    tooltipEl = null;
    mirrorDiv = null;

    window.__rightGrammerInjected = false;
    window.__rightGrammerTeardown = null;
  }

  window.__rightGrammerTeardown = teardownInstance;

  document.addEventListener("focusin", handleFocusIn, true);
  document.addEventListener("beforeinput", handleBeforeInput, true);
  document.addEventListener("input", handleInput, true);
  document.addEventListener("keyup", handleKeyUp, true);
  document.addEventListener("compositionend", handleCompositionEnd, true);
  document.addEventListener("paste", handlePasteCut, true);
  document.addEventListener("cut", handlePasteCut, true);
  document.addEventListener("mouseup", handlePointerUp, true);
  document.addEventListener("click", handlePointerUp, true);
  document.addEventListener("selectionchange", handleSelectionChange, true);
  document.addEventListener("mousemove", handleMouseMove, { passive: true });
  window.addEventListener("scroll", scheduleReposition, true);
  window.addEventListener("resize", scheduleReposition, { passive: true });

  loadSettingsAndStart();
})();
