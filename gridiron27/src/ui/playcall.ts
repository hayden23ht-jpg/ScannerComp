import { h, clear } from './dom';
import { drawOffPlay, drawDefPlay } from './playart';
import type { OffPlay, DefPlay } from '../playbook/types';
import { offFormation, defFormation } from '../playbook/formations';
import type { Input, VPad } from '../core/input';
import { GLYPH_COLOR } from '../core/input';

export interface PCItem { id: string; name: string; sub: string; off?: OffPlay; def?: DefPlay; special?: string; coach?: boolean }
export interface PCCategory { name: string; items: PCItem[] }

/**
 * Play-call screen: categories (tabs) and three play cards per page, navigable by pad, keyboard
 * or mouse. Cards draw the real play art from the formation + assignment data.
 */
export class PlayCallUI {
  el: HTMLElement; cat = 0; page = 0; sel = 0; done = false; formFilter = 'All';
  private forms: string[] = ['All'];
  constructor(private root: HTMLElement, private title: string, private cats: PCCategory[], private input: Input, private padIdx: 0 | 1, private onPick: (it: PCItem) => void, private sound: (k: 'move' | 'ok') => void) {
    this.el = h('div', { class: 'pc' });
    const fams = new Set<string>(); for (const c of cats) for (const it of c.items) { const f = it.off ? offFormation(it.off.formation).family : it.def ? defFormation(it.def.formation).family : null; if (f) fams.add(f); }
    this.forms = ['All', ...fams];
    root.appendChild(this.el); this.render();
  }
  private items() {
    const c = this.cats[this.cat]; if (!c) return [];
    if (this.formFilter === 'All' || c.name === 'Coach' || c.name === 'Special') return c.items;
    return c.items.filter(it => (it.off ? offFormation(it.off.formation).family : it.def ? defFormation(it.def.formation).family : '') === this.formFilter);
  }
  render() {
    clear(this.el);
    const items = this.items(); const pages = Math.max(1, Math.ceil(items.length / 3)); this.page = Math.min(this.page, pages - 1);
    const tabs = h('div', { class: 'tabs' }, ...this.cats.map((c, i) => h('div', { class: `tab ${i === this.cat ? 'sel' : ''}`, onclick: () => { this.cat = i; this.page = 0; this.sel = 0; this.render(); } }, c.name)));
    const glyph = (b: 'LB' | 'RB' | 'UP' | 'DOWN' | 'SELECT') => this.input.glyph(this.padIdx, b);
    this.el.append(h('div', { class: 'hdr' },
      h('div', {}, h('div', { class: 'who' }, this.title), h('div', { class: 'title' }, 'Play Call')),
      tabs,
      h('div', { class: 'pager' }, `Formation: ${this.formFilter}  [${glyph('SELECT')}]  ·  Page ${this.page + 1}/${pages}  [${glyph('LB')}/${glyph('RB')}]  ·  Category [${glyph('UP')}/${glyph('DOWN')}]`)));
    const cards = h('div', { class: 'cards' });
    const btns: ('X' | 'A' | 'B')[] = ['X', 'A', 'B'];
    for (let i = 0; i < 3; i++) {
      const it = items[this.page * 3 + i];
      if (!it) { cards.append(h('div', { class: 'card', style: { opacity: '0.15' } })); continue; }
      const cv = h('canvas', { width: 360, height: 190 }) as HTMLCanvasElement;
      if (it.off) drawOffPlay(cv, it.off); else if (it.def) drawDefPlay(cv, it.def); else specialArt(cv, it.special!);
      const b = btns[i];
      cards.append(h('div', { class: `card ${i === this.sel ? 'sel' : ''}`, onclick: () => this.pick(it), onmouseenter: () => { this.sel = i; this.highlight(); } },
        cv, h('div', { class: 'nm' }, it.name), h('div', { class: 'fm' }, it.sub),
        h('div', { class: 'btn', style: { borderColor: GLYPH_COLOR[b] ?? '#fff', color: GLYPH_COLOR[b] ?? '#fff' } }, this.input.glyph(this.padIdx, b)),
        it.coach ? h('div', { class: 'coach' }, 'COACH PICK') : null));
    }
    this.el.append(cards);
  }
  private highlight() { [...this.el.querySelectorAll('.card')].forEach((c, i) => c.classList.toggle('sel', i === this.sel)); }
  pick(it: PCItem) { if (this.done) return; this.done = true; this.sound('ok'); this.el.remove(); this.onPick(it); }
  update() {
    if (this.done) return;
    const p: VPad = this.input.pads[this.padIdx];
    const items = this.items(); const pages = Math.max(1, Math.ceil(items.length / 3));
    const stickX = p.lx > 0.6 ? 1 : p.lx < -0.6 ? -1 : 0;
    if (stickX !== this.lastStick && stickX !== 0) { this.sel = (this.sel + stickX + 3) % 3; this.sound('move'); this.highlight(); }
    this.lastStick = stickX;
    if (p.pressed.has('LEFT')) { this.sel = (this.sel + 2) % 3; this.sound('move'); this.highlight(); }
    if (p.pressed.has('RIGHT')) { this.sel = (this.sel + 1) % 3; this.sound('move'); this.highlight(); }
    if (p.pressed.has('RB')) { this.page = (this.page + 1) % pages; this.sound('move'); this.render(); }
    if (p.pressed.has('LB')) { this.page = (this.page - 1 + pages) % pages; this.sound('move'); this.render(); }
    if (p.pressed.has('DOWN')) { this.cat = (this.cat + 1) % this.cats.length; this.page = 0; this.sound('move'); this.render(); }
    if (p.pressed.has('UP')) { this.cat = (this.cat - 1 + this.cats.length) % this.cats.length; this.page = 0; this.sound('move'); this.render(); }
    if (p.pressed.has('SELECT')) { const i = this.forms.indexOf(this.formFilter); this.formFilter = this.forms[(i + 1) % this.forms.length]; this.page = 0; this.sound('move'); this.render(); }
    const direct: Record<string, number> = { X: 0, A: 1, B: 2 };
    for (const [b, i] of Object.entries(direct)) if (p.pressed.has(b as any)) { const it = items[this.page * 3 + i]; if (it) { this.pick(it); return; } }
    if (p.pressed.has('Y')) { const it = items[this.page * 3 + this.sel]; if (it) this.pick(it); }
  }
  private lastStick = 0;
  destroy() { this.done = true; this.el.remove(); }
}
function specialArt(c: HTMLCanvasElement, kind: string) {
  const g = c.getContext('2d')!; const W = c.width, H = c.height;
  const gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, '#1c2a46'); gr.addColorStop(1, '#0b1222'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(255,255,255,0.85)'; g.font = '900 34px Arial Black, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const icon: Record<string, string> = { punt: '⤴ PUNT', fg: '⊢ FIELD GOAL', 'pat-kick': '⊢ EXTRA POINT', 'pat-two': '② GO FOR TWO', kickoff: '⤴ KICKOFF', onside: '↯ ONSIDE', kneel: '↓ KNEEL' };
  g.fillText(icon[kind] ?? kind.toUpperCase(), W / 2, H / 2);
}
