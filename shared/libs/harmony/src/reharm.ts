/**
 * Contextual Harmonic Role, Global Spice (0–3), and 9-Rule Reharmonization Grammar (ADR-003).
 */

import {
  formatChordSpec,
  isDominantQuality,
  isMinorQuality,
  normalizePitchClass,
} from './spelling';
import type {
  ChordQuality,
  ChordSpec,
  PitchClass,
  ReharmSuggestion,
  SpiceLevel,
} from './types';

function resolvesDownFifth(curr: ChordSpec, next: ChordSpec | undefined): boolean {
  if (!next) return false;
  return normalizePitchClass(curr.root - next.root) === 7;
}

function isMajorLike(q: ChordQuality): boolean {
  return q === 'maj' || q === 'maj7' || q === '6' || q === 'sus2';
}

function cloneChord(c: ChordSpec, patch: Partial<ChordSpec>): ChordSpec {
  const next: ChordSpec = {
    ...c,
    ...patch,
  };
  if (next.tensions && next.tensions.length === 0) {
    delete next.tensions;
  }
  if (!next.isAlt) {
    delete next.isAlt;
  }
  return next;
}

/**
 * Returns a concise harmonic function label for a chord relative to `tonic`.
 */
export function describeHarmonicRole(chord: ChordSpec, tonic: PitchClass): string {
  const rel = normalizePitchClass(chord.root - tonic);
  const minor = isMinorQuality(chord.quality);
  const dom = isDominantQuality(chord.quality);

  if (chord.quality === 'dim' || chord.quality === 'dim7') {
    return rel === 11 ? 'leading-tone dim' : 'passing diminished';
  }
  if (chord.quality === 'm7b5' && rel === 11) {
    return 'leading-tone half-dim';
  }

  switch (rel) {
    case 0:
      return dom ? 'tonic dominant' : 'tonic';
    case 1:
      return dom ? 'tritone sub' : 'neapolitan / lydian ♭II';
    case 2:
      return minor || chord.quality === 'm7b5' ? 'predominant' : 'secondary dominant';
    case 3:
      return 'borrowed ♭III';
    case 4:
      return minor ? 'mediant' : 'secondary dominant';
    case 5:
      return minor ? 'minor plagal' : 'subdominant';
    case 6:
      return 'passing tritone';
    case 7:
      return minor ? 'minor dominant' : 'dominant';
    case 8:
      return 'borrowed ♭VI';
    case 9:
      return minor ? 'submediant' : 'secondary dominant';
    case 10:
      return minor ? 'borrowed ♭vii' : 'backdoor';
    case 11:
      return minor ? 'leading-tone' : 'chromatic VII';
    default:
      return 'chromatic color';
  }
}

/**
 * Evaluates all 9 contextual (prev, curr, next) reharmonization rules at `index`
 * and returns ranked suggestions for the Chord Inspector.
 */
