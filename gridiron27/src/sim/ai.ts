import { Vector3 } from 'three';
import { clamp, dist2D, rating01, dirOfYaw, yawOf } from '../core/math';
import { FIELD, BALL } from './constants';
import { solveLaunch } from './ball';
import { M } from './view';
import { ZONES } from '../playbook/defense';
import type { OffAssign, DefAssign, ZoneName } from '../playbook/types';
import type { SimPlayer } from './player';
import type { PlaySim } from './playsim';
import type { ControlState } from './types';
import { engage, timeToReach, fumble } from './contact';

const _a = new Vector3(), _b = new Vector3(), _c = new Vector3();
const HIST = 45;
export function pushHist(p: SimPlayer) {
  const h: Vector3[] = p.ai.hist ?? (p.ai.hist = []);
  h.push(p.pos.clone()); if (h.length > HIST) h.shift();
}
/** where a player WAS `delay` seconds ago (reaction-delayed perception) */
function seenPos(p: SimPlayer, delay: number) {
  const h: Vector3[] = p.ai.hist; if (!h || !h.length) return p.pos;
  const k = Math.min(h.length - 1, Math.round(delay * 60)); return h[h.length - 1 - k];
}
function seenVel(p: SimPlayer, delay: number) {
  const h: Vector3[] = p.ai.hist; if (!h || h.length < 6) return p.vel;
  const k = Math.min(h.length - 1, Math.round(delay * 60)); const a = h[h.length - 1 - k], b = h[Math.max(0, h.length - 6 - k)];
  return _c.subVectors(a, b).multiplyScalar(60 / 5);
}
function goTo(p: SimPlayer, target: Vector3, speed = p.maxSpeed, arrive = 1.2) {
  const d = _a.subVectors(target, p.pos).setY(0); const dist = d.length();
  if (dist < 0.05) { p.desired.set(0, 0, 0); return dist; }
  const s = Math.min(speed, dist < arrive ? (dist / arrive) * speed + 0.3 : speed);
  p.desired.copy(d).multiplyScalar(s / dist);
  return dist;
}
const inField = (v: Vector3, m = 0.6) => { v.x = clamp(v.x, -FIELD.halfWidth + m, FIELD.halfWidth - m); return v; };

