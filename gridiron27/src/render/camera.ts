import * as THREE from 'three';
import { clamp } from '../core/math';

export type CamMode = 'broadcast' | 'wide' | 'sideline' | 'all22' | 'player' | 'qb' | 'blimp';
export const CAM_MODES: CamMode[] = ['broadcast', 'wide', 'sideline', 'all22', 'player', 'qb', 'blimp'];
export const CAM_LABEL: Record<CamMode, string> = { broadcast: 'Standard', wide: 'Zoom Wide', sideline: 'Broadcast (Sideline)', all22: 'All-22', player: 'Player Lock', qb: 'QB / Ball Carrier', blimp: 'Blimp' };

export interface CamInput {
  /** world point of interest (ball / carrier) */
  focus: THREE.Vector3; focusVel: THREE.Vector3;
  /** direction the viewing team attacks (+1/-1 along z) */
  viewDir: 1 | -1;
  losZ: number; ballInAir: boolean; airTarget?: THREE.Vector3 | null;
  user?: { pos: THREE.Vector3; yaw: number } | null;
  live: boolean; presnap: boolean;
  /** viewing from behind the defense (higher, deeper camera so the whole shell is visible) */
  defense?: boolean;
}

/** Spring-damped camera rig with several broadcast/gameplay modes and trauma-based shake. */
export class CameraRig {
  mode: CamMode = 'broadcast';
  pos = new THREE.Vector3(0, 12, -20); look = new THREE.Vector3();
  private vPos = new THREE.Vector3(); private vLook = new THREE.Vector3();
  trauma = 0; zoom = 1; fovBase = 42;
  constructor(public cam: THREE.PerspectiveCamera) {}
  snap() { this.vPos.set(0, 0, 0); this.vLook.set(0, 0, 0); this.firstFrame = true; }
  private firstFrame = true;
  shake(a: number) { this.trauma = Math.min(1, this.trauma + a); }
  update(dt: number, i: CamInput, t: number) {
    const tp = new THREE.Vector3(), tl = new THREE.Vector3(); const d = i.viewDir;
    let fov = this.fovBase; let stiff = 3.2;
    const f = i.focus;
    // keep the camera's lateral position between the ball and the middle of the field
    const lat = clamp(f.x * 0.55, -14, 14);
    switch (this.mode) {
      case 'broadcast': case 'wide': {
        const w = (this.mode === 'wide' ? 1.45 : 1) * (i.defense ? 1.35 : 1);
        if (i.presnap) { tp.set(lat * 0.6, (i.defense ? 12 : 9.5) * w, i.losZ - d * (i.defense ? 19 : 15) * w); tl.set(f.x * 0.7, 0.6, i.losZ + d * (i.defense ? 3 : 9)); }
        else {
          const air = i.ballInAir && i.airTarget ? i.airTarget : null;
          const lead = air ? air : f.clone().addScaledVector(i.focusVel, 0.35);
          tp.set(clamp(lead.x * 0.6, -16, 16), (9.5 + (air ? 3 : 0)) * w, Math.min(d > 0 ? Infinity : -Infinity, lead.z) - d * (15 + (air ? 4 : 0)) * w);
          if (d > 0) tp.z = Math.min(tp.z, f.z - 12 * w); else tp.z = Math.max(tp.z, f.z + 12 * w);
          tl.set(lead.x * 0.85, 0.8, lead.z + d * 6);
          if (air) tl.lerp(f, 0.35);
        }
        break;
      }
      case 'sideline': { tp.set(-62, 26, f.z * 0.92); tl.set(f.x * 0.4, 0.5, f.z); fov = 30; stiff = 2.2; break; }
      case 'all22': { tp.set(0, 46, i.losZ - d * 34); tl.set(0, 0, i.losZ + d * 10); fov = 50; stiff = 2; if (!i.presnap) { tp.z = f.z - d * 34; tl.z = f.z + d * 10; } break; }
      case 'blimp': { tp.set(0, 120, f.z - d * 25); tl.set(0, 0, f.z + d * 5); fov = 40; stiff = 1.4; break; }
      case 'player': {
        const u = i.user;
        if (u) { const fx = Math.sin(u.yaw), fz = Math.cos(u.yaw); tp.set(u.pos.x - fx * 7, 4.2, u.pos.z - fz * 7); tl.set(u.pos.x + fx * 6, 1, u.pos.z + fz * 6); stiff = 4; fov = 55; }
        else { tp.set(lat, 9, f.z - d * 14); tl.set(f.x, 0.8, f.z + d * 6); }
        break;
      }
      case 'qb': { tp.set(f.x - 0.6, 2.6, f.z - d * 4.2); tl.set(f.x * 0.9, 1.4, f.z + d * 14); stiff = 5; fov = 62; break; }
    }
    this.cam.fov += ((fov / this.zoom) - this.cam.fov) * Math.min(1, dt * 3); this.cam.updateProjectionMatrix();
    if (this.firstFrame) { this.pos.copy(tp); this.look.copy(tl); this.firstFrame = false; }
    // critically damped springs
    const k = stiff, c = 2 * Math.sqrt(k) * 1.0;
    this.vPos.addScaledVector(tp.clone().sub(this.pos), k * dt).multiplyScalar(Math.max(0, 1 - c * dt)); this.pos.addScaledVector(this.vPos, dt * 4);
    this.vLook.addScaledVector(tl.clone().sub(this.look), k * 1.6 * dt).multiplyScalar(Math.max(0, 1 - c * 1.2 * dt)); this.look.addScaledVector(this.vLook, dt * 5);
    // shake
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const s = this.trauma * this.trauma * 0.35;
    this.cam.position.set(this.pos.x + Math.sin(t * 37) * s, this.pos.y + Math.sin(t * 43 + 1) * s, this.pos.z + Math.sin(t * 31 + 2) * s);
    this.cam.lookAt(this.look);
  }
  /** orbit camera for replays / cinematics */
  orbit(center: THREE.Vector3, yaw: number, pitch: number, dist: number, fov = 38) {
    this.cam.fov = fov; this.cam.updateProjectionMatrix();
    this.cam.position.set(center.x + Math.sin(yaw) * Math.cos(pitch) * dist, center.y + Math.sin(pitch) * dist, center.z + Math.cos(yaw) * Math.cos(pitch) * dist);
    this.cam.lookAt(center); this.pos.copy(this.cam.position); this.look.copy(center);
  }
}
