import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { Athlete, type Uniform } from './athlete';
import { Field } from './field';
import { Stadium } from './stadium';
import { makeFootball } from './ballmesh';
import { CameraRig } from './camera';
import { STRIDE, V, M } from '../sim/view';
import { FIELD } from '../sim/constants';
import type { TeamDef } from '../data/teams';
import type { PlayerData } from '../data/roster';
import type { Weather } from '../sim/types';
import { yawOf } from '../core/math';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export const QUALITY: Record<Quality, { shadow: number; crowd: number; pr: number; bloom: boolean; aa: boolean; hiResField: boolean; particles: number; sideline: boolean }> = {
  low: { shadow: 0, crowd: 2500, pr: 0.75, bloom: false, aa: false, hiResField: false, particles: 1200, sideline: false },
  medium: { shadow: 1024, crowd: 7000, pr: 1, bloom: false, aa: true, hiResField: true, particles: 3000, sideline: false },
  high: { shadow: 2048, crowd: 14000, pr: 1.5, bloom: true, aa: true, hiResField: true, particles: 6000, sideline: true },
  ultra: { shadow: 4096, crowd: 24000, pr: 2, bloom: true, aa: true, hiResField: true, particles: 10000, sideline: true },
};

export function teamUniform(t: TeamDef, home: boolean): Uniform {
  return home
    ? { jersey: t.primary, jerseyTrim: t.secondary, number: '', pants: t.secondary === '#ffffff' ? '#e9e9e9' : t.secondary, helmet: t.primary, helmetStripe: t.accent, mask: '#bfc3c8', socks: t.primary, skin: '#8d5a3c', cleat: '#111111' }
    : { jersey: '#f6f6f4', jerseyTrim: t.primary, number: '', pants: t.primary, helmet: t.primary, helmetStripe: t.accent, mask: '#bfc3c8', socks: '#f6f6f4', skin: '#8d5a3c', cleat: '#f2f2f2' };
}
const SKINS = ['#f1c9a5', '#d9a57c', '#b97c55', '#8d5a3c', '#6b4129', '#4a2c1c'];
function skinFor(d: PlayerData) { let h = 0; for (const c of d.id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return SKINS[h % SKINS.length]; }

export class GameRenderer {
  renderer: THREE.WebGLRenderer; scene = new THREE.Scene(); camera: THREE.PerspectiveCamera; rig: CameraRig;
  composer: EffectComposer | null = null; bloom: UnrealBloomPass | null = null;
  field: Field | null = null; stadium: Stadium | null = null; envGroup = new THREE.Group();
  ball = makeFootball();
  athletes: Athlete[] = []; private cache = new Map<string, Athlete>();
  officials: { a: Athlete; v: Float32Array; role: string }[] = [];
  sideline: { a: Athlete; v: Float32Array }[] = [];
  sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight;
  overlay = new THREE.Group(); losLine: THREE.Mesh; fdLine: THREE.Mesh; userRing: THREE.Mesh; catchMarker: THREE.Mesh;
  icons: THREE.Sprite[] = []; routeArt = new THREE.Group();
  chains = new THREE.Group();
  particles: THREE.Points | THREE.LineSegments | null = null; private pVel: Float32Array | null = null;
  weather: Weather | null = null; home: TeamDef | null = null; away: TeamDef | null = null;
  q: typeof QUALITY['high']; quality: Quality;
  private _v = new THREE.Vector3(); time = 0;
  contextLost = false;

  constructor(public container: HTMLElement, quality: Quality) {
    this.quality = quality; this.q = QUALITY[quality];
    this.renderer = new THREE.WebGLRenderer({ antialias: this.q.aa, powerPreference: 'high-performance', stencil: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.q.pr));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = this.q.shadow > 0; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); this.contextLost = true; });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => { this.contextLost = false; });
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 1200);
    this.rig = new CameraRig(this.camera);
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.35;
    this.hemi = new THREE.HemisphereLight('#cfe3ff', '#3a4a2a', 0.9); this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff3df', 2.6);
    this.sun.castShadow = this.q.shadow > 0;
    if (this.q.shadow) {
      this.sun.shadow.mapSize.set(this.q.shadow, this.q.shadow);
      const sc = this.sun.shadow.camera; sc.left = -45; sc.right = 45; sc.top = 75; sc.bottom = -75; sc.near = 10; sc.far = 260;
      this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03;
    }
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(this.envGroup, this.overlay, this.chains);
    this.scene.add(this.ball);
    // overlays: line of scrimmage (blue) and first-down line (yellow), drawn onto the turf
    const lineMat = (c: string) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    this.losLine = new THREE.Mesh(new THREE.PlaneGeometry(FIELD.halfWidth * 2, 0.16).rotateX(-Math.PI / 2), lineMat('#2f7dff'));
    this.fdLine = new THREE.Mesh(new THREE.PlaneGeometry(FIELD.halfWidth * 2, 0.16).rotateX(-Math.PI / 2), lineMat('#ffd400'));
    this.losLine.position.y = this.fdLine.position.y = 0.015;
    const ringTex = ringTexture();
    this.userRing = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, depthWrite: false, color: '#ffe14a', toneMapped: false }));
    this.userRing.position.y = 0.02;
    this.catchMarker = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, depthWrite: false, color: '#5cf0ff', toneMapped: false }));
    this.catchMarker.position.y = 0.02; this.catchMarker.visible = false;
    this.overlay.add(this.losLine, this.fdLine, this.userRing, this.catchMarker, this.routeArt);
    if (this.q.bloom) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.35, 0.5, 0.92);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
    }
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }
  resize() {
    const w = this.container.clientWidth || window.innerWidth, h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.composer?.setSize(w, h);
  }

  // ------------------------------------------------------------------ match environment
  setMatch(home: TeamDef, away: TeamDef, weather: Weather) {
    this.home = home; this.away = away; this.weather = weather;
    this.envGroup.clear(); this.field = null; this.stadium = null;
    if (this.particles) { this.scene.remove(this.particles); this.particles = null; }
    const k = weather.kind; const night = k === 'night' || k === 'fog'; const dome = k === 'dome';
    const wet = k === 'rain' ? 1 : 0, snow = k === 'snow' ? 1 : 0;
    this.field = new Field({ home, away, turf: home.stadium.turf, wet, snow, anisotropy: this.renderer.capabilities.getMaxAnisotropy(), hiRes: this.q.hiResField });
    this.envGroup.add(this.field.group);
    this.stadium = new Stadium({ home, away, type: home.stadium.type, roofClosed: dome, crowd: this.q.crowd, night });
    this.envGroup.add(this.stadium.group);
    // lighting & sky
    this.scene.fog = null; this.scene.background = null;
    if (dome) {
      this.sun.position.set(20, 90, -30); this.sun.intensity = 2.2; this.sun.color.set('#fffaf0');
      this.hemi.intensity = 1.1; this.hemi.color.set('#fdfbf4'); this.scene.background = new THREE.Color('#1b1d22');
    } else if (night || k === 'rain' || k === 'snow') {
      this.sun.position.set(-35, 80, 25); this.sun.intensity = night ? 2.4 : 1.8; this.sun.color.set('#f4f6ff');
      this.hemi.intensity = night ? 0.55 : 0.8; this.hemi.color.set(night ? '#7d8bb0' : '#a9b4c4');
      this.scene.background = night ? nightSky() : new THREE.Color(k === 'snow' ? '#b9c0c9' : '#5d6670');
      if (k === 'fog') this.scene.fog = new THREE.FogExp2('#8d96a3', 0.012);
      if (k === 'rain') this.scene.fog = new THREE.FogExp2('#5d6670', 0.004);
      if (k === 'snow') this.scene.fog = new THREE.FogExp2('#c9d0d8', 0.007);
    } else {
      const sky = new Sky(); sky.scale.setScalar(4000);
      const u = sky.material.uniforms; u.turbidity.value = 6; u.rayleigh.value = 1.6; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.8;
      const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(52), THREE.MathUtils.degToRad(140));
      u.sunPosition.value.copy(sunDir); this.envGroup.add(sky);
      this.sun.position.copy(sunDir).multiplyScalar(140); this.sun.intensity = 3.0; this.sun.color.set('#fff1d8');
      this.hemi.intensity = 0.9; this.hemi.color.set('#cfe3ff');
    }
    this.renderer.toneMappingExposure = night ? 1.05 : dome ? 1.0 : 0.95;
    if (k === 'rain' || k === 'snow') this.makeParticles(k);
    this.buildChains();
    this.buildOfficials();
    if (this.q.sideline) this.buildSideline();
  }
  private makeParticles(kind: 'rain' | 'snow') {
    const n = this.q.particles; const pos = new Float32Array(n * (kind === 'rain' ? 6 : 3)); this.pVel = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (Math.random() - 0.5) * 120, y = Math.random() * 40, z = (Math.random() - 0.5) * 160; this.pVel[i] = 0.7 + Math.random() * 0.6; if (kind === 'rain') pos.set([x, y, z, x, y + 0.5, z], i * 6); else pos.set([x, y, z], i * 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.particles = kind === 'rain'
      ? new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#c8d4e6', transparent: true, opacity: 0.35 }))
      : new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffffff', size: 0.14, transparent: true, opacity: 0.9, depthWrite: false }));
    this.particles.frustumCulled = false; this.scene.add(this.particles);
  }
  private updateParticles(dt: number) {
    if (!this.particles || !this.weather) return;
    const a = (this.particles.geometry.attributes.position as THREE.BufferAttribute); const p = a.array as Float32Array; const w = this.weather.wind;
    const rain = this.particles instanceof THREE.LineSegments; const n = this.pVel!.length; const cx = this.camera.position.x, cz = this.camera.position.z;
    for (let i = 0; i < n; i++) {
      const o = i * (rain ? 6 : 3); const sp = this.pVel![i];
      const vy = rain ? -28 * sp : -2.2 * sp; const vx = w.x * (rain ? 0.8 : 1) + (rain ? 0 : Math.sin(this.time * 1.3 + i) * 0.5), vz = w.z * (rain ? 0.8 : 1);
      p[o] += vx * dt; p[o + 1] += vy * dt; p[o + 2] += vz * dt;
      if (p[o + 1] < 0) { p[o] = cx + (Math.random() - 0.5) * 120; p[o + 1] = 30 + Math.random() * 10; p[o + 2] = cz + (Math.random() - 0.5) * 140; }
      if (rain) { p[o + 3] = p[o] - vx * 0.03; p[o + 4] = p[o + 1] - vy * 0.03; p[o + 5] = p[o + 2] - vz * 0.03; }
    }
    a.needsUpdate = true;
  }
  private buildChains() {
    this.chains.clear();
    const pole = new THREE.MeshStandardMaterial({ color: '#202020' }); const orange = new THREE.MeshStandardMaterial({ color: '#ff6a00', emissive: '#401800', roughness: 0.5 });
    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group(); const p = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.4, 6), pole); p.position.y = 1.2; g.add(p);
      const top = i === 2 ? new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.35, 0.05), orange) : new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.35, 10), orange); top.position.y = 2.4; g.add(top);
      g.position.x = -FIELD.halfWidth - 2.2; g.name = ['chainA', 'chainB', 'box'][i]; this.chains.add(g);
    }
    const chain = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 10), new THREE.MeshStandardMaterial({ color: '#b0b0b0', metalness: 0.8 })); chain.name = 'chain'; chain.position.set(-FIELD.halfWidth - 2.2, 0.4, 0); this.chains.add(chain);
  }
  setChains(losZ: number, fdZ: number | null, down: number) {
    const a = this.chains.getObjectByName('chainA')!, b = this.chains.getObjectByName('chainB')!, box = this.chains.getObjectByName('box')!, ch = this.chains.getObjectByName('chain')!;
    const vis = fdZ !== null && Math.abs(fdZ) <= 50; a.visible = b.visible = ch.visible = vis;
    if (vis) { a.position.z = fdZ! - Math.sign(fdZ! - losZ || 1) * 10; b.position.z = fdZ!; ch.position.z = (a.position.z + b.position.z) / 2; }
    box.position.z = losZ; void down;
  }
  private buildOfficials() {
    for (const o of this.officials) this.scene.remove(o.a.root);
    this.officials = [];
    const ref: Uniform = { jersey: '#ffffff', jerseyTrim: '#111', number: '', pants: '#f4f4f4', helmet: '#111', helmetStripe: '#111', mask: '#111', socks: '#111', skin: '#c58b62', cleat: '#111' };
    for (const role of ['R', 'U', 'DJ', 'LJ', 'SJ', 'FJ', 'BJ']) {
      const a = new Athlete(null, { ...ref, skin: SKINS[role.charCodeAt(0) % SKINS.length] }, 'ref', 72, 210);
      this.scene.add(a.root); this.officials.push({ a, v: new Float32Array(STRIDE), role });
    }
  }
  private buildSideline() {
    for (const s of this.sideline) this.scene.remove(s.a.root);
    this.sideline = [];
    if (!this.home || !this.away) return;
    const coachU = (t: TeamDef): Uniform => ({ jersey: t.primary, jerseyTrim: t.secondary, number: '', pants: '#2b2f36', helmet: t.primary, helmetStripe: t.accent, mask: '#999', socks: '#222', skin: '#c58b62', cleat: '#222' });
    for (const [t, sx] of [[this.home, 1], [this.away, -1]] as [TeamDef, number][]) {
      for (let i = 0; i < 10; i++) {
        const isCoach = i < 2; const u = isCoach ? coachU(t) : { ...teamUniform(t, sx > 0), number: String(10 + i * 7 % 89), skin: SKINS[(i * 3 + (sx > 0 ? 1 : 2)) % SKINS.length] };
        const a = new Athlete(null, u, isCoach ? 'coach' : 'player', 74, isCoach ? 210 : 240);
        const v = new Float32Array(STRIDE); v[V.x] = sx * (29.5 + (i % 3) * 1.1 + Math.random() * 0.6); v[V.z] = -12 + i * 2.6 + Math.random(); v[V.yaw] = yawOf(-sx, 0) + (Math.random() - 0.5) * 0.8; v[V.mode] = M.IDLE; v[V.phase] = Math.random();
        this.scene.add(a.root); this.sideline.push({ a, v });
      }
    }
  }

  // ------------------------------------------------------------------ players
  /** Build / reuse athletes for the 22 (or kick-unit) sim players. */
  setPlayers(list: { data: PlayerData; team: 0 | 1 }[]) {
    for (const a of this.athletes) this.scene.remove(a.root);
    this.athletes = list.map(({ data, team }) => {
      const key = `${data.id}`;
      let a = this.cache.get(key);
      if (!a) {
        const t = team === 0 ? this.home! : this.away!;
        const u = { ...teamUniform(t, team === 0), number: String(data.number), skin: skinFor(data) };
        a = new Athlete(data, u, 'player'); this.cache.set(key, a);
        if (this.cache.size > 140) { const first = this.cache.keys().next().value!; this.cache.delete(first); }
      }
      this.scene.add(a.root); return a;
    });
  }
  /** Pose athletes + ball from a flat frame (live or replay). */
  applyFrame(players: Float32Array, ball: Float32Array) {
    const bp = this._v.set(ball[0], ball[1], ball[2]);
    for (let i = 0; i < this.athletes.length; i++) this.athletes[i].pose(players, i * STRIDE, bp);
    this.ball.position.copy(bp);
    this.ball.quaternion.set(ball[3], ball[4], ball[5], ball[6]);
    if (ball[7] === 1) { // held: align with carrier forearm-ish (tilted forward)
      const h = this.nearestTo(bp, players);
      if (h >= 0) { const yaw = players[h * STRIDE + V.yaw]; this.ball.quaternion.setFromEuler(new THREE.Euler(-0.5, yaw, 0, 'YXZ')); }
    }
  }
  private nearestTo(p: THREE.Vector3, pl: Float32Array) {
    let best = -1, bd = 1.2; for (let i = 0; i < this.athletes.length; i++) { const dx = pl[i * STRIDE] - p.x, dz = pl[i * STRIDE + 2] - p.z; const d = Math.hypot(dx, dz); if (d < bd) { bd = d; best = i; } } return best;
  }
  /** officials position themselves relative to the play */
  updateOfficials(dt: number, losZ: number, dir: number, ballPos: THREE.Vector3, live: boolean) {
    const spots: Record<string, [number, number]> = { R: [-4, -12], U: [1.5, 6], DJ: [24.5, 0], LJ: [-24.5, 0], SJ: [24.5, 20], FJ: [-24.5, 20], BJ: [0, 25] };
    for (const o of this.officials) {
      const [lx, d] = spots[o.role]; const v = o.v;
      let tx = lx, tz = losZ + d * dir;
      if (live) { tz += (ballPos.z - losZ) * (o.role === 'BJ' || o.role === 'SJ' || o.role === 'FJ' ? 0.85 : 0.6); if (o.role === 'R' || o.role === 'U' || o.role === 'BJ') tx = lx + ballPos.x * 0.5; }
      tx = Math.max(-FIELD.halfWidth - 1.5, Math.min(FIELD.halfWidth + 1.5, tx));
      const dx = tx - v[V.x], dz = tz - v[V.z]; const dist = Math.hypot(dx, dz);
      if (v[V.mode] === 0 && v[V.x] === 0 && v[V.z] === 0) { v[V.x] = tx; v[V.z] = tz; }
      const sp = Math.min(dist * 1.5, 7); const vx = dist > 0.01 ? dx / dist * sp : 0, vz = dist > 0.01 ? dz / dist * sp : 0;
      v[V.x] += vx * dt; v[V.z] += vz * dt; v[V.vx] = vx; v[V.vz] = vz; v[V.speed] = sp;
      v[V.yaw] = sp > 0.5 ? Math.atan2(vx, vz) : Math.atan2(ballPos.x - v[V.x], ballPos.z - v[V.z]);
      v[V.mode] = sp > 0.5 ? M.RUN : M.IDLE; v[V.phase] = (v[V.phase] + dt * (sp > 0.2 ? 0.9 + sp * 0.15 : 0)) % 1;
      o.a.pose(v, 0, null);
    }
    for (const s of this.sideline) { s.v[V.phase] = (s.v[V.phase] + dt * 0.2) % 1; s.a.pose(s.v, 0, null); }
  }
  setLines(losZ: number | null, fdZ: number | null) {
    this.losLine.visible = losZ !== null; this.fdLine.visible = fdZ !== null && Math.abs(fdZ) < 50;
    if (losZ !== null) this.losLine.position.z = losZ; if (fdZ !== null) this.fdLine.position.z = fdZ;
  }
  setUser(pos: THREE.Vector3 | null, color = '#ffe14a') {
    this.userRing.visible = !!pos; if (pos) { this.userRing.position.set(pos.x, 0.02, pos.z); (this.userRing.material as THREE.MeshBasicMaterial).color.set(color); this.userRing.rotation.y = this.time * 2; }
  }
  setCatchMarker(p: THREE.Vector3 | null) { this.catchMarker.visible = !!p; if (p) { this.catchMarker.position.set(p.x, 0.025, p.z); const s = 1 + Math.sin(this.time * 8) * 0.12; this.catchMarker.scale.setScalar(s); } }
  /** receiver icons (button glyphs) floating over players */
  setIcons(items: { pos: THREE.Vector3; label: string; color: string }[]) {
    while (this.icons.length < items.length) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, toneMapped: false })); s.scale.set(1.1, 1.1, 1); s.renderOrder = 10; this.icons.push(s); this.overlay.add(s); }
    this.icons.forEach((s, i) => {
      const it = items[i]; s.visible = !!it; if (!it) return;
      const key = `${it.label}|${it.color}`;
      if ((s as any).key !== key) { (s.material as THREE.SpriteMaterial).map = iconTexture(it.label, it.color); (s.material as THREE.SpriteMaterial).needsUpdate = true; (s as any).key = key; }
      s.position.set(it.pos.x, 2.9, it.pos.z);
    });
  }
  /** play art: polylines on the turf (routes, blocks, zones) */
  setRouteArt(lines: { pts: THREE.Vector3[]; color: string }[]) {
    this.routeArt.clear();
    for (const l of lines) {
      if (l.pts.length < 2) continue;
      const g = new THREE.BufferGeometry().setFromPoints(l.pts.map(p => new THREE.Vector3(p.x, 0.04, p.z)));
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: l.color, transparent: true, opacity: 0.95, depthTest: false, toneMapped: false }));
      line.renderOrder = 5; this.routeArt.add(line);
      const end = l.pts[l.pts.length - 1], prev = l.pts[l.pts.length - 2];
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.7, 10), new THREE.MeshBasicMaterial({ color: l.color, depthTest: false, toneMapped: false }));
      cone.position.set(end.x, 0.06, end.z); cone.rotation.set(Math.PI / 2, 0, 0); cone.rotation.order = 'YXZ'; cone.rotation.y = Math.atan2(end.x - prev.x, end.z - prev.z); cone.renderOrder = 5;
      this.routeArt.add(cone);
    }
  }
  render(dt: number, excitement: number) {
    this.time += dt;
    this.stadium?.update(dt, this.time, excitement);
    this.updateParticles(dt);
    if (this.contextLost) return;
    if (this.composer) this.composer.render(dt); else this.renderer.render(this.scene, this.camera);
  }
  stats() { const i = this.renderer.info; return { calls: i.render.calls, tris: i.render.triangles, geos: i.memory.geometries, tex: i.memory.textures }; }
}
function ringTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
  g.strokeStyle = '#fff'; g.lineWidth = 10; g.beginPath(); g.arc(64, 64, 52, 0.15, Math.PI * 2 - 0.15); g.stroke();
  g.beginPath(); g.moveTo(64, 2); g.lineTo(56, 18); g.lineTo(72, 18); g.fillStyle = '#fff'; g.fill();
  const t = new THREE.CanvasTexture(c); return t;
}
const iconCache = new Map<string, THREE.Texture>();
function iconTexture(label: string, color: string) {
  const key = label + color; const hit = iconCache.get(key); if (hit) return hit;
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(0,0,0,0.65)'; g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.fill();
  g.lineWidth = 8; g.strokeStyle = color; g.stroke();
  g.fillStyle = color; g.font = '900 64px Arial Black, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, 64, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; iconCache.set(key, t); return t;
}
function nightSky() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 512); gr.addColorStop(0, '#02040b'); gr.addColorStop(1, '#141c30'); g.fillStyle = gr; g.fillRect(0, 0, 1024, 512);
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.8})`; g.fillRect(Math.random() * 1024, Math.random() * 300, 1.2, 1.2); }
  const t = new THREE.CanvasTexture(c); t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}
