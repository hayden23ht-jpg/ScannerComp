import { offFormation, defFormation } from '../playbook/formations';
import { routePoints, ROUTES } from '../playbook/routes';
import { ZONES } from '../playbook/defense';
import type { OffPlay, DefPlay, OffAssign } from '../playbook/types';

/** Play diagram rendering for play-call cards (same route geometry the simulation uses). */
const RCOL: Record<string, string> = { WR1: '#ffd23f', WR2: '#ff5a6a', WR3: '#5aa9ff', WR4: '#3fe0a0', WR5: '#ff9a3c', TE: '#5aa9ff', TE2: '#3fe0a0', RB: '#ff7ad9', FB: '#ff9a3c' };
export function drawOffPlay(c: HTMLCanvasElement, p: OffPlay) {
  const g = c.getContext('2d')!; const W = c.width, H = c.height;
  bg(g, W, H);
  const f = offFormation(p.formation); const flip = p.flipped ? -1 : 1;
  const sx = W / 46, los = H * 0.66; const X = (lat: number) => W / 2 - lat * flip * sx; const Y = (d: number) => los - d * sx;
  // depth lines
  g.strokeStyle = 'rgba(255,255,255,0.08)'; g.lineWidth = 1; for (let d = 5; d <= 25; d += 5) { g.beginPath(); g.moveTo(0, Y(d)); g.lineTo(W, Y(d)); g.stroke(); }
  g.strokeStyle = 'rgba(90,169,255,0.8)'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, los); g.lineTo(W, los); g.stroke();
  for (const a of f.align) {
    const as = p.assign[a.slot] as OffAssign | undefined; const x = X(a.lat), y = Y(-a.depth);
    const col = RCOL[a.slot] ?? '#e6e6e6';
    if (as?.kind === 'route' && as.route) {
      const out = Math.abs(a.lat) > 2.2 ? Math.sign(a.lat) : (as.side ?? 1);
      const pts = routePoints(as.route, as.depth);
      g.strokeStyle = col; g.lineWidth = 2.4; g.beginPath(); g.moveTo(x, y);
      for (const [o, d] of pts) g.lineTo(X(a.lat + o * out), Y(-a.depth + d));
      g.stroke(); const [o, d] = pts[pts.length - 1]; const [o2, d2] = pts[pts.length - 2] ?? [0, 0];
      arrow(g, X(a.lat + o2 * out), Y(-a.depth + d2), X(a.lat + o * out), Y(-a.depth + d), col);
    } else if (as?.kind === 'carry' || (p.run && p.run.carrier === a.slot)) {
      const ax = X((p.run?.aimLat ?? 0) * (p.flipped ? -1 : 1) * flip); g.strokeStyle = '#ff7ad9'; g.lineWidth = 2.6; g.beginPath(); g.moveTo(x, y); g.lineTo(ax, Y(1)); g.lineTo(ax, Y(5)); g.stroke(); arrow(g, ax, Y(1), ax, Y(5), '#ff7ad9');
    } else if (as?.kind === 'runblock' || as?.kind === 'lead' || as?.kind === 'passpro' || as?.kind === 'screenblock') {
      g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 1.6; g.beginPath(); const dy = as.kind === 'passpro' ? 1.2 : -1.4; g.moveTo(x, y); g.lineTo(x, Y(-a.depth - dy)); g.stroke();
      g.beginPath(); g.moveTo(x - 4, Y(-a.depth - dy)); g.lineTo(x + 4, Y(-a.depth - dy)); g.stroke();
    }
    g.fillStyle = a.slot === 'QB' ? '#ffffff' : col; g.beginPath(); g.arc(x, y, a.slot.match(/^(LT|LG|C|RG|RT)$/) ? 4.5 : 5.5, 0, Math.PI * 2); g.fill();
  }
}
export function drawDefPlay(c: HTMLCanvasElement, p: DefPlay) {
  const g = c.getContext('2d')!; const W = c.width, H = c.height; bg(g, W, H);
  const f = defFormation(p.formation); const sx = W / 46, los = H * 0.78; const X = (lat: number) => W / 2 + lat * sx; const Y = (d: number) => los - d * sx;
  g.strokeStyle = 'rgba(90,169,255,0.8)'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, los); g.lineTo(W, los); g.stroke();
  for (const a of f.align) {
    const as = p.assign[a.slot]; const x = X(a.lat), y = Y(a.depth);
    if (as?.kind === 'zone') {
      const z = ZONES[as.zone]; const col = z.deep ? 'rgba(90,169,255,0.35)' : /hook|curl|tampa/.test(as.zone) ? 'rgba(255,210,63,0.35)' : 'rgba(127,90,255,0.35)';
      g.fillStyle = col; g.beginPath(); g.ellipse(X(z.lat), Y(z.depth), z.r * sx * 0.9, z.r * sx * 0.55, 0, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.35)'; g.beginPath(); g.moveTo(x, y); g.lineTo(X(z.lat), Y(z.depth)); g.stroke();
    } else if (as?.kind === 'rush') {
      g.strokeStyle = !/^(LE|RE|DT)/.test(a.slot) ? '#ff4b4b' : 'rgba(255,120,120,0.7)'; g.lineWidth = 2.2; g.beginPath(); g.moveTo(x, y); g.lineTo(x * 0.7 + W / 2 * 0.3, Y(-2.5)); g.stroke(); arrow(g, x, y, x * 0.7 + W / 2 * 0.3, Y(-2.5), g.strokeStyle as string);
    } else if (as?.kind === 'man') {
      g.strokeStyle = 'rgba(255,255,255,0.65)'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(x, y); g.lineTo(x, Y(-1)); g.stroke(); g.setLineDash([]);
    } else if (as?.kind === 'spy') { g.strokeStyle = '#ff9a3c'; g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.stroke(); }
    g.fillStyle = '#e6e6e6'; g.font = 'bold 10px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.save(); g.translate(x, y); g.fillText('✕', 0, 0); g.restore();
  }
}
function bg(g: CanvasRenderingContext2D, W: number, H: number) {
  const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#163a22'); gr.addColorStop(1, '#0e2616'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
}
function arrow(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, col: string) {
  const a = Math.atan2(y1 - y0, x1 - x0); g.fillStyle = col; g.beginPath(); g.moveTo(x1 + Math.cos(a) * 6, y1 + Math.sin(a) * 6);
  g.lineTo(x1 + Math.cos(a + 2.5) * 6, y1 + Math.sin(a + 2.5) * 6); g.lineTo(x1 + Math.cos(a - 2.5) * 6, y1 + Math.sin(a - 2.5) * 6); g.fill();
}
export const routeColor = (name: string) => ROUTES[name as keyof typeof ROUTES]?.color ?? '#fff';