// ================================================================= OFFENSE
export function offenseAI(sim: PlaySim, p: SimPlayer, dt: number, ctl: ControlState | null) {
  const h = sim.holder();
  const a = (p.ai.assign ?? { kind: 'passpro' }) as OffAssign;
  if (p.ai.snapCatch) { p.faceTarget = sim.ball.pos.clone(); p.desired.set(0, 0, 0); return; }
  if (sim.ball.state === 'loose') { goTo(p, sim.ball.pos); return; }
  const carrier = h && h !== p && h.team === p.team ? h : null;
  if (carrier && (sim.kick.state === 'return' || sim.pass === 'caught' || sim.pass === 'run' || carrier.side !== p.side)) {
    if (sim.isRun && carrier.side === p.side && a.kind === 'runblock') return runBlock(sim, p, dt);
    if (sim.isRun && carrier.side === p.side && a.kind === 'lead') return leadBlock(sim, p);
    if (p === sim.qb && sim.isRun) return qbFake(sim, p);
    return blockForCarrier(sim, p, carrier);
  }
  if (sim.pass === 'air' && (a.kind === 'route' || p.idx === sim.ball.targetId)) return receiverInAir(sim, p, dt, ctl);
  switch (a.kind) {
    case 'qb': if (!h || h !== p) { p.desired.set(0, 0, 0); p.faceTarget = sim.ball.pos.clone(); } return;
    case 'passpro': return passPro(sim, p, dt);
    case 'runblock': return runBlock(sim, p, dt);
    case 'lead': return leadBlock(sim, p);
    case 'carry': return carryApproach(sim, p);
    case 'route': return routeRun(sim, p, dt);
    case 'screenblock': return blockForCarrier(sim, p, sim.qb);
  }
}
function qbFake(sim: PlaySim, p: SimPlayer) {
  const run = sim.cfg.offPlay?.run; const s = run ? -Math.sign(run.aimLat) : 1;
  goTo(p, sim.world(s * 5, -4), p.maxSpeed * 0.7); p.sprint = false;
}
function blockForCarrier(sim: PlaySim, p: SimPlayer, h: SimPlayer) {
  if (p.engaged) { p.ai.isBlocker = true; p.ai.drive = _b.subVectors(p.engaged.pos, h.pos).setY(0).normalize().clone(); return; }
  if (p.stunT > 0) return;
  let best: SimPlayer | null = null, bs = 1e9;
  for (const d of sim.opponents(p)) {
    if (d.isDown || d.engaged || d.ai.inactive) continue;
    const dh = dist2D(d.pos, h.pos); if (dh > 12) continue;
    const s = dist2D(d.pos, p.pos) + dh * 0.6;
    if (s < bs) { bs = s; best = d; }
  }
  if (!best) { goTo(p, _b.copy(h.pos).add(_c.set(0, 0, 5 * (h.side === 'off' ? sim.dir : -sim.dir))), p.maxSpeed * 0.8); return; }
  const pt = _b.copy(best.pos).lerp(h.pos, 0.25);
  goTo(p, pt, p.maxSpeed);
  if (dist2D(p.pos, best.pos) < 1.05 && sim.t - (p.ai.lastEngage ?? -9) > 0.6) { p.ai.isBlocker = true; p.ai.drive = _b.subVectors(best.pos, h.pos).setY(0).normalize().clone(); best.ai.goal = h.pos; engage(sim, p, best); p.ai.lastEngage = sim.t; }
}
function passPro(sim: PlaySim, p: SimPlayer, dt: number) {
  p.ai.isBlocker = true;
  const qb = sim.qb;
  if (p.engaged) { p.ai.drive = _b.subVectors(p.engaged.pos, qb.pos).setY(0).normalize().clone(); p.engaged.ai.goal = qb.pos; return; }
  if (p.stunT > 0) return;
  // check-release backs / TEs become receivers if nobody blitzes
  if (p.ai.checkT && sim.t > p.ai.checkT) { (p.ai.assign as OffAssign).kind = 'route'; return; }
  const slide = sim.cfg.presnap?.slide ?? 0;
  const zoneLat = (p.ai.lat0 ?? 0) + slide * 1.1;
  let best: SimPlayer | null = p.ai.protTarget !== undefined ? sim.players[p.ai.protTarget] : null;
  if (best && (best.isDown || (best.engaged && best.engaged !== p))) best = null;
  if (!best) {
    let bs = 1e9;
    for (const d of sim.def) {
      if (d.isDown || d.ai.inactive || d.engaged) continue;
      const da = d.ai.assign as DefAssign; if (!da || (da.kind !== 'rush' && sim.downOf(d.pos) > 3)) continue;
      const dl = sim.latOf(d.pos);
      if (Math.abs(dl - zoneLat) > 3.2 && dist2D(d.pos, p.pos) > 2.2) continue;
      const s = Math.abs(dl - zoneLat) + dist2D(d.pos, p.pos) * 0.25;
      if (s < bs) { bs = s; best = d; }
    }
  }
  if (best && !best.engaged) {
    _b.subVectors(qb.pos, best.pos).setY(0).normalize();
    const pt = _c.copy(best.pos).addScaledVector(_b, 0.95);
    goTo(p, pt, p.maxSpeed * 0.9, 0.6); p.faceTarget = best.pos.clone(); p.setMode(M.SHUFFLE);
    if (dist2D(p.pos, best.pos) < 1.08) { best.ai.goal = qb.pos; engage(sim, p, best); }
    p.ai.helpOn = undefined;
    return;
  }
  // help: double-team the nearest engaged rusher
  let help: SimPlayer | null = null, hd = 2.8;
  for (const d of sim.def) { if (d.engaged && d.engaged !== p) { const dd = dist2D(d.pos, p.pos); if (dd < hd) { hd = dd; help = d; } } }
  if (help) { p.ai.helpOn = help.idx; goTo(p, _b.copy(help.pos).addScaledVector(_c.subVectors(qb.pos, help.pos).setY(0).normalize(), 0.9), p.maxSpeed * 0.7, 0.5); p.faceTarget = help.pos.clone(); return; }
  p.ai.helpOn = undefined;
  const set = sim.world(zoneLat, sim.downOf(p.ai.origin ?? p.pos) - 1.3);
  goTo(p, set, 3, 0.8); p.faceTarget = _b.copy(p.pos).add(_c.set(0, 0, sim.dir * 5)); p.setMode(M.SHUFFLE);
}
function runBlock(sim: PlaySim, p: SimPlayer, dt: number) {
  p.ai.isBlocker = true;
  const run = sim.cfg.offPlay?.run; const aim = run?.aimLat ?? 0; const s = Math.sign(aim) || 1;
  const h = sim.holder();
  if (p.engaged) {
    const dl = sim.latOf(p.engaged.pos);
    const away = dl > aim ? 1 : -1; // push defenders away from the aiming point
    p.ai.drive = sim.world(0, 1).sub(sim.world(0, 0)).add(_c.set(away * -sim.dir * 0.8, 0, 0)).normalize().clone();
    p.engaged.ai.goal = h ? h.pos : sim.world(aim, -2);
    return;
  }
  if (p.stunT > 0) return;
  const lat0 = p.ai.lat0 ?? 0;
  const scheme = run?.scheme;
  // pulling linemen
  const backside = (p.slot === 'LG' && s > 0) || (p.slot === 'RG' && s < 0);
  const backT = (p.slot === 'LT' && s > 0) || (p.slot === 'RT' && s < 0);
  if (!p.ai.pullDone && ((backside && (scheme === 'power' || scheme === 'counter' || scheme === 'trap')) || (backT && scheme === 'counter'))) {
    const hole = sim.world(aim - s * 0.6, sim.t < 0.6 ? -1.2 : 0.8);
    goTo(p, hole, p.maxSpeed);
    if (dist2D(p.pos, hole) < 1.2 || sim.t > 1.4) p.ai.pullDone = true;
    return;
  }
  const isWR = p.data.pos === 'WR';
  const anchor = isWR ? p.pos : sim.world(lat0 + s * 0.8, 1.2);
  let best: SimPlayer | null = null, bs = 1e9;
  for (const d of sim.def) {
    if (d.isDown || d.ai.inactive) continue;
    const ddn = sim.downOf(d.pos); if (ddn < -2 || ddn > (isWR ? 12 : 7)) continue;
    const isLB = ddn > 2.5;
    const sc = dist2D(d.pos, anchor) + (isLB && sim.t < 0.6 && !isWR ? 2.5 : 0) + (d.engaged ? 5 : 0);
    if (sc < bs) { bs = sc; best = d; }
  }
  if (!best || bs > (isWR ? 12 : 6)) { goTo(p, sim.world(lat0 + s * 1.5, 5), p.maxSpeed * 0.8); return; }
  goTo(p, _b.copy(best.pos).lerp(h ? h.pos : sim.world(aim, 0), 0.15), p.maxSpeed);
  if (dist2D(p.pos, best.pos) < 1.05) { best.ai.goal = h ? h.pos : sim.world(aim, -2); engage(sim, p, best); }
}
function leadBlock(sim: PlaySim, p: SimPlayer) {
  const aim = sim.cfg.offPlay?.run?.aimLat ?? 0;
  if (p.engaged) return runBlock(sim, p, 0);
  const hole = sim.world(aim * 0.9, 1.2);
  if (sim.downOf(p.pos) < 0.2) { goTo(p, hole); return; }
  let best: SimPlayer | null = null, bd = 4;
  for (const d of sim.def) { if (d.isDown || d.engaged) continue; const dd = dist2D(d.pos, hole); if (dd < bd) { bd = dd; best = d; } }
  if (best) { goTo(p, best.pos); p.ai.isBlocker = true; if (dist2D(p.pos, best.pos) < 1.05) { best.ai.goal = sim.holder()?.pos ?? hole; engage(sim, p, best); } }
  else goTo(p, sim.world(aim, 5));
}
/** RB path to the mesh point before the handoff */
function carryApproach(sim: PlaySim, p: SimPlayer) {
  const run = sim.cfg.offPlay?.run; if (!run) return;
  const aim = run.aimLat; const qb = sim.qb;
  if (run.scheme === 'toss' || run.scheme === 'sweep') { goTo(p, sim.world(aim * 0.7, sim.downOf(p.ai.origin) - 0.5)); p.ai.tracking = true; return; }
  if (run.scheme === 'counter' && sim.t < 0.3) { goTo(p, sim.world(-aim * 0.6, sim.downOf(p.ai.origin)), 3); return; }
  if (run.scheme === 'draw' && sim.t < 0.7) { p.desired.set(0, 0, 0); p.faceTarget = qb.pos.clone(); return; }
  // run straight at the hole; the QB meets the back on his path (mesh)
  const hole = sim.world(aim, 0.5);
  goTo(p, hole, p.maxSpeed * (sim.t < 0.15 ? 0.5 : 0.92), 0.05);
}
function routeRun(sim: PlaySim, p: SimPlayer, dt: number) {
  const route: Vector3[] | undefined = p.ai.route;
  if (!route) { p.ai.assign = { kind: 'passpro' }; return; }
  if (p.ai.checkT && sim.t < p.ai.checkT) { passPro(sim, p, dt); return; }
  p.ai.isBlocker = false;
  if (p.engaged) return;
  const a = p.attrs;
  let i: number = p.ai.routeIdx ?? 0;
  // QB scrambling: work back to the QB's side (scramble drill)
  if (sim.qb.ai.scramble && sim.holder() === sim.qb && (i >= route.length || sim.t > 2.5)) {
    const qbLatV = sim.qb.vel.x * -sim.dir;
    goTo(p, inField(sim.world(sim.latOf(p.pos) + Math.sign(qbLatV) * 6, Math.max(4, sim.downOf(p.pos) - 1)), 2), p.maxSpeed * 0.9);
    return;
  }
  if (i >= route.length) {
    if (p.ai.sit) { findWindow(sim, p); return; }
    // keep running in the final direction
    const last = route[route.length - 1], prev = route[route.length - 2] ?? p.ai.origin;
    _b.subVectors(last, prev).setY(0).normalize();
    p.desired.copy(_b).multiplyScalar(p.maxSpeed);
    if (Math.abs(p.pos.x) > FIELD.halfWidth - 1.5) { p.desired.x = 0; p.desired.z = Math.sign(p.desired.z || sim.dir) * p.maxSpeed; }
    return;
  }
  const tgt = route[i];
  const dist = dist2D(p.pos, tgt);
  // route running ratings: sharper cuts keep more speed
  const down = sim.downOf(tgt);
  const rr = down < 8 ? a.srr : down < 16 ? a.mrr : a.drr;
  const keep = 0.35 + 0.55 * Math.pow(rating01(rr), 1.4);
  let speed = p.maxSpeed;
  const next = route[i + 1];
  if (next) {
    const d1 = _b.subVectors(tgt, i > 0 ? route[i - 1] : p.ai.origin).setY(0).normalize();
    const d2 = _c.subVectors(next, tgt).setY(0).normalize();
    const turn = 1 - d1.dot(d2);
    if (turn > 0.35) { const sp = Math.hypot(p.vel.x, p.vel.z); const brake = (sp * sp) / (2 * p.decel) * (1 - keep); if (dist < brake + 0.4) speed = p.maxSpeed * keep; }
  } else if (p.ai.sit) speed = Math.min(speed, dist * 3 + 0.5);
  goTo(p, tgt, speed, next ? 0.01 : 0.8);
  if (dist < (next ? 0.55 : 0.35)) { p.ai.routeIdx = i + 1; if (i + 1 >= route.length && p.ai.sit) { p.vel.multiplyScalar(0.5); } }
}
/** settle in a zone window away from the nearest defender, facing the QB */
function findWindow(sim: PlaySim, p: SimPlayer) {
  p.faceTarget = sim.qb.pos.clone();
  if (sim.t - (p.ai.winT ?? 0) > 0.5) {
    p.ai.winT = sim.t;
    let near: SimPlayer | null = null, nd = 4;
    for (const d of sim.def) { const dd = dist2D(d.pos, p.pos); if (dd < nd) { nd = dd; near = d; } }
    if (near) { const away = Math.sign(sim.latOf(p.pos) - sim.latOf(near.pos)) || 1; p.ai.window = inField(sim.world(sim.latOf(p.pos) + away * 2.2, sim.downOf(p.pos)), 1.5); }
  }
  if (p.ai.window) goTo(p, p.ai.window, 3.5, 0.6); else p.desired.set(0, 0, 0);
}
/** Receivers (and the QB's teammates) adjusting to the ball in flight */
function receiverInAir(sim: PlaySim, p: SimPlayer, dt: number, ctl: ControlState | null) {
  const b = sim.ball;
  const land = sim.ballPath(); const end = land[land.length - 1]?.p ?? b.pos;
  const isTarget = p.idx === b.targetId;
  if (!isTarget && dist2D(p.pos, end) > 7) { routeRun(sim, p, dt); return; }
  trackBall(sim, p, dt, ctl);
}
/** Shared ball-tracking behaviour (receivers, defenders playing the ball, returners). */
export function trackBall(sim: PlaySim, p: SimPlayer, dt: number, ctl: ControlState | null) {
  const b = sim.ball;
  p.ai.tracking = true;
  if (sim.tick % 3 === 0 || !p.ai.plan) p.ai.plan = sim.planFor(p);
  const plan = p.ai.plan; if (!plan) return;
  const tRem = Math.max(0.05, plan.t - (sim.t - (plan.at ?? sim.t)));
  const dist = dist2D(p.pos, plan.point);
  const target = inField(_b.copy(plan.point), 0.35);
  if (!ctl) {
    const need = dist / Math.max(0.12, tRem);
    goTo(p, target, Math.min(p.maxSpeed, need * 1.15 + 0.8), 0.3);
  }
  p.look.copy(b.pos); p.lookW = 1;
  const ballDist = p.chest(_c).distanceTo(b.pos); const tta = ballDist / Math.max(3, b.vel.length());
  const playBall = ctl?.pressed.has('playball') || ctl?.pressed.has('catch');
  if (playBall) p.ai.aggressive = true;
  // jump at the right moment to meet the ball at its height
  if (p.onGround && p.mode !== M.DIVE && (plan.jump || playBall) && tta < 0.42 && dist < 1.4 && b.pos.y > p.height * 1.1) {
    const needH = clamp(b.pos.y + b.vel.y * tta - 0.5 * 10.73 * tta * tta - p.height * 1.25, 0.1, 2);
    p.vy = Math.min(p.jumpV, Math.sqrt(2 * 10.73 * needH) + 0.3); p.y = 0.001; p.setMode(M.JUMP);
  }
  // layout dive for low balls just out of reach
  if (p.onGround && plan.dive && dist > 1.1 && dist < 2.6 && tta < 0.38 && p.mode !== M.DIVE) {
    _a.subVectors(target, p.pos).setY(0).normalize();
    p.vel.copy(_a).multiplyScalar(Math.max(p.vel.length(), 6.5)); p.vy = 1.6; p.y = 0.001; p.setMode(M.DIVE);
  }
}

