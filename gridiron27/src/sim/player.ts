import { Vector3 } from 'three';
import type { PlayerData } from '../data/roster';
import { clamp, wrapAngle, yawOf, rating01 } from '../core/math';
import { M } from './view';

const _dv = new Vector3(), _t = new Vector3();
/**
 * A simulated athlete. Ratings are converted to physical capabilities here so that they
 * materially change gameplay: top speed, acceleration, deceleration, turning (lateral accel)
 * limits, mass, reach, vertical jump.
 */
export class SimPlayer {
  pos = new Vector3(); vel = new Vector3(); y = 0; vy = 0; yaw = 0;
  mode: M = M.STANCE; modeT = 0;
  desired = new Vector3(); sprint = false; faceTarget: Vector3 | null = null;
  maxSpeed: number; accel: number; decel: number; latAccel: number; mass: number; height: number; armLen: number; jumpV: number;
  stamina = 1; fatigue = 0;
  engaged: SimPlayer | null = null; engageT = 0; shed = 0; stunT = 0; downT = 0; immuneT = 0;
  userControlled = false; userTouched = false;
  // pose layer targets for the renderer
  handL = new Vector3(); handLW = 0; handR = new Vector3(); handRW = 0; look = new Vector3(); lookW = 0;
  lean = 0; crouch = 0; twist = 0; act = 0; fallYaw = 0; phase = 0; carrySide: 0 | 1 | 2 = 0;
  ai: Record<string, any> = {};
  tackleAttempted = new Set<number>();
  constructor(public idx: number, public data: PlayerData, public team: 0 | 1, public side: 'off' | 'def', public slot: string) {
    const a = data.attrs;
    const massKg = data.weightLb * 0.4536;
    this.mass = massKg;
    this.height = data.heightIn / 36; // yards
    this.armLen = this.height * 0.43;
    // 99 speed ~ 10.4 yd/s (21.3 mph); 50 speed ~ 7.0 yd/s
    this.maxSpeed = 3.6 + 6.8 * Math.pow(rating01(a.spd), 1.15);
    const heavy = clamp((massKg - 90) / 60, 0, 1);
    this.accel = (4.6 + 6.0 * rating01(a.acc)) * (1 - heavy * 0.22);
    this.decel = this.accel * 1.35 * (0.85 + 0.3 * rating01(a.cod));
    this.latAccel = (5.5 + 9.0 * rating01((a.agi + a.cod) / 2)) * (1 - heavy * 0.3);
    this.jumpV = Math.sqrt(2 * 10.73 * (0.25 + 0.75 * Math.pow(rating01(a.jmp), 1.6)));
  }
  get attrs() { return this.data.attrs; }
  get name() { return `${this.data.first[0]}. ${this.data.last}`; }
  get onGround() { return this.y <= 0.001 && this.vy <= 0; }
  get isDown() { return this.mode === M.DOWN || this.mode === M.FALL; }
  setMode(m: M) { if (this.mode !== m) { this.mode = m; this.modeT = 0; } }
  speedCap(carrying: boolean) {
    const fatigueMul = 0.82 + 0.18 * clamp(this.stamina * 1.3, 0, 1);
    return this.maxSpeed * fatigueMul * (this.sprint ? 1 : 0.8) * (carrying ? 0.97 : 1);
  }
  /** chest point (catch-volume centre) */
  chest(out = new Vector3()) {
    return out.set(this.pos.x + Math.sin(this.yaw) * 0.18, this.y + this.height * (this.mode === M.DIVE ? 0.25 : 0.72), this.pos.z + Math.cos(this.yaw) * 0.18);
  }
  /**
   * Momentum-based steering: separate tangential (accelerate / brake) and lateral (turning) limits so
   * that a player at full speed cannot change direction instantly; heavier players turn wider.
   */
  locomote(dt: number, carrying: boolean, traction: number) {
    if (this.stunT > 0) { this.stunT -= dt; }
    if (this.isDown || this.mode === M.TACKLE) {
      // sliding to a stop
      this.vel.multiplyScalar(Math.max(0, 1 - 3.5 * dt));
    } else {
      const cap = this.speedCap(carrying) * (this.stunT > 0 ? 0.45 : 1);
      _t.copy(this.desired); if (_t.length() > cap) _t.setLength(cap);
      _dv.subVectors(_t, this.vel);
      const sp = this.vel.length();
      if (sp > 0.3) {
        const dir = _t.copy(this.vel).multiplyScalar(1 / sp);
        const along = _dv.dot(dir);
        const lat = _dv.clone().addScaledVector(dir, -along);
        const speedFrac = clamp(sp / this.maxSpeed, 0, 1);
        const latMax = this.latAccel * traction * (1 - 0.45 * speedFrac);
        const aMax = (along > 0 ? this.accel * (1 - 0.55 * speedFrac) : this.decel) * traction;
        const a = clamp(along, -aMax * dt, aMax * dt);
        const l = lat.length(); if (l > latMax * dt) lat.multiplyScalar(latMax * dt / l);
        this.vel.addScaledVector(dir, a).add(lat);
      } else {
        const l = _dv.length(); const m = this.accel * traction * dt; if (l > m) _dv.multiplyScalar(m / l);
        this.vel.add(_dv);
      }
    }
    this.vel.y = 0;
    this.pos.addScaledVector(this.vel, dt);
    // vertical (jumps, dives)
    if (this.y > 0 || this.vy > 0) {
      this.vy -= 10.73 * dt; this.y += this.vy * dt;
      if (this.y <= 0) { this.y = 0; this.vy = 0; }
    }
    // facing
    const sp = Math.hypot(this.vel.x, this.vel.z);
    let targetYaw = this.yaw;
    if (this.faceTarget) targetYaw = yawOf(this.faceTarget.x - this.pos.x, this.faceTarget.z - this.pos.z);
    else if (sp > 0.6) targetYaw = yawOf(this.vel.x, this.vel.z);
    const turnRate = (this.isDown ? 0 : 5 + 6 * rating01(this.attrs.agi)) * dt;
    this.yaw = wrapAngle(this.yaw + clamp(wrapAngle(targetYaw - this.yaw), -turnRate, turnRate));
    // gait phase: stride frequency rises with speed
    this.phase = (this.phase + dt * (sp > 0.2 ? 0.9 + sp * 0.15 : 0)) % 1;
    // stamina
    const effort = (sp / this.maxSpeed) * (this.sprint ? 1 : 0.6) + (this.engaged ? 0.6 : 0);
    const staminaRating = rating01(this.attrs.sta);
    this.stamina = clamp(this.stamina - dt * effort * (0.006 + 0.012 * (1 - staminaRating)), 0, 1);
    this.modeT += dt;
  }
}
