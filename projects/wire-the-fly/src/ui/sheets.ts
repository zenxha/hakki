/** Result sheet and level picker, both native <dialog>s. */

import { wireCount } from '../engine/circuit';
import type { Circuit, Stats } from '../engine/types';
import type { Score } from '../levels/score';
import type { LevelDef } from '../levels/types';
import { h, starString } from './dom';
import './sheets.css';

export interface ResultActions {
  onNext: (() => void) | null;
  onRetry: () => void;
  onEdit: () => void;
}

function openDialog(d: HTMLDialogElement): void {
  if (d.open) return;
  if (typeof d.showModal === 'function') d.showModal();
  else d.setAttribute('open', '');
}

export function closeDialog(d: HTMLDialogElement): void {
  if (!d.open) return;
  if (typeof d.close === 'function') d.close();
  else d.removeAttribute('open');
}

export function showResult(
  dialog: HTMLDialogElement,
  level: LevelDef,
  circuit: Circuit,
  stats: Stats,
  score: Score,
  bestBefore: number,
  actions: ResultActions,
): void {
  const won = score.solved;
  const wires = wireCount(circuit);
  const crit = (ok: boolean, text: string) =>
    h('li', { class: ok ? 'got' : 'miss' }, h('span', { class: 'crit-star', 'aria-hidden': 'true', text: ok ? '★' : '☆' }), h('span', { text }), h('span', { class: 'sr-only', text: ok ? ' (earned)' : ' (not yet)' }));
  const title = won ? 'It worked.' : stats.lose === 'timeout' ? 'Out of time.' : 'Not this time.';
  const detail = won
    ? `${level.goal.replace(/\.$/, '')} in ${stats.time.toFixed(1)} s.`
    : stats.loseMessage;
  const buttons = h('div', { class: 'sheet-actions' });
  const primary = won && actions.onNext ? 'next' : 'retry';
  if (won && actions.onNext) {
    const next = h('button', { type: 'button', class: 'btn btn-run', text: 'Next level' });
    next.addEventListener('click', () => {
      closeDialog(dialog);
      actions.onNext?.();
    });
    buttons.append(next);
  }
  const retry = h('button', { type: 'button', class: primary === 'retry' ? 'btn btn-run' : 'btn btn-quiet', text: 'Try again' });
  retry.addEventListener('click', () => {
    closeDialog(dialog);
    actions.onRetry();
  });
  const edit = h('button', { type: 'button', class: 'btn btn-quiet', text: 'Edit wiring' });
  edit.addEventListener('click', () => {
    closeDialog(dialog);
    actions.onEdit();
  });
  buttons.append(retry, edit);
  const newBest = won && score.stars > bestBefore;
  dialog.replaceChildren(
    h(
      'div',
      { class: `sheet-body ${won ? 'won' : 'lost'}` },
      h('p', { class: 'sheet-stars', 'aria-label': `${score.stars} of 3 stars`, text: starString(score.stars) }),
      h('h2', { id: 'result-title', class: 'sheet-title', text: title }),
      h('p', { class: 'sheet-detail', text: detail }),
      h(
        'ul',
        { class: 'criteria' },
        crit(score.solved, 'Solve it'),
        crit(score.underPar, `Use ${level.par} wire${level.par === 1 ? '' : 's'} or fewer (you used ${wires})`),
        crit(score.bonus, level.bonus.text),
      ),
      newBest && bestBefore > 0 ? h('p', { class: 'sheet-note', text: 'New best for this level.' }) : null,
      buttons,
    ),
  );
  openDialog(dialog);
  (dialog.querySelector('.btn-run') as HTMLButtonElement | null)?.focus();
}

export function showPicker(
  dialog: HTMLDialogElement,
  levels: readonly LevelDef[],
  stars: (id: string) => number,
  current: string,
  onPick: (index: number) => void,
): void {
  const list = h('ol', { class: 'picker-list' });
  levels.forEach((l, i) => {
    const st = stars(l.id);
    const b = h(
      'button',
      {
        type: 'button',
        class: `pick${l.id === current ? ' current' : ''}${l.sandbox ? ' free' : ''}`,
        'aria-current': l.id === current ? 'true' : undefined,
        'aria-label': `Level ${l.number}, ${l.title}${l.sandbox ? '' : `, ${st} of 3 stars`}`,
      },
      h('span', { class: 'pick-num', text: l.sandbox ? '∞' : String(l.number) }),
      h('span', { class: 'pick-title', text: l.title }),
      h('span', { class: 'pick-stars', 'aria-hidden': 'true', text: l.sandbox ? '' : starString(st) }),
    );
    b.addEventListener('click', () => {
      closeDialog(dialog);
      onPick(i);
    });
    list.append(h('li', {}, b));
  });
  const close = h('button', { type: 'button', class: 'btn btn-quiet', text: 'Close' });
  close.addEventListener('click', () => closeDialog(dialog));
  const total = levels.filter((l) => !l.sandbox).reduce((a, l) => a + stars(l.id), 0);
  const max = levels.filter((l) => !l.sandbox).length * 3;
  dialog.replaceChildren(
    h(
      'div',
      { class: 'sheet-body' },
      h('h2', { id: 'picker-title', class: 'sheet-title', text: 'Pick a dish' }),
      h('p', { class: 'sheet-detail', text: `${total} of ${max} stars so far.` }),
      list,
      h('div', { class: 'sheet-actions' }, close),
    ),
  );
  openDialog(dialog);
  (dialog.querySelector('.pick.current') as HTMLButtonElement | null)?.focus();
}
