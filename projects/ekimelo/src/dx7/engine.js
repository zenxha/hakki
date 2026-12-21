/**
 * Bit-accurate Yamaha DX7 6-Operator FM Synthesis Engine.
 *
 * Clean JS port of MSFA (Music Synthesizer for Android, Apache-2.0) and Dexed's
 * Mark I YM21280 10-bit log-sine / exp lookup table engine.
 *
 * Runs identically in Node.js (offline WAV rendering & tests) and inside a
 * browser AudioWorkletProcessor (zero DOM or external dependencies).
 */

const LG_N = 6;
const N = 1 << LG_N; // 64 samples per control block
const MAX_ACTIVE_NOTES = 16;
const FEEDBACK_BITDEPTH = 8;

// === MSFA Lookup Tables (Sin, Exp2, Freqlut) ===

const SIN_LG_N = 10;
const SIN_N = 1 << SIN_LG_N;
const SIN_SHIFT = 24 - SIN_LG_N;
const sinTab = new Int32Array(SIN_N << 1);

const EXP2_LG_N = 10;
const EXP2_N = 1 << EXP2_LG_N;
const EXP2_SHIFT = 24 - EXP2_LG_N;
const exp2Tab = new Int32Array(EXP2_N << 1);

// === Mark I YM21280 10-bit Log-Sin & Exp Tables ===

const ENV_BITDEPTH = 14;
const ENV_MAX = 1 << ENV_BITDEPTH; // 16384
const NEGATIVE_BIT = 0x8000;
const SINLOG_BITDEPTH = 10;
const SINLOG_TABLESIZE = 1 << SINLOG_BITDEPTH; // 1024
const SINLOG_FILTER = SINLOG_TABLESIZE - 1;
const SINEXP_TABLESIZE = 1 << 10;
const sinLogTable = new Uint16Array(SINLOG_TABLESIZE);
const sinExpTable = new Uint16Array(SINEXP_TABLESIZE);

let staticTablesInitialized = false;

function initStaticTables() {
  if (staticTablesInitialized) return;
  staticTablesInitialized = true;

  // MSFA Sin table (delta-encoded)
  const dphase = (2 * Math.PI) / SIN_N;
  const c = Math.floor(Math.cos(dphase) * (1 << 30) + 0.5);
  const s = Math.floor(Math.sin(dphase) * (1 << 30) + 0.5);
  const R = 1 << 29;
  let u = 1 << 30;
  let v = 0;
  for (let i = 0; i < SIN_N / 2; i++) {
    const val = (v + 32) >> 6;
    sinTab[(i << 1) + 1] = val;
    sinTab[((i + SIN_N / 2) << 1) + 1] = -val;
    const t = Math.floor((u * s + v * c + R) / 1073741824);
    u = Math.floor((u * c - v * s + R) / 1073741824);
    v = t;
  }
  for (let i = 0; i < SIN_N - 1; i++) {
    sinTab[i << 1] = sinTab[(i << 1) + 3] - sinTab[(i << 1) + 1];
  }
  sinTab[(SIN_N << 1) - 2] = -sinTab[(SIN_N << 1) - 1];

  // MSFA Exp2 table (delta-encoded)
  const inc = Math.pow(2, 1.0 / EXP2_N);
  let y = 1 << 30;
  for (let i = 0; i < EXP2_N; i++) {
    exp2Tab[(i << 1) + 1] = Math.floor(y + 0.5);
    y *= inc;
  }
  for (let i = 0; i < EXP2_N - 1; i++) {
    exp2Tab[i << 1] = exp2Tab[(i << 1) + 3] - exp2Tab[(i << 1) + 1];
  }
  exp2Tab[(EXP2_N << 1) - 2] = 0x80000000 - exp2Tab[(EXP2_N << 1) - 1];

  // Mark I YM21280 10-bit Log-Sin & Exp tables
  for (let i = 0; i < SINLOG_TABLESIZE; i++) {
    const x1 = Math.sin(((0.5 + i) / SINLOG_TABLESIZE) * (Math.PI / 2));
    sinLogTable[i] = Math.round(-1024 * Math.log2(x1));
  }
  for (let i = 0; i < SINEXP_TABLESIZE; i++) {
    const x1 = (Math.pow(2, i / SINEXP_TABLESIZE) - 1) * 4096;
    sinExpTable[i] = Math.round(x1);
  }
}

function sinLookup(phase) {
  const lowbits = phase & ((1 << SIN_SHIFT) - 1);
  const idx = (phase >> (SIN_SHIFT - 1)) & ((SIN_N - 1) << 1);
  const dy = sinTab[idx];
  const y0 = sinTab[idx + 1];
  return (y0 + Math.floor((dy * lowbits) / (1 << SIN_SHIFT))) | 0;
}

function exp2Lookup(x) {
  const lowbits = x & ((1 << EXP2_SHIFT) - 1);
  const idx = (x >> (EXP2_SHIFT - 1)) & ((EXP2_N - 1) << 1);
  const dy = exp2Tab[idx];
  const y0 = exp2Tab[idx + 1];
  const y = (y0 + Math.floor((dy * lowbits) / (1 << EXP2_SHIFT))) | 0;
  const sh = 6 - (x >> 24);
  if (sh >= 32) return 0;
  if (sh < 0) return (y << -sh) | 0;
  return y >> sh;
}

function sinLog(phi) {
  const index = phi & SINLOG_FILTER;
  const quad = phi & (SINLOG_TABLESIZE * 3);
  if (quad === 0) return sinLogTable[index];
  if (quad === SINLOG_TABLESIZE) return sinLogTable[index ^ SINLOG_FILTER];
  if (quad === SINLOG_TABLESIZE * 2) return sinLogTable[index] | NEGATIVE_BIT;
  return sinLogTable[index ^ SINLOG_FILTER] | NEGATIVE_BIT;
}

function mkiSin(phase, env) {
  const e = env < 0 ? 0 : env > ENV_MAX ? ENV_MAX : env;
  const expValRaw = sinLog((phase >>> 12) & 0xfff) + e;
  const isSigned = (expValRaw & NEGATIVE_BIT) !== 0;
  const expVal = expValRaw & 0x7fff;
  const shift = expVal >>> 10;
  const result = shift >= 14 ? 0 : (4096 + sinExpTable[(expVal & 0x3ff) ^ 0x3ff]) >>> shift;
  return isSigned ? ((-result - 1) << 13) : (result << 13);
}

// === Frequency LUT (sample-rate dependent) ===

const FREQ_LG_N = 10;
const FREQ_N = 1 << FREQ_LG_N;
const FREQ_SHIFT = 24 - FREQ_LG_N;
const MAX_LOGFREQ_INT = 20;

