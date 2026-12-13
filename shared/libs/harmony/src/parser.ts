/**
 * Chord & progression parser (absolute symbols, Roman numerals, Nashville numbers)
 * plus tonal-center inference (`inferTonic`).
 */

import {
  getChordPitchClasses,
  isDominantQuality,
  isMinorQuality,
  normalizePitchClass,
  tonicLabel,
} from './spelling';
import type {
  ChordQuality,
  ChordSpec,
  KeyEstimate,
  ParsedProgression,
  PitchClass,
  Tension,
} from './types';

const LETTER_TO_PC: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const ROMAN_TO_SEMI: Record<string, number> = {
  I: 0,
  II: 2,
  III: 4,
  IV: 5,
  V: 7,
  VI: 9,
  VII: 11,
};

const NASHVILLE_TO_SEMI: Record<string, number> = {
  '1': 0,
  '2': 2,
  '3': 4,
  '4': 5,
  '5': 7,
  '6': 9,
  '7': 11,
};

function parseAccidentalOffset(acc: string): number {
  let offset = 0;
  for (const ch of acc) {
    if (ch === '#' || ch === '♯') offset += 1;
    else if (ch === 'b' || ch === '♭') offset -= 1;
    else if (ch === 'x') offset += 2;
  }
  return offset;
}

function normalizeToken(raw: string): string {
  return raw
    .trim()
    .replace(/♭/g, 'b')
    .replace(/♯/g, '#')
    .replace(/△/g, 'maj')
    .replace(/Δ/g, 'maj')
    .replace(/−/g, '-');
}

function addUniqueTension(list: Tension[], t: Tension): void {
  if (!list.includes(t)) list.push(t);
}

/**
 * Extracts inline or parenthesized tensions like `(b9,b13)`, `#11`, `b9`, `13`
 * from the tail of a chord suffix.
 */