// ================================================================= QUARTERBACK
export function qbAI(sim: PlaySim, p: SimPlayer, dt: number, ctl: ControlState | null) {
  const op = sim.cfg.offPlay; if (!op) return;
  const run = op.run;
  if (p.mode === M.THROW) return throwMotion(sim, p, dt);
  // ----- run plays (and play-action fakes)
  if ((op.type === 'run' || op.type === 'rpo' || op.type === 'playaction') && !sim.handoffDone && run) {
    const rb = sim.off.find(x => x.slot === run.carrier)!;
    if (rb === p) { sim.handoffDone = true; sim.pass = 'run'; p.ai.runPhase = 'hole'; p.ai.scramble = true; return; }
    if (run.carrier === 'QB') { // designed QB runs
      if (run.scheme === 'qb-draw' && sim.t < 0.8) { goTo(p, sim.world(sim.latOf(p.ai.origin), sim.downOf(p.ai.origin) - 1.5), 3); return; }
      sim.handoffDone = true; p.ai.scramble = true; sim.pass = 'run'; sim.isRun = true; return;
    }
    if (op.type === 'rpo' && sim.t > 0.35 && p.ai.rpo === undefined) {
      // count the box: defenders within 4 yd of the ball inside 7 yd depth vs blockers
      const box = sim.def.filter(d => Math.abs(sim.latOf(d.pos)) < 5 && sim.downOf(d.pos) < 7).length;
      const blockers = sim.off.filter(o => (o.ai.assign as OffAssign).kind === 'runblock').length;
      p.ai.rpo = box > blockers ? 'throw' : 'give';
      if (p.ai.rpo === 'throw') { sim.isRun = false; sim.handoffDone = true; const tgt = sim.off.find(o => (o.ai.assign as OffAssign).kind === 'route'); if (tgt) startThrow(sim, p, tgt, 'bullet'); return; }
    }
    if (run.scheme === 'toss' || run.scheme === 'sweep') {
      p.faceTarget = rb.pos.clone();
      if (sim.t > 0.28) { pitch(sim, p, rb); }
      return;
    }
    // mesh: QB under center opens to the play side
    if (!offFormationShotgun(sim)) goTo(p, sim.world(run.aimLat * 0.5 - Math.sign(run.aimLat || 1) * 0.75, -3.0), 5.5, 0.3);
    else p.desired.set(0, 0, 0);
    p.faceTarget = rb.pos.clone();
    if (dist2D(p.pos, rb.pos) < 1.35 && sim.t > 0.25) {
      if (run.qbKeep && p.ai.read === undefined) {
        // zone read: unblocked backside end crashing on the back => keep
        const side = -Math.sign(run.aimLat || 1);
        const end = sim.def.filter(d => !d.engaged && Math.sign(sim.latOf(d.pos)) === side && sim.downOf(d.pos) < 3).sort((x, y) => Math.abs(sim.latOf(x.pos)) - Math.abs(sim.latOf(y.pos)))[0];
        const crash = end ? (end.vel.x * -sim.dir) * -side > 1.2 || Math.abs(sim.latOf(end.pos)) < 3.2 : false;
        p.ai.read = crash ? 'keep' : 'give';
        if (p.ai.read === 'keep') { sim.handoffDone = true; p.ai.scramble = true; sim.pass = 'run'; sim.isRun = true; p.ai.keepDir = side; sim.addEvent('read', `${p.name} keeps it!`, p); return; }
      }
      if (op.type === 'playaction') { sim.handoffDone = true; p.ai.faked = sim.t; sim.addEvent('pa', 'Play-action fake', p); return; }
      // handoff: ball physically exchanged hand to belly
      sim.handoffDone = true; sim.pass = 'run'; sim.giveBall(rb); rb.setMode(M.CARRY); p.setMode(M.HANDOFF);
      rb.ai.assign = { kind: 'carry' }; rb.ai.runPhase = 'hole';
      return;
    }
    if (sim.t > 1.6) { sim.handoffDone = true; p.ai.scramble = true; sim.pass = 'run'; } // botched mesh: QB keeps
    return;
  }
  // ----- dropback passing
  const origin: Vector3 = p.ai.origin;
  const dropTo = sim.world(sim.latOf(origin) + (op.tags.includes('boot') ? -Math.sign(run?.aimLat ?? 1) * 6 : 0), sim.downOf(origin) - op.dropback);
  if (!p.ai.set) {
    if (ctl && (Math.hypot(ctl.move.x, ctl.move.z) > 0.3)) p.ai.set = true;
    const d = goTo(p, dropTo, p.maxSpeed * 0.75, 0.6);
    p.faceTarget = _b.copy(p.pos).add(_c.set(0, 0, sim.dir * 10));
    p.setMode(d > 0.5 ? M.BACKPEDAL : M.RUN);
    if (d < 0.4 || sim.t > 1.6) { p.ai.set = true; p.ai.setT = sim.t; }
  }
  // pressure awareness
  let press = 0; let threat: SimPlayer | null = null;
  for (const d of sim.def) { if (d.engaged || d.isDown) continue; const dd = dist2D(d.pos, p.pos); const pr = clamp((3 - dd) / 2.2, 0, 1); if (pr > press) { press = pr; threat = d; } }
  p.ai.pressure = press;
  // ---- user QB
  if (ctl) {
    if (ctl.pass && !sim.lineCrossed) {
      const tgt = [...sim.icons.entries()].find(([, n]) => n === ctl.pass!.n);
      if (tgt) { const r = sim.players[tgt[0]]; const hold = ctl.pass.hold; startThrow(sim, p, r, hold < 0.16 ? 'lob' : hold < 0.38 ? 'touch' : 'bullet', ctl); }
    } else if (ctl.pressed.has('throwaway') && !sim.lineCrossed) throwAway(sim, p);
    if (!ctl.sprint && !p.ai.scramble) p.faceTarget = _b.copy(p.pos).add(_c.set(0, 0, sim.dir * 10));
    if (sim.downOf(p.pos) > -0.5 || ctl.sprint) { p.ai.scramble = ctl.sprint && press > 0 ? true : p.ai.scramble; }
    return;
  }
  if (!p.ai.set) return;
  // ---- CPU pocket movement
  if (threat && press > 0.35) {
    const away = _b.subVectors(p.pos, threat.pos).setY(0).normalize();
    away.z += sim.dir * 0.6; // step up when possible
    p.desired.copy(away.normalize()).multiplyScalar(p.maxSpeed * 0.65);
    p.faceTarget = _c.copy(p.pos).add(_a.set(0, 0, sim.dir * 10));
  } else if (!p.ai.scramble) { p.desired.set(0, 0, 0); p.faceTarget = _c.copy(p.pos).add(_a.set(0, 0, sim.dir * 10)); }
  // ---- CPU reads (progression with timing scaled by awareness and difficulty)
  const diff = sim.cfg.users[p.team] ? 2 : sim.cfg.difficulty;
  const readTime = 0.75 - rating01(p.attrs.pac) * 0.25 - diff * 0.05;
  const since = sim.t - (p.ai.setT ?? sim.t);
  const order = sim.off.filter(o => (o.ai.assign as OffAssign).kind === 'route').sort((x, y) => ((x.ai.assign as OffAssign).read ?? 9) - ((y.ai.assign as OffAssign).read ?? 9));
  if (!order.length) { if (since > 2) throwAway(sim, p); return; }
  const cur = Math.min(order.length - 1, Math.floor(since / readTime));
  p.ai.readIdx = cur;
  const r = order[cur];
  p.faceTarget = r.pos.clone();
  const ev = evalTarget(sim, p, r);
  const urgency = clamp(since / 3.2, 0, 1) + press * 0.6;
  const threshold = 1.4 - urgency * 1.6 - diff * 0.1;
  if (ev.open > threshold && since > 0.15) { startThrow(sim, p, r, ev.type); return; }
  // checkdown when the progression is exhausted
  if (since > order.length * readTime + 0.4) {
    let best = r, bo = -99; for (const o of order) { const e = evalTarget(sim, p, o); if (e.open > bo) { bo = e.open; best = o; } }
    if (bo > -0.6) { startThrow(sim, p, best, evalTarget(sim, p, best).type); return; }
    // scramble if there's grass, else throw it away / take the sack
    const lane = sim.def.every(d => d.engaged || dist2D(d.pos, sim.world(sim.latOf(p.pos), 2)) > 3.5);
    if (lane && rating01(p.attrs.spd) > 0.7) { p.ai.scramble = true; sim.addEvent('scramble', `${p.name} takes off!`, p); return; }
    if (press > 0.6 && rating01(p.attrs.pac) > 0.6 && Math.abs(p.pos.x - sim.cfg.ballX) < 15) throwAway(sim, p);
  }
}
/** predicted position of a receiver after T seconds following his route */
export function predictReceiver(sim: PlaySim, r: SimPlayer, T: number, out = new Vector3()) {
  const route: Vector3[] | undefined = r.ai.route; const sp = Math.max(r.vel.length(), r.maxSpeed * 0.75);
  out.copy(r.pos);
  if (!route || (r.ai.assign as OffAssign).kind !== 'route') return out.addScaledVector(r.vel, T);
  let left = sp * T; let i = r.ai.routeIdx ?? 0; const p = out;
  while (left > 0 && i < route.length) { const seg = dist2D(p, route[i]); if (seg >= left) { _a.subVectors(route[i], p).setY(0).normalize(); p.addScaledVector(_a, left); left = 0; break; } p.copy(route[i]).setY(0); left -= seg; i++; }
  if (left > 0 && !r.ai.sit && route.length >= 2) { _a.subVectors(route[route.length - 1], route[route.length - 2]).setY(0).normalize(); p.addScaledVector(_a, left); }
  return inField(p, 0.5);
}
function passSpeeds(p: SimPlayer) { const vmax = 17 + p.attrs.thp * 0.17; return { vmax, bullet: vmax * 0.9, touch: vmax * 0.72, lob: vmax * 0.56 }; }
function evalTarget(sim: PlaySim, qb: SimPlayer, r: SimPlayer) {
  const sp = passSpeeds(qb);
  let T = 0.8, pt = new Vector3();
  for (let i = 0; i < 3; i++) { predictReceiver(sim, r, T + 0.35, pt); const d = dist2D(qb.pos, pt); const type = d < 12 ? sp.bullet : d < 25 ? sp.touch : sp.lob; T = d / type + (d > 25 ? 0.25 : 0); }
  const d = dist2D(qb.pos, pt);
  let open = 9;
  for (const df of sim.def) {
    if (df.isDown) continue;
    const reach = df.maxSpeed * (T + 0.35) * (df.engaged ? 0.2 : 0.55);
    open = Math.min(open, dist2D(df.pos, pt) - reach * 0.5 - 0.8);
    // throwing lane: underneath defenders near the line from QB to target
    const ab = _a.subVectors(pt, qb.pos).setY(0); const len = ab.length(); ab.normalize();
    const ap = _b.subVectors(df.pos, qb.pos).setY(0); const along = ap.dot(ab);
    if (along > 2 && along < len - 2 && d < 25) { const perp = ap.addScaledVector(ab, -along).length(); if (perp < 1.3 && along < len * 0.6) open -= 2.5; }
  }
  const type: 'bullet' | 'touch' | 'lob' = d < 12 ? 'bullet' : d < 25 ? 'touch' : 'lob';
  return { open, T, pt, type };
}
export function startThrow(sim: PlaySim, qb: SimPlayer, r: SimPlayer, type: 'bullet' | 'touch' | 'lob', ctl?: ControlState | null) {
  if (sim.lineCrossed || qb.mode === M.THROW) return;
  qb.setMode(M.THROW); qb.act = 0;
  // stick modifiers at the moment of the throw (high/low/lead/back-shoulder)
  let mod = { x: 0, z: 0 };
  if (ctl) mod = { x: ctl.move.x, z: ctl.move.z };
  qb.ai.throwPlan = { target: r.idx, type, mod };
  qb.ai.throwDur = 0.42 - rating01(qb.attrs.rel) * 0.17;
}
function throwMotion(sim: PlaySim, qb: SimPlayer, dt: number) {
  const plan = qb.ai.throwPlan;
  qb.act = Math.min(1, qb.act + dt / (qb.ai.throwDur ?? 0.3));
  qb.desired.multiplyScalar(0.3);
  if (plan && plan.target >= 0) qb.faceTarget = sim.players[plan.target].pos.clone();
  if (plan && qb.act >= 0.72 && sim.holder() === qb) releaseBall(sim, qb, plan);
  if (qb.act >= 1) { qb.setMode(M.RUN); qb.ai.throwPlan = null; }
}
/** Releases the ball: solve a physical trajectory to where the receiver will be, then apply accuracy error. */
function releaseBall(sim: PlaySim, qb: SimPlayer, plan: { target: number; type: 'bullet' | 'touch' | 'lob' | 'away'; mod: { x: number; z: number }; point?: Vector3 }) {
  const b = sim.ball; const a = qb.attrs; const sp = passSpeeds(qb); const wind = sim.cfg.weather.wind;
  const from = b.pos.clone();
  let point = new Vector3(); let T = 1;
  const r = plan.target >= 0 ? sim.players[plan.target] : null;
  const hs = plan.type === 'bullet' ? sp.bullet : plan.type === 'touch' ? sp.touch : sp.lob;
  if (r) {
    for (let i = 0; i < 4; i++) { predictReceiver(sim, r, T, point); const d = dist2D(from, point); T = d / hs + (plan.type === 'lob' ? 0.3 : plan.type === 'touch' ? 0.1 : 0); }
    // user stick placement: lead / back shoulder / high / low
    const m = plan.mod; const ml = Math.hypot(m.x, m.z);
    let yT = r.height * 0.72;
    if (ml > 0.3) {
      point.x += m.x * 2.0; point.z += m.z * 2.0;
      const downfield = m.z * sim.dir;
      if (downfield > 0.4) yT += 0.5; else if (downfield < -0.4) yT -= 0.55;
    }
    if (plan.type === 'lob') yT += 0.25;
    point.y = yT;
  } else { point.copy(plan.point!); T = dist2D(from, point) / sp.touch; }
  const dist = dist2D(from, point);
  const acc = dist < 12 ? a.sac : dist < 25 ? a.mac : a.dac;
  const press = qb.ai.pressure ?? 0; const moving = clamp(qb.vel.length() / 6, 0, 1);
  let sigma = (0.25 + dist * 0.012) * (1 + (99 - acc) / 40);
  sigma *= 1 + press * (1 - a.tup / 99) * 1.6;
  sigma *= 1 + moving * (1 - a.tor / 99) * 1.6;
  sigma *= 1 + (1 - qb.stamina) * 0.3;
  if (sim.cfg.weather.kind === 'rain') sigma *= 1.15; if (sim.cfg.weather.kind === 'snow') sigma *= 1.1;
  if (!r) sigma = 0.5;
  const err = new Vector3(sim.rng.gauss() * sigma, sim.rng.gauss() * sigma * 0.45, sim.rng.gauss() * sigma * 1.2);
  const aimed = point.clone().add(err);
  const k = BALL.dragSpiral;
  const v = solveLaunch(from, aimed, T, wind, k);
  const vmax = sp.vmax * (1 - press * 0.08);
  if (v.length() > vmax) v.setLength(vmax);
  const quality = clamp(0.5 + a.thp * 0.004 - press * 0.25 - (1 - qb.stamina) * 0.1 + sim.rng.gauss() * 0.05, 0.15, 1);
  b.launch(from, v, { quality, forwardPass: true, thrower: qb.idx, target: r ? r.idx : -1, team: qb.team });
  sim.pass = 'air'; sim.passTarget = r ? r.idx : -1; sim.passReleaseT = sim.t;
  if (r) { r.ai.tracking = true; r.ai.plan = null; }
  (sim as any).lastThrow = { err: Math.hypot(err.x, err.z), sigma, type: plan.type, target: r?.idx ?? -1, dist };
  sim.addEvent('throw', r ? `${qb.name} throws ${plan.type === 'bullet' ? 'a bullet' : plan.type === 'lob' ? 'a lob' : 'a touch pass'} to ${r.name}` : `${qb.name} throws it away`, qb);
  qb.ai.statAtt = true;
  // defenders react to the throw after a perception delay
  for (const d of sim.def) {
    const asg = d.ai.assign as DefAssign; const cov = asg?.kind === 'man' ? d.attrs.mcv : d.attrs.zcv;
    const facing = dirOfYaw(d.yaw, _a).dot(_b.subVectors(qb.pos, d.pos).setY(0).normalize());
    const diff = sim.cfg.users[d.team] ? 2 : sim.cfg.difficulty;
    d.ai.reactAt = sim.t + 0.12 + (99 - (cov + d.attrs.prc) / 2) * 0.006 + (facing < 0 ? 0.25 : 0) - diff * 0.03;
  }
}
function throwAway(sim: PlaySim, qb: SimPlayer) {
  const side = Math.sign(qb.pos.x) || 1;
  const pt = new Vector3(side * (FIELD.halfWidth + 4), 1.5, qb.pos.z + sim.dir * 12);
  qb.setMode(M.THROW); qb.act = 0; qb.ai.throwDur = 0.3; qb.ai.throwPlan = { target: -1, type: 'away', mod: { x: 0, z: 0 }, point: pt };
}
function pitch(sim: PlaySim, qb: SimPlayer, rb: SimPlayer) {
  const from = sim.ball.pos.clone(); const T = 0.45;
  const pt = rb.pos.clone().addScaledVector(rb.vel, T); pt.y = rb.height * 0.65;
  const v = solveLaunch(from, pt, T, sim.cfg.weather.wind, BALL.dragSpiral);
  sim.ball.launch(from, v, { quality: 0.7, thrower: qb.idx, target: rb.idx, team: qb.team });
  sim.ball.isForwardPass = false; sim.handoffDone = true; sim.pass = 'run';
  rb.ai.tracking = true; rb.ai.snapCatch = false; rb.ai.runPhase = 'hole';
  sim.addEvent('pitch', `Pitch to ${rb.name}`, qb);
}

