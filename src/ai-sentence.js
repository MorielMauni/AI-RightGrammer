(function (root) {
  "use strict";

  const EDGE_PUNCT_RE =
    /^[\s.,!?;:()\[\]{}<>«»„"“”'‘’\-–—…]+|[\s.,!?;:()\[\]{}<>«»„"“”'‘’\-–—…]+$/g;

  function stripEdgePunctuation(word) {
    if (typeof word !== "string") return "";
    return word.replace(EDGE_PUNCT_RE, "");
  }

  function normalizeToken(word) {
    return stripEdgePunctuation(word).toLowerCase();
  }

  /**
   * Deterministically segment text into sentences while guaranteeing
   * text.slice(s.start, s.end) === s.text.
   */
  function splitIntoSentences(text) {
    if (typeof text !== "string" || !text.trim()) return [];

    const results = [];
    let segStart = 0;

    function pushSegment(rawStart, rawEnd) {
      let s = rawStart;
      let e = rawEnd;
      while (s < e && /\s/.test(text[s])) s++;
      while (e > s && /\s/.test(text[e - 1])) e--;
      if (e > s) {
        results.push({
          id: results.length,
          text: text.slice(s, e),
          start: s,
          end: e,
        });
      }
    }

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];

      // Split on newline breaks
      if (ch === "\n") {
        pushSegment(segStart, i);
        while (i + 1 < text.length && text[i + 1] === "\n") i++;
        segStart = i + 1;
        continue;
      }

      // Split on sentence-ending punctuation followed by whitespace
      if (ch === "." || ch === "!" || ch === "?") {
        const next = text[i + 1];
        if (!next || !/\s/.test(next)) continue;

        // Avoid splitting inside decimals (e.g. 3.14) or URLs (e.g. foo.com)
        const prev = i > 0 ? text[i - 1] : "";
        if (ch === "." && /\d/.test(prev) && /\d/.test(text[i + 1] || "")) {
          continue;
        }
        // Consume any repeated ?!.. punctuation
        let endPunct = i + 1;
        while (
          endPunct < text.length &&
          (text[endPunct] === "." ||
            text[endPunct] === "!" ||
            text[endPunct] === "?")
        ) {
          endPunct++;
        }
        if (endPunct < text.length && /\s/.test(text[endPunct])) {
          pushSegment(segStart, endPunct);
          i = endPunct - 1;
          segStart = endPunct;
        }
      }
    }

    if (segStart < text.length) {
      pushSegment(segStart, text.length);
    }

    return results;
  }

  const GEMINI_RESPONSE_SCHEMA = {
    type: "OBJECT",
    properties: {
      sentences: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            id: { type: "INTEGER" },
            corrected: { type: "STRING" },
            explanation: { type: "STRING" },
          },
          required: ["id", "corrected", "explanation"],
        },
      },
    },
    required: ["sentences"],
  };

  function buildGeminiPrompt(sentences, options = {}) {
    const language = options.language || "en-US";
    const isShortSearchInput = Boolean(options.isShortSearchInput);
    const personalDictionary = Array.isArray(options.personalDictionary)
      ? options.personalDictionary.slice(0, 60)
      : [];

    const dictLine =
      personalDictionary.length > 0
        ? `Personal dictionary words (never treat as typos): ${personalDictionary.join(", ")}.`
        : "";

    const punctuationRule = isShortSearchInput
      ? "The user is typing in a short single-line input/search box: fix capitalization, commas, apostrophes, and question marks ('?'), but do NOT force a trailing period ('.') onto short non-question phrases."
      : "Fix capitalization, commas, apostrophes, question marks ('?'), and ending periods ('.') appropriately for full sentences. Do NOT force a trailing period onto a standalone single-word line (e.g. 'enciclopedia' -> 'encyclopedia').";

    const systemInstruction = [
      "You are RightGrammer AI, a fast context-aware spelling, grammar, and punctuation assistant.",
      "Read each sentence holistically to infer what the user INTENDED to say, even when multiple words are garbled, missing a short helper word, or missing punctuation:",
      "- 'Hellu hoi are joi' -> 'Hello, how are you?'",
      "- 'why it so bllow to fis the sentence' -> 'Why is it so slow to fix the sentence?'",
      "- 'dis is a ttest of the usage of the grammar app' -> 'This is a test of the usage of the grammar app.'",
      "- 'שלומ מה שלומח היום' -> 'שלום, מה שלומך היום?'",
      "Rules:",
      "1. Keep the user's original language, wording, and casual/formal tone. Do NOT rewrite into stiff prose.",
      `2. ${punctuationRule}`,
      "3. Preserve @mentions, #hashtags, URLs, and code/identifiers.",
      `4. Preferred language: ${language}. If a sentence is clearly in Hebrew or another language, correct it in that same language.`,
      dictLine,
      "5. Return ONLY JSON: {\"sentences\":[{\"id\":0,\"corrected\":\"...\",\"explanation\":\"Concise 1-line summary of fixes\"}]}. If already correct, set corrected equal to the exact input.",
    ]
      .filter(Boolean)
      .join("\n");

    const userPayload = JSON.stringify({
      sentences: sentences.map((s) => ({ id: s.id, text: s.text })),
    });

    return { systemInstruction, userText: userPayload };
  }

  function parseGeminiJson(rawText) {
    if (typeof rawText !== "string" || !rawText.trim()) return null;
    let cleaned = rawText.trim();
    const fenceMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fenceMatch) {
      cleaned = fenceMatch[1].trim();
    }

    const firstBrace = cleaned.indexOf("{");
    const firstBracket = cleaned.indexOf("[");
    if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
      const lastBracket = cleaned.lastIndexOf("]");
      if (lastBracket > firstBracket) {
        cleaned = cleaned.slice(firstBracket, lastBracket + 1);
      }
    } else if (firstBrace !== -1) {
      const lastBrace = cleaned.lastIndexOf("}");
      if (lastBrace > firstBrace) {
        cleaned = cleaned.slice(firstBrace, lastBrace + 1);
      }
    }

    try {
      let parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed)) {
        parsed = { sentences: parsed };
      }
      if (!parsed || !Array.isArray(parsed.sentences)) return null;
      parsed.sentences = parsed.sentences
        .filter((s) => s && typeof s.corrected === "string")
        .map((s, idx) =>
          Object.assign({}, s, {
            id: s.id !== undefined && s.id !== null ? Number(s.id) : idx,
          })
        );
      return parsed;
    } catch {
      return null;
    }
  }

  function extractRecommendedModelFromError(errMsg) {
    if (typeof errMsg !== "string") return null;
    const match = errMsg.match(/use\s+models\/([a-zA-Z0-9._-]+)/i);
    return match ? match[1] : null;
  }

  function extractGeminiResponseText(apiData) {
    const parts = apiData?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return "";
    return parts
      .filter((p) => p && !p.thought && typeof p.text === "string")
      .map((p) => p.text)
      .join("");
  }

  function rankAvailableFlashModels(modelsList, excludedSet) {
    if (!Array.isArray(modelsList)) return [];
    const excluded = excludedSet instanceof Set ? excludedSet : new Set();
    const SPECIALIZED_RE = /(tts|image|audio|embedding|imagen|veo|live|aqa|robotics)/i;

    const candidates = [];
    for (let i = 0; i < modelsList.length; i++) {
      const m = modelsList[i];
      if (!m || typeof m.name !== "string") continue;
      const id = m.name.replace(/^models\//, "");
      if (excluded.has(id)) continue;
      if (!id.toLowerCase().includes("flash")) continue;
      if (SPECIALIZED_RE.test(id)) continue;
      if (
        !Array.isArray(m.supportedGenerationMethods) ||
        !m.supportedGenerationMethods.includes("generateContent")
      ) {
        continue;
      }

      const verMatch = id.match(/gemini-(\d+(?:\.\d+)?)/i);
      const version = verMatch ? parseFloat(verMatch[1]) : 0;
      const isLatest = id.toLowerCase().includes("latest") ? 1 : 0;
      const isLite = id.toLowerCase().includes("lite") ? 1 : 0;
      candidates.push({ id, version, isLatest, isLite });
    }

    candidates.sort((a, b) => {
      if (b.version !== a.version) return b.version - a.version;
      if (a.isLatest !== b.isLatest) return a.isLatest - b.isLatest;
      return a.isLite - b.isLite;
    });

    return candidates.map((c) => c.id);
  }

  function tokenizeWithOffsets(sentence) {
    const tokens = [];
    const re = /\S+/g;
    let m;
    while ((m = re.exec(sentence)) !== null) {
      tokens.push({
        token: m[0],
        norm: normalizeToken(m[0]),
        start: m.index,
        end: m.index + m[0].length,
      });
    }
    return tokens;
  }

  function levenshtein(a, b) {
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    const prev = new Array(n + 1);
    const curr = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      curr[0] = i;
      for (let j = 1; j <= n; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        curr[j] = Math.min(
          prev[j] + 1,
          curr[j - 1] + 1,
          prev[j - 1] + cost
        );
      }
      for (let j = 0; j <= n; j++) prev[j] = curr[j];
    }
    return prev[n];
  }

  function substitutionCost(origTok, corrTok) {
    if (origTok.token === corrTok.token) return 0;
    if (origTok.norm && origTok.norm === corrTok.norm) return 0.25;
    const a = origTok.norm || origTok.token.toLowerCase();
    const b = corrTok.norm || corrTok.token.toLowerCase();
    const maxLen = Math.max(a.length, b.length, 1);
    const ratio = levenshtein(a, b) / maxLen;
    return 0.35 + 0.45 * ratio;
  }

  function alignTokenSequences(origTokens, corrTokens) {
    const m = origTokens.length;
    const n = corrTokens.length;
    const GAP = 0.85;

    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    const bt = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    // 1 = diag, 2 = up (delete orig), 3 = left (insert corr)

    for (let i = 1; i <= m; i++) {
      dp[i][0] = i * GAP;
      bt[i][0] = 2;
    }
    for (let j = 1; j <= n; j++) {
      dp[0][j] = j * GAP;
      bt[0][j] = 3;
    }

    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const sub = dp[i - 1][j - 1] + substitutionCost(origTokens[i - 1], corrTokens[j - 1]);
        const del = dp[i - 1][j] + GAP;
        const ins = dp[i][j - 1] + GAP;
        if (sub <= del && sub <= ins) {
          dp[i][j] = sub;
          bt[i][j] = 1;
        } else if (del <= ins) {
          dp[i][j] = del;
          bt[i][j] = 2;
        } else {
          dp[i][j] = ins;
          bt[i][j] = 3;
        }
      }
    }

    const pairs = [];
    let i = m;
    let j = n;
    while (i > 0 || j > 0) {
      const step = bt[i][j];
      if (step === 1) {
        pairs.push({
          orig: origTokens[i - 1],
          corr: corrTokens[j - 1],
          exact: origTokens[i - 1].token === corrTokens[j - 1].token,
        });
        i--;
        j--;
      } else if (step === 2) {
        pairs.push({ orig: origTokens[i - 1], corr: null, exact: false });
        i--;
      } else {
        pairs.push({ orig: null, corr: corrTokens[j - 1], exact: false });
        j--;
      }
    }
    pairs.reverse();
    return pairs;
  }

  function findWordNoteReason(flaggedText, replacement, wordNotes, fallback) {
    if (Array.isArray(wordNotes)) {
      const normFlag = normalizeToken(flaggedText);
      const normRepl = normalizeToken(replacement);
      for (let i = 0; i < wordNotes.length; i++) {
        const note = wordNotes[i];
        if (!note || !note.reason) continue;
        if (
          note.wrong === flaggedText ||
          note.right === replacement ||
          (normFlag && normalizeToken(note.wrong) === normFlag) ||
          (normRepl && normalizeToken(note.right) === normRepl)
        ) {
          return String(note.reason).trim();
        }
      }
    }
    return fallback;
  }

  /**
   * Align originalSentence against correctedSentence and emit LanguageTool-compatible
   * word/phrase matches with exact character offsets and attached sentenceFix.
   */
  function alignSentenceDiff(
    originalSentence,
    sentenceOffset,
    correctedSentence,
    sentenceExplanation,
    wordNotes = []
  ) {
    if (
      typeof originalSentence !== "string" ||
      typeof correctedSentence !== "string"
    ) {
      return [];
    }

    const trimmedCorr = correctedSentence.trim();
    if (!trimmedCorr || trimmedCorr === originalSentence.trim()) {
      return [];
    }

    const origTokens = tokenizeWithOffsets(originalSentence);
    const corrTokens = tokenizeWithOffsets(trimmedCorr);
    if (origTokens.length === 0 || corrTokens.length === 0) {
      return [];
    }

    const sentenceFix = {
      offset: sentenceOffset,
      length: originalSentence.length,
      originalText: originalSentence,
      correctedText: trimmedCorr,
      explanation:
        (typeof sentenceExplanation === "string" && sentenceExplanation.trim()) ||
        "Updated based on full sentence meaning and punctuation.",
    };

    const aligned = alignTokenSequences(origTokens, corrTokens);

    // Group contiguous non-exact regions between exact-unchanged anchor tokens
    const groups = [];
    let idx = 0;
    while (idx < aligned.length) {
      if (aligned[idx].exact) {
        groups.push({ exact: true, item: aligned[idx] });
        idx++;
      } else {
        const origSlice = [];
        const corrSlice = [];
        while (idx < aligned.length && !aligned[idx].exact) {
          if (aligned[idx].orig) origSlice.push(aligned[idx].orig);
          if (aligned[idx].corr) corrSlice.push(aligned[idx].corr);
          idx++;
        }
        groups.push({ exact: false, origSlice, corrSlice });
      }
    }

    // Merge pure insertions (origSlice empty) or pure deletions (corrSlice empty)
    // with an adjacent anchor so every emitted match has a non-empty span and replacement.
    const mergedGroups = [];
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      if (!grp.exact && grp.origSlice.length === 0) {
        const prev = mergedGroups[mergedGroups.length - 1];
        if (prev && prev.exact) {
          mergedGroups[mergedGroups.length - 1] = {
            exact: false,
            origSlice: [prev.item.orig],
            corrSlice: [prev.item.corr, ...grp.corrSlice],
          };
          continue;
        }
        if (g + 1 < groups.length && groups[g + 1].exact) {
          const next = groups[g + 1];
          groups[g + 1] = {
            exact: false,
            origSlice: [next.item.orig],
            corrSlice: [...grp.corrSlice, next.item.corr],
          };
          continue;
        }
      }

      if (!grp.exact && grp.corrSlice.length === 0) {
        const prev = mergedGroups[mergedGroups.length - 1];
        if (prev && prev.exact) {
          mergedGroups[mergedGroups.length - 1] = {
            exact: false,
            origSlice: [prev.item.orig, ...grp.origSlice],
            corrSlice: [prev.item.corr],
          };
          continue;
        }
        if (g + 1 < groups.length && groups[g + 1].exact) {
          const next = groups[g + 1];
          groups[g + 1] = {
            exact: false,
            origSlice: [...grp.origSlice, next.item.orig],
            corrSlice: [next.item.corr],
          };
          continue;
        }
      }

      mergedGroups.push(grp);
    }

    const matches = [];
    for (let g = 0; g < mergedGroups.length; g++) {
      const grp = mergedGroups[g];
      if (grp.exact) continue;

      const { origSlice, corrSlice } = grp;
      if (origSlice.length === 0 || corrSlice.length === 0) continue;

      if (origSlice.length === corrSlice.length) {
        // 1-to-1 individual word highlights
        for (let k = 0; k < origSlice.length; k++) {
          const o = origSlice[k];
          const c = corrSlice[k];
          if (o.token === c.token) continue;
          const isPunctOrCapOnly = o.norm && o.norm === c.norm;
          matches.push({
            offset: sentenceOffset + o.start,
            length: o.end - o.start,
            message: findWordNoteReason(
              o.token,
              c.token,
              wordNotes,
              sentenceFix.explanation
            ),
            shortMessage: isPunctOrCapOnly ? "AI Punctuation" : "AI Context",
            replacements: [{ value: c.token }],
            rule: {
              id: isPunctOrCapOnly ? "AI_PUNCTUATION" : "AI_CONTEXT",
              issueType: isPunctOrCapOnly ? "grammar" : "misspelling",
              category: {
                id: isPunctOrCapOnly ? "PUNCTUATION" : "AI_CONTEXT",
                name: isPunctOrCapOnly ? "AI Punctuation" : "AI Context",
              },
            },
            sentenceFix,
          });
        }
      } else {
        // Phrase / split / merge change
        const start = origSlice[0].start;
        const end = origSlice[origSlice.length - 1].end;
        const flaggedPhrase = originalSentence.slice(start, end);
        const replacementPhrase = corrSlice.map((t) => t.token).join(" ");
        if (flaggedPhrase === replacementPhrase) continue;
        matches.push({
          offset: sentenceOffset + start,
          length: end - start,
          message: findWordNoteReason(
            flaggedPhrase,
            replacementPhrase,
            wordNotes,
            sentenceFix.explanation
          ),
          shortMessage: "AI Context",
          replacements: [{ value: replacementPhrase }],
          rule: {
            id: "AI_CONTEXT",
            issueType: "grammar",
            category: { id: "AI_CONTEXT", name: "AI Context" },
          },
          sentenceFix,
        });
      }
    }

    return matches;
  }

  const exported = {
    GEMINI_RESPONSE_SCHEMA,
    stripEdgePunctuation,
    splitIntoSentences,
    buildGeminiPrompt,
    parseGeminiJson,
    extractRecommendedModelFromError,
    extractGeminiResponseText,
    rankAvailableFlashModels,
    alignSentenceDiff,
  };

  root.RightGrammerAI = exported;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