function createFreqLut(sampleRate) {
  const lut = new Int32Array(FREQ_N + 1);
  let y = Math.pow(2, 24 + MAX_LOGFREQ_INT) / sampleRate;
  const inc = Math.pow(2, 1.0 / FREQ_N);
  for (let i = 0; i <= FREQ_N; i++) {
    lut[i] = Math.floor(y + 0.5);
    y *= inc;
  }
  return lut;
}

function freqLookup(lut, logfreq) {
  const ix = (logfreq & 0xffffff) >>> FREQ_SHIFT;
  const y0 = lut[ix];
  const y1 = lut[ix + 1];
  const lowbits = logfreq & ((1 << FREQ_SHIFT) - 1);
  const y = y0 + Math.floor(((y1 - y0) * lowbits) / (1 << FREQ_SHIFT));
  const hibits = logfreq >> 24;
  const sh = MAX_LOGFREQ_INT - hibits;
  if (sh >= 32) return 0;
  if (sh < 0) return (y << -sh) | 0;
  return y >> sh;
}

// === DX7 Constants & Tables ===

const COARSE_MUL = new Int32Array([
  -16777216, 0, 16777216, 26591258, 33554432, 38955489, 43368474, 47099600,
  50331648, 53182516, 55732705, 58039632, 60145690, 62083076, 63876816,
  65546747, 67108864, 68576247, 69959732, 71268397, 72509921, 73690858,
  74816848, 75892776, 76922906, 77910978, 78860292, 79773775, 80654032,
  81503396, 82323963, 83117622,
]);

const VELOCITY_DATA = new Uint8Array([
  0, 70, 86, 97, 106, 114, 121, 126, 132, 138, 142, 148, 152, 156, 160, 163,
  166, 170, 173, 174, 178, 181, 184, 186, 189, 190, 194, 196, 198, 200, 202,
  205, 206, 209, 211, 214, 216, 218, 220, 222, 224, 225, 227, 229, 230, 232,
  233, 235, 237, 238, 240, 241, 242, 243, 244, 246, 246, 248, 249, 250, 251,
  252, 253, 254,
]);

const EXP_SCALE_DATA = new Uint8Array([
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 14, 16, 19, 23, 27, 33, 39, 47, 56, 66,
  80, 94, 110, 126, 142, 158, 174, 190, 206, 222, 238, 250,
]);

const LEVEL_LUT = new Int32Array([
  0, 5, 9, 13, 17, 20, 23, 25, 27, 29, 31, 33, 35, 37, 39, 41, 42, 43, 45, 46,
]);

const ENV_STATICS = new Int32Array([
  1764000, 1764000, 1411200, 1411200, 1190700, 1014300, 992250,
  882000, 705600, 705600, 584325, 507150, 502740, 441000, 418950,
  352800, 308700, 286650, 253575, 220500, 220500, 176400, 145530,
  145530, 125685, 110250, 110250, 88200, 88200, 74970, 61740,
  61740, 55125, 48510, 44100, 37485, 31311, 30870, 27562, 27562,
  22050, 18522, 17640, 15435, 14112, 13230, 11025, 9261, 9261, 7717,
  6615, 6615, 5512, 5512, 4410, 3969, 3969, 3439, 2866, 2690, 2249,
  1984, 1896, 1808, 1411, 1367, 1234, 1146, 926, 837, 837, 705,
  573, 573, 529, 441, 441,
]);

const PITCH_ENV_RATE = new Uint8Array([
  1, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12,
  12, 13, 13, 14, 14, 15, 16, 16, 17, 18, 18, 19, 20, 21, 22, 23, 24,
  25, 26, 27, 28, 30, 31, 33, 34, 36, 37, 38, 39, 41, 42, 44, 46, 47,
  49, 51, 53, 54, 56, 58, 60, 62, 64, 66, 68, 70, 72, 74, 76, 79, 82,
  85, 88, 91, 94, 98, 102, 106, 110, 115, 120, 125, 130, 135, 141, 147,
  153, 159, 165, 171, 178, 185, 193, 202, 211, 232, 243, 254, 255,
]);

const PITCH_ENV_TAB = new Int8Array([
  -128, -116, -104, -95, -85, -76, -68, -61, -56, -52, -49, -46, -43,
  -41, -39, -37, -35, -33, -32, -31, -30, -29, -28, -27, -26, -25, -24,
  -23, -22, -21, -20, -19, -18, -17, -16, -15, -14, -13, -12, -11, -10,
  -9, -8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
  11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27,
  28, 29, 30, 31, 32, 33, 34, 35, 38, 40, 43, 46, 49, 53, 58, 65, 73,
  82, 92, 103, 115, 127,
]);

const LFO_SOURCE = [
  0.062541, 0.125031, 0.312393, 0.437120, 0.624610,
  0.750694, 0.936330, 1.125302, 1.249609, 1.436782,
  1.560915, 1.752081, 1.875117, 2.062494, 2.247191,
  2.374451, 2.560492, 2.686728, 2.873976, 2.998950,
  3.188013, 3.369840, 3.500175, 3.682224, 3.812065,
  4.000800, 4.186202, 4.310716, 4.501260, 4.623209,
  4.814636, 4.930480, 5.121901, 5.315191, 5.434783,
  5.617346, 5.750431, 5.946717, 6.062811, 6.248438,
  6.431695, 6.564264, 6.749460, 6.868132, 7.052186,
  7.250580, 7.375719, 7.556294, 7.687577, 7.877738,
  7.993605, 8.181967, 8.372405, 8.504848, 8.685079,
  8.810573, 8.986341, 9.122423, 9.300595, 9.500285,
  9.607994, 9.798158, 9.950249, 10.117361, 11.251125,
  11.384335, 12.562814, 13.676149, 13.904338, 15.092062,
  16.366612, 16.638935, 17.869907, 19.193858, 19.425019,
  20.833333, 21.034918, 22.502250, 24.003841, 24.260068,
  25.746653, 27.173913, 27.578599, 29.052876, 30.693677,
  31.191516, 32.658393, 34.317090, 34.674064, 36.416606,
  38.197097, 38.550501, 40.387722, 40.749796, 42.625746,
  44.326241, 44.883303, 46.772685, 48.590865, 49.261084,
];

const PITCH_MOD_SENS_TAB = new Uint8Array([0, 10, 20, 33, 55, 92, 153, 255]);
const AMP_MOD_SENS_TAB = new Uint32Array([0, 4342338, 7171437, 16777216]);

// Standard tuning table: midinote 0..127 -> Q24 log2(freq)
const STANDARD_LOGFREQ = new Int32Array(128);
{
  const base = 50857777; // (1 << 24) * (log2(440) - 69/12)
  const step = Math.trunc((1 << 24) / 12);
  for (let mn = 0; mn < 128; mn++) {
    STANDARD_LOGFREQ[mn] = (base + step * mn) | 0;
  }
}

