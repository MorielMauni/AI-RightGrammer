/* global chrome, importScripts, DecompressionStream, Response */
importScripts("text-utils.js", "hebrew-engine.js", "ai-sentence.js");

const LANGUAGETOOL_URL = "https://api.languagetool.org/v2/check";
const DICTIONARY_URL = "https://api.dictionaryapi.dev/api/v2/entries/en/";
const HEBREW_WIKTIONARY_URL = "https://he.wiktionary.org/w/api.php";
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const PREFERRED_GEMINI_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.8-flash-lite",
  "gemini-flash-latest",
];

const MAX_CHECK_LENGTH = 15000;
const GRAMMAR_CACHE_LIMIT = 100;
const AI_SENTENCE_CACHE_LIMIT = 300;
const DICT_CACHE_LIMIT = 300;
const SINGLE_WORD_RE = /^[a-zA-Z][a-zA-Z'-]{0,38}$/;
const HEBREW_WORD_RE = /^[\u05D0-\u05EA][\u05D0-\u05EA"'\u05F3\u05F4-]{0,30}$/;
const HAS_HEBREW_RE = /[\u0590-\u05FF]/;
const HAS_NON_HEBREW_LETTERS_RE = /[A-Za-z\u00C0-\u024F\u0400-\u04FF]/;

const grammarCache = new Map();
const aiSentenceCache = new Map();
const dictCache = new Map();

let hebrewCheckerPromise = null;
let discoveredFlashModel = null;

async function getHebrewChecker() {
  if (!hebrewCheckerPromise) {
    hebrewCheckerPromise = (async () => {
      const [affRes, dicGzRes] = await Promise.all([
        fetch(chrome.runtime.getURL("data/he_IL.aff")),
        fetch(chrome.runtime.getURL("data/he_IL.dic.gz")),
      ]);
      const affText = await affRes.text();
      const decompressedStream = dicGzRes.body.pipeThrough(
        new DecompressionStream("gzip")
      );
      const dicText = await new Response(decompressedStream).text();
      return self.RightGrammerHebrew.createHebrewChecker(affText, dicText);
    })().catch((err) => {
      hebrewCheckerPromise = null;
      throw err;
    });
  }
  return hebrewCheckerPromise;
}

function setLruCache(cache, key, value, limit) {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= limit) {
    const oldestKey = cache.keys().next().value;
    cache.delete(oldestKey);
  }
  cache.set(key, value);
}

function getLruCache(cache, key) {
  if (!cache.has(key)) return undefined;
  const val = cache.get(key);
  cache.delete(key);
  cache.set(key, val);
  return val;
}

function truncateAtWordBoundary(text, maxLen) {
  if (text.length <= maxLen) return text;
  const slice = text.slice(0, maxLen);
  const lastSpace = slice.search(/\s+\S*$/);
  return lastSpace > 0 ? slice.slice(0, lastSpace) : slice;
}

async function injectIntoTab(tabId) {
  if (!tabId || !chrome.scripting) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ["src/text-utils.js", "src/content.js"],
    });
  } catch {
    // Ignore restricted chrome://, edge://, or Chrome Web Store pages
  }
}

async function injectIntoAllOpenTabs() {
  if (!chrome.tabs || !chrome.scripting) return;
  try {
    const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
    for (let i = 0; i < tabs.length; i++) {
      if (tabs[i] && tabs[i].id) {
        injectIntoTab(tabs[i].id);
      }
    }
  } catch {
    // Ignore query failures
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const defaults = {
    enabled: true,
    language: "auto",
    aiEnabled: true,
    geminiApiKey: "",
    disabledDomains: [],
    personalDictionary: [],
  };
  const existing = await chrome.storage.local.get(Object.keys(defaults));
  const toSet = {};
  for (const [k, v] of Object.entries(defaults)) {
    if (existing[k] === undefined) {
      toSet[k] = v;
    }
  }
  if (Object.keys(toSet).length > 0) {
    await chrome.storage.local.set(toSet);
  }
  injectIntoAllOpenTabs();
});

chrome.runtime.onStartup.addListener(() => {
  injectIntoAllOpenTabs();
});

