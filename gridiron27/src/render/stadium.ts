import * as THREE from 'three';
import type { TeamDef } from '../data/teams';

/**
 * Stadium bowl: tiered seating around a rounded-rectangle footprint, a GPU-animated instanced
 * crowd (per-fan colour, phase and energy; reacts to the "excitement" uniform), LED ribbon boards,
 * jumbotrons driven by a canvas, light rigs and an optional dome / retractable roof.
 */
export interface StadiumOpts { home: TeamDef; away: TeamDef; type: 'outdoor' | 'dome' | 'retractable'; roofClosed: boolean; crowd: number; night: boolean }

/** point on a rounded rectangle (half-extents a,b, corner radius r) at parameter t∈[0,1) */
function rrPoint(a: number, b: number, r: number, t: number, out: THREE.Vector2) {
  const sx = a - r, sz = b - r; const straightX = 2 * sx, straightZ = 2 * sz, arc = Math.PI * r / 2;
  const P = 2 * straightX + 2 * straightZ + 4 * arc; let d = ((t % 1) + 1) % 1 * P;
  const segs: [number, (u: number) => [number, number]][] = [
    [straightZ, u => [a, -sz + u * straightZ]], [arc, u => [sx + Math.cos(u / arc * Math.PI / 2) * r, sz + Math.sin(u / arc * Math.PI / 2) * r]],
    [straightX, u => [sx - u * straightX / 1, b]], [arc, u => [-sx - Math.sin(u / arc * Math.PI / 2) * r, sz + Math.cos(u / arc * Math.PI / 2) * r]],
    [straightZ, u => [-a, sz - u * straightZ]], [arc, u => [-sx - Math.cos(u / arc * Math.PI / 2) * r, -sz - Math.sin(u / arc * Math.PI / 2) * r]],
    [straightX, u => [-sx + u * straightX, -b]], [arc, u => [sx + Math.sin(u / arc * Math.PI / 2) * r, -sz - Math.cos(u / arc * Math.PI / 2) * r]],
  ];
  for (const [len, f] of segs) { if (d <= len) { const [x, z] = f(d); return out.set(x, z); } d -= len; }
  return out.set(a, 0);
}
function perimeter(a: number, b: number, r: number) { return 2 * 2 * (a - r) + 2 * 2 * (b - r) + 2 * Math.PI * r; }

interface Tier { a: number; b: number; r: number; y0: number; rows: number; rise: number; run: number }

