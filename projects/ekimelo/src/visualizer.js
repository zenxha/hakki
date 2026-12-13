/**
 * Nocturnal Tape / Monochrome OLED Visualizers — exact visual match to projects/ear:
 * - Piano Roll (#0b0b0a OLED bed, warm bone #e2dfd6 bars, studio red #c94436 onset cap & playhead)
 * - Topbar Monochrome Oscilloscope (80x22px)
 */

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);

export class MelodyVisualizer {
  constructor(pianoCanvas, scopeCanvas, synth, { onNoteOnset = null } = {}) {
    this.pianoCanvas = pianoCanvas;
    this.pianoCtx = pianoCanvas ? pianoCanvas.getContext('2d') : null;
    this.scopeCanvas = scopeCanvas;
    this.scopeCtx = scopeCanvas ? scopeCanvas.getContext('2d') : null;
    this.synth = synth;
    this.onNoteOnset = onNoteOnset;
    this.notes = [];
    this.durationSec = 4;
    this.pitchShift = 0;
    this.speedRatio = 1.0;
    this.waveBuf = new Uint8Array(256);
    this.lastPlaySec = -1;
    this.rafId = null;
    this.startLoop();
  }

  setMelody(notes, durationSec, pitchShift = 0, speedRatio = 1.0) {
    this.notes = notes || [];
    this.durationSec = Math.max(1, durationSec || 4);
    this.pitchShift = pitchShift;
    this.speedRatio = speedRatio;
    this.lastPlaySec = -1;
    this.draw();
  }

