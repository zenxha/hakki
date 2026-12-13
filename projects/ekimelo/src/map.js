/**
 * Full-Viewport Interactive Tokyo Rail Map powered by real MLIT 国土数値情報 (N02-25)
 * simplified railway geometry extracted from kaname (`./data/tokyo-rail.json`).
 * Supports smooth drag-to-pan, wheel zoom around cursor, zoom buttons, and auto-fit
 * accounting for the floating station panel (desktop left / mobile bottom).
 */

import { STATIONS, getStationEntryForEra } from './stations.js';
import { MELODIES_BY_ID } from './melodies.js';
import { TokyoTrainFleet } from './trains.js';
import { TokyoParticleLayer } from './particles.js';
import {
  project,
  coordsToSvgPath,
  TOKYO_BAY_POLYGON,
  TOKYO_BAY_DEEP_POLYGON,
  RECLAIMED_ISLANDS,
  TOKYO_RIVERS,
  TOKYO_MOATS,
  TOKYO_PONDS,
  TOKYO_PARKS,
  GEO_LABELS,
} from './geography.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Real JR East line colors — calibrated slightly deeper on warm daytime drafting paper
const LINE_COLORS_NIGHT = { JY: '#80c342', JC: '#f15a22', JB: '#ffd400', JK: '#00b2e5' };
const LINE_COLORS_DAY = { JY: '#5e9e28', JC: '#d94816', JB: '#c79a00', JK: '#008bb8' };

/**
 * Decode a Google-encoded polyline string (precision 5) into [{lng, lat}].
 */
