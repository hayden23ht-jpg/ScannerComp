/**
 * Game flow: owns the rules state, both coaches, stamina/injury tracking and the box score, and
 * turns the rules state into PlaySim configurations (and PlaySim results back into rules state).
 * Fully headless so whole CPU-vs-CPU games are covered by automated tests.
 */
import { PlaySim } from '../sim/playsim';
import { applyPlay, newGame, betweenPlayRunoff, callTimeout, downText, clockText, type RulesState } from '../sim/rules';
import type { PlayConfig, PlayKindSim, SideData, Weather, WeatherKind, PresnapAdjust } from '../sim/types';
import type { League } from '../data/league';
import type { PlayerData } from '../data/roster';
import type { OffPlay, DefPlay } from '../playbook/types';
import { buildOffensePlaybook } from '../playbook/offense';
import { buildDefensePlaybook } from '../playbook/defense';
import { Coach, Tendencies, situationOf, type FourthDecision } from './coach';
import { RNG, hashString } from '../core/rng';
import { FIELD, SIM_DT } from '../sim/constants';
import { clamp } from '../core/math';

export interface GameSetup {
  league: League; home: string; away: string;
  /** which sides a human controls: [home, away] */
  users: [boolean, boolean];
  difficulty: number; quarterLength: number; seed: number;
  weather?: WeatherKind | 'auto';
}
export type StatLine = Record<string, number>;
export interface PlaySummary { text: string; big: boolean; score?: string; turnover?: boolean; firstDown?: boolean; td?: boolean }

const HASH = 3.083;
const COLD = new Set(['buf', 'ne', 'nye', 'cle', 'pit', 'chi', 'gb', 'min', 'den', 'kc', 'phi', 'nyg', 'cin', 'bal', 'det']);

export function makeWeather(kind: WeatherKind | 'auto', stadium: 'outdoor' | 'dome' | 'retractable', teamId: string, rng: RNG): Weather {
  if (stadium === 'dome') return { kind: 'dome', wind: { x: 0, z: 0 }, temp: 70 };
  let k = kind;
  if (k === 'auto') {
    const r = rng.next();
    k = stadium === 'retractable' ? (r < 0.5 ? 'dome' : 'clear') : r < 0.42 ? 'clear' : r < 0.68 ? 'night' : r < 0.8 ? 'rain' : r < 0.9 && COLD.has(teamId) ? 'snow' : r < 0.95 ? 'fog' : 'night';
  }
  if (k === 'dome') return { kind: 'dome', wind: { x: 0, z: 0 }, temp: 70 };
  const ws = k === 'snow' ? rng.range(2, 6) : k === 'rain' ? rng.range(1.5, 5) : rng.range(0, 3.5); // yd/s
  const a = rng.range(0, Math.PI * 2);
  return { kind: k, wind: { x: Math.sin(a) * ws, z: Math.cos(a) * ws }, temp: k === 'snow' ? rng.int(18, 31) : k === 'rain' ? rng.int(40, 62) : rng.int(45, 85) };
}

export class GameFlow {
  rules: RulesState; sides: [SideData, SideData];
  offBook = buildOffensePlaybook(); defBook = buildDefensePlaybook();
  coaches: [Coach, Coach]; tendencies: [Tendencies, Tendencies] = [new Tendencies(), new Tendencies()];
  weather: Weather; rng: RNG; ballX = 0; playNo = 0;
  stats = new Map<string, StatLine>();
  injured: { p: PlayerData; prev: PlayerData['injury'] }[] = [];
  history: { q: number; clock: string; team: 0 | 1; text: string; score: [number, number] }[] = [];
  lastSim: PlaySim | null = null;

  constructor(public setup: GameSetup) {
    const L = setup.league;
    const side = (id: string): SideData => ({ team: L.teams.find(t => t.id === id)!, roster: L.rosters[id], stamina: new Map() });
    this.sides = [side(setup.home), side(setup.away)];
    this.rng = new RNG(setup.seed);
    // coin toss: the away team calls it; winner defers
    const receiver = this.rng.chance(0.5) ? 1 : 0;
    this.rules = newGame(setup.quarterLength, receiver as 0 | 1);
    this.coaches = [new Coach(this.sides[0].team, setup.difficulty, setup.seed * 3 + 1), new Coach(this.sides[1].team, setup.difficulty, setup.seed * 7 + 2)];
    this.weather = makeWeather(setup.weather ?? 'auto', this.sides[0].team.stadium.type, setup.home, this.rng);
  }
  get over() { return this.rules.gameOver; }
  team(i: 0 | 1) { return this.sides[i].team; }
  /** offense direction in world space for a team (teams change ends every quarter) */
  dirFor(team: 0 | 1): 1 | -1 { const q = this.rules.quarter; const flip = q === 2 || q === 4 ? -1 : 1; return ((team === 0 ? 1 : -1) * flip) as 1 | -1; }
  /** the kind of play the rules state calls for, before special decisions */
  baseKind(): 'kickoff' | 'pat' | 'scrimmage' | 'final' { return this.rules.gameOver ? 'final' : this.rules.phase as 'kickoff' | 'pat' | 'scrimmage'; }
  isUser(team: 0 | 1) { return this.setup.users[team]; }
  kickerPower(team: 0 | 1) { const r = this.sides[team].roster; const k = r.players.find(p => p.id === r.depth.K?.[0]); return k?.attrs.kpw ?? 80; }

