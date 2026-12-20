import { Vector3 } from 'three';
import { clamp, dist2D, rating01, dirOfYaw } from '../core/math';
import { FIELD } from './constants';
import { M } from './view';
import type { SimPlayer } from './player';
import type { PlaySim } from './playsim';
import type { ControlState } from './types';

const _a = new Vector3(), _b = new Vector3(), _c = new Vector3();

// ============================================================ BLOCKING
/**
 * Engaged blocker/defender pairs are resolved as a strength contest. The pair drifts in the
 * direction of the winner; the defender accumulates "shed" progress from block-shedding /
 * pass-rush moves vs. the blocker's technique and breaks free when it reaches 1.
 */
export function engage(sim: PlaySim, blk: SimPlayer, d: SimPlayer) {
  if (blk.engaged || d.engaged || d.isDown || blk.isDown || d.immuneT > 0) return;
  blk.engaged = d; d.engaged = blk; blk.engageT = 0; d.engageT = 0; d.shed = 0; blk.setMode(M.BLOCK); d.setMode(M.BLOCK);
  d.ai.move = sim.rng.chance(rating01(d.attrs.fmv) / (rating01(d.attrs.fmv) + rating01(d.attrs.pmv) + 0.01)) ? 'finesse' : 'power';
  if (sim.firstContactT < 0) sim.firstContactT = sim.t;
}
export function release(blk: SimPlayer, d: SimPlayer, stunBlocker: number) {
  blk.engaged = null; d.engaged = null; blk.stunT = stunBlocker; d.immuneT = 0.5; blk.setMode(M.RUN); d.setMode(M.RUN);
}
export function updateBlocking(sim: PlaySim, dt: number) {
  for (const p of sim.players) if (p.immuneT > 0) p.immuneT -= dt;
  const run = sim.isRun || sim.pass === 'run' || sim.pass === 'caught' || sim.kick.state === 'return';
  for (const blk of sim.players) {
    const d = blk.engaged;
    if (!d || blk.side === d.side) continue;
    if (d.engaged !== blk) { blk.engaged = null; continue; }
    // only process from the blocker's perspective (team with/at ball)
    if (!blk.ai.isBlocker) continue;
    blk.engageT += dt; d.engageT += dt;
    const ba = blk.attrs, da = d.attrs;
    const blockSkill = run ? (ba.rbk * 0.55 + ba.str * 0.3 + ba.ibl * 0.15) : (ba.pbk * 0.5 + ba.anc * 0.2 + ba.ftw * 0.15 + ba.str * 0.15);
    const moveSkill = d.ai.move === 'finesse' ? da.fmv * 0.6 + da.acc * 0.2 + da.agi * 0.2 : da.pmv * 0.55 + da.str * 0.35 + da.bsh * 0.1;
    const shedSkill = run ? da.bsh * 0.6 + da.str * 0.25 + da.prc * 0.15 : moveSkill;
    const fat = (1 - blk.stamina) * 12 - (1 - d.stamina) * 12;
    const edge = (shedSkill - blockSkill + fat) / 100; // ~ -0.3..0.3
    // shed progress; double teams make it much harder
    const doubled = sim.players.filter(o => o !== blk && o.ai.helpOn === d.idx && dist2D(o.pos, d.pos) < 1.4).length;
    d.shed += dt * Math.max(0, 0.28 + edge * 2.2 + sim.rng.gauss() * 0.15) / (1 + doubled * 1.8);
    // pair motion: defender drives toward his goal, blocker toward his drive direction
    const goal: Vector3 = d.ai.goal ?? sim.ball.pos;
    _a.subVectors(goal, d.pos).setY(0).normalize();
    const drive: Vector3 = blk.ai.drive ?? _b.copy(_a).multiplyScalar(-1);
    const push = clamp(edge * 4.5, -2.2, 2.2);
    _c.copy(_a).multiplyScalar(Math.max(0, push) * 0.8).addScaledVector(drive, Math.max(0, -push) * 0.9 + 0.35);
    if (d.ai.move === 'finesse') _c.addScaledVector(_b.set(-_a.z, 0, _a.x), Math.sin(d.engageT * 4) * 0.6);
    blk.desired.copy(_c); d.desired.copy(_c);
    // keep them face to face at ~0.85yd
    const sep = dist2D(blk.pos, d.pos);
    _b.subVectors(d.pos, blk.pos).setY(0);
    if (sep > 0.01) { const corr = (sep - 0.85) * 0.5; _b.normalize(); blk.pos.addScaledVector(_b, corr); d.pos.addScaledVector(_b, -corr); }
    blk.faceTarget = d.pos.clone(); d.faceTarget = blk.pos.clone();
    blk.lean = 0.35; d.lean = 0.35;
    // pancake when the blocker dominates a run block
    if (run && edge < -0.18 && blk.engageT > 0.8 && sim.rng.chance(dt * 0.35 * (ba.ibl / 99))) {
      release(blk, d, 0); d.setMode(M.FALL); d.fallYaw = Math.atan2(drive.x, drive.z); d.stunT = 1.2;
      sim.addEvent('pancake', `${blk.name} pancakes ${d.name}`, blk);
      continue;
    }
    if (d.shed >= 1) {
      release(blk, d, 0.55);
      // a beaten blocker sometimes grabs: holding
      if (sim.phase === 'live' && sim.cfg.kind === 'scrimmage' && sim.rng.chance(0.07 * (1.15 - ba.bka / 100))) {
        sim.flag({ name: 'Offensive Holding', on: 'off', yards: 10 });
      }
    }
  }
}