export function decodePolyline(str, precision = 5) {
  const pts = [];
  let idx = 0;
  let lat = 0;
  let lng = 0;
  const scale = Math.pow(10, precision);
  while (idx < str.length) {
    for (let c = 0; c < 2; c++) {
      let shift = 0;
      let result = 0;
      let b;
      do {
        b = str.charCodeAt(idx++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (c === 0) lat += d;
      else lng += d;
    }
    pts.push([lng / scale, lat / scale]);
  }
  return pts;
}

function polylineToSvgPath(encoded, precision = 5, closed = false) {
  const pts = decodePolyline(encoded, precision);
  if (pts.length < 2) return '';
  let d = '';
  for (let i = 0; i < pts.length; i++) {
    const p = project(pts[i][0], pts[i][1]);
    d += (i === 0 ? 'M' : 'L') + p.x.toFixed(1) + ',' + p.y.toFixed(1);
  }
  return closed ? `${d}Z` : d;
}

/**
 * Stitch MLIT rail track segments across station platform gaps (typically 50m–260m in N02-25)
 * into continuous polylines in O(N log N) via spatial-grid endpoint bucketing + sorted-edge merge.
 * Supports direction-aware bridging (`minCos`) for multi-line context webs so parallel/crossing
 * lines never jump onto perpendicular tracks.
 */
export function stitchRailSegments(encodedSegs, precision = 5, {
  maxGapWorld = 18,
  closeLoop = false,
  minCos = -1,
} = {}) {
  const segs = [];
  for (const enc of encodedSegs || []) {
    const ll = decodePolyline(enc, precision);
    if (ll.length >= 2) {
      segs.push(ll.map(([lng, lat]) => project(lng, lat)));
    }
  }
  const n = segs.length;
  if (n <= 1) {
    if (closeLoop && n === 1 && segs[0].length >= 4) {
      const c = segs[0];
      if (Math.hypot(c[0].x - c[c.length - 1].x, c[0].y - c[c.length - 1].y) <= maxGapWorld) {
        c.push(c[0]);
      }
    }
    return segs;
  }

  // Precompute endpoints and outward unit tangents for each segment end (0 = start, 1 = end)
  const cellSize = Math.max(1, maxGapWorld);
  const grid = new Map();
  const ends = new Array(n * 2);
  for (let i = 0; i < n; i++) {
    const pts = segs[i];
    const p0 = pts[0];
    const p1 = pts[1];
    const d0 = Math.hypot(p0.x - p1.x, p0.y - p1.y) || 1;
    const pn = pts[pts.length - 1];
    const pm = pts[pts.length - 2];
    const d1 = Math.hypot(pn.x - pm.x, pn.y - pm.y) || 1;

    const e0 = { id: i * 2, seg: i, side: 0, x: p0.x, y: p0.y, tx: (p0.x - p1.x) / d0, ty: (p0.y - p1.y) / d0 };
    const e1 = { id: i * 2 + 1, seg: i, side: 1, x: pn.x, y: pn.y, tx: (pn.x - pm.x) / d1, ty: (pn.y - pm.y) / d1 };
    ends[e0.id] = e0;
    ends[e1.id] = e1;

    for (const e of [e0, e1]) {
      const gx = Math.floor(e.x / cellSize);
      const gy = Math.floor(e.y / cellSize);
      const key = `${gx},${gy}`;
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(e);
    }
  }

  // Collect all valid cross-segment candidate bridges within maxGapWorld once
  const candidates = [];
  const checkCos = minCos > -0.99;
  for (const a of ends) {
    const gx = Math.floor(a.x / cellSize);
    const gy = Math.floor(a.y / cellSize);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = grid.get(`${gx + dx},${gy + dy}`);
        if (!bucket) continue;
        for (const b of bucket) {
          if (b.id <= a.id || b.seg === a.seg) continue;
          const dist = Math.hypot(b.x - a.x, b.y - a.y);
          if (dist > maxGapWorld) continue;
          if (checkCos && dist > 0.35) {
            const bx = (b.x - a.x) / dist;
            const by = (b.y - a.y) / dist;
            // a's outward tangent should point toward b; b's outward tangent should point toward a
            const cosA = a.tx * bx + a.ty * by;
            const cosB = b.tx * -bx + b.ty * -by;
            if (cosA < minCos || cosB < minCos) continue;
          }
          candidates.push({ dist, a: a.id, b: b.id });
        }
      }
    }
  }

  candidates.sort((u, v) => u.dist - v.dist);

  // Greedily link shortest unused endpoints without closing premature internal loops
  const link = new Int32Array(n * 2).fill(-1);
  const comp = new Int32Array(n);
  for (let i = 0; i < n; i++) comp[i] = i;
  const find = (x) => {
    while (comp[x] !== x) {
      comp[x] = comp[comp[x]];
      x = comp[x];
    }
    return x;
  };

  for (const c of candidates) {
    if (link[c.a] !== -1 || link[c.b] !== -1) continue;
    const ra = find(c.a >> 1);
    const rb = find(c.b >> 1);
    if (ra === rb) continue;
    link[c.a] = c.b;
    link[c.b] = c.a;
    comp[ra] = rb;
  }

  // Reconstruct continuous polylines starting from unlinked endpoints
  const visited = new Uint8Array(n);
  const chains = [];

  const traceFrom = (startEndId) => {
    const out = [];
    let curEnd = startEndId;
    while (curEnd !== -1) {
      const sIdx = curEnd >> 1;
      if (visited[sIdx]) break;
      visited[sIdx] = 1;
      const pts = segs[sIdx];
      const forward = (curEnd & 1) === 0;
      const ordered = forward ? pts : pts.slice().reverse();
      if (out.length > 0) {
        const prev = out[out.length - 1];
        const skipFirst = Math.hypot(prev.x - ordered[0].x, prev.y - ordered[0].y) < 0.2;
        for (let k = skipFirst ? 1 : 0; k < ordered.length; k++) out.push(ordered[k]);
      } else {
        for (let k = 0; k < ordered.length; k++) out.push(ordered[k]);
      }
      const exitEnd = forward ? (sIdx * 2 + 1) : (sIdx * 2);
      curEnd = link[exitEnd];
    }
    if (closeLoop && out.length >= 4) {
      if (Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) <= maxGapWorld) {
        out.push(out[0]);
      }
    }
    return out;
  };

  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    if (link[i * 2] === -1) chains.push(traceFrom(i * 2));
    else if (link[i * 2 + 1] === -1) chains.push(traceFrom(i * 2 + 1));
  }
  for (let i = 0; i < n; i++) {
    if (!visited[i]) chains.push(traceFrom(i * 2));
  }
  return chains;
}

function chainsToSvgPath(chains) {
  let out = '';
  for (const pts of chains) {
    if (pts.length < 2) continue;
    for (let i = 0; i < pts.length; i++) {
      out += (i === 0 ? (out ? ' M' : 'M') : 'L') + pts[i].x.toFixed(1) + ',' + pts[i].y.toFixed(1);
    }
  }
  return out;
}

function el(tag, attrs = {}, parent = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  if (parent) parent.appendChild(node);
  return node;
}

// Hand-tuned label directions for real geographic Tokyo Yamanote / Chuo station spacing
const GEO_LABEL_DIR = {
  tokyo: 'right',
  kanda: 'right',
  akihabara: 'top-right',
  okachimachi: 'right',
  ueno: 'right',
  uguisudani: 'right',
  nippori: 'right',
  'nishi-nippori': 'right',
  tabata: 'top',
  komagome: 'top',
  sugamo: 'top',
  otsuka: 'left',
  ikebukuro: 'left',
  mejiro: 'left',
  takadanobaba: 'left',
  'shin-okubo': 'left',
  shinjuku: 'left',
  yoyogi: 'left',
  harajuku: 'left',
  shibuya: 'left',
  ebisu: 'left',
  meguro: 'left',
  gotanda: 'left',
  osaki: 'bottom',
  shinagawa: 'right',
  'takanawa-gateway': 'right',
  tamachi: 'right',
  hamamatsucho: 'right',
  shimbashi: 'right',
  yurakucho: 'left',
  yotsuya: 'top',
  ochanomizu: 'top-left',
  asakusabashi: 'bottom',
};

