import * as THREE from 'three';
import { FIELD } from '../sim/constants';
import type { TeamDef } from '../data/teams';

/**
 * Playing surface: a high-resolution canvas-painted field (mowing stripes, yard lines, hash marks,
 * numbers with arrows, painted end zones and midfield mark) on a subdivided plane, plus goalposts,
 * pylons and the surrounding apron. Units are yards; +z is the home team's end zone direction.
 */
const PX = 24; // texture pixels per yard (length)
export interface FieldOpts { home: TeamDef; away: TeamDef; turf: 'grass' | 'artificial'; wet: number; snow: number; anisotropy: number; hiRes: boolean }

function paintField(o: FieldOpts) {
  const L = 120, W = 53.333;
  const s = o.hiRes ? PX : PX * 0.6;
  const c = document.createElement('canvas'); c.width = Math.round(L * s); c.height = Math.round(W * s);
  const g = c.getContext('2d')!;
  const X = (zYd: number) => (zYd + 60) * s; // field length along canvas x
  const Y = (xYd: number) => (xYd + W / 2) * s;
  // grass base with mowing stripes (5-yard bands)
  const base = o.turf === 'grass' ? ['#2f6b2a', '#357632'] : ['#2b6a33', '#2f7238'];
  for (let z = -60; z < 60; z += 5) { g.fillStyle = base[Math.abs(Math.round(z / 5)) % 2]; g.fillRect(X(z), 0, 5 * s + 1, c.height); }
  // fibre noise
  const img = g.getImageData(0, 0, c.width, c.height); const d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = (Math.random() - 0.5) * (o.turf === 'grass' ? 22 : 12); d[i] += n * 0.6; d[i + 1] += n; d[i + 2] += n * 0.4; }
  g.putImageData(img, 0, 0);
  // worn patches between the hashes on grass
  if (o.turf === 'grass') {
    for (let i = 0; i < 40; i++) {
      const z = (Math.random() - 0.5) * 90, x = (Math.random() - 0.5) * 12;
      const gr = g.createRadialGradient(X(z), Y(x), 0, X(z), Y(x), s * (1 + Math.random() * 2.5));
      gr.addColorStop(0, 'rgba(110,90,50,0.22)'); gr.addColorStop(1, 'rgba(110,90,50,0)'); g.fillStyle = gr; g.fillRect(X(z) - 4 * s, Y(x) - 4 * s, 8 * s, 8 * s);
    }
  }
  // end zones
  const ez = (z0: number, t: TeamDef) => {
    g.fillStyle = t.primary; g.globalAlpha = 0.92; g.fillRect(X(z0), 0, 10 * s, c.height); g.globalAlpha = 1;
    g.save(); g.translate(X(z0 + 5), Y(0)); g.rotate(z0 < 0 ? Math.PI / 2 : -Math.PI / 2);
    g.font = `900 ${6.2 * s}px "Arial Black", Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = s * 0.35; g.strokeStyle = t.secondary; g.strokeText(t.name.toUpperCase(), 0, 0);
    g.fillStyle = '#ffffff'; g.fillText(t.name.toUpperCase(), 0, 0); g.restore();
  };
  ez(-60, o.home); ez(50, o.away); // the home team defends -z in the first quarter
  const white = 'rgba(245,245,240,0.95)';
  g.fillStyle = white;
  // boundary (6 ft white border painted outside the sideline)
  const lw = s * 0.11;
  g.fillRect(0, 0, c.width, lw * 1.5); g.fillRect(0, c.height - lw * 1.5, c.width, lw * 1.5); g.fillRect(0, 0, lw * 1.5, c.height); g.fillRect(c.width - lw * 1.5, 0, lw * 1.5, c.height);
  // yard lines every 5, goal lines
  for (let z = -50; z <= 50; z += 5) g.fillRect(X(z) - lw / 2, 0, lw * (z === -50 || z === 50 ? 2 : 1), c.height);
  // hash marks & sideline ticks every yard
  const hash = FIELD.hash; const hl = 0.667 * s;
  for (let z = -49; z <= 49; z++) {
    if (z % 5 === 0) continue;
    for (const x of [-hash, hash]) g.fillRect(X(z) - lw / 2, Y(x) - hl / 2, lw, hl);
    g.fillRect(X(z) - lw / 2, Y(-W / 2) + s * 0.25, lw, hl); g.fillRect(X(z) - lw / 2, Y(W / 2) - s * 0.25 - hl, lw, hl);
    // 9-yard-from-sideline marks
    g.fillRect(X(z) - lw / 2, Y(-W / 2 + 9) - hl * 0.35, lw, hl * 0.7); g.fillRect(X(z) - lw / 2, Y(W / 2 - 9) - hl * 0.35, lw, hl * 0.7);
  }
  // 2-yard PAT line
  for (const z of [-48, 48]) g.fillRect(X(z) - lw / 2, Y(-0.5), lw, s);
  // numbers (tops pointing at the sidelines) with direction arrows
  g.font = `700 ${2 * s}px "Clarendon", "Rockwell", "Georgia", serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let z = -40; z <= 40; z += 10) {
    const yl = 50 - Math.abs(z); const txt = String(yl);
    for (const side of [-1, 1]) {
      g.save(); g.translate(X(z), Y(side * (W / 2 - 12))); g.rotate(side < 0 ? Math.PI : 0);
      g.fillText(txt.split('').join(' '), 0, 0);
      if (yl !== 50) { // arrow pointing toward the nearer goal line
        const ax = (z < 0 ? -1 : 1) * (side < 0 ? -1 : 1) * 1.9 * s;
        g.beginPath(); g.moveTo(ax + Math.sign(ax) * 0.5 * s, -0.25 * s); g.lineTo(ax + Math.sign(ax) * 0.5 * s, 0.25 * s); g.lineTo(ax + Math.sign(ax) * 0.95 * s, 0); g.fill();
      }
      g.restore();
    }
  }
  // midfield mark: neutral league shield
  g.save(); g.translate(X(0), Y(0)); g.globalAlpha = 0.9;
  g.fillStyle = o.home.primary; g.beginPath(); g.arc(0, 0, 3.6 * s, 0, Math.PI * 2); g.fill();
  g.strokeStyle = o.home.secondary; g.lineWidth = 0.3 * s; g.stroke();
  g.rotate(-Math.PI / 2); g.fillStyle = '#fff'; g.font = `900 ${1.7 * s}px "Arial Black", Impact, sans-serif`; g.fillText(o.home.abbr, 0, 0);
  g.restore();
  return c;
}

