"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const AI = require("../src/ai-sentence.js");
const Utils = require("../src/text-utils.js");

test("splitIntoSentences preserves exact slice offsets across English, Hebrew, and newlines", () => {
  const text =
    "  Hellu hoi are joi?   I am fine.\n\nשלומ מה שלומח היום!  Pi is 3.14 here. ";
  const sentences = AI.splitIntoSentences(text);

  assert.equal(sentences.length, 4);
  for (const s of sentences) {
    assert.equal(text.slice(s.start, s.end), s.text);
  }
  assert.equal(sentences[0].text, "Hellu hoi are joi?");
  assert.equal(sentences[1].text, "I am fine.");
  assert.equal(sentences[2].text, "שלומ מה שלומח היום!");
  assert.equal(sentences[3].text, "Pi is 3.14 here.");
});

test("alignSentenceDiff maps 'Hellu hoi are joi' -> 'Hello, how are you?' to individual word fixes + sentenceFix", () => {
  const orig = "Hellu hoi are joi";
  const corr = "Hello, how are you?";
  const matches = AI.alignSentenceDiff(
    orig,
    0,
    corr,
    "Fixed intended greeting words and added comma and question mark.",
    [
      { wrong: "Hellu", right: "Hello,", reason: "Intended greeting 'Hello' with comma." },
      { wrong: "hoi", right: "how", reason: "From sentence context, 'hoi' means 'how'." },
      { wrong: "joi", right: "you?", reason: "Intended 'you' ending with '?'." },
    ]
  );

  assert.equal(matches.length, 3);

  assert.equal(orig.slice(matches[0].offset, matches[0].offset + matches[0].length), "Hellu");
  assert.equal(matches[0].replacements[0].value, "Hello,");
  assert.equal(matches[0].message, "Intended greeting 'Hello' with comma.");

  assert.equal(orig.slice(matches[1].offset, matches[1].offset + matches[1].length), "hoi");
  assert.equal(matches[1].replacements[0].value, "how");
  assert.equal(matches[1].message, "From sentence context, 'hoi' means 'how'.");

  assert.equal(orig.slice(matches[2].offset, matches[2].offset + matches[2].length), "joi");
  assert.equal(matches[2].replacements[0].value, "you?");
  assert.equal(matches[2].message, "Intended 'you' ending with '?'.");

  assert.deepEqual(matches[0].sentenceFix, {
    offset: 0,
    length: orig.length,
    originalText: orig,
    correctedText: corr,
    explanation: "Fixed intended greeting words and added comma and question mark.",
  });
});

test("alignSentenceDiff handles punctuation-only fixes, insertions, splits, merges, and Hebrew", () => {
  // Punctuation-only
  const pMatches = AI.alignSentenceDiff("Hello how are you", 0, "Hello, how are you?", "Added punctuation.");
  assert.equal(pMatches.length, 2);
  assert.equal(pMatches[0].replacements[0].value, "Hello,");
  assert.equal(pMatches[1].replacements[0].value, "you?");

  // Word insertion ("I going home" -> "I am going home")
  const insMatches = AI.alignSentenceDiff("I going home", 10, "I am going home", "Added missing verb.");
  assert.equal(insMatches.length, 1);
  assert.equal(insMatches[0].offset, 10);
  assert.equal(insMatches[0].length, 1);
  assert.equal(insMatches[0].replacements[0].value, "I am");

  // Word split ("Thankyou friend" -> "Thank you friend")
  const splitMatches = AI.alignSentenceDiff("Thankyou friend", 0, "Thank you friend", "Split compound.");
  assert.equal(splitMatches.length, 1);
  assert.equal(splitMatches[0].replacements[0].value, "Thank you");

  // Word merge ("every body won" -> "Everybody won")
  const mergeMatches = AI.alignSentenceDiff("every body won", 0, "Everybody won", "Merged word.");
  assert.equal(mergeMatches.length, 1);
  assert.equal(mergeMatches[0].replacements[0].value, "Everybody");

  // Hebrew context + punctuation
  const heOrig = "שלומ מה שלומח היום";
  const heCorr = "שלום, מה שלומך היום?";
  const heMatches = AI.alignSentenceDiff(heOrig, 0, heCorr, "תיקון כתיב ופיסוק לפי הקשר המשפט.");
  assert.equal(heMatches.length, 3);
  assert.equal(heMatches[0].replacements[0].value, "שלום,");
  assert.equal(heMatches[1].replacements[0].value, "שלומך");
  assert.equal(heMatches[2].replacements[0].value, "היום?");
});