export class TokyoRailMap {
  constructor(container, { onSelectStation, onHoverStation }) {
    this.container = container;
    this.onSelectStation = onSelectStation;
    this.onHoverStation = onHoverStation;
    this.stationNodes = new Map();
    this.stationWorldPos = new Map();
    this.selectedId = 'shinjuku';
    this.playingId = null;
    this.eraId = '1998';
    this.trainMarker = null;
    this.atmosphere = null;
    this.trainFleet = null;
    this.trainDomNodes = new Map();
    this.onTrainDeparture = null;
    this.animRafId = null;
    this.lastFrameTs = 0;
    this.reducedMotion = typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;

    // Camera state (world viewBox center & zoom factor) + smooth glide target
    this.cam = { cx: -60, cy: 10, zoom: 1.0 };
    this.targetCam = { cx: -60, cy: 10, zoom: 1.0 };
    this.svg = null;
    this.worldG = null;
    this.particleCanvas = null;
    this.particles = null;
    this.dragging = false;
    this.dragMoved = false;
    this.dragStart = { x: 0, y: 0, cx: 0, cy: 0 };

    this.initInteractions();
  }

  async load(railData, geoData = null) {
    this.railData = railData;
    this.geoData = geoData;
    this.render();
    this.fitDefault();
  }