// All 32 Yamaha DX7 Algorithms (op 0 = OP6 ... op 5 = OP1)
const OUT_BUS_ADD = 4;
const ALGORITHMS = [
  [0xc1, 0x11, 0x11, 0x14, 0x01, 0x14], // 1
  [0x01, 0x11, 0x11, 0x14, 0xc1, 0x14], // 2
  [0xc1, 0x11, 0x14, 0x01, 0x11, 0x14], // 3
  [0xc1, 0x11, 0x94, 0x01, 0x11, 0x14], // 4
  [0xc1, 0x14, 0x01, 0x14, 0x01, 0x14], // 5
  [0xc1, 0x94, 0x01, 0x14, 0x01, 0x14], // 6
  [0xc1, 0x11, 0x05, 0x14, 0x01, 0x14], // 7
  [0x01, 0x11, 0xc5, 0x14, 0x01, 0x14], // 8
  [0x01, 0x11, 0x05, 0x14, 0xc1, 0x14], // 9
  [0x01, 0x05, 0x14, 0xc1, 0x11, 0x14], // 10
  [0xc1, 0x05, 0x14, 0x01, 0x11, 0x14], // 11
  [0x01, 0x05, 0x05, 0x14, 0xc1, 0x14], // 12
  [0xc1, 0x05, 0x05, 0x14, 0x01, 0x14], // 13
  [0xc1, 0x05, 0x11, 0x14, 0x01, 0x14], // 14
  [0x01, 0x05, 0x11, 0x14, 0xc1, 0x14], // 15
  [0xc1, 0x11, 0x02, 0x25, 0x05, 0x14], // 16
  [0x01, 0x11, 0x02, 0x25, 0xc5, 0x14], // 17
  [0x01, 0x11, 0x11, 0xc5, 0x05, 0x14], // 18
  [0xc1, 0x14, 0x14, 0x01, 0x11, 0x14], // 19
  [0x01, 0x05, 0x14, 0xc1, 0x14, 0x14], // 20
  [0x01, 0x14, 0x14, 0xc1, 0x14, 0x14], // 21
  [0xc1, 0x14, 0x14, 0x14, 0x01, 0x14], // 22
  [0xc1, 0x14, 0x14, 0x01, 0x14, 0x04], // 23
  [0xc1, 0x14, 0x14, 0x14, 0x04, 0x04], // 24
  [0xc1, 0x14, 0x14, 0x04, 0x04, 0x04], // 25
  [0xc1, 0x05, 0x14, 0x01, 0x14, 0x04], // 26
  [0x01, 0x05, 0x14, 0xc1, 0x14, 0x04], // 27
  [0x04, 0xc1, 0x11, 0x14, 0x01, 0x14], // 28
  [0xc1, 0x14, 0x01, 0x14, 0x04, 0x04], // 29
  [0x04, 0xc1, 0x11, 0x14, 0x04, 0x04], // 30
  [0xc1, 0x14, 0x04, 0x04, 0x04, 0x04], // 31
  [0xc4, 0x04, 0x04, 0x04, 0x04, 0x04], // 32
];

function isCarrier(algorithm, op) {
  return (ALGORITHMS[algorithm][op] & OUT_BUS_ADD) !== 0;
}

// === Scaling Helpers ===

function scaleOutLevel(outlevel) {
  return outlevel >= 20 ? 28 + outlevel : LEVEL_LUT[outlevel];
}

function scaleVelocity(velocity, sensitivity) {
  const clamped = velocity < 0 ? 0 : velocity > 127 ? 127 : velocity;
  const velValue = VELOCITY_DATA[clamped >> 1] - 239;
  return (((sensitivity * velValue + 7) >> 3) << 4) | 0;
}

function scaleRate(midinote, sensitivity) {
  const x = Math.min(31, Math.max(0, Math.trunc(midinote / 3) - 7));
  return (sensitivity * x) >> 3;
}

function scaleCurve(group, depth, curve) {
  let scale;
  if (curve === 0 || curve === 3) {
    scale = (group * depth * 329) >> 12;
  } else {
    const rawExp = EXP_SCALE_DATA[Math.min(group, EXP_SCALE_DATA.length - 1)];
    scale = (rawExp * depth * 329) >> 15;
  }
  return curve < 2 ? -scale : scale;
}

function scaleLevel(midinote, breakPt, leftDepth, rightDepth, leftCurve, rightCurve) {
  const offset = midinote - breakPt - 17;
  if (offset >= 0) {
    return scaleCurve(Math.trunc((offset + 1) / 3), rightDepth, rightCurve);
  }
  return scaleCurve(Math.trunc((1 - offset) / 3), leftDepth, leftCurve);
}

function oscFreq(midinote, mode, coarse, fine, detune) {
  if (mode === 0) {
    const mn = Math.max(0, Math.min(127, midinote));
    let logfreq = STANDARD_LOGFREQ[mn];
    const detuneRatio = (0.0209 * Math.exp(-0.396 * (logfreq / 16777216))) / 7;
    logfreq = (logfreq + Math.trunc(detuneRatio * logfreq * (detune - 7))) | 0;
    logfreq = (logfreq + COARSE_MUL[coarse & 31]) | 0;
    if (fine) {
      logfreq = (logfreq + Math.floor(24204406.323123 * Math.log(1 + 0.01 * fine) + 0.5)) | 0;
    }
    return logfreq;
  }
  let logfreq = Math.floor((4458616 * ((coarse & 3) * 100 + fine)) / 8) | 0;
  if (detune > 7) {
    logfreq = (logfreq + 13457 * (detune - 7)) | 0;
  }
  return logfreq;
}

// === Operator Envelope (with ACCURATE_ENVELOPE) ===

class Dx7Env {
  constructor(srMultiplier) {
    this.srMultiplier = srMultiplier;
    this.initialized = false;
    this.rates = new Int32Array(4);
    this.levels = new Int32Array(4);
    this.outlevel = 0;
    this.rateScaling = 0;
    this.level = 0;
    this.targetlevel = 0;
    this.rising = false;
    this.ix = 4;
    this.inc = 0;
    this.staticcount = 0;
    this.down = false;
  }

  init(rates, levels, ol, rateScaling) {
    this.initialized = true;
    for (let i = 0; i < 4; i++) {
      this.rates[i] = rates[i];
      this.levels[i] = levels[i];
    }
    this.outlevel = ol;
    this.rateScaling = rateScaling;
    this.level = 0;
    this.down = true;
    this.staticcount = 0;
    this.advance(0);
  }

