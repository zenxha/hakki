/**
 * Restrained, nonchalant Tokyo atmosphere & audio-reactive particle layer.
 * Renders on a DPR-scaled <canvas> synchronized to the SVG map camera:
 *  1. Flowing river current dashes (Sumida, Arakawa, Kanda, Nihonbashi, Meguro, Tama)
 *  2. Tokyo Bay water light glints tinted by the 24h solar lightmap
 *  3. Ambient train departure ripples
 *  4. Audio-reactive concentric acoustic waves & pitch-mapped note motes on note onset
 *  5. Sparse seasonal air motes (golden-hour dust, night specks, subtle sakura petals near parks/spring tunes)
 */

import { project, TOKYO_RIVERS, TOKYO_PARKS } from './geography.js';

const SPRING_MELODIES = new Set([
  'sakura-sakura-a',
  'sakura-sakura-b',
  'haru',
  'haru-tremolo',
  'hana-no-hokorobi',
  'spring-box',
]);

const LINE_HEX_NIGHT = { JY: '#80c342', JC: '#f15a22', JB: '#ffd400', JK: '#00b2e5' };
const LINE_HEX_DAY = { JY: '#5e9e28', JC: '#d94816', JB: '#c79a00', JK: '#008bb8' };

function buildPolylineMetrics(coords) {
  const pts = coords.map(([lng, lat]) => project(lng, lat));
  const cumLen = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    cumLen.push(total);
  }
  return { pts, cumLen, length: total };
}

function samplePolyline(metric, dist) {
  const { pts, cumLen, length } = metric;
  if (!pts.length || length <= 0) return { x: 0, y: 0, angle: 0 };
  const d = Math.max(0, Math.min(length, dist));
  let lo = 0;
  let hi = cumLen.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumLen[mid] <= d) lo = mid;
    else hi = mid;
  }
  const span = cumLen[hi] - cumLen[lo];
  const t = span > 1e-6 ? (d - cumLen[lo]) / span : 0;
  const a = pts[lo];
  const b = pts[hi];
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    angle: Math.atan2(b.y - a.y, b.x - a.x),
  };
}

