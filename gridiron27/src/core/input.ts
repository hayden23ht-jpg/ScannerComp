/**
 * Unified input: remappable keyboard + standard-mapping gamepads (PS5 DualSense / Xbox).
 * Produces per-player virtual pads with analog sticks and edge-detected buttons.
 * Two local players: P1 = keyboard or first gamepad, P2 = second gamepad (or keyboard if P1 uses a pad).
 */
export type Btn = 'A' | 'B' | 'X' | 'Y' | 'LB' | 'RB' | 'LT' | 'RT' | 'START' | 'SELECT' | 'LS' | 'RS' | 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';
export const BUTTONS: Btn[] = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'START', 'SELECT', 'LS', 'RS', 'UP', 'DOWN', 'LEFT', 'RIGHT'];
/** standard gamepad mapping indices */
const PAD_INDEX: Record<Btn, number> = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, SELECT: 8, START: 9, LS: 10, RS: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
export const GLYPHS: Record<'ps' | 'xbox' | 'kb', Partial<Record<Btn, string>>> = {
  ps: { A: '✕', B: '○', X: '□', Y: '△', LB: 'L1', RB: 'R1', LT: 'L2', RT: 'R2', START: 'OPTIONS', SELECT: 'CREATE', LS: 'L3', RS: 'R3' },
  xbox: { A: 'A', B: 'B', X: 'X', Y: 'Y', LB: 'LB', RB: 'RB', LT: 'LT', RT: 'RT', START: 'MENU', SELECT: 'VIEW', LS: 'LS', RS: 'RS' },
  kb: {},
};
export const GLYPH_COLOR: Partial<Record<Btn, string>> = { A: '#5aa9ff', B: '#ff5a6a', X: '#ff7ad9', Y: '#3fe0a0', RB: '#ffd23f' };

export type KeyMap = Record<Btn | 'MUP' | 'MDOWN' | 'MLEFT' | 'MRIGHT' | 'RSUP' | 'RSDOWN' | 'RSLEFT' | 'RSRIGHT', string[]>;
export const DEFAULT_KEYS: KeyMap = {
  MUP: ['KeyW', 'ArrowUp'], MDOWN: ['KeyS', 'ArrowDown'], MLEFT: ['KeyA', 'ArrowLeft'], MRIGHT: ['KeyD', 'ArrowRight'],
  RSUP: ['KeyT'], RSDOWN: ['KeyG'], RSLEFT: ['KeyF'], RSRIGHT: ['KeyH'],
  A: ['KeyJ', 'Digit1', 'Space'], B: ['KeyK', 'Digit2'], X: ['KeyU', 'Digit3'], Y: ['KeyI', 'Digit4'], RB: ['KeyL', 'Digit5'],
  LB: ['KeyQ'], LT: ['ControlLeft', 'KeyC'], RT: ['ShiftLeft', 'ShiftRight'], START: ['Escape', 'Enter'], SELECT: ['Tab'],
  LS: ['KeyV'], RS: ['KeyB'], UP: ['KeyR', 'PageUp'], DOWN: ['KeyN', 'PageDown'], LEFT: ['KeyZ', 'Comma'], RIGHT: ['KeyX', 'Period'],
};
export interface VPad {
  lx: number; ly: number; rx: number; ry: number; // ly: +1 = up / forward
  down: Set<Btn>; pressed: Set<Btn>; released: Set<Btn>; holdT: Map<Btn, number>; releasedHold: Map<Btn, number>;
  rsFlick: 'up' | 'down' | 'left' | 'right' | null;
  kind: 'kb' | 'ps' | 'xbox' | 'none';
  connected: boolean;
}
const newPad = (): VPad => ({ lx: 0, ly: 0, rx: 0, ry: 0, down: new Set(), pressed: new Set(), released: new Set(), holdT: new Map(), releasedHold: new Map(), rsFlick: null, kind: 'none', connected: false });