function offFormationShotgun(sim: PlaySim) { const f = sim.cfg.offPlay?.formation ?? ''; return f.startsWith('gun') || f === 'wildcat'; }
// ================================================================= BALL CARRIER
export function carrierAI(sim: PlaySim, p: SimPlayer, dt: number, ctl: ControlState | null) {
  if (p === sim.qb && sim.pass === 'pre' && !p.ai.scramble && sim.kick.state === 'none') return qbAI(sim, p, dt, ctl);
  if (p.mode === M.CATCH || p.mode === M.HANDOFF || p.mode === M.QBSTANCE || p.mode === M.BACKPEDAL || p.mode === M.SHUFFLE) p.setMode(M.CARRY);
  if (p.mode !== M.CARRY && [M.RUN, M.IDLE, M.STANCE, M.JUMP].includes(p.mode) && p.onGround) p.setMode(M.CARRY);
  const goalDir = p.team === sim.cfg.offTeam ? sim.dir : -sim.dir;
  p.faceTarget = null;
  // ----- special moves (user buttons or AI)
  const moveActive = (p.ai.moveT ?? 0) > sim.t;
  const fwd = dirOfYaw(p.yaw, new Vector3()); const right = new Vector3(-fwd.z, 0, fwd.x).multiplyScalar(-1);
  const doMove = (kind: string, side = 0) => {
    if (moveActive || p.isDown) return;
    p.ai.moveKind = kind; p.ai.moveT = sim.t + (kind === 'spin' ? 0.5 : 0.4);
    const a = p.attrs;
    if (kind === 'juke') { p.vel.multiplyScalar(0.55 + rating01(a.jkm) * 0.3).addScaledVector(right, side * (2.5 + rating01(a.jkm) * 2.5)); p.setMode(M.JUKE); p.act = side; }
    if (kind === 'spin') { p.vel.multiplyScalar(0.7 + rating01(a.spm) * 0.2); p.setMode(M.SPIN); }
    if (kind === 'truck') { p.setMode(M.TRUCK); }
    if (kind === 'stiff') { p.setMode(M.STIFF); p.act = side || 1; }
    if (kind === 'hurdle') { p.vy = 3.4; p.y = 0.001; p.setMode(M.JUMP); }
    if (kind === 'dive') { p.vel.setLength(Math.max(p.vel.length(), 5)); p.vy = 1.4; p.y = 0.001; p.setMode(M.DIVE); p.ai.diving = true; }
  };
  if (p.mode !== M.CARRY && !moveActive && p.onGround && [M.JUKE, M.SPIN, M.TRUCK, M.STIFF, M.JUMP].includes(p.mode)) p.setMode(M.CARRY);
  if (p.mode === M.DIVE && p.onGround && p.modeT > 0.15) { p.setMode(M.FALL); p.fallYaw = p.yaw; return; }
  if (ctl) {
    const P = ctl.pressed;
    if (P.has('jukeL')) doMove('juke', -1); else if (P.has('jukeR')) doMove('juke', 1);
    else if (P.has('spin')) doMove('spin'); else if (P.has('truck')) doMove('truck');
    else if (P.has('stiff')) doMove('stiff', 1); else if (P.has('hurdle')) doMove('hurdle'); else if (P.has('dive')) doMove('dive');
    p.ai.protect = P.has('protect') || ctl.precision;
    if (P.has('slide') && p === sim.qb) { p.setMode(M.FALL); p.fallYaw = p.yaw; sim.addEvent('slide', `${p.name} slides`, p); }
    if (sim.kick.state === 'return' && P.has('kneel')) p.ai.kneel = true;
    if (P.has('pitch') && p === sim.qb && sim.pass === 'run') { /* option pitch handled by AI only */ }
    return; // movement from userMove
  }
  // ----- AI: designed run path first
  const run = sim.cfg.offPlay?.run;
  if (p.ai.runPhase === 'hole' && run && sim.kick.state === 'none') {
    const aim = p === sim.qb && p.ai.keepDir ? p.ai.keepDir * 6 : run.aimLat;
    const hole = sim.world(aim, 1);
    if (sim.downOf(p.pos) > -0.2 || sim.t > 2.6 || (run.scheme === 'inside-zone' && sim.t > 0.9)) p.ai.runPhase = 'open';
    else { goTo(p, hole, p.maxSpeed); return; }
  }
  // ----- QB scramble beyond LOS: slide to avoid a big hit
  if (p === sim.qb && sim.downOf(p.pos) > 1 && sim.cfg.kind === 'scrimmage') {
    const near = sim.def.find(d => !d.engaged && !d.isDown && dist2D(d.pos, p.pos) < 1.8);
    if (near && rating01(p.attrs.pac) > 0.5) { p.setMode(M.FALL); p.fallYaw = p.yaw; sim.addEvent('slide', `${p.name} slides`, p); return; }
  }
  // ----- vision: evaluate candidate lanes
  if (sim.t >= (p.ai.nextLook ?? 0)) {
    p.ai.nextLook = sim.t + 0.1 + (99 - p.attrs.bcv) * 0.004;
    let bestDir = new Vector3(0, 0, goalDir), bs = -1e9;
    const sp = Math.max(p.vel.length(), p.maxSpeed * 0.75);
    const opp = sim.opponents(p).filter(d => !d.isDown && !d.ai.inactive);
    const mates = sim.teamPlayers(p.team).filter(m => m !== p && !m.isDown && m.ai.isBlocker);
    for (let k = -7; k <= 7; k++) {
      const ang = k * 0.21; const dir = new Vector3(Math.sin(ang), 0, Math.cos(ang) * goalDir);
      // yards this lane yields before the first defender can meet us
      let free = 0;
      for (let L = 1; L <= 14; L++) {
        const pt = _a.copy(p.pos).addScaledVector(dir, L); const tMe = L / sp + 0.08 * Math.abs(k);
        if (Math.abs(pt.x) > FIELD.halfWidth - 0.6) break;
        let met = false;
        for (const d of opp) {
          let tD = (dist2D(d.pos, pt) - 0.9) / (d.maxSpeed * 0.95) + (d.stunT > 0 ? d.stunT : 0);
          if (d.engaged) tD += 0.6;
          // a teammate standing between the defender and the point screens him
          for (const m of mates) { if (dist2D(m.pos, d.pos) < 1.6 && dist2D(m.pos, pt) < dist2D(d.pos, pt)) { tD += 0.35; break; } }
          if (tD < tMe + 0.1) { met = true; break; }
        }
        if (met) break;
        free = L;
      }
      const fwd = dir.z * goalDir;
      const cur = p.vel.length() > 1 ? _b.copy(p.vel).normalize().dot(dir) : 1;
      let score = free * fwd + free * 0.15 + cur * 0.9 + fwd * 0.8;
      score += sim.rng.gauss() * (99 - p.attrs.bcv) * 0.03;
      if (score > bs) { bs = score; bestDir = dir; }
    }
    p.ai.lane = bestDir;
  }
  const lane: Vector3 = p.ai.lane ?? _b.set(0, 0, goalDir);
  p.desired.copy(lane).multiplyScalar(p.maxSpeed); p.sprint = true;
  // late-game: get out of bounds to stop the clock when trailing
  if (p.ai.oobPolicy && Math.abs(p.pos.x) > FIELD.halfWidth - 5) p.desired.x += Math.sign(p.pos.x) * 4;
  // ----- AI special moves against an imminent tackler
  for (const d of sim.opponents(p)) {
    if (d.isDown || d.engaged) continue;
    const dd = dist2D(d.pos, p.pos); if (dd > 2.2 || dd < 0.9) continue;
    const toD = _a.subVectors(d.pos, p.pos).setY(0).normalize(); if (toD.dot(fwd) < 0.2) continue;
    if (sim.rng.chance(dt * 5)) {
      const a = p.attrs; const side = Math.sign(toD.dot(right)) || 1;
      const opts: [string, number][] = [['juke', a.jkm], ['spin', a.spm * 0.8], ['truck', a.trk * (p.mass > 100 ? 1.1 : 0.6)], ['stiff', a.sfa * 0.9]];
      opts.sort((x, y) => y[1] - x[1]);
      if (sim.rng.chance(rating01(opts[0][1]) * 0.6)) doMove(opts[0][0], opts[0][0] === 'juke' ? -side : side);
    }
    break;
  }
}

