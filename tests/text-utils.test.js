"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const Utils = require("../src/text-utils.js");

const ROOT_DIR = path.resolve(__dirname, "..");

function makeTextNode(value) {
  return { nodeType: 3, nodeValue: value };
}

function makeElementNode(tagName, children = []) {
  return {
    nodeType: 1,
    tagName,
    childNodes: children,
  };
}

test("normalizeMatches filters personal dictionary, ignored keys, deduplicates top 3 suggestions, and resolves overlaps", () => {
  const text = "I recieve teh RightGrammer emial today.";
  const rawMatches = [
    {
      offset: 2,
      length: 7,
      message: "Possible spelling mistake found.",
      replacements: [
        { value: "receive" },
        { value: "receive" },
        { value: "recede" },
        { value: "relieve" },
        { value: "fourth" },
      ],
      rule: { id: "MORFOLOGIK_RULE_EN_US", issueType: "misspelling" },
    },
    {
      offset: 10,
      length: 3,
      message: "Possible typo.",
      replacements: [{ value: "the" }],
      rule: { id: "MORFOLOGIK_RULE_EN_US", issueType: "misspelling" },
    },
    {
      // Overlapping with "teh"
      offset: 11,
      length: 2,
      message: "Overlap should be dropped.",
      replacements: [{ value: "eh" }],
      rule: { id: "GRAMMAR_RULE", issueType: "grammar" },
    },
    {
      offset: 14,
      length: 12,
      message: "Unknown word.",
      replacements: [{ value: "RightGrammar" }],
      rule: { id: "MORFOLOGIK_RULE_EN_US", issueType: "misspelling" },
    },
    {
      offset: 27,
      length: 5,
      message: "Possible spelling mistake found.",
      replacements: [{ value: "email" }],
      rule: { id: "MORFOLOGIK_RULE_EN_US", issueType: "misspelling" },
    },
  ];

  const personalDict = new Set(["rightgrammer"]);
  const ignoredKeys = new Set([Utils.makeIgnoreKey(27, 5, "emial")]);

  const result = Utils.normalizeMatches(
    rawMatches,
    text,
    personalDict,
    ignoredKeys
  );

  assert.equal(result.length, 2);
  assert.equal(result[0].flaggedText, "recieve");
  assert.equal(result[0].category, "Spelling");
  assert.equal(result[0].isSpelling, true);
  assert.deepEqual(result[0].suggestions, ["receive", "recede", "relieve"]);

  assert.equal(result[1].flaggedText, "teh");
});

test("applyTextReplacement and shiftMatchesAfterEdit update text and downstream offsets accurately", () => {
  const original = "I recieve teh email.";
  const matches = [
    { id: "1", offset: 2, length: 7, flaggedText: "recieve" },
    { id: "2", offset: 10, length: 3, flaggedText: "teh" },
  ];

  const replacement = Utils.applyTextReplacement(original, 2, 7, "receive!");
  assert.equal(replacement.newText, "I receive! teh email.");
  assert.equal(replacement.newCaretOffset, 10);
  assert.equal(replacement.delta, 1);

  const shifted = Utils.shiftMatchesAfterEdit(matches, 2, 7, 8);
  assert.equal(shifted.length, 1);
  assert.equal(shifted[0].flaggedText, "teh");
  assert.equal(shifted[0].offset, 11);
});

test("buildTextMap and findDomRangePoints preserve block newlines and map cross-node ranges", () => {
  const t1 = makeTextNode("Hello ");
  const t2 = makeTextNode("wor");
  const t3 = makeTextNode("ld");
  const strong = makeElementNode("STRONG", [t2, t3]);
  const p1 = makeElementNode("P", [t1, strong]);

  const t4 = makeTextNode("Second");
  const br = makeElementNode("BR");
  const t5 = makeTextNode("line");
  const p2 = makeElementNode("P", [t4, br, t5]);

  const root = makeElementNode("DIV", [p1, p2]);

  const { text, segments } = Utils.buildTextMap(root);
  assert.equal(text, "Hello world\nSecond\nline\n");
  assert.equal(segments.length, 5);

  const worldStart = text.indexOf("world");
  const pts = Utils.findDomRangePoints(segments, worldStart, worldStart + 5);
  assert.ok(pts);
  assert.equal(pts.startNode, t2);
  assert.equal(pts.startOffset, 0);
  assert.equal(pts.endNode, t3);
  assert.equal(pts.endOffset, 2);

  const secondStart = text.indexOf("Second");
  const pts2 = Utils.findDomRangePoints(segments, secondStart, secondStart + 6);
  assert.ok(pts2);
  assert.equal(pts2.startNode, t4);
  assert.equal(pts2.startOffset, 0);
  assert.equal(pts2.endNode, t4);
  assert.equal(pts2.endOffset, 6);
});

