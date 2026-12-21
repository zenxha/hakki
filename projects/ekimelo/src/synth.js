/**
 * EkiMelo Hardware Synth Variation & Tokyo Platform PA Acoustics Engine.
 * Pure Web Audio API DSP featuring true 6-operator Yamaha DX7 Algorithm 5
 * Phase-Modulation synthesis (3 parallel carrier-modulator stacks, exact
 * Bessel-series Op 6 self-feedback, DX7 keyboard level scaling, and DX7II/SPX90
 * stereo chorus) alongside Roland SC-88Pro, Toyo Media Links ROM, UNI-PEX,
 * Sound Factory, and JNR Electromechanical Bell models.
 */

import { midiToFreq } from './midi.js';
import { BUILTIN_DX7_VOICES } from './dx7/sysex.js';
import { renderNotesOffline } from './dx7/engine.js';

export const SYNTH_PRESETS = [
  {
    id: 'dx7-mki',
    nameJa: 'YAMAHA DX7 Mark I (.syx)',
    nameEn: 'DX7 Mark I (Dexed / .syx)',
    era: '1983–1996',
    badge: 'SYX',
    defaultTremolo: 0.0,
    desc: 'Bit-accurate YM21280 6-op FM · drop any .syx (e.g. Melodrama)',
  },
  {
    id: 'dx7-bell',
    nameJa: 'YAMAHA DX7 Crystal',
    nameEn: 'FM Bell (DX7)',
    era: '1989–1996',
    badge: 'DX7',
    defaultTremolo: 0.0,
    desc: 'Yamaha DX7 · JR-SH series & 1989 chimes',
  },
  {
    id: 'dx7-ep',
    nameJa: 'YAMAHA DX7 E.PIANO 1',
    nameEn: 'Electric Piano (DX7)',
    era: '1983–1995',
    badge: 'EP1',
    defaultTremolo: 0.0,
    desc: 'Yamaha DX7 · warm FM tines + chorus',
  },
  {
    id: 'sc88-pcm',
    nameJa: 'Roland SC-88Pro',
    nameEn: 'Celesta & Vibes (SC-88)',
    era: '1993–2010',
    badge: 'PCM',
    defaultTremolo: 0.1,
    desc: 'Roland SC-88Pro · 1990s Switch modules',
  },
  {
    id: 'toyo-rom',
    nameJa: '東洋メディアリンクス ROM',
    nameEn: 'Bell Harp (Toyo)',
    era: '1991–2025',
    badge: 'ROM',
    defaultTremolo: 0.0,
    desc: 'Toyo Media Links · Water Crown, Verde Rayo',
  },
  {
    id: 'unipex-chime',
    nameJa: 'ユニペックス 標準音源',
    nameEn: 'Marimba Chime (UNI-PEX)',
    era: '1990–2025',
    badge: 'UNP',
    defaultTremolo: 0.0,
    desc: 'UNI-PEX · Haru & Seseragi',
  },
  {
    id: 'unipex-tremolo',
    nameJa: 'ユニペックス トレモロ',
    nameEn: 'Tremolo Chime (UNI-PEX)',
    era: '1993–2025',
    badge: 'TRM',
    defaultTremolo: 0.75,
    desc: 'UNI-PEX · 9.4 Hz tremolo (Haru Echo)',
  },
  {
    id: 'sound-factory',
    nameJa: 'テイチク / Sound Factory',
    nameEn: 'Bell + Pad (Sound Factory)',
    era: '1996–2025',
    badge: 'SF',
    defaultTremolo: 0.12,
    desc: 'Teichiku / Sound Factory · Shinjuku & Shibuya',
  },
  {
    id: 'departure-bell',
    nameJa: '電磁式 発車ベル',
    nameEn: 'Station Bell (JNR)',
    era: '1950s–2024',
    badge: 'BELL',
    defaultTremolo: 0.0,
    desc: 'Electromechanical gong · pre-1989 Tokyo',
  },
];

export const SYNTH_PRESETS_BY_ID = Object.fromEntries(SYNTH_PRESETS.map((p) => [p.id, p]));

/**
 * Soft saturation curve for TOA/National platform horn PA amp modeling.
 */
function makeDriveCurve(amount = 10) {
  const n = 256;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

/**
 * Synthesize stereo impulse responses:
 * - 'platform': semi-open Tokyo concrete station canopy slapback + diffuse concrete tail
 * - 'studio': short, silky Yamaha SPX90-style stereo hall shimmer (very subtle)
 */
function createImpulse(ctx, mode = 'platform') {
  const sr = ctx.sampleRate;
  const duration = mode === 'platform' ? 1.35 : 0.85;
  const len = Math.floor(sr * duration);
  const buf = ctx.createBuffer(2, len, sr);
  const taps = mode === 'platform'
    ? [
        { ms: 18, gain: 0.55 },
        { ms: 46, gain: 0.36 },
        { ms: 84, gain: 0.24 },
        { ms: 132, gain: 0.14 },
      ]
    : [
        { ms: 14, gain: 0.24 },
        { ms: 31, gain: 0.16 },
        { ms: 54, gain: 0.10 },
      ];

  let seed = mode === 'platform' ? 0x517cc1b7 : 0x27d4eb2d;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    let lp = 0;
    const damp = mode === 'platform' ? 0.62 : 0.45;
    const decayRate = mode === 'platform' ? 3.8 : 5.4;
    const tailAmp = mode === 'platform' ? 0.42 : 0.24;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const decay = Math.exp(-t * decayRate);
      const raw = rand();
      lp = lp * damp + raw * (1 - damp);
      data[i] = lp * decay * tailAmp;
    }
    for (const tap of taps) {
      const idx = Math.floor(((tap.ms + ch * 4.5) / 1000) * sr);
      if (idx < len) {
        data[idx] += tap.gain * (ch === 0 ? 1 : 0.92);
      }
    }
  }
  return buf;
}

