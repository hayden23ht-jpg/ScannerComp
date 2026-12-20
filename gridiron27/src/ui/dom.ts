/** Tiny DOM helpers for the HTML overlay UI. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, any> = {}, ...kids: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') e.innerHTML = v; else e.setAttribute(k, String(v));
  }
  for (const c of kids) if (c !== null && c !== undefined && c !== false) e.append(typeof c === 'string' ? document.createTextNode(c) : c);
  return e;
}
export const $ = (sel: string, root: ParentNode = document) => root.querySelector(sel) as HTMLElement | null;
export function clear(e: HTMLElement) { while (e.firstChild) e.removeChild(e.firstChild); return e; }
export function teamBadge(t: { abbr: string; primary: string; secondary: string; accent: string }, size = 56) {
  const c = document.createElement('canvas'); c.width = c.height = size * 2; c.style.width = c.style.height = `${size}px`;
  const g = c.getContext('2d')!; const r = size;
  // shield
  g.fillStyle = t.primary; g.strokeStyle = t.accent; g.lineWidth = size * 0.08;
  g.beginPath(); g.moveTo(r, size * 0.12); g.lineTo(size * 1.78, size * 0.4); g.lineTo(size * 1.66, size * 1.2); g.quadraticCurveTo(r * 1.4, size * 1.75, r, size * 1.9); g.quadraticCurveTo(r * 0.6, size * 1.75, size * 0.34, size * 1.2); g.lineTo(size * 0.22, size * 0.4); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = t.secondary; g.font = `900 ${size * (t.abbr.length > 2 ? 0.62 : 0.78)}px "Arial Black", Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(t.abbr, r, size * 1.02);
  return c;
}
export function downloadText(name: string, text: string) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
