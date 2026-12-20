import * as THREE from 'three';
/** Regulation-shaped football (prolate spheroid lathe, 11 in long), pebbled leather, white laces and stripes. */
export function makeFootball(): THREE.Group {
  const g = new THREE.Group();
  const L = 11 / 36 / 2, R = 3.4 / 36; // half-length & max radius in yards
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 24; i++) { const t = -1 + (2 * i) / 24; const r = R * Math.pow(Math.max(0, 1 - t * t), 0.62); pts.push(new THREE.Vector2(Math.max(r, 0.0015), t * L)); }
  const geo = new THREE.LatheGeometry(pts, 24); geo.rotateX(Math.PI / 2); // long axis along +z
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const x = c.getContext('2d')!;
  x.fillStyle = '#6b3519'; x.fillRect(0, 0, 256, 128);
  for (let i = 0; i < 2600; i++) { x.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,220,180'},${Math.random() * 0.12})`; x.fillRect(Math.random() * 256, Math.random() * 128, 1.5, 1.5); }
  // seams
  x.strokeStyle = 'rgba(30,12,4,0.8)'; x.lineWidth = 1.5; for (const u of [0, 64, 128, 192]) { x.beginPath(); x.moveTo(u, 0); x.lineTo(u, 128); x.stroke(); }
  // stripes near the tips
  x.fillStyle = '#f2efe6'; x.fillRect(0, 14, 256, 6); x.fillRect(0, 108, 256, 6);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.55, sheen: 0.4, clearcoat: 0.15 }));
  m.castShadow = true; g.add(m);
  // laces on top
  const lace = new THREE.MeshStandardMaterial({ color: '#f5f3ea', roughness: 0.6 });
  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.004, L * 0.9), lace); spine.position.y = R * 0.99; g.add(spine);
  for (let i = -3; i <= 4; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.004, 0.004), lace); b.position.set(0, R * 0.985, i * L * 0.11); g.add(b); }
  return g;
}