  advance(newix) {
    this.ix = newix;
    if (this.ix < 4) {
      const newlevel = this.levels[this.ix];
      let actuallevel = scaleOutLevel(newlevel) >> 1;
      actuallevel = (actuallevel << 6) + this.outlevel - 4256;
      if (actuallevel < 16) actuallevel = 16;
      this.targetlevel = actuallevel << 16;
      this.rising = this.targetlevel > this.level;

      let qrate = (this.rates[this.ix] * 41) >> 6;
      qrate += this.rateScaling;
      if (qrate > 63) qrate = 63;

      if (this.targetlevel === this.level || (this.ix === 0 && newlevel === 0)) {
        let staticrate = this.rates[this.ix] + this.rateScaling;
        if (staticrate > 99) staticrate = 99;
        let sc = staticrate < 77 ? ENV_STATICS[staticrate] : 20 * (99 - staticrate);
        if (staticrate < 77 && this.ix === 0 && newlevel === 0) {
          sc = Math.trunc(sc / 20);
        }
        this.staticcount = Math.floor((sc * this.srMultiplier) / 16777216) | 0;
      } else {
        this.staticcount = 0;
      }

      const rawInc = (4 + (qrate & 3)) << (2 + LG_N + (qrate >> 2));
      this.inc = Math.floor((rawInc * this.srMultiplier) / 16777216) | 0;
    }
  }

  getsample() {
    if (this.staticcount > 0) {
      this.staticcount -= N;
      if (this.staticcount <= 0) {
        this.staticcount = 0;
        this.advance(this.ix + 1);
      }
    }

    if (this.ix < 3 || (this.ix < 4 && !this.down)) {
      if (this.staticcount > 0) {
        // Hold flat level during static count
      } else if (this.rising) {
        const jumpTarget = 1716 << 16;
        if (this.level < jumpTarget) {
          this.level = jumpTarget;
        }
        this.level = (this.level + ((((17 << 24) - this.level) >> 24) * this.inc)) | 0;
        if (this.level >= this.targetlevel) {
          this.level = this.targetlevel;
          this.advance(this.ix + 1);
        }
      } else {
        this.level = (this.level - this.inc) | 0;
        if (this.level <= this.targetlevel) {
          this.level = this.targetlevel;
          this.advance(this.ix + 1);
        }
      }
    }
    return this.level;
  }

  keydown(d) {
    if (this.down !== d) {
      this.down = d;
      this.advance(d ? 0 : 3);
    }
  }

  isActive() {
    return this.initialized && (this.ix < 4 || this.levels[3] > 0);
  }
}

// === Pitch Envelope ===

class Dx7PitchEnv {
  constructor(unit) {
    this.unit = unit;
    this.rates = new Int32Array(4);
    this.levels = new Int32Array(4);
    this.level = 0;
    this.targetlevel = 0;
    this.rising = false;
    this.ix = 4;
    this.inc = 0;
    this.down = false;
  }

  set(rates, levels) {
    for (let i = 0; i < 4; i++) {
      this.rates[i] = Math.max(0, Math.min(99, rates[i]));
      this.levels[i] = Math.max(0, Math.min(99, levels[i]));
    }
    this.level = PITCH_ENV_TAB[this.levels[3]] << 19;
    this.down = true;
    this.advance(0);
  }

  advance(newix) {
    this.ix = newix;
    if (this.ix < 4) {
      this.targetlevel = PITCH_ENV_TAB[this.levels[this.ix]] << 19;
      this.rising = this.targetlevel > this.level;
      this.inc = (PITCH_ENV_RATE[this.rates[this.ix]] * this.unit) | 0;
    }
  }

  getsample() {
    if (this.ix < 3 || (this.ix < 4 && !this.down)) {
      if (this.rising) {
        this.level = (this.level + this.inc) | 0;
        if (this.level >= this.targetlevel) {
          this.level = this.targetlevel;
          this.advance(this.ix + 1);
        }
      } else {
        this.level = (this.level - this.inc) | 0;
        if (this.level <= this.targetlevel) {
          this.level = this.targetlevel;
          this.advance(this.ix + 1);
        }
      }
    }
    return this.level;
  }

  keydown(d) {
    if (this.down !== d) {
      this.down = d;
      this.advance(d ? 0 : 3);
    }
  }
}

// === LFO ===

class Dx7Lfo {
  constructor(sampleRate) {
    this.unit = Math.floor((N * 25190424) / sampleRate + 0.5) >>> 0;
    this.lforatio = (4437500000.0 * N) / sampleRate;
    this.phase = 0;
    this.delta = 0;
    this.waveform = 0;
    this.sync = false;
    this.randstate = 0;
    this.delaystate = 0;
    this.delayinc = 0xffffffff;
    this.delayinc2 = 0xffffffff;
  }

  reset(patch) {
    const rate = Math.max(0, Math.min(99, patch[137]));
    this.delta = Math.floor(LFO_SOURCE[rate] * this.lforatio) >>> 0;
    let a = 99 - Math.max(0, Math.min(99, patch[138]));
    if (a === 99) {
      this.delayinc = 0xffffffff;
      this.delayinc2 = 0xffffffff;
    } else {
      a = (16 + (a & 15)) << (1 + (a >> 4));
      this.delayinc = Math.imul(this.unit, a) >>> 0;
      a = Math.max(0x80, a & 0xff80);
      this.delayinc2 = Math.imul(this.unit, a) >>> 0;
    }
    this.sync = patch[141] !== 0;
    this.waveform = patch[142];
  }

  keydown() {
    if (this.sync) {
      this.phase = 0x7fffffff;
    }
    this.delaystate = 0;
  }

  getsample() {
    this.phase = (this.phase + this.delta) >>> 0;
    switch (this.waveform) {
      case 0: {
        // triangle
        let x = this.phase >>> 7;
        x ^= -(this.phase >>> 31);
        return x & 0xffffff;
      }
      case 1: // sawtooth down
        return (~this.phase ^ 0x80000000) >>> 8;
      case 2: // sawtooth up
        return (this.phase ^ 0x80000000) >>> 8;
      case 3: // square
        return (~this.phase >>> 7) & (1 << 24);
      case 4: // sine
        return (1 << 23) + (sinLookup(this.phase >>> 8) >> 1);
      case 5: {
        // sample & hold
        if (this.phase < this.delta) {
          this.randstate = (this.randstate * 179 + 17) & 0xff;
        }
        const x = this.randstate ^ 0x80;
        return (x + 1) << 16;
      }
      default:
        return 1 << 23;
    }
  }

  getdelay() {
    const delta = this.delaystate < 0x80000000 ? this.delayinc : this.delayinc2;
    const d = this.delaystate + delta;
    if (d > 0xffffffff) return 1 << 24;
    this.delaystate = d >>> 0;
    if (d < 0x80000000) return 0;
    return (d >>> 7) & 0xffffff;
  }
}

// === FM Cores: Mark I (YM21280 10-bit LUT) & Modern (MSFA 24-bit) ===

class EngineMkI {
  constructor() {
    this.buf0 = new Int32Array(N);
    this.buf1 = new Int32Array(N);
    this.hasContents = [true, false, false];
  }