  // ---------------------------------------------------------------- CPU decisions
  cpuOffense(): { kind: PlayKindSim; play?: OffPlay } {
    const s = this.rules; const team = s.possession; const coach = this.coaches[team]; const sit = situationOf(s, team);
    if (s.phase === 'kickoff') return { kind: 'kickoff' };
    if (s.phase === 'pat') return coach.twoPoint(sit) ? { kind: 'pat-two', play: this.shortYardagePlay(coach) } : { kind: 'pat-kick' };
    if (s.down === 4) {
      const d: FourthDecision = coach.fourthDown(sit, this.kickerPower(team));
      if (d === 'punt') return { kind: 'punt' };
      if (d === 'fg') return { kind: 'fg' };
    }
    // kick a FG at the end of the half/game if in range and out of time
    if ((s.quarter === 2 || (s.quarter >= 4 && sit.scoreDiff >= -3 && sit.scoreDiff <= 0)) && s.clock <= 8 && 100 - s.yardLine + 17 <= 38 + this.kickerPower(team) * 0.2) return { kind: 'fg' };
    return { kind: 'scrimmage', play: coach.callOffense(sit, this.offBook) };
  }
  shortYardagePlay(coach: Coach) { return coach.callOffense({ ...situationOf(this.rules, this.rules.possession), down: 3, toGo: 2, yardLine: 98, goalToGo: true, redZone: true }, this.offBook); }
  cpuDefense(offPlay?: OffPlay): DefPlay {
    const s = this.rules; const def = (1 - s.possession) as 0 | 1;
    return this.coaches[def].callDefense(situationOf(s, s.possession), this.defBook, this.tendencies[s.possession], offPlay?.formation);
  }
  wantsOnside(): boolean {
    const s = this.rules; const k = s.possession; const sit = situationOf(s, k);
    return s.quarter >= 4 && s.clock < 150 && sit.scoreDiff < 0 && sit.scoreDiff >= -16;
  }

  /** Between-play clock runoff and CPU timeouts. Call once before each snap. */
  prePlay(): string | null {
    const s = this.rules; let msg: string | null = null;
    if (s.phase !== 'scrimmage') return null;
    const off = s.possession, def = (1 - off) as 0 | 1;
    if (s.clockRunning) {
      for (const t of [def, off] as (0 | 1)[]) {
        if (this.isUser(t)) continue;
        if (this.coaches[t].wantsTimeout(situationOf(s, off === t ? t : off), t === off) && callTimeout(s, t)) { msg = `Timeout ${this.team(t).abbr}`; break; }
      }
    }
    if (s.clockRunning) {
      const sit = situationOf(s, off);
      const hurry = sit.twoMinute && sit.scoreDiff <= 0;
      const milk = s.quarter >= 4 && sit.scoreDiff > 0;
      betweenPlayRunoff(s, hurry ? 9 : milk ? 36 : 24);
    }
    return msg;
  }

  // ---------------------------------------------------------------- config
  buildConfig(kind: PlayKindSim, offPlay?: OffPlay, defPlay?: DefPlay, presnap?: PresnapAdjust): PlayConfig {
    const s = this.rules; const off = s.possession; const dir = this.dirFor(off);
    let yl = s.yardLine;
    if (kind === 'kickoff') yl = s.kickoffSpot;
    if (kind === 'pat-kick') yl = 85;
    if (kind === 'pat-two') yl = 98;
    const losZ = (yl - 50) * dir;
    const toGo = kind === 'pat-two' ? 2 : s.toGo;
    const ballX = kind === 'scrimmage' || kind === 'pat-two' ? this.ballX : 0;
    if ((kind === 'scrimmage' || kind === 'pat-two') && !offPlay) offPlay = this.cpuOffense().play ?? this.offBook[0];
    if ((kind === 'scrimmage' || kind === 'pat-two') && !defPlay) defPlay = this.cpuDefense(offPlay);
    this.playNo++;
    return {
      kind, offTeam: off, dir, losZ, ballX, firstDownZ: losZ + Math.min(toGo, 100 - yl) * dir,
      offPlay, defPlay, sides: this.sides, users: this.setup.users, difficulty: this.setup.difficulty,
      weather: this.weather, seed: hashString(`${this.setup.seed}:${this.playNo}`), quarter: s.quarter,
      onside: kind === 'kickoff' && !this.isUser(off) && this.wantsOnside(), presnap,
    };
  }