// ============================================================ CATCHING
/** Time for a player to reach a point given current velocity, accel and top speed. */
export function timeToReach(p: SimPlayer, target: Vector3, reach = 0) {
  const dx = target.x - p.pos.x, dz = target.z - p.pos.z;
  let d = Math.hypot(dx, dz) - reach; if (d <= 0) return 0;
  const vmax = p.maxSpeed * (0.82 + 0.18 * p.stamina);
  let vt = d > 1e-3 ? (p.vel.x * dx + p.vel.z * dz) / (d + reach) : 0;
  let t = 0;
  if (vt < 0) { t += -vt / p.decel; vt = 0; }
  // lateral velocity must be cancelled too
  const sp = Math.hypot(p.vel.x, p.vel.z); const lat = Math.sqrt(Math.max(0, sp * sp - vt * vt));
  t += lat / (p.latAccel * 1.6);
  const a = p.accel; const tAcc = (vmax - vt) / a; const dAcc = vt * tAcc + 0.5 * a * tAcc * tAcc;
  if (d <= dAcc) t += (-vt + Math.sqrt(vt * vt + 2 * a * d)) / a;
  else t += tAcc + (d - dAcc) / vmax;
  return t;
}
export interface CatchPlan { t: number; point: Vector3; jump: boolean; dive: boolean; reachable: boolean; slack: number; at?: number }
/**
 * Scans the predicted ball path for the earliest point this athlete can get his catch volume to,
 * considering running, jumping (vertical reach from the Jumping rating) and diving.
 */