export class Field {
  group = new THREE.Group();
  material: THREE.MeshStandardMaterial;
  constructor(public o: FieldOpts) {
    const tex = new THREE.CanvasTexture(paintField(o)); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = o.anisotropy;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    // UVs: canvas x = field z, canvas y = field x
    const geo = new THREE.PlaneGeometry(120, 53.333, 1, 1);
    geo.rotateX(-Math.PI / 2); geo.rotateY(Math.PI / 2);
    // after rotation: plane spans x∈[-26.67,26.67], z∈[-60,60]; fix uv so u follows +z and v follows +x
    const pos = geo.attributes.position as THREE.BufferAttribute; const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getZ(i) + 60) / 120, 1 - (pos.getX(i) + 26.6665) / 53.333);
    this.material = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92 - o.wet * 0.45, metalness: 0, envMapIntensity: 0.4 + o.wet });
    if (o.snow > 0) this.material.color.lerp(new THREE.Color('#ffffff'), 0.35 * o.snow);
    const field = new THREE.Mesh(geo, this.material); field.receiveShadow = true; this.group.add(field);
    // apron / sideline area
    const apronMat = new THREE.MeshStandardMaterial({ color: o.turf === 'grass' ? '#2a5a26' : '#24572c', roughness: 0.95 });
    if (o.snow > 0) apronMat.color.lerp(new THREE.Color('#f4f6fa'), 0.75 * o.snow);
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(90, 150).rotateX(-Math.PI / 2), apronMat); apron.position.y = -0.01; apron.receiveShadow = true; this.group.add(apron);
    // team bench areas (painted boxes)
    const benchMat = new THREE.MeshStandardMaterial({ color: '#d9d9d4', roughness: 0.9, transparent: true, opacity: 0.35 });
    for (const sx of [-1, 1]) { const b = new THREE.Mesh(new THREE.PlaneGeometry(4, 50).rotateX(-Math.PI / 2), benchMat); b.position.set(sx * 31, 0.002, 0); this.group.add(b); }
    for (const z of [-1, 1]) this.group.add(this.goalpost(z * 60 - z * 0.0));
    // pylons
    const py = new THREE.MeshStandardMaterial({ color: '#ff6a00', roughness: 0.6, emissive: '#331300' });
    for (const z of [-50, -60, 50, 60]) for (const x of [-FIELD.halfWidth, FIELD.halfWidth]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.5, 0.13), py); m.position.set(x + Math.sign(x) * 0.07, 0.25, z); m.castShadow = true; this.group.add(m);
    }
  }
  goalpost(z: number) {
    const g = new THREE.Group(); const m = new THREE.MeshStandardMaterial({ color: '#f3d21b', roughness: 0.35, metalness: 0.3 });
    const r = 0.06; const sgn = Math.sign(z);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 3.333, 12), m); base.position.set(0, 3.333 / 2, z + sgn * 1.9); g.add(base);
    const goose = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.4, r * 1.4, 1.95, 10), m); goose.rotation.x = Math.PI / 2; goose.position.set(0, 3.333, z + sgn * 0.95); g.add(goose);
    const cross = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 6.167, 10), m); cross.rotation.z = Math.PI / 2; cross.position.set(0, 3.333, z); g.add(cross);
    for (const sx of [-1, 1]) {
      const up = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.8, r * 0.8, 11.667, 10), m); up.position.set(sx * 3.083, 3.333 + 11.667 / 2, z); g.add(up);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 1.4), new THREE.MeshStandardMaterial({ color: '#ff3b1f', side: THREE.DoubleSide })); flag.position.set(sx * 3.083 + 0.08, 15.0 + 0.7 - 0.2, z); g.add(flag);
    }
    // padding
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 2.1, 12), new THREE.MeshStandardMaterial({ color: '#1b2a4a', roughness: 0.8 })); pad.position.set(0, 1.05, z + sgn * 1.9); g.add(pad);
    g.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    return g;
  }
}
