import type { Lang } from '../types.ts';

/**
 * Normalize text for consistent matching (NFKC folds full-width ASCII & compatibility forms).
 */
export function normalizeText(text: string): string {
  return text.normalize('NFKC').trim();
}

/** Extract English-style word tokens (preserving apostrophes inside contractions). */
export function tokenizeEnglish(text: string): string[] {
  const norm = normalizeText(text).toLowerCase();
  const matches = norm.match(/[a-z0-9]+(?:['’][a-z0-9]+)*/g);
  return matches ?? [];
}

/**
 * Count content characters for Japanese budget enforcement.
 * Excludes ASCII/fullwidth whitespace and punctuation so players aren't penalized for spaces/読点.
 */
export function countJapaneseChars(text: string): number {
  const norm = normalizeText(text);
  const stripped = norm.replace(/[\s\u3000、。,.!?！？・―ー…「」『』()（）[\]【】"'’“”:;\/\\\-_~～]+/g, '');
  return Array.from(stripped).length;
}

/** Per-language length measurement: words for EN, content characters for JA. */
export function measureLength(text: string, lang: Lang): { count: number; unit: 'words' | 'chars' } {
  if (lang === 'en') {
    return { count: tokenizeEnglish(text).length, unit: 'words' };
  }
  return { count: countJapaneseChars(text), unit: 'chars' };
}

/** Lightweight English stemmer for root-word blocking (handles common inflections). */
export function stemEnglishToken(token: string): string {
  let w = token.toLowerCase().replace(/[^a-z]/g, '');
  if (w.length <= 3) return w;
  if (w.endsWith('iness') && w.length > 6) return w.slice(0, -5) + 'y';
  if (w.endsWith('ness') && w.length > 5) return w.slice(0, -4);
  if (w.endsWith('ment') && w.length > 6) return w.slice(0, -4);
  if (w.endsWith('ally') && w.length > 6) return w.slice(0, -4);
  if (w.endsWith('ful') && w.length > 5) return w.slice(0, -3);
  if (w.endsWith('less') && w.length > 6) return w.slice(0, -4);
  if (w.endsWith('ing') && w.length > 5) {
    const base = w.slice(0, -3);
    // doubled consonant e.g. running -> run
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) {
      return base.slice(0, -1);
    }
    return base;
  }
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y';
  if (w.endsWith('ied') && w.length > 4) return w.slice(0, -3) + 'y';
  if (w.endsWith('ed') && w.length > 4) {
    const base = w.slice(0, -2);
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) {
      return base.slice(0, -1);
    }
    return base;
  }
  if (w.endsWith('ly') && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('es') && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) return w.slice(0, -1);
  if (w.endsWith('e') && w.length > 4) return w.slice(0, -1);
  return w;
}

/**
 * Check if a submission uses any forbidden root/banned words in EN or JA.
 * Returns the matched forbidden term or null.
 */
export function findBlockedTerm(text: string, blockedTerms: readonly string[], lang: Lang): string | null {
  const norm = normalizeText(text).toLowerCase();
  if (!norm) return null;

  if (lang === 'en') {
    const tokens = tokenizeEnglish(norm);
    const stems = new Set(tokens.map(stemEnglishToken));
    const tokenSet = new Set(tokens);
    for (const term of blockedTerms) {
      const cleanTerm = normalizeText(term).toLowerCase();
      if (!cleanTerm) continue;
      if (cleanTerm.includes(' ')) {
        // Multi-word phrase check
        const escaped = cleanTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${escaped}\\b`, 'i').test(norm)) {
          return term;
        }
      } else {
        const termStem = stemEnglishToken(cleanTerm);
        if (tokenSet.has(cleanTerm) || (termStem.length >= 3 && stems.has(termStem))) {
          return term;
        }
        // Prefix stem match for longer roots (e.g. "nostalg" matches "nostalgic")
        if (cleanTerm.length >= 4) {
          for (const t of tokens) {
            if (t.startsWith(cleanTerm) || (termStem.length >= 4 && t.startsWith(termStem))) {
              return term;
            }
          }
        }
      }
    }
    return null;
  }

  // Japanese: substring match on normalized text (handles kanji stems, katakana, hiragana roots)
  const compact = norm.replace(/[\s\u3000]+/g, '');
  for (const term of blockedTerms) {
    const cleanTerm = normalizeText(term).toLowerCase().replace(/[\s\u3000]+/g, '');
    if (!cleanTerm) continue;
    if (compact.includes(cleanTerm)) {
      return term;
    }
  }
  return null;
}

const EN_FUNCTION_WORDS = new Set([
  'a', 'an', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'without', 'by', 'from',
  'as', 'into', 'like', 'through', 'after', 'over', 'between', 'out', 'against', 'during',
  'before', 'under', 'around', 'among', 'and', 'or', 'but', 'yet', 'so', 'nor', 'than',
  'that', 'which', 'who', 'whom', 'whose', 'when', 'where', 'while', 'if', 'though',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am', 'have', 'has', 'had', 'do', 'does', 'did',
  'i', 'you', 'he', 'she', 'it', 'we', 'they', 'my', 'your', 'his', 'her', 'its', 'our', 'their',
  'this', 'that', 'these', 'those', 'not', 'no', 'just', 'still', 'even', 'very', 'too',
  'all', 'some', 'every', 'any', 'both', 'each', 'more', 'most', 'only', 'own', 'same',
  'up', 'down', 'off', 'away', 'back', 'here', 'there', 'now', 'then',
]);

const JA_PARTICLE_REGEX = /[のはがをにでともへやかねよわだですますたいないてた]/;

export interface KeywordSaladCheck {
  isSalad: boolean;
  penalty: number; // 1.0 = clean, <1.0 = penalized, 0 = hard reject
  reason?: string;
}

/**
 * Detect keyword-salad / bag-of-keywords stuffing ("coffee rain warm cozy morning" or "雨、コーヒー、温かい、朝、静か").
 * Allows natural short poetic phrases (e.g. 2-3 words or noun phrases with prepositions/particles),
 * while penalizing or rejecting comma/slash-delimited tag dumps and long function-word-free word lists.
 */
export function assessKeywordSalad(text: string, lang: Lang): KeywordSaladCheck {
  const norm = normalizeText(text);
  if (!norm) return { isSalad: false, penalty: 1 };

  // 1. Delimiter-heavy tag list: commas, slashes, pipes, middots, pluses
  const delimiterMatches = norm.match(/[,、/／|・+＋;；]/g) ?? [];
  if (delimiterMatches.length >= 2) {
    const parts = norm.split(/[,、/／|・+＋;；]+/).map((p) => p.trim()).filter(Boolean);
    const avgPartLen = parts.reduce((acc, p) => acc + (lang === 'en' ? tokenizeEnglish(p).length : countJapaneseChars(p)), 0) / Math.max(1, parts.length);
    const maxSingleUnit = lang === 'en' ? 1.8 : 4.2;
    if (parts.length >= 3 && avgPartLen <= maxSingleUnit) {
      return {
        isSalad: true,
        penalty: 0.45,
        reason: lang === 'en'
          ? 'Looks like a comma/slash keyword list rather than a cohesive phrase.'
          : '単語の羅列（区切り記号リスト）ではなく、自然なひと続きの表現にしてください。',
      };
    }
  }

  // 2. Repeated token stuffing
  if (lang === 'en') {
    const tokens = tokenizeEnglish(norm);
    const unique = new Set(tokens);
    if (tokens.length >= 4 && unique.size / tokens.length < 0.65) {
      return {
        isSalad: true,
        penalty: 0.5,
        reason: 'Repeated keyword stuffing detected.',
      };
    }

    // 3. Long list of standalone content words with zero grammatical glue (5+ words, 0 function words, no verb-like -ing/-ed/-s phrasing)
    if (tokens.length >= 5) {
      const funcCount = tokens.filter((t) => EN_FUNCTION_WORDS.has(t)).length;
      const hasActionOrClause = tokens.some((t) => /(?:ing|ed)$/.test(t) && t.length > 4);
      if (funcCount === 0 && !hasActionOrClause) {
        return {
          isSalad: true,
          penalty: 0.55,
          reason: 'Phrase reads like unlinked keywords — connect them into a natural expression.',
        };
      }
      if (tokens.length >= 6 && funcCount === 0) {
        return {
          isSalad: true,
          penalty: 0.65,
          reason: 'Low syntactic cohesion (keyword list suspected).',
        };
      }
    }
  } else {
    // Japanese: space-separated keyword dump ("雨 コーヒー 温かい 静か")
    const spaceChunks = norm.split(/[\s\u3000]+/).filter(Boolean);
    if (spaceChunks.length >= 3) {
      const hasParticles = spaceChunks.some((c) => JA_PARTICLE_REGEX.test(c));
      if (!hasParticles || spaceChunks.length >= 4) {
        return {
          isSalad: true,
          penalty: 0.48,
          reason: 'スペース区切りのキーワード羅列ではなく、自然な日本語のフレーズにしてください。',
        };
      }
    }
    // Check excessive repeated characters/chunks
    const chars = countJapaneseChars(norm);
    if (chars >= 10 && !JA_PARTICLE_REGEX.test(norm)) {
      return {
        isSalad: true,
        penalty: 0.62,
        reason: '助詞や活用のない名詞の羅列に見えます。自然な表現にしてください。',
      };
    }
  }

  return { isSalad: false, penalty: 1 };
}
