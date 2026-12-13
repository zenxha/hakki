/**
 * Restrained, nonchalant Tokyo atmosphere & subtle acoustic particle layer.
 * Renders on a DPR-scaled <canvas> synchronized to the SVG map camera:
 *  1. Flowing river current dashes (Sumida, Arakawa, Kanda, Nihonbashi, Meguro, Tama)
 *  2. Tokyo Bay water light glints tinted by the 24h solar lightmap
 *  3. Whisper-soft train departure pulses & throttled hairline acoustic rings on note onset
 *  4. Very fine seasonal air specks near Tokyo parks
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
    this.lastNoteRippleAt = -1;

    const rand = mulberry32(19890301);

    // 1. River current dashes flowing upstream -> downstream
    this.riverTracks = TOKYO_RIVERS.map((r) => ({
      id: r.id,
      width: r.width,
      speed: (r.flowSpeed || 0.4) * 14,
      metric: buildPolylineMetrics(r.coords),
    }));

    this.currents = [];
    for (const rt of this.riverTracks) {
      const count = Math.max(4, Math.round(rt.metric.length / 60));
      for (let i = 0; i < count; i++) {
        this.currents.push({
          track: rt,
          dist: (i / count + rand() * 0.12) * rt.metric.length,
          len: 4.5 + rand() * 6.5,
          offset: (rand() - 0.5) * Math.max(0.6, rt.width * 0.35),
          phase: rand() * Math.PI * 2,
        });
      }
    }

    // 2. Tokyo Bay shimmering light glints in open bay waters
    this.bayGlints = [];
    for (let i = 0; i < 28; i++) {
      const lng = 139.805 + rand() * 0.14;
      const lat = 35.515 + rand() * 0.115;
      const p = project(lng, lat);
      this.bayGlints.push({
        x: p.x,
        y: p.y,
        len: 4 + rand() * 7.5,
        phase: rand() * Math.PI * 2,
        freq: 0.5 + rand() * 0.75,
      });
    }

    // 3. Ultra-fine seasonal air specks near Tokyo parks
    const sakuraCenters = TOKYO_PARKS.filter((p) => p.sakura).map((park) => {
      const sum = park.coords.reduce(
        (acc, [lng, lat]) => [acc[0] + lng, acc[1] + lat],
        [0, 0]
      );
      return project(sum[0] / park.coords.length, sum[1] / park.coords.length);
    });

    this.airMotes = [];
    for (let i = 0; i < 16; i++) {
      const isPetal = i < 6 && sakuraCenters.length > 0;
      const center = isPetal ? sakuraCenters[i % sakuraCenters.length] : { x: 0, y: 0 };
      const spreadX = isPetal ? 95 : 480;
      const spreadY = isPetal ? 95 : 480;
      this.airMotes.push({
        isPetal,
        anchorX: center.x,
        anchorY: center.y,
        spreadX,
        spreadY,
        x: center.x + (rand() - 0.5) * spreadX,
        y: center.y + (rand() - 0.5) * spreadY,
        vx: (isPetal ? 4.2 : 2.2) + rand() * 3.0,
        vy: (isPetal ? 2.4 : -0.9) + (rand() - 0.5) * 2.2,
        size: isPetal ? 0.95 + rand() * 0.45 : 0.55 + rand() * 0.35,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 1.1,
        phase: rand() * Math.PI * 2,
      });
    }

    // 4. Whisper-thin ephemeral ripples (throttled; zero blobby floating dots)
    this.ripples = [];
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
   * Subtle hairline pulse when an ambient train departs a platform.
   */
  emitTrainDeparture({ x, y, line }) {
    if (this.ripples.length > 24) this.ripples.shift();
    const isDay = Boolean(this.atmosphere?.isLightTheme);
    const palette = isDay ? LINE_HEX_DAY : LINE_HEX_NIGHT;
    this.ripples.push({
      x,
      y,
      age: 0,
      maxAge: 1.05,
      r0: 4.5,
      r1: 11.5,
      color: palette[line] || (isDay ? '#21201d' : '#e2dfd6'),
      alpha: isDay ? 0.16 : 0.18,
      lineWidth: 0.6,
      dashed: false,
    });
  }

  /**
   * Restrained, throttled hairline acoustic pulse on melody note onset (no stray dots).
   */
  emitNoteOnset({ x, y, midi = 69, velocity = 96, isBell = false }) {
    if (this.lastNoteRippleAt >= 0 && this.elapsed - this.lastNoteRippleAt < 0.18) {
      return;
    }
    this.lastNoteRippleAt = this.elapsed;
    if (this.ripples.length > 28) this.ripples.shift();

    const isDay = Boolean(this.atmosphere?.isLightTheme);
    const velNorm = Math.max(0.3, Math.min(1, velocity / 127));
    const pitchNorm = Math.max(0, Math.min(1, (midi - 48) / 36));
    const paSpread = this.paMode ? 1.2 : 1.0;

    this.ripples.push({
      x,
      y,
      age: 0,
      maxAge: (isBell ? 0.7 : 1.15) * paSpread,
      r0: 6.2,
      r1: (isBell ? 14 : 15 + pitchNorm * 5.5) * paSpread,
      color: isDay ? '#b8382b' : '#d44d3e',
      alpha: (0.11 + velNorm * 0.12) * (this.paMode ? 0.85 : 1.0),
      lineWidth: 0.65,
      dashed: false,
    });
  }

  step(dtSec, reducedMotion = false) {
    const dt = reducedMotion ? 0 : Math.min(0.06, Math.max(0, dtSec));
    this.elapsed += dt;

    for (const c of this.currents) {
      c.dist = (c.dist + c.track.speed * dt) % c.track.metric.length;
    }

    const springBoost = SPRING_MELODIES.has(this.activeMelodyId) ? 1.35 : 1.0;
    for (const m of this.airMotes) {
      m.x += (m.vx + Math.sin(this.elapsed * 0.65 + m.phase) * 1.8) * dt * springBoost;
      m.y += (m.vy + Math.cos(this.elapsed * 0.5 + m.phase) * 1.4) * dt * springBoost;
      m.angle += m.spin * dt;

      if (m.x > m.anchorX + m.spreadX * 0.6) m.x = m.anchorX - m.spreadX * 0.6;
      if (m.x < m.anchorX - m.spreadX * 0.6) m.x = m.anchorX + m.spreadX * 0.6;
      if (m.y > m.anchorY + m.spreadY * 0.6) m.y = m.anchorY - m.spreadY * 0.6;
      if (m.y < m.anchorY - m.spreadY * 0.6) m.y = m.anchorY + m.spreadY * 0.6;
    }

    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.age += Math.min(0.06, Math.max(0.008, dtSec));
      if (r.age >= r.maxAge) this.ripples.splice(i, 1);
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
    ctx.strokeStyle = isDay
      ? 'rgba(255, 253, 248, 0.48)'
      : 'rgba(170, 204, 234, 0.22)';
    ctx.lineWidth = Math.max(0.5, 0.75 / Math.sqrt(cam.zoom));
    for (const c of this.currents) {
      const s = samplePolyline(c.track.metric, c.dist);
      const nx = -Math.sin(s.angle) * c.offset;
      const ny = Math.cos(s.angle) * c.offset;
      const cx = s.x + nx;
      const cy = s.y + ny;
      const half = c.len * 0.5;
      const pulse = 0.55 + 0.45 * Math.sin(this.elapsed * 1.3 + c.phase);
      ctx.globalAlpha = pulse * (isDay ? 0.36 : 0.26);
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(s.angle) * half, cy - Math.sin(s.angle) * half);
      ctx.lineTo(cx + Math.cos(s.angle) * half, cy + Math.sin(s.angle) * half);
      ctx.stroke();
    }

    // 2. Tokyo Bay water glints
    ctx.strokeStyle = `rgb(${sunRgb[0]}, ${sunRgb[1]}, ${sunRgb[2]})`;
    ctx.lineWidth = Math.max(0.55, 0.85 / Math.sqrt(cam.zoom));
    for (const g of this.bayGlints) {
      const wave = 0.5 + 0.5 * Math.sin(this.elapsed * g.freq + g.phase);
      const alpha = wave * wave * glintStrength * (isDay ? 0.36 : 0.28);
      if (alpha < 0.02) continue;
      ctx.globalAlpha = alpha;
      const half = g.len * (0.65 + 0.35 * wave) * 0.5;
      ctx.beginPath();
      ctx.moveTo(g.x - half, g.y);
      ctx.lineTo(g.x + half, g.y);
      ctx.stroke();
    }

    // 3. Very subtle seasonal air specks
    for (const m of this.airMotes) {
      const breath = 0.55 + 0.45 * Math.sin(this.elapsed * 0.85 + m.phase);
      if (m.isPetal) {
        ctx.save();
        ctx.translate(m.x, m.y);
        ctx.rotate(m.angle);
        ctx.globalAlpha = breath * (isSpringMelody ? 0.34 : (isDay ? 0.2 : 0.14));
        ctx.fillStyle = isDay ? '#d89aa4' : '#e6bfc6';
        ctx.beginPath();
        ctx.ellipse(0, 0, m.size * 1.2, m.size * 0.58, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.globalAlpha = breath * (isDay ? 0.11 : 0.09 + nightGlow * 0.05);
        ctx.fillStyle = isDay
          ? `rgb(${sunRgb[0]}, ${sunRgb[1]}, ${sunRgb[2]})`
          : '#e2dfd6';
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 4. Whisper-thin acoustic & train departure pulses
    for (const r of this.ripples) {
      const p = Math.min(1, r.age / r.maxAge);
      const easeOut = 1 - Math.pow(1 - p, 2.2);
      const radius = r.r0 + (r.r1 - r.r0) * easeOut;
      const alpha = r.alpha * Math.pow(1 - p, 1.9);
      if (alpha < 0.008) continue;

      ctx.globalAlpha = alpha;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.lineWidth / Math.sqrt(Math.max(0.6, cam.zoom));
      ctx.beginPath();
      ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }
}