export class Input {
  keys = new Set<string>(); keyMap: KeyMap; deadzone = 0.18;
  pads: [VPad, VPad] = [newPad(), newPad()];
  private prevDown: [Set<Btn>, Set<Btn>] = [new Set(), new Set()];
  private rsPrev: [number, number] = [0, 0];
  onDisconnect: ((i: number) => void) | null = null; onConnect: ((i: number, id: string) => void) | null = null;
  lastDevice: 'kb' | 'pad' = 'kb';
  private padIds: (string | null)[] = [null, null, null, null];
  constructor(keyMap?: Partial<KeyMap>) {
    this.keyMap = { ...DEFAULT_KEYS, ...(keyMap ?? {}) };
    window.addEventListener('keydown', e => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(e.code); this.lastDevice = 'kb';
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', e => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('gamepadconnected', e => { this.onConnect?.((e as GamepadEvent).gamepad.index, (e as GamepadEvent).gamepad.id); });
    window.addEventListener('gamepaddisconnected', e => { this.onDisconnect?.((e as GamepadEvent).gamepad.index); });
  }
  private kbDown(k: keyof KeyMap) { return this.keyMap[k].some(c => this.keys.has(c)); }
  /** Poll devices; call once per rendered frame. */
  poll(dt: number) {
    const gps = (navigator.getGamepads ? [...navigator.getGamepads()] : []).filter((g): g is Gamepad => !!g && g.connected);
    // assignment: P1 = first pad (if any) else keyboard; P2 = second pad, or keyboard if P1 took a pad
    const p1Pad = gps[0] ?? null, p2Pad = gps[1] ?? null;
    this.fill(0, p1Pad, !p1Pad || this.lastDevice === 'kb', dt);
    this.fill(1, p2Pad, !!p1Pad && !p2Pad && false, dt);
    for (let i = 0; i < 4; i++) { const id = gps[i]?.id ?? null; if (this.padIds[i] && !id) this.onDisconnect?.(i); this.padIds[i] = id; }
  }
  private fill(i: 0 | 1, gp: Gamepad | null, useKb: boolean, dt: number) {
    const p = this.pads[i]; const down = new Set<Btn>();
    let lx = 0, ly = 0, rx = 0, ry = 0;
    if (gp) {
      const dz = (v: number) => (Math.abs(v) < this.deadzone ? 0 : (v - Math.sign(v) * this.deadzone) / (1 - this.deadzone));
      lx = dz(gp.axes[0] ?? 0); ly = -dz(gp.axes[1] ?? 0); rx = dz(gp.axes[2] ?? 0); ry = -dz(gp.axes[3] ?? 0);
      BUTTONS.forEach(b => { const bt = gp.buttons[PAD_INDEX[b]]; if (bt && (bt.pressed || bt.value > 0.5)) down.add(b); });
      if (down.size || Math.hypot(lx, ly) > 0.3) this.lastDevice = 'pad';
      p.kind = /054c|dualsense|dualshock|playstation|wireless controller/i.test(gp.id) ? 'ps' : 'xbox'; p.connected = true;
    } else { p.connected = useKb; p.kind = useKb ? 'kb' : 'none'; }
    if (useKb) {
      lx += (this.kbDown('MRIGHT') ? 1 : 0) - (this.kbDown('MLEFT') ? 1 : 0);
      ly += (this.kbDown('MUP') ? 1 : 0) - (this.kbDown('MDOWN') ? 1 : 0);
      rx += (this.kbDown('RSRIGHT') ? 1 : 0) - (this.kbDown('RSLEFT') ? 1 : 0);
      ry += (this.kbDown('RSUP') ? 1 : 0) - (this.kbDown('RSDOWN') ? 1 : 0);
      BUTTONS.forEach(b => { if (this.kbDown(b)) down.add(b); });
      if (this.lastDevice === 'kb' && !gp) p.kind = 'kb';
    }
    const m = Math.hypot(lx, ly); if (m > 1) { lx /= m; ly /= m; }
    p.lx = lx; p.ly = ly; p.rx = Math.max(-1, Math.min(1, rx)); p.ry = Math.max(-1, Math.min(1, ry));
    const prev = this.prevDown[i];
    p.pressed = new Set([...down].filter(b => !prev.has(b)));
    p.released = new Set([...prev].filter(b => !down.has(b)));
    p.releasedHold = new Map();
    for (const b of p.released) p.releasedHold.set(b, p.holdT.get(b) ?? 0);
    for (const b of down) p.holdT.set(b, (p.holdT.get(b) ?? 0) + dt);
    for (const b of p.released) p.holdT.delete(b);
    p.down = down; this.prevDown[i] = down;
    // right-stick flick detection
    const rm = Math.hypot(p.rx, p.ry); p.rsFlick = null;
    if (rm > 0.7 && this.rsPrev[i] <= 0.7) p.rsFlick = Math.abs(p.rx) > Math.abs(p.ry) ? (p.rx > 0 ? 'right' : 'left') : (p.ry > 0 ? 'up' : 'down');
    this.rsPrev[i] = rm;
  }
  /** rumble feedback on supporting pads */
  rumble(i: number, strong: number, weak: number, ms: number) {
    const gp = navigator.getGamepads?.()[i] as any;
    try { gp?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }); } catch { /* unsupported */ }
  }
  glyph(i: 0 | 1, b: Btn): string {
    const k = this.pads[i].kind;
    if (k === 'ps' || k === 'xbox') return GLYPHS[k][b] ?? b;
    const code = this.keyMap[b]?.[0] ?? '?';
    return code.replace(/^Key|^Digit/, '').replace('ShiftLeft', 'SHIFT').replace('ControlLeft', 'CTRL').replace('Escape', 'ESC');
  }
  /** menu navigation helper (any pad / keyboard) */
  menu(): { up: boolean; down: boolean; left: boolean; right: boolean; ok: boolean; back: boolean } {
    const p = this.pads[0], q = this.pads[1];
    const any = (b: Btn) => p.pressed.has(b) || q.pressed.has(b);
    const kb = (c: string) => this.keys.has(c);
    void kb;
    return { up: any('UP'), down: any('DOWN'), left: any('LEFT'), right: any('RIGHT'), ok: any('A'), back: any('B') };
  }
}
