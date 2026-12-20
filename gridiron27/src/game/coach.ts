/**
 * CPU coach: situational play calling, fourth-down / PAT decisions, clock management and
 * tendency tracking. Team philosophy and difficulty change behaviour; nothing here touches the sim.
 */
import type { RulesState } from '../sim/rules';
import type { TeamDef } from '../data/teams';
import type { OffPlay, DefPlay } from '../playbook/types';
import { offFormation, defFormation } from '../playbook/formations';
import { flipOffPlay } from '../playbook/offense';
import { RNG } from '../core/rng';

export interface Situation {
  down: number; toGo: number; yardLine: number; quarter: number; clock: number;
  scoreDiff: number; // possession team minus opponent
  timeouts: number; twoMinute: boolean; goalToGo: boolean; redZone: boolean;
}
export function situationOf(s: RulesState, team: 0 | 1): Situation {
  const opp = (1 - team) as 0 | 1;
  return {
    down: s.down, toGo: s.toGo, yardLine: s.yardLine, quarter: s.quarter, clock: s.clock,
    scoreDiff: s.score[team] - s.score[opp], timeouts: s.timeouts[team],
    twoMinute: (s.quarter === 2 || s.quarter >= 4) && s.clock <= 120,
    goalToGo: s.yardLine + s.toGo >= 100, redZone: s.yardLine >= 80,
  };
}
export type FourthDecision = 'go' | 'punt' | 'fg';

/** Tendency memory used by the defensive coordinator (harder difficulty reads tendencies better). */
export class Tendencies {
  pass = 0; run = 0; deep = 0; byForm = new Map<string, { pass: number; run: number }>();
  note(p: OffPlay) {
    const isPass = p.type !== 'run';
    if (isPass) this.pass++; else this.run++;
    if (p.tags.includes('deep')) this.deep++;
    const f = this.byForm.get(p.formation) ?? { pass: 0, run: 0 };
    if (isPass) f.pass++; else f.run++;
    this.byForm.set(p.formation, f);
  }
  passRate(form?: string) {
    const f = form ? this.byForm.get(form) : undefined;
    const pp = (f?.pass ?? 0) + this.pass * 0.3 + 1, rr = (f?.run ?? 0) + this.run * 0.3 + 1;
    return pp / (pp + rr);
  }
}

export class Coach {
  recent: string[] = [];
  rng: RNG;
  constructor(public team: TeamDef, public difficulty: number, seed: number) { this.rng = new RNG(seed); }

  fourthDown(sit: Situation, kickerPower: number): FourthDecision {
    const fgDist = 100 - sit.yardLine + 17;
    const range = 38 + kickerPower * 0.2; // 52-58 yds for strong legs
    const late = sit.quarter >= 4 && sit.clock < 300;
    const desperate = late && sit.scoreDiff < 0 && (sit.scoreDiff < -3 || sit.clock < 120);
    if (desperate && !(sit.scoreDiff >= -3 && fgDist <= range)) return 'go';
    const agg = this.team.aggression;
    if (sit.toGo <= 1 && sit.yardLine >= 40 + (1 - agg) * 25) return 'go';
    if (sit.toGo <= 2 && sit.yardLine >= 55 && sit.yardLine < 65 && agg > 0.6) return 'go';
    if (fgDist <= range) return 'fg';
    if (sit.yardLine >= 60 && sit.toGo <= 4 && agg > 0.5) return 'go';
    return 'punt';
  }
  twoPoint(sit: Situation): boolean {
    if (sit.quarter < 4) return false;
    // standard chart for score diff after the touchdown
    return [-2, -5, -10, -13, 1, 5, -16, 12].includes(sit.scoreDiff) && sit.clock < 600;
  }
  /** Whether the defense / offense should burn a timeout right now (clock running, late, trailing). */
  wantsTimeout(sit: Situation, onOffense: boolean): boolean {
    if (sit.timeouts <= 0) return false;
    const endHalf = sit.quarter === 2 && sit.clock < 70 && onOffense && sit.yardLine > 45;
    const endGame = sit.quarter >= 4 && sit.clock < 150 && (onOffense ? sit.scoreDiff <= 0 : sit.scoreDiff < 0 && sit.scoreDiff > -17);
    return endHalf || endGame;
  }