// ================================================================= DEFENSE
export function defenseAI(sim: PlaySim, p: SimPlayer, dt: number, ctl: ControlState | null) {
  if (p.engaged) return;
  const h = sim.holder();
  const asg = (p.ai.assign ?? { kind: 'rush' }) as DefAssign;
  if (ctl?.pressed.has('hitstick')) p.ai.hitStick = true;
  const diff = sim.cfg.users[p.team] ? 2 : sim.cfg.difficulty;
  // ball in the air: break on it after reaction
  if (sim.pass === 'air' && sim.ball.isForwardPass) {
    if (sim.t < (p.ai.reactAt ?? 0)) return coverage(sim, p, asg, dt, diff);
    const end = sim.ballPath(); const land = end[end.length - 1]?.p ?? sim.ball.pos;
    if (dist2D(p.pos, land) < 14 || p.ai.tracking) {
      if (sim.tick % 3 === 0 || !p.ai.plan) p.ai.plan = sim.planFor(p);
      const plan = p.ai.plan;
      if (plan && plan.reachable) { p.ai.playBall = !!ctl?.pressed.has('playball'); trackBall(sim, p, dt, ctl); return; }
      // can't get there in time: drive on the receiver to contest / tackle
      const tgt = sim.players[sim.ball.targetId];
      if (tgt) {
        goTo(p, tgt.ai.plan?.point ?? tgt.pos);
        // pass interference: contact before the ball arrives, not playing the ball
        const tta = sim.ball.pos.distanceTo(tgt.pos) / Math.max(4, sim.ball.vel.length());
        if (!p.ai.dpiChecked && dist2D(p.pos, tgt.pos) < 0.65 && tta > 0.35 && sim.downOf(tgt.pos) > 1) {
          p.ai.dpiChecked = true;
          if (sim.rng.chance(0.25 * (1.1 - p.attrs.mcv / 110))) sim.flag({ name: 'Pass Interference', on: 'def', yards: 0, autoFirst: true });
        }
      }
      return;
    }
    return coverage(sim, p, asg, dt, diff);
  }
  // ball carrier exists (run, catch, scramble, return): rally after recognition
  if (h && h.team !== p.team) {
    const qbHolding = h === sim.qb && sim.pass === 'pre' && !h.ai.scramble && sim.downOf(h.pos) < 0;
    if (qbHolding) {
      // play action: second-level defenders bite briefly
      if (sim.cfg.offPlay?.type === 'playaction' && sim.t < 1.2 - rating01(p.attrs.prc) * 0.7 && asg.kind !== 'rush' && sim.downOf(p.pos) < 9) {
        goTo(p, sim.world(sim.latOf(p.pos), 2), p.maxSpeed * 0.6); p.faceTarget = h.pos.clone(); return;
      }
      if (asg.kind === 'rush') return passRush(sim, p, h, asg);
      if (asg.kind === 'spy') return spy(sim, p, h);
      return coverage(sim, p, asg, dt, diff);
    }
    const recognize = (p.ai.runSeen ??= sim.t + 0.15 + (99 - p.attrs.prc) * 0.008 - diff * 0.03);
    if (sim.t < recognize && asg.kind !== 'rush') return coverage(sim, p, asg, dt, diff);
    return pursue(sim, p, h, diff);
  }
  // loose ball: everyone swarms it
  if (sim.ball.state === 'loose' || (sim.ball.state === 'air' && !sim.ball.isForwardPass)) { goTo(p, sim.ball.pos); return; }
  if (asg.kind === 'rush') return passRush(sim, p, sim.qb, asg);
  if (asg.kind === 'spy') return spy(sim, p, sim.qb);
  coverage(sim, p, asg, dt, diff);
}
function passRush(sim: PlaySim, p: SimPlayer, qb: SimPlayer, asg: Extract<DefAssign, { kind: 'rush' }>) {
  p.ai.goal = qb.pos;
  if (p.stunT > 0) { p.desired.multiplyScalar(0.3); return; }
  const lat0 = p.ai.lat0 ?? 0;
  if (asg.stunt && sim.t < 0.55) { goTo(p, sim.world(lat0 + asg.stunt, 0.2)); return; }
  if (sim.downOf(p.pos) > 0.3 && sim.t < 0.5) { goTo(p, sim.world(lat0 + (asg.gap ?? 0) * 0.3, -0.5)); return; }
  let target = qb.pos.clone();
  if (asg.contain) {
    // keep outside leverage: stay wider than the QB
    const side = Math.sign(lat0) || 1;
    const qlat = sim.latOf(qb.pos);
    if ((sim.latOf(p.pos) - qlat) * side < 1.2) target = sim.world(qlat + side * 2.2, sim.downOf(qb.pos) + 0.4);
  }
  // lead the QB slightly
  target.addScaledVector(qb.vel, 0.3);
  goTo(p, target, p.maxSpeed, 0.2);
}
function spy(sim: PlaySim, p: SimPlayer, qb: SimPlayer) {
  if (qb.ai.scramble || sim.downOf(qb.pos) > -0.5) return pursue(sim, p, qb, sim.cfg.difficulty);
  goTo(p, sim.world(sim.latOf(qb.pos), 5), p.maxSpeed * 0.8, 1); p.faceTarget = qb.pos.clone();
}
/** pursuit angle: aim at the earliest point on the carrier's predicted path we can reach */
function pursue(sim: PlaySim, p: SimPlayer, h: SimPlayer, diff: number) {
  if (p.stunT > 0) { p.desired.multiplyScalar(0.3); return; }
  const lead = 0.35 + rating01(p.attrs.pur) * 0.55 + diff * 0.04;
  let aim = h.pos.clone();
  for (let k = 1; k <= 14; k++) {
    const t = k * 0.15; const pred = _a.copy(h.pos).addScaledVector(h.vel, t * lead);
    inField(pred, 0);
    if (timeToReach(p, pred, 0.8) <= t) { aim = pred.clone(); break; }
    aim = pred.clone();
  }
  goTo(p, aim, p.maxSpeed, 0.1);
  p.sprint = true;
  // dive if he's about to get away
  const dd = dist2D(p.pos, h.pos);
  if (!p.userControlled && dd > 1.15 && dd < 1.85 && p.mode !== M.DIVE && p.onGround) {
    const away = _b.subVectors(h.pos, p.pos).setY(0).normalize().dot(h.vel) > h.vel.length() * 0.5;
    if (away && h.vel.length() > p.vel.length() * 0.9 && sim.rng.chance(0.08)) {
      _a.subVectors(h.pos, p.pos).setY(0).normalize(); p.vel.copy(_a).multiplyScalar(Math.max(p.vel.length(), 6.5)); p.vy = 1.1; p.y = 0.001; p.setMode(M.DIVE);
    }
  }
  if (!p.userControlled && dd < 3 && rating01(p.attrs.pow) > 0.8 && sim.rng.chance(0.02)) p.ai.hitStick = true;
}
function coverage(sim: PlaySim, p: SimPlayer, asg: DefAssign, dt: number, diff: number) {
  if (asg.kind === 'man') return manCover(sim, p, dt, diff, !!asg.press);
  if (asg.kind === 'zone') return zoneCover(sim, p, asg.zone, !!asg.match, dt, diff);
  if (asg.kind === 'spy') return spy(sim, p, sim.qb);
  return passRush(sim, p, sim.qb, { kind: 'rush' });
}
function manCover(sim: PlaySim, p: SimPlayer, dt: number, diff: number, press: boolean) {
  const r = p.ai.matchIdx !== undefined ? sim.players[p.ai.matchIdx] : p.ai.man !== undefined ? sim.players[p.ai.man] : null;
  if (!r) { goTo(p, sim.world(p.ai.lat0 ?? 0, 10)); return; }
  if (p.stunT > 0) { p.desired.multiplyScalar(0.4); return; }
  // press jam at the line
  if (press && !p.ai.jammed && dist2D(p.pos, r.pos) < 1.4 && sim.t < 1.2) {
    p.ai.jammed = true;
    const m = (p.attrs.prs - r.attrs.rls) / 100 + sim.rng.gauss() * 0.18;
    if (m > 0.05) { r.stunT = 0.35 + m; sim.addEvent('jam', `${p.name} jams ${r.name}`, p); }
    else if (m < -0.1) { p.stunT = 0.4 - m; sim.addEvent('jam', `${r.name} beats the press`, r); }
  }
  // perception delay from man coverage + play recognition
  const delay = clamp(0.3 - rating01(p.attrs.mcv) * 0.17 - rating01(p.attrs.prc) * 0.05 - diff * 0.02, 0.04, 0.3);
  const seen = seenPos(r, delay); const sv = seenVel(r, delay);
  const rDown = sim.downOf(seen);
  const cushion = (sim.cfg.defPlay?.manCushion ?? 5) * clamp(1 - rDown / 14, 0, 1) + 0.7;
  const inside = -Math.sign(sim.latOf(seen) - sim.latOf(sim.qb.pos)) || 1; // leverage toward the QB
  const target = _b.copy(seen).addScaledVector(sv, 0.25 + rating01(p.attrs.prc) * 0.2);
  target.z += cushion * sim.dir; target.x += inside * -sim.dir * 0.55;
  inField(target);
  goTo(p, target, p.maxSpeed, 0.25);
  // backpedal while the receiver is in front, then turn and run
  const backpedal = sim.downOf(p.pos) - rDown > 1.5 && r.vel.length() < p.maxSpeed * 0.8 && sim.t < 2.2;
  if (backpedal) { p.faceTarget = sim.qb.pos.clone(); p.desired.multiplyScalar(0.72); p.setMode(M.BACKPEDAL); } else if (p.mode === M.BACKPEDAL) p.setMode(M.RUN);
}
function zoneCover(sim: PlaySim, p: SimPlayer, zone: ZoneName, match: boolean, dt: number, diff: number) {
  const z = ZONES[zone];
  // zones are relative to the ball, compressed by the boundary
  const center = inField(sim.world(z.lat * (zone.includes('flat') || zone.includes('4L') || zone.includes('4R') || zone.includes('3L') || zone.includes('3R') ? 1 : 1), z.depth), 1.5);
  if (sim.downOf(sim.world(0, 0)) + z.depth + Math.abs(sim.cfg.losZ) > 60) { /* near goal: compressed */ }
  const goalLineDepth = (FIELD.goal - sim.cfg.losZ * sim.dir);
  if (z.depth > goalLineDepth + 6) center.z = sim.cfg.losZ + sim.dir * (goalLineDepth + 3);
  // match coverage: carry the first receiver through the zone
  if (match && p.ai.matchIdx !== undefined) {
    const r = sim.players[p.ai.matchIdx];
    if (dist2D(r.pos, center) > z.r + 8) p.ai.matchIdx = undefined; else return manCover(sim, p, dt, diff, false);
  }
  // threats: receivers in or entering my zone
  let threat: SimPlayer | null = null, ts = -1e9;
  for (const o of sim.off) {
    if ((o.ai.assign as OffAssign).kind !== 'route') continue;
    const fut = _a.copy(o.pos).addScaledVector(o.vel, 0.5);
    const d = dist2D(fut, center); if (d > z.r + 2.5) continue;
    const s = (z.deep ? sim.downOf(o.pos) * 1.5 : -d) + (o.idx === sim.ball.targetId ? 5 : 0);
    if (s > ts) { ts = s; threat = o; }
  }
  if (match && threat && dist2D(threat.pos, center) < z.r) { p.ai.matchIdx = threat.idx; }
  let target: Vector3;
  if (threat) {
    const delay = clamp(0.32 - rating01(p.attrs.zcv) * 0.2 - diff * 0.02, 0.05, 0.32);
    const seen = seenPos(threat, delay);
    if (z.deep) target = _b.copy(seen).add(_c.set(0, 0, sim.dir * 3.5)); // stay over the top
    else target = _b.copy(seen).addScaledVector(_c.subVectors(sim.qb.pos, seen).setY(0).normalize(), 1.6); // undercut the window
    // don't abandon the zone entirely
    const off = _c.subVectors(target, center).setY(0); const lim = z.r * 1.35; if (off.length() > lim) target = center.clone().add(off.setLength(lim));
  } else {
    // read the QB's eyes: drift toward where he is looking
    const look = dirOfYaw(sim.qb.yaw, _c); target = center.clone().addScaledVector(look.setY(0), rating01(p.attrs.prc) * 2.5 * (z.deep ? 0.5 : 1));
  }
  inField(target, 1);
  goTo(p, target, p.maxSpeed * 0.95, 0.8);
  p.faceTarget = sim.qb.pos.clone();
  const dropping = sim.downOf(p.pos) < sim.downOf(target) - 1;
  if (dropping && (p.data.pos === 'CB' || p.data.pos === 'FS' || p.data.pos === 'SS')) p.setMode(M.BACKPEDAL);
  else if (p.mode === M.BACKPEDAL) p.setMode(M.RUN);
}