test("parseDictionaryResponse extracts word, phonetic, partOfSpeech, and definition safely", () => {
  const payload = [
    {
      word: "grammar",
      phonetics: [{ text: "/ˈɡɹæmə(ɹ)/" }],
      meanings: [
        {
          partOfSpeech: "noun",
          definitions: [
            {
              definition:
                "A system of rules and principles for speaking and writing a language.",
              example: "Good grammar makes writing clearer.",
            },
          ],
        },
      ],
    },
  ];

  const parsed = Utils.parseDictionaryResponse(payload);
  assert.deepEqual(parsed, {
    word: "grammar",
    phonetic: "/ˈɡɹæmə(ɹ)/",
    partOfSpeech: "noun",
    definition:
      "A system of rules and principles for speaking and writing a language.",
    example: "Good grammar makes writing clearer.",
  });

  assert.equal(Utils.parseDictionaryResponse([]), null);
  assert.equal(Utils.parseDictionaryResponse(null), null);
});

test("getEditableRoot filters disabled/readonly/password inputs and code editors", () => {
  const validTextarea = {
    nodeType: 1,
    tagName: "TEXTAREA",
    disabled: false,
    readOnly: false,
  };
  assert.equal(Utils.getEditableRoot(validTextarea), validTextarea);

  const passwordInput = {
    nodeType: 1,
    tagName: "INPUT",
    type: "password",
    disabled: false,
    readOnly: false,
    getAttribute: (k) => (k === "type" ? "password" : null),
  };
  assert.equal(Utils.getEditableRoot(passwordInput), null);

  const monacoChild = {
    nodeType: 1,
    tagName: "TEXTAREA",
    disabled: false,
    readOnly: false,
    matches: (sel) => sel.includes(".monaco-editor"),
  };
  assert.equal(Utils.getEditableRoot(monacoChild), null);

  // Url / custom text-like inputs are allowed; tel/date are excluded
  const urlInput = {
    nodeType: 1,
    tagName: "INPUT",
    type: "url",
    disabled: false,
    readOnly: false,
    getAttribute: (k) => (k === "type" ? "url" : null),
  };
  assert.equal(Utils.getEditableRoot(urlInput), urlInput);

  const dateInput = {
    nodeType: 1,
    tagName: "INPUT",
    type: "date",
    disabled: false,
    readOnly: false,
    getAttribute: (k) => (k === "type" ? "date" : null),
  };
  assert.equal(Utils.getEditableRoot(dateInput), null);

  // Shadow DOM traversal for contenteditable inside a ShadowRoot
  const shadowHost = {
    nodeType: 1,
    tagName: "DIV",
    matches: () => false,
    parentElement: null,
  };
  const shadowRoot = {
    host: shadowHost,
  };
  const shadowEditor = {
    nodeType: 1,
    tagName: "DIV",
    isContentEditable: true,
    parentElement: null,
    matches: () => false,
    getAttribute: (k) => (k === "contenteditable" ? "true" : null),
    getRootNode: () => shadowRoot,
  };
  assert.equal(Utils.getEditableRoot(shadowEditor), shadowEditor);

  // designMode iframe body
  const dmBody = { nodeType: 1, tagName: "BODY" };
  const dmChild = {
    nodeType: 1,
    tagName: "P",
    parentElement: dmBody,
    ownerDocument: { designMode: "on", body: dmBody },
  };
  assert.equal(Utils.getEditableRoot(dmChild), dmBody);
});