function parseTensionsTail(tail: string, tensions: Tension[]): { ok: boolean; isAlt: boolean } {
  let s = tail.replace(/[()]/g, ',').replace(/\s+/g, '');
  let isAlt = false;

  while (s.length > 0) {
    if (s.startsWith(',') || s.startsWith('/')) {
      s = s.slice(1);
      continue;
    }
    if (s.startsWith('alt')) {
      isAlt = true;
      s = s.slice(3);
      continue;
    }
    if (s.startsWith('add')) {
      s = s.slice(3);
      continue;
    }
    const m = s.match(/^(b9|#9|9|#11|11|b13|13)/);
    if (m) {
      addUniqueTension(tensions, m[1] as Tension);
      s = s.slice(m[0].length);
      continue;
    }
    // b5 / #5 alterations on dominants -> treat as #11 / b13 color
    if (s.startsWith('b5')) {
      addUniqueTension(tensions, '#11');
      s = s.slice(2);
      continue;
    }
    if (s.startsWith('#5')) {
      addUniqueTension(tensions, 'b13');
      s = s.slice(2);
      continue;
    }
    return { ok: false, isAlt };
  }
  return { ok: true, isAlt };
}

interface ParsedSuffix {
  quality: ChordQuality;
  tensions: Tension[];
  isAlt: boolean;
}

function parseQualitySuffix(
  suffix: string,
  defaultMinor: boolean,
): ParsedSuffix | null {
  const s = suffix.trim();
  const tensions: Tension[] = [];

  if (s === '') {
    return { quality: defaultMinor ? 'min' : 'maj', tensions, isAlt: false };
  }

  // Exact/prefix matches ordered longest-first
  const patterns: Array<{
    re: RegExp;
    quality: ChordQuality;
    impliedTensions?: Tension[];
    isAlt?: boolean;
  }> = [
    // Half-diminished
    { re: /^(?:m7b5|min7b5|-7b5|ø7|ø)/, quality: 'm7b5' },
    // Diminished 7th & triad
    { re: /^(?:dim7|°7|o7)/, quality: 'dim7' },
    { re: /^(?:dim|°|o)/, quality: 'dim' },
    // Minor-major 7th
    { re: /^(?:m\(maj7\)|min\(maj7\)|mMaj7|minMaj7|mmaj7|-maj7|\(maj7\))/, quality: 'minMaj7' },
    // Suspended 7ths & triads
    { re: /^13sus4?/, quality: '7sus4', impliedTensions: ['9', '13'] },
    { re: /^9sus4?/, quality: '7sus4', impliedTensions: ['9'] },
    { re: /^7sus4?/, quality: '7sus4' },
    { re: /^sus4/, quality: 'sus4' },
    { re: /^sus2/, quality: 'sus2' },
    { re: /^sus/, quality: 'sus4' },
    // Altered dominant
    { re: /^(?:7alt|alt)/, quality: '7', isAlt: true },
    // Augmented
    { re: /^(?:aug7|\+7)/, quality: 'aug7' },
    { re: /^(?:aug|\+)/, quality: 'aug' },
    // Major 7th / 9th / 13th
    { re: /^(?:maj13|M13)/, quality: 'maj7', impliedTensions: ['9', '13'] },
    { re: /^(?:maj9|M9)/, quality: 'maj7', impliedTensions: ['9'] },
    { re: /^(?:maj7|M7)/, quality: 'maj7' },
    { re: /^maj/, quality: 'maj' },
    // Minor extensions & qualities (explicit 'm', 'min', '-')
    { re: /^(?:min13|m13|-13)/, quality: 'min7', impliedTensions: ['9', '13'] },
    { re: /^(?:min11|m11|-11)/, quality: 'min7', impliedTensions: ['9', '11'] },
    { re: /^(?:min9|m9|-9)/, quality: 'min7', impliedTensions: ['9'] },
    { re: /^(?:min7|m7|-7)/, quality: 'min7' },
    { re: /^(?:min6\/9|m6\/9|-6\/9|min69|m69)/, quality: 'min6', impliedTensions: ['9'] },
    { re: /^(?:min6|m6|-6)/, quality: 'min6' },
    { re: /^(?:minadd9|madd9)/, quality: 'min', impliedTensions: ['9'] },
    { re: /^(?:min|m|-)(?![a-z])/, quality: 'min' },
    // 6/9 & 6
    { re: /^(?:6\/9|69)/, quality: defaultMinor ? 'min6' : '6', impliedTensions: ['9'] },
    { re: /^6/, quality: defaultMinor ? 'min6' : '6' },
    // add9 / add11 on triad
    { re: /^add9/, quality: defaultMinor ? 'min' : 'maj', impliedTensions: ['9'] },
    { re: /^add11/, quality: defaultMinor ? 'min' : 'maj', impliedTensions: ['11'] },
    // Dominant (or minor7 if lowercase Roman numeral!)
    {
      re: /^13/,
      quality: defaultMinor ? 'min7' : '7',
      impliedTensions: ['9', '13'],
    },
    {
      re: /^11/,
      quality: defaultMinor ? 'min7' : '7',
      impliedTensions: defaultMinor ? ['9', '11'] : ['9', '11'],
    },
    {
      re: /^9/,
      quality: defaultMinor ? 'min7' : '7',
      impliedTensions: ['9'],
    },
    {
      re: /^7/,
      quality: defaultMinor ? 'min7' : '7',
    },
  ];

  for (const p of patterns) {
    const m = s.match(p.re);
    if (m) {
      if (p.impliedTensions) {
        for (const t of p.impliedTensions) addUniqueTension(tensions, t);
      }
      const rest = s.slice(m[0].length);
      const tailRes = parseTensionsTail(rest, tensions);
      if (!tailRes.ok) return null;
      return {
        quality: p.quality,
        tensions,
        isAlt: Boolean(p.isAlt || tailRes.isAlt),
      };
    }
  }

  return null;
}

function parseSlashBass(
  bassStr: string,
  tonic: PitchClass,
  mode: 'symbol' | 'roman' | 'nashville',
): PitchClass | undefined {
  const b = normalizeToken(bassStr);
  if (!b) return undefined;

  // Absolute note bass (e.g. /E, /F#, /Bb)
  const absMatch = b.match(/^([A-G])([#b]*)$/);
  if (absMatch) {
    const pc = LETTER_TO_PC[absMatch[1]] + parseAccidentalOffset(absMatch[2]);
    return normalizePitchClass(pc);
  }

  // Nashville numeric bass (e.g. /3, /b7)
  const nashMatch = b.match(/^([#b]*)([1-7])$/);
  if (nashMatch && (mode === 'nashville' || mode === 'roman')) {
    const semi = NASHVILLE_TO_SEMI[nashMatch[2]] + parseAccidentalOffset(nashMatch[1]);
    return normalizePitchClass(tonic + semi);
  }

  // Roman numeral bass (e.g. /III, /V)
  const romMatch = b.match(/^([#b]*)(VII|VI|IV|V|III|II|I)$/i);
  if (romMatch) {
    const semi = ROMAN_TO_SEMI[romMatch[2].toUpperCase()] + parseAccidentalOffset(romMatch[1]);
    return normalizePitchClass(tonic + semi);
  }

  return undefined;
}

export interface ParsedTokenResult {
  chord: ChordSpec;
  mode: 'symbol' | 'roman' | 'nashville';
}

/**
 * Parses a single chord token in absolute symbol, Roman numeral, or Nashville notation.
 * Examples: `F#m7`, `Bbmaj7#11`, `G7alt`, `C6/9`, `C/E`, `ii7`, `V7alt`, `#IV°7`, `4`, `2m7`, `57`.
 */
export function parseChordToken(
  token: string,
  tonic: PitchClass = 0,
): ParsedTokenResult | null {
  const raw = token.trim();
  if (!raw) return null;

  const norm = normalizeToken(raw);

  // Split slash bass carefully — do NOT split `6/9`!
  let body = norm;
  let slashPart: string | undefined;
  const slashIdx = norm.lastIndexOf('/');
  if (slashIdx > 0) {
    const before = norm.slice(0, slashIdx);
    const after = norm.slice(slashIdx + 1);
    const isSixNine = before.endsWith('6') && after === '9';
    if (!isSixNine) {
      body = before;
      slashPart = after;
    }
  }

  // 1. Nashville number: optional accidental + digit 1..7 + suffix
  const nashMatch = body.match(/^([#b]*)([1-7])(.*)$/);
  if (nashMatch) {
    const acc = parseAccidentalOffset(nashMatch[1]);
    const semi = NASHVILLE_TO_SEMI[nashMatch[2]] + acc;
    const root = normalizePitchClass(tonic + semi);
    const parsed = parseQualitySuffix(nashMatch[3], false);
    if (!parsed) return null;
    const bass = slashPart ? parseSlashBass(slashPart, tonic, 'nashville') : undefined;
    return {
      mode: 'nashville',
      chord: {
        root,
        quality: parsed.quality,
        tensions: parsed.tensions.length > 0 ? parsed.tensions : undefined,
        isAlt: parsed.isAlt || undefined,
        bass,
        raw,
      },
    };
  }

  // 2. Roman numeral: optional accidental + VII|VI|IV|V|III|II|I + suffix
  const romMatch = body.match(/^([#b]*)(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)(.*)$/);
  if (romMatch) {
    const acc = parseAccidentalOffset(romMatch[1]);
    const romanLetters = romMatch[2];
    const isLower = romanLetters === romanLetters.toLowerCase();
    const semi = ROMAN_TO_SEMI[romanLetters.toUpperCase()] + acc;
    const root = normalizePitchClass(tonic + semi);
    const parsed = parseQualitySuffix(romMatch[3], isLower);
    if (!parsed) return null;
    const bass = slashPart ? parseSlashBass(slashPart, tonic, 'roman') : undefined;
    return {
      mode: 'roman',
      chord: {
        root,
        quality: parsed.quality,
        tensions: parsed.tensions.length > 0 ? parsed.tensions : undefined,
        isAlt: parsed.isAlt || undefined,
        bass,
        raw,
      },
    };
  }

  // 3. Absolute chord symbol: uppercase A-G + optional accidental + suffix
  const symMatch = body.match(/^([A-G])([#bx]*)(.*)$/);
  if (symMatch) {
    const basePc = LETTER_TO_PC[symMatch[1]];
    const acc = parseAccidentalOffset(symMatch[2]);
    const root = normalizePitchClass(basePc + acc);
    const parsed = parseQualitySuffix(symMatch[3], false);
    if (!parsed) return null;
    const bass = slashPart ? parseSlashBass(slashPart, tonic, 'symbol') : undefined;
    return {
      mode: 'symbol',
      chord: {
        root,
        quality: parsed.quality,
        tensions: parsed.tensions.length > 0 ? parsed.tensions : undefined,
        isAlt: parsed.isAlt || undefined,
        bass,
        raw,
      },
    };
  }

  return null;
}

// Krumhansl-Kessler / Temperley Ionian pitch-class key profile.
// CORE INVARIANT: All key inference is strictly Ionian-relative (no minor-mode i).
const IONIAN_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];

function pearsonCorrelation(a: readonly number[], b: readonly number[]): number {
  const n = a.length;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i++) {
    sumA += a[i];
    sumB += b[i];
  }
  const meanA = sumA / n;
  const meanB = sumB / n;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return den === 0 ? 0 : num / den;
}

/**
 * Estimates the single **Ionian major reference center `I`** (0..11) for a chord progression.
 *
 * CORE INVARIANT: `I` is ALWAYS the Ionian major center (never a minor-mode `i`).
 * Minor-centered progressions resolve to their relative Ionian `I`:
 *   - `Dø7 G7 Cm7`  -> `I = E♭` (`viiø7 III7 vi7`)
 *   - `Am F C G`    -> `I = C`  (`vi IV I V`)
 */
export function inferTonic(chords: readonly ChordSpec[]): KeyEstimate {
  if (chords.length === 0) {
    return {
      tonic: 0,
      label: tonicLabel(0),
      confidence: 0,
      candidates: [{ tonic: 0, label: tonicLabel(0), score: 0 }],
    };
  }

  // Build weighted pitch-class histogram
  const chroma = new Array<number>(12).fill(0);
  for (const c of chords) {
    const dur = c.beats ?? 4;
    const pcs = getChordPitchClasses(c);
    for (const pc of pcs) {
      const weight = pc === c.root ? 2.0 : 1.0;
      chroma[pc] += weight * dur;
    }
  }

  const scores: Array<{ tonic: PitchClass; label: string; score: number }> = [];

  for (let t = 0; t < 12; t++) {
    const tonic = t as PitchClass;
    let functional = 0;
    let diatonic = 0;

    for (let i = 0; i < chords.length; i++) {
      const curr = chords[i];
      const rel = normalizePitchClass(curr.root - tonic);
      const dur = (curr.beats ?? 4) / 4;
      const minor = isMinorQuality(curr.quality);
      const dom = isDominantQuality(curr.quality);

      // Strict Ionian diatonic fit: I, ii, iii, IV, V, vi, vii°/ø7
      // (plus secondary dominant III7 resolving to vi, and borrowed iv / bVII)
      if (rel === 0 && !minor) diatonic += (dom ? 0.6 : 2.3) * dur; // I / Imaj7
      else if (rel === 2 && minor && curr.quality !== 'm7b5') diatonic += 1.6 * dur; // ii / ii7
      else if (rel === 4 && minor) diatonic += 1.3 * dur; // iii / iii7
      else if (rel === 4 && dom) diatonic += 1.2 * dur; // III7 (V/vi)
      else if (rel === 5 && !minor) diatonic += 1.7 * dur; // IV / IVmaj7
      else if (rel === 5 && minor) diatonic += 0.7 * dur; // iv (minor plagal)
      else if (rel === 7 && (!minor || dom)) diatonic += 1.9 * dur; // V / V7
      else if (rel === 9 && minor) diatonic += 1.7 * dur; // vi / vi7 (relative minor home)
      else if (rel === 11 && (curr.quality === 'dim' || curr.quality === 'dim7' || curr.quality === 'm7b5')) {
        diatonic += 1.6 * dur; // vii° / viiø7
      } else if (rel === 10 && !minor) {
        diatonic += 0.4 * dur; // bVII (backdoor)
      } else {
        diatonic -= 0.55 * dur;
      }

      // Opening and closing gravity on Ionian I or relative minor vi
      if (i === 0 && rel === 0 && !minor) functional += 1.2;
      if (i === chords.length - 1 && rel === 0 && !minor) functional += 2.0;
      if (i === 0 && rel === 9 && minor) functional += 0.6;
      if (i === chords.length - 1 && rel === 9 && minor) functional += 1.2;

      // Cadential transitions (curr -> next, including loop wrap)
      const next = chords[(i + 1) % chords.length];
      const nextRel = normalizePitchClass(next.root - tonic);
      const nextMinor = isMinorQuality(next.quality);

      // V(7) -> I (authentic major cadence)
      if (rel === 7 && !minor && nextRel === 0 && !nextMinor) {
        functional += dom ? 3.8 : 2.6;
      }
      // ii(7) -> V(7)
      if (rel === 2 && minor && curr.quality !== 'm7b5' && nextRel === 7 && !nextMinor) {
        functional += 2.2;
      }
      // viiø7 -> III7 (minor-cadence predominant in Ionian)
      if (rel === 11 && (curr.quality === 'm7b5' || curr.quality === 'dim' || curr.quality === 'dim7') && nextRel === 4 && !nextMinor) {
        functional += 2.8;
      }
      // III7 -> vi (secondary dominant into relative minor)
      if (rel === 4 && !minor && nextRel === 9 && nextMinor) {
        functional += dom ? 3.6 : 2.2;
      }
      // IV -> V
      if (rel === 5 && !minor && nextRel === 7 && !nextMinor) {
        functional += 1.3;
      }
      // IV/iv -> I (plagal)
      if (rel === 5 && nextRel === 0 && !nextMinor) {
        functional += 1.4;
      }
      // bVII(7) -> I (backdoor)
      if (rel === 10 && !minor && nextRel === 0 && !nextMinor) {
        functional += 1.4;
      }
      // bII7 -> I (tritone sub)
      if (rel === 1 && dom && nextRel === 0 && !nextMinor) {
        functional += 1.8;
      }
      // vii° -> I
      if (rel === 11 && (curr.quality === 'dim' || curr.quality === 'dim7' || curr.quality === 'm7b5') && nextRel === 0 && !nextMinor) {
        functional += 1.6;
      }
    }

    // Strict Ionian pitch-class correlation (never MINOR_PROFILE)
    const rotated = new Array<number>(12);
    for (let pc = 0; pc < 12; pc++) {
      rotated[pc] = chroma[(pc + tonic) % 12];
    }
    const profileScore = pearsonCorrelation(rotated, IONIAN_PROFILE) * 6.0;

    const total = functional + diatonic + profileScore;
    scores.push({ tonic, label: tonicLabel(tonic), score: Number(total.toFixed(3)) });
  }

  scores.sort((a, b) => b.score - a.score);
  const top = scores[0];
  const second = scores[1] ?? { score: 0 };
  const margin = Math.max(0, top.score - second.score);
  const confidence = Number(Math.min(1, margin / Math.max(2.5, Math.abs(top.score) * 0.35)).toFixed(3));

  return {
    tonic: top.tonic,
    label: top.label,
    confidence,
    candidates: scores.slice(0, 4),
  };
}

/**
 * Parses a full progression string supporting barlines (`|`), spaces, commas,
 * arrows (`→`, `->`, `—`, `–`), absolute symbols, Roman numerals, and Nashville numbers.
 */
export function parseProgression(
  input: string,
  opts?: { tonic?: PitchClass; beatsPerBar?: number },
): ParsedProgression {
  const beatsPerBar = opts?.beatsPerBar ?? 4;
  const fallbackTonic: PitchClass = opts?.tonic !== undefined ? normalizePitchClass(opts.tonic) : 0;

  const trimmed = input.trim();
  if (!trimmed) {
    return {
      chords: [],
      tonic: fallbackTonic,
      key: inferTonic([]),
      inputMode: 'symbol',
      beatsPerBar,
      errors: [],
    };
  }

  const hasBarlines = trimmed.includes('|');
  const rawBars = hasBarlines
    ? trimmed.split('|').map((b) => b.trim()).filter((b) => b.length > 0)
    : [trimmed];

  const chords: ChordSpec[] = [];
  const errors: string[] = [];
  const seenModes = new Set<'symbol' | 'roman' | 'nashville'>();

  for (const bar of rawBars) {
    const tokens = bar
      .replace(/->|=>|→|—|–|,/g, ' ')
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);

    if (tokens.length === 0) continue;

    const barChords: Array<{ chord: ChordSpec; explicitBeats?: number }> = [];
    for (const tok of tokens) {
      let chordTok = tok;
      let explicitBeats: number | undefined;
      const beatMatch = tok.match(/^(.+):(\d+(?:\.\d+)?)$/);
      if (beatMatch) {
        const val = Number(beatMatch[2]);
        if (Number.isFinite(val) && val > 0) {
          chordTok = beatMatch[1];
          explicitBeats = val;
        }
      }

      const parsed = parseChordToken(chordTok, fallbackTonic);
      if (parsed) {
        seenModes.add(parsed.mode);
        barChords.push({ chord: parsed.chord, explicitBeats });
      } else {
        errors.push(`Unrecognized chord token: "${tok}"`);
      }
    }

    if (barChords.length > 0) {
      const hasExplicit = barChords.some((entry) => entry.explicitBeats !== undefined);
      if (hasExplicit) {
        const explicitSum = barChords.reduce(
          (acc, entry) => acc + (entry.explicitBeats ?? 0),
          0,
        );
        const unspecifiedCount = barChords.filter(
          (entry) => entry.explicitBeats === undefined,
        ).length;
        const remaining = Math.max(0, beatsPerBar - explicitSum);
        const fallbackBeats =
          unspecifiedCount > 0 && remaining > 0
            ? remaining / unspecifiedCount
            : hasBarlines
              ? beatsPerBar / barChords.length
              : beatsPerBar;
        for (const entry of barChords) {
          entry.chord.beats = entry.explicitBeats ?? fallbackBeats;
          chords.push(entry.chord);
        }
      } else if (hasBarlines && beatsPerBar === 4 && barChords.length === 3) {
        // Musical 4/4 default for a 3-chord bar: 2 + 1 + 1 beats (e.g. | vi7 v7 I7 |)
        const pattern = [2, 1, 1];
        for (let i = 0; i < barChords.length; i++) {
          barChords[i].chord.beats = pattern[i];
          chords.push(barChords[i].chord);
        }
      } else {
        const beatsEach = hasBarlines ? beatsPerBar / barChords.length : beatsPerBar;
        for (const entry of barChords) {
          entry.chord.beats = beatsEach;
          chords.push(entry.chord);
        }
      }
    }
  }

  let inputMode: ParsedProgression['inputMode'] = 'symbol';
  if (seenModes.size > 1) {
    inputMode = 'mixed';
  } else if (seenModes.size === 1) {
    inputMode = Array.from(seenModes)[0];
  }

  const estimated = inferTonic(chords);
  // If user gave an explicit tonic, or entered Roman/Nashville (already relative to fallbackTonic), keep it.
  // Otherwise, infer tonic from absolute chord symbols.
  const finalTonic: PitchClass =
    opts?.tonic !== undefined
      ? fallbackTonic
      : inputMode === 'symbol' && chords.length > 0
        ? estimated.tonic
        : fallbackTonic;

  const key: KeyEstimate =
    finalTonic === estimated.tonic
      ? estimated
      : {
          ...estimated,
          tonic: finalTonic,
          label: tonicLabel(finalTonic),
        };

  return {
    chords,
    tonic: finalTonic,
    key,
    inputMode,
    beatsPerBar,
    errors,
  };
}
