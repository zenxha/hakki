/** The small popover for one wire: four strength/sign buttons and Delete. */

import { isInhibitory, isStrong, WIRE_KINDS, WIRE_LABELS } from '../engine/neurons';
import type { WireKind } from '../engine/types';
import { h } from './dom';
import { KIND_WORDS } from './names';
import './wire-editor.css';

export interface WireEditorOptions {
  /** e.g. "smell → walk". */
  title: string;
  kind: WireKind;
  /** Point to sit next to, in the container's pixels. */
  at: { x: number; y: number };
  /** Container size, so the popover stays inside it. */
  bounds: { width: number; height: number };
  onPick(kind: WireKind): void;
  onDelete(): void;
}

export function showWireEditor(ed: HTMLElement, opts: WireEditorOptions): void {
  ed.replaceChildren();
  ed.append(h('p', { class: 'we-title', text: opts.title }));
  const grid = h('div', { class: 'we-grid' });
  for (const k of WIRE_KINDS) {
    const b = h(
      'button',
      {
        type: 'button',
        class: `we-kind ${isInhibitory(k) ? 'inh' : 'exc'} ${isStrong(k) ? 'strong' : 'weak'}`,
        'aria-pressed': opts.kind === k ? 'true' : 'false',
        'aria-label': KIND_WORDS[k],
      },
      h('span', { class: 'we-swatch', 'aria-hidden': 'true' }),
      h('span', { text: WIRE_LABELS[k] }),
    );
    b.addEventListener('click', () => opts.onPick(k));
    grid.append(b);
  }
  ed.append(grid);
  const del = h('button', { type: 'button', class: 'we-delete', text: 'Delete wire' });
  del.addEventListener('click', () => opts.onDelete());
  ed.append(del);
  ed.hidden = false;
  // Sit just below the point, or above it when there is no room.
  const ew = ed.offsetWidth || 220;
  const eh = ed.offsetHeight || 150;
  const { x, y } = opts.at;
  const left = Math.min(Math.max(6, x - ew / 2), opts.bounds.width - ew - 6);
  let top = y + 16;
  if (top + eh > opts.bounds.height - 6) top = Math.max(6, y - eh - 16);
  ed.style.left = `${left}px`;
  ed.style.top = `${top}px`;
  const pressed = ed.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
  (pressed ?? ed.querySelector('button'))?.focus({ preventScroll: true });
}

export function hideWireEditor(ed: HTMLElement): void {
  ed.hidden = true;
}
