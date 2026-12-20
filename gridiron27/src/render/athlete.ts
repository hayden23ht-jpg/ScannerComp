import * as THREE from 'three';
import { solveTwoBone } from './ik';
import { V, M } from '../sim/view';
import { clamp, lerp, wrapAngle } from '../core/math';
import type { PlayerData } from '../data/roster';

/**
 * Procedurally modelled football athlete on a hierarchical joint rig.
 * Locomotion is procedural (velocity-driven stride with foot IK planting); upper-body layers
 * (catching reach, ball carry, throwing, blocking) solve arm IK onto targets supplied by the
 * simulation, so hands meet the real ball instead of playing canned clips.
 */
export interface Uniform { jersey: string; jerseyTrim: string; number: string; pants: string; helmet: string; helmetStripe: string; mask: string; socks: string; skin: string; cleat: string }
export type AthleteKind = 'player' | 'ref' | 'coach';
const matCache = new Map<string, THREE.Material>();
function mat(color: string, rough = 0.7, metal = 0, extra: Partial<THREE.MeshPhysicalMaterialParameters> = {}) {
  const key = `${color}|${rough}|${metal}|${JSON.stringify(extra)}`;
  let m = matCache.get(key);
  if (!m) { m = new THREE.MeshPhysicalMaterial({ color, roughness: rough, metalness: metal, ...extra }); matCache.set(key, m); }
  return m;
}
const geoCache = new Map<string, THREE.BufferGeometry>();
function geo(key: string, make: () => THREE.BufferGeometry) { let g = geoCache.get(key); if (!g) { g = make(); geoCache.set(key, g); } return g; }
const texCache = new Map<string, THREE.Texture>();
function jerseyTexture(u: Uniform, name: string, kind: AthleteKind) {
  const key = `${kind}|${u.jersey}|${u.jerseyTrim}|${u.number}|${name}`;
  const hit = texCache.get(key); if (hit) return hit;
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const g = c.getContext('2d')!;
  if (kind === 'ref') {
    for (let x = 0; x < 512; x += 32) { g.fillStyle = (x / 32) % 2 ? '#111' : '#f4f4f4'; g.fillRect(x, 0, 32, 256); }
  } else {
    g.fillStyle = u.jersey; g.fillRect(0, 0, 512, 256);
    // mesh fabric texture
    g.globalAlpha = 0.07; for (let y = 0; y < 256; y += 3) for (let x = (y % 6); x < 512; x += 6) { g.fillStyle = '#000'; g.fillRect(x, y, 1.5, 1.5); }
    g.globalAlpha = 1;
    // side panels + collar trim
    g.fillStyle = u.jerseyTrim; g.fillRect(0, 0, 512, 10); g.fillRect(0, 0, 18, 256); g.fillRect(238, 0, 36, 256); g.fillRect(494, 0, 18, 256);
    if (kind === 'player') {
      const drawNum = (cx: number, size: number) => {
        g.font = `900 ${size}px "Arial Black", Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.lineWidth = size * 0.09; g.strokeStyle = u.jerseyTrim; g.strokeText(u.number, cx, 150);
        g.fillStyle = contrast(u.jersey); g.fillText(u.number, cx, 150);
      };
      drawNum(128, 130); drawNum(384, 130);
      g.font = '700 26px Arial, sans-serif'; g.fillStyle = contrast(u.jersey); g.textAlign = 'center'; g.fillText(name.toUpperCase(), 384, 60);
    } else {
      g.font = '700 28px Arial'; g.fillStyle = contrast(u.jersey); g.textAlign = 'center'; g.fillText('STAFF', 128, 120);
    }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  texCache.set(key, t); return t;
}
function contrast(hex: string) {
  const c = new THREE.Color(hex); const l = c.r * 0.3 + c.g * 0.59 + c.b * 0.11; return l > 0.55 ? '#111111' : '#ffffff';
}
let shadowTex: THREE.Texture | null = null;
function blobShadow() {
  if (!shadowTex) {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64); shadowTex = new THREE.CanvasTexture(c);
  }
  return shadowTex;
}
const capsule = (r: number, len: number) => geo(`cap${r.toFixed(3)}|${len.toFixed(3)}`, () => { const g = new THREE.CapsuleGeometry(r, Math.max(0.001, len), 6, 12); g.translate(0, -len / 2, 0); return g; });
const taper = (r0: number, r1: number, len: number, seg = 14) => geo(`tp${r0.toFixed(3)}|${r1.toFixed(3)}|${len.toFixed(3)}`, () => {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 10; i++) { const t = i / 10; const bulge = Math.sin(t * Math.PI) * 0.12; pts.push(new THREE.Vector2(lerp(r0, r1, t) * (1 + bulge), -t * len)); }
  pts.unshift(new THREE.Vector2(0.001, 0.0)); pts.push(new THREE.Vector2(0.001, -len));
  return new THREE.LatheGeometry(pts, seg);
});

export class Athlete {
  root = new THREE.Group(); body = new THREE.Group();
  pelvis = new THREE.Object3D(); spine = new THREE.Object3D(); chest = new THREE.Object3D(); neck = new THREE.Object3D(); head = new THREE.Object3D();
  shL = new THREE.Object3D(); shR = new THREE.Object3D(); uaL = new THREE.Object3D(); uaR = new THREE.Object3D(); faL = new THREE.Object3D(); faR = new THREE.Object3D(); hdL = new THREE.Object3D(); hdR = new THREE.Object3D();
  hipL = new THREE.Object3D(); hipR = new THREE.Object3D(); shinL = new THREE.Object3D(); shinR = new THREE.Object3D(); ftL = new THREE.Object3D(); ftR = new THREE.Object3D();
  H: number; g: number; hipH: number; thigh: number; shin: number; ua: number; fa: number;
  shadow: THREE.Mesh;
  private spinAngle = 0; private fallAmt = 0; private prevMode = -1;
  constructor(public data: PlayerData | null, u: Uniform, kind: AthleteKind = 'player', heightIn = 74, weightLb = 225) {
    const H = (data?.heightIn ?? heightIn) / 36; this.H = H;
    const w = data?.weightLb ?? weightLb;
    const g = clamp(Math.pow(w / 215, 0.55) * Math.pow(2.06 / H, 0.4), 0.85, 1.42); this.g = g;
    this.hipH = 0.52 * H; this.thigh = 0.245 * H; this.shin = 0.245 * H; this.ua = 0.17 * H; this.fa = 0.155 * H;
    const jersey = mat(u.jersey, 0.62, 0, { map: jerseyTexture(u, data?.last ?? '', kind), sheen: 0.6, sheenColor: new THREE.Color(0xffffff), sheenRoughness: 0.6 });
    const pants = mat(kind === 'ref' ? '#f4f4f4' : kind === 'coach' ? '#2b2f36' : u.pants, 0.55, 0, { sheen: 0.4, sheenRoughness: 0.5 });
    const skin = mat(u.skin, 0.55, 0, { sheen: 0.25 });
    const socks = mat(kind === 'ref' ? '#111' : u.socks, 0.8);
    const cleat = mat(u.cleat, 0.4, 0.05, { clearcoat: 0.6 });
    const glove = mat(data?.equipment.gloves ? u.jerseyTrim : u.skin, 0.5);
    const sleeve = mat(data?.equipment.sleeves ? (u.jersey === '#ffffff' ? '#e8e8e8' : '#111111') : u.skin, data?.equipment.sleeves ? 0.75 : 0.55);
    const add = (parent: THREE.Object3D, mesh: THREE.Mesh, x = 0, y = 0, z = 0) => { mesh.position.set(x, y, z); mesh.castShadow = true; parent.add(mesh); return mesh; };

    this.root.add(this.body); this.body.add(this.pelvis);
    this.pelvis.position.y = this.hipH;
    // hips / pants
    const hips = new THREE.Mesh(geo(`hips${g.toFixed(2)}${H.toFixed(2)}`, () => new THREE.SphereGeometry(1, 18, 12)), pants);
    hips.scale.set(0.135 * H * g, 0.095 * H, 0.1 * H * g); add(this.pelvis, hips, 0, -0.01 * H, -0.01 * H);
    // spine & torso
    this.pelvis.add(this.spine); this.spine.position.y = 0.05 * H;
    this.spine.add(this.chest); this.chest.position.y = 0.13 * H;
    const abdomen = new THREE.Mesh(geo(`abd${g.toFixed(2)}${H.toFixed(2)}`, () => new THREE.CylinderGeometry(0.1 * H * g, 0.115 * H * g, 0.17 * H, 18, 1)), jersey);
    abdomen.scale.z = 0.72; add(this.spine, abdomen, 0, 0.07 * H, 0);
    const torsoG = geo(`tor${g.toFixed(2)}${H.toFixed(2)}`, () => new THREE.CylinderGeometry(0.135 * H * g, 0.1 * H * g, 0.2 * H, 20, 1, false, -Math.PI / 2, Math.PI * 2));
    const torso = new THREE.Mesh(torsoG, jersey); torso.scale.z = 0.7; add(this.chest, torso, 0, 0.06 * H, 0);
    if (kind === 'player') {
      // shoulder pads: dome + caps under the jersey
      const pad = new THREE.Mesh(geo('pad', () => new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2)), jersey);
      pad.scale.set(0.2 * H * g, 0.075 * H, 0.13 * H * g); add(this.chest, pad, 0, 0.15 * H, 0);
      for (const sx of [-1, 1]) { const cap = new THREE.Mesh(geo('cap', () => new THREE.SphereGeometry(1, 14, 10)), jersey); cap.scale.set(0.075 * H * g, 0.06 * H, 0.085 * H * g); add(this.chest, cap, sx * 0.165 * H * g, 0.13 * H, 0); }
    } else {
      for (const sx of [-1, 1]) { const cap = new THREE.Mesh(geo('cap', () => new THREE.SphereGeometry(1, 14, 10)), jersey); cap.scale.set(0.05 * H * g, 0.045 * H, 0.06 * H * g); add(this.chest, cap, sx * 0.13 * H * g, 0.135 * H, 0); }
    }
    // neck + head
    this.chest.add(this.neck); this.neck.position.y = 0.17 * H;
    add(this.neck, new THREE.Mesh(geo('neck' + H.toFixed(2), () => new THREE.CylinderGeometry(0.042 * H, 0.05 * H, 0.07 * H, 12)), skin), 0, 0.02 * H, 0);
    this.neck.add(this.head); this.head.position.y = 0.075 * H;
    if (kind === 'player') this.buildHelmet(u, data?.equipment.visor ?? false);
    else {
      add(this.head, new THREE.Mesh(geo('headS', () => new THREE.SphereGeometry(0.058 * 2.06, 16, 12)), skin), 0, 0.01 * H, 0.005 * H);
      const cap = new THREE.Mesh(geo('capH', () => new THREE.SphereGeometry(0.062 * 2.06, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2)), mat(kind === 'ref' ? '#111' : '#222'));
      add(this.head, cap, 0, 0.02 * H, 0);
      const bill = new THREE.Mesh(geo('bill', () => new THREE.CylinderGeometry(0.06, 0.06, 0.008, 16, 1, false, -Math.PI / 2, Math.PI)), mat(kind === 'ref' ? '#111' : '#222'));
      add(this.head, bill, 0, 0.022 * H, 0.06);
    }
    // arms
    for (const [sh, ua, fa, hd, sx] of [[this.shL, this.uaL, this.faL, this.hdL, 1], [this.shR, this.uaR, this.faR, this.hdR, -1]] as const) {
      this.chest.add(sh); sh.position.set(sx * 0.17 * H * g, 0.12 * H, 0);
      sh.add(ua);
      add(ua, new THREE.Mesh(taper(0.045 * H * g, 0.036 * H * g, this.ua), sleeve));
      const sl = new THREE.Mesh(taper(0.052 * H * g, 0.046 * H * g, 0.07 * H), jersey); add(ua, sl);
      ua.add(fa); fa.position.y = -this.ua;
      add(fa, new THREE.Mesh(taper(0.036 * H * g, 0.026 * H * g, this.fa), sleeve));
      fa.add(hd); hd.position.y = -this.fa;
      const hand = new THREE.Mesh(geo('hand', () => { const b = new THREE.CapsuleGeometry(0.03 * 2.06, 0.05 * 2.06, 4, 8); b.translate(0, -0.05, 0); return b; }), glove);
      hand.scale.set(1.1, 1, 0.55); add(hd, hand);
    }
    // legs
    for (const [hip, sh, ft, sx] of [[this.hipL, this.shinL, this.ftL, 1], [this.hipR, this.shinR, this.ftR, -1]] as const) {
      this.pelvis.add(hip); hip.position.set(sx * 0.06 * H * g, -0.02 * H, 0);
      add(hip, new THREE.Mesh(taper(0.068 * H * g, 0.047 * H * g, this.thigh), pants));
      const knee = new THREE.Mesh(geo('knee', () => new THREE.SphereGeometry(1, 10, 8)), pants); knee.scale.set(0.05 * H * g, 0.045 * H, 0.05 * H * g); add(hip, knee, 0, -this.thigh, 0.012 * H);
      hip.add(sh); sh.position.y = -this.thigh;
      add(sh, new THREE.Mesh(taper(0.045 * H * g, 0.03 * H * g, this.shin), socks));
      sh.add(ft); ft.position.y = -this.shin;
      const shoe = new THREE.Mesh(geo('shoe', () => { const b = new THREE.CapsuleGeometry(0.038 * 2.06, 0.08 * 2.06, 4, 10); b.rotateX(Math.PI / 2); b.translate(0, -0.025, 0.06); return b; }), cleat);
      shoe.scale.set(1, 0.7, 1); add(ft, shoe);
    }
    // towel
    if (data?.equipment.towel) { const tw = new THREE.Mesh(geo('towel', () => new THREE.PlaneGeometry(0.09, 0.2)), mat('#ffffff', 0.95, 0, { side: THREE.DoubleSide })); add(this.pelvis, tw, 0.06 * H * g, -0.1 * H, 0.1 * H * g); }
    // contact shadow
    this.shadow = new THREE.Mesh(geo('shadowPlane', () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), new THREE.MeshBasicMaterial({ map: blobShadow(), transparent: true, depthWrite: false }));
    this.shadow.position.y = 0.01; this.shadow.renderOrder = -1; this.root.add(this.shadow);
    this.root.traverse(o => { (o as any).matrixAutoUpdate = true; });
  }
  private buildHelmet(u: Uniform, visor: boolean) {
    const H = this.H;
    const shell = mat(u.helmet, 0.18, 0.15, { clearcoat: 1, clearcoatRoughness: 0.08 });
    const s = new THREE.Mesh(geo('helm', () => new THREE.SphereGeometry(0.135, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.62)), shell);
    s.scale.set(1, 1.05, 1.15); s.position.set(0, 0.015 * H, -0.01); s.castShadow = true; this.head.add(s);
    // jaw / ear flaps
    const jaw = new THREE.Mesh(geo('jaw', () => new THREE.SphereGeometry(0.128, 20, 10, Math.PI * 0.7, Math.PI * 1.6, Math.PI * 0.5, Math.PI * 0.25)), shell);
    jaw.scale.set(1, 1.1, 1.1); jaw.position.set(0, 0.015 * H, -0.01); this.head.add(jaw);
    const stripe = new THREE.Mesh(geo('stripe', () => new THREE.TorusGeometry(0.152, 0.011, 6, 30, Math.PI * 1.05).rotateY(Math.PI / 2)), mat(u.helmetStripe, 0.3, 0, { clearcoat: 1 }));
    stripe.position.y = 0.015 * H; stripe.scale.set(1, 1.05, 1.13); this.head.add(stripe);
    // facemask: horizontal bars + vertical centre bar
    const mm = mat(u.mask, 0.35, 0.6);
    const bars = [[0.0, 0.14], [-0.045, 0.135], [-0.09, 0.12]];
    for (const [y, r] of bars) { const t = new THREE.Mesh(geo(`bar${r}`, () => new THREE.TorusGeometry(r, 0.008, 5, 18, Math.PI * 0.9).rotateX(Math.PI / 2).rotateY(-0.05 * Math.PI)), mm); t.position.set(0, y + 0.015 * H, 0.03); this.head.add(t); }
    const vbar = new THREE.Mesh(geo('vbar', () => new THREE.CylinderGeometry(0.007, 0.007, 0.11, 6)), mm); vbar.position.set(0, -0.045 + 0.015 * H, 0.17); this.head.add(vbar);
    if (visor) {
      const v = new THREE.Mesh(geo('visor', () => new THREE.SphereGeometry(0.14, 20, 6, Math.PI * 1.25, Math.PI * 0.5, Math.PI * 0.42, Math.PI * 0.14)), mat('#111111', 0.05, 0.3, { transparent: true, opacity: 0.65, clearcoat: 1 }));
      v.position.set(0, 0.015 * H, -0.01); v.scale.set(1, 1.05, 1.15); this.head.add(v);
    }
    // face (skin visible behind the mask)
    const face = new THREE.Mesh(geo('face', () => new THREE.SphereGeometry(0.085, 14, 10)), mat('#8d5a3c', 0.6)); face.position.set(0, -0.005, 0.04); face.scale.set(0.9, 1.05, 0.9); this.head.add(face);
  }
  setSkin(hex: string) { this.root.traverse(o => { const m = (o as THREE.Mesh).material as THREE.MeshPhysicalMaterial; if (m && (m as any).isMaterial && o.parent === this.head && (o as THREE.Mesh).geometry === geoCache.get('face')) (o as THREE.Mesh).material = mat(hex, 0.6); }); }

  // ------------------------------------------------------------------------- pose
  private _t = new THREE.Vector3(); private _p = new THREE.Vector3(); private _w = new THREE.Vector3(); private _q = new THREE.Quaternion();
  /** Pose the rig from a flat view record (live sim or replay). */
  pose(v: Float32Array, o: number, ballPos: THREE.Vector3 | null) {
    const H = this.H;
    const mode = v[o + V.mode] | 0; const mt = v[o + V.modeT]; const speed = v[o + V.speed]; const phase = v[o + V.phase];
    let yaw = v[o + V.yaw];
    const vx = v[o + V.vx], vz = v[o + V.vz];
    // local velocity (stride direction)
    const c = Math.cos(-yaw), s = Math.sin(-yaw);
    const lx = vx * c + vz * s, lz = -vx * s + vz * c; // rotate world vel into facing frame (x right?, z fwd)
    const lsp = Math.hypot(lx, lz);
    const sdx = lsp > 0.15 ? lx / lsp : 0, sdz = lsp > 0.15 ? lz / lsp : 1;
    this.root.position.set(v[o + V.x], 0, v[o + V.z]);
    // falling: body pitches toward the fall direction around the feet
    const falling = mode === M.FALL || mode === M.DOWN || mode === M.TACKLE || mode === M.DIVE;
    let fall = 0;
    if (mode === M.FALL || mode === M.TACKLE) fall = clamp(mt / 0.55, 0, 1);
    else if (mode === M.DOWN) fall = 1;
    else if (mode === M.DIVE) fall = clamp(0.55 + mt * 2, 0, 0.92);
    else if (mode === M.GETUP) fall = 1 - clamp(mt / 0.8, 0, 1);
    this.fallAmt = fall;
    if (falling || mode === M.GETUP) yaw = v[o + V.fallYaw] || yaw;
    if (mode === M.SPIN) this.spinAngle = clamp(mt / 0.5, 0, 1) * Math.PI * 2; else this.spinAngle = 0;
    this.root.rotation.set(0, yaw + this.spinAngle, 0);
    const pitch = fall * Math.PI * 0.5 * (mode === M.TACKLE ? 0.85 : 1);
    this.body.rotation.set(pitch, 0, 0);
    this.body.position.set(0, v[o + V.y] + fall * 0.11 * H * this.g, 0);
    this.shadow.scale.setScalar((0.9 + fall * 1.2) * H * 0.55 / (1 + v[o + V.y] * 0.8));
    this.shadow.position.z = fall * 0.45 * H;
    // ---- base posture by mode
    let crouch = clamp(v[o + V.crouch], 0, 1), lean = Math.min(0.38, speed * 0.028), twist = 0;
    let armPose: 'swing' | 'block' | 'stance' | 'qb' | 'snap' | 'up' | 'hold' | 'idle' | 'stiff' | 'truck' | 'dive' = speed > 0.6 ? 'swing' : 'idle';
    switch (mode) {
      case M.STANCE: crouch = 0.42; lean = 1.05; armPose = 'stance'; break;
      case M.QBSTANCE: crouch = 0.3; lean = 0.45; armPose = 'qb'; break;
      case M.SNAP: crouch = 0.42; lean = 1.15; armPose = 'snap'; break;
      case M.BLOCK: crouch = 0.24; lean = 0.42; armPose = 'block'; break;
      case M.SHUFFLE: crouch = 0.2; lean = 0.25; armPose = 'block'; break;
      case M.BACKPEDAL: crouch = 0.18; lean = 0.18; armPose = 'swing'; break;
      case M.HOLD: crouch = 0.55; lean = 0.4; armPose = 'hold'; break;
      case M.CELEBRATE: armPose = 'up'; break;
      case M.STIFF: armPose = 'stiff'; break;
      case M.TRUCK: lean = 0.55; armPose = 'truck'; break;
      case M.DIVE: armPose = 'dive'; break;
      case M.JUKE: lean = 0.2; break;
      case M.IDLE: armPose = speed > 0.6 ? 'swing' : 'idle'; break;
    }
    if (mode === M.FALL || mode === M.DOWN || mode === M.TACKLE) armPose = 'dive';
    lean += v[o + V.lean] * 0.4;
    this.pelvis.position.y = this.hipH * (1 - crouch * 0.42) - (speed > 2 ? Math.abs(Math.sin(phase * Math.PI * 4)) * 0.025 * Math.min(1, speed / 8) : 0);
    this.spine.rotation.set(lean * 0.55, 0, 0);
    this.chest.rotation.set(lean * 0.45, twist, 0);
    if (mode === M.JUKE) this.spine.rotation.z = (v[o + V.act] || 1) * 0.25 * Math.sin(Math.min(1, mt / 0.4) * Math.PI);
    else this.spine.rotation.z = 0;
    // ---- legs: foot placement driven by local velocity, IK to targets
    this.root.updateMatrixWorld(true);
    const amp = Math.min(0.62, (speed / Math.max(0.9, 0.9 + speed * 0.15)) * 0.23);
    const lift = Math.min(0.32, 0.04 + speed * 0.028);
    for (const [hip, shin, ft, side, off] of [[this.hipL, this.shinL, this.ftL, 1, 0], [this.hipR, this.shinR, this.ftR, -1, 0.5]] as const) {
      const p = (phase + off) % 1; const sw = Math.sin(p * Math.PI * 2), cw = Math.cos(p * Math.PI * 2);
      let fx = side * 0.075 * H * this.g, fz = 0.0, fy = 0.03 * H;
      if (speed > 0.2 && !falling) { fx += sdx * sw * amp; fz += sdz * sw * amp; fy += Math.pow(Math.max(0, cw), 1.5) * lift; }
      if (mode === M.STANCE || mode === M.SNAP) { fz = side > 0 ? 0.05 : -0.25; fx *= 1.6; }
      if (mode === M.QBSTANCE || mode === M.BLOCK || mode === M.SHUFFLE) fx *= 1.9;
      if (mode === M.HOLD) { fz = side > 0 ? 0.25 : -0.3; fy = side > 0 ? 0.03 * H : 0.12 * H; }
      if ((mode === M.KICK || mode === M.PUNT) && side < 0) { const k = clamp(mt / 0.35, 0, 1); fz = -0.4 + Math.sin(k * Math.PI * 0.9) * 1.2; fy = 0.05 + Math.sin(k * Math.PI) * (mode === M.PUNT ? 1.1 : 0.7); }
      if (mode === M.JUMP || v[o + V.y] > 0.05) { fy += 0.12 * H; fz -= 0.08; }
      if (falling) { fz = -0.1; fy = 0.03 * H; }
      // target in body space -> world
      this._t.set(fx, fy, fz); this.body.localToWorld(this._t);
      this._p.set(fx * 0.5, this.hipH * 0.6, fz + 1.0); this.body.localToWorld(this._p);
      solveTwoBone(hip, shin, this.thigh, this.shin, this._t, this._p, 1);
      // keep the foot flat to the body
      ft.quaternion.identity(); ft.updateMatrixWorld();
      const pq = ft.parent!.getWorldQuaternion(this._q).invert(); this.body.getWorldQuaternion(ft.quaternion).premultiply(pq);
      if ((mode === M.KICK || mode === M.PUNT) && side < 0) ft.rotateX(-0.6);
    }
    // ---- arms: FK swing, then IK layers (carry, catch reach, throw, block)
    const swingAmp = Math.min(0.95, 0.15 + speed * 0.075);
    for (const [ua, fa, side, off] of [[this.uaL, this.faL, 1, 0.5], [this.uaR, this.faR, -1, 0]] as const) {
      const p = (phase + off) % 1; const sw = Math.sin(p * Math.PI * 2);
      ua.rotation.set(0, 0, side * 0.12); fa.rotation.set(0, 0, 0);
      switch (armPose) {
        case 'swing': ua.rotation.set(-sw * swingAmp, 0, side * 0.15); fa.rotation.set(-(0.5 + speed * 0.07), 0, 0); break;
        case 'idle': ua.rotation.set(-0.08, 0, side * 0.18); fa.rotation.set(-0.35, 0, 0); break;
        case 'up': ua.rotation.set(-2.9 + Math.sin(mt * 9) * 0.2, 0, side * 0.4); fa.rotation.set(-0.3, 0, 0); break;
        case 'dive': ua.rotation.set(-2.6, 0, side * 0.25); fa.rotation.set(-0.2, 0, 0); break;
        case 'truck': ua.rotation.set(side < 0 ? -0.9 : 0.3, 0, side * 0.5); fa.rotation.set(-1.6, 0, 0); break;
        case 'stiff': if (side > 0) { ua.rotation.set(-1.5, 0, 0.35); fa.rotation.set(-0.05, 0, 0); } else { ua.rotation.set(-0.3, 0, -0.2); fa.rotation.set(-1.4, 0, 0); } break;
      }
    }
    this.uaL.updateMatrixWorld(true); this.uaR.updateMatrixWorld(true);
    const fwd = this._w.set(Math.sin(yaw), 0, Math.cos(yaw));
    const chestW = this.chest.getWorldPosition(new THREE.Vector3());
    const pt = (dx: number, dy: number, dz: number) => { const q = new THREE.Vector3(dx, dy, dz); this.chest.localToWorld(q); return q; };
    const elbowPole = (side: number) => pt(side * 0.6, -0.4, -0.6);
    const ik = (side: number, target: THREE.Vector3, w: number, pole?: THREE.Vector3) => {
      if (side > 0) solveTwoBone(this.uaL, this.faL, this.ua, this.fa, target, pole ?? elbowPole(1), w);
      else solveTwoBone(this.uaR, this.faR, this.ua, this.fa, target, pole ?? elbowPole(-1), w);
    };
    switch (armPose) {
      case 'stance': ik(-1, pt(-0.08, -0.62 * H, 0.45 * H), 1); break;
      case 'snap': if (ballPos) { ik(-1, ballPos, 1); ik(1, ballPos.clone().add(new THREE.Vector3(0.05, 0.05, 0)), 0.8); } break;
      case 'qb': ik(-1, pt(0.0, -0.22 * H, 0.2 * H), 1); ik(1, pt(0.03, -0.24 * H, 0.2 * H), 1); break;
      case 'block': ik(1, pt(0.11 * H, 0.02 * H, 0.3 * H), 1, pt(0.6, -0.5, -0.2)); ik(-1, pt(-0.11 * H, 0.02 * H, 0.3 * H), 1, pt(-0.6, -0.5, -0.2)); break;
      case 'hold': if (ballPos) ik(1, ballPos.clone().setY(ballPos.y + 0.12), 1); break;
    }
    // sim-supplied hand targets (ball carry, catch reach, throw)
    const wl = v[o + V.hLw], wr = v[o + V.hRw];
    if (wl > 0.01) ik(1, this._p.set(v[o + V.hLx], v[o + V.hLy], v[o + V.hLz]).clone(), Math.min(1, wl));
    if (wr > 0.01) ik(-1, this._p.set(v[o + V.hRx], v[o + V.hRy], v[o + V.hRz]).clone(), Math.min(1, wr));
    // throwing follow-through
    if (mode === M.THROW && v[o + V.act] > 0.75) { const k = (v[o + V.act] - 0.75) / 0.25; ik(-1, pt(0.15 * H * k, -0.1 * H - k * 0.25 * H, 0.35 * H), 1); }
    // ---- head look-at / torso twist toward targets
    const lw = v[o + V.lookW];
    if (lw > 0.01) {
      const dx = v[o + V.lookX] - chestW.x, dz = v[o + V.lookZ] - chestW.z, dy = v[o + V.lookY] - chestW.y;
      const rel = wrapAngle(Math.atan2(dx, dz) - (yaw + this.spinAngle));
      const tw = clamp(rel, -1.2, 1.2);
      this.chest.rotation.y = tw * 0.45 * lw;
      this.neck.rotation.y = clamp(rel - tw * 0.45, -1.1, 1.1) * lw;
      this.neck.rotation.x = -clamp(Math.atan2(dy, Math.hypot(dx, dz)), -0.8, 0.9) * 0.7 * lw;
      // reaching for a low ball bends the spine
      this.spine.rotation.x += crouch * 0.7;
    } else { this.neck.rotation.set(fall > 0 ? -0.6 * fall : -lean * 0.6, 0, 0); }
    if (mode === M.THROW) { const a = v[o + V.act]; this.chest.rotation.y += (a < 0.6 ? -a / 0.6 * 0.7 : -0.7 + (a - 0.6) * 2.6); }
    this.prevMode = mode;
  }
}
