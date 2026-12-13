/** Readout strip above the dish: time, goal progress, wires against par, best stars. */

import { wireCount } from '../engine/circuit';
import type { Circuit, Stats } from '../engine/types';
import type { LevelDef } from '../levels/types';
import { $, starString } from './dom';
import './hud.css';

export class Hud {
  private time = $('hud-time');
  private goal = $('hud-goal');
  private goalLabel = $('hud-goal-label');
  private wires = $('hud-wires');
  private stars = $('hud-stars');

  update(level: LevelDef, circuit: Circuit, stats: Stats | undefined, best: number): void {
    const t = stats?.time ?? 0;
    this.time.textContent = Number.isFinite(level.timeLimit) ? `${t.toFixed(1)} / ${level.timeLimit}s` : `${t.toFixed(1)}s`;
    if (stats) {
      const p = level.progress(stats);
      this.goalLabel.textContent = p.unit;
      this.goal.textContent = p.total > 0 ? `${p.done}/${p.total}` : String(p.done);
    }
    const n = wireCount(circuit);
    this.wires.textContent = level.sandbox ? String(n) : `${n} / par ${level.par}`;
    this.wires.classList.toggle('over', !level.sandbox && n > level.par);
    this.stars.textContent = level.sandbox ? '' : starString(best);
    this.stars.hidden = !!level.sandbox;
    this.stars.setAttribute('aria-label', `Best: ${best} of 3 stars`);
  }
}
