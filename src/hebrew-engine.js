(function (root) {
  "use strict";

  const BARE_OK_BIT = 1 << 10;
  const NEEDAFFIX_FLAG = "j";
  const HEBREW_ALPHABET =
    'אבגדהוזחטיכלמנסעפצקרשתםןךףץ"';

  const NON_FINAL_TO_FINAL = {
    כ: "ך",
    מ: "ם",
    נ: "ן",
    פ: "ף",
    צ: "ץ",
  };
  const FINAL_TO_NON_FINAL = {
    ך: "כ",
    ם: "מ",
    ן: "נ",
    ף: "פ",
    ץ: "צ",
  };

  const HOMOPHONE_GROUPS = [
    ["א", "ע", "ה"],
    ["ט", "ת"],
    ["כ", "ק", "ח"],
    ["ס", "ש"],
    ["ב", "ו", "פ"],
    ["ג", "ז"],
    ["ד", "ת"],
  ];

  const HOMOPHONE_MAP = new Map();
  for (const group of HOMOPHONE_GROUPS) {
    for (const ch of group) {
      if (!HOMOPHONE_MAP.has(ch)) HOMOPHONE_MAP.set(ch, new Set());
      for (const other of group) {
        if (other !== ch) HOMOPHONE_MAP.get(ch).add(other);
      }
    }
  }

  // Curated 1st-person future verbs commonly mistyped with 'י' instead of 'א' after 'אני'
  const FUTURE_EITAN_VERBS = new Map([
    ["יבוא", "אבוא"],
    ["ילך", "אלך"],
    ["יעשה", "אעשה"],
    ["יגיד", "אגיד"],
    ["יאמר", "אומר"],
    ["יראה", "אראה"],
    ["יבדוק", "אבדוק"],
    ["ישלח", "אשלח"],
    ["יכתוב", "אכתוב"],
    ["ידבר", "אדבר"],
    ["יתקשר", "אתקשר"],
    ["ינסה", "אנסה"],
    ["יקח", "אקח"],
    ["ייקח", "אקח"],
    ["יתן", "אתן"],
    ["ייתן", "אתן"],
    ["יביא", "אביא"],
    ["יגיע", "אגיע"],
    ["יתחיל", "אתחיל"],
    ["יסיים", "אסיים"],
    ["ישאל", "אשאל"],
    ["יענה", "אענה"],
    ["יחשוב", "אחשוב"],
    ["יחזור", "אחזור"],
    ["יכנס", "אכנס"],
    ["ייכנס", "אכנס"],
    ["יצא", "אצא"],
    ["ייצא", "אצא"],
    ["ישב", "אשב"],
    ["יישב", "אשב"],
    ["יקנה", "אקנה"],
    ["ימכור", "אמכור"],
    ["ילמד", "אלמד"],
    ["ישתתף", "אשתתף"],
    ["יכין", "אכין"],
    ["יבקש", "אבקש"],
    ["יסביר", "אסביר"],
    ["ימשיך", "אמשיך"],
    ["יפסיק", "אפסיק"],
    ["יזכור", "אזכור"],
    ["ישכח", "אשכח"],
    ["יפגש", "אפגש"],
    ["ייפגש", "אפגש"],
    ["יטפל", "אטפל"],
    ["יעזור", "אעזור"],
    ["יבדק", "אבדק"],
  ]);

  const MASCULINE_COUNTED_NOUNS = new Set([
    "אנשים",
    "ילדים",
    "ימים",
    "שבועות",
    "חודשים",
    "דברים",
    "ספרים",
    "בתים",
    "חברים",
    "מחשבים",
    "שקלים",
    "דולרים",
    "מקומות",
    "חלקים",
    "פוסטים",
  ]);

  const FEMININE_COUNTED_NOUNS = new Set([
    "נשים",
    "ילדות",
    "שנים",
    "שעות",
    "דקות",
    "שניות",
    "פעמים",
    "מילים",
    "בנות",
    "מדינות",
    "חברות",
    "תמונות",
    "שאלות",
    "תשובות",
    "אפשרויות",
  ]);

  const VALID_REDUPLICATIONS = new Set([
    "יום",
    "אחד",
    "לאט",
    "ממש",
    "טוב",
    "מעט",
    "שלב",
    "פעם",
    "מאוד",
    "הרבה",
    "ככה",
    "רגע",
  ]);

  function isHebChar(ch) {
    if (!ch) return false;
    const code = ch.charCodeAt(0);
    return code >= 0x0590 && code <= 0x05ff;
  }

  function isHebWordBoundary(text, start, end) {
    const prev = start > 0 ? text[start - 1] : "";
    const next = end < text.length ? text[end] : "";
    return !isHebChar(prev) && !isHebChar(next);
  }

  function normalizeHebrewToken(raw) {
    if (!raw) return "";
    return raw
      .replace(/[\u0591-\u05C7]/g, "")
      .replace(/[\u05F4\u201C\u201D]/g, '"')
      .replace(/[\u05F3\u2018\u2019]/g, "'");
  }

  function fixFinalLetters(word) {
    if (!word) return word;
    let out = "";
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      const isLast = i === word.length - 1;
      if (isLast && NON_FINAL_TO_FINAL[ch]) {
        out += NON_FINAL_TO_FINAL[ch];
      } else if (!isLast && FINAL_TO_NON_FINAL[ch]) {
        out += FINAL_TO_NON_FINAL[ch];
      } else {
        out += ch;
      }
    }
    return out;
  }

  function createHebrewChecker(affText, dicText) {
    const stemMap = new Map();
    const prefixMap = new Map();
    let maxPrefixLen = 0;

    // Parse .aff PFX rules
    const affLines = String(affText || "").split(/\r?\n/);
    for (let i = 0; i < affLines.length; i++) {
      const line = affLines[i].trim();
      if (!line || line[0] === "#") continue;
      if (!line.startsWith("PFX ")) continue;
      const parts = line.split(/\s+/);
      if (parts.length !== 5) continue;
      const flag = parts[1];
      const prefix = parts[3];
      const cond = parts[4];
      const code = flag.charCodeAt(0) - 97;
      if (code < 0 || code > 9) continue;
      const bit = 1 << code;

      let entry = prefixMap.get(prefix);
      if (!entry) {
        entry = { dot: 0, notVav: 0, singleVav: 0, doubleVav: 0 };
        prefixMap.set(prefix, entry);
        if (prefix.length > maxPrefixLen) {
          maxPrefixLen = prefix.length;
        }
      }

      if (cond === ".") {
        entry.dot |= bit;
      } else if (cond === "[^ו]") {
        entry.notVav |= bit;
      } else if (cond === "ו[^ו]") {
        entry.singleVav |= bit;
      } else if (cond === "וו") {
        entry.doubleVav |= bit;
      }
    }

    // Parse .dic stems
    const dicLines = String(dicText || "").split(/\r?\n/);
    for (let i = 1; i < dicLines.length; i++) {
      const line = dicLines[i].trim();
      if (!line) continue;
      const slashIdx = line.indexOf("/");
      let word;
      let mask = 0;
      if (slashIdx === -1) {
        word = line;
        mask = BARE_OK_BIT;
      } else {
        word = line.slice(0, slashIdx);
        const flags = line.slice(slashIdx + 1);
        let needsAffix = false;
        for (let j = 0; j < flags.length; j++) {
          const f = flags[j];
          if (f === NEEDAFFIX_FLAG) {
            needsAffix = true;
          } else {
            const code = f.charCodeAt(0) - 97;
            if (code >= 0 && code <= 9) {
              mask |= 1 << code;
            }
          }
        }
        if (!needsAffix) {
          mask |= BARE_OK_BIT;
        }
      }
      if (!word) continue;
      const prev = stemMap.get(word) || 0;
      stemMap.set(word, prev | mask);
    }

    function isValidNormalized(w) {
      if (!w) return true;
      if (w.length === 1 && w >= "א" && w <= "ת") return true;
      if (w.length === 2 && w[1] === "'" && w[0] >= "א" && w[0] <= "ת") {
        return true;
      }

      const bareMask = stemMap.get(w);
      if (bareMask !== undefined && (bareMask & BARE_OK_BIT) !== 0) {
        return true;
      }

      const limit = Math.min(maxPrefixLen, w.length - 1);
      for (let len = 1; len <= limit; len++) {
        const pfx = w.slice(0, len);
        const pfxEntry = prefixMap.get(pfx);
        if (!pfxEntry) continue;
        const stem = w.slice(len);
        const stemMask = stemMap.get(stem);
        if (stemMask === undefined) continue;

        let allowed = pfxEntry.dot;
        if (stem[0] !== "ו") {
          allowed |= pfxEntry.notVav;
        } else if (stem[1] === "ו") {
          allowed |= pfxEntry.doubleVav;
        } else {
          allowed |= pfxEntry.singleVav;
        }

        if ((stemMask & allowed) !== 0) {
          return true;
        }
      }

      return false;
    }

    function isValidWord(rawWord) {
      return isValidNormalized(normalizeHebrewToken(rawWord));
    }

    function findBaseStem(rawWord) {
      const w = normalizeHebrewToken(rawWord);
      if (!w) return w;
      const bareMask = stemMap.get(w);
      if (bareMask !== undefined && (bareMask & BARE_OK_BIT) !== 0) {
        return w;
      }
      const limit = Math.min(maxPrefixLen, w.length - 1);
      for (let len = 1; len <= limit; len++) {
        const pfx = w.slice(0, len);
        const pfxEntry = prefixMap.get(pfx);
        if (!pfxEntry) continue;
        const stem = w.slice(len);
        const stemMask = stemMap.get(stem);
        if (stemMask === undefined) continue;

        let allowed = pfxEntry.dot;
        if (stem[0] !== "ו") {
          allowed |= pfxEntry.notVav;
        } else if (stem[1] === "ו") {
          allowed |= pfxEntry.doubleVav;
        } else {
          allowed |= pfxEntry.singleVav;
        }
        if ((stemMask & allowed) !== 0) {
          return stem;
        }
      }
      return w;
    }

    function addCandidate(map, cand, cost, reason, isSplit = false) {
      if (!cand || cand.length < 2) return;
      const existing = map.get(cand);
      if (!existing || cost < existing.cost) {
        map.set(cand, { cost, reason, isSplit });
      }
    }

    function generateHomophoneVariants(word) {
      const out = [];
      for (let i = 0; i < word.length; i++) {
        const ch = word[i];
        const base = FINAL_TO_NON_FINAL[ch] || ch;
        const alts = HOMOPHONE_MAP.get(base);
        if (!alts) continue;
        for (const alt of alts) {
          const mutated =
            word.slice(0, i) + alt + word.slice(i + 1);
          out.push(fixFinalLetters(mutated));
        }
      }
      return out;
    }

    function generateKtivVariants(word) {
      const out = [];
      // Insert י or ו inside word
      for (let i = 1; i < word.length; i++) {
        out.push(fixFinalLetters(word.slice(0, i) + "י" + word.slice(i)));
        out.push(fixFinalLetters(word.slice(0, i) + "ו" + word.slice(i)));
      }
      // Remove existing י or ו
      for (let i = 0; i < word.length; i++) {
        if (word[i] === "י" || word[i] === "ו") {
          out.push(fixFinalLetters(word.slice(0, i) + word.slice(i + 1)));
        }
      }
      return out;
    }

    function suggest(rawWord, maxSuggestions = 3) {
      const w = normalizeHebrewToken(rawWord);
      if (!w) {
        return { suggestions: [], message: "שגיאת כתיב אפשרית בעברית." };
      }

      const candidates = new Map();

      // 1. Final-letter fix
      const fixedFinal = fixFinalLetters(w);
      if (fixedFinal !== w) {
        addCandidate(
          candidates,
          fixedFinal,
          0.3,
          "שגיאת כתיב: שימוש באות סופית תקנית (ך, ם, ן, ף, ץ)."
        );
      }

      // 2. Homophone / confusion letters
      const homophones1 = generateHomophoneVariants(w);
      for (const h of homophones1) {
        addCandidate(
          candidates,
          h,
          0.55,
          "שגיאת כתיב אפשרית: החלפת אותיות דומות בצליל או בכתיב."
        );
      }

      // 3. Ktiv Male / Haser (י / ו)
      const ktiv1 = generateKtivVariants(w);
      for (const k of ktiv1) {
        addCandidate(
          candidates,
          k,
          0.6,
          "כתיב מלא/חסר: הוספה או הסרה של אמות הקריאה י׳ / ו׳."
        );
      }

      // 4. Adjacent transposition
      for (let i = 0; i < w.length - 1; i++) {
        if (w[i] === w[i + 1]) continue;
        const swapped = fixFinalLetters(
          w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2)
        );
        addCandidate(
          candidates,
          swapped,
          0.75,
          "שגיאת הקלדה: שיכול אותיות סמוכות."
        );
      }

      // 5. Space split (two merged words)
      if (w.length >= 4) {
        for (let i = 2; i <= w.length - 2; i++) {
          const left = fixFinalLetters(w.slice(0, i));
          const right = w.slice(i);
          if (isValidNormalized(left) && isValidNormalized(right)) {
            addCandidate(
              candidates,
              `${left} ${right}`,
              0.85,
              "נראה ששתי מילים חוברו יחד ללא רווח.",
              true
            );
          }
        }
      }

      // 6. Combined homophone + Ktiv or 2-homophone (bounded for speed)
      if (w.length <= 8) {
        for (const h of homophones1) {
          for (const k of generateKtivVariants(h)) {
            addCandidate(
              candidates,
              k,
              0.9,
              "שגיאת כתיב אפשרית (כתיב מלא/חסר ואותיות דומות)."
            );
          }
          for (const h2 of generateHomophoneVariants(h)) {
            addCandidate(
              candidates,
              h2,
              0.95,
              "שגיאת כתיב אפשרית: החלפת אותיות דומות בצליל או בכתיב."
            );
          }
        }
      }

      // 7. General 1-edit Levenshtein
      for (let i = 0; i < w.length; i++) {
        addCandidate(
          candidates,
          fixFinalLetters(w.slice(0, i) + w.slice(i + 1)),
          1.0,
          "שגיאת כתיב אפשרית בעברית."
        );
      }
      for (let i = 0; i < w.length; i++) {
        for (let a = 0; a < HEBREW_ALPHABET.length; a++) {
          const ch = HEBREW_ALPHABET[a];
          if (ch === w[i]) continue;
          addCandidate(
            candidates,
            fixFinalLetters(w.slice(0, i) + ch + w.slice(i + 1)),
            1.0,
            "שגיאת כתיב אפשרית בעברית."
          );
        }
      }
      for (let i = 0; i <= w.length; i++) {
        for (let a = 0; a < HEBREW_ALPHABET.length; a++) {
          const ch = HEBREW_ALPHABET[a];
          if (ch === '"' && (i === 0 || i === w.length)) continue;
          addCandidate(
            candidates,
            fixFinalLetters(w.slice(0, i) + ch + w.slice(i)),
            1.05,
            "שגיאת כתיב אפשרית בעברית."
          );
        }
      }

      const validList = [];
      for (const [cand, info] of candidates.entries()) {
        if (cand === w) continue;
        if (info.isSplit || isValidNormalized(cand)) {
          const isBare =
            !info.isSplit &&
            ((stemMap.get(cand) || 0) & BARE_OK_BIT) !== 0;
          validList.push({
            word: cand,
            cost: info.cost,
            reason: info.reason,
            isBare,
          });
        }
      }

      validList.sort((a, b) => {
        if (a.cost !== b.cost) return a.cost - b.cost;
        if (a.isBare !== b.isBare) return a.isBare ? -1 : 1;
        return Math.abs(a.word.length - w.length) - Math.abs(b.word.length - w.length);
      });

      const top = validList.slice(0, maxSuggestions);
      return {
        suggestions: top.map((x) => x.word),
        message:
          (top[0] && top[0].reason) || "שגיאת כתיב אפשרית בעברית.",
      };
    }

    function checkGrammarRules(text) {
      const matches = [];
      if (!text) return matches;

      // 1. Future 1st person singular: אני י... -> אני א...
      const eitanRe = /(אני)(\s+)([\u05D0-\u05EA]+)/g;
      let m;
      while ((m = eitanRe.exec(text)) !== null) {
        const fullStart = m.index;
        const fullEnd = fullStart + m[0].length;
        if (!isHebWordBoundary(text, fullStart, fullEnd)) continue;
        const verb = m[3];
        const fixed = FUTURE_EITAN_VERBS.get(verb);
        if (fixed) {
          const verbOffset = fullStart + m[1].length + m[2].length;
          matches.push({
            offset: verbOffset,
            length: verb.length,
            message:
              "דקדוק (אותיות אית״ן): בגוף ראשון יחיד בעתיד ('אני') הפועל נפתח באות א׳ ולא ב-י׳.",
            shortMessage: "דקדוק",
            replacements: [{ value: fixed }],
            rule: {
              id: "HE_GRAMMAR_EITAN",
              issueType: "grammar",
              category: { id: "GRAMMAR", name: "דקדוק" },
            },
          });
        }
      }

      // 2. Non-standard "בגלל ש..."
      const biglalRe = /בגלל\s+ש([\u05D0-\u05EA"']+)/g;
      while ((m = biglalRe.exec(text)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        if (!isHebWordBoundary(text, start, end)) continue;
        const rest = m[1];
        matches.push({
          offset: start,
          length: m[0].length,
          message:
            "דקדוק ותקינות: הצירוף 'בגלל ש...' אינו תקני; מומלץ לכתוב 'מפני ש...' או 'מכיוון ש...'.",
          shortMessage: "סגנון ותקינות",
          replacements: [
            { value: `מפני ש${rest}` },
            { value: `מכיוון ש${rest}` },
            { value: `משום ש${rest}` },
          ],
          rule: {
            id: "HE_GRAMMAR_BIGLAL_SHE",
            issueType: "style",
            category: { id: "GRAMMAR", name: "דקדוק" },
          },
        });
      }

      // 3. Non-standard conditional "במידה ו..."
      const bemidaRe = /במידה\s+ו([\u05D0-\u05EA"']+)/g;
      while ((m = bemidaRe.exec(text)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        if (!isHebWordBoundary(text, start, end)) continue;
        const rest = m[1];
        matches.push({
          offset: start,
          length: m[0].length,
          message:
            "דקדוק ותקינות: הצירוף 'במידה ו...' אינו תקני לציון תנאי; מומלץ לכתוב 'אם'.",
          shortMessage: "סגנון ותקינות",
          replacements: [
            { value: `אם ${rest}` },
            { value: `במקרה ש${rest}` },
          ],
          rule: {
            id: "HE_GRAMMAR_BEMIDA",
            issueType: "style",
            category: { id: "GRAMMAR", name: "דקדוק" },
          },
        });
      }

      // 4. Gender agreement: שתי / שני
      const numRe = /(שתי|שני)(\s+)([\u05D0-\u05EA]+)/g;
      while ((m = numRe.exec(text)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        if (!isHebWordBoundary(text, start, end)) continue;
        const numWord = m[1];
        const noun = m[3];
        if (numWord === "שתי" && MASCULINE_COUNTED_NOUNS.has(noun)) {
          matches.push({
            offset: start,
            length: numWord.length,
            message:
              "דקדוק (שם המספר): שם העצם הוא ממין זכר, לכן יש לכתוב 'שני'.",
            shortMessage: "שם המספר",
            replacements: [{ value: "שני" }],
            rule: {
              id: "HE_GRAMMAR_NUMBER_GENDER",
              issueType: "grammar",
              category: { id: "GRAMMAR", name: "דקדוק" },
            },
          });
        } else if (numWord === "שני" && FEMININE_COUNTED_NOUNS.has(noun)) {
          matches.push({
            offset: start,
            length: numWord.length,
            message:
              "דקדוק (שם המספר): שם העצם הוא ממין נקבה, לכן יש לכתוב 'שתי'.",
            shortMessage: "שם המספר",
            replacements: [{ value: "שתי" }],
            rule: {
              id: "HE_GRAMMAR_NUMBER_GENDER",
              issueType: "grammar",
              category: { id: "GRAMMAR", name: "דקדוק" },
            },
          });
        }
      }

      // 5. Consecutive duplicate Hebrew words
      const dupRe = /([\u05D0-\u05EA]+)(\s+)([\u05D0-\u05EA]+)/g;
      while ((m = dupRe.exec(text)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        if (!isHebWordBoundary(text, start, end)) continue;
        if (m[1] === m[3] && !VALID_REDUPLICATIONS.has(m[1])) {
          matches.push({
            offset: start,
            length: m[0].length,
            message: "דקדוק: מילה כפולה בטקסט.",
            shortMessage: "מילה כפולה",
            replacements: [{ value: m[1] }],
            rule: {
              id: "HE_GRAMMAR_DUPLICATE",
              issueType: "duplication",
              category: { id: "GRAMMAR", name: "דקדוק" },
            },
          });
        }
        // Step back so overlapping pairs like "א ב ב" still catch "ב ב"
        dupRe.lastIndex = start + m[1].length + m[2].length;
      }

      return matches;
    }

    function checkText(text) {
      if (typeof text !== "string" || !text.trim()) return [];

      const matches = checkGrammarRules(text);
      const tokenRe =
        /[\u05D0-\u05EA](?:[\u0591-\u05C7\u05D0-\u05EA"'\u05F3\u05F4\u2018\u2019\u201C\u201D]*[\u05D0-\u05EA\u05F3'])?/g;

      let m;
      while ((m = tokenRe.exec(text)) !== null) {
        const offset = m.index;
        const token = m[0];
        // Skip @mentions and #hashtags
        if (offset > 0 && (text[offset - 1] === "@" || text[offset - 1] === "#")) {
          continue;
        }
        if (isValidWord(token)) continue;

        const { suggestions, message } = suggest(token, 3);
        matches.push({
          offset,
          length: token.length,
          message,
          shortMessage: "שגיאת כתיב",
          replacements: suggestions.map((v) => ({ value: v })),
          rule: {
            id: "HE_SPELL",
            issueType: "misspelling",
            category: { id: "TYPOS", name: "כתיב" },
          },
        });
      }

      return matches;
    }

    return {
      isValidWord,
      findBaseStem,
      suggest,
      checkGrammarRules,
      checkText,
    };
  }

  /**
   * Parse Hebrew Wiktionary wikitext for the first concise definition & POS.
   */
  function parseHebrewWiktionaryWikitext(word, wikitext) {
    if (typeof wikitext !== "string" || !wikitext.trim()) return null;

    const lines = wikitext.split(/\r?\n/);
    let partOfSpeech = "";

    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();

      // Detect common Hebrew Wiktionary POS headings like === שם עצם ===
      const headingMatch = trimmed.match(/^={2,4}\s*([^=]+?)\s*={2,4}$/);
      if (headingMatch) {
        const h = headingMatch[1].trim();
        if (
          /^(שם עצם|שם תואר|פועל|תואר הפועל|מילת יחס|מילת חיבור|מילת קריאה|כינוי|שם מספר)/.test(
            h
          )
        ) {
          partOfSpeech = h;
        }
        continue;
      }

      // First numbered definition line: starts with "# " (not "#:" or "#*")
      if (/^#\s+/.test(trimmed) && !/^#[:*]/.test(trimmed)) {
        let def = trimmed.replace(/^#\s+/, "");
        // Remove HTML tags
        def = def.replace(/<[^>]+>/g, "");
        // Replace [[target|label]] -> label, [[target]] -> target
        def = def.replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, "$2");
        def = def.replace(/\[\[([^\]]+)\]\]/g, "$1");
        // Strip bold/italic wiki quotes
        def = def.replace(/'{2,5}/g, "");
        // Clean simple templates {{...}}
        def = def.replace(/\{\{[^}]+\}\}/g, "").trim();
        // Collapse extra whitespace/punctuation artifacts
        def = def.replace(/\s{2,}/g, " ").replace(/^[,;.\s]+/, "").trim();

        if (def.length >= 2) {
          return {
            word: String(word || "").trim(),
            phonetic: "",
            partOfSpeech,
            definition: def,
            example: "",
          };
        }
      }
    }

    return null;
  }

  const exported = {
    normalizeHebrewToken,
    fixFinalLetters,
    createHebrewChecker,
    parseHebrewWiktionaryWikitext,
  };

  root.RightGrammerHebrew = exported;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