export function planIntercept(sim: PlaySim, p: SimPlayer, path: { t: number; p: Vector3; v: Vector3 }[]): CatchPlan | null {
  if (!path.length) return null;
  const stand = p.height * 1.3; // standing reach
  const jumpH = (p.jumpV * p.jumpV) / (2 * 10.73);
  const react = p.ai.reactT ?? 0;
  let best: CatchPlan | null = null;
  for (let i = 3; i < path.length; i += 2) {
    const s = path[i]; const y = s.p.y;
    if (y > stand + jumpH + 0.1) continue;
    const descending = s.v.y < 0 || y < 2.2;
    if (!descending) continue;
    const tNeed = timeToReach(p, s.p, 0.45) + react;
    const jump = y > stand;
    const tAvail = s.t - (jump ? 0.25 : 0);
    if (tNeed <= tAvail && y > 0.15) return { t: s.t, point: s.p.clone(), jump, dive: false, reachable: true, slack: tAvail - tNeed };
    // diving extends horizontal reach for low balls
    if (y < 1.4 && y > 0.12) {
      const tDive = timeToReach(p, s.p, 1.9) + react;
      if (tDive <= s.t && (!best || !best.reachable)) best = { t: s.t, point: s.p.clone(), jump: false, dive: true, reachable: true, slack: s.t - tDive };
    }
    if (!best || (!best.reachable && tNeed - tAvail < -best.slack)) best = { t: s.t, point: s.p.clone(), jump, dive: false, reachable: false, slack: tAvail - tNeed };
  }
  return best;
}
/** classify the catch for animation/commentary from actual contact geometry */
function catchStyle(sim: PlaySim, p: SimPlayer, ext: number, front: number, oneHand: boolean, contested: boolean) {
  const b = sim.ball.pos; const chestY = p.y + p.height * 0.72;
  if (p.mode === M.DIVE) return 'Diving catch';
  if (p.y > 0.15 && b.y > chestY + 0.4) return contested ? 'Contested high-point catch' : 'Leaping high-point catch';
  if (oneHand) return 'One-handed catch';
  if (front < -0.2) return 'Over-the-shoulder catch';
  if (b.y < p.height * 0.35) return 'Low scoop catch';
  if (Math.abs(p.pos.x) > FIELD.halfWidth - 1.3) return 'Toe-tap catch on the sideline';
  if (contested) return 'Contested catch in traffic';
  return ext < 0.5 ? 'Chest catch' : 'Hands catch';
}
export function checkCatches(sim: PlaySim, dt: number) {
  const b = sim.ball;
  if (b.state !== 'air' && b.state !== 'loose') return;
  if (b.state === 'loose' && b.pos.y < 0.5) return; // ground recoveries handled elsewhere
  // candidates sorted by distance to the ball
  const cands = sim.players.filter(p => !p.ai.inactive && !p.isDown && p.idx !== b.throwerId && (p.ai.catchCooldown ?? 0) <= sim.t);
  cands.sort((x, y) => x.pos.distanceToSquared(b.pos) - y.pos.distanceToSquared(b.pos));
  for (const p of cands.slice(0, 4)) {
    const chest = p.chest(_a);
    const toBall = _b.subVectors(b.pos, chest);
    let vScale = 1;
    if (toBall.y < 0) vScale = 1.5; // can bend down for low balls
    const reach = p.armLen + 0.17;
    const dd = Math.hypot(toBall.x, toBall.y / vScale, toBall.z);
    if (dd > reach) continue;
    // only players who are tracking the ball reach for it; others may get a body deflection
    const aware = p.ai.tracking || p.idx === b.targetId || p.ai.snapCatch || (b.isKick && p.ai.returner) || p.userControlled;
    if (!aware) {
      if (b.isForwardPass && p.team !== b.lastTouchTeam && p.ai.bodyDeflectChecked !== b.touched) { p.ai.bodyDeflectChecked = b.touched; if (sim.rng.chance(0.3)) deflect(sim, p, 0.4); }
      continue;
    }
    resolveCatch(sim, p, dd / reach, toBall.clone());
    return;
  }
}
function deflect(sim: PlaySim, p: SimPlayer, strength: number) {
  const b = sim.ball; const n = _c.subVectors(b.pos, p.chest(_a)).normalize();
  b.vel.multiplyScalar(0.25).addScaledVector(n, 2.5 * strength + 1).add(_a.set(0, 2.5 + strength * 2, 0));
  b.touched++; b.lastTouchTeam = p.team; p.ai.catchCooldown = sim.t + 0.35;
}
function resolveCatch(sim: PlaySim, p: SimPlayer, ext: number, toBall: Vector3) {
  const b = sim.ball; const a = p.attrs; const w = sim.cfg.weather.kind;
  const fwd = dirOfYaw(p.yaw, new Vector3());
  const tb = toBall.clone().setY(0); const lat = tb.clone().sub(fwd.clone().multiplyScalar(tb.dot(fwd))).length();
  const front = fwd.dot(toBall.clone().normalize());
  const oneHand = ext > 0.84 || lat > p.armLen * 0.72;
  const rel = _c.copy(b.vel).sub(_a.set(p.vel.x, p.vy, p.vel.z)).length();
  const air = p.y > 0.08; const dive = p.mode === M.DIVE;
  const isDef = b.isForwardPass ? p.team !== sim.cfg.offTeam : false;
  // contesting opponent near the catch point
  let contestPen = 0; let contester: SimPlayer | null = null;
  for (const o of sim.players) {
    if (o.team === p.team || o.ai.inactive || o.isDown) continue;
    const d = o.chest(_a).distanceTo(b.pos);
    if (d < 1.4) { const pen = (1.4 - d) / 1.4 * (6 + o.attrs.mcv * 0.07 + o.attrs.jmp * 0.05 + o.attrs.pow * 0.03); if (pen > contestPen) { contestPen = pen; contester = o; } }
  }
  let skill = a.cth;
  if (oneHand || air || dive) skill = a.cth * 0.45 + a.spc * 0.4 + a.bcl * 0.15;
  if (contestPen > 4) skill = skill * 0.5 + a.cit * 0.5;
  skill += (a.hec - 70) * (rel > 18 ? 0.3 : 0.12);
  if (b.isKick) skill = a.cth * 0.7 + 25;
  if (p.ai.snapCatch) skill = 99;
  let diff = 8 + ext * 18 + (oneHand ? 11 : 0) + Math.max(0, rel - 14) * 1.4 + (air ? 6 : 0) + (dive ? 10 : 0) + (front < -0.25 ? (p.ai.tracking ? 4 : 12) : 0) + contestPen + (1 - p.stamina) * 6;
  if (w === 'rain') diff += 7; if (w === 'snow') diff += 4;
  if (p.ai.aggressive) diff -= 3;
  if (isDef) diff += p.userControlled && p.ai.playBall ? 10 : 18;
  if (p.ai.bobbled) diff -= 10;
  if (b.isKick) diff = Math.min(diff, 18) + (b.mode === 'tumble' ? 6 : 0) + (w === 'rain' ? 5 : w === 'snow' ? 3 : 0); // fielding a kick is a set, practised catch
  if (p.ai.snapCatch) diff = 0;
  const margin = skill - diff - 38 + sim.rng.gauss() * 7;
  p.ai.catchCooldown = sim.t + 0.22;
  b.touched++;
  if (isDef) {
    if (margin > -4) {
      sim.giveBall(p); p.setMode(M.CARRY); sim.pass = 'caught';
      b.isForwardPass = false;
      sim.addEvent('int', `INTERCEPTED by ${p.name}!`, p, true);
      p.ai.statInt = true; p.ai.tracking = false;
      return;
    }
    if (margin > -30 || p.ai.playBall) { deflect(sim, p, 0.6); sim.addEvent('pd', `Pass broken up by ${p.name}`, p); p.ai.statPD = true; return; }
    return; // whiffed
  }
  if (margin > -4) {
    const style = p.ai.snapCatch ? 'snap' : catchStyle(sim, p, ext, front, oneHand, contestPen > 4);
    sim.giveBall(p); p.setMode(M.CARRY);
    p.ai.tracking = false; p.ai.bobbled = false;
    if (p.ai.snapCatch) { p.ai.snapCatch = false; p.setMode(M.RUN); b.isForwardPass = false; return; }
    if (b.isKick) { sim.kick.state = 'return'; b.isKick = false; sim.addEvent('catch', `${p.name} fields it`, p); return; }
    if (b.isForwardPass) {
      sim.pass = 'caught'; b.isForwardPass = false; sim.passCatchPos.copy(p.pos);
      if (air || Math.abs(p.pos.x) > FIELD.halfWidth - 1.5) sim.catchPending = { p: p.idx, t: 0 };
      sim.addEvent('catch', `${style} by ${p.name}`, p, style !== 'Chest catch' && style !== 'Hands catch');
      p.ai.catchStyle = style; p.ai.statRec = true;
      // jarring hit at the catch point
      if (contester && contester.pos.distanceTo(p.pos) < 0.9 && sim.rng.chance(clamp((contester.attrs.pow - a.cit) / 160 + 0.06, 0.02, 0.25))) {
        sim.ball.state = 'air'; sim.ball.holderId = -1; sim.ball.isForwardPass = true; sim.pass = 'air';
        deflect(sim, contester, 0.5); sim.catchPending = null;
        sim.addEvent('pd', `${contester.name} jars it loose!`, contester, true); contester.ai.statPD = true;
      }
    }
    return;
  }
  if (margin > -12 || p.ai.snapCatch) {
    // bobble: the ball pops off the hands and can be re-caught (by anyone)
    b.vel.set(p.vel.x * 0.9, 3.2 + sim.rng.next(), p.vel.z * 0.9).addScaledVector(fwd, 0.6);
    b.pos.y = Math.max(b.pos.y, 0.6);
    p.ai.bobbled = true; p.ai.catchCooldown = sim.t + 0.2;
    if (b.isKick) { sim.kick.muffed = true; b.isKick = false; b.state = 'loose'; sim.addEvent('muff', `${p.name} MUFFS the kick!`, p, true); return; }
    sim.addEvent('bobble', `${p.name} bobbles it...`, p);
    return;
  }
  // drop: ball caroms off the hands
  b.vel.multiplyScalar(-0.15).add(_a.set(sim.rng.range(-1.5, 1.5), 1.4, sim.rng.range(-1.5, 1.5)));
  p.ai.catchCooldown = sim.t + 1;
  if (b.isKick) { sim.kick.muffed = true; b.isKick = false; b.state = 'loose'; sim.addEvent('muff', `${p.name} drops the kick!`, p, true); return; }
  sim.addEvent('drop', `DROPPED by ${p.name}`, p, true); p.ai.statDrop = true;
}
/** Procedural upper-body layer: hands/head track the actual ball for any player expecting it. */
export function updateCatchPose(sim: PlaySim, dt: number) {
  const b = sim.ball;
  for (const p of sim.players) {
    if (p.ai.inactive) continue;
    if (b.state === 'held' && sim.holder() === p) {
      // hands on the ball (carry/throw) - renderer solves arm IK onto the ball
      const hp = b.pos;
      if (p.carrySide === 2) { p.handL.copy(hp); p.handLW = 1; } else { p.handR.copy(hp); p.handRW = 1; }
      if (p.mode === M.THROW || (p === sim.qb && sim.pass === 'pre')) { p.handL.copy(hp); p.handLW = p.mode === M.THROW ? Math.max(0, 1 - p.act * 2) : 1; }
      continue;
    }
    if ((b.state !== 'air' && b.state !== 'loose') || !(p.ai.tracking || p.ai.snapCatch || p.ai.returner || p.idx === b.targetId)) continue;
    const d = p.chest(_a).distanceTo(b.pos);
    const tta = d / Math.max(4, b.vel.length());
    if (tta > 0.75) { p.look.copy(b.pos); p.lookW = 1; continue; }
    // predict the contact point a little ahead on the real trajectory
    const ahead = Math.min(tta, 0.12);
    const target = _b.copy(b.pos).addScaledVector(b.vel, ahead);
    const side = _c.set(-b.vel.z, 0, b.vel.x).normalize().multiplyScalar(0.09);
    const w = clamp((0.75 - tta) / 0.45, 0, 1);
    // one-handed reach if the ball is far to one side
    const fwd = dirOfYaw(p.yaw, new Vector3()); const right = new Vector3(-fwd.z, 0, fwd.x).multiplyScalar(-1);
    const sideAmt = new Vector3().subVectors(target, p.pos).dot(right);
    const far = Math.abs(sideAmt) > p.armLen * 0.75;
    p.handL.copy(target).sub(side); p.handR.copy(target).add(side);
    p.handLW = far && sideAmt > 0 ? w * 0.25 : w; p.handRW = far && sideAmt < 0 ? w * 0.25 : w;
    p.look.copy(b.pos); p.lookW = 1;
    // spine bends for low balls, twists toward the ball
    p.crouch = clamp((p.height * 0.6 - target.y) / (p.height * 0.5), 0, 1) * w;
  }
}

