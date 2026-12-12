import { describe, expect, it } from 'vitest';
import { analyzeAudio, DEMO_TRACKS } from '../src/analyze';

describe('End-to-End Pipeline Proof — All 3 Built-In Demo Tracks', () => {
  it('Demo 1 (Solo Piano Etude) auto-routes to piano and extracts polyphonic MIDI notes', () => {
    const demo = DEMO_TRACKS.find((d) => d.id === 'piano-etude')!;
    const res = analyzeAudio(demo.generate(), 'auto');

    expect(res.activeMode).toBe('piano');
    expect(res.classification.mode).toBe('piano');
    expect(res.notes.length).toBeGreaterThanOrEqual(14);
    expect(res.notes.length).toBeLessThanOrEqual(18);
  });

  it('Demo 2 (Royal Road Mix) auto-routes to chords and extracts C major IV → V → iii → vi', () => {
    const demo = DEMO_TRACKS.find((d) => d.id === 'royal-road')!;
    const res = analyzeAudio(demo.generate(), 'auto');

    expect(res.activeMode).toBe('chords');
    expect(res.classification.mode).toBe('chords');
    expect(res.harmony.key.label).toBe('C major');
    expect(res.harmony.chords.map((c) => c.roman)).toEqual(['IV', 'V', 'iii', 'vi']);
  });

  it('Demo 3 (Velvet ii-V-I) auto-routes to chords and extracts E♭ major ii7 → V7 → Imaj7', () => {
    const demo = DEMO_TRACKS.find((d) => d.id === 'jazz-eb')!;
    const res = analyzeAudio(demo.generate(), 'auto');

    expect(res.activeMode).toBe('chords');
    expect(res.classification.mode).toBe('chords');
    expect(res.harmony.key.label).toBe('E♭ major');
    expect(res.harmony.chords.map((c) => c.roman)).toEqual(['ii7', 'V7', 'Imaj7']);
  });
});