async function discoverRankedFlashModels(apiKey, excludedSet) {
  const res = await fetch(`${GEMINI_API_BASE}/models`, {
    headers: { "x-goog-api-key": apiKey },
  });
  if (!res.ok) return [];
  const data = await res.json();
  return self.RightGrammerAI.rankAvailableFlashModels(
    data.models,
    excludedSet
  );
}

function isModelUnavailableError(status, errMsg) {
  if (status === 404 || status === 410) return true;
  if (typeof errMsg !== "string") return false;
  return /no longer available|not found|deprecated|not supported|update your code to use/i.test(
    errMsg
  );
}

const GEMINI_TIMEOUT_MS = 6000;

function buildGeminiPayload(model, systemInstruction, userText, options = {}) {
  const generationConfig = {
    temperature: 0.1,
    responseMimeType: "application/json",
    maxOutputTokens: 1024,
  };

  if (options.useSchema && self.RightGrammerAI.GEMINI_RESPONSE_SCHEMA) {
    generationConfig.responseSchema = self.RightGrammerAI.GEMINI_RESPONSE_SCHEMA;
  }

  if (/^gemini-3/i.test(model) && options.useThinkingConfig !== false) {
    generationConfig.thinkingConfig = { thinkingLevel: "LOW" };
  }

  return {
    system_instruction: { parts: [{ text: systemInstruction }] },
    contents: [{ role: "user", parts: [{ text: userText }] }],
    generationConfig,
  };
}