// ============================================================ TACKLING
export function checkTackles(sim: PlaySim, dt: number, controls: [ControlState | null, ControlState | null]) {
  const h = sim.holder(); if (!h || h.isDown || sim.phase !== 'live') return;
  if (h.ai.fairCatch || h.ai.kneel) return;
  // no live tackling of the holder/punter during the snap-to-kick operation
  if (sim.kick.state !== 'none' && sim.kick.state !== 'return') return;
  for (const d of sim.players) {
    if (d.team === h.team || d.ai.inactive || d.isDown || d.engaged || d.stunT > 0.2) continue;
    const ctl = d.userControlled ? controls[d.team] : null;
    const diveBtn = !!ctl?.pressed.has('dive');
    const hitStick = !!ctl?.pressed.has('hitstick');
    const range = d.mode === M.DIVE ? 1.9 : diveBtn ? 2.3 : 1.05;
    const dd = dist2D(d.pos, h.pos);
    if (dd > range) continue;
    if (d.tackleAttempted.has(h.idx) && sim.t - (d.ai.lastTackleT ?? -9) < 0.8) continue;
    // AI dive decision: carrier about to escape
    if (!d.userControlled && dd > 1.05 && d.mode !== M.DIVE) continue;
    if (diveBtn && d.mode !== M.DIVE) {
      d.setMode(M.DIVE); _a.subVectors(h.pos, d.pos).setY(0).normalize();
      d.vel.copy(_a).multiplyScalar(Math.max(d.vel.length(), 6)); d.vy = 1.2; d.y = 0.01;
      if (dd > 1.6) continue; // resolves on contact
    }
    d.tackleAttempted.add(h.idx); d.ai.lastTackleT = sim.t;
    resolveTackle(sim, d, h, hitStick || d.ai.hitStick, d.mode === M.DIVE);
    if (h.isDown || sim.holder() !== h) return;
  }
}
function resolveTackle(sim: PlaySim, d: SimPlayer, h: SimPlayer, hitStick: boolean, dive: boolean) {
  const da = d.attrs, ha = h.attrs;
  _a.subVectors(h.pos, d.pos).setY(0).normalize(); // impact direction
  const relV = _b.subVectors(d.vel, h.vel); const closing = Math.max(0, relV.dot(_a));
  const hDir = h.vel.length() > 0.5 ? _c.copy(h.vel).normalize() : _c.set(0, 0, 0);
  const angle = hDir.dot(_a); // +1 tackler from behind, -1 head on
  const momD = d.mass * d.vel.length(), momH = h.mass * h.vel.length();
  const gang = sim.players.filter(o => o.team === d.team && o !== d && !o.isDown && !o.engaged && dist2D(o.pos, h.pos) < 1.5).length;
  // carrier moves active at the moment of contact
  const move = h.ai.moveT > sim.t ? h.ai.moveKind as string : '';
  let tk = da.tak * 0.6 + da.str * 0.15 + (hitStick ? da.pow * 0.45 : da.pow * 0.15) + (momD - momH) / 45 + closing * 1.2 + gang * 14 - (1 - d.stamina) * 10;
  let bc = ha.btk * 0.45 + ha.bal * 0.25 + ha.str * 0.1 + (1 - h.stamina) * -10;
  if (angle > 0.4) tk -= 6;          // arm tackle from behind
  if (angle < -0.5) tk += 6;         // squared up
  if (dive) tk -= 8;
  if (move === 'truck') bc += ha.trk * 0.35 + (h.mass - d.mass) / 3;
  if (move === 'stiff' && Math.abs(angle) < 0.6) bc += ha.sfa * 0.35;
  if (move === 'spin') bc += ha.spm * 0.3 - 6;
  if (move === 'juke') bc += ha.jkm * 0.35 - 4;
  if (move === 'hurdle' && dive) bc += 40;
  if (h.ai.protect) bc -= 4;
  const diffMul = sim.cfg.users[d.team] ? 1 : 0.6 + sim.cfg.difficulty * 0.15;
  const margin = (tk - bc) * diffMul + 34 + sim.rng.gauss() * 13;
  const isUserCarrier = sim.cfg.users[h.team] && h.userControlled;
  const fumbleChance = clamp(0.006 + Math.max(0, da.pow - ha.car) / 100 * 0.05 + (hitStick ? 0.045 : 0) - (h.ai.protect ? 0.03 : 0) + (sim.cfg.weather.kind === 'rain' ? 0.008 : 0), 0.002, 0.12) * (isUserCarrier ? 1 : 0.85);
  if (margin > 0) {
    // tackle made: carrier falls with residual momentum (drag-down forward progress)
    const type = gang >= 1 ? 'Gang tackle' : hitStick ? 'BIG HIT' : dive ? (angle > 0.3 ? 'Ankle tackle' : 'Diving tackle') : angle > 0.4 ? 'Drag-down from behind' : angle < -0.5 ? 'Wrap-up tackle' : Math.abs(angle) < 0.5 ? 'Shoulder tackle' : 'Open-field tackle';
    const netVel = _b.copy(h.vel).multiplyScalar(h.mass).addScaledVector(d.vel, d.mass).multiplyScalar(1 / (h.mass + d.mass));
    h.vel.copy(netVel).multiplyScalar(0.8); h.setMode(M.FALL); h.fallYaw = Math.atan2(netVel.x, netVel.z) || h.yaw; h.stunT = 2;
    d.setMode(M.TACKLE); d.vel.copy(netVel).multiplyScalar(0.8); d.fallYaw = h.fallYaw;
    d.ai.statTackle = (d.ai.statTackle ?? 0) + 1; d.ai.lastTackle = type;
    for (const o of sim.players) if (o.team === d.team && o !== d && dist2D(o.pos, h.pos) < 1.5 && !o.isDown && !o.engaged) { o.setMode(M.TACKLE); o.ai.statAssist = true; }
    const sack = h === sim.qb && sim.pass === 'pre' && sim.downOf(h.pos) < 0 && !sim.isRun;
    if (sack) { sim.addEvent('sack', `SACKED by ${d.name}!`, d, true); d.ai.statSack = true; }
    else if (sim.downOf(h.pos) < 0 && h.side === 'off' && sim.kick.state === 'none') { sim.addEvent('tfl', `${type} for a loss by ${d.name}`, d); d.ai.statTFL = true; }
    else sim.addEvent('tackle', `${type} by ${d.name}`, d, hitStick);
    if (hitStick || closing > 6) sim.addEvent('hit', 'pads', d);
    if (sim.rng.chance(fumbleChance)) fumble(sim, h, d);
    return;
  }
  // broken / missed tackle
  d.setMode(dive ? M.FALL : M.RUN); d.stunT = dive ? 1.4 : 0.6; d.fallYaw = d.yaw;
  if (!dive && margin < -20) { d.setMode(M.FALL); d.stunT = 1.2; }
  h.stunT = Math.max(h.stunT, 0.25 * (1.2 - ha.bal / 99));
  h.vel.multiplyScalar(0.75 + ha.bal / 400);
  const desc = move === 'truck' ? `${h.name} TRUCKS ${d.name}!` : move === 'juke' ? `${h.name} jukes ${d.name}!` : move === 'spin' ? `Spin move! ${h.name} escapes` : move === 'stiff' ? `Stiff-arm by ${h.name}!` : move === 'hurdle' ? `${h.name} HURDLES the defender!` : `${h.name} breaks the tackle!`;
  sim.addEvent('broken', desc, h, true); h.ai.statBroken = (h.ai.statBroken ?? 0) + 1;
  // balance check: stumble may still take him down
  if (sim.rng.chance(clamp(0.18 - ha.bal / 700, 0.02, 0.15))) { h.setMode(M.FALL); h.fallYaw = h.yaw; sim.addEvent('stumble', `${h.name} stumbles and goes down`, h); }
}
export function fumble(sim: PlaySim, h: SimPlayer, d: SimPlayer | null) {
  const b = sim.ball; if (sim.holder() !== h) return;
  b.state = 'loose'; b.holderId = -1; b.isForwardPass = false;
  const dir = d ? _a.subVectors(h.pos, d.pos).setY(0).normalize() : _a.set(0, 0, 1);
  b.vel.copy(h.vel).multiplyScalar(0.5).addScaledVector(dir, 2 + sim.rng.next() * 2).add(_b.set(sim.rng.range(-1.5, 1.5), 2.5, sim.rng.range(-1.5, 1.5)));
  b.mode = 'tumble'; b.spin = 8;
  if (d) d.ai.statFF = true;
  sim.addEvent('fumble', `FUMBLE! ${d ? `${d.name} knocks it loose` : `${h.name} loses the ball`}`, d ?? h, true);
  h.ai.statFumble = true;
}
