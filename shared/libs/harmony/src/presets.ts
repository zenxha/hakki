/**
 * 12 curated, transposable harmonic presets across Pop/Neo-Soul,
 * Jazz Standards, and Cycles/Labs.
 */

import { parseProgression } from './parser';
import type { PitchClass, Preset, PresetCategory, SpiceLevel, VoicingStyle } from './types';

export const PRESET_CATEGORIES: ReadonlyArray<{ id: PresetCategory; label: string }> = [
  { id: 'pop-neo-soul', label: 'Pop & Neo-Soul' },
  { id: 'jazz-standards', label: 'Jazz Standards' },
  { id: 'cycles-labs', label: 'Cycles & Labs' },
];

interface PresetSeed {
  id: string;
  name: string;
  category: PresetCategory;
  description: string;
  defaultTonic: PitchClass;
  defaultTempo: number;
  defaultStyle: VoicingStyle;
  defaultSpice: SpiceLevel;
  beatsPerBar: number;
  progression: string;
}

const PRESET_SEEDS: readonly PresetSeed[] = [
  {
    id: 'royal-road',
    name: 'Royal Road',
    category: 'pop-neo-soul',
    description: 'J-pop & city-pop staple (IVmaj7 → V7 → iii7 → vi7) with yearning upward resolution.',
    defaultTonic: 0, // C
    defaultTempo: 96,
    defaultStyle: 'smooth',
    defaultSpice: 2,
    beatsPerBar: 4,
    progression: '| IVmaj7 | V7 | iii7 | vi7 |',
  },
  {
    id: 'just-the-two-of-us',
    name: 'Just the Two of Us',
    category: 'pop-neo-soul',
    description: 'Soulful secondary-dominant turnaround into the relative minor.',
    defaultTonic: 8, // A♭
    defaultTempo: 92,
    defaultStyle: 'rootless',
    defaultSpice: 2,
    beatsPerBar: 4,
    progression: '| IVmaj7 III7 | vi7:2 v7:1 I7:1 | IVmaj7 III7 | vi7 |',
  },
  {
    id: 'backdoor-neo-soul',
    name: 'Backdoor Neo-Soul',
    category: 'pop-neo-soul',
    description: 'Lush minor-iv to ♭VII9♯11 backdoor cadence with floating major-9th color.',
    defaultTonic: 3, // E♭
    defaultTempo: 82,
    defaultStyle: 'rootless',
    defaultSpice: 2,
    beatsPerBar: 4,
    progression: '| Imaj9 | IVmaj9#11 | iv9 bVII9#11 | Imaj9 |',
  },
  {
    id: 'pop-axis',
    name: 'Pop Axis',
    category: 'pop-neo-soul',
    description: 'The universal four-chord axis (I → V → vi → IV) ready for spice & reharm.',
    defaultTonic: 0, // C
    defaultTempo: 100,
    defaultStyle: 'smooth',
    defaultSpice: 1,
    beatsPerBar: 4,
    progression: '| I | V | vi | IV |',
  },
  {
    id: 'autumn-leaves',
    name: 'Autumn Leaves',
    category: 'jazz-standards',
    description: 'Major-to-relative-minor diatonic 4ths cascade with altered dominant resolution.',
    defaultTonic: 10, // B♭
    defaultTempo: 112,
    defaultStyle: 'rootless',
    defaultSpice: 2,
    beatsPerBar: 4,
    progression: '| ii7 | V7 | Imaj7 | IVmaj7 | viiø7 | III7alt | vi7 | vi7 |',
  },
  {
    id: 'giant-steps',
    name: 'Giant Steps',
    category: 'jazz-standards',
    description: 'Coltrane symmetric major-third tonal-center shifts (B → G → E♭).',
    defaultTonic: 11, // B
    defaultTempo: 148,
    defaultStyle: 'shell',
    defaultSpice: 1,
    beatsPerBar: 4,
    progression: '| Imaj7 bIII7 | bVImaj7 VII7 | IIImaj7 | bvii7 bIII7 | bVImaj7 VII7 | IIImaj7 V7 | Imaj7 | ii7 V7 |',
  },
  {
    id: 'rhythm-changes-a',
    name: 'Rhythm Changes (A)',
    category: 'jazz-standards',
    description: 'Classic bebop I–vi–ii–V turnaround with secondary dominant bridge.',
    defaultTonic: 10, // B♭
    defaultTempo: 132,
    defaultStyle: 'drop2',
    defaultSpice: 2,
    beatsPerBar: 4,
    progression: '| Imaj7 vi7 | ii7 V7 | iii7 VI7 | ii7 V7 |',
  },
  {
    id: 'bird-blues',
    name: 'Bird Blues',
    category: 'jazz-standards',
    description: 'Charlie Parker chromatic ii–V cascade descending into the IV7 chord.',
    defaultTonic: 5, // F
    defaultTempo: 120,
    defaultStyle: 'rootless',
    defaultSpice: 2,
    beatsPerBar: 4,
    progression: '| Imaj7 | viiø7 III7alt | vi7 II7 | v7 I7 | IV7 | iv7 bVII7 | iii7 VI7 | ii7 V7 |',
  },
  {
    id: 'minor-ii-v-i',
    name: 'Minor Cadence (viiø7–III7–vi)',
    category: 'jazz-standards',
    description: 'Colloquially "minor ii–V–i" — strictly viiø7 → III7alt → vi relative to Ionian I.',
    defaultTonic: 3, // E♭ (Ionian reference for Cm: Dø7 → G7alt → Cm9 → Cm6)
    defaultTempo: 96,
    defaultStyle: 'rootless',
    defaultSpice: 2,
    beatsPerBar: 4,
    progression: '| viiø7 | III7alt | vi9 | vi6 |',
  },
  {
    id: 'diatonic-cycle-fourths',
    name: 'Diatonic Cycle of Fourths',
    category: 'cycles-labs',
    description: 'Full 7-chord diatonic root movement by 4ths — ideal voice-leading stress test.',
    defaultTonic: 0, // C
    defaultTempo: 104,
    defaultStyle: 'drop2',
    defaultSpice: 1,
    beatsPerBar: 4,
    progression: '| Imaj7 | IVmaj7 | viiø7 | iii7 | vi7 | ii7 | V7 | Imaj7 |',
  },
  {
    id: 'dominant-cycle-turnaround',
    name: 'Dominant Cycle Turnaround',
    category: 'cycles-labs',
    description: 'Extended chain of secondary dominants (III7 → VI7 → II7 → V7) with guide-tone descent.',
    defaultTonic: 0, // C
    defaultTempo: 108,
    defaultStyle: 'rootless',
    defaultSpice: 2,
    beatsPerBar: 4,
    progression: '| III7 | VI7 | II7 | V7 |',
  },
  {
    id: 'tritone-passing-dim-lab',
    name: 'Tritone & Passing Dim Lab',
    category: 'cycles-labs',
    description: 'Chromatic ascending/descending °7 connectors resolving via a ♭II9♯11 tritone sub.',
    defaultTonic: 0, // C
    defaultTempo: 92,
    defaultStyle: 'smooth',
    defaultSpice: 2,
    beatsPerBar: 4,
    progression: '| Imaj7 #I°7 | ii7 #II°7 | iii7 bIII°7 | ii7 bII9#11 |',
  },
];

export const PRESETS: readonly Preset[] = PRESET_SEEDS.map((seed) => {
  const parsed = parseProgression(seed.progression, {
    tonic: seed.defaultTonic,
    beatsPerBar: seed.beatsPerBar,
  });
  return {
    ...seed,
    chords: parsed.chords,
  };
});

export function getPresetById(id: string): Preset | undefined {
  return PRESETS.find((p) => p.id === id);
}
