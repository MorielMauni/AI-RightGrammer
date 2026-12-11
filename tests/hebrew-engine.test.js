"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const Hebrew = require("../src/hebrew-engine.js");

const ROOT_DIR = path.resolve(__dirname, "..");

let checker = null;

test("load bundled he_IL.aff and he_IL.dic.gz dictionary", () => {
  const affText = fs.readFileSync(
    path.join(ROOT_DIR, "data/he_IL.aff"),
    "utf8"
  );
  const dicGz = fs.readFileSync(path.join(ROOT_DIR, "data/he_IL.dic.gz"));
  const dicText = zlib.gunzipSync(dicGz).toString("utf8");

  const t0 = Date.now();
  checker = Hebrew.createHebrewChecker(affText, dicText);
  const elapsed = Date.now() - t0;

  assert.ok(checker, "Checker should initialize");
  assert.ok(elapsed < 5000, `Dictionary load took too long: ${elapsed}ms`);
});

test("Hebrew spellchecker accepts valid bare and prefixed words", () => {
  const validWords = [
    "שלום",
    "מחשב",
    "ובמחשב",
    "שהלכתי",
    "כשהילדים",
    'א"י',
    "בישראל",
    "לכתוב",
    "שָׁלוֹם", // with niqqud
  ];

  for (const w of validWords) {
    assert.equal(checker.isValidWord(w), true, `Expected valid word: ${w}`);
  }

  assert.equal(checker.findBaseStem("ובמחשב"), "מחשב");
});

test("Hebrew spellchecker flags typos and suggests accurate corrections", () => {
  const res1 = checker.suggest("שלומ");
  assert.ok(
    res1.suggestions.includes("שלום"),
    `Expected שלום in suggestions for שלומ, got: ${res1.suggestions}`
  );

  const res2 = checker.suggest("מחשפ");
  assert.ok(
    res2.suggestions.includes("מחשב"),
    `Expected מחשב in suggestions for מחשפ, got: ${res2.suggestions}`
  );

  const res3 = checker.suggest("דוגמא");
  assert.ok(
    res3.suggestions.includes("דוגמה"),
    `Expected דוגמה in suggestions for דוגמא, got: ${res3.suggestions}`
  );
});

test("Hebrew checkText catches grammar rules and skips @mentions, #hashtags, and English words", () => {
  const text =
    "שלומ @דנידן #פיתוח אני יבוא מחר לבדוק שתי ילדים בגלל שהוא עובד. Hello world!";
  const t0 = Date.now();
  const matches = checker.checkText(text);
  const elapsed = Date.now() - t0;

  assert.ok(elapsed < 1000, `checkText took too long: ${elapsed}ms`);

  const flagged = matches.map((m) =>
    text.slice(m.offset, m.offset + m.length)
  );

  assert.ok(flagged.includes("שלומ"), "Should flag typo שלומ");
  assert.ok(flagged.includes("יבוא"), "Should flag אית״ן error אני יבוא");
  assert.ok(flagged.includes("שתי"), "Should flag שתי ילדים");
  assert.ok(flagged.includes("בגלל שהוא"), "Should flag בגלל שהוא");

  // Should NOT flag @mention, #hashtag, or English words
  assert.ok(!flagged.includes("דנידן"), "Should skip @mention");
  assert.ok(!flagged.includes("פיתוח"), "Should skip #hashtag");
  assert.ok(!flagged.includes("Hello"), "Should not flag English");

  const eitanMatch = matches.find(
    (m) => text.slice(m.offset, m.offset + m.length) === "יבוא"
  );
  assert.equal(eitanMatch.replacements[0].value, "אבוא");

  const numMatch = matches.find(
    (m) => text.slice(m.offset, m.offset + m.length) === "שתי"
  );
  assert.equal(numMatch.replacements[0].value, "שני");
});

test("Hebrew checkGrammarRules catches במידה ו and duplicate consecutive words", () => {
  const text = "במידה ויש בעיה, נבדוק את זה זה שוב.";
  const matches = checker.checkGrammarRules(text);
  const flagged = matches.map((m) =>
    text.slice(m.offset, m.offset + m.length)
  );
  assert.ok(flagged.includes("במידה ויש"));
  assert.ok(flagged.includes("זה זה"));
});

test("parseHebrewWiktionaryWikitext extracts POS and clean definition", () => {
  const sampleWikitext = `
== עברית ==
=== שם עצם ===
# מכשיר [[אלקטרוני]] לעיבוד '''מידע''' וביצוע {{שפה|תכנות}} חישובים.
#: קניתי מחשב חדש.
`;
  const parsed = Hebrew.parseHebrewWiktionaryWikitext("מחשב", sampleWikitext);
  assert.deepEqual(parsed, {
    word: "מחשב",
    phonetic: "",
    partOfSpeech: "שם עצם",
    definition: "מכשיר אלקטרוני לעיבוד מידע וביצוע חישובים.",
    example: "",
  });

  assert.equal(Hebrew.parseHebrewWiktionaryWikitext("מחשב", ""), null);
});