  compute(out, input, phase0, freq, gain1, gain2, add) {
    const dgain = (gain2 - gain1 + (N >> 1)) >> LG_N;
    let gain = gain1;
    let phase = phase0;
    if (add) {
      for (let i = 0; i < N; i++) {
        gain += dgain;
        out[i] = (out[i] + mkiSin((phase + input[i]) | 0, gain)) | 0;
        phase = (phase + freq) | 0;
      }
    } else {
      for (let i = 0; i < N; i++) {
        gain += dgain;
        out[i] = mkiSin((phase + input[i]) | 0, gain);
        phase = (phase + freq) | 0;
      }
    }
  }

  computePure(out, phase0, freq, gain1, gain2, add) {
    const dgain = (gain2 - gain1 + (N >> 1)) >> LG_N;
    let gain = gain1;
    let phase = phase0;
    if (add) {
      for (let i = 0; i < N; i++) {
        gain += dgain;
        out[i] = (out[i] + mkiSin(phase, gain)) | 0;
        phase = (phase + freq) | 0;
      }
    } else {
      for (let i = 0; i < N; i++) {
        gain += dgain;
        out[i] = mkiSin(phase, gain);
        phase = (phase + freq) | 0;
      }
    }
  }

  computeFb(out, phase0, freq, gain1, gain2, fbBuf, fbShift, add) {
    const dgain = (gain2 - gain1 + (N >> 1)) >> LG_N;
    let gain = gain1;
    let phase = phase0;
    let y0 = fbBuf[0];
    let y = fbBuf[1];
    const sh = fbShift + 1;
    if (add) {
      for (let i = 0; i < N; i++) {
        gain += dgain;
        const scaledFb = ((y0 + y) | 0) >> sh;
        y0 = y;
        y = mkiSin((phase + scaledFb) | 0, gain);
        out[i] = (out[i] + y) | 0;
        phase = (phase + freq) | 0;
      }
    } else {
      for (let i = 0; i < N; i++) {
        gain += dgain;
        const scaledFb = ((y0 + y) | 0) >> sh;
        y0 = y;
        y = mkiSin((phase + scaledFb) | 0, gain);
        out[i] = y;
        phase = (phase + freq) | 0;
      }
    }
    fbBuf[0] = y0;
    fbBuf[1] = y;
  }

  // Algorithm 6 two-operator feedback loop
  computeFb2(out, params, gain01, gain02, fbBuf, fbShift) {
    let y0 = fbBuf[0];
    let y = fbBuf[1];
    let p0 = params[0].phase;
    let p1 = params[1].phase;
    const f0 = params[0].freq;
    const f1 = params[1].freq;

    const prev1 = params[1].gainOut === 0 ? ENV_MAX - 1 : params[1].gainOut;
    const next1 = ENV_MAX - (params[1].levelIn >> (28 - ENV_BITDEPTH));
    params[1].gainOut = next1;

    let g0 = gain01;
    let g1 = prev1;
    const dg0 = (gain02 - gain01 + (N >> 1)) >> LG_N;
    const dg1 = (next1 - prev1 + (N >> 1)) >> LG_N;
    const sh = fbShift + 1;

    for (let i = 0; i < N; i++) {
      const scaledFb = ((y0 + y) | 0) >> sh;
      g0 += dg0;
      y0 = y;
      y = mkiSin((p0 + scaledFb) | 0, g0);
      p0 = (p0 + f0) | 0;

      g1 += dg1;
      y = mkiSin((p1 + y) | 0, g1);
      p1 = (p1 + f1) | 0;
      out[i] = y;
    }
    fbBuf[0] = y0;
    fbBuf[1] = y;
  }

  // Algorithm 4 three-operator feedback loop
  computeFb3(out, params, gain01, gain02, fbBuf, fbShift) {
    let y0 = fbBuf[0];
    let y = fbBuf[1];
    let p0 = params[0].phase;
    let p1 = params[1].phase;
    let p2 = params[2].phase;
    const f0 = params[0].freq;
    const f1 = params[1].freq;
    const f2 = params[2].freq;

    const prev1 = params[1].gainOut === 0 ? ENV_MAX - 1 : params[1].gainOut;
    const next1 = ENV_MAX - (params[1].levelIn >> (28 - ENV_BITDEPTH));
    params[1].gainOut = next1;

    const prev2 = params[2].gainOut === 0 ? ENV_MAX - 1 : params[2].gainOut;
    const next2 = ENV_MAX - (params[2].levelIn >> (28 - ENV_BITDEPTH));
    params[2].gainOut = next2;

    let g0 = gain01;
    let g1 = prev1;
    let g2 = prev2;
    const dg0 = (gain02 - gain01 + (N >> 1)) >> LG_N;
    const dg1 = (next1 - prev1 + (N >> 1)) >> LG_N;
    const dg2 = (next2 - prev2 + (N >> 1)) >> LG_N;
    const sh = fbShift + 1;

    for (let i = 0; i < N; i++) {
      const scaledFb = ((y0 + y) | 0) >> sh;
      g0 += dg0;
      y0 = y;
      y = mkiSin((p0 + scaledFb) | 0, g0);
      p0 = (p0 + f0) | 0;

      g1 += dg1;
      y = mkiSin((p1 + y) | 0, g1);
      p1 = (p1 + f1) | 0;

      g2 += dg2;
      y = mkiSin((p2 + y) | 0, g2);
      p2 = (p2 + f2) | 0;
      out[i] = y;
    }
    fbBuf[0] = y0;
    fbBuf[1] = y;
  }

  render(output, params, algorithm, fbBuf, fbShift) {
    const kLevelThresh = ENV_MAX - 100;
    const alg = ALGORITHMS[algorithm];
    const has = this.hasContents;
    has[0] = true;
    has[1] = false;
    has[2] = false;
    const fbOn = fbShift < 16;

    for (let op = 0; op < 6; op++) {
      let flags = alg[op];
      if (op === 0 && fbOn && (algorithm === 3 || algorithm === 5)) {
        flags = 0xc4;
      }
      let add = (flags & OUT_BUS_ADD) !== 0;
      const param = params[op];
      const inbus = (flags >> 4) & 3;
      const outbus = flags & 3;
      const outptr = outbus === 0 ? output : outbus === 1 ? this.buf0 : this.buf1;

      const gain1 = param.gainOut === 0 ? ENV_MAX - 1 : param.gainOut;
      const gain2 = ENV_MAX - (param.levelIn >> (28 - ENV_BITDEPTH));
      param.gainOut = gain2;

      if (gain1 <= kLevelThresh || gain2 <= kLevelThresh) {
        if (!has[outbus]) add = false;

        if (inbus === 0 || !has[inbus]) {
          if ((flags & 0xc0) === 0xc0 && fbOn) {
            if (algorithm === 3) {
              this.computeFb3(outptr, params, gain1, gain2, fbBuf, Math.min(fbShift + 2, 16));
              params[1].phase = (params[1].phase + (params[1].freq << LG_N)) | 0;
              params[2].phase = (params[2].phase + (params[2].freq << LG_N)) | 0;
              op += 2;
            } else if (algorithm === 5) {
              this.computeFb2(outptr, params, gain1, gain2, fbBuf, Math.min(fbShift + 2, 16));
              params[1].phase = (params[1].phase + (params[1].freq << LG_N)) | 0;
              op += 1;
            } else if (algorithm === 31) {
              this.computeFb(outptr, param.phase, param.freq, gain1, gain2, fbBuf, Math.min(fbShift + 2, 16), add);
            } else {
              this.computeFb(outptr, param.phase, param.freq, gain1, gain2, fbBuf, fbShift, add);
            }
          } else {
            this.computePure(outptr, param.phase, param.freq, gain1, gain2, add);
          }
        } else {
          const inptr = inbus === 1 ? this.buf0 : this.buf1;
          this.compute(outptr, inptr, param.phase, param.freq, gain1, gain2, add);
        }
        has[outbus] = true;
      } else if (!add) {
        has[outbus] = false;
      }
      param.phase = (param.phase + (param.freq << LG_N)) | 0;
    }
  }
}

