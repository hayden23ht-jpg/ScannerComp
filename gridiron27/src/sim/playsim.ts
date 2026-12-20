import { Vector3 } from 'three';
import { RNG } from '../core/rng';
import { clamp, dist2D, yawOf, rating01, dirOfYaw } from '../core/math';
import { Ball, solveLaunch } from './ball';
import { FIELD, BALL } from './constants';
import { SimPlayer } from './player';
import { M, V, STRIDE, BALL_STRIDE } from './view';
import { offFormation, defFormation } from '../playbook/formations';
import type { OffSlot, DefSlot, OffAssign, DefAssign } from '../playbook/types';
import { routePoints, ROUTES } from '../playbook/routes';
import { ZONES } from '../playbook/defense';
import type { PlayConfig, ControlState, SimEvent, SideData } from './types';
import type { PlayResult, Penalty } from './rules';
import type { PlayerData } from '../data/roster';
import { offenseAI, defenseAI, carrierAI, kickTeamAI, pushHist } from './ai';
import { updateBlocking, checkTackles, checkCatches, planIntercept, updateCatchPose } from './contact';

export type PassPhase = 'pre' | 'air' | 'caught' | 'run' | 'done';
const _v = new Vector3(), _w = new Vector3();

export function playerForSlot(side: SideData, slot: string, used: Set<string>): PlayerData {
  const r = side.roster; const dep = r.depth;
  const m: Record<string, [string, number]> = {
    QB: ['QB', 0], RB: ['HB', 0], FB: ['FB', 0], TE: ['TE', 0], TE2: ['TE', 1], TE3: ['TE', 2],
    WR1: ['WR', 0], WR2: ['WR', 1], WR3: ['WR', 2], WR4: ['WR', 3], WR5: ['WR', 4],
    C: ['C', 0], LG: ['LG', 0], RG: ['RG', 0], LT: ['LT', 0], RT: ['RT', 0],
    LE: ['LE', 0], RE: ['RE', 0], DT1: ['DT', 0], DT2: ['DT', 1], DT3: ['DT', 2], LOLB: ['LOLB', 0], MLB: ['MLB', 0], MLB2: ['MLB', 1], ROLB: ['ROLB', 0],
    CB1: ['CB', 0], CB2: ['CB', 1], NB: ['CB', 2], DB: ['CB', 3], DB2: ['FS', 1], FS: ['FS', 0], SS: ['SS', 0],
    K: ['K', 0], P: ['P', 0], LS: ['LS', 0], KR: ['KR', 0], PR: ['PR', 0], H: ['P', 0],
  };
  const [pos, idx] = m[slot] ?? ['WR', 0];
  const list = dep[pos] ?? [];
  // fatigue-based substitution: skip tired starters if a fresher backup exists
  const out = (id: string) => { const pl = r.players.find(p => p.id === id); return !!pl && (pl.injury.status === 'out' || pl.injury.status === 'IR'); };
  const cands = list.slice(idx).concat(list.slice(0, idx)).filter(id => !used.has(id) && !out(id));
  let pick = cands[0];
  for (const id of cands.slice(0, 2)) { if ((side.stamina.get(id) ?? 1) > 0.42) { pick = id; break; } }
  if (!pick) {
    // emergency: anyone not used
    pick = (r.players.find(p => !used.has(p.id) && !out(p.id) && p.pos !== 'K' && p.pos !== 'P') ?? r.players.find(p => !used.has(p.id))!).id;
  }
  used.add(pick);
  return r.players.find(p => p.id === pick)!;
}

/**
 * Simulates one live play with 22 independent athletes and an independent physical football.
 */