  // ---------------------------------------------------------------- results
  stat(p: PlayerData, k: string, v = 1) { const l = this.stats.get(p.id) ?? {}; l[k] = (l[k] ?? 0) + v; this.stats.set(p.id, l); }

  finish(sim: PlaySim): PlaySummary {
    const s = this.rules; const r = sim.result!; const cfg = sim.cfg;
    const off = cfg.offTeam; const before = { score: [...s.score] as [number, number], poss: s.possession, down: s.down, q: s.quarter, clock: s.clock, yl: s.yardLine };
    if (cfg.kind === 'scrimmage' && cfg.offPlay) this.tendencies[off].note(cfg.offPlay);
    this.recordStats(sim);
    // stamina carry-over and recovery
    const onField = new Set<string>();
    for (const p of sim.players) { this.sides[p.team].stamina.set(p.data.id, p.stamina); onField.add(p.data.id); }
    for (const side of this.sides) for (const [id, v] of side.stamina) side.stamina.set(id, Math.min(1, v + (onField.has(id) ? 0.035 : 0.09)));
    this.injuries(sim);
    applyPlay(s, r);
    // next spot on the hashes
    if (cfg.kind === 'scrimmage' && !r.incomplete) this.ballX = clamp(sim.ball.pos.x, -HASH, HASH);
    else if (cfg.kind !== 'scrimmage') this.ballX = 0;
    if (Math.abs(sim.ball.pos.x) > FIELD.halfWidth) this.ballX = Math.sign(sim.ball.pos.x) * HASH;
    const sum = this.describe(sim, before);
    this.history.push({ q: before.q, clock: clockText(before.clock), team: off, text: sum.text, score: [...s.score] as [number, number] });
    this.lastSim = sim;
    return sum;
  }

  describe(sim: PlaySim, b: { score: [number, number]; poss: 0 | 1; down: number; q: number; yl: number }): PlaySummary {
    const s = this.rules; const r = sim.result!; const k = sim.cfg.kind;
    const scored = s.score[0] !== b.score[0] || s.score[1] !== b.score[1];
    const ev = (t: string) => sim.events.find(e => e.type === t);
    const nm = (i?: number) => (i !== undefined && i >= 0 ? `${sim.players[i].data.first[0]}. ${sim.players[i].data.last}` : '');
    let text = '';
    const pen = r.penalty ? ` — FLAG: ${r.penalty.name} (${r.penalty.on === 'off' ? 'offense' : 'defense'})` : '';
    if (k === 'kickoff' || k === 'punt') {
      const what = k === 'kickoff' ? 'Kickoff' : 'Punt';
      text = r.touchback ? `${what} — touchback` : r.fairCatch ? `${what} — fair catch` : ev('muff') ? `${what} — MUFFED!` : `${what} returned`;
    } else if (k === 'fg' || k === 'pat-kick') {
      const dist = k === 'fg' ? Math.round(100 - b.yl + 17) : 33;
      text = `${k === 'fg' ? `${dist}-yd field goal` : 'Extra point'} is ${r.kickGood ? 'GOOD' : 'NO GOOD'}`;
    } else {
      const g = r.passYds ?? r.rushYds;
      if (ev('int')) text = `INTERCEPTED by ${nm(ev('int')!.player)}!`;
      else if (ev('sack')) text = `SACK by ${nm(ev('sack')!.player)}, loss of ${Math.abs(Math.round(g ?? 0))}`;
      else if (r.incomplete) text = ev('pd') ? `Pass broken up by ${nm(ev('pd')!.player)}` : ev('drop') ? `Dropped by ${nm(ev('drop')!.player)}` : 'Pass incomplete';
      else if (r.changeOfPossession) text = `FUMBLE — recovered by the defense`;
      else if (r.passYds !== undefined) text = `Pass complete to ${nm(ev('catch')?.player)} for ${Math.round(r.passYds)}`;
      else text = `${nm(sim.holder()?.idx)} runs for ${Math.round(r.rushYds ?? 0)}`;
    }
    const td = scored && (s.score[0] - b.score[0] >= 6 || s.score[1] - b.score[1] >= 6);
    if (td) text += ' — TOUCHDOWN!';
    else if (scored && s.log[s.log.length - 1]?.startsWith('SAFETY')) text += ' — SAFETY!';
    text += pen;
    const turnover = s.possession !== b.poss && k === 'scrimmage' && s.phase === 'scrimmage';
    const firstDown = !turnover && s.possession === b.poss && s.down === 1 && k === 'scrimmage' && !scored;
    return { text, big: td || !!ev('int') || turnover || scored, td, turnover, firstDown: firstDown && b.down >= 1 };
  }