export function suggestReharms(
  chords: readonly ChordSpec[],
  index: number,
  tonic: PitchClass,
  loop = true,
): ReharmSuggestion[] {
  if (index < 0 || index >= chords.length) return [];

  const n = chords.length;
  const curr = chords[index];
  const next =
    index + 1 < n ? chords[index + 1] : loop && n > 1 ? chords[0] : undefined;
  const rel = normalizePitchClass(curr.root - tonic);
  const nextRel = next ? normalizePitchClass(next.root - tonic) : undefined;
  const dom = isDominantQuality(curr.quality);
  const minor = isMinorQuality(curr.quality);
  const down5 = resolvesDownFifth(curr, next);
  const nextIsMinor = next ? isMinorQuality(next.quality) : false;
  const nextIsMajor = next ? isMajorLike(next.quality) : false;
  const beats = curr.beats ?? 4;

  const suggestions: ReharmSuggestion[] = [];
  const push = (
    rule: ReharmSuggestion['rule'],
    suffixId: string,
    titlePrefix: string,
    rationale: string,
    replacement: ChordSpec[],
    priority: number,
  ) => {
    const sym = replacement
      .map((r, idx) => {
        const afterRoot =
          idx + 1 < replacement.length ? replacement[idx + 1].root : next?.root;
        return formatChordSpec(r, tonic, 'symbol', afterRoot);
      })
      .join(' → ');
    suggestions.push({
      id: `${rule}:${suffixId}`,
      rule,
      label: `${titlePrefix} (${sym})`,
      rationale,
      replacement,
      priority,
    });
  };

  // 1. dom-to-minor-alt: V7 or secondary dom resolving down a 5th to a minor chord
  if (down5 && nextIsMinor && (dom || isMajorLike(curr.quality))) {
    if (!curr.isAlt) {
      push(
        'dom-to-minor-alt',
        'alt',
        'Altered Dom',
        'b9/#9/#11/b13 upper tensions resolve chromatically into the minor target.',
        [cloneChord(curr, { quality: '7', tensions: undefined, isAlt: true })],
        96,
      );
    }
    push(
      'dom-to-minor-alt',
      'b9b13',
      'Mixolydian ♭9♭13',
      'Harmonic-minor dominant color with smooth half-step voice leading to the minor 5th & root.',
      [cloneChord(curr, { quality: '7', tensions: ['b9', 'b13'], isAlt: false })],
      88,
    );
  }

  // 2. dom-to-major-nat: Dominant resolving down a 5th to a major chord
  if (down5 && nextIsMajor && (dom || rel === 7)) {
    push(
      'dom-to-major-nat',
      '13',
      'Dominant 13',
      'Natural 9 and 13 add warm Mixolydian resonance resolving cleanly into major.',
      [cloneChord(curr, { quality: '7', tensions: ['9', '13'], isAlt: false })],
      86,
    );
    push(
      'dom-to-major-nat',
      '13sus4',
      'Gospel 13sus4',
      'Suspends the 3rd into the 4th for an open, floating pre-resolution dominant.',
      [cloneChord(curr, { quality: '7sus4', tensions: ['9', '13'], isAlt: false })],
      75,
    );
  }

  // 3. tritone-sub: Dominant resolving down a 5th -> bII9#11 (or bIImaj7#11 into I)
  if (down5 && (dom || (rel === 7 && !minor))) {
    const subRoot = normalizePitchClass(curr.root + 6);
    push(
      'tritone-sub',
      'dom-sub',
      'Tritone Sub',
      'Shares the exact 3rd–7th guide-tone tritone while creating chromatic half-step bass motion.',
      [
        cloneChord(curr, {
          root: subRoot,
          quality: '7',
          tensions: ['9', '#11'],
          isAlt: false,
          bass: undefined,
        }),
      ],
      92,
    );
    if (nextRel === 0) {
      push(
        'tritone-sub',
        'lydian-sub',
        'Phrygian ♭IImaj7♯11',
        'Neo-soul/cinematic half-step Lydian slide into the tonic.',
        [
          cloneChord(curr, {
            root: subRoot,
            quality: 'maj7',
            tensions: ['#11'],
            isAlt: false,
            bass: undefined,
          }),
        ],
        72,
      );
    }
  }

  // 4. passing-dim: III->VI maj/dom OR whole-step root motion (I->ii, IV->V, iii->ii)
  if (next) {
    const stepUp = normalizePitchClass(next.root - curr.root);
    if (rel === 4 && !minor && nextRel === 9 && !isMinorQuality(next.quality)) {
      const dimRoot = normalizePitchClass(tonic + 6); // #IV°7
      push(
        'passing-dim',
        'sharp-iv-dim',
        'Passing ♯IV°7',
        'Chromatic diminished connector between III and VI.',
        [
          cloneChord(curr, { beats: beats / 2 }),
          { root: dimRoot, quality: 'dim7', beats: beats / 2 },
        ],
        84,
      );
    } else if (stepUp === 2 && curr.quality !== 'dim7') {
      const dimRoot = normalizePitchClass(curr.root + 1);
      push(
        'passing-dim',
        'asc-dim',
        'Ascending °7',
        'Splits the bar with a chromatic ascending diminished 7th leading by half-step into the next root.',
        [
          cloneChord(curr, { beats: beats / 2 }),
          { root: dimRoot, quality: 'dim7', beats: beats / 2 },
        ],
        80,
      );
    } else if (stepUp === 10 && curr.quality !== 'dim7') {
      const dimRoot = normalizePitchClass(curr.root + 11);
      push(
        'passing-dim',
        'desc-dim',
        'Descending °7',
        'Splits the bar with a chromatic descending diminished 7th sliding smoothly into the next chord.',
        [
          cloneChord(curr, { beats: beats / 2 }),
          { root: dimRoot, quality: 'dim7', beats: beats / 2 },
        ],
        78,
      );
    }
  }

  // 5. backdoor-bVII: IV/iv before V or I, or V7 -> I
  if (nextRel === 0 && (rel === 7 || rel === 5)) {
    const b7Root = normalizePitchClass(tonic + 10);
    const ivRoot = normalizePitchClass(tonic + 5);
    if (rel === 7) {
      push(
        'backdoor-bVII',
        'bvii9',
        'Backdoor ♭VII9',
        'Replaces the authentic V7 cadence with a warm whole-step neo-soul/jazz backdoor resolution.',
        [
          cloneChord(curr, {
            root: b7Root,
            quality: '7',
            tensions: ['9', '#11'],
            isAlt: false,
            bass: undefined,
          }),
        ],
        87,
      );
    } else {
      push(
        'backdoor-bVII',
        'iv-bvii',
        'Backdoor iv7 → ♭VII9',
        'Classic minor-iv to ♭VII9 backdoor turnaround into the tonic.',
        [
          { root: ivRoot, quality: 'min7', beats: beats / 2 },
          { root: b7Root, quality: '7', tensions: ['9'], beats: beats / 2 },
        ],
        85,
      );
    }
  } else if (rel === 5 && nextRel === 7) {
    const b7Root = normalizePitchClass(tonic + 10);
    push(
      'backdoor-bVII',
      'bvii-maj7',
      'Modal ♭VIImaj7',
      'Borrows ♭VIImaj7 before the dominant for a wide Mixolydian lift.',
      [
        cloneChord(curr, {
          root: b7Root,
          quality: 'maj7',
          tensions: ['9'],
          isAlt: false,
          bass: undefined,
        }),
      ],
      76,
    );
  }

  // 6. lydian-sharp11: Major chord on IV, bII, or bVI
  if (isMajorLike(curr.quality) && (rel === 5 || rel === 1 || rel === 8)) {
    push(
      'lydian-sharp11',
      'maj9s11',
      'Lydian ♯11',
      'Replaces the avoid-note 4th with a luminous ♯11 extension.',
      [cloneChord(curr, { quality: 'maj7', tensions: ['9', '#11'], isAlt: false })],
      83,
    );
  }

  // 7. minor-color-9-11: Minor chord on ii, vi, i (9, 11) or iii (11 only)
  if ((curr.quality === 'min' || curr.quality === 'min7') && (rel === 2 || rel === 9 || rel === 0)) {
    push(
      'minor-color-9-11',
      'm11',
      'Dorian m11',
      'Adds open 9th and 11th quartal shimmer without muddying the minor 3rd.',
      [cloneChord(curr, { quality: 'min7', tensions: ['9', '11'], isAlt: false })],
      81,
    );
  } else if ((curr.quality === 'min' || curr.quality === 'min7') && rel === 4) {
    push(
      'minor-color-9-11',
      'iii11',
      'Phrygian-Safe m11',
      'Adds the 11th while omitting the 9th to avoid a harsh Phrygian ♭9 clash.',
      [cloneChord(curr, { quality: 'min7', tensions: ['11'], isAlt: false })],
      79,
    );
  }

  // 8. minor-plagal: IV -> I (major) -> ivm6 / ivm9
  if (rel === 5 && isMajorLike(curr.quality) && nextRel === 0 && nextIsMajor) {
    push(
      'minor-plagal',
      'ivm6',
      'Minor Plagal iv6',
      'Lowers the 3rd of IV for the bittersweet ♭6 → 5 descending voice-leading sigh into I.',
      [cloneChord(curr, { quality: 'min6', tensions: undefined, isAlt: false })],
      90,
    );
    push(
      'minor-plagal',
      'ivm9',
      'Minor Plagal iv9',
      'Lush minor-subdominant 9th borrowing from the parallel minor.',
      [cloneChord(curr, { quality: 'min7', tensions: ['9'], isAlt: false })],
      82,
    );
  }

  // 9. sec-dom-upgrade: iii->vi, vi->ii, ii->V -> secondary dominant
  if (minor && down5 && (rel === 4 || rel === 9 || rel === 2)) {
    if (nextIsMinor) {
      push(
        'sec-dom-upgrade',
        'sec-alt',
        'Secondary Dom (alt)',
        'Turns a diatonic minor step into an active secondary dominant pulling strongly into the next minor chord.',
        [cloneChord(curr, { quality: '7', tensions: undefined, isAlt: true })],
        89,
      );
    } else {
      push(
        'sec-dom-upgrade',
        'sec-9',
        'Secondary Dom (9)',
        'Upgrades the predominant minor chord into a bright V/V secondary dominant.',
        [cloneChord(curr, { quality: '7', tensions: ['9', '13'], isAlt: false })],
        89,
      );
    }
  }

  // Deduplicate by label & sort by descending priority
  const seen = new Set<string>();
  return suggestions
    .filter((s) => {
      if (seen.has(s.label)) return false;
      seen.add(s.label);
      return true;
    })
    .sort((a, b) => b.priority - a.priority);
}

