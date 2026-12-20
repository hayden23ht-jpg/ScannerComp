import * as THREE from 'three';
import { Athlete } from './athlete';
import { teamUniform, type GameRenderer } from './scene';
import { STRIDE, V, M } from '../sim/view';
import type { TeamDef } from '../data/teams';
import type { Roster } from '../data/roster';

/**
 * Main-menu cinematic: night game, smoke-filled tunnel in the end-zone corner, the featured team
 * jogging out onto the field while the camera trucks with them. Loops seamlessly.
 */
export class MenuScene {
  group = new THREE.Group(); runners: { a: Athlete; v: Float32Array; delay: number; lane: number }[] = [];
  t = 0; private smoke: THREE.Points;
  constructor(public r: GameRenderer, public team: TeamDef, opp: TeamDef, roster: Roster) {
    r.setMatch(team, opp, { kind: 'night', wind: { x: 0, z: 0 }, temp: 50 });
    r.setLines(null, null); r.setPlayers([]); r.setIcons([]); r.setUser(null); r.setRouteArt([]);
    // tunnel: dark arched box behind the end line
    const tm = new THREE.MeshStandardMaterial({ color: '#15171c', roughness: 0.8, side: THREE.DoubleSide });
    const tunnel = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 16, 20, 1, true, 0, Math.PI), tm);
    tunnel.rotation.z = Math.PI / 2; tunnel.rotation.y = Math.PI / 2; tunnel.position.set(-20, 0, -71); this.group.add(tunnel);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(7, 4), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false })); back.position.set(-20, 1.8, -79); this.group.add(back);
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 1.2), new THREE.MeshBasicMaterial({ color: team.primary })); banner.position.set(-20, 3.6, -63.1); banner.rotation.y = Math.PI; this.group.add(banner);
    // smoke cannon particles
    const n = 1400; const pos = new Float32Array(n * 3); for (let i = 0; i < n; i++) pos.set([-20 + (Math.random() - 0.5) * 8, Math.random() * 4, -64 + Math.random() * 14], i * 3);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.smoke = new THREE.Points(g, new THREE.PointsMaterial({ color: '#c9d2e0', size: 1.6, transparent: true, opacity: 0.12, depthWrite: false, sizeAttenuation: true }));
    this.group.add(this.smoke);
    r.scene.add(this.group);
    // runners from the real roster (starters)
    const ids = ['QB', 'HB', 'WR', 'WR', 'TE', 'MLB', 'CB', 'LE', 'FS', 'WR', 'ROLB'];
    const used = new Set<string>();
    ids.forEach((pos, i) => {
      const id = roster.depth[pos]?.find(x => !used.has(x)); if (!id) return; used.add(id);
      const data = roster.players.find(p => p.id === id)!;
      const a = new Athlete(data, { ...teamUniform(team, true), number: String(data.number) }, 'player');
      const v = new Float32Array(STRIDE); r.scene.add(a.root); a.root.visible = false;
      this.runners.push({ a, v, delay: i * 0.55, lane: (i % 4 - 1.5) * 1.3 });
    });
  }
  update(dt: number) {
    this.t += dt; const T = 14; const lt = this.t % T;
    for (const rn of this.runners) {
      const u = lt - rn.delay; const v = rn.v;
      if (u < 0) { rn.a.root.visible = false; continue; }
      rn.a.root.visible = true;
      const sp = Math.min(6.5, 2.5 + u * 1.2); const dist = u * sp * 0.85;
      const z = -76 + dist; const x = -20 + rn.lane + Math.sin(u * 0.7 + rn.lane) * 0.6 + Math.max(0, dist - 18) * 0.35;
      v[V.x] = x; v[V.z] = z; v[V.vx] = 0.35 * (dist > 18 ? sp : 0); v[V.vz] = sp; v[V.speed] = sp; v[V.yaw] = Math.atan2(v[V.vx], v[V.vz]);
      v[V.mode] = dist > 55 && u % 3 < 1 ? M.CELEBRATE : M.RUN; v[V.modeT] = u; v[V.phase] = (v[V.phase] + dt * (0.9 + sp * 0.15)) % 1;
      rn.a.pose(v, 0, null);
    }
    const p = this.smoke.geometry.attributes.position as THREE.BufferAttribute; const a = p.array as Float32Array;
    for (let i = 0; i < a.length; i += 3) { a[i + 1] += dt * 0.6; a[i + 2] += dt * 1.2; if (a[i + 1] > 6) { a[i + 1] = 0; a[i + 2] = -64 + Math.random() * 3; a[i] = -20 + (Math.random() - 0.5) * 6; } }
    p.needsUpdate = true;
    // camera: inside the tunnel, trucking out with the team, then a wide sweep
    const cam = this.r.camera; const k = Math.min(1, lt / 9);
    const cz = -79 + k * 40, cx = -18.5 + k * 6, cy = 1.7 + k * k * 9;
    cam.position.set(cx, cy, cz); cam.fov = 48; cam.updateProjectionMatrix();
    cam.lookAt(-20 + k * 14, 1.2, cz + 12 + k * 20);
  }
  dispose() {
    this.r.scene.remove(this.group);
    for (const rn of this.runners) this.r.scene.remove(rn.a.root);
  }
}