// Deterministic lightweight PRNG so initial water glints & currents look balanced every load
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class TokyoParticleLayer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.atmosphere = null;
    this.activeMelodyId = null;
    this.paMode = false;

    const rand = mulberry32(19890301);

    // 1. River current dashes flowing upstream -> downstream
    this.riverTracks = TOKYO_RIVERS.map((r) => ({
      id: r.id,
      width: r.width,
      speed: (r.flowSpeed || 0.4) * 16,
      metric: buildPolylineMetrics(r.coords),
    }));

    this.currents = [];
    for (const rt of this.riverTracks) {
      const count = Math.max(4, Math.round(rt.metric.length / 55));
      for (let i = 0; i < count; i++) {
        this.currents.push({
          track: rt,
          dist: (i / count + rand() * 0.12) * rt.metric.length,
          len: 5 + rand() * 7,
          offset: (rand() - 0.5) * Math.max(0.8, rt.width * 0.42),
          phase: rand() * Math.PI * 2,
        });
      }
    }

    // 2. Tokyo Bay shimmering light glints (placed inside open bay waters east of Shinagawa/Odaiba)
    this.bayGlints = [];
    for (let i = 0; i < 30; i++) {
      const lng = 139.772 + rand() * 0.145;
      const lat = 35.515 + rand() * 0.125;
      // Avoid Odaiba / Toyosu island interiors roughly
      if (lng < 139.806 && lat > 35.616 && lat < 35.665) continue;
      const p = project(lng, lat);
      this.bayGlints.push({
        x: p.x,
        y: p.y,
        len: 4.5 + rand() * 8.5,
        phase: rand() * Math.PI * 2,
        freq: 0.55 + rand() * 0.85,
      });
    }

    // 3. Sparse seasonal air motes + subtle sakura petals seeded near Tokyo parks
    const sakuraCenters = TOKYO_PARKS.filter((p) => p.sakura).map((park) => {
      const sum = park.coords.reduce(
        (acc, [lng, lat]) => [acc[0] + lng, acc[1] + lat],
        [0, 0]
      );
      return project(sum[0] / park.coords.length, sum[1] / park.coords.length);
    });

    this.airMotes = [];
    for (let i = 0; i < 24; i++) {
      const isPetal = i < 10 && sakuraCenters.length > 0;
      const center = isPetal ? sakuraCenters[i % sakuraCenters.length] : { x: 0, y: 0 };
      const spreadX = isPetal ? 110 : 520;
      const spreadY = isPetal ? 110 : 520;
      this.airMotes.push({
        isPetal,
        anchorX: center.x,
        anchorY: center.y,
        spreadX,
        spreadY,
        x: center.x + (rand() - 0.5) * spreadX,
        y: center.y + (rand() - 0.5) * spreadY,
        vx: (isPetal ? 5.5 : 2.8) + rand() * 4.5,
        vy: (isPetal ? 3.2 : -1.2) + (rand() - 0.5) * 3.0,
        size: isPetal ? 1.5 + rand() * 1.1 : 0.9 + rand() * 1.1,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 1.4,
        phase: rand() * Math.PI * 2,
      });
    }

    // 4. Ephemeral rings & note motes (train departures + audio-reactive note onsets)
    this.ripples = [];
    this.noteMotes = [];
    this.elapsed = 0;
  }

  setAtmosphere(atmo) {
    this.atmosphere = atmo;
  }

  setPlaybackContext({ melodyId, paMode }) {
    this.activeMelodyId = melodyId || null;
    this.paMode = Boolean(paMode);
  }

  /**
   * Subtle hairline concentric ripple when an ambient train departs a platform.
   */
  emitTrainDeparture({ x, y, line }) {
    if (this.ripples.length > 48) this.ripples.shift();
    const isDay = Boolean(this.atmosphere?.isLightTheme);
    const palette = isDay ? LINE_HEX_DAY : LINE_HEX_NIGHT;
    this.ripples.push({
      x,
      y,
      age: 0,
      maxAge: 1.45,
      r0: 4.5,
      r1: 20,
      color: palette[line] || (isDay ? '#21201d' : '#e2dfd6'),
      alpha: isDay ? 0.34 : 0.36,
      lineWidth: 0.9,
      dashed: false,
    });
  }

  /**
   * Audio-reactive ripple + pitch-mapped mote emitted on each note onset during melody playback.
   */
  emitNoteOnset({ x, y, midi = 69, velocity = 96, isBell = false, isSpring = false }) {
    if (this.ripples.length > 56) this.ripples.shift();
    if (this.noteMotes.length > 64) this.noteMotes.shift();

    const isDay = Boolean(this.atmosphere?.isLightTheme);
    const velNorm = Math.max(0.25, Math.min(1, velocity / 127));
    const pitchNorm = Math.max(0, Math.min(1, (midi - 48) / 36));
    const paSpread = this.paMode ? 1.45 : 1.0;

    // Acoustic ring from the playing station
    this.ripples.push({
      x,
      y,
      age: 0,
      maxAge: (isBell ? 0.85 : 1.55) * paSpread,
      r0: 6.0,
      r1: (isBell ? 26 : 36 + pitchNorm * 22) * paSpread,
      color: isDay ? '#b8382b' : '#d44d3e',
      alpha: (0.28 + velNorm * 0.34) * (this.paMode ? 0.82 : 1.0),
      lineWidth: isBell ? 1.15 : 0.95,
      dashed: this.paMode,
    });

    // 1-2 gentle pitch-mapped motes drifting off the station
    const moteCount = isSpring ? 2 : 1;
    for (let i = 0; i < moteCount; i++) {
      const theta = -Math.PI * 0.5 + (Math.random() - 0.5) * 2.2;
      const spd = (10 + pitchNorm * 14) * (0.7 + Math.random() * 0.5);
      this.noteMotes.push({
        x: x + Math.cos(theta) * 5,
        y: y + Math.sin(theta) * 5,
        vx: Math.cos(theta) * spd,
        vy: Math.sin(theta) * spd - 4,
        age: 0,
        maxAge: 1.4 + Math.random() * 0.9,
        size: isSpring ? 1.9 : 1.1 + velNorm * 0.9,
        isPetal: isSpring,
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 2.4,
      });
    }
  }

  step(dtSec, reducedMotion = false) {
    const dt = reducedMotion ? 0 : Math.min(0.06, Math.max(0, dtSec));
    this.elapsed += dt;

    // Advance river currents
    for (const c of this.currents) {
      c.dist = (c.dist + c.track.speed * dt) % c.track.metric.length;
    }

    // Advance sparse air motes
    const springBoost = SPRING_MELODIES.has(this.activeMelodyId) ? 1.45 : 1.0;
    for (const m of this.airMotes) {
      m.x += (m.vx + Math.sin(this.elapsed * 0.7 + m.phase) * 2.4) * dt * springBoost;
      m.y += (m.vy + Math.cos(this.elapsed * 0.55 + m.phase) * 1.8) * dt * springBoost;
      m.angle += m.spin * dt;

      if (m.x > m.anchorX + m.spreadX * 0.6) m.x = m.anchorX - m.spreadX * 0.6;
      if (m.x < m.anchorX - m.spreadX * 0.6) m.x = m.anchorX + m.spreadX * 0.6;
      if (m.y > m.anchorY + m.spreadY * 0.6) m.y = m.anchorY - m.spreadY * 0.6;
      if (m.y < m.anchorY - m.spreadY * 0.6) m.y = m.anchorY + m.spreadY * 0.6;
    }

    // Advance ephemeral ripples
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.age += Math.min(0.06, Math.max(0.008, dtSec));
      if (r.age >= r.maxAge) this.ripples.splice(i, 1);
    }

    // Advance note motes
    for (let i = this.noteMotes.length - 1; i >= 0; i--) {
      const m = this.noteMotes[i];
      m.age += Math.min(0.06, Math.max(0.008, dtSec));
      if (m.age >= m.maxAge) {
        this.noteMotes.splice(i, 1);
        continue;
      }
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.vx *= 0.985;
      m.vy *= 0.985;
      m.angle += m.spin * dt;
    }
  }

  render(cam, width, height) {
    if (!this.canvas || !this.ctx || width < 10 || height < 10) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.floor(width * dpr);
    const targetH = Math.floor(height * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const tx = width / 2 - cam.cx * cam.zoom;
    const ty = height / 2 - cam.cy * cam.zoom;
    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(cam.zoom, cam.zoom);

    const isDay = Boolean(this.atmosphere?.isLightTheme);
    const sunRgb = this.atmosphere?.rgb?.sunTint || [226, 223, 214];
    const glintStrength = this.atmosphere?.waterGlint ?? 0.45;
    const nightGlow = this.atmosphere?.nightGlow ?? 0.5;
    const isSpringMelody = SPRING_MELODIES.has(this.activeMelodyId);

    // 1. River current dashes
    ctx.lineCap = 'round';
    const riverColor = isDay
      ? `rgba(255, 253, 248, 0.55)`
      : `rgba(170, 204, 234, 0.24)`;
    ctx.strokeStyle = riverColor;
    ctx.lineWidth = Math.max(0.55, 0.85 / Math.sqrt(cam.zoom));
    for (const c of this.currents) {
      const s = samplePolyline(c.track.metric, c.dist);
      const nx = -Math.sin(s.angle) * c.offset;
      const ny = Math.cos(s.angle) * c.offset;
      const cx = s.x + nx;
      const cy = s.y + ny;
      const half = c.len * 0.5;
      const pulse = 0.55 + 0.45 * Math.sin(this.elapsed * 1.4 + c.phase);
      ctx.globalAlpha = pulse * (isDay ? 0.42 : 0.30);
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(s.angle) * half, cy - Math.sin(s.angle) * half);
      ctx.lineTo(cx + Math.cos(s.angle) * half, cy + Math.sin(s.angle) * half);
      ctx.stroke();
    }

    // 2. Tokyo Bay water glints
    ctx.strokeStyle = `rgb(${sunRgb[0]}, ${sunRgb[1]}, ${sunRgb[2]})`;
    ctx.lineWidth = Math.max(0.65, 1.0 / Math.sqrt(cam.zoom));
    for (const g of this.bayGlints) {
      const wave = 0.5 + 0.5 * Math.sin(this.elapsed * g.freq + g.phase);
      const alpha = wave * wave * glintStrength * (isDay ? 0.42 : 0.34);
      if (alpha < 0.02) continue;
      ctx.globalAlpha = alpha;
      const half = g.len * (0.65 + 0.35 * wave) * 0.5;
      ctx.beginPath();
      ctx.moveTo(g.x - half, g.y);
      ctx.lineTo(g.x + half, g.y);
      ctx.stroke();
    }

    // 3. Sparse seasonal air motes & subtle sakura petals
    for (const m of this.airMotes) {
      const breath = 0.55 + 0.45 * Math.sin(this.elapsed * 0.9 + m.phase);
      if (m.isPetal) {
        ctx.save();
        ctx.translate(m.x, m.y);
        ctx.rotate(m.angle);
        ctx.globalAlpha = breath * (isSpringMelody ? 0.46 : (isDay ? 0.28 : 0.20));
        ctx.fillStyle = isDay ? '#d89aa4' : '#e6bfc6';
        ctx.beginPath();
        ctx.ellipse(0, 0, m.size * 1.25, m.size * 0.62, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.globalAlpha = breath * (isDay ? 0.16 : 0.14 + nightGlow * 0.08);
        ctx.fillStyle = isDay
          ? `rgb(${sunRgb[0]}, ${sunRgb[1]}, ${sunRgb[2]})`
          : '#e2dfd6';
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 4. Concentric acoustic & train-departure ripples
    for (const r of this.ripples) {
      const p = Math.min(1, r.age / r.maxAge);
      const easeOut = 1 - Math.pow(1 - p, 2.4);
      const radius = r.r0 + (r.r1 - r.r0) * easeOut;
      const alpha = r.alpha * Math.pow(1 - p, 1.7);
      if (alpha < 0.01) continue;

      ctx.globalAlpha = alpha;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.lineWidth / Math.sqrt(Math.max(0.6, cam.zoom));
      ctx.setLineDash(r.dashed ? [3, 3] : []);
      ctx.beginPath();
      ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 5. Audio-reactive pitch-mapped note motes
    for (const m of this.noteMotes) {
      const p = Math.min(1, m.age / m.maxAge);
      const alpha = Math.sin(Math.PI * Math.min(1, p * 1.15)) * (1 - p) * (isDay ? 0.72 : 0.68);
      if (alpha < 0.01) continue;
      ctx.globalAlpha = alpha;
      if (m.isPetal) {
        ctx.save();
        ctx.translate(m.x, m.y);
        ctx.rotate(m.angle);
        ctx.fillStyle = isDay ? '#d47c8a' : '#f0c4cc';
        ctx.beginPath();
        ctx.ellipse(0, 0, m.size * 1.3, m.size * 0.65, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.fillStyle = isDay ? '#b8382b' : '#e2dfd6';
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }
}