  startLoop() {
    const tick = () => {
      this.checkNoteOnsets();
      this.draw();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  checkNoteOnsets() {
    if (!this.onNoteOnset || !this.synth.isPlaying || !this.notes.length) {
      this.lastPlaySec = -1;
      return;
    }
    const playSec = this.synth.getPlaybackProgressSec();
    const prev = this.lastPlaySec;
    const windowStart = prev < 0 || playSec < prev ? -0.001 : prev;
    let emitted = 0;
    for (const n of this.notes) {
      const start = n.startSec / this.speedRatio;
      if (start > windowStart && start <= playSec) {
        this.onNoteOnset({
          midi: n.midi + this.pitchShift,
          velocity: n.velocity ?? 96,
        });
        emitted++;
        if (emitted >= 3) break;
      }
    }
    this.lastPlaySec = playSec;
  }

  draw() {
    this.drawPianoRoll();
    this.drawTopbarScope();
  }

  getPalette() {
    const cs = getComputedStyle(document.documentElement);
    const isDay = document.documentElement.dataset.themeMode === 'day';
    return {
      isDay,
      oled: cs.getPropertyValue('--oled').trim() || '#0b0b0a',
      bg: cs.getPropertyValue('--bg').trim() || '#111110',
      surface: cs.getPropertyValue('--surface').trim() || '#181816',
      fg: cs.getPropertyValue('--fg').trim() || '#e2dfd6',
      muted: cs.getPropertyValue('--muted').trim() || '#78756e',
      led: cs.getPropertyValue('--led').trim() || '#c94436',
    };
  }

  drawPianoRoll() {
    const canvas = this.pianoCanvas;
    if (!canvas || !this.pianoCtx) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return; // hidden details popup

    const pal = this.getPalette();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(rect.width);
    const h = Math.floor(rect.height);

    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    const ctx = this.pianoCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const gutterW = 40;
    const gridW = Math.max(10, w - gutterW - 6);
    const totalDur = Math.max(1, this.durationSec / this.speedRatio);
    const playSec = this.synth.isPlaying ? this.synth.getPlaybackProgressSec() : -1;

    let minMidi = 48;
    let maxMidi = 76;
    if (this.notes.length > 0) {
      let lo = 127;
      let hi = 0;
      for (const n of this.notes) {
        const p = n.midi + this.pitchShift;
        if (p < lo) lo = p;
        if (p > hi) hi = p;
      }
      minMidi = Math.max(21, lo - 3);
      maxMidi = Math.min(108, Math.max(minMidi + 18, hi + 3));
    }

    const numRows = maxMidi - minMidi + 1;
    const rowH = h / numRows;

    for (let m = minMidi; m <= maxMidi; m++) {
      const rowIdx = maxMidi - m;
      const y = rowIdx * rowH;
      const pc = m % 12;
      const isBlack = BLACK_PCS.has(pc);

      ctx.fillStyle = isBlack ? pal.oled : pal.bg;
      ctx.fillRect(gutterW, y, gridW, rowH);

      if (pc === 0) {
        ctx.strokeStyle = pal.isDay ? 'rgba(33, 32, 29, 0.14)' : 'rgba(226, 223, 214, 0.14)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(gutterW, y + rowH);
        ctx.lineTo(w, y + rowH);
        ctx.stroke();
      }

      ctx.fillStyle = isBlack ? pal.surface : (pal.isDay ? '#dcd5c7' : '#262522');
      ctx.fillRect(0, y + 0.5, gutterW - 2, Math.max(1, rowH - 1));

      if (pc === 0 && rowH >= 4) {
        ctx.fillStyle = pal.muted;
        ctx.font = '500 9px ui-monospace, monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(`C${Math.floor(m / 12) - 1}`, gutterW - 6, y + rowH * 0.5);
      }
    }

    // Subtle 1s time ticks
    ctx.strokeStyle = pal.isDay ? 'rgba(33, 32, 29, 0.07)' : 'rgba(226, 223, 214, 0.06)';
    ctx.lineWidth = 1;
    for (let s = 1; s < totalDur; s++) {
      const x = gutterW + (s / totalDur) * gridW;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    // Notes — ink with studio-red onset cap
    for (const n of this.notes) {
      const start = n.startSec / this.speedRatio;
      const dur = n.durationSec / this.speedRatio;
      const midi = n.midi + this.pitchShift;
      const rowIdx = maxMidi - midi;
      const x = gutterW + (start / totalDur) * gridW;
      const nw = Math.max(3, (dur / totalDur) * gridW);
      const y = rowIdx * rowH + 0.5;
      const nh = Math.max(2.5, rowH - 1);
      const isPlayingNow = playSec >= 0 && playSec >= start && playSec <= start + dur + 0.05;
      const velFrac = Math.max(0.3, Math.min(1, (n.velocity ?? 96) / 127));

      ctx.fillStyle = isPlayingNow
        ? pal.led
        : (pal.isDay
            ? `rgba(33, 32, 29, ${0.38 + velFrac * 0.52})`
            : `rgba(226, 223, 214, ${0.34 + velFrac * 0.58})`);
      ctx.fillRect(x, y, nw, nh);

      if (!isPlayingNow && nw >= 4) {
        ctx.fillStyle = pal.led;
        ctx.fillRect(x, y, 2, nh);
      }
    }

    // Playhead
    if (playSec >= 0 && totalDur > 0) {
      const px = gutterW + Math.min(1, playSec / totalDur) * gridW;
      ctx.strokeStyle = pal.led;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
    }
  }

  drawTopbarScope() {
    const canvas = this.scopeCanvas;
    if (!canvas || !this.scopeCtx) return;
    const pal = this.getPalette();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = 80;
    const h = 22;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }

    const ctx = this.scopeCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = pal.oled;
    ctx.fillRect(0, 0, w, h);

    this.synth.getWaveformData(this.waveBuf);
    ctx.strokeStyle = this.synth.isPlaying
      ? pal.fg
      : (pal.isDay ? 'rgba(33, 32, 29, 0.25)' : 'rgba(226, 223, 214, 0.25)');
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    const step = w / this.waveBuf.length;
    for (let i = 0; i < this.waveBuf.length; i++) {
      const v = (this.waveBuf[i] - 128) / 128;
      const x = i * step;
      const y = h / 2 + v * (h * 0.44);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}