export class PlaySim {
  cfg: PlayConfig; rng: RNG;
  players: SimPlayer[] = []; off: SimPlayer[] = []; def: SimPlayer[] = [];
  ball = new Ball();
  phase: 'presnap' | 'live' | 'dead' = 'presnap';
  t = 0; tick = 0;
  pass: PassPhase = 'pre';
  events: SimEvent[] = [];
  penalties: Penalty[] = [];
  result: PlayResult | null = null;
  deadT = 0;
  qb!: SimPlayer;
  carrierAtSnap = -1;
  lineCrossed = false;
  isRun = false; handoffDone = false; readKeep: boolean | null = null;
  catchPending: { p: number; t: number } | null = null;
  ballAttach: { from: Vector3; t: number } | null = null;
  passTarget = -1; passReleaseT = -1; throwOrder: number[] = [];
  icons = new Map<number, number>(); // player idx -> button 1..5
  userIdx: [number, number] = [-1, -1];
  path: { t: number; p: Vector3; v: Vector3 }[] = [];
  pathT = -1;
  kick: { blockMap?: Map<number, number>; state: string; kicker?: number; holder?: number; returner?: number; t?: number; aim?: number; power?: number; good?: boolean | null; crossed?: boolean; touchback?: boolean; fairCatch?: boolean; landed?: boolean; muffed?: boolean } = { state: 'none' };
  maxGain = 0; firstContactT = -1; deadReason = '';
  passCatchPos = new Vector3();
  frames: { players: Float32Array; ball: Float32Array; t: number }[] = [];
  recording = true;
  traction = 1;
  constructor(cfg: PlayConfig) {
    this.cfg = cfg; this.rng = new RNG(cfg.seed);
    const w = cfg.weather.kind;
    this.traction = w === 'rain' ? 0.88 : w === 'snow' ? 0.8 : 1;
    if (cfg.kind === 'scrimmage' || cfg.kind === 'pat-two') this.setupScrimmage();
    else this.setupKick();
    this.writeViews();
  }
  get dir() { return this.cfg.dir; }
  /** lateral (offense-right positive) + depth (downfield positive) -> world */
  world(lat: number, down: number, out = new Vector3()) {
    const rs = -this.dir;
    return out.set(clamp(this.cfg.ballX + lat * rs, -FIELD.halfWidth + 0.8, FIELD.halfWidth - 0.8), 0, this.cfg.losZ + down * this.dir);
  }
  latOf(p: Vector3) { return (p.x - this.cfg.ballX) * -this.dir; }
  downOf(p: Vector3) { return (p.z - this.cfg.losZ) * this.dir; }
  ylOf(z: number) { return z * this.dir + 50; }
  addEvent(type: string, text: string, p?: SimPlayer, big = false) {
    this.events.push({ t: this.t, type, text, player: p?.idx, team: p?.team, big, pos: p ? p.pos.clone() : this.ball.pos.clone() });
  }
  private mk(data: PlayerData, team: 0 | 1, side: 'off' | 'def', slot: string, pos: Vector3) {
    const p = new SimPlayer(this.players.length, data, team, side, slot);
    p.pos.copy(pos); p.yaw = side === 'off' ? yawOf(0, this.dir) : yawOf(0, -this.dir);
    p.stamina = this.cfg.sides[team].stamina.get(data.id) ?? 1;
    p.ai.assign = side === 'off' ? { kind: 'passpro' } : { kind: 'rush' };
    this.players.push(p); (side === 'off' ? this.off : this.def).push(p);
    return p;
  }
  // ------------------------------------------------------------------ setup
  setupScrimmage() {
    const c = this.cfg; const op = c.offPlay!; const dp = c.defPlay!;
    const oT = c.offTeam, dT = (1 - oT) as 0 | 1;
    const of = offFormation(op.formation); const df = defFormation(dp.formation);
    const flip = op.flipped ? -1 : 1;
    const used = new Set<string>();
    for (const a of of.align) {
      const data = playerForSlot(c.sides[oT], a.slot, used);
      const p = this.mk(data, oT, 'off', a.slot, this.world(a.lat * flip, -a.depth));
      p.ai.assign = this.applyHot(a.slot, op.assign[a.slot]!);
      p.ai.lat0 = a.lat * flip;
      p.setMode(a.slot === 'QB' && !of.shotgun ? M.QBSTANCE : a.depth < 1.2 ? M.STANCE : M.IDLE);
      if (a.slot === 'C') p.setMode(M.SNAP);
    }
    const wildcat = of.id === 'wildcat';
    this.qb = this.off.find(p => p.slot === (wildcat ? 'RB' : 'QB'))!;
    // receivers -> button icons by read order
    const readers = this.off.filter(p => p.ai.assign.kind === 'route').sort((a, b) => (a.ai.assign.read ?? 9) - (b.ai.assign.read ?? 9));
    readers.slice(0, 5).forEach((p, i) => this.icons.set(p.idx, i + 1));
    this.isRun = op.type === 'run' || op.type === 'rpo';
    // defense
    const dUsed = new Set<string>();
    const recs = this.off.filter(p => ['WR', 'TE'].includes(p.data.pos) || (p.slot === 'RB' && Math.abs(p.ai.lat0) > 3) || (p.slot === 'QB' && wildcat));
    const right = recs.filter(p => this.latOf(p.pos) > 0.5).sort((a, b) => this.latOf(b.pos) - this.latOf(a.pos));
    const left = recs.filter(p => this.latOf(p.pos) < -0.5).sort((a, b) => this.latOf(a.pos) - this.latOf(b.pos));
    const ps = c.presnap ?? {};
    for (const a of df.align) {
      if (c.noDefense) break;
      const data = playerForSlot(c.sides[dT], a.slot, dUsed);
      let lat = a.lat, depth = a.depth;
      let assign: DefAssign = dp.assign[a.slot as DefSlot]!;
      // align corners / nickel over receivers
      const press = ps.press ?? (assign.kind === 'man' && assign.press);
      if (a.slot === 'CB1' && right[0]) { lat = this.latOf(right[0].pos) - 1; depth = press ? 1 : dp.manCushion + 0.5; }
      if (a.slot === 'CB2' && left[0]) { lat = this.latOf(left[0].pos) + 1; depth = press ? 1 : dp.manCushion + 0.5; }
      if (a.slot === 'NB') { const r2 = right.length >= left.length ? right[1] : left[1]; if (r2) { lat = this.latOf(r2.pos) - Math.sign(this.latOf(r2.pos)); depth = press ? 1.2 : 5; } }
      if (a.slot === 'DB') { const r2 = right.length >= left.length ? left[1] : right[1]; if (r2) { lat = this.latOf(r2.pos) - Math.sign(this.latOf(r2.pos)); depth = press ? 1.2 : 5; } }
      if (ps.cushion !== undefined && a.slot.startsWith('CB')) depth = ps.cushion;
      if (ps.dlShift && ['LE', 'RE', 'DT1', 'DT2', 'DT3'].includes(a.slot)) lat += ps.dlShift;
      if (ps.showBlitz && (a.slot.includes('LB') || a.slot === 'SS') && depth > 2) depth = Math.max(1.5, depth - 3);
      if (ps.spySlot === a.slot) assign = { kind: 'spy' };
      if (ps.contain && assign.kind === 'rush' && (a.slot === 'LE' || a.slot === 'RE')) assign = { ...assign, contain: true };
      if (press !== undefined && press !== null && assign.kind === 'man') assign = { ...assign, press };
      const p = this.mk(data, dT, 'def', a.slot, this.world(lat, depth));
      p.ai.assign = assign; p.ai.lat0 = lat;
      p.setMode(depth < 1.2 ? M.STANCE : M.IDLE);
    }
    this.ball.reset();
    const center = this.off.find(p => p.slot === 'C')!;
    this.ball.pos.set(this.cfg.ballX, 0.12, this.cfg.losZ);
    this.ball.holderId = -1; this.ball.state = 'dead';
    center.ai.snapper = true;
    // motion man
    if (ps.motion) { const m = this.off.find(p => p.slot === ps.motion); if (m) m.ai.motion = { targetLat: -this.latOf(m.pos) * 0.35 }; }
    this.userIdx = [-1, -1];
    if (c.users[oT]) this.userIdx[oT] = this.qb.idx;
    if (c.users[dT] && this.def.length) {
      const pick = this.def.find(p => p.slot === 'MLB') ?? this.def.find(p => p.slot === 'FS') ?? this.def[0];
      this.userIdx[dT] = pick.idx;
    }
    this.syncUser();
  }
  applyHot(slot: string, a: OffAssign): OffAssign {
    const hot = this.cfg.presnap?.hot?.[slot];
    if (!hot) return a;
    if (hot === 'block') return { kind: 'passpro' };
    return { kind: 'route', route: hot as any, side: a.side, read: a.read ?? 6 };
  }
  setupKick() {
    const c = this.cfg; const kT = c.offTeam, rT = (1 - kT) as 0 | 1;
    const used = new Set<string>(), rUsed = new Set<string>();
    const k = c.kind;
    this.ball.reset();
    if (k === 'kickoff') {
      const kicker = this.mk(playerForSlot(c.sides[kT], 'K', used), kT, 'off', 'K', this.world(0, -7));
      kicker.setMode(M.IDLE);
      const cover = ['LOLB', 'ROLB', 'MLB2', 'SS', 'FS', 'CB2', 'NB', 'DB', 'DT3', 'MLB'];
      cover.forEach((s, i) => { const lat = -22 + (i < 5 ? i : i + 1) * 4.4; const p = this.mk(playerForSlot(c.sides[kT], s, used), kT, 'off', 'COV', this.world(lat, -1)); p.ai.lane = lat; p.setMode(M.STANCE); });
      this.ball.pos.copy(this.world(0, 0)).setY(0.2);
      const ret = this.mk(playerForSlot(c.sides[rT], 'KR', rUsed), rT, 'def', 'KR', this.world(0, 63));
      const ret2 = ['WR3', 'RB', 'FB', 'TE', 'TE2', 'MLB', 'LOLB', 'ROLB', 'SS', 'CB2'];
      ret2.forEach((s, i) => {
        const row = i < 5 ? 12 : i < 8 ? 24 : 40; const n = i < 5 ? i : i < 8 ? i - 5 : i - 8; const cnt = i < 5 ? 5 : i < 8 ? 3 : 2;
        const lat = (n - (cnt - 1) / 2) * (row === 12 ? 9 : 10);
        const p = this.mk(playerForSlot(c.sides[rT], s, rUsed), rT, 'def', 'RET', this.world(lat, row)); p.setMode(M.IDLE);
      });
      this.kick = { state: 'approach', kicker: kicker.idx, returner: ret.idx, t: 0 };
      this.qb = kicker;
      if (c.users[kT]) this.userIdx[kT] = kicker.idx;
      if (c.users[rT]) this.userIdx[rT] = ret.idx;
    } else if (k === 'punt') {
      const ls = this.mk(playerForSlot(c.sides[kT], 'LS', used), kT, 'off', 'C', this.world(0, -0.45)); ls.setMode(M.SNAP); ls.ai.assign = { kind: 'passpro' }; ls.ai.lat0 = 0;
      const punter = this.mk(playerForSlot(c.sides[kT], 'P', used), kT, 'off', 'P', this.world(0, -14)); punter.setMode(M.IDLE);
      const line: [string, number, number][] = [['LG', -1.25, 0.55], ['RG', 1.25, 0.55], ['LT', -2.5, 0.65], ['RT', 2.5, 0.65], ['TE', 3.8, 0.7], ['TE2', -3.8, 0.7], ['FB', 1.4, 5], ['WR1', -19, 0.6], ['WR2', 19, 0.6]];
      // punt unit: athletic core/special-teams players rather than the starting offensive line
      const unit: Record<string, string> = { LG: 'MLB2', RG: 'TE2', LT: 'LOLB', RT: 'ROLB', TE: 'TE', TE2: 'FB', FB: 'SS', WR1: 'CB2', WR2: 'NB' };
      for (const [s, lat, d] of line) { const p = this.mk(playerForSlot(c.sides[kT], unit[s] ?? s, used), kT, 'off', s.startsWith('WR') ? 'GUN' : s, this.world(lat, -d)); p.ai.assign = { kind: 'passpro' }; p.ai.lat0 = lat; p.setMode(M.STANCE); }
      const ret = this.mk(playerForSlot(c.sides[rT], 'PR', rUsed), rT, 'def', 'PR', this.world(0, 42));
      const rush: [DefSlot, number, number][] = [['LE', 3.6, 0.8], ['RE', -3.6, 0.8], ['DT1', 1, 0.8], ['DT2', -1.6, 0.8], ['LOLB', 5, 1.5], ['ROLB', -5, 1.5], ['MLB', 0, 4], ['CB1', 18, 1.2], ['CB2', -18, 1.2], ['NB', 0, 12]];
      for (const [s, lat, d] of rush) { const p = this.mk(playerForSlot(c.sides[rT], s, rUsed), rT, 'def', s.startsWith('CB') ? 'JAM' : 'PRUSH', this.world(lat, d)); p.ai.lat0 = lat; p.setMode(d < 1.2 ? M.STANCE : M.IDLE); }
      this.ball.pos.copy(this.world(0, 0)).setY(0.12);
      this.kick = { state: 'snap', kicker: punter.idx, returner: ret.idx, t: 0 };
      this.qb = punter;
      if (c.users[kT]) this.userIdx[kT] = punter.idx;
      if (c.users[rT]) this.userIdx[rT] = ret.idx;
    } else {
      // field goal / PAT
      const ls = this.mk(playerForSlot(c.sides[kT], 'LS', used), kT, 'off', 'C', this.world(0, -0.45)); ls.setMode(M.SNAP); ls.ai.assign = { kind: 'passpro' }; ls.ai.lat0 = 0;
      const holder = this.mk(playerForSlot(c.sides[kT], 'H', used), kT, 'off', 'H', this.world(0, -7)); holder.setMode(M.HOLD);
      const kicker = this.mk(playerForSlot(c.sides[kT], 'K', used), kT, 'off', 'K', this.world(-1.4, -8.9)); kicker.setMode(M.IDLE);
      const line: [string, number, number][] = [['LG', -1.25, 0.55], ['RG', 1.25, 0.55], ['LT', -2.5, 0.65], ['RT', 2.5, 0.65], ['TE', 3.8, 0.7], ['TE2', -3.8, 0.7], ['RB', 4.8, 1.5], ['FB', -4.8, 1.5]];
      for (const [s, lat, d] of line) { const p = this.mk(playerForSlot(c.sides[kT], s, used), kT, 'off', s, this.world(lat, -d)); p.ai.assign = { kind: 'passpro' }; p.ai.lat0 = lat; p.setMode(M.STANCE); }
      const rush: [DefSlot, number, number][] = [['LE', 3.4, 0.8], ['RE', -3.4, 0.8], ['DT1', 0.7, 0.8], ['DT2', -0.7, 0.8], ['DT3', 2, 0.8], ['LOLB', 5, 0.8], ['ROLB', -5, 0.8], ['MLB', -2, 0.8], ['MLB2', 1.5, 5], ['CB1', 10, 5], ['CB2', -10, 5]];
      for (const [s, lat, d] of rush) { const p = this.mk(playerForSlot(c.sides[rT], s, rUsed), rT, 'def', 'FGRUSH', this.world(lat, d)); p.ai.lat0 = lat; p.setMode(M.STANCE); }
      this.ball.pos.copy(this.world(0, 0)).setY(0.12);
      this.kick = { state: 'snap', kicker: kicker.idx, holder: holder.idx, t: 0 };
      this.qb = holder;
      if (c.users[kT]) this.userIdx[kT] = kicker.idx;
      if (c.users[rT]) this.userIdx[rT] = this.def[0]?.idx ?? -1;
    }
    this.syncUser();
  }
  syncUser() { for (const p of this.players) p.userControlled = p.idx === this.userIdx[0] || p.idx === this.userIdx[1]; }
  holder(): SimPlayer | null { return this.ball.state === 'held' && this.ball.holderId >= 0 ? this.players[this.ball.holderId] : null; }
  teamPlayers(team: number) { return this.players.filter(p => p.team === team); }
  opponents(p: SimPlayer) { return p.side === 'off' ? this.def : this.off; }
  active(p: SimPlayer) { return !p.ai.inactive; }