async function tryGeminiModel(model, apiKey, systemInstruction, userText, options = {}) {
  const attemptFetch = async (payload) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
    try {
      const res = await fetch(
        `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        }
      );

      if (res.ok) {
        const data = await res.json();
        const text = self.RightGrammerAI.extractGeminiResponseText(data);
        return { ok: true, model, text };
      }

      const errBody = await res.json().catch(() => null);
      const errMsg = errBody?.error?.message || `HTTP ${res.status}`;
      return { ok: false, status: res.status, error: errMsg };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        error: err?.name === "AbortError" ? "Gemini request timed out" : err?.message || "Network error",
      };
    } finally {
      clearTimeout(timer);
    }
  };

  const payload = buildGeminiPayload(model, systemInstruction, userText, options);
  const first = await attemptFetch(payload);
  if (first.ok) return first;

  // Retry once with basic generationConfig if model rejected thinkingConfig or responseSchema
  if (
    first.status === 400 &&
    (options.useSchema || options.useThinkingConfig !== false) &&
    !/API_KEY_INVALID|API key not valid/i.test(first.error || "")
  ) {
    const basicPayload = buildGeminiPayload(model, systemInstruction, userText, {
      useSchema: false,
      useThinkingConfig: false,
    });
    return attemptFetch(basicPayload);
  }

  return first;
}

async function callGeminiGenerateContent(apiKey, systemInstruction, userText, options = {}) {
  const queue = discoveredFlashModel
    ? [
        discoveredFlashModel,
        ...PREFERRED_GEMINI_MODELS.filter((m) => m !== discoveredFlashModel),
      ]
    : [...PREFERRED_GEMINI_MODELS];

  const triedModels = new Set();
  let lastError = { ok: false, status: 500, error: "Gemini API unavailable" };

  while (queue.length > 0) {
    const model = queue.shift();
    if (!model || triedModels.has(model)) continue;
    triedModels.add(model);

    const attempt = await tryGeminiModel(
      model,
      apiKey,
      systemInstruction,
      userText,
      options
    );
    if (attempt.ok) {
      discoveredFlashModel = model;
      return attempt;
    }

    lastError = attempt;
    if (!isModelUnavailableError(attempt.status, attempt.error)) {
      return lastError;
    }

    const hinted = self.RightGrammerAI.extractRecommendedModelFromError(
      attempt.error
    );
    if (hinted && !triedModels.has(hinted) && !queue.includes(hinted)) {
      queue.unshift(hinted);
    }
  }

  const discoveredList = await discoverRankedFlashModels(
    apiKey,
    triedModels
  ).catch(() => []);
  const topCandidates = discoveredList.slice(0, 3);
  for (let i = 0; i < topCandidates.length; i++) {
    const candidate = topCandidates[i];
    if (triedModels.has(candidate)) continue;
    triedModels.add(candidate);
    const attempt = await tryGeminiModel(
      candidate,
      apiKey,
      systemInstruction,
      userText,
      options
    );
    if (attempt.ok) {
      discoveredFlashModel = candidate;
      return attempt;
    }
    lastError = attempt;
    if (!isModelUnavailableError(attempt.status, attempt.error)) {
      return lastError;
    }
  }

  return lastError;
}

function shiftCachedSentenceMatches(relativeMatches, sentenceStart) {
  if (!Array.isArray(relativeMatches) || relativeMatches.length === 0) {
    return [];
  }
  return relativeMatches.map((m) =>
    Object.assign({}, m, {
      offset: m.offset + sentenceStart,
      sentenceFix: m.sentenceFix
        ? Object.assign({}, m.sentenceFix, {
            offset: m.sentenceFix.offset + sentenceStart,
          })
        : null,
    })
  );
}

async function checkWithAiSentences(text, language, isShortSearchInput) {
  const settings = await chrome.storage.local.get([
    "aiEnabled",
    "geminiApiKey",
    "personalDictionary",
  ]);
  const aiEnabled =
    typeof settings.aiEnabled === "boolean" ? settings.aiEnabled : true;
  const apiKey = String(settings.geminiApiKey || "").trim();

  if (!aiEnabled || !apiKey) {
    return null;
  }

  const sentences = self.RightGrammerAI.splitIntoSentences(text);
  if (sentences.length === 0) {
    return { ok: true, matches: [], mode: "ai" };
  }

  const uncached = [];
  const matchesBySentenceId = new Map();
  const shortFlag = isShortSearchInput ? "1" : "0";

  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i];
    const cacheKey = `${language}::${shortFlag}::${s.text}`;
    const cached = getLruCache(aiSentenceCache, cacheKey);
    if (cached !== undefined) {
      matchesBySentenceId.set(
        s.id,
        shiftCachedSentenceMatches(cached, s.start)
      );
    } else {
      uncached.push(s);
    }
  }

  if (uncached.length > 0) {
    const { systemInstruction, userText } =
      self.RightGrammerAI.buildGeminiPrompt(uncached, {
        language,
        isShortSearchInput,
        personalDictionary: Array.isArray(settings.personalDictionary)
          ? settings.personalDictionary
          : [],
      });

    const gemRes = await callGeminiGenerateContent(
      apiKey,
      systemInstruction,
      userText,
      { useSchema: true }
    );
    if (!gemRes.ok) {
      chrome.storage.local.set({
        aiLastStatus: { ok: false, error: gemRes.error || "Gemini error" },
      });
      return null;
    }

    const parsed = self.RightGrammerAI.parseGeminiJson(gemRes.text);
    if (!parsed) {
      return null;
    }

    chrome.storage.local.set({
      aiLastStatus: { ok: true, model: gemRes.model, error: "" },
    });

    const returnedMap = new Map();
    for (const item of parsed.sentences) {
      if (item && typeof item.id === "number") {
        returnedMap.set(item.id, item);
      }
    }

    for (let i = 0; i < uncached.length; i++) {
      const s = uncached[i];
      const item =
        returnedMap.get(s.id) ||
        (uncached.length === 1 && parsed.sentences.length === 1
          ? parsed.sentences[0]
          : null);
      let relMatches = [];
      if (item && typeof item.corrected === "string") {
        relMatches = self.RightGrammerAI.alignSentenceDiff(
          s.text,
          0,
          item.corrected,
          item.explanation,
          item.wordNotes
        );
      }
      const cacheKey = `${language}::${shortFlag}::${s.text}`;
      setLruCache(
        aiSentenceCache,
        cacheKey,
        relMatches,
        AI_SENTENCE_CACHE_LIMIT
      );
      matchesBySentenceId.set(
        s.id,
        shiftCachedSentenceMatches(relMatches, s.start)
      );
    }
  }

  const allMatches = [];
  for (let i = 0; i < sentences.length; i++) {
    const list = matchesBySentenceId.get(sentences[i].id);
    if (list && list.length > 0) {
      allMatches.push(...list);
    }
  }

  // Supplement AI mode with local Hspell for any uncovered Hebrew typos (e.g. pure gibberish)
  if (HAS_HEBREW_RE.test(text)) {
    try {
      const checker = await getHebrewChecker();
      const heMatches = checker.checkText(text);
      for (let i = 0; i < heMatches.length; i++) {
        const hm = heMatches[i];
        const hmEnd = hm.offset + hm.length;
        const overlapsAi = allMatches.some(
          (am) => hmEnd > am.offset && hm.offset < am.offset + am.length
        );
        if (!overlapsAi) {
          allMatches.push(hm);
        }
      }
    } catch {
      // Ignore dictionary load errors if any
    }
  }

  return { ok: true, matches: allMatches, mode: "ai" };
}

async function fetchLanguageTool(text, language) {
  const body = new URLSearchParams({
    text,
    language,
  }).toString();

  const response = await fetch(LANGUAGETOOL_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body,
  });

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error:
        response.status === 429
          ? "Rate limit reached, pausing briefly"
          : "Grammar service unavailable",
    };
  }

  const data = await response.json();
  return {
    ok: true,
    matches: Array.isArray(data.matches) ? data.matches : [],
    detectedLanguage: data.language?.detectedLanguage?.code || null,
  };
}

async function handleCheckGrammar(payload) {
  const rawText = typeof payload?.text === "string" ? payload.text : "";
  if (!rawText.trim()) {
    return { ok: true, matches: [] };
  }

  const language =
    typeof payload?.language === "string" && payload.language.trim()
      ? payload.language.trim()
      : "en-US";
  const isShortSearchInput = Boolean(payload?.isShortSearchInput);
  const text = truncateAtWordBoundary(rawText, MAX_CHECK_LENGTH);

  try {
    const aiResult = await checkWithAiSentences(
      text,
      language,
      isShortSearchInput
    ).catch(() => null);
    if (aiResult && aiResult.ok) {
      return aiResult;
    }

    const cacheKey = `${language}::${text}`;
    const cached = getLruCache(grammarCache, cacheKey);
    if (cached) {
      return { ok: true, ...cached };
    }

    const hasHebrew = HAS_HEBREW_RE.test(text);

    if (language === "he") {
      const checker = await getHebrewChecker();
      const result = {
        matches: checker.checkText(text),
        detectedLanguage: "he",
      };
      setLruCache(grammarCache, cacheKey, result, GRAMMAR_CACHE_LIMIT);
      return { ok: true, ...result };
    }

    // Always check Hebrew script regardless of selected language (even if en-US is selected)
    if (hasHebrew) {
      const hasOtherLetters = HAS_NON_HEBREW_LETTERS_RE.test(text);
      const checkerPromise = getHebrewChecker().then((c) => c.checkText(text));

      if (!hasOtherLetters) {
        const result = {
          matches: await checkerPromise,
          detectedLanguage: "he",
        };
        setLruCache(grammarCache, cacheKey, result, GRAMMAR_CACHE_LIMIT);
        return { ok: true, ...result };
      }

      // Mask Hebrew characters with spaces (preserving exact UTF-16 offsets) for LanguageTool
      const maskedText = text.replace(/[\u0590-\u05FF]/g, " ");
      const [heMatches, ltRes] = await Promise.all([
        checkerPromise,
        fetchLanguageTool(maskedText, language).catch(() => ({
          ok: false,
          matches: [],
        })),
      ]);

      const result = {
        matches: [
          ...heMatches,
          ...(ltRes.ok && Array.isArray(ltRes.matches) ? ltRes.matches : []),
        ],
        detectedLanguage: ltRes.detectedLanguage || "he",
      };
      setLruCache(grammarCache, cacheKey, result, GRAMMAR_CACHE_LIMIT);
      return { ok: true, ...result };
    }

    const ltRes = await fetchLanguageTool(text, language);
    if (!ltRes.ok) {
      return ltRes;
    }

    const result = {
      matches: ltRes.matches,
      detectedLanguage: ltRes.detectedLanguage,
    };
    setLruCache(grammarCache, cacheKey, result, GRAMMAR_CACHE_LIMIT);
    return { ok: true, ...result };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || "Network error while checking grammar",
    };
  }
}

async function handleTestGeminiKey(payload) {
  const apiKey = String(payload?.apiKey || "").trim();
  if (!apiKey) {
    return { ok: false, error: "Please enter a Gemini API key first." };
  }

  try {
    const res = await callGeminiGenerateContent(
      apiKey,
      'Return JSON: {"ok":true}',
      "ping",
      { useSchema: false }
    );
    if (res.ok) {
      await chrome.storage.local.set({
        geminiApiKey: apiKey,
        aiLastStatus: { ok: true, model: res.model, error: "" },
      });
      return { ok: true, model: res.model };
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      await chrome.storage.local.set({
        aiLastStatus: { ok: false, error: "Invalid or unauthorized API key." },
      });
      return {
        ok: false,
        status: res.status,
        error: "Invalid or unauthorized API key.",
      };
    }
    if (res.status === 429) {
      await chrome.storage.local.set({
        aiLastStatus: {
          ok: false,
          error: "Rate limit reached — key looks valid, try again shortly.",
        },
      });
      return {
        ok: false,
        status: 429,
        error: "Rate limit reached — key looks valid, try again shortly.",
      };
    }
    await chrome.storage.local.set({
      aiLastStatus: { ok: false, error: res.error || "Gemini error" },
    });
    return { ok: false, status: res.status, error: res.error };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || "Network error while validating key.",
    };
  }
}

async function fetchHebrewWiktionaryEntry(word) {
  const url = `${HEBREW_WIKTIONARY_URL}?action=parse&page=${encodeURIComponent(
    word
  )}&prop=wikitext&redirects=1&format=json&origin=*`;
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) return null;
  const json = await response.json();
  const wikitext = json?.parse?.wikitext?.["*"];
  return self.RightGrammerHebrew.parseHebrewWiktionaryWikitext(word, wikitext);
}

async function handleGetDefinition(payload) {
  const rawWord = String(payload?.word || "").trim();
  if (!self.RightGrammerUtils.shouldLookupDefinition(rawWord)) {
    return { ok: true, entry: null };
  }

  const clean = self.RightGrammerUtils.stripEdgePunctuation(rawWord).toLowerCase();
  if (!clean) {
    return { ok: true, entry: null };
  }

  const cached = getLruCache(dictCache, clean);
  if (cached !== undefined) {
    return { ok: true, entry: cached };
  }

  try {
    if (HEBREW_WORD_RE.test(clean)) {
      let entry = await fetchHebrewWiktionaryEntry(clean);
      if (!entry) {
        const checker = await getHebrewChecker();
        const stem = checker.findBaseStem(clean);
        if (stem && stem !== clean) {
          entry = await fetchHebrewWiktionaryEntry(stem);
        }
      }
      setLruCache(dictCache, clean, entry, DICT_CACHE_LIMIT);
      return { ok: true, entry };
    }

    if (!SINGLE_WORD_RE.test(clean)) {
      return { ok: true, entry: null };
    }

    const response = await fetch(
      `${DICTIONARY_URL}${encodeURIComponent(clean)}`,
      {
        headers: { Accept: "application/json" },
      }
    );

    if (!response.ok) {
      setLruCache(dictCache, clean, null, DICT_CACHE_LIMIT);
      return { ok: true, entry: null };
    }

    const json = await response.json();
    const parsed = self.RightGrammerUtils.parseDictionaryResponse(json);
    if (parsed && !parsed.word) {
      parsed.word = clean;
    }
    setLruCache(dictCache, clean, parsed, DICT_CACHE_LIMIT);
    return { ok: true, entry: parsed };
  } catch {
    return { ok: true, entry: null };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false;

  if (message.type === "CHECK_GRAMMAR") {
    handleCheckGrammar(message).then(sendResponse);
    return true;
  }

  if (message.type === "GET_DEFINITION") {
    handleGetDefinition(message).then(sendResponse);
    return true;
  }

  if (message.type === "TEST_GEMINI_KEY") {
    handleTestGeminiKey(message).then(sendResponse);
    return true;
  }

  if (message.type === "ENSURE_TAB_INJECTED") {
    injectIntoTab(message.tabId).then(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});