  recordStats(sim: PlaySim) {
    const r = sim.result!; if (sim.cfg.kind !== 'scrimmage' && sim.cfg.kind !== 'pat-two') return;
    if (r.penalty?.preSnap) return;
    const P = (i?: number) => (i !== undefined && i >= 0 ? sim.players[i].data : null);
    const ev = (t: string) => sim.events.filter(e => e.type === t);
    const td = !r.changeOfPossession && r.endYardLine >= 100;
    const thrown = sim.passReleaseT >= 0 && sim.passTarget >= 0;
    const qb = sim.qb.data;
    for (const e of ev('sack')) { const d = P(e.player); if (d) this.stat(d, 'sack'); this.stat(qb, 'sacked'); }
    for (const e of ev('tackle')) { const d = P(e.player); if (d) this.stat(d, 'tkl'); }
    for (const e of ev('int')) { const d = P(e.player); if (d) this.stat(d, 'defInt'); }
    for (const e of ev('pd')) { const d = P(e.player); if (d) this.stat(d, 'pd'); }
    for (const e of ev('fumble')) { const d = P(e.player); if (d && d.teamId === sim.cfg.sides[sim.cfg.offTeam].team.id) this.stat(d, 'fum'); }
    if (thrown) {
      this.stat(qb, 'att');
      if (ev('int').length) this.stat(qb, 'int');
      const c = ev('catch').find(e => e.team === sim.cfg.offTeam);
      if (r.passYds !== undefined && c) {
        const rec = P(c.player)!; const y = Math.round(r.passYds);
        this.stat(qb, 'cmp'); this.stat(qb, 'passYds', y); this.stat(rec, 'rec'); this.stat(rec, 'recYds', y);
        if (td) { this.stat(qb, 'passTD'); this.stat(rec, 'recTD'); }
      }
    } else if (r.rushYds !== undefined && !ev('sack').length) {
      const h = sim.holder(); const d = h && h.team === sim.cfg.offTeam ? h.data : null;
      if (d) { this.stat(d, 'rushAtt'); this.stat(d, 'rushYds', Math.round(r.rushYds)); if (td) this.stat(d, 'rushTD'); }
    }
  }

  injuries(sim: PlaySim) {
    for (const e of sim.events) {
      if (e.type !== 'tackle' && e.type !== 'hit' && e.type !== 'sack') continue;
      if (!this.rng.chance(0.0035)) continue;
      const cand = sim.players.filter(p => p.pos.distanceTo(e.pos!) < 2.5 && p.data.pos !== 'QB' || p.idx === e.player);
      const v = cand.length ? this.rng.pick(cand) : null;
      if (!v || v.data.injury.status !== 'healthy') continue;
      this.injured.push({ p: v.data, prev: { ...v.data.injury } });
      v.data.injury = { status: 'out', weeks: this.rng.int(1, 4) };
      sim.addEvent('injury', `${v.data.first[0]}. ${v.data.last} is injured`, v, false);
    }
  }
  /** Exhibition games do not keep injuries. */
  restoreInjuries() { for (const i of this.injured) i.p.injury = i.prev; this.injured = []; }

  // ---------------------------------------------------------------- headless
  /** Run one play entirely by CPU logic (used for CPU-vs-CPU simulate and tests). */
  simulateNext(maxT = 45): PlaySummary | null {
    if (this.over) return null;
    this.prePlay();
    if (this.over) return null;
    const c = this.cpuOffense();
    const cfg = this.buildConfig(c.kind, c.play);
    cfg.users = [false, false];
    const sim = new PlaySim(cfg); sim.recording = false; sim.snap();
    let n = 0; while (sim.phase !== 'dead' && n < maxT / SIM_DT) { sim.step(SIM_DT, [null, null]); n++; }
    if (!sim.result) sim.endPlay('time');
    return this.finish(sim);
  }
  scoreText() { const s = this.rules; return `${this.team(0).abbr} ${s.score[0]} - ${s.score[1]} ${this.team(1).abbr}`; }
  situationText() { const s = this.rules; return `Q${s.quarter > 4 ? 'OT' : s.quarter} ${clockText(s.clock)} · ${downText(s)}`; }
}