/**
 * Exact Fourier series (Bessel J_n(n*beta)) of a DX7 self-feedback sine operator
 * y(t) = sin(wt + beta * y(t)) for beta ~ 0.72 (DX7 feedback level 5–6).
 */
function createDX7FeedbackWave(ctx) {
  const real = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const imag = new Float32Array([0, 1.0, 0.36, 0.16, 0.075, 0.036, 0.017, 0.008, 0.004]);
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

/**
 * DX7 Keyboard Level Scaling: smoothly attenuates FM modulation index on upper notes
 * so high registers stay crystalline and bell-like instead of harsh/aliased.
 */
function dx7KeyScale(midi) {
  if (midi <= 60) return 1.0;
  return Math.max(0.26, Math.pow(0.955, midi - 60));
}

export class EkiMeloSynth {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.voiceBus = null;
    this.dx7ChorusIn = null;
    this.analyser = null;
    this.fbWave = null;

    // Acoustic routing nodes
    this.dryGain = null;
    this.studioRevGain = null;
    this.paInput = null;
    this.paWetGain = null;
    this.ambienceNode = null;
    this.ambienceGain = null;

    // Playback state
    this.activeStops = [];
    this.isPlaying = false;
    this.playSeq = 0;
    this.loopTimer = null;
    this.endTimer = null;
    this.playbackStartCtxTime = 0;
    this.currentDurationSec = 0;

    // Bit-accurate DX7 Mark I / Modern AudioWorklet state
    this.dx7Patch = BUILTIN_DX7_VOICES['sh-melodrama'];
    this.dx7EngineMode = 'mark1';
    this.dx7OctaveShift = 0;
    this.dx7Node = null;
    this.dx7TremGain = null;
    this.dx7TremDepth = null;
    this.dx7ReadyPromise = null;
    this.dx7WorkletFailed = false;

    this.currentConfig = {
      synthId: 'dx7-bell',
      pitchShift: 0,
      speedRatio: 1.0,
      tremoloDepth: 0.0,
      paMode: false,
      ambience: false,
      loop: false,
    };
  }

  setDx7Patch(unpacked156) {
    this.dx7Patch = new Uint8Array(unpacked156);
    if (this.dx7Node) {
      this.dx7Node.port.postMessage({ type: 'patch', patch: this.dx7Patch });
    }
  }

  setDx7EngineMode(mode) {
    this.dx7EngineMode = mode === 'modern' ? 'modern' : 'mark1';
    if (this.dx7Node) {
      this.dx7Node.port.postMessage({ type: 'engineMode', mode: this.dx7EngineMode });
    }
  }

  setDx7OctaveShift(octaves) {
    this.dx7OctaveShift = Math.max(-2, Math.min(2, Math.round(octaves || 0)));
  }

  setDx7OctaveShift(octaves) {
    this.dx7OctaveShift = Math.max(-2, Math.min(2, Math.round(octaves || 0)));
  }

  applyDx7Tremolo(depth) {
    if (!this.ctx || !this.dx7TremGain || !this.dx7TremDepth) return;
    const now = this.ctx.currentTime;
    const d = Math.max(0, Math.min(1, depth ?? 0));
    const amt = d <= 0.02 ? 0 : d * 0.42;
    this.dx7TremGain.gain.setTargetAtTime(1 - amt, now, 0.02);
    this.dx7TremDepth.gain.setTargetAtTime(amt, now, 0.02);
  }

  ensureDx7Worklet() {
    const ctx = this.ensureContext();
    if (this.dx7Node) return Promise.resolve(this.dx7Node);
    if (this.dx7WorkletFailed || !ctx.audioWorklet) return Promise.resolve(null);
    if (this.dx7ReadyPromise) return this.dx7ReadyPromise;

    const moduleUrl = new URL('./dx7/worklet.js', import.meta.url);
    this.dx7ReadyPromise = ctx.audioWorklet
      .addModule(moduleUrl)
      .then(() => {
        const node = new AudioWorkletNode(ctx, 'dx7-worklet-processor', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });

        // Clean mono/stereo path into voiceBus with optional tremolo
        const tremGain = ctx.createGain();
        tremGain.gain.value = 1.0;

        const lfo = ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = 8.2;
        const lfoDepth = ctx.createGain();
        lfoDepth.gain.value = 0.0;
        lfo.connect(lfoDepth);
        lfoDepth.connect(tremGain.gain);
        lfo.start();

        node.connect(tremGain);
        tremGain.connect(this.voiceBus);

        this.dx7Node = node;
        this.dx7TremGain = tremGain;
        this.dx7TremDepth = lfoDepth;

        node.port.postMessage({ type: 'engineMode', mode: this.dx7EngineMode });
        node.port.postMessage({ type: 'patch', patch: this.dx7Patch });
        this.applyDx7Tremolo(this.currentConfig.tremoloDepth);
        return node;
      })
      .catch(() => {
        this.dx7WorkletFailed = true;
        this.dx7ReadyPromise = null;
        return null;
      });

    return this.dx7ReadyPromise;
  }

  async auditionDx7Note(midi = 69, durationSec = 0.55) {
    const ctx = this.ensureContext();
    if (this.isPlaying) return;
    const now = ctx.currentTime;
    this.voiceBus.gain.cancelScheduledValues(now);
    this.voiceBus.gain.setValueAtTime(1.0, now);

    const node = await this.ensureDx7Worklet();
    if (node) {
      node.port.postMessage({ type: 'patch', patch: this.dx7Patch });
      node.port.postMessage({ type: 'engineMode', mode: this.dx7EngineMode });
      const startFrame = Math.round((ctx.currentTime + 0.02) * ctx.sampleRate);
      const endFrame = startFrame + Math.round(durationSec * ctx.sampleRate);
      node.port.postMessage({
        type: 'schedule',
        events: [
          { frame: startFrame, kind: 'on', midi, velocity: 104 },
          { frame: endFrame, kind: 'off', midi, velocity: 0 },
        ],
      });
    } else {
      const pcm = renderNotesOffline(
        [{ midi, startSec: 0, durationSec, velocity: 104 }],
        this.dx7Patch,
        { sampleRate: ctx.sampleRate, engineMode: this.dx7EngineMode, tailSec: 0.9 }
      );
      const buf = ctx.createBuffer(1, pcm.length, ctx.sampleRate);
      buf.getChannelData(0).set(pcm);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.voiceBus);
      src.start(ctx.currentTime + 0.02);
    }
  }

  ensureContext() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return this.ctx;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    this.ctx = ctx;
    this.fbWave = createDX7FeedbackWave(ctx);

    // Voice summing bus (allows instantaneous conductor "butsugiri" cutoff!)
    this.voiceBus = ctx.createGain();
    this.voiceBus.gain.value = 1.0;

    // Dedicated Yamaha DX7II / SPX90 Stereo Chorus bus feeding voiceBus
    this.dx7ChorusIn = ctx.createGain();
    this.dx7ChorusIn.gain.value = 1.0;
    this.dx7ChorusIn.connect(this.voiceBus); // dry center

    const chorusMerger = ctx.createChannelMerger(2);
    const chorusWet = ctx.createGain();
    chorusWet.gain.value = 0.34;

    const makeChorusTap = (delayMs, depthMs, rateHz, channelIdx) => {
      const delay = ctx.createDelay(0.05);
      delay.delayTime.value = delayMs / 1000;
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = rateHz;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = depthMs / 1000;
      lfo.connect(lfoGain);
      lfoGain.connect(delay.delayTime);
      lfo.start();
      this.dx7ChorusIn.connect(delay);
      delay.connect(chorusMerger, 0, channelIdx);
    };
    makeChorusTap(11.5, 1.35, 0.58, 0);
    makeChorusTap(14.8, 1.45, 0.77, 1);
    chorusMerger.connect(chorusWet);
    chorusWet.connect(this.voiceBus);

    // Master dynamics compressor + output
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 12;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.004;
    comp.release.value = 0.14;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.8;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.75;

    // 1) Studio Direct Path + subtle SPX90 hall shimmer
    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = 1.0;
    this.voiceBus.connect(this.dryGain);
    this.dryGain.connect(comp);

    const studioRev = ctx.createConvolver();
    studioRev.buffer = createImpulse(ctx, 'studio');
    this.studioRevGain = ctx.createGain();
    this.studioRevGain.gain.value = 0.16;
    this.voiceBus.connect(studioRev);
    studioRev.connect(this.studioRevGain);
    this.studioRevGain.connect(comp);

    // 2) Tokyo Platform PA Horn Speaker Path (TOA / National Trumpet Speaker + Concrete Canopy Reverb)
    this.paInput = ctx.createGain();
    this.paInput.gain.value = 1.0;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 340;
    hp.Q.value = 0.9;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 4700;
    lp.Q.value = 0.8;

    const hornLow = ctx.createBiquadFilter();
    hornLow.type = 'peaking';
    hornLow.frequency.value = 920;
    hornLow.Q.value = 1.6;
    hornLow.gain.value = 5.5;

    const hornHigh = ctx.createBiquadFilter();
    hornHigh.type = 'peaking';
    hornHigh.frequency.value = 2350;
    hornHigh.Q.value = 2.1;
    hornHigh.gain.value = 7.0;

    const shaper = ctx.createWaveShaper();
    shaper.curve = makeDriveCurve(10);
    shaper.oversample = '2x';

    const paConvolver = ctx.createConvolver();
    paConvolver.buffer = createImpulse(ctx, 'platform');

    const paDirect = ctx.createGain();
    paDirect.gain.value = 0.72;
    const paReverb = ctx.createGain();
    paReverb.gain.value = 0.52;

    this.paWetGain = ctx.createGain();
    this.paWetGain.gain.value = 0.0;

    this.voiceBus.connect(this.paInput);
    this.paInput.connect(hp);
    hp.connect(lp);
    lp.connect(hornLow);
    hornLow.connect(hornHigh);
    hornHigh.connect(shaper);

    shaper.connect(paDirect);
    shaper.connect(paConvolver);
    paConvolver.connect(paReverb);

    paDirect.connect(this.paWetGain);
    paReverb.connect(this.paWetGain);
    this.paWetGain.connect(comp);

    comp.connect(this.masterGain);
    this.masterGain.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    this.applyAcoustics();
    return ctx;
  }

  setConfig(partial) {
    Object.assign(this.currentConfig, partial);
    if (this.ctx) {
      this.applyAcoustics();
      this.applyDx7Tremolo(this.currentConfig.tremoloDepth);
    }
  }

  applyAcoustics() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const pa = Boolean(this.currentConfig.paMode);
    this.dryGain.gain.setTargetAtTime(pa ? 0.04 : 1.0, now, 0.025);
    this.studioRevGain.gain.setTargetAtTime(pa ? 0.0 : 0.16, now, 0.025);
    this.paWetGain.gain.setTargetAtTime(pa ? 1.0 : 0.0, now, 0.025);
    this.updateAmbience(pa && this.currentConfig.ambience && this.isPlaying);
  }

  updateAmbience(active) {
    if (!this.ctx) return;
    if (active && !this.ambienceNode) {
      const sr = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, sr * 3, sr);
      const ch = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < ch.length; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        ch[i] = (b0 + b1 + b2) * 0.35;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 260;
      filter.Q.value = 0.6;

      const g = this.ctx.createGain();
      g.gain.value = 0.0001;
      g.gain.setTargetAtTime(0.09, this.ctx.currentTime, 0.25);

      src.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain);
      src.start();

      this.ambienceNode = src;
      this.ambienceGain = g;
    } else if (!active && this.ambienceNode) {
      const now = this.ctx.currentTime;
      try {
        this.ambienceGain.gain.setTargetAtTime(0.0001, now, 0.08);
        this.ambienceNode.stop(now + 0.3);
      } catch {
        // ignore
      }
      this.ambienceNode = null;
      this.ambienceGain = null;
    }
  }

  triggerRelayClick(now) {
    if (!this.ctx || !this.currentConfig.paMode) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.028);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
    osc.connect(g);
    g.connect(this.paInput);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  play(notes, options = {}) {
    const ctx = this.ensureContext();
    this.stop(false);

    const cfg = { ...this.currentConfig, ...options };
    this.currentConfig = cfg;
    this.applyAcoustics();

    const speed = Math.max(0.5, Math.min(1.6, cfg.speedRatio ?? 1.0));
    const pitchShift = cfg.pitchShift ?? 0;
    const synthId = cfg.synthId ?? 'dx7-bell';
    const tremoloDepth = Math.max(0, Math.min(1, cfg.tremoloDepth ?? 0));
    const onEnded = options.onEnded ?? null;

    const extraOctSt = synthId === 'dx7-mki' ? this.dx7OctaveShift * 12 : 0;
    const scaledNotes = notes.map((n) => ({
      ...n,
      midi: Math.max(12, Math.min(115, Math.round(n.midi + pitchShift + extraOctSt))),
      startSec: n.startSec / speed,
      durationSec: Math.max(0.045, n.durationSec / speed),
    }));

    const totalDur = scaledNotes.reduce((mx, n) => Math.max(mx, n.startSec + n.durationSec), 0);
    const tailPad = synthId === 'departure-bell' ? 0.25 : 0.85;

    this.isPlaying = true;
    const seq = ++this.playSeq;
    this.currentDurationSec = totalDur;
    this.applyAcoustics();
    this.applyDx7Tremolo(tremoloDepth);

    const scheduleTimers = () => {
      if (this.currentConfig.loop) {
        const loopGapMs = Math.max(200, (totalDur + 0.18) * 1000);
        this.loopTimer = setTimeout(() => {
          if (this.isPlaying && this.playSeq === seq && this.currentConfig.loop) {
            scheduleChorus();
          }
        }, loopGapMs);
      } else {
        this.endTimer = setTimeout(() => {
          if (this.isPlaying && this.playSeq === seq) {
            this.isPlaying = false;
            this.updateAmbience(false);
            if (onEnded) onEnded();
          }
        }, (totalDur + tailPad) * 1000);
      }
    };

    const scheduleDx7Chorus = async () => {
      const node = await this.ensureDx7Worklet();
      if (!this.isPlaying || this.playSeq !== seq) return;

      const now = ctx.currentTime + 0.04;
      this.playbackStartCtxTime = now;
      this.voiceBus.gain.cancelScheduledValues(now);
      this.voiceBus.gain.setValueAtTime(1.0, now);
      this.triggerRelayClick(now - 0.015);

      if (node) {
        const sr = ctx.sampleRate;
        const baseFrame = Math.round(now * sr);
        const events = [];
        for (const n of scaledNotes) {
          if (n.voice === 'bell') {
            this.synthDepartureBell(ctx, midiToFreq(n.midi), now + n.startSec, n.durationSec, Math.max(0.18, Math.min(1.0, (n.velocity ?? 96) / 127)));
            continue;
          }
          const onFrame = baseFrame + Math.round(n.startSec * sr);
          const offFrame = baseFrame + Math.round((n.startSec + n.durationSec) * sr);
          events.push({ frame: onFrame, kind: 'on', midi: n.midi, velocity: n.velocity ?? 100 });
          events.push({ frame: Math.max(onFrame + 1, offFrame), kind: 'off', midi: n.midi, velocity: 0 });
        }
        node.port.postMessage({ type: 'engineMode', mode: this.dx7EngineMode });
        node.port.postMessage({ type: 'patch', patch: this.dx7Patch });
        node.port.postMessage({ type: 'schedule', events });
      } else {
        // Offline fallback using the exact same bit-accurate DX7 engine
        const pcm = renderNotesOffline(scaledNotes, this.dx7Patch, {
          sampleRate: ctx.sampleRate,
          engineMode: this.dx7EngineMode,
          tailSec: tailPad + 0.3,
        });
        const buf = ctx.createBuffer(1, pcm.length, ctx.sampleRate);
        buf.getChannelData(0).set(pcm);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        this.connectOutput(ctx, src, now, now + pcm.length / ctx.sampleRate, tremoloDepth, 8.2);
        src.start(now);
        this.registerStop(src);
      }

      scheduleTimers();
    };

    const scheduleChorus = () => {
      if (!this.isPlaying || this.playSeq !== seq) return;

      if (synthId === 'dx7-mki') {
        scheduleDx7Chorus();
        return;
      }

      const now = ctx.currentTime + 0.035;
      this.playbackStartCtxTime = now;
      this.voiceBus.gain.cancelScheduledValues(now);
      this.voiceBus.gain.setValueAtTime(1.0, now);
      this.triggerRelayClick(now - 0.015);

      for (const n of scaledNotes) {
        this.scheduleNote(ctx, n, now + n.startSec, synthId, tremoloDepth);
      }

      scheduleTimers();
    };

    scheduleChorus();
    return { durationSec: totalDur };
  }

  stop(withRelayClick = true) {
    this.playSeq++;
    if (this.loopTimer) {
      clearTimeout(this.loopTimer);
      this.loopTimer = null;
    }
    if (this.endTimer) {
      clearTimeout(this.endTimer);
      this.endTimer = null;
    }
    const wasPlaying = this.isPlaying;
    this.isPlaying = false;

    if (this.dx7Node) {
      this.dx7Node.port.postMessage({ type: 'panic' });
    }

    if (this.ctx && this.voiceBus) {
      const now = this.ctx.currentTime;
      this.voiceBus.gain.cancelScheduledValues(now);
      this.voiceBus.gain.setValueAtTime(this.voiceBus.gain.value, now);
      this.voiceBus.gain.linearRampToValueAtTime(0.0001, now + 0.018);

      for (const stopFn of this.activeStops) {
        try {
          stopFn(now + 0.025);
        } catch {
          // ignore
        }
      }
      this.activeStops = [];

      if (wasPlaying && withRelayClick) {
        this.triggerRelayClick(now + 0.015);
      }
      this.updateAmbience(false);
    }
  }

  getPlaybackProgressSec() {
    if (!this.isPlaying || !this.ctx) return 0;
    const elapsed = Math.max(0, this.ctx.currentTime - this.playbackStartCtxTime);
    if (this.currentConfig.loop && this.currentDurationSec > 0) {
      return elapsed % (this.currentDurationSec + 0.18);
    }
    return Math.min(this.currentDurationSec, elapsed);
  }

  getWaveformData(outArray) {
    if (!this.analyser) {
      outArray.fill(128);
      return;
    }
    this.analyser.getByteTimeDomainData(outArray);
  }

  scheduleNote(ctx, note, startTime, synthId, tremoloDepth) {
    const freq = midiToFreq(note.midi);
    const vel = Math.max(0.18, Math.min(1.0, (note.velocity ?? 96) / 127));
    const voice = note.voice ?? 'lead';
    const dur = note.durationSec;

    if (synthId === 'departure-bell' || voice === 'bell') {
      this.synthDepartureBell(ctx, freq, startTime, dur, vel);
      return;
    }

    switch (synthId) {
      case 'dx7-bell':
        this.synthDX7Alg5(ctx, note.midi, freq, startTime, dur, vel, voice, tremoloDepth, 'bell');
        break;
      case 'dx7-ep':
        this.synthDX7Alg5(ctx, note.midi, freq, startTime, dur, vel, voice, tremoloDepth, 'ep');
        break;
      case 'sc88-pcm':
        this.synthSC88(ctx, freq, startTime, dur, vel, voice, tremoloDepth);
        break;
      case 'toyo-rom':
        this.synthToyoROM(ctx, freq, startTime, dur, vel, voice, tremoloDepth);
        break;
      case 'unipex-chime':
        this.synthUniPex(ctx, freq, startTime, dur, vel, voice, tremoloDepth);
        break;
      case 'unipex-tremolo':
        this.synthUniPex(ctx, freq, startTime, dur, vel, voice, Math.max(0.55, tremoloDepth));
        break;
      case 'sound-factory':
        this.synthSoundFactory(ctx, freq, startTime, dur, vel, voice, tremoloDepth);
        break;
      default:
        this.synthDX7Alg5(ctx, note.midi, freq, startTime, dur, vel, voice, tremoloDepth, 'bell');
        break;
    }
  }

  connectOutput(ctx, node, startTime, endTime, tremoloDepth, rateHz, targetBus = this.voiceBus) {
    if (tremoloDepth <= 0.02) {
      node.connect(targetBus);
      return;
    }
    const tremGain = ctx.createGain();
    const baseLevel = 1 - tremoloDepth * 0.42;
    tremGain.gain.setValueAtTime(baseLevel, startTime);

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(rateHz, startTime);

    const lfoDepth = ctx.createGain();
    lfoDepth.gain.setValueAtTime(tremoloDepth * 0.42, startTime);

    lfo.connect(lfoDepth);
    lfoDepth.connect(tremGain.gain);

    node.connect(tremGain);
    tremGain.connect(targetBus);

    lfo.start(startTime);
    lfo.stop(endTime);
    this.registerStop(lfo);
  }

  registerStop(node) {
    this.activeStops.push((t) => {
      try {
        node.stop(t);
      } catch {
        // ignore
      }
    });
  }

  /**
   * Build one 2-operator DX7 Phase-Modulation stack (Modulator -> Carrier).
   * Uses exact PM-to-FM deviation: deltaFreqHz = indexRad * modFreqHz,
   * with DX7 4-stage exponential decay curves & optional Op 6 self-feedback wave.
   */
  addDX7Stack(ctx, outNode, t, dur, end, baseFreq, spec) {
    const cFreq = Math.min(18000, baseFreq * spec.cRatio + (spec.detuneHz || 0));
    const mFreq = Math.min(19000, baseFreq * spec.mRatio + (spec.mDetuneHz || 0));

    const carrier = ctx.createOscillator();
    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(cFreq, t);

    const mod = ctx.createOscillator();
    if (spec.feedback && this.fbWave) {
      mod.setPeriodicWave(this.fbWave);
    } else {
      mod.type = 'sine';
    }
    mod.frequency.setValueAtTime(mFreq, t);

    // Exact PM modulation deviation in Hz = indexRad * mFreq
    const modGain = ctx.createGain();
    const peakDev = Math.min(14000, spec.indexPeak * mFreq);
    const susDev = Math.max(0.5, Math.min(14000, spec.indexSustain * mFreq));
    const mDecay = Math.max(0.02, spec.modDecaySec);

    modGain.gain.setValueAtTime(0.01, t);
    modGain.gain.linearRampToValueAtTime(Math.max(0.5, peakDev), t + 0.0025);
    modGain.gain.exponentialRampToValueAtTime(susDev, t + mDecay);
    modGain.gain.exponentialRampToValueAtTime(0.05, end);

    // Carrier envelope (fast digital DX7 attack, piano/bell exponential decay + release)
    const cEnv = ctx.createGain();
    const peakAmp = spec.level;
    const susAmp = Math.max(0.0001, peakAmp * spec.sustainRatio);
    const atk = spec.attackSec ?? 0.003;

    cEnv.gain.setValueAtTime(0.0001, t);
    cEnv.gain.linearRampToValueAtTime(peakAmp, t + atk);
    cEnv.gain.exponentialRampToValueAtTime(susAmp, t + Math.min(dur, spec.bodyDecaySec));
    cEnv.gain.exponentialRampToValueAtTime(Math.max(0.0001, susAmp * 0.65), t + dur);
    cEnv.gain.exponentialRampToValueAtTime(0.0001, end);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(cEnv);
    cEnv.connect(outNode);

    carrier.start(t);
    mod.start(t);
    carrier.stop(end + 0.02);
    mod.stop(end + 0.02);

    this.registerStop(carrier);
    this.registerStop(mod);
  }

  /**
   * 1 & 2. Authentic 6-Operator YAMAHA DX7 Algorithm 5 Engine!
   * Three independent detuned carrier-modulator pairs (Ops 1-2, Ops 3-4, Ops 5-6 w/ feedback)
   * routed through the DX7II / SPX90 stereo chorus bus.
   *
   * - mode === 'bell': DX7 Crystal / JR-SH Bell (classic 1990s Tokyo JR-SH & Yamaha XG Crystal/Brightness)
   * - mode === 'ep':   DX7 ROM1A #11 E.PIANO 1 (1:14 glassy tine + dual detuned 1:1 warm FM Rhodes + Op6 bark)
   */
  synthDX7Alg5(ctx, midi, freq, t, dur, vel, voice, tremoloDepth, mode = 'bell') {
    const ks = dx7KeyScale(midi);
    const voiceScale = voice === 'lead' ? 1.0 : voice === 'bass' ? 0.78 : voice === 'pad' ? 0.38 : 0.62;
    const release = mode === 'bell' ? (voice === 'lead' ? 0.78 : 0.45) : (voice === 'lead' ? 0.62 : 0.42);
    const end = t + dur + release;

    const noteOut = ctx.createGain();
    noteOut.gain.setValueAtTime(1.0, t);

    // Subtle DX7 DAC warmth rolloff above 12 kHz
    const dacLp = ctx.createBiquadFilter();
    dacLp.type = 'lowpass';
    dacLp.frequency.setValueAtTime(12500, t);
    noteOut.connect(dacLp);
    this.connectOutput(ctx, dacLp, t, end, tremoloDepth, 8.2, this.dx7ChorusIn);

    if (mode === 'bell') {
      // === DX7 CRYSTAL / JR-SH BELL (Algorithm 5) ===
      // Stack 1 (Op2 -> Op1): Warm, punchy FM electric-chime fundamental body (1:1, detuned -0.55 Hz)
      this.addDX7Stack(ctx, noteOut, t, dur, end, freq, {
        cRatio: 1.0,
        mRatio: 1.0,
        detuneHz: -0.55,
        indexPeak: 2.1 * vel * ks,
        indexSustain: 0.38 * ks,
        modDecaySec: 0.42,
        bodyDecaySec: 0.9,
        sustainRatio: 0.48,
        level: 0.14 * vel * voiceScale,
      });

      // Stack 2 (Op4 -> Op3): Signature DX7 metallic crystal bell (1:3.5, detuned +0.75 Hz)
      this.addDX7Stack(ctx, noteOut, t, dur, end, freq, {
        cRatio: 1.0,
        mRatio: 3.5,
        detuneHz: 0.75,
        indexPeak: 1.45 * vel * ks,
        indexSustain: 0.18 * ks,
        modDecaySec: 0.28,
        bodyDecaySec: 0.65,
        sustainRatio: 0.36,
        level: 0.105 * vel * voiceScale,
      });

      // Stack 3 (Op6[FB] -> Op5): Glassy DX7 14:1 tine chime + octave shimmer (2:14 w/ Op6 feedback!)
      this.addDX7Stack(ctx, noteOut, t, dur, end, freq, {
        cRatio: voice === 'bass' ? 1.0 : 2.0,
        mRatio: voice === 'bass' ? 7.0 : 14.0,
        detuneHz: 1.15,
        feedback: true,
        indexPeak: (voice === 'lead' ? 0.55 : 0.28) * vel * ks,
        indexSustain: 0.04 * ks,
        modDecaySec: 0.14,
        bodyDecaySec: 0.45,
        sustainRatio: 0.22,
        level: (voice === 'lead' ? 0.068 : 0.032) * vel * voiceScale,
      });
    } else {
      // === DX7 ROM1A #11 E.PIANO 1 (Algorithm 5) ===
      // Stack 1 (Op2 -> Op1): Classic 1:14 crystalline steel-tine bell ping on top of fundamental
      this.addDX7Stack(ctx, noteOut, t, dur, end, freq, {
        cRatio: 1.0,
        mRatio: 14.0,
        detuneHz: 0.85,
        indexPeak: 0.72 * vel * ks,
        indexSustain: 0.03 * ks,
        modDecaySec: 0.11,
        bodyDecaySec: 0.55,
        sustainRatio: 0.32,
        level: 0.095 * vel * voiceScale,
      });

      // Stack 2 (Op4 -> Op3): Warm woody FM Rhodes body (1:1, detuned -0.65 Hz)
      this.addDX7Stack(ctx, noteOut, t, dur, end, freq, {
        cRatio: 1.0,
        mRatio: 1.0,
        detuneHz: -0.65,
        indexPeak: 2.35 * vel * ks,
        indexSustain: 0.45 * ks,
        modDecaySec: 0.52,
        bodyDecaySec: 1.1,
        sustainRatio: 0.52,
        level: 0.145 * vel * voiceScale,
      });

      // Stack 3 (Op6[FB] -> Op5): Feedback bite / hammer clank stack (1:1 w/ Op6 self-feedback, +0.65 Hz)
      this.addDX7Stack(ctx, noteOut, t, dur, end, freq, {
        cRatio: 1.0,
        mRatio: 1.0,
        detuneHz: 0.65,
        feedback: true,
        indexPeak: 1.55 * vel * ks,
        indexSustain: 0.14 * ks,
        modDecaySec: 0.18,
        bodyDecaySec: 0.75,
        sustainRatio: 0.34,
        level: 0.085 * vel * voiceScale,
      });
    }
  }

  /**
   * 3. Roland SC-88Pro Sound Canvas PCM (Celesta + Vibraphone + Stereo EP)
   */
  synthSC88(ctx, freq, t, dur, vel, voice, tremoloDepth) {
    const isLead = voice === 'lead';
    const release = isLead ? 0.55 : 0.42;
    const end = t + dur + release;

    const env = ctx.createGain();
    const peakAmp = (isLead ? 0.20 : voice === 'bass' ? 0.18 : voice === 'pad' ? 0.06 : 0.09) * vel;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(peakAmp, t + (isLead ? 0.008 : 0.022));
    env.gain.exponentialRampToValueAtTime(Math.max(0.0001, peakAmp * 0.55), t + dur);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    const osc1 = ctx.createOscillator();
    osc1.type = isLead ? 'triangle' : voice === 'bass' ? 'triangle' : 'sine';
    osc1.frequency.setValueAtTime(freq, t);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * (isLead ? 2.002 : 1.003), t);
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.setValueAtTime(isLead ? 0.36 : 0.45, t);
    if (isLead) {
      osc2Gain.gain.exponentialRampToValueAtTime(0.08, t + Math.min(dur + 0.2, 0.45));
    }

    if (isLead) {
      const osc3 = ctx.createOscillator();
      osc3.type = 'sine';
      osc3.frequency.setValueAtTime(freq * 4.0, t);
      const osc3Gain = ctx.createGain();
      osc3Gain.gain.setValueAtTime(0.16, t);
      osc3Gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc3.connect(osc3Gain);
      osc3Gain.connect(env);
      osc3.start(t);
      osc3.stop(t + 0.16);
      this.registerStop(osc3);
    }

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(isLead ? 6800 : 2400, t);

    osc1.connect(lp);
    osc2.connect(osc2Gain);
    osc2Gain.connect(lp);
    lp.connect(env);

    this.connectOutput(ctx, env, t, end, Math.max(tremoloDepth, isLead ? 0.12 : 0), 5.6);

    osc1.start(t);
    osc2.start(t);
    osc1.stop(end + 0.02);
    osc2.stop(end + 0.02);
    this.registerStop(osc1);
    this.registerStop(osc2);
  }

  /**
   * 4. Toyo Media Links / Panasonic ROM Deck (Crisp bright plucked bell-harp)
   */
  synthToyoROM(ctx, freq, t, dur, vel, voice, tremoloDepth) {
    const isLead = voice === 'lead';
    const release = isLead ? 0.36 : 0.26;
    const end = t + dur + release;

    const osc1 = ctx.createOscillator();
    osc1.type = isLead ? 'sawtooth' : 'triangle';
    osc1.frequency.setValueAtTime(freq, t);

    const osc2 = ctx.createOscillator();
    osc2.type = 'square';
    osc2.frequency.setValueAtTime(freq * (isLead ? 2.0 : 1.0), t);
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.setValueAtTime(isLead ? 0.20 : 0.14, t);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = isLead ? 2.6 : 1.2;
    lp.frequency.setValueAtTime(isLead ? Math.min(9500, freq * 7.5) : freq * 3.5, t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(400, freq * 2.1), t + Math.min(dur + 0.15, 0.32));

    const env = ctx.createGain();
    const peakAmp = (isLead ? 0.17 : voice === 'bass' ? 0.15 : voice === 'pad' ? 0.055 : 0.08) * vel;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(peakAmp, t + 0.004);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0001, peakAmp * 0.32), t + dur);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    osc1.connect(lp);
    osc2.connect(osc2Gain);
    osc2Gain.connect(lp);
    lp.connect(env);

    this.connectOutput(ctx, env, t, end, tremoloDepth, 9.0);

    osc1.start(t);
    osc2.start(t);
    osc1.stop(end + 0.02);
    osc2.stop(end + 0.02);
    this.registerStop(osc1);
    this.registerStop(osc2);
  }

  /**
   * 5 & 6. UNI-PEX Nippon Denon Chime (Standard & ML-06A Tremolo)
   */
  synthUniPex(ctx, freq, t, dur, vel, voice, tremoloDepth) {
    const isLead = voice === 'lead';
    const release = isLead ? 0.62 : 0.42;
    const end = t + dur + release;

    const env = ctx.createGain();
    const peakAmp = (isLead ? 0.23 : voice === 'bass' ? 0.17 : voice === 'pad' ? 0.06 : 0.09) * vel;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(peakAmp, t + 0.006);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0001, peakAmp * 0.48), t + dur);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, t);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * (isLead ? 3.98 : 2.0), t);
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.setValueAtTime(isLead ? 0.24 : 0.18, t);
    osc2Gain.gain.exponentialRampToValueAtTime(0.005, t + (isLead ? 0.16 : 0.22));

    const osc3 = ctx.createOscillator();
    osc3.type = 'triangle';
    osc3.frequency.setValueAtTime(freq * 2.0, t);
    const osc3Gain = ctx.createGain();
    osc3Gain.gain.setValueAtTime(isLead ? 0.14 : 0.08, t);
    osc3Gain.gain.exponentialRampToValueAtTime(0.01, t + dur + 0.15);

    osc1.connect(env);
    osc2.connect(osc2Gain);
    osc2Gain.connect(env);
    osc3.connect(osc3Gain);
    osc3Gain.connect(env);

    this.connectOutput(ctx, env, t, end, tremoloDepth, 9.4);

    osc1.start(t);
    osc2.start(t);
    osc3.start(t);
    osc1.stop(end + 0.02);
    osc2.stop(t + 0.25);
    osc3.stop(end + 0.02);
    this.registerStop(osc1);
    this.registerStop(osc2);
    this.registerStop(osc3);
  }

  /**
   * 7. Teichiku / Sound Factory (Glassy Stereo Bell + Fifth Sparkle)
   */
  synthSoundFactory(ctx, freq, t, dur, vel, voice, tremoloDepth) {
    const isLead = voice === 'lead';
    const release = isLead ? 0.72 : 0.5;
    const end = t + dur + release;

    const env = ctx.createGain();
    const peakAmp = (isLead ? 0.19 : voice === 'bass' ? 0.16 : voice === 'pad' ? 0.055 : 0.085) * vel;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(peakAmp, t + (isLead ? 0.007 : 0.025));
    env.gain.exponentialRampToValueAtTime(Math.max(0.0001, peakAmp * 0.56), t + dur);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    const oscA = ctx.createOscillator();
    oscA.type = isLead ? 'triangle' : 'sine';
    oscA.frequency.setValueAtTime(freq * 0.9985, t);

    const oscB = ctx.createOscillator();
    oscB.type = 'sine';
    oscB.frequency.setValueAtTime(freq * 1.0015, t);

    const oscC = ctx.createOscillator();
    oscC.type = 'sine';
    oscC.frequency.setValueAtTime(freq * (isLead ? 3.0 : 2.0), t);
    const oscCGain = ctx.createGain();
    oscCGain.gain.setValueAtTime(isLead ? 0.22 : 0.12, t);
    oscCGain.gain.exponentialRampToValueAtTime(0.015, t + Math.min(dur + 0.3, 0.6));

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(isLead ? 8200 : 2800, t);

    oscA.connect(lp);
    oscB.connect(lp);
    oscC.connect(oscCGain);
    oscCGain.connect(lp);
    lp.connect(env);

    this.connectOutput(ctx, env, t, end, Math.max(tremoloDepth, isLead ? 0.14 : 0), 6.4, this.dx7ChorusIn);

    oscA.start(t);
    oscB.start(t);
    oscC.start(t);
    oscA.stop(end + 0.02);
    oscB.stop(end + 0.02);
    oscC.stop(end + 0.02);
    this.registerStop(oscA);
    this.registerStop(oscB);
    this.registerStop(oscC);
  }

  /**
   * 8. Electromechanical Station Departure Bell (Inharmonic Metal Gong)
   */
  synthDepartureBell(ctx, freq, t, dur, vel) {
    const ratios = [1.0, 2.03, 2.76, 4.19, 5.42];
    const gains = [0.22, 0.18, 0.14, 0.09, 0.06];
    const end = t + Math.max(0.16, dur + 0.14);

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, t);
    master.gain.linearRampToValueAtTime(0.55 * vel, t + 0.002);
    master.gain.exponentialRampToValueAtTime(0.0001, end);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(freq * 2.4, t);
    bp.Q.value = 1.2;

    bp.connect(master);
    master.connect(this.voiceBus);

    for (let i = 0; i < ratios.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq * ratios[i], t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(gains[i], t);
      osc.connect(g);
      g.connect(bp);
      osc.start(t);
      osc.stop(end + 0.01);
      this.registerStop(osc);
    }
  }
}