class EngineModern {
  constructor() {
    this.buf0 = new Int32Array(N);
    this.buf1 = new Int32Array(N);
    this.hasContents = [true, false, false];
  }

  compute(out, input, phase0, freq, gain1, gain2, add) {
    const dgain = (gain2 - gain1 + (N >> 1)) >> LG_N;
    let gain = gain1;
    let phase = phase0;
    if (add) {
      for (let i = 0; i < N; i++) {
        gain += dgain;
        const y = sinLookup((phase + input[i]) | 0);
        out[i] = (out[i] + Math.floor((y * gain) / 16777216)) | 0;
        phase = (phase + freq) | 0;
      }
    } else {
      for (let i = 0; i < N; i++) {
        gain += dgain;
        const y = sinLookup((phase + input[i]) | 0);
        out[i] = Math.floor((y * gain) / 16777216) | 0;
        phase = (phase + freq) | 0;
      }
    }
  }

  computePure(out, phase0, freq, gain1, gain2, add) {
    const dgain = (gain2 - gain1 + (N >> 1)) >> LG_N;
    let gain = gain1;
    let phase = phase0;
    if (add) {
      for (let i = 0; i < N; i++) {
        gain += dgain;
        const y = sinLookup(phase);
        out[i] = (out[i] + Math.floor((y * gain) / 16777216)) | 0;
        phase = (phase + freq) | 0;
      }
    } else {
      for (let i = 0; i < N; i++) {
        gain += dgain;
        const y = sinLookup(phase);
        out[i] = Math.floor((y * gain) / 16777216) | 0;
        phase = (phase + freq) | 0;
      }
    }
  }

  computeFb(out, phase0, freq, gain1, gain2, fbBuf, fbShift, add) {
    const dgain = (gain2 - gain1 + (N >> 1)) >> LG_N;
    let gain = gain1;
    let phase = phase0;
    let y0 = fbBuf[0];
    let y = fbBuf[1];
    const sh = fbShift + 1;
    if (add) {
      for (let i = 0; i < N; i++) {
        gain += dgain;
        const scaledFb = ((y0 + y) | 0) >> sh;
        y0 = y;
        y = sinLookup((phase + scaledFb) | 0);
        y = Math.floor((y * gain) / 16777216) | 0;
        out[i] = (out[i] + y) | 0;
        phase = (phase + freq) | 0;
      }
    } else {
      for (let i = 0; i < N; i++) {
        gain += dgain;
        const scaledFb = ((y0 + y) | 0) >> sh;
        y0 = y;
        y = sinLookup((phase + scaledFb) | 0);
        y = Math.floor((y * gain) / 16777216) | 0;
        out[i] = y;
        phase = (phase + freq) | 0;
      }
    }
    fbBuf[0] = y0;
    fbBuf[1] = y;
  }

  render(output, params, algorithm, fbBuf, fbShift) {
    const kLevelThresh = 1120;
    const alg = ALGORITHMS[algorithm];
    const has = this.hasContents;
    has[0] = true;
    has[1] = false;
    has[2] = false;

    for (let op = 0; op < 6; op++) {
      const flags = alg[op];
      let add = (flags & OUT_BUS_ADD) !== 0;
      const param = params[op];
      const inbus = (flags >> 4) & 3;
      const outbus = flags & 3;
      const outptr = outbus === 0 ? output : outbus === 1 ? this.buf0 : this.buf1;

      const gain1 = param.gainOut;
      const gain2 = exp2Lookup(param.levelIn - (14 << 24));
      param.gainOut = gain2;

      if (gain1 >= kLevelThresh || gain2 >= kLevelThresh) {
        if (!has[outbus]) add = false;
        if (inbus === 0 || !has[inbus]) {
          if ((flags & 0xc0) === 0xc0 && fbShift < 16) {
            this.computeFb(outptr, param.phase, param.freq, gain1, gain2, fbBuf, fbShift, add);
          } else {
            this.computePure(outptr, param.phase, param.freq, gain1, gain2, add);
          }
        } else {
          const inptr = inbus === 1 ? this.buf0 : this.buf1;
          this.compute(outptr, inptr, param.phase, param.freq, gain1, gain2, add);
        }
        has[outbus] = true;
      } else if (!add) {
        has[outbus] = false;
      }
      param.phase = (param.phase + (param.freq << LG_N)) | 0;
    }
  }
}

// === Single Polyphonic Voice ===

class Dx7Note {
  constructor(srMultiplier, pitchEnvUnit, freqLut) {
    this.freqLut = freqLut;
    this.initialized = false;
    this.envs = Array.from({ length: 6 }, () => new Dx7Env(srMultiplier));
    this.pitchEnv = new Dx7PitchEnv(pitchEnvUnit);
    this.params = Array.from({ length: 6 }, () => ({
      levelIn: 0,
      gainOut: 0,
      freq: 0,
      phase: 0,
    }));
    this.basepitch = new Int32Array(6);
    this.opMode = new Uint8Array(6);
    this.ampModSens = new Uint32Array(6);
    this.fbBuf = new Int32Array(2);
    this.algorithm = 0;
    this.fbShift = 16;
    this.pitchModDepth = 0;
    this.pitchModSens = 0;
    this.ampModDepth = 0;
    this.opSwitch = 0x3f;
  }

