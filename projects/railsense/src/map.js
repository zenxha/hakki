/**
 * Full-viewport N02-25 Tokyo rail SVG map with pan/zoom, Blind vs Map modes,
 * clickable stations, and dual-route reveal (player vs optimal).
 */

import { getLegGeometry } from './data.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const CENTER_LNG = 139.752;
const CENTER_LAT = 35.685;
const COS_LAT = Math.cos((CENTER_LAT * Math.PI) / 180);
const SCALE = 2200; // SVG units per degree lat
const BASE_W = 1000;
const BASE_H = 800;

export function project(lng, lat) {
  const x = BASE_W / 2 + (lng - CENTER_LNG) * COS_LAT * SCALE;
  const y = BASE_H / 2 - (lat - CENTER_LAT) * SCALE;
  return [x, y];
}

function pointsToPath(pts) {
  if (!pts || pts.length < 2) return '';
  let d = '';
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = project(pts[i][0], pts[i][1]);
    d += (i === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1);
  }
  return d;
}

function el(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  return node;
}

export class RailMap {
  constructor(container, ds, { onStationClick } = {}) {
    this.container = container;
    this.ds = ds;
    this.onStationClick = onStationClick || (() => {});

    this.view = { x: 0, y: 0, w: BASE_W, h: BASE_H };
    this.dragging = false;
    this.dragMoved = false;
    this.dragStart = null;

    this.svg = el('svg', {
      class: 'rail-svg',
      viewBox: `0 0 ${BASE_W} ${BASE_H}`,
      preserveAspectRatio: 'xMidYMid slice',
    });

    this.gContext = el('g', { class: 'layer-context' });
    this.gActiveLine = el('g', { class: 'layer-active-line' });
    this.gHubs = el('g', { class: 'layer-hubs' });
    this.gPlayer = el('g', { class: 'layer-player' });
    this.gOptimal = el('g', { class: 'layer-optimal' });
    this.gPins = el('g', { class: 'layer-pins' });

    this.svg.append(
      this.gContext,
      this.gActiveLine,
      this.gHubs,
      this.gPlayer,
      this.gOptimal,
      this.gPins
    );

    this.container.innerHTML = '';
    this.container.appendChild(this.svg);

    this.#buildContextNetwork();
    this.#bindInteractions();
  }