  render() {
    this.container.innerHTML = '';
    const svg = el('svg', {
      class: 'tokyo-map-svg',
      role: 'img',
      'aria-label': 'Interactive Tokyo JR rail map with MLIT track geometry',
    }, this.container);
    this.svg = svg;

    // DPR-scaled particle canvas synced to the world camera
    const pCanvas = document.createElement('canvas');
    pCanvas.className = 'map-particle-canvas';
    pCanvas.setAttribute('aria-hidden', 'true');
    this.container.appendChild(pCanvas);
    this.particleCanvas = pCanvas;
    this.particles = new TokyoParticleLayer(pCanvas);
    if (this.atmosphere) this.particles.setAtmosphere(this.atmosphere);

    // World group transformed by camera
    const worldG = el('g', { class: 'map-world' }, svg);
    this.worldG = worldG;

    const precision = this.railData?.precision ?? 5;

    // 0. Geographic Base Layer: Real OpenStreetMap Tokyo Bay, Islands, Rivers, Moats & Parks
    const geoG = el('g', { class: 'layer-geography' }, worldG);
    const geo = this.geoData;
    if (geo && Array.isArray(geo.water) && geo.water.length > 0) {
      const gPrec = geo.precision ?? 5;

      // Parks & urban green grounds (batched into 1 SVG path via consistent CW nonzero winding)
      const parksG = el('g', { class: 'geo-parks' }, geoG);
      const parkFillParts = [];
      for (const rings of geo.parks || []) {
        for (const enc of rings) {
          const seg = polylineToSvgPath(enc, gPrec, true);
          if (seg) parkFillParts.push(seg);
        }
      }
      if (parkFillParts.length) {
        el('path', { d: parkFillParts.join(' '), class: 'geo-osm-park', 'fill-rule': 'nonzero' }, parksG);
      }
      const parkEdgeD = (geo.parkOutlines || [])
        .map((enc) => polylineToSvgPath(enc, gPrec, false))
        .filter(Boolean)
        .join(' ');
      if (parkEdgeD) {
        el('path', { d: parkEdgeD, class: 'geo-osm-park-edge' }, parksG);
      }

      // Tokyo Bay (CW outer + CCW island holes batched into 1 SVG path), Rivers, Canals & Moats
      const waterG = el('g', { class: 'geo-water' }, geoG);
      const waterFillParts = [];
      for (const rings of geo.water) {
        for (const enc of rings) {
          const seg = polylineToSvgPath(enc, gPrec, true);
          if (seg) waterFillParts.push(seg);
        }
      }
      if (waterFillParts.length) {
        el('path', { d: waterFillParts.join(' '), class: 'geo-osm-water', 'fill-rule': 'nonzero' }, waterG);
      }
      const shoreD = (geo.waterShores || [])
        .map((enc) => polylineToSvgPath(enc, gPrec, false))
        .filter(Boolean)
        .join(' ');
      if (shoreD) {
        el('path', { d: shoreD, class: 'geo-osm-shore' }, waterG);
      }
    } else {
      // Fallback simplified geometry if tokyo-geography.json unavailable
      el('path', { d: coordsToSvgPath(TOKYO_BAY_POLYGON, true), class: 'geo-water-bay' }, geoG);
      el('path', { d: coordsToSvgPath(TOKYO_BAY_DEEP_POLYGON, true), class: 'geo-water-deep' }, geoG);
      const riversG = el('g', { class: 'geo-rivers' }, geoG);
      for (const r of TOKYO_RIVERS) {
        const d = coordsToSvgPath(r.coords, false);
        el('path', { d, class: 'geo-river-shore', 'stroke-width': r.width + 1.6 }, riversG);
        el('path', { d, class: 'geo-river', 'stroke-width': r.width, 'data-river-id': r.id }, riversG);
      }
      const islandsG = el('g', { class: 'geo-islands' }, geoG);
      for (const isl of RECLAIMED_ISLANDS) {
        el('path', { d: coordsToSvgPath(isl.coords, true), class: 'geo-land-island', 'data-island-id': isl.id }, islandsG);
      }
      const parksG = el('g', { class: 'geo-parks' }, geoG);
      for (const park of TOKYO_PARKS) {
        el('path', { d: coordsToSvgPath(park.coords, true), class: 'geo-park', 'data-park-id': park.id }, parksG);
      }
      const moatsG = el('g', { class: 'geo-moats' }, geoG);
      for (const moat of TOKYO_MOATS) {
        el('path', { d: coordsToSvgPath(moat.coords, moat.closed), class: 'geo-moat', 'stroke-width': moat.width }, moatsG);
      }
      for (const pond of TOKYO_PONDS) {
        el('path', { d: coordsToSvgPath(pond.coords, true), class: 'geo-pond' }, moatsG);
      }
    }

    // Subtle Tokyo geographic coordinate crosshair grid
    const gridG = el('g', { class: 'map-grid' }, worldG);
    for (let x = -1200; x <= 1200; x += 160) {
      el('line', { x1: x, y1: -1000, x2: x, y2: 1000, class: 'geo-grid-line' }, gridG);
    }
    for (let y = -1000; y <= 1000; y += 160) {
      el('line', { x1: -1200, y1: y, x2: 1200, y2: y, class: 'geo-grid-line' }, gridG);
    }

    // 1. Background real MLIT Tokyo transit spiderweb (stitched across MLIT station gaps)
    const contextG = el('g', { class: 'layer-context' }, worldG);
    const contextChains = stitchRailSegments(this.railData?.context || [], precision, {
      maxGapWorld: 14,
      closeLoop: false,
      minCos: 0.65,
    });
    const contextPaths = chainsToSvgPath(contextChains);
    if (contextPaths) {
      el('path', {
        d: contextPaths,
        fill: 'none',
        class: 'rail-context-path',
      }, contextG);
    }

    // 2. Secondary JR lines (Keihin-Tohoku JK, Chuo-Sobu JB, Chuo Rapid JC) stitched seamlessly through stations
    const primary = this.railData?.primary || {};
    this.linePaths = {};
    this.lineCasings = {};
    const palette = this.atmosphere?.isLightTheme ? LINE_COLORS_DAY : LINE_COLORS_NIGHT;
    const jrSecondaryG = el('g', { class: 'layer-jr-secondary' }, worldG);
    for (const [code, width] of [['JK', 1.8], ['JB', 1.9], ['JC', 2.2]]) {
      const chains = stitchRailSegments(primary[code] || [], precision, {
        maxGapWorld: 20,
        closeLoop: false,
      });
      const d = chainsToSvgPath(chains);
      if (d) {
        this.lineCasings[code] = el('path', {
          d,
          fill: 'none',
          stroke: 'var(--map-rail-casing)',
          'stroke-width': width + 2.0,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          opacity: 0.72,
        }, jrSecondaryG);
        this.linePaths[code] = el('path', {
          d,
          fill: 'none',
          stroke: palette[code],
          'stroke-width': width,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          opacity: 0.55,
        }, jrSecondaryG);
      }
    }

    // 3. Hero Yamanote Loop (JY — exact real MLIT track geometry, stitched seamlessly into a closed loop)
    const jyG = el('g', { class: 'layer-yamanote' }, worldG);
    const jyChains = stitchRailSegments(primary.JY || [], precision, {
      maxGapWorld: 20,
      closeLoop: true,
    });
    const jyD = chainsToSvgPath(jyChains);
    if (jyD) {
      this.lineCasings.JY = el('path', {
        d: jyD,
        fill: 'none',
        stroke: 'var(--map-rail-casing)',
        'stroke-width': 4.8,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        opacity: 0.82,
      }, jyG);
      this.linePaths.JY = el('path', {
        d: jyD,
        fill: 'none',
        stroke: palette.JY,
        'stroke-width': 2.6,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        opacity: 0.68,
      }, jyG);
    }

    // Geographic water / park / bay cartographic labels (zoom-aware LOD)
    const geoLabelsG = el('g', { class: 'layer-geo-labels' }, worldG);
    this.geoLabelNodes = [];
    for (const lbl of GEO_LABELS) {
      const p = project(lbl.lng, lbl.lat);
      const lg = el('g', {
        class: `geo-label geo-label-${lbl.kind}`,
        transform: `translate(${p.x.toFixed(1)}, ${p.y.toFixed(1)})`,
      }, geoLabelsG);
      const mainTxt = el('text', {
        x: 0,
        y: 0,
        'text-anchor': 'middle',
        class: 'geo-label-ja',
      }, lg);
      mainTxt.textContent = lbl.text;
      if (lbl.sub) {
        const subTxt = el('text', {
          x: 0,
          y: 11,
          'text-anchor': 'middle',
          class: 'geo-label-en',
        }, lg);
        subTxt.textContent = lbl.sub;
      }
      this.geoLabelNodes.push({ node: lg, minZoom: lbl.minZoom });
    }

    // Ambient clock-driven trains layer (sits cleanly beneath station rings)
    this.trainsG = el('g', { class: 'layer-trains' }, worldG);

    // Tour ring marker (restrained tight ring)
    this.trainMarker = el('g', { class: 'tour-train-marker', opacity: '0' }, worldG);
    el('circle', { r: 10.5, fill: 'none', stroke: 'var(--led)', 'stroke-width': 1.0, opacity: 0.65 }, this.trainMarker);

    // 4. Interactive Station Nodes at Exact Real Coordinates
    const stationsG = el('g', { class: 'layer-stations' }, worldG);
    this.stationNodes.clear();
    this.stationWorldPos.clear();

    const coordsMap = this.railData?.stations || {};

    for (const s of STATIONS) {
      const lngLat = coordsMap[s.id];
      const pos = lngLat ? project(lngLat[0], lngLat[1]) : { x: (s.x - 450) * 0.9, y: (s.y - 370) * 0.9 };
      this.stationWorldPos.set(s.id, pos);

      const g = el('g', {
        class: `station-node ${s.major ? 'is-major' : ''}`,
        'data-station-id': s.id,
        transform: `translate(${pos.x.toFixed(1)}, ${pos.y.toFixed(1)})`,
        tabindex: '0',
        role: 'button',
        'aria-label': `${s.nameEn} ${s.nameJa} (${s.code})`,
      }, stationsG);

      const ringHalo = el('circle', {
        r: s.major ? 9.5 : 7.5,
        fill: 'none',
        stroke: '#c94436',
        'stroke-width': 1.0,
        opacity: 0,
        class: 'station-halo',
      }, g);

      el('circle', { r: 15, fill: 'transparent' }, g);

      const outer = el('circle', {
        r: s.major ? 5.6 : 3.9,
        fill: 'var(--map-station-fill)',
        stroke: s.major ? 'var(--map-station-ring-major)' : 'var(--map-station-ring)',
        'stroke-width': s.major ? 1.8 : 1.3,
        class: 'station-ring',
      }, g);

      const dot = el('circle', {
        r: s.major ? 2.4 : 1.7,
        fill: 'var(--muted)',
        class: 'station-dot',
      }, g);

      const dir = GEO_LABEL_DIR[s.id] || s.labelPos || 'right';
      let dx = 10, dy = 4, anchor = 'start', enY = 15;
      if (dir === 'left') { dx = -10; dy = 4; anchor = 'end'; enY = 15; }
      else if (dir === 'top') { dx = 0; dy = -10; anchor = 'middle'; enY = -22; }
      else if (dir === 'top-right') { dx = 9; dy = -8; anchor = 'start'; enY = -20; }
      else if (dir === 'top-left') { dx = -9; dy = -9; anchor = 'end'; enY = -21; }
      else if (dir === 'bottom') { dx = 0; dy = 17; anchor = 'middle'; enY = 28; }

      const labelJa = el('text', {
        x: dx,
        y: dy,
        'text-anchor': anchor,
        class: `station-label-ja ${s.major ? 'major' : ''}`,
      }, g);
      labelJa.textContent = s.nameJa;

      if (s.major) {
        const labelEn = el('text', {
          x: dx,
          y: enY,
          'text-anchor': anchor,
          class: 'station-label-en',
        }, g);
        labelEn.textContent = s.nameEn.toLowerCase();
      }

      g.addEventListener('click', (ev) => {
        if (this.dragMoved) return;
        ev.stopPropagation();
        this.onSelectStation(s.id, true);
      });
      g.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          this.onSelectStation(s.id, true);
        }
      });
      g.addEventListener('mouseenter', () => {
        if (this.onHoverStation) this.onHoverStation(s);
      });
      g.addEventListener('mouseleave', () => {
        if (this.onHoverStation) this.onHoverStation(null);
      });

      this.stationNodes.set(s.id, { g, ringHalo, outer, dot, station: s });
    }

    this.initTrainFleet();
    this.updateVisualState();
    this.updateCameraTransform();
    this.startAnimationLoop();
  }

  initTrainFleet() {
    this.trainDomNodes.clear();
    if (!this.trainsG) return;
    this.trainsG.innerHTML = '';

    this.trainFleet = new TokyoTrainFleet({
      railData: this.railData,
      decodePolyline,
      project,
      stations: STATIONS,
      stationWorldPos: this.stationWorldPos,
      onDeparture: (ev) => {
        if (this.particles) this.particles.emitTrainDeparture(ev);
        if (this.onTrainDeparture) this.onTrainDeparture(ev);
      },
    });

    if (this.atmosphere) {
      this.trainFleet.setHour(this.atmosphere.hour);
    }

    const palette = this.atmosphere?.isLightTheme ? LINE_COLORS_DAY : LINE_COLORS_NIGHT;
    for (const train of this.trainFleet.trains) {
      const g = el('g', {
        class: 'ambient-train',
        'data-line': train.line,
        opacity: '0',
      }, this.trainsG);

      // Soft nocturnal headlight halo (visible at dusk/night via --night-glow)
      const halo = el('ellipse', {
        cx: 1.8,
        cy: 0,
        rx: 5.5,
        ry: 2.8,
        fill: palette[train.line] || '#e2dfd6',
        class: 'train-halo',
      }, g);

      // Minimalist capsule car body
      const body = el('rect', {
        x: -4.4,
        y: -1.5,
        width: 8.8,
        height: 3.0,
        rx: 1.5,
        fill: palette[train.line] || '#e2dfd6',
        class: 'train-body',
      }, g);

      // Crisp headlight pip at front
      const head = el('circle', {
        cx: 3.2,
        cy: 0,
        r: 0.9,
        class: 'train-head',
      }, g);

      g.addEventListener('click', (ev) => {
        if (this.dragMoved) return;
        ev.stopPropagation();
        const nearestId = this.trainFleet.findNearestStation(train);
        if (nearestId && this.onSelectStation) {
          this.onSelectStation(nearestId, true);
        }
      });

      this.trainDomNodes.set(train.id, { g, halo, body, head });
    }
  }

  startAnimationLoop() {
    if (this.animRafId) cancelAnimationFrame(this.animRafId);
    this.lastFrameTs = performance.now();
    const tick = (now) => {
      const dt = (now - this.lastFrameTs) / 1000;
      this.lastFrameTs = now;
      this.stepFrame(dt, now);
      this.animRafId = requestAnimationFrame(tick);
    };
    this.animRafId = requestAnimationFrame(tick);
  }

  stepFrame(dt, now) {
    // Smooth spring-damped camera glide when targetCam differs from cam
    if (!this.dragging) {
      const k = this.reducedMotion ? 1 : Math.min(1, dt * 11);
      const dCx = this.targetCam.cx - this.cam.cx;
      const dCy = this.targetCam.cy - this.cam.cy;
      const dZ = this.targetCam.zoom - this.cam.zoom;
      if (Math.abs(dCx) > 0.05 || Math.abs(dCy) > 0.05 || Math.abs(dZ) > 0.0005) {
        this.cam.cx += dCx * k;
        this.cam.cy += dCy * k;
        this.cam.zoom += dZ * k;
        this.updateCameraTransform();
      }
    }

    if (this.trainFleet) {
      this.trainFleet.step(dt, this.reducedMotion);
      const glowAlpha = (this.atmosphere?.nightGlow ?? 0.5) * 0.28;
      for (const train of this.trainFleet.trains) {
        const dom = this.trainDomNodes.get(train.id);
        if (!dom) continue;
        if (train.opacity < 0.015) {
          dom.g.setAttribute('opacity', '0');
          continue;
        }
        dom.g.setAttribute('opacity', (train.opacity * 0.92).toFixed(3));
        dom.g.setAttribute('transform', `translate(${train.x.toFixed(1)}, ${train.y.toFixed(1)}) rotate(${train.angle.toFixed(1)})`);
        dom.halo.setAttribute('opacity', glowAlpha.toFixed(3));
      }
    }

    if (this.particles && this.container) {
      const rect = this.container.getBoundingClientRect();
      this.particles.step(dt, this.reducedMotion);
      this.particles.render(this.cam, Math.max(320, rect.width || window.innerWidth), Math.max(320, rect.height || window.innerHeight));
    }
  }

  emitNoteOnset(stationId, noteInfo) {
    if (!this.particles) return;
    const pos = this.stationWorldPos.get(stationId);
    if (!pos) return;
    this.particles.emitNoteOnset({ x: pos.x, y: pos.y, ...noteInfo });
  }

  setPlaybackContext(ctx) {
    if (this.particles) this.particles.setPlaybackContext(ctx);
  }

  /**
   * Frame the full Yamanote loop cleanly in the open map space beside the floating panel.
   */
  fitDefault(animate = false) {
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(320, rect.width || window.innerWidth);
    const h = Math.max(320, rect.height || window.innerHeight);
    const isDesktop = w >= 840;

    // Bounding span of Yamanote loop in world units (~470w x 680h)
    const availW = isDesktop ? Math.max(360, w - 390) : w - 40;
    // Phone: visible map band sits between the stacked topbar (~120px) and the bottom sheet (46vh)
    const topInset = isDesktop ? 68 : 120;
    const visibleH = isDesktop ? h - 108 : Math.max(200, h * 0.54 - topInset);
    const availH = visibleH;
    const zoom = Math.min(availW / 540, availH / 780);

    // Offset center left in world coords so the loop renders right-of-panel on desktop
    const panelShiftWorldX = isDesktop ? -185 / zoom : 0;
    const visibleCenterY = topInset + visibleH / 2;
    const sheetShiftWorldY = (h / 2 - visibleCenterY) / zoom;

    const goal = {
      cx: 12 + panelShiftWorldX,
      cy: 18 + sheetShiftWorldY,
      zoom: Math.max(0.55, Math.min(2.2, zoom)),
    };
    this.targetCam = { ...goal };
    if (!animate) {
      this.cam = { ...goal };
      this.updateCameraTransform();
    }
  }

  zoomBy(factor, pivotClientX = null, pivotClientY = null) {
    const rect = this.container.getBoundingClientRect();
    const w = rect.width || window.innerWidth;
    const h = rect.height || window.innerHeight;
    const baseZoom = this.targetCam.zoom;
    const nextZoom = Math.max(0.45, Math.min(4.2, baseZoom * factor));

    if (pivotClientX !== null && pivotClientY !== null) {
      const px = pivotClientX - rect.left - w / 2;
      const py = pivotClientY - rect.top - h / 2;
      const wx = this.targetCam.cx + px / baseZoom;
      const wy = this.targetCam.cy + py / baseZoom;
      this.targetCam.cx = wx - px / nextZoom;
      this.targetCam.cy = wy - py / nextZoom;
    }
    this.targetCam.zoom = nextZoom;
  }

  updateCameraTransform() {
    if (!this.svg || !this.worldG) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(320, rect.width || window.innerWidth);
    const h = Math.max(320, rect.height || window.innerHeight);
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const tx = w / 2 - this.cam.cx * this.cam.zoom;
    const ty = h / 2 - this.cam.cy * this.cam.zoom;
    this.worldG.setAttribute('transform', `translate(${tx.toFixed(1)}, ${ty.toFixed(1)}) scale(${this.cam.zoom.toFixed(4)})`);
    this.updateLod();
  }

  updateLod() {
    const z = this.cam.zoom;
    if (this.geoLabelNodes) {
      for (const item of this.geoLabelNodes) {
        item.node.setAttribute('opacity', z >= item.minZoom ? '1' : '0');
      }
    }
    // Zoom-aware station label clarity: soften minor labels when zoomed far out
    if (this.svg) {
      this.svg.classList.toggle('is-zoomed-out', z < 0.72);
    }
  }

  initInteractions() {
    this.container.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      this.dragging = true;
      this.dragMoved = false;
      this.targetCam = { ...this.cam };
      this.dragStart = { x: ev.clientX, y: ev.clientY, cx: this.cam.cx, cy: this.cam.cy };
      this.container.classList.add('is-dragging');
    });

    window.addEventListener('pointermove', (ev) => {
      if (!this.dragging) return;
      const dx = ev.clientX - this.dragStart.x;
      const dy = ev.clientY - this.dragStart.y;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) this.dragMoved = true;
      this.cam.cx = this.dragStart.cx - dx / this.cam.zoom;
      this.cam.cy = this.dragStart.cy - dy / this.cam.zoom;
      this.targetCam.cx = this.cam.cx;
      this.targetCam.cy = this.cam.cy;
      this.updateCameraTransform();
    });

    window.addEventListener('pointerup', () => {
      if (!this.dragging) return;
      this.dragging = false;
      this.container.classList.remove('is-dragging');
      setTimeout(() => { this.dragMoved = false; }, 30);
    });

    this.container.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const factor = ev.deltaY < 0 ? 1.14 : 1 / 1.14;
      this.zoomBy(factor, ev.clientX, ev.clientY);
    }, { passive: false });

    window.addEventListener('resize', () => this.updateCameraTransform());
  }

  setEra(eraId) {
    this.eraId = eraId;
    this.updateVisualState();
  }

  setSelected(stationId) {
    this.selectedId = stationId;
    this.updateVisualState();
  }

  setPlaying(stationId) {
    this.playingId = stationId;
    this.updateVisualState();
  }

  setTourStation(stationId) {
    if (!this.trainMarker) return;
    if (!stationId) {
      this.trainMarker.setAttribute('opacity', '0');
      return;
    }
    const pos = this.stationWorldPos.get(stationId);
    if (!pos) return;
    this.trainMarker.setAttribute('opacity', '1');
    this.trainMarker.setAttribute('transform', `translate(${pos.x.toFixed(1)}, ${pos.y.toFixed(1)})`);
  }

  setAtmosphere(atmo) {
    this.atmosphere = atmo;
    if (this.trainFleet && atmo) {
      this.trainFleet.setHour(atmo.hour);
    }
    if (this.particles && atmo) {
      this.particles.setAtmosphere(atmo);
    }
    this.updateVisualState();
  }

  updateVisualState() {
    const isDay = Boolean(this.atmosphere?.isLightTheme);
    const palette = isDay ? LINE_COLORS_DAY : LINE_COLORS_NIGHT;
    const activeLines = new Set(this.stationNodes.get(this.selectedId)?.station.lines || []);
    for (const [code, path] of Object.entries(this.linePaths || {})) {
      const base = code === 'JY' ? (isDay ? 0.82 : 0.65) : (isDay ? 0.72 : 0.52);
      path.setAttribute('stroke', palette[code]);
      path.setAttribute('opacity', activeLines.has(code) ? 0.96 : base * 0.62);
    }
    for (const train of this.trainFleet?.trains || []) {
      const dom = this.trainDomNodes.get(train.id);
      if (!dom) continue;
      const c = palette[train.line] || '#e2dfd6';
      dom.body.setAttribute('fill', c);
      dom.halo.setAttribute('fill', c);
    }

    const fgColor = 'var(--fg)';
    const ledColor = 'var(--led)';
    const ringMinor = 'var(--map-station-ring)';
    const ringMajor = 'var(--map-station-ring-major)';
    const dotLocal = isDay ? 'rgba(33, 32, 29, 0.78)' : 'rgba(226, 223, 214, 0.78)';
    const dotIdle = isDay ? 'rgba(95, 92, 84, 0.58)' : 'rgba(120, 117, 110, 0.58)';
    const haloSel = isDay ? 'rgba(33, 32, 29, 0.42)' : 'rgba(226, 223, 214, 0.5)';

    for (const [id, item] of this.stationNodes.entries()) {
      const entry = getStationEntryForEra(item.station, this.eraId);
      const isSelected = id === this.selectedId;
      const isPlaying = id === this.playingId;

      item.g.classList.toggle('is-selected', isSelected);
      item.g.classList.toggle('is-playing', isPlaying);

      if (isPlaying) {
        item.dot.setAttribute('fill', ledColor);
        item.outer.setAttribute('stroke', fgColor);
        item.ringHalo.setAttribute('stroke', ledColor);
        item.ringHalo.setAttribute('opacity', '0.58');
      } else if (isSelected) {
        item.dot.setAttribute('fill', fgColor);
        item.outer.setAttribute('stroke', fgColor);
        item.ringHalo.setAttribute('stroke', haloSel);
        item.ringHalo.setAttribute('opacity', '0.62');
      } else {
        const isLocalOrBell = entry?.status === 'local' || entry?.status === 'bell';
        item.dot.setAttribute('fill', isLocalOrBell ? dotLocal : dotIdle);
        item.outer.setAttribute('stroke', item.station.major ? ringMajor : ringMinor);
        item.ringHalo.setAttribute('opacity', '0');
      }

      const mel = entry ? MELODIES_BY_ID[entry.melodyId] : null;
      if (mel) {
        item.g.setAttribute('aria-label', `${item.station.nameEn} ${item.station.nameJa} — ${mel.titleJa}`);
      }
    }
  }
}
