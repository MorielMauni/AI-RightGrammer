/* global chrome, importScripts, DecompressionStream, Response */
importScripts("text-utils.js", "hebrew-engine.js");

const LANGUAGETOOL_URL = "https://api.languagetool.org/v2/check";
const DICTIONARY_URL = "https://api.dictionaryapi.dev/api/v2/entries/en/";
const HEBREW_WIKTIONARY_URL = "https://he.wiktionary.org/w/api.php";
const MAX_CHECK_LENGTH = 15000;
const GRAMMAR_CACHE_LIMIT = 100;
const DICT_CACHE_LIMIT = 300;
const SINGLE_WORD_RE = /^[a-zA-Z][a-zA-Z'-]{0,38}$/;
const HEBREW_WORD_RE = /^[\u05D0-\u05EA][\u05D0-\u05EA"'\u05F3\u05F4-]{0,30}$/;
const HAS_HEBREW_RE = /[\u0590-\u05FF]/;
const HAS_NON_HEBREW_LETTERS_RE = /[A-Za-z\u00C0-\u024F\u0400-\u04FF]/;

const grammarCache = new Map();
const dictCache = new Map();

let hebrewCheckerPromise = null;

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

chrome.runtime.onInstalled.addListener(async () => {
  const defaults = {
    enabled: true,
    language: "en-US",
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
});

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
  const text = truncateAtWordBoundary(rawText, MAX_CHECK_LENGTH);
  const cacheKey = `${language}::${text}`;

  const cached = getLruCache(grammarCache, cacheKey);
  if (cached) {
    return { ok: true, ...cached };
  }

  try {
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

    if (language === "auto" && hasHebrew) {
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
        fetchLanguageTool(maskedText, "auto").catch(() => ({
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
  const clean = String(payload?.word || "")
    .trim()
    .toLowerCase();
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

  return false;
});