  callOffense(sit: Situation, book: OffPlay[]): OffPlay {
    const r = this.rng;
    let passP = this.team.passBias;
    if (sit.down === 3 && sit.toGo >= 7) passP = 0.9;
    else if (sit.down >= 3 && sit.toGo <= 2) passP = 0.3;
    else if (sit.down === 1) passP -= 0.05;
    else if (sit.down === 2 && sit.toGo >= 8) passP += 0.15;
    if (sit.twoMinute && sit.scoreDiff <= 3) passP = 0.85;
    if (sit.quarter >= 4 && sit.scoreDiff > 7 && sit.clock < 360) passP = 0.25; // milk the clock
    if (sit.quarter >= 4 && sit.scoreDiff < -8) passP = 0.85;
    const pass = r.chance(Math.max(0.05, Math.min(0.95, passP)));
    const goalLine = sit.yardLine >= 97;
    const shortY = sit.toGo <= 2;
    const phil = this.team.offense;
    const formOk = (p: OffPlay) => {
      const fam = offFormation(p.formation).family;
      if (goalLine) return fam === 'Goal Line' || fam === 'Jumbo' || fam === 'Singleback' || fam === 'I-Form';
      if (fam === 'Goal Line' || fam === 'Jumbo') return shortY && sit.down >= 3 && !pass;
      if (p.formation === 'wildcat') return !pass && r.chance(0.15);
      if (phil === 'air-raid' && !offFormation(p.formation).shotgun) return r.chance(0.25);
      if (phil === 'power-run' && offFormation(p.formation).shotgun) return r.chance(0.4);
      if (phil === 'spread-option' && !offFormation(p.formation).shotgun && fam !== 'Pistol') return r.chance(0.3);
      return true;
    };
    let pool = book.filter(p => (pass ? p.type !== 'run' : p.type === 'run' || p.type === 'rpo') && formOk(p));
    if (pass) {
      const want = sit.toGo >= 12 || (sit.twoMinute && sit.yardLine < 60) ? 'deep' : sit.toGo <= 4 ? 'quick' : null;
      if (want) { const f = pool.filter(p => p.tags.includes(want) || (want === 'quick' && p.tags.includes('short'))); if (f.length > 8) pool = f; }
      if (sit.redZone) pool = pool.filter(p => !p.tags.includes('deep') || p.name.includes('Fade') || r.chance(0.3));
      if (sit.twoMinute) pool = pool.filter(p => p.type !== 'playaction' && p.type !== 'screen');
    } else {
      if (phil === 'zone-run') { const f = pool.filter(p => p.run && /zone|stretch/.test(p.run.scheme)); if (f.length > 4 && r.chance(0.6)) pool = f; }
      if (phil === 'power-run') { const f = pool.filter(p => p.run && /power|counter|trap|dive/.test(p.run.scheme)); if (f.length > 4 && r.chance(0.6)) pool = f; }
      if (phil !== 'spread-option') pool = pool.filter(p => !p.tags.includes('qbrun') || r.chance(0.15));
      if (shortY) { const f = pool.filter(p => p.run && /dive|power|qb-sneak|inside-zone/.test(p.run.scheme)); if (f.length > 2) pool = f; }
    }
    if (!pool.length) pool = book.filter(p => p.type === (pass ? 'pass' : 'run'));
    let pick = r.pick(pool);
    for (let i = 0; i < 4 && this.recent.includes(pick.id); i++) pick = r.pick(pool);
    this.recent.push(pick.id); if (this.recent.length > 8) this.recent.shift();
    return r.chance(0.5) ? flipOffPlay(pick) : pick;
  }

  callDefense(sit: Situation, book: DefPlay[], tend: Tendencies, offForm?: string): DefPlay {
    const r = this.rng;
    // harder CPU uses opponent tendencies to guess pass vs run
    const read = [0, 0.3, 0.6, 0.85][this.difficulty] ?? 0.5;
    const tendPass = tend.passRate(offForm);
    let expectPass = sit.down === 3 && sit.toGo >= 6 ? 0.85 : sit.toGo <= 2 ? 0.3 : 0.5;
    expectPass = expectPass * (1 - read) + tendPass * read;
    if (sit.twoMinute && sit.scoreDiff >= 0) expectPass = 0.9;
    const goal = sit.yardLine >= 96;
    const prevent = sit.twoMinute && sit.scoreDiff > 0 && sit.scoreDiff <= 8 && sit.yardLine < 55 && sit.clock < 40;
    const fams = goal ? ['Goal Line', '46', '4-3', '3-4'] : prevent ? ['Prevent', 'Quarter', 'Dime']
      : expectPass > 0.75 ? ['Nickel', 'Dime', 'Quarter'] : expectPass < 0.4 ? ['4-3', '3-4', '46'] : ['4-3', '3-4', 'Nickel'];
    const pref = this.team.defense === '3-4' ? '3-4' : this.team.defense === '4-3' ? '4-3' : 'Nickel';
    let pool = book.filter(p => fams.includes(defFormation(p.formation).family));
    if (fams.includes(pref) && r.chance(0.55)) { const f = pool.filter(p => defFormation(p.formation).family === pref); if (f.length) pool = f; }
    const blitzP = 0.15 + this.team.aggression * 0.25 + (sit.down === 3 && sit.toGo >= 7 ? 0.1 : 0);
    const blitz = r.chance(blitzP);
    const f2 = pool.filter(p => p.tags.includes(blitz ? 'blitz' : 'base'));
    if (f2.length) pool = f2;
    if (sit.redZone && !goal) { const f = pool.filter(p => p.tags.includes('man') || /Cover 2|Cover 3/.test(p.coverage)); if (f.length) pool = f; }
    return r.pick(pool.length ? pool : book);
  }
}