// ================================================================= SPECIAL TEAMS
export function kickTeamAI(sim: PlaySim, p: SimPlayer, dt: number, ctl: ControlState | null) {
  const k = sim.kick; const kind = sim.cfg.kind; const b = sim.ball;
  const kickingTeam = sim.cfg.offTeam;
  const isKicker = p.idx === k.kicker; const isRet = p.idx === k.returner;
  if (b.state === 'loose' && !isKicker) { goTo(p, b.pos); return; }
  // ---------------- kicker / punter / holder
  if (kind === 'kickoff' && isKicker && k.state === 'approach') {
    const d = goTo(p, b.pos, sim.t > 0.4 ? p.maxSpeed * 0.8 : 0.5, 0.05);
    if (d < 0.55) sim.doKick(p, ctl);
    return;
  }
  if ((kind === 'punt') && isKicker) {
    if (sim.holder() === p) {
      k.t = (k.t ?? 0) + dt; p.faceTarget = sim.world(sim.latOf(p.pos), 30);
      const ready = ctl ? ctl.pressed.has('kick') || k.t > 2.2 : k.t > 0.9;
      if (ready) { b.state = 'dead'; b.holderId = -1; sim.doKick(p, ctl); }
      return;
    }
    p.desired.set(0, 0, 0); return;
  }
  if ((kind === 'fg' || kind === 'pat-kick')) {
    if (p.idx === k.holder) {
      p.setMode(M.HOLD); p.desired.set(0, 0, 0);
      if (sim.holder() === p && k.state === 'snapped') { k.state = 'set'; k.t = sim.t; }
      return;
    }
    if (isKicker) {
      if (k.state === 'set') {
        const ready = ctl ? (ctl.pressed.has('kick') || sim.t - (k.t ?? 0) > 2.5) : sim.t - (k.t ?? 0) > 0.35;
        if (ready || p.ai.approach) {
          p.ai.approach = true;
          const d = goTo(p, sim.ball.pos, 6, 0.05);
          if (d < 0.6) { b.state = 'dead'; b.holderId = -1; sim.players[k.holder!].setMode(M.IDLE); sim.doKick(p, ctl); }
        } else p.faceTarget = sim.world(0, 10);
      } else if (k.state !== 'air') { p.desired.set(0, 0, 0); p.faceTarget = sim.world(0, 10); }
      return;
    }
  }
  // ---------------- returner
  if (isRet) {
    p.ai.returner = true;
    if (k.state === 'air' || (b.state === 'air' && b.isKick)) {
      const path = sim.ballPath(); const land = path[path.length - 1]?.p;
      // let punts go that will die inside the 10 / bounce in the end zone; fair catch under pressure
      if (land && kind === 'punt') {
        const landYl = FIELD.goal + land.z * -sim.dir; // yards from returner's goal line
        if (landYl < 9) { goTo(p, sim.world(sim.latOf(land), sim.downOf(land) - 6)); p.ai.tracking = false; return; }
        const cover = sim.off.reduce((m, o) => Math.min(m, dist2D(o.pos, land) - o.maxSpeed * Math.max(0, (path[path.length - 1].t - (sim.t - sim.pathT)))), 99);
        p.ai.fairCatch = cover < 3 ? true : undefined;
      }
      if (land && kind === 'kickoff') {
        const deep = (land.z * -sim.dir) - FIELD.goal; // yards deep in his own end zone
        p.ai.kneel = deep > 3 ? true : undefined;
      }
      trackBall(sim, p, dt, ctl);
      return;
    }
    goTo(p, sim.world(0, kind === 'kickoff' ? 60 : 40), 2); return;
  }
  // ---------------- snaps on punts/FGs: line blocks
  const asg = p.ai.assign as OffAssign | undefined;
  if (p.side === 'off' && asg?.kind === 'passpro' && (kind === 'fg' || kind === 'pat-kick' || (kind === 'punt' && (k.state !== 'air' || sim.t < 1.6)))) {
    if (p.slot === 'GUN' && kind === 'punt') { goTo(p, sim.world(p.ai.lat0 * 0.7, 45)); return; }
    return passPro(sim, p, dt);
  }
  // ---------------- coverage units run down under the kick
  if (p.side === 'off') {
    if (kind === 'kickoff' && k.state === 'approach') { goTo(p, sim.world(p.ai.lane ?? 0, -0.5), 3.5); return; }
    const ret = sim.players[k.returner!];
    const tgt = b.state === 'air' ? (sim.ballPath()[sim.ballPath().length - 1]?.p ?? ret.pos) : ret.pos;
    const lane = p.ai.lane ?? sim.latOf(p.pos);
    const aim = sim.world(lane * 0.5 + sim.latOf(tgt) * 0.5, sim.downOf(tgt) - 4);
    goTo(p, sim.t < 2.5 ? aim : tgt, p.maxSpeed); return;
  }
  // ---------------- return team: rushers on FG/punt, blockers on returns
  if (kind === 'fg' || kind === 'pat-kick' || (kind === 'punt' && p.slot === 'PRUSH' && k.state !== 'air')) {
    passRush(sim, p, sim.players[kind === 'punt' ? k.kicker! : k.holder!], { kind: 'rush' }); return;
  }
  // set up a wall / block the nearest coverage player
  p.ai.isBlocker = true;
  if (p.engaged) { p.ai.drive = _b.subVectors(p.engaged.pos, sim.players[k.returner!].pos).setY(0).normalize().clone(); p.engaged.ai.goal = sim.players[k.returner!].pos; return; }
  // unique blocker -> coverage-man pairing (greedy by distance), refreshed twice a second
  if (!k.blockMap || sim.tick % 30 === 0) {
    const map = new Map<number, number>(); const pairs: [number, number, number][] = [];
    const blockers = sim.def.filter(x => x.idx !== k.returner && x.ai.isBlocker !== false && !x.isDown);
    const cover = sim.off.filter(o => !o.isDown && o.idx !== k.kicker);
    for (const bl of blockers) for (const o of cover) pairs.push([dist2D(bl.pos, o.pos), bl.idx, o.idx]);
    pairs.sort((x, y) => x[0] - y[0]); const used = new Set<number>();
    for (const [, bi, oi] of pairs) { if (map.has(bi) || used.has(oi)) continue; map.set(bi, oi); used.add(oi); }
    (k as any).blockMap = map;
  }
  const ret = sim.players[k.returner!];
  const mine = (k as any).blockMap.get(p.idx) as number | undefined;
  const best = mine !== undefined ? sim.players[mine] : null;
  if (best && !best.engaged && !best.isDown) {
    // set up between the coverage man and the returner, then engage
    const setPt = _b.copy(best.pos).lerp(ret.pos, sim.t < 2.2 && kind === 'kickoff' ? 0.45 : 0.2);
    goTo(p, setPt, p.maxSpeed * (sim.t < 1.5 && kind === 'kickoff' ? 0.6 : 1));
    if (dist2D(p.pos, best.pos) < 1.05) { best.ai.goal = ret.pos; engage(sim, p, best); }
  } else goTo(p, _b.copy(ret.pos).add(_c.set(0, 0, -sim.dir * 5)), p.maxSpeed * 0.8);
}
export { fumble };
