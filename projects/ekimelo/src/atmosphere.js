/**
 * Continuous 24-hour Minecraft-style solar lightmap & Tokyo JST service clock.
 * Smoothly blends map geography, floating UI glass, directional sun-wash,
 * and station/train glow across the full 24h Tokyo day while maintaining
 * crisp text/rail contrast at every minute of the cycle.
 */

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function mixRgb(a, b, t) {
  const k = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ];
}

function rgbStr(rgb, alpha = null) {
  if (alpha === null || alpha >= 0.999) {
    return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
  }
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
}

function lerp(a, b, t) {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function smoothstep(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/**
 * Relative luminance (WCAG) for automated contrast safety verification.
 */
export function relativeLuminance([r, g, b]) {
  const s = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
}

export function contrastRatio(rgbA, rgbB) {
  const l1 = relativeLuminance(rgbA);
  const l2 = relativeLuminance(rgbB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * 24-hour cyclic atmosphere keyframes.
 * Notice the narrow, intentional dark↔light twilight crossings (06:00→06:45 and
 * 17:50→18:30) where surface palettes shift gracefully while ink stays high-contrast.
 */
const KEYFRAMES = [
  {
    hour: 0.0, // Midnight — HAKKI nocturnal tape OLED
    phase: 'night',
    phaseJa: '深夜',
    land: '#0d0d0c',
    water: '#080e16',
    waterDeep: '#050a10',
    park: '#121812',
    bg: '#111110',
    oled: '#0b0b0a',
    surface: '#191917',
    sheetAlpha: 0.90,
    sunTint: '#5c7fb8',
    sunAlpha: 0.05,
    nightGlow: 1.0,
    waterGlint: 0.45,
    dayAmount: 0.0,
  },
  {
    hour: 4.5, // Pre-dawn / First train (始発)
    phase: 'pre-dawn',
    phaseJa: '始発',
    land: '#121620',
    water: '#0c1524',
    waterDeep: '#080f1b',
    park: '#141e1c',
    bg: '#141822',
    oled: '#0e1119',
    surface: '#1c212e',
    sheetAlpha: 0.89,
    sunTint: '#8da4db',
    sunAlpha: 0.10,
    nightGlow: 0.82,
    waterGlint: 0.35,
    dayAmount: 0.0,
  },
  {
    hour: 5.85, // Sunrise glow (朝焼け — still dark warm indigo/umber before ink flip)
    phase: 'dawn',
    phaseJa: '朝焼け',
    land: '#201a1c',
    water: '#171d29',
    waterDeep: '#101520',
    park: '#21221b',
    bg: '#1f191b',
    oled: '#161214',
    surface: '#2a2224',
    sheetAlpha: 0.88,
    sunTint: '#e3966b',
    sunAlpha: 0.22,
    nightGlow: 0.45,
    waterGlint: 0.72,
    dayAmount: 0.0,
  },
  {
    hour: 6.75, // Early morning — warm Japanese paper wakes up
    phase: 'morning',
    phaseJa: '朝',
    land: '#ebe3d6',
    water: '#cad6de',
    waterDeep: '#bac8d2',
    park: '#dce2d2',
    bg: '#f0e9dd',
    oled: '#e4dccd',
    surface: '#e3d9c8',
    sheetAlpha: 0.88,
    sunTint: '#f0b67f',
    sunAlpha: 0.18,
    nightGlow: 0.0,
    waterGlint: 0.60,
    dayAmount: 1.0,
  },
  {
    hour: 12.5, // Midday — crisp nonchalant architectural drafting paper
    phase: 'day',
    phaseJa: '日中',
    land: '#eeebe3',
    water: '#d4e0e6',
    waterDeep: '#c6d5dd',
    park: '#e1e7da',
    bg: '#f4f1ea',
    oled: '#e7e3d9',
    surface: '#e8e4da',
    sheetAlpha: 0.88,
    sunTint: '#fff7e4',
    sunAlpha: 0.12,
    nightGlow: 0.0,
    waterGlint: 0.42,
    dayAmount: 1.0,
  },
  {
    hour: 16.85, // Golden hour — sunlit amber drafting stock (西日)
    phase: 'dusk',
    phaseJa: '夕暮れ',
    land: '#e8d8c1',
    water: '#bcc8d0',
    waterDeep: '#adbac4',
    park: '#d8d7be',
    bg: '#efe2ce',
    oled: '#e1d1b8',
    surface: '#e2d1b9',
    sheetAlpha: 0.89,
    sunTint: '#e49253',
    sunAlpha: 0.24,
    nightGlow: 0.12,
    waterGlint: 0.85,
    dayAmount: 1.0,
  },
  {
    hour: 17.75, // Late sunset — deep warm parchment just before twilight flip
    phase: 'dusk',
    phaseJa: '黄昏',
    land: '#d9c1a8',
    water: '#9facbc',
    waterDeep: '#8f9eb0',
    park: '#c6c1aa',
    bg: '#e2cdb6',
    oled: '#d2ba9f',
    surface: '#d6bea4',
    sheetAlpha: 0.89,
    sunTint: '#d87654',
    sunAlpha: 0.26,
    nightGlow: 0.28,
    waterGlint: 0.78,
    dayAmount: 1.0,
  },
  {
    hour: 18.55, // Blue hour — Prussian dusk nightfall
    phase: 'blue hour',
    phaseJa: '宵',
    land: '#151923',
    water: '#0d1626',
    waterDeep: '#09101d',
    park: '#17211d',
    bg: '#161b25',
    oled: '#0f131b',
    surface: '#1f2532',
    sheetAlpha: 0.90,
    sunTint: '#c96f5d',
    sunAlpha: 0.15,
    nightGlow: 0.85,
    waterGlint: 0.58,
    dayAmount: 0.0,
  },
  {
    hour: 20.5, // Evening settling into nocturnal tape
    phase: 'night',
    phaseJa: '夜',
    land: '#0f0f0f',
    water: '#091019',
    waterDeep: '#060b12',
    park: '#131913',
    bg: '#121211',
    oled: '#0b0b0a',
    surface: '#1a1a18',
    sheetAlpha: 0.90,
    sunTint: '#6c8ac4',
    sunAlpha: 0.06,
    nightGlow: 0.96,
    waterGlint: 0.48,
    dayAmount: 0.0,
  },
];

const DARK_INK = {
  fg: hexToRgb('#e2dfd6'),
  muted: hexToRgb('#848078'),
  dim: hexToRgb('#54514b'),
  labelJa: hexToRgb('#949087'),
  labelMajor: hexToRgb('#e4e1d8'),
  labelEn: hexToRgb('#747068'),
  geoWater: hexToRgb('#8ba9c5'),
  geoPark: hexToRgb('#8eab8a'),
  geoLand: hexToRgb('#8e8a82'),
  shore: hexToRgb('#8daec9'),
  parkStroke: hexToRgb('#90b08a'),
  led: hexToRgb('#d44d3e'),
};

const LIGHT_INK = {
  fg: hexToRgb('#21201d'),
  muted: hexToRgb('#5f5c54'),
  dim: hexToRgb('#8c887d'),
  labelJa: hexToRgb('#524f48'),
  labelMajor: hexToRgb('#1b1a18'),
  labelEn: hexToRgb('#6d6960'),
  geoWater: hexToRgb('#4f6d84'),
  geoPark: hexToRgb('#536b50'),
  geoLand: hexToRgb('#6e6a60'),
  shore: hexToRgb('#7692a6'),
  parkStroke: hexToRgb('#799374'),
  led: hexToRgb('#b8382b'),
};

/**
 * Current wall-clock time in Asia/Tokyo (JST, UTC+9).
 */
export function getTokyoTimeParts(date = new Date()) {
  const jstMs = date.getTime() + 9 * 3600 * 1000;
  const jst = new Date(jstMs);
  const hours = jst.getUTCHours();
  const minutes = jst.getUTCMinutes();
  const seconds = jst.getUTCSeconds();
  const decimalHour = hours + minutes / 60 + seconds / 3600;
  return { hours, minutes, seconds, decimalHour };
}

export function formatClockHour(decimalHour) {
  const wrapped = ((decimalHour % 24) + 24) % 24;
  const totalMin = Math.floor(wrapped * 60 + 0.0001);
  const h = Math.floor(totalMin / 60) % 24;
  const m = totalMin % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Real Tokyo rail service rhythm by hour of day (JST):
 * returns service state, target train density factor [0..1], and headway metadata.
 */
export function getServiceSchedule(decimalHour) {
  const h = ((decimalHour % 24) + 24) % 24;
  if (h >= 1.0 && h < 4.5) {
    return { mode: 'overnight', label: 'maintenance', labelJa: '終電後', density: 0.0, speedMul: 0.0, jyCount: 0, commuterCount: 0 };
  }
  if (h >= 4.5 && h < 6.5) {
    const ramp = smoothstep((h - 4.5) / 2.0);
    return { mode: 'first-train', label: 'first trains', labelJa: '始発', density: 0.3 + ramp * 0.35, speedMul: 0.92, jyCount: Math.round(6 + ramp * 6), commuterCount: 4 };
  }
  if (h >= 7.25 && h < 9.5) {
    return { mode: 'rush-am', label: 'morning rush', labelJa: '朝ラッシュ', density: 1.0, speedMul: 1.06, jyCount: 20, commuterCount: 14 };
  }
  if (h >= 17.5 && h < 20.25) {
    return { mode: 'rush-pm', label: 'evening rush', labelJa: '夕ラッシュ', density: 0.95, speedMul: 1.04, jyCount: 18, commuterCount: 12 };
  }
  if (h >= 22.5 || h < 1.0) {
    const lateProgress = h >= 22.5 ? (h - 22.5) / 2.5 : (h + 1.5) / 2.5;
    const taper = Math.max(0.15, 1 - smoothstep(lateProgress) * 0.85);
    return { mode: 'last-train', label: 'last trains', labelJa: '終電帯', density: taper, speedMul: 0.96, jyCount: Math.max(2, Math.round(10 * taper)), commuterCount: Math.max(2, Math.round(6 * taper)) };
  }
  return { mode: 'daytime', label: 'regular', labelJa: '日中ダイヤ', density: 0.65, speedMul: 1.0, jyCount: 12, commuterCount: 8 };
}

/**
 * Evaluate continuous 24h atmosphere tokens for any hour in [0, 24).
 */
export function evaluateAtmosphere(decimalHour) {
  const h = ((decimalHour % 24) + 24) % 24;

  // Locate surrounding cyclic keyframes
  let prev = KEYFRAMES[KEYFRAMES.length - 1];
  let next = KEYFRAMES[0];
  for (let i = 0; i < KEYFRAMES.length; i++) {
    const curr = KEYFRAMES[i];
    const nxt = KEYFRAMES[(i + 1) % KEYFRAMES.length];
    const span = nxt.hour > curr.hour ? nxt.hour - curr.hour : 24 - curr.hour + nxt.hour;
    const dist = h >= curr.hour ? h - curr.hour : 24 - curr.hour + h;
    if (dist <= span + 1e-6) {
      prev = curr;
      next = nxt;
      break;
    }
  }

  const span = next.hour > prev.hour ? next.hour - prev.hour : 24 - prev.hour + next.hour;
  const rawDist = h >= prev.hour ? h - prev.hour : 24 - prev.hour + h;
  const rawT = span > 0 ? rawDist / span : 0;
  // On dark↔light civil-twilight crossings, steepen the S-curve slightly so
  // surfaces spend less time in muddy mid-grey while staying continuous.
  const isCrossing = prev.dayAmount !== next.dayAmount;
  const t = isCrossing ? smoothstep(smoothstep(rawT)) : smoothstep(rawT);

  const land = mixRgb(hexToRgb(prev.land), hexToRgb(next.land), t);
  const water = mixRgb(hexToRgb(prev.water), hexToRgb(next.water), t);
  const waterDeep = mixRgb(hexToRgb(prev.waterDeep), hexToRgb(next.waterDeep), t);
  const park = mixRgb(hexToRgb(prev.park), hexToRgb(next.park), t);
  const bg = mixRgb(hexToRgb(prev.bg), hexToRgb(next.bg), t);
  const oled = mixRgb(hexToRgb(prev.oled), hexToRgb(next.oled), t);
  const surface = mixRgb(hexToRgb(prev.surface), hexToRgb(next.surface), t);
  const sunTint = mixRgb(hexToRgb(prev.sunTint), hexToRgb(next.sunTint), t);

  const sheetAlpha = lerp(prev.sheetAlpha, next.sheetAlpha, t);
  const sunAlpha = lerp(prev.sunAlpha, next.sunAlpha, t);
  const nightGlow = lerp(prev.nightGlow, next.nightGlow, t);
  const waterGlint = lerp(prev.waterGlint, next.waterGlint, t);
  const dayAmount = lerp(prev.dayAmount, next.dayAmount, t);

  // Provably optimal dark vs light ink choice based on real contrast against bg,
  // with crisp twilight ink boost during the brief sunrise/sunset crossing.
  const isLightTheme = contrastRatio(LIGHT_INK.fg, bg) >= contrastRatio(DARK_INK.fg, bg);
  const ink = isLightTheme ? LIGHT_INK : DARK_INK;
  const twilightBoost = isCrossing ? Math.sin(Math.PI * rawT) : 0;
  const fgRgb = twilightBoost > 0.01
    ? mixRgb(ink.fg, isLightTheme ? [16, 15, 13] : [250, 247, 240], twilightBoost * 0.85)
    : ink.fg;

  // Directional sun position across the viewport (east/right at dawn -> overhead -> west/left at dusk)
  let sunX = 50;
  let sunY = 18;
  if (h >= 5 && h <= 19) {
    const dayProg = (h - 5) / 14; // 0 at east dawn -> 1 at west dusk
    sunX = lerp(92, 8, dayProg);
    sunY = 12 + Math.abs(dayProg - 0.5) * 42;
  } else {
    // Moonlight arc
    const nightProg = h > 19 ? (h - 19) / 10 : (h + 5) / 10;
    sunX = lerp(82, 22, nightProg);
    sunY = 14 + Math.abs(nightProg - 0.5) * 28;
  }

  const phase = t < 0.5 ? prev.phase : next.phase;
  const phaseJa = t < 0.5 ? prev.phaseJa : next.phaseJa;

  // Map rail vibrancy adjusts slightly so lines read crisply on both warm paper and dark OLED
  const railOpacityMul = isLightTheme ? 1.08 : 0.96;

  return {
    hour: h,
    phase,
    phaseJa,
    isLightTheme,
    dayAmount,
    nightGlow,
    waterGlint,
    railOpacityMul,
    sunX,
    sunY,
    rgb: { land, water, waterDeep, park, bg, oled, surface, sunTint, fg: fgRgb, led: ink.led },
    cssVars: {
      '--bg': rgbStr(bg),
      '--oled': rgbStr(oled),
      '--surface': rgbStr(surface),
      '--sheet': rgbStr(bg, sheetAlpha),
      '--fg': rgbStr(fgRgb),
      '--muted': rgbStr(ink.muted),
      '--dim': rgbStr(ink.dim),
      '--rule': isLightTheme ? 'rgba(33, 32, 29, 0.14)' : 'rgba(226, 223, 214, 0.14)',
      '--rule-hi': isLightTheme ? 'rgba(33, 32, 29, 0.34)' : 'rgba(226, 223, 214, 0.32)',
      '--led': rgbStr(ink.led),

      '--map-land': rgbStr(land),
      '--map-water': rgbStr(water),
      '--map-water-deep': rgbStr(waterDeep),
      '--map-shore': rgbStr(ink.shore, isLightTheme ? 0.52 : 0.22),
      '--map-park': rgbStr(park),
      '--map-park-stroke': rgbStr(ink.parkStroke, isLightTheme ? 0.42 : 0.18),
      '--map-grid': isLightTheme ? 'rgba(33, 32, 29, 0.036)' : 'rgba(226, 223, 214, 0.026)',
      '--map-rail-ctx': isLightTheme ? 'rgba(42, 40, 36, 0.15)' : 'rgba(226, 223, 214, 0.11)',
      '--map-rail-casing': rgbStr(land, isLightTheme ? 0.88 : 0.86),
      '--map-label-stroke': rgbStr(land),
      '--map-label-ja': rgbStr(ink.labelJa),
      '--map-label-major': rgbStr(ink.labelMajor),
      '--map-label-en': rgbStr(ink.labelEn),
      '--map-geo-water': rgbStr(ink.geoWater, isLightTheme ? 0.72 : 0.46),
      '--map-geo-park': rgbStr(ink.geoPark, isLightTheme ? 0.72 : 0.44),
      '--map-geo-land': rgbStr(ink.geoLand, isLightTheme ? 0.62 : 0.40),
      '--map-station-fill': rgbStr(land),
      '--map-station-ring': isLightTheme ? 'rgba(33, 32, 29, 0.46)' : 'rgba(226, 223, 214, 0.48)',
      '--map-station-ring-major': isLightTheme ? 'rgba(33, 32, 29, 0.86)' : 'rgba(226, 223, 214, 0.84)',
      '--map-hud-bg': rgbStr(bg, 0.82),
      '--sun-x': `${sunX.toFixed(1)}%`,
      '--sun-y': `${sunY.toFixed(1)}%`,
      '--sun-wash': rgbStr(sunTint, sunAlpha),
      '--sun-wash-mid': rgbStr(sunTint, sunAlpha * 0.35),
      '--night-glow': nightGlow.toFixed(3),
    },
  };
}

export function applyAtmosphereToDocument(atmo, root = document.documentElement) {
  if (!root || !atmo?.cssVars) return;
  for (const [k, v] of Object.entries(atmo.cssVars)) {
    root.style.setProperty(k, v);
  }
  root.dataset.themeMode = atmo.isLightTheme ? 'day' : 'night';
  root.dataset.timePhase = atmo.phase;
}

export const TIME_PRESETS = [
  { id: 'dawn', label: 'dawn', hour: 5.8 },
  { id: 'morning', label: 'morn', hour: 8.25 },
  { id: 'day', label: 'day', hour: 12.5 },
  { id: 'dusk', label: 'dusk', hour: 17.1 },
  { id: 'blue', label: 'blue', hour: 18.6 },
  { id: 'night', label: 'night', hour: 23.0 },
];
