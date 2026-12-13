/**
 * 49-key (C2–C6, MIDI 36..84) Recessed OLED SVG Voicing Keyboard.
 * Illuminates voiced MIDI notes by musical role (`bass`, `core`, `ext`),
 * supports pointer audition, octave labels, and responsive horizontal scroll.
 */

import type { NoteRole } from '@hakki/harmony';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const KEYBOARD_MIN_MIDI = 36; // C2
export const KEYBOARD_MAX_MIDI = 84; // C6

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);

const WHITE_KEY_W = 28;
const WHITE_KEY_H = 124;
const BLACK_KEY_W = 17;
const BLACK_KEY_H = 76;

interface KeyElements {
  midi: number;
  isBlack: boolean;
  x: number;
  width: number;
  group: SVGGElement;
}

export interface KeyboardOptions {
  container: HTMLElement;
  onKeyPress: (midi: number) => void;
}

export class VoicingKeyboard {
  private readonly container: HTMLElement;
  private readonly onKeyPress: (midi: number) => void;
  private readonly keys = new Map<number, KeyElements>();
  private readonly svgWidth: number;
  private activeState = new Map<number, NoteRole>();
  private pressTimers = new Map<number, ReturnType<typeof setTimeout>>();

  constructor(options: KeyboardOptions) {
    this.container = options.container;
    this.onKeyPress = options.onKeyPress;

    const whiteKeys: Array<{ midi: number; x: number }> = [];
    const blackKeys: Array<{ midi: number; x: number }> = [];

    let whiteIdx = 0;
    for (let midi = KEYBOARD_MIN_MIDI; midi <= KEYBOARD_MAX_MIDI; midi++) {
      const pc = midi % 12;
      if (!BLACK_PCS.has(pc)) {
        whiteKeys.push({ midi, x: whiteIdx * WHITE_KEY_W });
        whiteIdx++;
      } else {
        // Position black key centered slightly asymmetrically over the boundary
        const prevWhiteX = (whiteIdx - 1) * WHITE_KEY_W;
        const offset = pc === 1 || pc === 6 ? 0.62 : pc === 3 || pc === 10 ? 0.78 : 0.7;
        blackKeys.push({
          midi,
          x: prevWhiteX + WHITE_KEY_W * offset - BLACK_KEY_W / 2,
        });
      }
    }

    this.svgWidth = whiteIdx * WHITE_KEY_W;

    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${this.svgWidth} ${WHITE_KEY_H}`);
    svg.setAttribute('class', 'piano-svg');
    svg.setAttribute('role', 'group');
    svg.setAttribute('aria-label', 'Voicing keyboard C2 to C6');
    svg.style.minWidth = `${Math.round(this.svgWidth * 0.78)}px`;

    // Layer 1: white keys
    for (const wk of whiteKeys) {
      const g = this.createKeyGroup(wk.midi, false, wk.x, WHITE_KEY_W, WHITE_KEY_H);
      svg.appendChild(g);
      this.keys.set(wk.midi, {
        midi: wk.midi,
        isBlack: false,
        x: wk.x,
        width: WHITE_KEY_W,
        group: g,
      });
    }

    // Layer 2: black keys (rendered above white keys)
    for (const bk of blackKeys) {
      const g = this.createKeyGroup(bk.midi, true, bk.x, BLACK_KEY_W, BLACK_KEY_H);
      svg.appendChild(g);
      this.keys.set(bk.midi, {
        midi: bk.midi,
        isBlack: true,
        x: bk.x,
        width: BLACK_KEY_W,
        group: g,
      });
    }

    this.container.replaceChildren(svg);

    // Center scroll around C4 on narrow viewports after mount
    requestAnimationFrame(() => this.centerAroundMidi(60));
  }

  private createKeyGroup(
    midi: number,
    isBlack: boolean,
    x: number,
    width: number,
    height: number,
  ): SVGGElement {
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', isBlack ? 'piano-key is-black' : 'piano-key is-white');
    g.setAttribute('data-midi', String(midi));

    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', String(x + (isBlack ? 0 : 0.5)));
    rect.setAttribute('y', '0');
    rect.setAttribute('width', String(width - (isBlack ? 0 : 1)));
    rect.setAttribute('height', String(height));
    rect.setAttribute('rx', isBlack ? '1.5' : '1.5');
    rect.setAttribute('class', 'key-rect');
    g.appendChild(rect);

    // Octave marker on every C (C2..C6)
    if (!isBlack && midi % 12 === 0) {
      const octave = Math.floor(midi / 12) - 1;
      const label = document.createElementNS(SVG_NS, 'text');
      label.setAttribute('x', String(x + width / 2));
      label.setAttribute('y', String(height - 9));
      label.setAttribute('text-anchor', 'middle');
      label.setAttribute('class', 'key-octave');
      label.textContent = `C${octave}`;
      g.appendChild(label);
    }

    g.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.flashKey(midi);
      this.onKeyPress(midi);
    });

    return g;
  }

  private flashKey(midi: number): void {
    const key = this.keys.get(midi);
    if (!key) return;
    key.group.classList.add('is-pressed');
    const prev = this.pressTimers.get(midi);
    if (prev) clearTimeout(prev);
    this.pressTimers.set(
      midi,
      setTimeout(() => {
        key.group.classList.remove('is-pressed');
        this.pressTimers.delete(midi);
      }, 220),
    );
  }

  /**
   * Updates illuminated keys by musical role (`bass`, `core`, `ext`).
   * Avoids unnecessary DOM writes when active notes are unchanged.
   */
  setActiveNotes(notes: ReadonlyArray<{ midi: number; role: NoteRole }>): void {
    const next = new Map<number, NoteRole>();
    for (const n of notes) {
      if (n.midi >= KEYBOARD_MIN_MIDI && n.midi <= KEYBOARD_MAX_MIDI) {
        next.set(n.midi, n.role);
      }
    }

    // Clear keys no longer active or whose role changed
    for (const [midi, prevRole] of this.activeState) {
      const nextRole = next.get(midi);
      if (nextRole !== prevRole) {
        const key = this.keys.get(midi);
        if (key) {
          key.group.classList.remove('is-active', 'role-bass', 'role-core', 'role-ext');
        }
      }
    }

    // Apply newly active keys
    for (const [midi, role] of next) {
      if (this.activeState.get(midi) !== role) {
        const key = this.keys.get(midi);
        if (key) {
          key.group.classList.add('is-active', `role-${role}`);
        }
      }
    }

    this.activeState = next;
  }

  /** Smoothly centers the scrollable keyboard viewport around a MIDI pitch (useful on mobile). */
  centerAroundMidi(midi: number): void {
    const maxScroll = this.container.scrollWidth - this.container.clientWidth;
    if (maxScroll <= 0) return;

    const clamped = Math.max(KEYBOARD_MIN_MIDI, Math.min(KEYBOARD_MAX_MIDI, Math.round(midi)));
    const key = this.keys.get(clamped);
    if (!key) return;

    const ratio = (key.x + key.width / 2) / this.svgWidth;
    const targetX = ratio * this.container.scrollWidth - this.container.clientWidth / 2;
    this.container.scrollLeft = Math.max(0, Math.min(maxScroll, targetX));
  }
}