/**
 * Applies a global Spice Level (0..3) across an entire progression:
 * - 0: Plain Triads
 * - 1: Diatonic & Functional 7ths
 * - 2: Contextual Color & Extensions
 * - 3: Contextual Jazz Reharmonization
 */
export function applySpice(
  chords: readonly ChordSpec[],
  tonic: PitchClass,
  level: SpiceLevel,
  loop = true,
): ChordSpec[] {
  if (chords.length === 0) return [];
  const n = chords.length;

  // Level 0: Plain triads
  if (level === 0) {
    return chords.map((c) => {
      let q: ChordQuality = c.quality;
      switch (c.quality) {
        case 'maj7':
        case '6':
        case '7':
          q = 'maj';
          break;
        case 'min7':
        case 'min6':
        case 'minMaj7':
          q = 'min';
          break;
        case 'dim7':
        case 'm7b5':
          q = 'dim';
          break;
        case 'aug7':
          q = 'aug';
          break;
        case '7sus4':
          q = 'sus4';
          break;
      }
      return cloneChord(c, { quality: q, tensions: undefined, isAlt: false });
    });
  }

  // Level 1: Clean 7th chords
  const level1: ChordSpec[] = chords.map((c, i) => {
    const rel = normalizePitchClass(c.root - tonic);
    const next = i + 1 < n ? chords[i + 1] : loop && n > 1 ? chords[0] : undefined;
    const down5 = resolvesDownFifth(c, next);
    let q: ChordQuality = c.quality;

    if (q === 'maj') {
      q = rel === 7 || rel === 10 || (down5 && rel !== 0 && rel !== 5) ? '7' : 'maj7';
    } else if (q === 'min') {
      q = 'min7';
    } else if (q === 'dim') {
      q = rel === 11 ? 'm7b5' : 'dim7';
    } else if (q === 'sus4') {
      q = '7sus4';
    } else if (q === 'aug') {
      q = 'aug7';
    }
    return cloneChord(c, { quality: q, tensions: undefined, isAlt: false });
  });

  if (level === 1) return level1;

  // Level 2: Contextual Color & Extensions
  const level2: ChordSpec[] = level1.map((c, i) => {
    const rel = normalizePitchClass(c.root - tonic);
    const next = i + 1 < n ? level1[i + 1] : loop && n > 1 ? level1[0] : undefined;
    const down5 = resolvesDownFifth(c, next);
    const nextIsMinor = next ? isMinorQuality(next.quality) : false;

    if (isDominantQuality(c.quality)) {
      if (down5 && nextIsMinor) {
        return cloneChord(c, { tensions: ['b9', 'b13'], isAlt: false });
      }
      if (rel === 10 || rel === 1) {
        return cloneChord(c, { tensions: ['9', '#11'], isAlt: false });
      }
      return cloneChord(c, { tensions: ['9', '13'], isAlt: false });
    }

    if (c.quality === 'maj7') {
      if (rel === 5 || rel === 1 || rel === 8) {
        return cloneChord(c, { tensions: ['9', '#11'] });
      }
      return cloneChord(c, { tensions: ['9'] });
    }

    if (c.quality === 'min7') {
      if (rel === 4) {
        return cloneChord(c, { tensions: ['11'] }); // Avoid Phrygian b9 on iii
      }
      return cloneChord(c, { tensions: ['9', '11'] });
    }

    return c;
  });

  if (level === 2) return level2;

  // Level 3: Contextual Jazz Reharmonization
  return level2.map((c, i) => {
    const rel = normalizePitchClass(c.root - tonic);
    const prev = i > 0 ? level2[i - 1] : loop && n > 1 ? level2[n - 1] : undefined;
    const next = i + 1 < n ? level2[i + 1] : loop && n > 1 ? level2[0] : undefined;
    const down5 = resolvesDownFifth(c, next);
    const nextRel = next ? normalizePitchClass(next.root - tonic) : undefined;
    const nextIsMinor = next ? isMinorQuality(next.quality) : false;
    const nextIsMajor = next ? isMajorLike(next.quality) : false;

    // 1. Dominant resolving to minor -> full 7alt
    if (isDominantQuality(c.quality) && down5 && nextIsMinor) {
      return cloneChord(c, { quality: '7', tensions: undefined, isAlt: true });
    }

    // 2. Secondary dominant upgrade on iii->vi or vi->ii
    if (c.quality === 'min7' && down5 && (rel === 4 || rel === 9) && nextIsMinor) {
      return cloneChord(c, { quality: '7', tensions: undefined, isAlt: true });
    }

    // 3. Tritone sub on V7 -> I when preceded by ii7 (classic jazz ii - bII9#11 - I)
    if (
      isDominantQuality(c.quality) &&
      rel === 7 &&
      nextRel === 0 &&
      prev &&
      normalizePitchClass(prev.root - tonic) === 2
    ) {
      return cloneChord(c, {
        root: normalizePitchClass(c.root + 6),
        quality: '7',
        tensions: ['9', '#11'],
        isAlt: false,
        bass: undefined,
      });
    }

    // 4. Minor plagal on IV -> I
    if (rel === 5 && isMajorLike(c.quality) && nextRel === 0 && nextIsMajor) {
      return cloneChord(c, { quality: 'min6', tensions: undefined, isAlt: false });
    }

    return c;
  });
}