  init(patch, midinote, velocity) {
    this.initialized = true;
    const rates = [0, 0, 0, 0];
    const levels = [0, 0, 0, 0];

    for (let op = 0; op < 6; op++) {
      const off = op * 21;
      for (let i = 0; i < 4; i++) {
        rates[i] = patch[off + i];
        levels[i] = patch[off + 4 + i];
      }
      let outlevel = scaleOutLevel(patch[off + 16]);
      outlevel += scaleLevel(
        midinote,
        patch[off + 8],
        patch[off + 9],
        patch[off + 10],
        patch[off + 11],
        patch[off + 12]
      );
      if (outlevel > 127) outlevel = 127;
      outlevel = outlevel << 5;
      outlevel += scaleVelocity(velocity, patch[off + 15]);
      if (outlevel < 0) outlevel = 0;

      const rs = scaleRate(midinote, patch[off + 13]);
      this.envs[op].init(rates, levels, outlevel, rs);

      const mode = patch[off + 17];
      const coarse = patch[off + 18];
      const fine = patch[off + 19];
      const detune = patch[off + 20];
      this.opMode[op] = mode;
      this.basepitch[op] = oscFreq(midinote, mode, coarse, fine, detune);
      this.ampModSens[op] = AMP_MOD_SENS_TAB[patch[off + 14] & 3];
    }

    for (let i = 0; i < 4; i++) {
      rates[i] = patch[126 + i];
      levels[i] = patch[130 + i];
    }
    this.pitchEnv.set(rates, levels);
    this.algorithm = patch[134] & 0x1f;
    const feedback = patch[135] & 7;
    this.fbShift = feedback !== 0 ? FEEDBACK_BITDEPTH - feedback : 16;
    this.pitchModDepth = (patch[139] * 165) >> 6;
    this.pitchModSens = PITCH_MOD_SENS_TAB[patch[143] & 7];
    this.ampModDepth = (patch[140] * 165) >> 6;
    this.opSwitch = patch[155] || 0x3f;
    this.fbBuf[0] = 0;
    this.fbBuf[1] = 0;
  }

  oscSync() {
    for (let i = 0; i < 6; i++) {
      this.params[i].gainOut = 0;
      this.params[i].phase = 0;
    }
    this.fbBuf[0] = 0;
    this.fbBuf[1] = 0;
  }

  transferPhase(src) {
    for (let i = 0; i < 6; i++) {
      this.params[i].phase = src.params[i].phase;
    }
  }

  keyup() {
    for (let op = 0; op < 6; op++) {
      this.envs[op].keydown(false);
    }
    this.pitchEnv.keydown(false);
  }

  isPlaying() {
    if (!this.initialized) return false;
    for (let i = 0; i < 6; i++) {
      if (isCarrier(this.algorithm, i) && this.envs[i].isActive()) return true;
    }
    return false;
  }

  compute(buf, lfoVal, lfoDelay, core) {
    // Pitch mod
    const pmd = this.pitchModDepth * lfoDelay;
    const senslfo = this.pitchModSens * (lfoVal - (1 << 23));
    const pmod1 = Math.abs(Math.floor((pmd * senslfo) / 549755813888)); // >> 39
    const pitchMod = (this.pitchEnv.getsample() + (senslfo < 0 ? -pmod1 : pmod1)) | 0;

    // Amp mod
    const invLfo = (1 << 24) - lfoVal;
    const amod1a = Math.floor((this.ampModDepth * lfoDelay) / 256);
    const amdMod = Math.floor((amod1a * invLfo) / 16777216);

    for (let op = 0; op < 6; op++) {
      if (!(this.opSwitch & (1 << op))) {
        this.envs[op].getsample();
        this.params[op].levelIn = 0;
      } else {
        const bp = this.basepitch[op];
        if (this.opMode[op]) {
          this.params[op].freq = freqLookup(this.freqLut, bp);
        } else {
          this.params[op].freq = freqLookup(this.freqLut, (bp + pitchMod) | 0);
        }

        let level = this.envs[op].getsample();
        const ams = this.ampModSens[op];
        if (ams !== 0 && amdMod !== 0) {
          const sensamp = Math.floor((amdMod * ams) / 16777216);
          const pt = Math.floor(Math.exp((sensamp / 262144) * 0.07 + 12.2));
          const ldiff = Math.floor((level * (pt * 16)) / 268435456);
          level = (level - ldiff) | 0;
        }
        this.params[op].levelIn = level;
      }
    }

    core.render(buf, this.params, this.algorithm, this.fbBuf, this.fbShift);
  }
}

// === Full 16-Voice Polyphonic DX7 Synthesizer ===

export class Dx7SynthEngine {
  constructor(sampleRate = 44100, engineMode = 'mark1') {
    initStaticTables();
    this.sampleRate = sampleRate;
    this.freqLut = createFreqLut(sampleRate);
    this.srMultiplier = Math.floor((44100.0 / sampleRate) * (1 << 24));
    this.pitchEnvUnit = Math.floor((N * (1 << 24)) / (21.3 * sampleRate) + 0.5);

    this.engineMkI = new EngineMkI();
    this.engineModern = new EngineModern();
    this.engineMode = engineMode;
    this.core = engineMode === 'modern' ? this.engineModern : this.engineMkI;

    this.lfo = new Dx7Lfo(sampleRate);
    this.patch = null;

    this.voices = Array.from({ length: MAX_ACTIVE_NOTES }, () => ({
      note: new Dx7Note(this.srMultiplier, this.pitchEnvUnit, this.freqLut),
      midiNote: -1,
      velocity: 0,
      keydown: false,
      live: false,
      keydownSeq: -1,
    }));

    this.currentVoice = 0;
    this.nextKeydownSeq = 0;

    // 64-sample block scratch buffers
    this.audioBuf = new Int32Array(N);
    this.sumBuf = new Float32Array(N);
    this.extraBuf = new Float32Array(N);
    this.extraBufSize = 0;

    // Dexed DC blocker (PluginFx.cpp)
    this.dcR = 1.0 - 126.0 / sampleRate;
    this.dcId = 0;
    this.dcOd = 0;
  }

  setEngineMode(mode) {
    this.engineMode = mode === 'modern' ? 'modern' : 'mark1';
    this.core = this.engineMode === 'modern' ? this.engineModern : this.engineMkI;
    for (const v of this.voices) {
      for (let i = 0; i < 6; i++) v.note.params[i].gainOut = 0;
    }
  }

  loadPatch(unpacked156) {
    this.panic();
    this.patch = new Uint8Array(unpacked156);
    if (this.patch.length < 156) {
      const padded = new Uint8Array(156);
      padded.set(this.patch);
      padded[155] = 0x3f;
      this.patch = padded;
    }
    this.lfo.reset(this.patch);
  }

  panic() {
    for (const v of this.voices) {
      v.midiNote = -1;
      v.keydown = false;
      v.live = false;
      v.note.oscSync();
    }
    this.extraBufSize = 0;
  }