export class Stadium {
  group = new THREE.Group();
  crowd: THREE.InstancedMesh | null = null;
  crowdUniforms = { uTime: { value: 0 }, uExcite: { value: 0.2 } };
  boardCanvas: HTMLCanvasElement; boardTex: THREE.CanvasTexture;
  ribbonTex: THREE.CanvasTexture;
  lights: THREE.Object3D[] = [];
  private seats: { pos: THREE.Vector3; yaw: number }[] = [];
  constructor(public o: StadiumOpts) {
    const tiers: Tier[] = [
      { a: 40, b: 76, r: 18, y0: 1.2, rows: 26, rise: 0.42, run: 0.95 },
      { a: 68, b: 104, r: 30, y0: 18, rows: 20, rise: 0.62, run: 0.95 },
    ];
    const concrete = new THREE.MeshStandardMaterial({ color: '#3f434b', roughness: 0.92 });
    const seatMat = new THREE.MeshStandardMaterial({ color: o.home.primary, roughness: 0.7 });
    for (const t of tiers) this.buildTier(t, concrete, seatMat);
    // podium wall around the field with padding
    const wall = this.ringStrip(39.4, 75.4, 17.4, 0, 1.25, new THREE.MeshStandardMaterial({ color: o.home.primary, roughness: 0.6 }));
    this.group.add(wall);
    // LED ribbon boards on tier fascias
    const rc = document.createElement('canvas'); rc.width = 2048; rc.height = 64; this.paintRibbon(rc);
    this.ribbonTex = new THREE.CanvasTexture(rc); this.ribbonTex.wrapS = THREE.RepeatWrapping; this.ribbonTex.colorSpace = THREE.SRGBColorSpace; this.ribbonTex.repeat.x = 6;
    const ribbonMat = new THREE.MeshBasicMaterial({ map: this.ribbonTex, toneMapped: false });
    this.group.add(this.ringStrip(67.5, 103.5, 29.5, 16.4, 1.4, ribbonMat));
    // jumbotrons above both end zones
    this.boardCanvas = document.createElement('canvas'); this.boardCanvas.width = 1024; this.boardCanvas.height = 512;
    this.boardTex = new THREE.CanvasTexture(this.boardCanvas); this.boardTex.colorSpace = THREE.SRGBColorSpace;
    for (const z of [-1, 1]) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(40, 20, 1.2), new THREE.MeshStandardMaterial({ color: '#16181c', roughness: 0.5, metalness: 0.4 }));
      frame.position.set(0, 46, z * 118); this.group.add(frame);
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(38, 18), new THREE.MeshBasicMaterial({ map: this.boardTex, toneMapped: false }));
      screen.position.set(0, 46, z * 118 - z * 0.65); screen.rotation.y = z > 0 ? Math.PI : 0; this.group.add(screen);
      const pole = new THREE.Mesh(new THREE.BoxGeometry(2, 36, 2), concrete); pole.position.set(0, 18, z * 120); this.group.add(pole);
    }
    this.updateBoard(['GRIDIRON 27', '', '']);
    // light rigs on the rim
    const lightMat = new THREE.MeshBasicMaterial({ color: '#fffbe8', toneMapped: false });
    const rigMat = new THREE.MeshStandardMaterial({ color: '#2c2f35', metalness: 0.6, roughness: 0.4 });
    const v = new THREE.Vector2();
    const rim = { a: 70, b: 106, r: 31 };
    const roof = o.type === 'dome' || (o.type === 'retractable' && o.roofClosed);
    for (let i = 0; i < 16; i++) {
      rrPoint(rim.a, rim.b, rim.r, i / 16 + 0.03, v);
      const rig = new THREE.Group(); rig.position.set(v.x, roof ? 44 : 40, v.y);
      rig.lookAt(0, 0, 0);
      const back = new THREE.Mesh(new THREE.BoxGeometry(9, 4.2, 0.6), rigMat); rig.add(back);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 6; c++) { const l = new THREE.Mesh(new THREE.CircleGeometry(0.55, 10), lightMat); l.position.set(-3.6 + c * 1.45, -1.3 + r * 1.3, 0.35); rig.add(l); }
      if (!roof) { const mast = new THREE.Mesh(new THREE.BoxGeometry(0.8, 22, 0.8), rigMat); mast.position.set(0, -12, -0.6); rig.add(mast); }
      this.group.add(rig); this.lights.push(rig);
    }
    if (o.type !== 'outdoor') this.buildRoof(o.type === 'retractable' && !o.roofClosed);
    if (o.crowd > 0) this.buildCrowd(o.crowd);
    // sideline benches
    const bench = new THREE.MeshStandardMaterial({ color: '#3a3f47', roughness: 0.6, metalness: 0.2 });
    for (const sx of [-1, 1]) for (let i = -2; i <= 2; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.5, 7), bench); b.position.set(sx * 34.5, 0.25, i * 8); b.castShadow = true; this.group.add(b); }
  }
  private ringStrip(a: number, b: number, r: number, y: number, h: number, m: THREE.Material) {
    const n = 220; const pos: number[] = []; const uv: number[] = []; const idx: number[] = []; const v = new THREE.Vector2();
    const P = perimeter(a, b, r);
    for (let i = 0; i <= n; i++) { rrPoint(a, b, r, i / n, v); pos.push(v.x, y, v.y, v.x, y + h, v.y); uv.push(i / n * P / 40, 0, i / n * P / 40, 1); if (i < n) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, m); (m as THREE.MeshStandardMaterial).side = THREE.DoubleSide; return mesh;
  }
  private buildTier(t: Tier, concrete: THREE.Material, seatMat: THREE.Material) {
    // stepped profile: every row is a tread + riser, extruded around the rounded rectangle
    const n = 200; const pos: number[] = []; const idx: number[] = []; const v = new THREE.Vector2(); const nrm = new THREE.Vector2();
    const prof: [number, number][] = [];
    for (let r = 0; r < t.rows; r++) { const off = r * t.run, y = t.y0 + r * t.rise; prof.push([off, y], [off, y + t.rise], [off + t.run, y + t.rise]); }
    const cols = prof.length;
    for (let i = 0; i <= n; i++) {
      const tt = i / n; rrPoint(t.a, t.b, t.r, tt, v); rrPoint(t.a, t.b, t.r, tt + 0.001, nrm); nrm.sub(v).normalize(); // tangent
      const out = new THREE.Vector2(nrm.y, -nrm.x); // outward normal (clockwise param)
      if (out.dot(v) < 0) out.negate();
      for (const [off, y] of prof) pos.push(v.x + out.x * off, y, v.y + out.y * off);
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < cols - 1; j++) { const a = i * cols + j, b = a + cols; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, concrete); m.receiveShadow = true; (concrete as THREE.MeshStandardMaterial).side = THREE.DoubleSide; this.group.add(m);
    // seat bands: store seat positions for the crowd
    const P = perimeter(t.a, t.b, t.r); const perRow = Math.floor(P / 0.62);
    for (let r = 0; r < t.rows; r++) {
      for (let k = 0; k < perRow; k++) {
        const tt = k / perRow; rrPoint(t.a, t.b, t.r, tt, v); rrPoint(t.a, t.b, t.r, tt + 0.001, nrm); nrm.sub(v).normalize();
        const out = new THREE.Vector2(nrm.y, -nrm.x); if (out.dot(v) < 0) out.negate();
        const off = r * t.run + t.run * 0.55, y = t.y0 + (r + 1) * t.rise;
        this.seats.push({ pos: new THREE.Vector3(v.x + out.x * off, y, v.y + out.y * off), yaw: Math.atan2(-out.x, -out.y) });
      }
    }
    // coloured seat strip on each row (visible where the crowd is sparse)
    void seatMat;
  }
  private buildCrowd(count: number) {
    // a fan: torso + head + arms merged into one low-poly geometry with a per-vertex "upper" weight
    const parts: THREE.BufferGeometry[] = [];
    const torso = new THREE.CylinderGeometry(0.16, 0.19, 0.55, 6); torso.translate(0, 0.42, 0); parts.push(torso);
    const head = new THREE.SphereGeometry(0.11, 6, 5); head.translate(0, 0.82, 0); parts.push(head);
    const legs = new THREE.BoxGeometry(0.34, 0.2, 0.42); legs.translate(0, 0.1, -0.12); parts.push(legs);
    for (const sx of [-1, 1]) { const arm = new THREE.CylinderGeometry(0.05, 0.05, 0.5, 5); arm.translate(sx * 0.23, 0.42, 0); parts.push(arm); }
    const merged = mergeGeos(parts);
    const ph = new Float32Array(count), ex = new Float32Array(count);
    const mat = new THREE.MeshLambertMaterial({ vertexColors: false });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.crowdUniforms.uTime; sh.uniforms.uExcite = this.crowdUniforms.uExcite;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
        attribute float aPhase; attribute float aEnergy; uniform float uTime; uniform float uExcite;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        float e = clamp(uExcite * aEnergy, 0.0, 1.0);
        float bob = sin(uTime * (2.0 + aEnergy * 3.0) + aPhase * 6.283) * 0.04;
        float stand = smoothstep(0.25, 0.7, e);
        float jump = max(0.0, sin(uTime * 7.0 + aPhase * 30.0)) * smoothstep(0.75, 1.0, e) * 0.18;
        transformed.y += bob + stand * 0.35 * step(0.15, position.y) + jump;
        // raise arms when excited
        if (abs(position.x) > 0.2 && position.y > 0.2) { transformed.y += e * 0.45; transformed.x *= 1.0 - e * 0.3; }`);
    };
    const n = Math.min(count, this.seats.length);
    const inst = new THREE.InstancedMesh(merged, mat, n);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    const col = new THREE.Color();
    const home = [this.o.home.primary, this.o.home.secondary, this.o.home.accent];
    const away = [this.o.away.primary, this.o.away.secondary];
    const neutral = ['#2b2b2b', '#e8e8e8', '#5a6b7c', '#7c5a3a', '#3b4f2e', '#8a8a8a'];
    // pick seats evenly (fills the bowl at any density)
    const step = this.seats.length / n;
    for (let i = 0; i < n; i++) {
      const s = this.seats[Math.floor(i * step + Math.random() * step * 0.8)] ?? this.seats[i];
      q.setFromAxisAngle(up, s.yaw + (Math.random() - 0.5) * 0.3);
      const k = 0.92 + Math.random() * 0.16; sc.set(k, k * (0.92 + Math.random() * 0.16), k);
      m4.compose(s.pos, q, sc); inst.setMatrixAt(i, m4);
      const r = Math.random(); const awaySection = s.pos.z > 60 && s.pos.x > 0;
      col.set(r < 0.62 ? (awaySection ? away : home)[Math.floor(Math.random() * (awaySection ? 2 : 3))] : r < 0.75 ? away[Math.floor(Math.random() * 2)] : neutral[Math.floor(Math.random() * neutral.length)]);
      col.offsetHSL(0, 0, (Math.random() - 0.5) * 0.12); inst.setColorAt(i, col);
      ph[i] = Math.random(); ex[i] = 0.6 + Math.random() * 0.8;
    }
    inst.geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(ph, 1));
    inst.geometry.setAttribute('aEnergy', new THREE.InstancedBufferAttribute(ex, 1));
    inst.frustumCulled = false;
    this.crowd = inst; this.group.add(inst);
  }
  private buildRoof(open: boolean) {
    const shape = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 16, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#c9ccd2', roughness: 0.85, side: THREE.BackSide }));
    shape.scale.set(98, 34, 134); shape.position.y = 30; this.group.add(shape);
    // trusses
    const tm = new THREE.MeshStandardMaterial({ color: '#8a8f98', metalness: 0.5, roughness: 0.5 });
    for (let i = -5; i <= 5; i++) { const t = new THREE.Mesh(new THREE.TorusGeometry(1, 0.004, 4, 64, Math.PI), tm); t.scale.set(98, 34, 1); t.position.set(0, 30, i * 22); this.group.add(t); }
    if (open) shape.material = new THREE.MeshStandardMaterial({ color: '#c9ccd2', roughness: 0.85, side: THREE.BackSide, alphaMap: openingMask(), transparent: true, alphaTest: 0.5 });
  }
  private paintRibbon(c: HTMLCanvasElement) {
    const g = c.getContext('2d')!; const h = this.o.home;
    g.fillStyle = '#05070b'; g.fillRect(0, 0, c.width, c.height);
    const msgs = [`${h.city.toUpperCase()} ${h.name.toUpperCase()}`, 'GRIDIRON 27', 'MAKE SOME NOISE', `${h.stadium.name.toUpperCase()}`];
    let x = 10; g.font = '900 40px "Arial Black", Impact, sans-serif'; g.textBaseline = 'middle';
    for (let i = 0; x < c.width; i++) {
      const m = msgs[i % msgs.length]; g.fillStyle = i % 2 ? h.secondary : h.accent; g.fillText(m, x, 34); x += g.measureText(m).width + 30;
      g.fillStyle = h.primary; g.fillRect(x, 8, 12, 48); x += 42;
    }
  }
  updateBoard(lines: string[], accent?: string) {
    const g = this.boardCanvas.getContext('2d')!; const W = this.boardCanvas.width, H = this.boardCanvas.height;
    const grd = g.createLinearGradient(0, 0, 0, H); grd.addColorStop(0, '#0b1020'); grd.addColorStop(1, '#02040a'); g.fillStyle = grd; g.fillRect(0, 0, W, H);
    g.fillStyle = accent ?? this.o.home.primary; g.fillRect(0, 0, W, 18); g.fillRect(0, H - 18, W, 18);
    g.textAlign = 'center'; g.fillStyle = '#fff';
    g.font = '900 110px "Arial Black", Impact, sans-serif'; g.fillText(lines[0] ?? '', W / 2, 170);
    g.font = '700 64px Arial, sans-serif'; g.fillStyle = '#d6e2ff'; g.fillText(lines[1] ?? '', W / 2, 300);
    g.font = '600 52px Arial, sans-serif'; g.fillStyle = '#ffd23f'; g.fillText(lines[2] ?? '', W / 2, 410);
    // LED pixel grid
    g.fillStyle = 'rgba(0,0,0,0.25)'; for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1); for (let x = 0; x < W; x += 4) g.fillRect(x, 0, 1, H);
    this.boardTex.needsUpdate = true;
  }
  update(dt: number, t: number, excitement: number) {
    this.crowdUniforms.uTime.value = t;
    this.crowdUniforms.uExcite.value += (excitement - this.crowdUniforms.uExcite.value) * Math.min(1, dt * 2.5);
    this.ribbonTex.offset.x = (this.ribbonTex.offset.x + dt * 0.02) % 1;
  }
}
function openingMask() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#000'; g.fillRect(0, 86, 128, 42);
  return new THREE.CanvasTexture(c);
}
function mergeGeos(gs: THREE.BufferGeometry[]) {
  let total = 0, totalIdx = 0; const ng = gs.map(g => g.index ? g : g);
  for (const g of ng) { total += g.attributes.position.count; totalIdx += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3); const idx: number[] = []; let o = 0;
  for (const g of ng) {
    pos.set(g.attributes.position.array as Float32Array, o * 3); nor.set(g.attributes.normal.array as Float32Array, o * 3);
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + o); else for (let i = 0; i < g.attributes.position.count; i++) idx.push(i + o);
    o += g.attributes.position.count;
  }
  void totalIdx;
  const m = new THREE.BufferGeometry(); m.setAttribute('position', new THREE.BufferAttribute(pos, 3)); m.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); m.setIndex(idx); return m;
}