test("manifest.json is valid and all referenced files and icons exist on disk", () => {
  const manifestPath = path.join(ROOT_DIR, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, "RightGrammer");

  const pathsToCheck = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
  ];

  for (const cs of manifest.content_scripts) {
    pathsToCheck.push(...cs.js);
  }

  for (const relPath of pathsToCheck) {
    const absPath = path.join(ROOT_DIR, relPath);
    assert.ok(fs.existsSync(absPath), `Missing referenced file: ${relPath}`);
    assert.ok(fs.statSync(absPath).size > 0, `Empty file: ${relPath}`);
  }
});

test("reconcileMatchesWithNewText keeps unaffected highlights alive and shifts downstream offsets", () => {
  const oldText = "dis is a ttest\nwhy it so bllow";
  const newText = "dis is a ttest\nwhy it so blloww";
  const matches = [
    { id: "1", offset: 0, length: 3, flaggedText: "dis" },
    { id: "2", offset: 9, length: 5, flaggedText: "ttest" },
    { id: "3", offset: 25, length: 5, flaggedText: "bllow" },
  ];

  const reconciled = Utils.reconcileMatchesWithNewText(oldText, newText, matches);
  assert.equal(reconciled.length, 2);
  assert.equal(reconciled[0].flaggedText, "dis");
  assert.equal(reconciled[0].offset, 0);
  assert.equal(reconciled[1].flaggedText, "ttest");
  assert.equal(reconciled[1].offset, 9);

  // Typing at the start shifts downstream matches
  const shiftedDown = Utils.reconcileMatchesWithNewText(
    "hello ttest",
    "hi hello ttest",
    [{ id: "4", offset: 6, length: 5, flaggedText: "ttest" }]
  );
  assert.equal(shiftedDown.length, 1);
  assert.equal(shiftedDown[0].offset, 9);
});

test("shouldLookupDefinition skips acronyms, contractions, and single-char words", () => {
  assert.equal(Utils.shouldLookupDefinition("AI"), false);
  assert.equal(Utils.shouldLookupDefinition("API"), false);
  assert.equal(Utils.shouldLookupDefinition("don't"), false);
  assert.equal(Utils.shouldLookupDefinition("a"), false);
  assert.equal(Utils.shouldLookupDefinition("encyclopedia"), true);
  assert.equal(Utils.shouldLookupDefinition("test,"), true);
  assert.equal(Utils.shouldLookupDefinition("שלום"), true);
});

test("hasMeaningfulText ignores zero-width spaces and whitespace", () => {
  assert.equal(Utils.hasMeaningfulText(""), false);
  assert.equal(Utils.hasMeaningfulText("   \n\t "), false);
  assert.equal(Utils.hasMeaningfulText("\u200B\u200F\uFEFF "), false);
  assert.equal(Utils.hasMeaningfulText("\u200Bבדיקע"), true);
  assert.equal(Utils.hasMeaningfulText("hello"), true);
});

test("buildTextMap skips contenteditable=false and aria-hidden=true children", () => {
  const pill = {
    nodeType: 1,
    tagName: "SPAN",
    getAttribute: (k) => (k === "contenteditable" ? "false" : null),
    childNodes: [makeTextNode("@Mention")],
  };
  const hiddenBadge = {
    nodeType: 1,
    tagName: "SPAN",
    getAttribute: (k) => (k === "aria-hidden" ? "true" : null),
    childNodes: [makeTextNode("99")],
  };
  const root = makeElementNode("DIV", [
    makeTextNode("Hello "),
    pill,
    hiddenBadge,
    makeTextNode("world"),
  ]);
  const { text } = Utils.buildTextMap(root);
  assert.equal(text, "Hello world");
});

test("getEditableRoot recognizes Gmail g_editable and WhatsApp data-lexical-editor", () => {
  const gmailBox = {
    nodeType: 1,
    tagName: "DIV",
    getAttribute: (k) => (k === "g_editable" ? "true" : null),
  };
  assert.equal(Utils.getEditableRoot(gmailBox), gmailBox);

  const lexicalBox = {
    nodeType: 1,
    tagName: "DIV",
    getAttribute: (k) => (k === "data-lexical-editor" ? "true" : null),
  };
  assert.equal(Utils.getEditableRoot(lexicalBox), lexicalBox);
});