test("stripEdgePunctuation strips commas and question marks while keeping internal apostrophes", () => {
  assert.equal(Utils.stripEdgePunctuation("Hello,"), "Hello");
  assert.equal(Utils.stripEdgePunctuation("you?"), "you");
  assert.equal(Utils.stripEdgePunctuation("don't"), "don't");
  assert.equal(Utils.stripEdgePunctuation("שלום,"), "שלום");
});

test("shiftMatchesAfterEdit updates enclosing sentenceFix cleanly after single-word replacement", () => {
  const orig = "Hellu hoi are joi";
  const raw = AI.alignSentenceDiff(orig, 0, "Hello, how are you?", "Fixed sentence.");
  const normalized = Utils.normalizeMatches(raw, orig, new Set(), new Set());

  // Replace "Hellu" (offset 0, len 5) with "Hello," (len 6)
  const shifted = Utils.shiftMatchesAfterEdit(normalized, 0, 5, 6, "Hello,");
  assert.equal(shifted.length, 2);
  assert.equal(shifted[0].offset, 7); // "hoi" shifted +1
  assert.equal(shifted[0].sentenceFix.originalText, "Hello, hoi are joi");
  assert.equal(shifted[0].sentenceFix.length, 18);
  assert.equal(shifted[0].sentenceFix.correctedText, "Hello, how are you?");
});

test("parseGeminiJson handles raw JSON, top-level arrays, string IDs, and markdown fenced JSON safely", () => {
  const fenced = '```json\n{"sentences":[{"id":0,"corrected":"Hello, how are you?"}]}\n```';
  const parsed = AI.parseGeminiJson(fenced);
  assert.equal(parsed.sentences[0].corrected, "Hello, how are you?");
  assert.equal(AI.parseGeminiJson("not json"), null);

  const topArray = '[{"id":"0","corrected":"Why is it so slow?","explanation":"Fixed wording."}]';
  const parsedArr = AI.parseGeminiJson(topArray);
  assert.equal(parsedArr.sentences.length, 1);
  assert.equal(parsedArr.sentences[0].id, 0);
  assert.equal(parsedArr.sentences[0].corrected, "Why is it so slow?");
});

test("extractRecommendedModelFromError parses replacement model hint from API error", () => {
  const msg =
    "This model models/gemini-2.0-flash is no longer available. Please update your code to use models/gemini-3.8-flash for the latest features and improvements.";
  assert.equal(AI.extractRecommendedModelFromError(msg), "gemini-3.8-flash");
  assert.equal(AI.extractRecommendedModelFromError("Invalid API key"), null);
});

test("rankAvailableFlashModels prefers newest text Flash model and excludes specialized/tried ones", () => {
  const models = [
    { name: "models/gemini-2.0-flash", supportedGenerationMethods: ["generateContent"] },
    { name: "models/gemini-3.8-flash-lite-tts", supportedGenerationMethods: ["generateContent"] },
    { name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] },
    { name: "models/gemini-3.8-flash-lite", supportedGenerationMethods: ["generateContent"] },
    { name: "models/gemini-3.5-pro", supportedGenerationMethods: ["generateContent"] },
  ];
  const ranked = AI.rankAvailableFlashModels(models, new Set(["gemini-2.0-flash"]));
  assert.deepEqual(ranked, ["gemini-3.8-flash", "gemini-3.8-flash-lite"]);
});

test("extractGeminiResponseText ignores thought parts and joins text parts", () => {
  const apiData = {
    candidates: [
      {
        content: {
          parts: [
            { thought: true, text: "thinking about grammar..." },
            { text: '{"sentences":[{"id":0,"corrected":"Hello, how are you?"}]}' },
          ],
        },
      },
    ],
  };
  assert.equal(
    AI.extractGeminiResponseText(apiData),
    '{"sentences":[{"id":0,"corrected":"Hello, how are you?"}]}'
  );
});