  #buildContextNetwork() {
    // Draw N02-25 track polylines for railways within Greater Tokyo (dist_km <= 35)
    const frag = document.createDocumentFragment();
    for (let ri = 0; ri < this.ds.railways.length; ri++) {
      const rail = this.ds.railways[ri];
      const railShapes = this.ds.shapes?.[ri];
      const n = rail.stations.length;
      if (n < 2) continue;

      let d = '';
      const segCount = Math.max(n - 1, 0) + (rail.loop && n > 2 ? 1 : 0);
      for (let s = 0; s < segCount; s++) {
        const sA = this.ds.stations[rail.stations[s]];
        const sB = this.ds.stations[rail.stations[(s + 1) % n]];
        if (!sA || !sB) continue;
        if (sA.dist_km > 36 && sB.dist_km > 36) continue;
        const pts = railShapes?.[s] || [[sA.lng, sA.lat], [sB.lng, sB.lat]];
        d += pointsToPath(pts);
      }
      if (!d) continue;
      frag.appendChild(
        el('path', {
          d,
          class: 'context-track',
          'data-railway': ri,
        })
      );
    }
    this.gContext.appendChild(frag);
  }

  #bindInteractions() {
    const svg = this.svg;

    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      // Don't start drag if clicking a station button directly
      this.dragging = true;
      this.dragMoved = false;
      this.dragStart = {
        clientX: e.clientX,
        clientY: e.clientY,
        vx: this.view.x,
        vy: this.view.y,
      };
      this.container.classList.add('is-dragging');
      svg.setPointerCapture(e.pointerId);
    });

    svg.addEventListener('pointermove', (e) => {
      if (!this.dragging || !this.dragStart) return;
      const dxPx = e.clientX - this.dragStart.clientX;
      const dyPx = e.clientY - this.dragStart.clientY;
      if (Math.hypot(dxPx, dyPx) > 4) this.dragMoved = true;

      const rect = svg.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const scale = Math.max(this.view.w / rect.width, this.view.h / rect.height);
      this.view.x = this.dragStart.vx - dxPx * scale;
      this.view.y = this.dragStart.vy - dyPx * scale;
      this.#applyViewBox();
    });

    const endDrag = (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      this.container.classList.remove('is-dragging');
      if (svg.hasPointerCapture(e.pointerId)) svg.releasePointerCapture(e.pointerId);
    };
    svg.addEventListener('pointerup', endDrag);
    svg.addEventListener('pointercancel', endDrag);

    svg.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = svg.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        const factor = e.deltaY > 0 ? 1.14 : 1 / 1.14;
        const nextW = Math.min(2400, Math.max(120, this.view.w * factor));
        const nextH = (nextW * BASE_H) / BASE_W;

        const rx = (e.clientX - rect.left) / rect.width;
        const ry = (e.clientY - rect.top) / rect.height;
        const cx = this.view.x + rx * this.view.w;
        const cy = this.view.y + ry * this.view.h;

        this.view.w = nextW;
        this.view.h = nextH;
        this.view.x = cx - rx * nextW;
        this.view.y = cy - ry * nextH;
        this.#applyViewBox();
      },
      { passive: false }
    );
  }

  #applyViewBox() {
    const { x, y, w, h } = this.view;
    this.svg.setAttribute('viewBox', `${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`);
  }

  /** Frame the viewport smoothly around a list of station indices. */
  fitStations(stationIndices) {
    const coords = stationIndices
      .map((idx) => this.ds.stations[idx])
      .filter(Boolean)
      .map((s) => project(s.lng, s.lat));

    if (coords.length === 0) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of coords) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    const rect = this.svg.getBoundingClientRect();
    const aspect = rect.width > 0 && rect.height > 0 ? rect.width / rect.height : BASE_W / BASE_H;
    const spanX = Math.max(150, maxX - minX);
    const spanY = Math.max(130, maxY - minY);
    const padX = spanX * 0.65;
    const padY = spanY * 0.55;

    let w = spanX + padX * 2;
    let h = spanY + padY * 2;
    if (w / h > aspect) {
      h = w / aspect;
    } else {
      w = h * aspect;
    }
    w = Math.min(1800, Math.max(260, w));
    h = w / aspect;

    // Shift center gently to leave breathing room for the bottom-left floating sheet
    const isWide = window.innerWidth >= 900;
    const cx = (minX + maxX) / 2 - (isWide ? w * 0.1 : 0);
    const cy = (minY + maxY) / 2 + (isWide ? 0 : h * 0.08);

    this.view = { x: cx - w / 2, y: cy - h / 2, w, h };
    this.#applyViewBox();
  }

  /**
   * Render current quiz state onto the map.
   */
  render({
    origin,
    dest,
    mode = 'blind',
    revealed = false,
    activeRailway = null,
    selectableStops = null,
    playerLegs = [],
    optimalHops = [],
  }) {
    this.gActiveLine.innerHTML = '';
    this.gHubs.innerHTML = '';
    this.gPlayer.innerHTML = '';
    this.gOptimal.innerHTML = '';
    this.gPins.innerHTML = '';

    this.svg.classList.toggle('is-blind', mode === 'blind' && !revealed);

    // Compute labeled pin set first so Map mode doesn't draw duplicate labels underneath pins
    const labeled = new Set([origin, dest]);
    if (revealed) {
      for (const hop of optimalHops) {
        labeled.add(hop.from);
        labeled.add(hop.to);
      }
      for (const leg of playerLegs) {
        labeled.add(leg.from);
        labeled.add(leg.to);
      }
    } else if (mode === 'map') {
      for (const leg of playerLegs) {
        labeled.add(leg.from);
        labeled.add(leg.to);
      }
    }

    // 1. In Map mode (before reveal), show subtle hub dots and highlight active railway
    if (mode === 'map' && !revealed) {
      if (activeRailway !== null) {
        this.#drawRailwayFull(activeRailway);
      }
      this.#drawInteractiveHubs(origin, dest, selectableStops, labeled);
    }

    // 2. Player's route (shown in Map mode as they build, and always on Reveal)
    if (playerLegs.length > 0 && (mode === 'map' || revealed)) {
      const showDashed = revealed && optimalHops.length > 0;
      this.#drawLegList(this.gPlayer, playerLegs, {
        dashed: showDashed,
        className: 'route-player',
      });
    }

    // 3. Optimal route (only on Reveal)
    if (revealed && optimalHops.length > 0) {
      this.#drawLegList(this.gOptimal, optimalHops, {
        dashed: false,
        className: 'route-optimal',
      });
    }

    // 4. Pins & Labels: always Origin & Destination, plus transfer hubs on Reveal (or in Map mode)
    for (const sIdx of labeled) {
      const role =
        sIdx === origin ? 'origin' : sIdx === dest ? 'dest' : 'transfer';
      this.#drawPin(sIdx, role);
    }
  }

  #drawRailwayFull(railwayIdx) {
    const rail = this.ds.railways[railwayIdx];
    const railShapes = this.ds.shapes?.[railwayIdx];
    if (!rail) return;
    const n = rail.stations.length;
    const segCount = Math.max(n - 1, 0) + (rail.loop && n > 2 ? 1 : 0);
    let d = '';
    for (let s = 0; s < segCount; s++) {
      const sA = this.ds.stations[rail.stations[s]];
      const sB = this.ds.stations[rail.stations[(s + 1) % n]];
      if (!sA || !sB) continue;
      const pts = railShapes?.[s] || [[sA.lng, sA.lat], [sB.lng, sB.lat]];
      d += pointsToPath(pts);
    }
    if (!d) return;
    this.gActiveLine.appendChild(
      el('path', {
        d,
        class: 'active-line-path',
        stroke: rail.color || '#888',
      })
    );
  }

  #drawInteractiveHubs(origin, dest, selectableStops, labeled) {
    const selectableSet = selectableStops ? new Set(selectableStops) : null;
    const frag = document.createDocumentFragment();

    const pool = selectableSet
      ? [...selectableSet]
      : Array.from({ length: this.ds.nCandidates }, (_, i) => i);

    for (const idx of pool) {
      if (idx === origin) continue;
      const s = this.ds.stations[idx];
      if (!s || s.dist_km > 32) continue;
      const [x, y] = project(s.lng, s.lat);
      const isSelectable = selectableSet !== null;
      const g = el('g', {
        class: isSelectable ? 'map-stop is-selectable' : 'map-stop',
        'data-station': idx,
      });
      g.appendChild(
        el('circle', {
          cx: x.toFixed(1),
          cy: y.toFixed(1),
          r: isSelectable ? (idx === dest ? 6 : 4.2) : 2.6,
          class: 'map-stop-dot',
        })
      );
      if (!labeled.has(idx) && (isSelectable || s.lines >= 4)) {
        const label = el('text', {
          x: (x + 6).toFixed(1),
          y: (y + 3.5).toFixed(1),
          class: 'map-stop-label',
        });
        label.textContent = s.ja;
        g.appendChild(label);
      }
      if (isSelectable) {
        g.addEventListener('click', (e) => {
          if (this.dragMoved) return;
          e.stopPropagation();
          this.onStationClick(idx);
        });
      }
      frag.appendChild(g);
    }
    this.gHubs.appendChild(frag);
  }

  #drawLegList(group, legs, { dashed, className }) {
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i];
      // Walk connector between previous leg's end and this leg's start
      if (i > 0 && leg.from !== legs[i - 1].to) {
        const a = this.ds.stations[legs[i - 1].to];
        const b = this.ds.stations[leg.from];
        if (a && b) {
          group.appendChild(
            el('path', {
              d: pointsToPath([[a.lng, a.lat], [b.lng, b.lat]]),
              class: 'route-walk',
            })
          );
        }
      }

      const rail = this.ds.railways[leg.railway];
      const pts = getLegGeometry(this.ds, leg.railway, leg.from, leg.to);
      const d = pointsToPath(pts);
      if (!d) continue;

      if (!dashed) {
        group.appendChild(el('path', { d, class: 'route-casing' }));
      }
      group.appendChild(
        el('path', {
          d,
          class: dashed ? `${className} is-dashed` : className,
          stroke: rail?.color || '#c94436',
        })
      );
    }
  }

  #drawPin(stationIdx, role) {
    const s = this.ds.stations[stationIdx];
    if (!s) return;
    const [x, y] = project(s.lng, s.lat);
    const g = el('g', { class: `pin pin-${role}` });

    const r = role === 'transfer' ? 4.2 : 5.8;
    g.appendChild(
      el('circle', {
        cx: x.toFixed(1),
        cy: y.toFixed(1),
        r,
        class: 'pin-ring',
      })
    );

    const text = el('text', {
      x: (x + 8).toFixed(1),
      y: (y - 6).toFixed(1),
      class: 'pin-label',
    });
    text.textContent = s.ja;
    g.appendChild(text);

    if (role !== 'transfer') {
      const sub = el('text', {
        x: (x + 8).toFixed(1),
        y: (y + 7).toFixed(1),
        class: 'pin-sublabel',
      });
      sub.textContent = s.en;
      g.appendChild(sub);
    }

    this.gPins.appendChild(g);
  }
}