  noteOn(midiNote, velocity = 100) {
    if (!this.patch) return;
    if (velocity <= 0) {
      this.noteOff(midiNote);
      return;
    }

    const transpose = this.patch[144] - 24;
    const pitch = Math.max(0, Math.min(127, midiNote + transpose));
    const velo = Math.max(1, Math.min(127, velocity));

    let triggerLfo = true;
    let bestIdx = this.currentVoice;
    let bestScore = -1;
    let idx = this.currentVoice;

    for (let i = 0; i < MAX_ACTIVE_NOTES; i++) {
      const v = this.voices[idx];
      if (v.keydown) triggerLfo = false;

      let score = 0;
      if (!v.note.isPlaying()) score += 4;
      if (!v.keydown) score += 2;
      if (v.midiNote === pitch) score += 1;
      if (
        score > bestScore ||
        (score === bestScore && v.keydownSeq < this.voices[bestIdx].keydownSeq)
      ) {
        bestIdx = idx;
        bestScore = score;
      }
      idx = (idx + 1) % MAX_ACTIVE_NOTES;
    }

    if (triggerLfo) this.lfo.keydown();

    const target = this.voices[bestIdx];
    this.currentVoice = (bestIdx + 1) % MAX_ACTIVE_NOTES;

    const voiceSteal = target.note.isPlaying();
    target.midiNote = pitch;
    target.velocity = velo;
    target.keydown = true;
    target.keydownSeq = this.nextKeydownSeq++;
    target.note.init(this.patch, pitch, velo);

    const oscSync = Boolean(this.patch[136]);
    if (oscSync && !voiceSteal) {
      target.note.oscSync();
    } else if (!oscSync) {
      for (let i = 0; i < MAX_ACTIVE_NOTES; i++) {
        if (i !== bestIdx && this.voices[i].note.isPlaying() && this.voices[i].midiNote === pitch) {
          target.note.transferPhase(this.voices[i].note);
          break;
        }
      }
    }
    target.live = true;
  }

  noteOff(midiNote) {
    if (!this.patch) return;
    const transpose = this.patch[144] - 24;
    const pitch = Math.max(0, Math.min(127, midiNote + transpose));
    for (let i = 0; i < MAX_ACTIVE_NOTES; i++) {
      const v = this.voices[i];
      if (v.midiNote === pitch && v.keydown) {
        v.keydown = false;
        v.note.keyup();
        break;
      }
    }
  }

  hasActiveVoices() {
    for (let i = 0; i < MAX_ACTIVE_NOTES; i++) {
      if (this.voices[i].live && this.voices[i].note.isPlaying()) return true;
    }
    return false;
  }

  renderSubBlock() {
    const sumBuf = this.sumBuf;
    const audioBuf = this.audioBuf;
    sumBuf.fill(0);

    const lfoVal = this.lfo.getsample();
    const lfoDelay = this.lfo.getdelay();

    for (let i = 0; i < MAX_ACTIVE_NOTES; i++) {
      const v = this.voices[i];
      if (!v.live) continue;

      if (!v.note.isPlaying()) {
        v.live = false;
        continue;
      }

      audioBuf.fill(0);
      v.note.compute(audioBuf, lfoVal, lfoDelay, this.core);

      for (let j = 0; j < N; j++) {
        const val = audioBuf[j] >> 4;
        const clipVal = val < -(1 << 24) ? -32768 : val >= (1 << 24) ? 32767 : val >> 9;
        let f = clipVal / 32768.0;
        if (f > 1) f = 1;
        else if (f < -1) f = -1;
        sumBuf[j] += f;
      }
    }
  }

  /**
   * Render `numSamples` mono float samples into `out` (starting at `outOffset`).
   */
  render(out, numSamples = out.length, outOffset = 0) {
    let i = 0;
    const flush = Math.min(numSamples, this.extraBufSize);
    for (; i < flush; i++) {
      out[outOffset + i] = this.extraBuf[i];
    }

    if (this.extraBufSize > numSamples) {
      const rem = this.extraBufSize - numSamples;
      for (let j = 0; j < rem; j++) {
        this.extraBuf[j] = this.extraBuf[j + numSamples];
      }
      this.extraBufSize = rem;
    } else {
      this.extraBufSize = 0;
      while (i < numSamples) {
        this.renderSubBlock();
        const jmax = numSamples - i;
        if (jmax >= N) {
          for (let j = 0; j < N; j++) {
            out[outOffset + i + j] = this.sumBuf[j];
          }
          i += N;
        } else {
          for (let j = 0; j < jmax; j++) {
            out[outOffset + i + j] = this.sumBuf[j];
          }
          for (let j = jmax; j < N; j++) {
            this.extraBuf[j - jmax] = this.sumBuf[j];
          }
          this.extraBufSize = N - jmax;
          i = numSamples;
        }
      }
    }

    // Dexed DC blocker
    const dcR = this.dcR;
    let dcId = this.dcId;
    let dcOd = this.dcOd;
    for (let k = 0; k < numSamples; k++) {
      const x = out[outOffset + k];
      const y = x - dcId + dcR * dcOd;
      dcId = x;
      dcOd = y;
      out[outOffset + k] = y;
    }
    this.dcId = dcId;
    this.dcOd = dcOd;
  }
}

/**
 * Offline render a list of EkiMelo notes through a DX7 patch into a mono Float32Array.
 * Great for unit testing and Node WAV exports!
 */
export function renderNotesOffline(notes, patch, { sampleRate = 44100, engineMode = 'mark1', tailSec = 1.2 } = {}) {
  const engine = new Dx7SynthEngine(sampleRate, engineMode);
  engine.loadPatch(patch);

  const events = [];
  let maxEndSec = 0;
  for (const n of notes) {
    const startFrame = Math.max(0, Math.round(n.startSec * sampleRate));
    const endFrame = Math.max(startFrame + 1, Math.round((n.startSec + n.durationSec) * sampleRate));
    if (n.startSec + n.durationSec > maxEndSec) maxEndSec = n.startSec + n.durationSec;
    events.push({ frame: startFrame, type: 'on', midi: n.midi, velocity: n.velocity ?? 100 });
    events.push({ frame: endFrame, type: 'off', midi: n.midi, velocity: 0 });
  }
  events.sort((a, b) => a.frame - b.frame || (a.type === 'off' ? -1 : 1));

  const totalFrames = Math.ceil((maxEndSec + tailSec) * sampleRate);
  const out = new Float32Array(totalFrames);
  let evIdx = 0;
  let pos = 0;

  while (pos < totalFrames) {
    while (evIdx < events.length && events[evIdx].frame <= pos) {
      const ev = events[evIdx++];
      if (ev.type === 'on') engine.noteOn(ev.midi, ev.velocity);
      else engine.noteOff(ev.midi);
    }
    const nextEventFrame = evIdx < events.length ? events[evIdx].frame : totalFrames;
    const chunk = Math.min(N, nextEventFrame - pos, totalFrames - pos);
    engine.render(out, chunk, pos);
    pos += chunk;
  }
  return out;
}
