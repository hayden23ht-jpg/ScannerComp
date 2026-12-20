import { Vector3, Quaternion } from 'three';
import { BALL, GRAVITY } from './constants';
export type BallState = 'held' | 'air' | 'loose' | 'dead';
export interface Wind { x: number; z: number }
const _a = new Vector3(), _rel = new Vector3(), _axis = new Vector3(), _q = new Quaternion(), _up = new Vector3(0, 1, 0);
const LONG = new Vector3(0, 0, 1);
/**
 * The football is an independent physical body. It is never parented to animation: while carried
 * it is constrained to the carrier's hand/chest point; once released it integrates gravity,
 * quadratic aerodynamic drag relative to the wind, spin-stabilised orientation and ground bounces.
 */
export class Ball {
  pos = new Vector3(0, 0.15, 0);
  vel = new Vector3();
  state: BallState = 'dead';
  holderId: number = -1;
  /** 1 = tight spiral, 0 = wounded duck. Affects drag and visible wobble. */
  quality = 1;
  mode: 'spiral' | 'tumble' = 'spiral';
  spin = 0; // rad/s about long axis (spiral) or lateral axis (tumble)
  roll = 0; wobble = 0; tumbleAngle = 0;
  orient = new Quaternion();
  isForwardPass = false; isKick = false; throwerId = -1; targetId = -1; releaseZ = 0; airTime = 0; touched = 0; groundTouches = 0;
  lastTouchTeam = -1;
  reset() {
    this.vel.set(0, 0, 0); this.state = 'dead'; this.holderId = -1; this.isForwardPass = false; this.isKick = false;
    this.throwerId = -1; this.targetId = -1; this.airTime = 0; this.touched = 0; this.groundTouches = 0; this.spin = 0; this.lastTouchTeam = -1;
  }
  launch(from: Vector3, vel: Vector3, opts: { quality: number; mode?: 'spiral' | 'tumble'; forwardPass?: boolean; kick?: boolean; thrower?: number; target?: number; spin?: number; team?: number }) {
    this.pos.copy(from); this.vel.copy(vel); this.state = 'air'; this.holderId = -1;
    this.quality = opts.quality; this.mode = opts.mode ?? 'spiral'; this.isForwardPass = !!opts.forwardPass; this.isKick = !!opts.kick;
    this.throwerId = opts.thrower ?? -1; this.targetId = opts.target ?? -1; this.releaseZ = from.z; this.airTime = 0; this.touched = 0; this.groundTouches = 0;
    this.spin = opts.spin ?? (this.mode === 'spiral' ? 60 * (0.5 + 0.5 * opts.quality) : 9); this.lastTouchTeam = opts.team ?? -1;
  }
  dragK() { return this.mode === 'tumble' ? BALL.dragTumble : BALL.dragSpiral + (1 - this.quality) * (BALL.dragWobble - BALL.dragSpiral); }
  /** acceleration from gravity + drag relative to the air mass */
  static accel(vel: Vector3, wind: Wind, k: number, out: Vector3) {
    _rel.set(vel.x - wind.x, vel.y, vel.z - wind.z);
    const sp = _rel.length();
    return out.set(-k * sp * _rel.x, -GRAVITY - k * sp * _rel.y, -k * sp * _rel.z);
  }
  /** One integration step (semi-implicit Euler, sub-stepped by caller at 60-120 Hz). Returns true on ground contact. */
  step(dt: number, wind: Wind): boolean {
    if (this.state !== 'air' && this.state !== 'loose') return false;
    this.airTime += dt;
    Ball.accel(this.vel, wind, this.dragK(), _a);
    this.vel.addScaledVector(_a, dt);
    this.pos.addScaledVector(this.vel, dt);
    this.updateOrientation(dt);
    const r = 0.12;
    if (this.pos.y < r) {
      this.pos.y = r;
      if (this.vel.y < 0) {
        this.groundTouches++;
        // A prolate spheroid bounces unpredictably: the outcome depends on which part hits first.
        // We derive it deterministically from current orientation (no dice): nose hits kick sideways/up.
        const nose = Math.abs(Math.sin(this.tumbleAngle + this.wobble * 3.1 + this.roll * 0.13));
        const e = BALL.restitution * (0.45 + 0.9 * nose);
        this.vel.y = -this.vel.y * e;
        const ang = (nose - 0.5) * 1.6 * Math.sign(Math.sin(this.roll * 0.7 + this.tumbleAngle));
        const c = Math.cos(ang), s = Math.sin(ang);
        const vx = this.vel.x, vz = this.vel.z;
        const f = 1 - BALL.groundFriction * (1 - nose * 0.5);
        this.vel.x = (vx * c - vz * s) * f; this.vel.z = (vx * s + vz * c) * f;
        this.mode = 'tumble'; this.spin = Math.hypot(this.vel.x, this.vel.z) * 2.2 + 3;
        if (this.vel.y < 0.6) this.vel.y = 0;
      }
      if (this.vel.y === 0) { this.vel.x *= 1 - 2.2 * dt; this.vel.z *= 1 - 2.2 * dt; }
      return true;
    }
    return false;
  }
  updateOrientation(dt: number) {
    const sp = this.vel.length();
    if (this.mode === 'spiral' && sp > 2) {
      _axis.copy(this.vel).normalize();
      // the nose follows the trajectory (weathervaning), wobble cone shrinks with quality
      this.roll += this.spin * dt; this.wobble += dt * 6;
      const amp = (1 - this.quality) * 0.4 + 0.03;
      this.orient.setFromUnitVectors(LONG, _axis);
      _q.setFromAxisAngle(_up, Math.sin(this.wobble) * amp); this.orient.multiply(_q);
      _q.setFromAxisAngle(LONG, this.roll); this.orient.multiply(_q);
    } else {
      this.tumbleAngle += this.spin * dt; this.roll += dt * 2;
      _axis.set(this.vel.z, 0, -this.vel.x); if (_axis.lengthSq() < 1e-6) _axis.set(1, 0, 0); _axis.normalize();
      _q.setFromAxisAngle(_axis, this.tumbleAngle);
      this.orient.setFromAxisAngle(_up, Math.atan2(this.vel.x, this.vel.z)).premultiply(_q);
      if (this.pos.y <= 0.13 && sp < 0.5) { this.spin *= 0.9; }
    }
  }
  /** Predict the free-flight path (no player contact) using the same integrator. */
  predictPath(wind: Wind, maxT = 6, dt = 1 / 60, out: { t: number; p: Vector3; v: Vector3 }[] = []) {
    out.length = 0;
    const p = this.pos.clone(), v = this.vel.clone(), a = new Vector3(); const k = this.dragK();
    for (let t = 0; t <= maxT; t += dt) {
      out.push({ t, p: p.clone(), v: v.clone() });
      if (p.y <= 0.12 && t > 0) break;
      Ball.accel(v, wind, k, a); v.addScaledVector(a, dt); p.addScaledVector(v, dt);
    }
    return out;
  }
}
/** Simulate a launch velocity forward until the ball reaches `targetY` descending or the horizontal distance; returns landing point. */
export function simulateFlight(from: Vector3, vel: Vector3, wind: Wind, k: number, until: (p: Vector3, v: Vector3, t: number) => boolean, dt = 1 / 120, maxT = 8) {
  const p = from.clone(), v = vel.clone(), a = new Vector3();
  let t = 0;
  for (; t < maxT; t += dt) {
    if (until(p, v, t)) break;
    Ball.accel(v, wind, k, a); v.addScaledVector(a, dt); p.addScaledVector(v, dt);
    if (p.y < 0) break;
  }
  return { p, v, t };
}
/**
 * Solve the launch velocity that delivers the ball to `target` after `flightTime` seconds,
 * including drag and wind (shooting method on the vacuum solution).
 */
export function solveLaunch(from: Vector3, target: Vector3, flightTime: number, wind: Wind, k: number): Vector3 {
  const T = Math.max(0.15, flightTime);
  const aim = target.clone();
  const vel = new Vector3();
  for (let i = 0; i < 6; i++) {
    vel.set((aim.x - from.x) / T, (aim.y - from.y + 0.5 * GRAVITY * T * T) / T, (aim.z - from.z) / T);
    const r = simulateFlight(from, vel, wind, k, (_p, _v, t) => t >= T - 1e-6);
    aim.x += target.x - r.p.x; aim.y += target.y - r.p.y; aim.z += target.z - r.p.z;
  }
  vel.set((aim.x - from.x) / T, (aim.y - from.y + 0.5 * GRAVITY * T * T) / T, (aim.z - from.z) / T);
  return vel;
}