  // ------------------------------------------------------------------ snap
  snap() {
    if (this.phase !== 'presnap') return;
    this.phase = 'live'; this.t = 0;
    // pre-snap penalties (discipline = awareness ratings)
    if (this.cfg.kind === 'scrimmage') {
      const oline = this.off.filter(p => ['LT', 'LG', 'C', 'RG', 'RT'].includes(p.slot));
      const disc = oline.reduce((s, p) => s + p.attrs.bka, 0) / Math.max(1, oline.length);
      if (this.rng.chance(0.006 + (80 - disc) * 0.0004)) { this.flag({ name: 'False Start', on: 'off', yards: 5, preSnap: true }); this.endPlay('False start'); return; }
      const dl = this.def.filter(p => p.ai.assign?.kind === 'rush');
      const dd = dl.reduce((s, p) => s + p.attrs.prc, 0) / Math.max(1, dl.length);
      if (this.rng.chance(0.005 + (75 - dd) * 0.0003)) { this.flag({ name: 'Offside', on: 'def', yards: 5, preSnap: true }); this.endPlay('Offside'); return; }
    }
    for (const p of this.players) {
      p.ai.origin = p.pos.clone();
      if (p.mode === M.STANCE || p.mode === M.IDLE || p.mode === M.QBSTANCE || p.mode === M.SNAP) p.setMode(M.RUN);
      p.ai.motion = undefined;
    }
    if (this.cfg.kind === 'scrimmage' || this.cfg.kind === 'pat-two') {
      // routes become world waypoints from the receivers' actual position at the snap
      for (const p of this.off) {
        const a = p.ai.assign as OffAssign;
        if (a.kind === 'route' && a.route) {
          const lat = this.latOf(p.pos);
          const out = Math.abs(lat) > 2.2 ? Math.sign(lat) : (a.side ?? 1);
          p.ai.route = routePoints(a.route, a.depth).map(([o, d]) => this.world(lat + o * out, this.downOf(p.pos) + d));
          p.ai.routeIdx = 0; p.ai.routeName = a.route; p.ai.sit = !!ROUTES[a.route].sit;
          if (a.route === 'checkflat') p.ai.checkT = 1.1;
        }
      }
      // man assignments + protection count
      this.assignMan();
      this.assignProtection();
      // ball to QB: under center = exchange, shotgun = physical snap
      const center = this.off.find(p => p.slot === 'C')!;
      center.setMode(M.BLOCK);
      const q = this.qb;
      if (this.downOf(q.pos) < -2) {
        const from = this.ball.pos.clone().setY(0.35);
        const target = q.chest(); target.y -= 0.1;
        const v = solveLaunch(from, target, 0.42, { x: 0, z: 0 }, BALL.dragSpiral);
        this.ball.launch(from, v, { quality: 0.8, thrower: center.idx, target: q.idx, team: center.team });
        this.ball.isForwardPass = false;
        this.ball.targetId = q.idx; q.ai.snapCatch = true;
      } else {
        this.giveBall(q, false);
      }
    } else {
      this.startKickPlay();
    }
  }
  assignMan() {
    const recs = this.off.filter(p => (p.ai.assign as OffAssign)?.kind === 'route' || (p.slot === 'RB' && (p.ai.assign as OffAssign)?.kind === 'passpro'));
    const men = this.def.filter(p => (p.ai.assign as DefAssign)?.kind === 'man');
    const pri = (p: SimPlayer) => (p.slot.startsWith('CB') ? 0 : p.slot === 'NB' || p.slot === 'DB' ? 1 : p.slot === 'SS' || p.slot === 'FS' || p.slot === 'DB2' ? 2 : 3);
    men.sort((a, b) => pri(a) - pri(b));
    const taken = new Set<number>();
    for (const d of men) {
      let best: SimPlayer | null = null, bs = 1e9;
      for (const r of recs) {
        if (taken.has(r.idx)) continue;
        const type = r.data.pos === 'WR' ? 0 : r.data.pos === 'TE' ? 1 : 2;
        const pref = pri(d) <= 1 ? [0, 6, 10][type] : pri(d) === 2 ? [5, 0, 3][type] : [12, 2, 0][type];
        const s = Math.abs(this.latOf(r.pos) - this.latOf(d.pos)) + pref + Math.abs(this.downOf(r.pos)) * 0.2;
        if (s < bs) { bs = s; best = r; }
      }
      if (best) { taken.add(best.idx); d.ai.man = best.idx; }
      else d.ai.assign = (d.slot.includes('LB') || d.slot === 'SS') ? { kind: 'rush', gap: this.rng.range(-2, 2) } : { kind: 'zone', zone: 'hookM' };
    }
  }
  /**
   * Pass protection "count": blockers and rushers are both ordered left-to-right and matched with
   * an order-preserving minimum-cost assignment, so every rusher has a man when the numbers allow.
   * Surplus blockers help (double team); surplus rushers are the QB's "hot" problem.
   */
  assignProtection() {
    const blockers = this.off.filter(p => (p.ai.assign as OffAssign)?.kind === 'passpro' && p !== this.qb).sort((a, b) => this.latOf(a.pos) - this.latOf(b.pos));
    const rushers = this.def.filter(d => !d.isDown && ((d.ai.assign as DefAssign)?.kind === 'rush' || (this.t > 0 && this.downOf(d.pos) < 2.5 && d.vel.dot(_v.set(0, 0, -this.dir)) > 1.5))).sort((a, b) => this.latOf(a.pos) - this.latOf(b.pos));
    const n = blockers.length, m = rushers.length;
    for (const b of blockers) b.ai.protTarget = undefined;
    if (!n || !m) return;
    const slide = this.cfg.presnap?.slide ?? 0;
    const cost = (i: number, j: number) => Math.abs(this.latOf(blockers[i].pos) + slide - this.latOf(rushers[j].pos)) + (blockers[i].data.pos === 'HB' || blockers[i].data.pos === 'FB' ? 1.5 : 0);
    // dp[i][j] = min cost matching first i blockers with first j rushers (each used at most once)
    const INF = 1e9; const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(INF)); const ch: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    const skipR = 6; // penalty for leaving a rusher unblocked
    for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
      if (i === 0 && j === 0) { dp[0][0] = 0; continue; }
      let best = INF, c = 0;
      if (i > 0 && dp[i - 1][j] + 0 < best) { best = dp[i - 1][j]; c = 1; } // blocker unmatched (helps)
      if (j > 0 && dp[i][j - 1] + skipR < best) { best = dp[i][j - 1] + skipR; c = 2; } // rusher unmatched
      if (i > 0 && j > 0 && dp[i - 1][j - 1] + cost(i - 1, j - 1) < best) { best = dp[i - 1][j - 1] + cost(i - 1, j - 1); c = 3; }
      dp[i][j] = best; ch[i][j] = c;
    }
    let i = n, j = m;
    while (i > 0 || j > 0) { const c = ch[i][j]; if (c === 3) { blockers[i - 1].ai.protTarget = rushers[j - 1].idx; i--; j--; } else if (c === 1) i--; else j--; }
  }
  giveBall(p: SimPlayer, attach = true) {
    const b = this.ball;
    if (attach) this.ballAttach = { from: b.pos.clone(), t: 0 };
    b.state = 'held'; b.holderId = p.idx; b.vel.set(0, 0, 0); b.lastTouchTeam = p.team;
    p.carrySide = 1;
  }
  flag(p: Penalty) { this.penalties.push(p); this.addEvent('flag', `FLAG: ${p.name}`); }

  // ------------------------------------------------------------------ main step
  step(dt: number, controls: [ControlState | null, ControlState | null]) {
    if (this.phase === 'dead') { this.deadT += dt; this.deadStep(dt); this.record(); return; }
    if (this.phase === 'presnap') { this.presnapStep(dt, controls); this.writeViews(); return; }
    this.t += dt; this.tick++;
    // ---- decisions
    for (const p of this.players) {
      if (p.ai.inactive) continue;
      p.desired.set(0, 0, 0); p.sprint = true; p.faceTarget = null;
      p.handLW = Math.max(0, p.handLW - dt * 4); p.handRW = Math.max(0, p.handRW - dt * 4); p.lookW = Math.max(0, p.lookW - dt * 2);
      if (p.isDown) { this.downedStep(p, dt); continue; }
      const ctl = p.userControlled ? controls[p.team] : null;
      const userActive = !!ctl && (p.userTouched || Math.hypot(ctl.move.x, ctl.move.z) > 0.2 || ctl.pressed.size > 0);
      if (userActive) p.userTouched = true;
      if (this.kick.state !== 'none' && this.kick.state !== 'return') kickTeamAI(this, p, dt, userActive ? ctl : null);
      else if (this.holder() === p) carrierAI(this, p, dt, userActive ? ctl : null);
      else if (p.side === 'off' ? this.ball.lastTouchTeam !== this.cfg.offTeam && this.ball.lastTouchTeam >= 0 && this.pass !== 'air' : false) defenseAI(this, p, dt, userActive ? ctl : null);
      else if (p.side === 'off') offenseAI(this, p, dt, userActive ? ctl : null);
      else if (this.holder()?.team === p.team) offenseAI(this, p, dt, userActive ? ctl : null); // defense after turnover blocks
      else defenseAI(this, p, dt, userActive ? ctl : null);
      const scriptedKicker = this.kick.state !== 'none' && this.kick.state !== 'return' && this.kick.state !== 'air' && (p.idx === this.kick.kicker || p.idx === this.kick.holder);
      if (userActive && ctl && !scriptedKicker) this.userMove(p, ctl);
    }
    // ---- physics
    updateBlocking(this, dt);
    for (const p of this.players) if (!p.ai.inactive) p.locomote(dt, this.holder() === p, this.traction);
    for (const p of this.players) pushHist(p);
    this.separate();
    this.ballStep(dt);
    checkCatches(this, dt);
    checkTackles(this, dt, controls);
    updateCatchPose(this, dt);
    this.checkDead();
    this.writeViews();
    this.record();
    if (this.t > 40 && this.phase === 'live') this.endPlay('time');
    if (this.pass === 'pre' && this.tick % 20 === 0 && !this.isRun && this.cfg.kind === 'scrimmage') this.assignProtection();
  }
  userMove(p: SimPlayer, ctl: ControlState) {
    const sp = p.speedCap(this.holder() === p) / (p.sprint ? 1 : 0.8);
    const mag = Math.min(1, Math.hypot(ctl.move.x, ctl.move.z));
    p.sprint = ctl.sprint;
    const target = sp * (ctl.sprint ? 1 : 0.8) * (ctl.precision ? 0.6 : 1);
    if (mag > 0.15) p.desired.set(ctl.move.x, 0, ctl.move.z).normalize().multiplyScalar(target * mag);
    else if (p.mode !== M.THROW) p.desired.set(0, 0, 0);
    if (ctl.precision && p.side === 'def' && this.holder()) p.faceTarget = this.holder()!.pos.clone();
  }
  presnapStep(dt: number, controls: [ControlState | null, ControlState | null]) {
    this.t += dt;
    for (const p of this.players) {
      if (p.ai.motion) {
        const target = this.world(p.ai.motion.targetLat, this.downOf(p.pos));
        p.desired.subVectors(target, p.pos).setY(0); if (p.desired.length() > 4) p.desired.setLength(4);
        p.sprint = false; p.locomote(dt, false, this.traction); p.setMode(M.RUN);
        if (dist2D(p.pos, target) < 0.3) { p.ai.motion = undefined; p.vel.set(0, 0, 0); p.setMode(M.STANCE); }
      }
      // user defender can roam before the snap (encroachment is flagged)
      const ctl = p.userControlled && p.side === 'def' ? controls[p.team] : null;
      if (ctl && Math.hypot(ctl.move.x, ctl.move.z) > 0.2) {
        p.desired.set(ctl.move.x, 0, ctl.move.z).multiplyScalar(3); p.sprint = false; p.locomote(dt, false, this.traction);
        if (this.downOf(p.pos) < 0.2) { p.pos.z = this.cfg.losZ + this.dir * 0.2; }
        p.yaw = yawOf(0, -this.dir);
      }
      p.modeT += dt; p.phase = (p.phase + dt * 0.3) % 1;
    }
  }
  downedStep(p: SimPlayer, dt: number) {
    p.downT += dt;
    if (p.mode === M.FALL && p.modeT > 0.55) p.setMode(M.DOWN);
    if (p.mode === M.DOWN && p.modeT > 1.0 && this.holder() !== p && this.phase === 'live') { p.setMode(M.GETUP); }
  }
  /** soft-body separation so athletes do not interpenetrate (mass weighted) */
  separate() {
    const ps = this.players;
    for (let i = 0; i < ps.length; i++) {
      const a = ps[i]; if (a.ai.inactive || a.isDown) continue;
      for (let j = i + 1; j < ps.length; j++) {
        const b = ps[j]; if (b.ai.inactive || b.isDown) continue;
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z; const d2 = dx * dx + dz * dz;
        const r = 0.62;
        if (d2 < r * r && d2 > 1e-6) {
          const d = Math.sqrt(d2), pen = r - d; const nx = dx / d, nz = dz / d;
          const wa = b.mass / (a.mass + b.mass), wb = 1 - wa;
          a.pos.x -= nx * pen * wa; a.pos.z -= nz * pen * wa; b.pos.x += nx * pen * wb; b.pos.z += nz * pen * wb;
          // kill closing velocity
          const rv = (b.vel.x - a.vel.x) * nx + (b.vel.z - a.vel.z) * nz;
          if (rv < 0) { a.vel.x += nx * rv * wa; a.vel.z += nz * rv * wa; b.vel.x -= nx * rv * wb; b.vel.z -= nz * rv * wb; }
        }
      }
    }
  }
  /** hand / carry point the ball is constrained to while held */
  holdPoint(p: SimPlayer, out: Vector3) {
    const f = dirOfYaw(p.yaw, _v); const right = _w.set(-f.z, 0, f.x).multiplyScalar(-1);
    if (p.mode === M.THROW) {
      const a = p.act; // 0 load -> 0.72 release
      const back = a < 0.6 ? a / 0.6 : 1 - (a - 0.6) / 0.4;
      return out.copy(p.pos).addScaledVector(f, 0.25 - back * 0.45).addScaledVector(right, 0.25 + back * 0.1).setY(p.y + p.height * (0.8 + back * 0.2));
    }
    if (p === this.qb && this.pass === 'pre' && !this.handoffDone && p.mode !== M.CARRY) {
      return out.copy(p.pos).addScaledVector(f, 0.28).addScaledVector(right, 0.08).setY(p.y + p.height * 0.68);
    }
    if (p.mode === M.HOLD) return out.copy(p.pos).addScaledVector(f, 0.55).setY(0.12);
    const side = p.carrySide === 2 ? -1 : 1;
    return out.copy(p.pos).addScaledVector(f, 0.12).addScaledVector(right, 0.2 * side).setY(p.y + p.height * (p.mode === M.DIVE || p.isDown ? 0.2 : 0.6));
  }
  ballStep(dt: number) {
    const b = this.ball;
    if (b.state === 'held') {
      const h = this.players[b.holderId];
      const target = this.holdPoint(h, new Vector3());
      if (this.ballAttach) {
        this.ballAttach.t += dt; const k = clamp(this.ballAttach.t / 0.22, 0, 1);
        b.pos.lerpVectors(this.ballAttach.from, target, k * k * (3 - 2 * k));
        if (k >= 1) this.ballAttach = null;
      } else b.pos.copy(target);
      b.vel.copy(h.vel);
      // orientation: carried ball points along the carrier's facing
      b.orient.setFromAxisAngle(new Vector3(0, 1, 0), h.yaw);
      // touchdowns: ball breaking the plane
      return;
    }
    if (b.state === 'air' || b.state === 'loose') {
      const sub = 2; let ground = false;
      for (let i = 0; i < sub; i++) ground = b.step(dt / sub, this.cfg.weather.wind) || ground;
      if (ground) this.onBallGround();
      this.checkGoalPosts();
      if (Math.abs(b.pos.x) > FIELD.halfWidth || Math.abs(b.pos.z) > FIELD.endLine) this.onBallOut();
    }
  }
  onBallGround() {
    const b = this.ball;
    if (this.phase !== 'live') return;
    if (b.isForwardPass && this.pass === 'air') {
      this.addEvent('incomplete', b.touched ? 'Pass broken up — incomplete' : 'Incomplete pass');
      this.endPlay('incomplete'); return;
    }
    if (b.isKick) { this.kick.landed = true; return; }
    if (b.state === 'air') { b.state = 'loose'; if (!b.isForwardPass && b.throwerId >= 0 && this.pass === 'pre' && b.targetId === this.qb.idx) this.addEvent('fumble', 'Fumbled snap!'); }
  }
  onBallOut() {
    const b = this.ball; if (this.phase !== 'live') return;
    if (b.isForwardPass && this.pass === 'air') { this.addEvent('incomplete', 'Incomplete — out of bounds'); this.endPlay('incomplete'); return; }
    if (b.isKick && !b.touched) { this.kick.state = 'out'; this.endPlay('kick-out'); return; }
    this.endPlay('ball-out');
  }
  checkGoalPosts() {
    const b = this.ball; const k = this.kick;
    if (!b.isKick || (this.cfg.kind !== 'fg' && this.cfg.kind !== 'pat-kick') || k.crossed) return;
    const goalZ = FIELD.endLine * this.dir;
    if ((b.pos.z - goalZ) * this.dir >= 0) {
      k.crossed = true;
      const inside = Math.abs(b.pos.x) < FIELD.uprightHalf - 0.06;
      const over = b.pos.y > FIELD.crossbar;
      // upright / crossbar contact deflects the ball (doinks)
      if (Math.abs(Math.abs(b.pos.x) - FIELD.uprightHalf) < 0.12 && b.pos.y > FIELD.crossbar) {
        b.vel.x *= -0.4; b.vel.z *= -0.25; this.addEvent('doink', 'OFF THE UPRIGHT!', undefined, true);
        k.good = this.rng.chance(0.4) && over; // can still carom through
      } else k.good = inside && over;
      this.addEvent(k.good ? 'fg-good' : 'fg-miss', k.good ? 'IT\'S GOOD!' : (over ? (b.pos.x * -this.dir > 0 ? 'Wide right' : 'Wide left') : 'Short — no good'), undefined, true);
      this.endPlay('kick');
    }
  }
  // ------------------------------------------------------------------ kicks
  startKickPlay() {
    const k = this.kick;
    if (this.cfg.kind === 'punt' || this.cfg.kind === 'fg' || this.cfg.kind === 'pat-kick') {
      const ls = this.off.find(p => p.slot === 'C')!;
      const rec = this.players[this.cfg.kind === 'punt' ? k.kicker! : k.holder!];
      const from = this.ball.pos.clone().setY(0.35);
      const target = rec.chest();
      const T = this.cfg.kind === 'punt' ? 0.75 : 0.42;
      const v = solveLaunch(from, target, T, { x: 0, z: 0 }, BALL.dragSpiral);
      this.ball.launch(from, v, { quality: 0.9, thrower: ls.idx, target: rec.idx, team: ls.team });
      rec.ai.snapCatch = true; k.state = 'snapped';
      this.assignMan(); this.assignProtection();
    } else {
      k.state = 'approach';
    }
  }
  /** called by AI when the kicker strikes the ball */
  doKick(kicker: SimPlayer, ctl: ControlState | null) {
    const k = this.kick; const b = this.ball; const a = kicker.attrs; const wind = this.cfg.weather.wind;
    const kickDist = Math.abs(FIELD.endLine * this.dir - b.pos.z);
    const accNoise = (0.03 + (100 - a.kac) * 0.0018) * (1 + Math.max(0, kickDist - 45) * 0.03) * this.rng.gauss();
    const pow = clamp(ctl?.kickPower ?? 0.94, 0.2, 1.05);
    const aim = (ctl?.kickAim ?? 0);
    const from = b.pos.clone().setY(0.15);
    const f = new Vector3(0, 0, this.dir);
    let v: Vector3;
    if (this.cfg.kind === 'kickoff') {
      const speed = (23 + a.kpw * 0.085) * pow;
      const yaw = (this.cfg.onside ? 0.35 : 0) + aim * 0.3 + accNoise * 3;
      const ang = this.cfg.onside ? 0.25 : 0.73;
      v = new Vector3(Math.sin(yaw) * Math.cos(ang) * -this.dir, Math.sin(ang), Math.cos(yaw) * Math.cos(ang) * this.dir).multiplyScalar(speed);
      b.launch(from, v, { quality: 0.4, mode: 'tumble', kick: true, thrower: kicker.idx, team: kicker.team, spin: 11 });
      kicker.setMode(M.KICK); k.state = 'air';
      this.addEvent('kick', 'Kickoff', kicker);
    } else if (this.cfg.kind === 'punt') {
      const speed = (19.5 + a.kpw * 0.105) * pow;
      const ang = 0.98 + this.rng.gauss() * 0.04;
      const yaw = aim * 0.25 + accNoise * 1.1;
      from.copy(kicker.pos).addScaledVector(f, 0.6).setY(0.7);
      v = new Vector3(Math.sin(yaw) * Math.cos(ang) * -this.dir, Math.sin(ang), Math.cos(yaw) * Math.cos(ang) * this.dir).multiplyScalar(speed);
      b.launch(from, v, { quality: 0.6 + a.kac * 0.003, mode: 'spiral', kick: true, thrower: kicker.idx, team: kicker.team });
      kicker.setMode(M.PUNT); k.state = 'air';
      this.addEvent('kick', 'Punt is away', kicker);
    } else {
      // field goal: solve a trajectory that clears the bar, then apply power/aim/accuracy errors
      const dist = Math.abs(FIELD.endLine * this.dir - from.z);
      const maxSpeed = 24 + a.kpw * 0.11;
      const ang = 0.62 - clamp((dist - 20) * 0.004, 0, 0.12);
      const speed = Math.min(maxSpeed, maxSpeed * pow);
      const yaw = Math.atan2(-from.x * -this.dir, dist) + aim * 0.08 + accNoise;
      v = new Vector3(Math.sin(yaw) * Math.cos(ang) * -this.dir, Math.sin(ang), Math.cos(yaw) * Math.cos(ang) * this.dir).multiplyScalar(speed);
      // blocked kick: an unblocked rusher close to the kick line
      const blocker = this.def.find(d => !d.engaged && !d.isDown && dist2D(d.pos, from) < 1.25 && this.downOf(d.pos) > this.downOf(from));
      if (blocker && this.rng.chance(0.15 * rating01(blocker.attrs.jmp + 20))) {
        v.multiplyScalar(0.35); v.y = 2; v.x += this.rng.range(-3, 3);
        this.addEvent('block', 'BLOCKED KICK!', blocker, true);
      }
      b.launch(from, v, { quality: 0.5, mode: 'tumble', kick: true, thrower: kicker.idx, team: kicker.team, spin: 12 });
      kicker.setMode(M.KICK); k.state = 'air';
    }
  }
  // ------------------------------------------------------------------ end of play
  checkDead() {
    if (this.phase !== 'live') return;
    const h = this.holder();
    if (this.catchPending) {
      const p = this.players[this.catchPending.p];
      this.catchPending.t += 1 / 60;
      if (p.onGround || this.catchPending.t > 1.2) {
        const inb = Math.abs(p.pos.x) < FIELD.halfWidth && Math.abs(p.pos.z) < FIELD.endLine;
        if (!inb) { this.addEvent('incomplete', 'Out of bounds — incomplete'); this.endPlay('incomplete'); return; }
        this.catchPending = null;
      } else return;
    }
    if (h) {
      const yl = this.ylOf(h.pos.z);
      const offTeam = this.cfg.offTeam;
      // touchdown: ball breaks the plane
      const bz = this.ball.pos.z * this.dir;
      if (h.team === offTeam && bz >= FIELD.goal && this.kick.state === 'none') { this.addEvent('td', 'TOUCHDOWN!', h, true); h.setMode(M.CELEBRATE); this.endPlay('td'); return; }
      if (h.team !== offTeam && bz <= -FIELD.goal) { this.addEvent('td', this.kick.state === 'return' ? 'TOUCHDOWN! Returned all the way!' : 'TOUCHDOWN! Defensive score!', h, true); h.setMode(M.CELEBRATE); this.endPlay('td'); return; }
      if (h.team !== offTeam && this.kick.state === 'return' && bz >= FIELD.goal && h.ai.kneel) { this.kick.touchback = true; this.endPlay('touchback'); return; }
      if (Math.abs(h.pos.x) > FIELD.halfWidth || Math.abs(h.pos.z) > FIELD.endLine) { this.addEvent('oob', `${h.name} out of bounds`, h); this.endPlay('oob'); return; }
      if (h.mode === M.DOWN || (h.mode === M.FALL && h.modeT > 0.35)) { this.endPlay('tackle'); return; }
      if (h.ai.kneel || h.ai.fairCatch) { this.endPlay(h.ai.fairCatch ? 'fair-catch' : 'kneel'); return; }
      // QB crossing the line of scrimmage can no longer throw
      if (h === this.qb && this.downOf(h.pos) > 0) this.lineCrossed = true;
      if (h.team === offTeam) this.maxGain = Math.max(this.maxGain, yl);
      // sack: QB down behind the line handled by tackle
    }
    // loose ball recovery / dead kick
    const b = this.ball;
    if (b.state === 'loose' || (b.state === 'air' && b.isKick && this.kick.landed)) {
      if (b.isKick && this.kick.landed) {
        const inEZ = b.pos.z * this.dir > FIELD.goal;
        if (inEZ && !b.touched) { this.kick.touchback = true; this.endPlay('touchback'); return; }
        // punt: kicking team downs it once it slows or they touch it
        if (b.vel.length() < 1.2 || this.off.some(p => !p.isDown && dist2D(p.pos, b.pos) < 0.9 && b.pos.y < 0.5)) {
          if (!b.touched || this.cfg.kind === 'punt') { this.endPlay('downed'); return; }
        }
      }
      for (const p of this.players) {
        if (p.ai.inactive || p.isDown || p.engaged) continue;
        if (dist2D(p.pos, b.pos) < 0.75 && b.pos.y < 0.6) {
          const grab = 0.06 + rating01(p.attrs.cth) * 0.08 + (b.vel.length() < 2 ? 0.08 : 0);
          if (this.rng.chance(grab)) {
            this.giveBall(p); p.setMode(M.CARRY);
            const kickPlay = this.kick.state !== 'none';
            if (kickPlay) { this.kick.state = 'return'; b.isKick = false; }
            const lost = kickPlay ? p.team === this.cfg.offTeam : p.team !== this.cfg.offTeam;
            this.addEvent('recover', lost ? `${p.name} RECOVERS! Turnover!` : `${p.name} recovers the football`, p, lost);
            p.ai.recovered = true;
            if (this.cfg.kind === 'scrimmage' || this.cfg.kind === 'pat-two') {
              // after a recovery the play continues; fumble recoveries are returnable
            }
            break;
          }
        }
      }
    }
  }
  endPlay(reason: string) {
    if (this.phase === 'dead') return;
    this.phase = 'dead'; this.deadReason = reason; this.deadT = 0;
    this.addEvent('whistle', 'Whistle');
    this.result = this.composeResult(reason);
  }
  composeResult(reason: string): PlayResult {
    const c = this.cfg; const offTeam = c.offTeam; const b = this.ball;
    const h = this.holder();
    const elapsed = Math.max(1, this.t);
    const losYl = this.ylOf(c.losZ);
    const penalty = this.penalties.find(p => p.preSnap) ?? this.penalties[0];
    let spotZ = h ? b.pos.z : b.pos.z;
    if (h) { // forward progress: the ball's furthest point for the carrier's team at the moment down
      spotZ = b.pos.z;
      if (Math.abs(h.pos.x) > FIELD.halfWidth) spotZ = h.pos.z;
    }
    let endYl = this.ylOf(spotZ);
    const cop = h ? h.team !== offTeam : (reason === 'ball-out' ? b.lastTouchTeam !== offTeam && b.lastTouchTeam >= 0 : false);
    const kindMap: Record<string, PlayResult['kind']> = { scrimmage: 'scrimmage', kickoff: 'kickoff', punt: 'punt', fg: 'fg', 'pat-kick': 'pat-kick', 'pat-two': 'pat-two' };
    const kind = kindMap[c.kind];
    if (reason === 'td') endYl = h!.team === offTeam ? 100.5 : -0.5;
    const res: PlayResult = { kind, endYardLine: endYl, changeOfPossession: cop, elapsed, outOfBounds: reason === 'oob' || reason === 'ball-out' };
    if (penalty && (c.kind === 'scrimmage')) res.penalty = penalty;
    if (penalty?.preSnap) { res.elapsed = 0; res.incomplete = true; res.endYardLine = losYl; return res; }
    if (kind === 'fg' || kind === 'pat-kick') { res.kickGood = !!this.kick.good; res.endYardLine = losYl; res.changeOfPossession = false; return res; }
    if (kind === 'kickoff' || kind === 'punt') {
      if (this.kick.state === 'out') { res.changeOfPossession = true; res.endYardLine = kind === 'kickoff' ? 60 : this.ylOf(b.pos.z); res.outOfBounds = true; return res; }
      if (this.kick.touchback || reason === 'touchback') { res.touchback = true; res.changeOfPossession = true; return res; }
      if (reason === 'fair-catch') { res.fairCatch = true; res.changeOfPossession = true; res.endYardLine = endYl; return res; }
      if (reason === 'downed') { res.changeOfPossession = true; res.endYardLine = Math.min(99, endYl); return res; }
      res.changeOfPossession = h ? h.team !== offTeam : true;
      return res;
    }
    if (reason === 'incomplete') { res.incomplete = true; res.endYardLine = losYl; res.changeOfPossession = false; }
    else if (h && h.team === offTeam) {
      const gain = endYl - losYl;
      if (this.pass === 'caught' && this.passTarget >= 0) res.passYds = gain; else res.rushYds = gain;
    }
    if (penalty && penalty.spot === undefined && penalty.name === 'Pass Interference') penalty.spot = clamp(this.ylOf(this.passCatchPos.z), losYl + 1, 99);
    return res;
  }
  deadStep(dt: number) {
    for (const p of this.players) {
      if (p.ai.inactive) continue;
      p.desired.multiplyScalar(0); p.sprint = false; p.faceTarget = null;
      if (p.isDown) this.downedStep(p, dt);
      else if (p.mode === M.GETUP && p.modeT > 0.8) p.setMode(M.IDLE);
      else if (p.mode !== M.CELEBRATE && p.mode !== M.GETUP && p.mode !== M.DOWN && p.mode !== M.FALL) { if (p.vel.length() < 0.5) p.setMode(M.IDLE); }
      p.locomote(dt, false, this.traction);
    }
    const h = this.holder();
    if (h && this.deadReason === 'incomplete') { this.ball.state = 'loose'; this.ball.holderId = -1; }
    this.ballStep(dt);
    this.writeViews();
  }
  // ------------------------------------------------------------------ views & replay
  writeViews() {
    for (const p of this.players) {
      const v = p.ai.view ?? (p.ai.view = new Float32Array(STRIDE));
      v[V.x] = p.pos.x; v[V.y] = p.y; v[V.z] = p.pos.z; v[V.yaw] = p.yaw; v[V.speed] = Math.hypot(p.vel.x, p.vel.z); v[V.phase] = p.phase;
      v[V.mode] = p.mode; v[V.modeT] = p.modeT; v[V.lean] = p.lean; v[V.crouch] = p.crouch;
      v[V.hLx] = p.handL.x; v[V.hLy] = p.handL.y; v[V.hLz] = p.handL.z; v[V.hLw] = p.handLW;
      v[V.hRx] = p.handR.x; v[V.hRy] = p.handR.y; v[V.hRz] = p.handR.z; v[V.hRw] = p.handRW;
      v[V.lookX] = p.look.x; v[V.lookY] = p.look.y; v[V.lookZ] = p.look.z; v[V.lookW] = p.lookW;
      v[V.fallYaw] = p.fallYaw; v[V.carry] = this.holder() === p ? p.carrySide || 1 : 0; v[V.twist] = p.twist; v[V.act] = p.act; v[V.vx] = p.vel.x; v[V.vz] = p.vel.z;
    }
  }
  ballView(out = new Float32Array(BALL_STRIDE)) {
    const b = this.ball; out[0] = b.pos.x; out[1] = b.pos.y; out[2] = b.pos.z; out[3] = b.orient.x; out[4] = b.orient.y; out[5] = b.orient.z; out[6] = b.orient.w;
    out[7] = b.state === 'held' ? 1 : b.state === 'air' ? 2 : b.state === 'loose' ? 3 : 0;
    return out;
  }
  record() {
    if (!this.recording || this.tick % 1 !== 0) return;
    if (this.phase === 'dead' && this.deadT > 2.5) return;
    const pl = new Float32Array(this.players.length * STRIDE);
    this.players.forEach((p, i) => pl.set(p.ai.view, i * STRIDE));
    this.frames.push({ players: pl, ball: this.ballView(), t: this.t });
    if (this.frames.length > 60 * 45) this.frames.shift();
  }
  /** predicted free-flight path cache (recomputed when ball state changes) */
  ballPath() {
    if (this.pathT !== this.t) { this.ball.predictPath(this.cfg.weather.wind, 5, 1 / 60, this.path); this.pathT = this.t; }
    return this.path;
  }
  planFor(p: SimPlayer) { const pl = planIntercept(this, p, this.ballPath()); if (pl) pl.at = this.t; return pl; }
}
