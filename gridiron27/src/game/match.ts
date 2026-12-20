/**
 * Match controller: drives one game in the browser. Owns the per-play PlaySim, turns pad input
 * into sim controls, runs the fixed-timestep loop, presentation (banners, commentary, camera,
 * crowd) and instant replay of the recorded sim frames.
 */
import * as THREE from 'three';
import { PlaySim } from '../sim/playsim';
import { SIM_DT, FIELD } from '../sim/constants';
import { STRIDE, MODE_NAMES } from '../sim/view';
import type { ControlState, PlayKindSim, PresnapAdjust } from '../sim/types';
import type { OffPlay, DefPlay, OffAssign, RouteName } from '../playbook/types';
import { routePoints, ROUTES } from '../playbook/routes';
import { flipOffPlay } from '../playbook/offense';
import { offFormation, defFormation } from '../playbook/formations';
import { situationOf } from './coach';
import { GameFlow, type PlaySummary } from './flow';
import type { GameRenderer } from '../render/scene';
import { CAM_MODES, CAM_LABEL } from '../render/camera';
import type { Input, VPad, Btn } from '../core/input';
import { GLYPH_COLOR } from '../core/input';
import type { GameAudio } from '../audio/audio';
import type { Settings } from './settings';
import { PlayCallUI, type PCCategory, type PCItem } from '../ui/playcall';
import { h, clear, teamBadge } from '../ui/dom';
import { clockText, downText, dirLabel, applyPlay, callTimeout } from '../sim/rules';
import { clamp } from '../core/math';

type State = 'intro' | 'playcall' | 'presnap' | 'live' | 'post' | 'replay' | 'halftime' | 'final';
const PASS_BTNS: Btn[] = ['A', 'B', 'X', 'Y', 'RB']; // receiver icons 1..5
const HOT_ROUTES: Record<string, RouteName | 'block'> = { up: 'go', down: 'curl', in: 'slant', out: 'out', inUp: 'in', outUp: 'fade' };

export interface MatchHooks { onExit: (flow: GameFlow) => void; saveStats?: (flow: GameFlow) => void }

export class Match {
  state: State = 'intro'; stateT = 0;
  sim: PlaySim | null = null;
  ui: HTMLElement; hud: HTMLElement; layer: HTMLElement;
  private pc: PlayCallUI | null = null; private pcQueue: (() => void)[] = [];
  private choice: { kind: PlayKindSim; off?: OffPlay; def?: DefPlay; presnap: PresnapAdjust; onside?: boolean; kneel?: boolean } = { kind: 'scrimmage', presnap: {} };
  private acc = 0; private evIdx = 0; private paused = false; private pauseEl: HTMLElement | null = null;
  private presnapMode: 'none' | 'hot' | 'motion' | 'audible' = 'none'; private hotTarget: number | null = null;
  private meter: { phase: 'idle' | 'power' | 'done'; t: number; power: number; aim: number } = { phase: 'idle', t: 0, power: 0.92, aim: 0 };
  private kickPressFrames = 0;
  private lastSummary: PlaySummary | null = null;
  private replay = { t: 0, speed: 0.5, cam: 0, yaw: 0, playing: true, auto: false };
  private playClock = 25; private excitement = 0.25;
  private debugEl: HTMLElement | null = null; private fps = 60; private camIdx = 0;
  private bannerEl: HTMLElement | null = null; private bannerT = 0; private l3El: HTMLElement | null = null; private l3T = 0;
  private toastEl: HTMLElement | null = null; private toastT = 0;
  private lastHolder = -1;
  practice: boolean;

  constructor(public flow: GameFlow, public r: GameRenderer, public input: Input, public audio: GameAudio, root: HTMLElement, public settings: Settings, public hooks: MatchHooks, opts: { practice?: boolean } = {}) {
    this.practice = !!opts.practice;
    this.ui = root; this.layer = h('div', { class: 'screen', style: { pointerEvents: 'none' } }); this.hud = h('div', {});
    this.layer.append(this.hud); root.append(this.layer);
    r.setMatch(flow.team(0), flow.team(1), flow.weather);
    r.rig.mode = settings.camera; this.camIdx = Math.max(0, CAM_MODES.indexOf(settings.camera));
    this.audio.setExcitement(0.3);
    this.setState(this.practice ? 'playcall' : 'intro');
    if (this.practice) this.beginPlayCall();
    window.addEventListener('keydown', this.onKey);
  }
  private onKey = (e: KeyboardEvent) => { if (e.code === 'Backquote' || e.code === 'F3') { this.settings.debug = !this.settings.debug; e.preventDefault(); } };
  destroy() { window.removeEventListener('keydown', this.onKey); this.pc?.destroy(); this.layer.remove(); this.flow.restoreInjuries(); }
  private setState(s: State) { this.state = s; this.stateT = 0; }
  private userTeams(): (0 | 1)[] { return ([0, 1] as const).filter(t => this.flow.isUser(t)); }
  private padFor(team: 0 | 1): VPad { const us = this.userTeams(); return this.input.pads[us.length === 2 ? team : 0]; }
  private padIdx(team: 0 | 1): 0 | 1 { return this.userTeams().length === 2 ? team : 0; }

  // =================================================================== main update
  update(dt: number) {
    this.stateT += dt; this.fps += (1 / Math.max(dt, 1e-3) - this.fps) * 0.05;
    const p0 = this.input.pads[0];
    if (this.paused) { this.updatePause(); this.renderOnly(dt); return; }
    if ((p0.pressed.has('START') || this.input.pads[1].pressed.has('START')) && this.state !== 'intro') { this.openPause(); return; }
    if (p0.pressed.has('SELECT') && this.state !== 'playcall') this.cycleCamera();
    switch (this.state) {
      case 'intro': this.updateIntro(dt); break;
      case 'playcall': this.pc?.update(); if (!this.pc && this.pcQueue.length === 0 && this.stateT > 0.1) this.toPresnap(); this.presnapIdle(dt); break;
      case 'presnap': this.updatePresnap(dt); break;
      case 'live': this.updateLive(dt); break;
      case 'post': this.updatePost(dt); break;
      case 'replay': this.updateReplay(dt); break;
      case 'halftime': case 'final': this.updateInterstitial(); break;
    }
    this.updateHud(dt);
    this.audio.update(dt);
    this.r.render(dt, this.excitement);
    this.updateDebug();
  }
  private renderOnly(dt: number) { this.r.render(dt, this.excitement); }

  // =================================================================== intro
  private updateIntro(dt: number) {
    const t = this.stateT; const f = this.flow;
    if (t < dt * 1.5) {
      this.r.stadium?.updateBoard([`${f.team(1).abbr}  @  ${f.team(0).abbr}`, f.team(0).stadium.name, weatherText(f)]);
      this.audio.horn(); this.audio.setExcitement(0.6);
      this.audio.speak(`Welcome to ${f.team(0).stadium.name}, where the ${f.team(0).city} ${f.team(0).name} host the ${f.team(1).city} ${f.team(1).name}.`, { force: true });
      this.showBanner(`${f.team(1).name} at ${f.team(0).name}`, `${f.team(0).stadium.name} · ${weatherText(f)}`, 5);
    }
    const yaw = 0.6 + t * 0.12;
    this.r.rig.orbit(new THREE.Vector3(0, 2, 0), yaw, 0.42 - t * 0.02, 78 - t * 4, 42);
    this.r.updateOfficials(dt, 0, 1, new THREE.Vector3(), false);
    const skip = this.input.pads[0].pressed.has('A') || this.input.pads[0].pressed.has('START');
    if (t > 7 || skip) {
      const recv = f.rules.openingReceiver; this.showToast(`Coin toss: ${f.team(recv).abbr} will receive`);
      this.r.rig.snap(); this.setState('playcall'); this.beginPlayCall();
    }
  }

  // =================================================================== play call
  private beginPlayCall() {
    const f = this.flow; const s = f.rules;
    this.pc?.destroy(); this.pc = null; this.pcQueue = [];
    if (this.state === 'playcall' && this.bannerEl && this.bannerT > 1.2) this.bannerT = 1.2;
    this.choice = { kind: 'scrimmage', presnap: {} };
    this.meter = { phase: 'idle', t: 0, power: 0.92, aim: 0 };
    const msg = this.practice ? null : f.prePlay();
    if (msg) this.showToast(msg);
    if (f.over) { this.toFinal(); return; }
    const off = s.possession, def = (1 - off) as 0 | 1; const base = f.baseKind();
    const offUser = f.isUser(off), defUser = f.isUser(def);
    // build a presnap sim right away so the field shows the next play's spot
    if (base === 'kickoff') {
      const onside = !offUser && f.wantsOnside();
      this.choice = { kind: 'kickoff', presnap: {}, onside };
      if (offUser) this.queuePC(off, 'Kickoff', [{ name: 'Kickoff', items: [{ id: 'ko', name: 'Kickoff', sub: 'Deep kick', special: 'kickoff' }, { id: 'onside', name: 'Onside Kick', sub: 'Recover it yourselves', special: 'onside' }] }], it => { this.choice.onside = it.id === 'onside'; });
    } else if (base === 'pat') {
      const sit = situationOf(s, off);
      if (offUser) this.queuePC(off, 'Point After', [{ name: 'PAT', items: [{ id: 'pat', name: 'Extra Point', sub: '33-yard kick', special: 'pat-kick' }, { id: 'two', name: 'Go For Two', sub: 'From the 2', special: 'pat-two' }] }], it => {
        if (it.id === 'two') { this.choice.kind = 'pat-two'; this.queuePC(off, 'Two-Point Play', this.offCategories(true), it2 => { this.choice.off = it2.off; }); } else this.choice.kind = 'pat-kick';
      });
      else { const c = f.cpuOffense(); this.choice.kind = c.kind; this.choice.off = c.play; void sit; }
      if (defUser) this.pcQueue.push(() => { if (this.choice.kind === 'pat-two') this.queuePC(def, 'Two-Point Defense', this.defCategories(), it => { this.choice.def = it.def; }); });
    } else {
      if (offUser) this.queuePC(off, `${f.team(off).abbr} Offense`, this.offCategories(false), it => {
        if (it.special === 'punt') this.choice.kind = 'punt'; else if (it.special === 'fg') this.choice.kind = 'fg'; else if (it.special === 'kneel') { this.choice.kneel = true; } else this.choice.off = it.off;
      });
      else { const c = f.cpuOffense(); this.choice.kind = c.kind; this.choice.off = c.play; }
      if (defUser) this.pcQueue.push(() => { if (this.choice.kind === 'scrimmage' && !this.choice.kneel) this.queuePC(def, `${f.team(def).abbr} Defense`, this.defCategories(), it => { this.choice.def = it.def; }); });
    }
    this.nextPC();
    this.r.setRouteArt([]); this.r.setIcons([]);
  }
  private queuePC(team: 0 | 1, title: string, cats: PCCategory[], pick: (it: PCItem) => void) {
    this.pcQueue.push(() => {
      this.pc = new PlayCallUI(this.hud, title, cats, this.input, this.padIdx(team), it => { pick(it); this.pc = null; this.nextPC(); }, k => (k === 'ok' ? this.audio.uiOk() : this.audio.uiMove()));
    });
  }
  private nextPC() { while (!this.pc) { const n = this.pcQueue.shift(); if (!n) return; n(); } }
  private offCategories(twoPt: boolean): PCCategory[] {
    const f = this.flow; const book = f.offBook; const s = f.rules; const off = s.possession;
    const coach: PCItem[] = []; const seen = new Set<string>();
    for (let i = 0; i < 12 && coach.length < 3; i++) { const p = twoPt ? f.shortYardagePlay(f.coaches[off]) : f.coaches[off].callOffense(situationOf(s, off), book); if (!seen.has(p.id)) { seen.add(p.id); coach.push(this.offItem(p, true)); } }
    const by = (fn: (p: OffPlay) => boolean) => book.filter(fn).map(p => this.offItem(p));
    const cats: PCCategory[] = [
      { name: 'Coach', items: coach },
      { name: 'Quick', items: by(p => p.type === 'pass' && p.tags.includes('quick')) },
      { name: 'Short', items: by(p => p.type === 'pass' && p.tags.includes('short')) },
      { name: 'Medium', items: by(p => p.type === 'pass' && p.tags.includes('medium')) },
      { name: 'Deep', items: by(p => p.type === 'pass' && p.tags.includes('deep')) },
      { name: 'Play Action', items: by(p => p.type === 'playaction') },
      { name: 'Screens', items: by(p => p.type === 'screen') },
      { name: 'Inside Run', items: by(p => p.type === 'run' && !!p.run && /inside|power|counter|trap|dive|draw|sneak/.test(p.run.scheme)) },
      { name: 'Outside Run', items: by(p => p.type === 'run' && !!p.run && /outside|stretch|toss|sweep/.test(p.run.scheme)) },
      { name: 'Option / RPO', items: by(p => p.type === 'rpo' || (!!p.run && /read-option|qb-draw/.test(p.run.scheme))) },
    ];
    if (!twoPt) cats.push({ name: 'Special', items: [{ id: 'punt', name: 'Punt', sub: 'Special teams', special: 'punt' }, { id: 'fg', name: 'Field Goal', sub: `${Math.round(100 - s.yardLine + 17)}-yard attempt`, special: 'fg' }, { id: 'kneel', name: 'QB Kneel', sub: 'Victory formation', special: 'kneel' }] });
    return cats.filter(c => c.items.length);
  }
  private offItem(p: OffPlay, coach = false): PCItem { return { id: p.id + (p.flipped ? ':f' : ''), name: p.name, sub: `${offFormation(p.formation).name} · ${offFormation(p.formation).personnel} pers.`, off: p, coach }; }
  private defCategories(): PCCategory[] {
    const f = this.flow; const book = f.defBook; const s = f.rules; const def = (1 - s.possession) as 0 | 1;
    const coach: PCItem[] = []; const seen = new Set<string>();
    for (let i = 0; i < 12 && coach.length < 3; i++) { const p = f.coaches[def].callDefense(situationOf(s, s.possession), book, f.tendencies[s.possession]); if (!seen.has(p.id)) { seen.add(p.id); coach.push(this.defItem(p, true)); } }
    const fam = (n: string[]) => book.filter(p => n.includes(defFormation(p.formation).family)).map(p => this.defItem(p));
    return [
      { name: 'Coach', items: coach },
      { name: 'Base 4-3', items: fam(['4-3']) }, { name: 'Base 3-4', items: fam(['3-4']) },
      { name: 'Nickel', items: fam(['Nickel']) }, { name: 'Dime / Quarter', items: fam(['Dime', 'Quarter']) },
      { name: 'Goal Line / 46', items: fam(['Goal Line', '46']) }, { name: 'Prevent', items: fam(['Prevent']) },
      { name: 'Blitz', items: book.filter(p => p.tags.includes('blitz')).map(p => this.defItem(p)) },
    ].filter(c => c.items.length);
  }
  private defItem(p: DefPlay, coach = false): PCItem { return { id: p.id, name: `${p.coverage}${p.pressure && p.pressure !== 'Base' ? ' · ' + p.pressure : ''}`, sub: defFormation(p.formation).name, def: p, coach }; }

  private presnapIdle(dt: number) { this.r.updateOfficials(dt, this.spotZ(), this.flow.dirFor(this.flow.rules.possession), new THREE.Vector3(this.flow.ballX, 0, this.spotZ()), false); this.camUpdate(dt); }
  private spotZ() { const s = this.flow.rules; const yl = s.phase === 'kickoff' ? s.kickoffSpot : s.phase === 'pat' ? 85 : s.yardLine; return (yl - 50) * this.flow.dirFor(s.possession); }

  // =================================================================== presnap
  private toPresnap() {
    const f = this.flow; const c = this.choice;
    if (c.kneel) { this.doKneel(); return; }
    this.buildSim();
    this.playClock = f.rules.clockRunning ? 25 : 40;
    this.presnapMode = 'none'; this.hotTarget = null;
    this.setState('presnap');
    this.r.rig.snap();
  }
  private buildSim() {
    const f = this.flow; const c = this.choice;
    const cfg = f.buildConfig(c.kind, c.off, c.def, c.presnap);
    if (c.kind === 'kickoff') cfg.onside = !!c.onside;
    c.off = cfg.offPlay; c.def = cfg.defPlay;
    const sim = new PlaySim(cfg); this.sim = sim; this.evIdx = 0; this.lastHolder = -1;
    this.r.setPlayers(sim.players.map(p => ({ data: p.data, team: p.team })));
    this.r.applyFrame(this.frame(sim), sim.ballView());
    const losZ = cfg.losZ; this.r.setLines(c.kind === 'kickoff' ? null : losZ, c.kind === 'scrimmage' ? cfg.firstDownZ : null);
    this.r.setChains(losZ, c.kind === 'scrimmage' ? cfg.firstDownZ : null, f.rules.down);
    this.updateRouteArt();
  }
  private frame(sim: PlaySim) { const a = new Float32Array(sim.players.length * STRIDE); sim.players.forEach((p, i) => a.set(p.ai.view, i * STRIDE)); return a; }
  private updateRouteArt() {
    const sim = this.sim!; const off = sim.cfg.offTeam;
    if (!this.settings.routeArt || !this.flow.isUser(off) || this.userTeams().length === 2 || !sim.cfg.offPlay) { this.r.setRouteArt([]); return; }
    const lines: { pts: THREE.Vector3[]; color: string }[] = [];
    for (const p of sim.off) {
      const a = p.ai.assign as OffAssign;
      if (a?.kind === 'route' && a.route) {
        const lat = sim.latOf(p.pos); const out = Math.abs(lat) > 2.2 ? Math.sign(lat) : (a.side ?? 1);
        const pts = [p.pos.clone(), ...routePoints(a.route, a.depth).map(([o, d]) => sim.world(lat + o * out, sim.downOf(p.pos) + d))];
        lines.push({ pts, color: ROUTES[a.route].color });
      }
    }
    this.r.setRouteArt(lines);
  }
  private updatePresnap(dt: number) {
    const sim = this.sim!; const f = this.flow; const off = sim.cfg.offTeam, def = (1 - off) as 0 | 1;
    const kick = sim.cfg.kind !== 'scrimmage' && sim.cfg.kind !== 'pat-two';
    this.playClock -= dt;
    const controls = this.controls(false);
    sim.step(SIM_DT, controls); // presnap motion / defender roaming
    let snap = false;
    // ---- offense
    if (f.isUser(off)) {
      const p = this.padFor(off);
      if (kick) snap = this.updateMeter(dt, p);
      else snap = this.presnapOffense(p);
    } else {
      const wait = f.isUser(def) ? 2.6 : 1.4; if (this.stateT > wait + (kick ? 0.5 : 0)) snap = true;
    }
    // ---- defense user adjustments
    if (f.isUser(def) && !kick) this.presnapDefense(this.padFor(def));
    if (f.isUser(def) && kick && sim.cfg.kind === 'kickoff') { /* returner: nothing presnap */ }
    if (this.playClock <= 0 && !kick && f.isUser(off)) { this.delayOfGame(); return; }
    this.r.applyFrame(this.frame(sim), sim.ballView());
    this.r.updateOfficials(dt, sim.cfg.losZ, sim.dir, sim.ball.pos, false);
    this.updateIcons();
    this.camUpdate(dt);
    if (snap) {
      sim.snap(); this.setState('live'); this.acc = 0; this.r.setRouteArt([]);
      if (!kick && this.settings.cadence) this.audio.speak(this.rngCadence(), { voice: 'qb', rate: 1.25, pitch: 0.8, force: true });
      this.kickPressFrames = kick && f.isUser(off) ? 600 : 0;
      this.excitement = 0.35;
    }
  }
  private rngCadence() { const c = ['Set... hut!', 'Blue eighty, set, hut!', 'Omaha! Set, hut!', 'Green nineteen, hut hut!', 'Ready, set, hut!']; return c[(this.flow.playNo * 7) % c.length]; }
  private presnapOffense(p: VPad): boolean {
    const sim = this.sim!; const c = this.choice;
    const iconOf = (b: Btn) => { const n = PASS_BTNS.indexOf(b) + 1; return [...sim.icons.entries()].find(([, k]) => k === n)?.[0] ?? null; };
    if (this.presnapMode === 'none') {
      if (p.pressed.has('A')) return true;
      if (p.pressed.has('Y')) { this.presnapMode = 'hot'; this.hotTarget = null; this.showToast('HOT ROUTE: pick a receiver'); }
      else if (p.pressed.has('LB')) { this.presnapMode = 'motion'; this.showToast('MOTION: pick a receiver'); }
      else if (p.pressed.has('X')) { this.presnapMode = 'audible'; this.showToast('AUDIBLE: ✕/A quick pass · ○/B deep pass · □/X inside run · △/Y outside run'); }
      else if (p.pressed.has('RB')) { if (c.off) { c.off = flipOffPlay(c.off); this.rebuild('Play flipped'); } }
      else if (p.pressed.has('DOWN')) { c.presnap.slide = ((c.presnap.slide ?? 0) + 2) % 3 - 1; this.rebuild(`Slide protection: ${['left', 'none', 'right'][(c.presnap.slide ?? 0) + 1]}`); }
      return false;
    }
    if (p.pressed.has('B') && this.presnapMode !== 'hot' && this.presnapMode !== 'audible') { this.presnapMode = 'none'; return false; }
    if (this.presnapMode === 'hot') {
      if (this.hotTarget === null) { for (const b of PASS_BTNS) if (p.pressed.has(b)) { const idx = iconOf(b); if (idx !== null) { this.hotTarget = idx; this.showToast('HOT ROUTE: ↑ go · ↓ curl · ← → in/out · LB block'); } } if (p.pressed.has('START')) this.presnapMode = 'none'; return false; }
      const pl = sim.players[this.hotTarget]; const lat = sim.latOf(pl.pos); const inSide = lat > 0 ? 'LEFT' : 'RIGHT';
      let route: RouteName | 'block' | null = null;
      if (p.pressed.has('UP') || p.ly > 0.8) route = 'go'; else if (p.pressed.has('DOWN') || p.ly < -0.8) route = 'curl';
      else if (p.pressed.has(inSide) || (inSide === 'LEFT' ? p.lx < -0.8 : p.lx > 0.8)) route = 'slant'; else if (p.pressed.has(inSide === 'LEFT' ? 'RIGHT' : 'LEFT') || (inSide === 'LEFT' ? p.lx > 0.8 : p.lx < -0.8)) route = 'out';
      else if (p.pressed.has('LB')) route = 'block';
      if (route) { c.presnap.hot = { ...(c.presnap.hot ?? {}), [pl.slot]: route }; this.presnapMode = 'none'; this.rebuild(`${pl.name}: ${route === 'block' ? 'stay in and block' : ROUTES[route].label}`); }
      void HOT_ROUTES; return false;
    }
    if (this.presnapMode === 'motion') {
      for (const b of PASS_BTNS) if (p.pressed.has(b)) { const idx = iconOf(b); if (idx !== null) { c.presnap.motion = sim.players[idx].slot; this.presnapMode = 'none'; this.rebuild(`Motion: ${sim.players[idx].name}`); } }
      return false;
    }
    if (this.presnapMode === 'audible') {
      const book = this.flow.offBook; const form = c.off?.formation;
      const pickOf = (fn: (x: OffPlay) => boolean) => { const l = book.filter(x => x.formation === form && fn(x)); return l.length ? l[(this.flow.playNo * 13) % l.length] : null; };
      let np: OffPlay | null = null;
      if (p.pressed.has('A')) np = pickOf(x => x.type === 'pass' && x.tags.includes('quick'));
      else if (p.pressed.has('B')) np = pickOf(x => x.type === 'pass' && x.tags.includes('deep'));
      else if (p.pressed.has('X')) np = pickOf(x => x.type === 'run' && !!x.run && /inside|power|dive|counter/.test(x.run.scheme));
      else if (p.pressed.has('Y')) np = pickOf(x => x.type === 'run' && !!x.run && /outside|stretch|toss|sweep/.test(x.run.scheme));
      else if (p.pressed.has('START')) { this.presnapMode = 'none'; return false; }
      if (np) { c.off = np; c.presnap = {}; this.presnapMode = 'none'; this.rebuild(`AUDIBLE: ${np.name}`); }
      return false;
    }
    return false;
  }
  private presnapDefense(p: VPad) {
    const sim = this.sim!; const c = this.choice; const team = (1 - sim.cfg.offTeam) as 0 | 1;
    if (p.pressed.has('B')) this.switchDefender(team, true);
    if (p.pressed.has('X')) { c.presnap.press = c.presnap.press === true ? false : c.presnap.press === false ? null : true; this.rebuild(`Coverage: ${c.presnap.press === true ? 'press' : c.presnap.press === false ? 'back off' : 'default'}`, true); }
    if (p.pressed.has('Y')) { c.presnap.showBlitz = !c.presnap.showBlitz; this.rebuild(c.presnap.showBlitz ? 'Show blitz' : 'Base look', true); }
    if (p.pressed.has('LB')) { const d = c.presnap.dlShift ?? 0; c.presnap.dlShift = d === 0 ? 0.6 : d > 0 ? -0.6 : 0; this.rebuild(`D-line: ${c.presnap.dlShift === 0 ? 'normal' : c.presnap.dlShift > 0 ? 'shift strong' : 'shift weak'}`, true); }
    if (p.pressed.has('RB')) { c.presnap.contain = !c.presnap.contain; this.rebuild(c.presnap.contain ? 'Contain the edges' : 'Contain off', true); }
    if (p.pressed.has('UP')) { c.presnap.spySlot = c.presnap.spySlot ? undefined : 'MLB'; this.rebuild(c.presnap.spySlot ? 'QB spy: MLB' : 'Spy off', true); }
  }
  /** Rebuild the presnap sim with new adjustments (same seed, players re-align). */
  private rebuild(msg: string, keepUser = false) {
    const sim = this.sim!; const userDef = keepUser ? sim.userIdx.slice() : null;
    const cfg = { ...sim.cfg, offPlay: this.choice.off, defPlay: this.choice.def, presnap: { ...this.choice.presnap } };
    const ns = new PlaySim(cfg); this.sim = ns;
    if (userDef) { ns.userIdx = userDef as [number, number]; ns.syncUser(); }
    this.r.setPlayers(ns.players.map(p => ({ data: p.data, team: p.team })));
    this.updateRouteArt(); this.showToast(msg); this.audio.uiMove();
  }
  private updateMeter(dt: number, p: VPad): boolean {
    const m = this.meter;
    if (m.phase === 'idle' && p.pressed.has('A')) { m.phase = 'power'; m.t = 0; }
    if (m.phase === 'power') {
      m.t += dt; const x = (m.t / 1.1) % 2; m.power = x < 1 ? x : 2 - x;
      m.aim = clamp(p.lx, -1, 1);
      if (p.pressed.has('A') && m.t > 0.08) { m.phase = 'done'; m.power = 0.35 + m.power * 0.7; return true; }
    }
    if (this.stateT > 12 && m.phase === 'idle') { m.phase = 'done'; m.power = 0.92; return true; }
    return false;
  }
  private delayOfGame() {
    const f = this.flow; const s = f.rules;
    applyPlay(s, { kind: 'scrimmage', endYardLine: s.yardLine, changeOfPossession: false, elapsed: 0, incomplete: true, penalty: { name: 'Delay of Game', on: 'off', yards: 5, preSnap: true } });
    this.audio.whistle(); this.showBanner('FLAG', 'Delay of Game · Offense · 5 yards', 2.5);
    this.setState('playcall'); this.beginPlayCall();
  }
  private doKneel() {
    const f = this.flow; const s = f.rules;
    applyPlay(s, { kind: 'scrimmage', endYardLine: Math.max(1, s.yardLine - 1), changeOfPossession: false, elapsed: 2, rushYds: -1 });
    s.clockRunning = true; this.showLower3('QB takes a knee'); f.history.push({ q: s.quarter, clock: clockText(s.clock), team: s.possession, text: 'QB kneel', score: [...s.score] as [number, number] });
    this.setState('playcall'); this.beginPlayCall();
  }

  // =================================================================== live
  private controls(live: boolean): [ControlState | null, ControlState | null] {
    const sim = this.sim!; const out: [ControlState | null, ControlState | null] = [null, null];
    const cam = this.r.camera; const m = cam.matrixWorld.elements;
    const right = new THREE.Vector3(m[0], 0, m[2]).normalize(); const fwd = new THREE.Vector3(-m[8], 0, -m[10]).normalize();
    for (const team of this.userTeams()) {
      const p = this.padFor(team);
      const mv = right.clone().multiplyScalar(p.lx).addScaledVector(fwd, p.ly);
      const c: ControlState = { move: { x: mv.x, z: mv.z }, sprint: p.down.has('RT'), precision: p.down.has('LT'), pressed: new Set() };
      if (live) this.mapButtons(team, p, c);
      if (sim.cfg.kind !== 'scrimmage' && sim.cfg.kind !== 'pat-two' && team === sim.cfg.offTeam) { c.kickPower = this.meter.power; c.kickAim = this.meter.aim; if (this.kickPressFrames > 0 && sim.kick.state !== 'air' && sim.kick.state !== 'return') { c.pressed.add('kick'); this.kickPressFrames--; } }
      out[team] = c;
    }
    return out;
  }
  private mapButtons(team: 0 | 1, p: VPad, c: ControlState) {
    const sim = this.sim!; const me = sim.players[sim.userIdx[team]]; const holder = sim.holder();
    const offense = team === sim.cfg.offTeam;
    const isCarrier = !!me && holder === me;
    if (offense && isCarrier && me === sim.qb && sim.pass === 'pre' && !sim.lineCrossed && sim.cfg.kind === 'scrimmage' && !sim.isRun) {
      for (const b of PASS_BTNS) if (p.released.has(b)) { c.pass = { n: PASS_BTNS.indexOf(b) + 1, hold: p.releasedHold.get(b) ?? 0 }; break; }
      if (p.pressed.has('LB')) c.pressed.add('throwaway');
      return;
    }
    if (isCarrier) {
      if (p.rsFlick === 'left') c.pressed.add('jukeL'); if (p.rsFlick === 'right') c.pressed.add('jukeR');
      if (p.rsFlick === 'up') c.pressed.add('truck'); if (p.rsFlick === 'down') c.pressed.add('protect');
      if (p.pressed.has('B')) c.pressed.add('spin'); if (p.pressed.has('Y')) c.pressed.add('hurdle'); if (p.pressed.has('A')) c.pressed.add('stiff');
      if (p.pressed.has('X')) c.pressed.add(me === sim.qb ? 'slide' : 'dive');
      if (p.pressed.has('LB')) c.pressed.add('kneel');
      return;
    }
    // not carrying: switch / catch / defend
    if (p.pressed.has('B')) { if (offense && sim.kick.state === 'none') this.switchToTarget(team); else this.switchDefender(team, false); }
    if (p.down.has('Y')) c.pressed.add(offense ? 'catch' : 'playball');
    if (p.pressed.has('A')) c.pressed.add('dive');
    if (p.rsFlick === 'up' || p.pressed.has('RB')) c.pressed.add('hitstick');
  }
  private switchToTarget(team: 0 | 1) {
    const sim = this.sim!; if (sim.passTarget >= 0 && sim.players[sim.passTarget].team === team) { sim.userIdx[team] = sim.passTarget; sim.syncUser(); sim.players[sim.passTarget].userTouched = true; }
  }
  private switchDefender(team: 0 | 1, presnap: boolean) {
    const sim = this.sim!; const mine = sim.players.filter(p => p.team === team && !p.ai.inactive);
    const target = sim.ball.state === 'air' && sim.path.length ? sim.path[Math.min(sim.path.length - 1, 40)].p : sim.ball.pos;
    let pick: typeof mine[number] | null = null;
    if (presnap) { const cur = mine.findIndex(p => p.idx === sim.userIdx[team]); pick = mine[(cur + 1) % mine.length]; }
    else { let bd = 1e9; for (const p of mine) { if (p.idx === sim.userIdx[team]) continue; const d = p.pos.distanceTo(target); if (d < bd) { bd = d; pick = p; } } }
    if (pick) { sim.userIdx[team] = pick.idx; sim.syncUser(); this.audio.uiMove(); }
  }
  private updateLive(dt: number) {
    const sim = this.sim!;
    // auto-switch the user to their team's ball carrier
    const h = sim.holder();
    if (h && h.idx !== this.lastHolder) {
      this.lastHolder = h.idx;
      if (this.flow.isUser(h.team as 0 | 1) && sim.userIdx[h.team] !== h.idx) { sim.userIdx[h.team] = h.idx; sim.syncUser(); }
    }
    const controls = this.controls(true);
    this.acc += Math.min(dt, 0.1);
    let n = 0; while (this.acc >= SIM_DT && n < 6) { sim.step(SIM_DT, controls); this.acc -= SIM_DT; n++; controls.forEach(c => { if (c) { c.pressed.clear(); c.pass = undefined; } }); if (sim.phase === 'dead') break; }
    this.processEvents();
    this.r.applyFrame(this.frame(sim), sim.ballView());
    this.r.updateOfficials(dt, sim.cfg.losZ, sim.dir, sim.ball.pos, true);
    this.updateIcons();
    this.camUpdate(dt);
    if (sim.phase === 'dead') this.setState('post');
  }
  private processEvents() {
    const sim = this.sim!;
    for (; this.evIdx < sim.events.length; this.evIdx++) {
      const e = sim.events[this.evIdx]; const big = e.big;
      switch (e.type) {
        case 'whistle': this.audio.whistle(); break;
        case 'catch': this.audio.catchPop(); this.excitement = Math.min(1, this.excitement + (big ? 0.35 : 0.15)); if (big) this.showLower3(e.text); break;
        case 'hit': case 'tackle': case 'sack': case 'pancake': {
          const pow = e.type === 'hit' ? 1 : e.type === 'sack' ? 0.8 : 0.45; this.audio.hit(pow); this.r.rig.shake(pow * 0.5);
          if (this.settings.vibration) this.input.rumble(0, pow, pow * 0.6, 160);
          if (e.type === 'sack') { this.showBanner('SACK!', e.text, 1.6); this.audio.roar(0.6); }
          if (e.type === 'hit') this.showLower3(e.text);
          break;
        }
        case 'kick': this.audio.kick(); break;
        case 'int': this.showBanner('INTERCEPTION', e.text, 2.2); this.audio.roar(1); this.r.rig.shake(0.3); break;
        case 'fumble': this.showBanner('FUMBLE!', e.text, 1.8); this.audio.roar(0.9); break;
        case 'td': this.audio.roar(1); this.audio.organ(); this.excitement = 1; break;
        case 'flag': this.showBanner('FLAG', e.text, 2.2); break;
        case 'broken': case 'juke': this.audio.roar(0.4); this.showLower3(e.text); break;
        case 'pd': this.audio.pads(); this.showLower3(e.text); break;
        case 'drop': this.audio.groan(); this.showLower3(e.text); break;
        case 'muff': this.showBanner('MUFFED!', e.text, 1.8); this.audio.roar(0.8); break;
        case 'injury': this.showToast(e.text); break;
        case 'doink': this.showLower3('DOINK! Off the upright!'); break;
      }
    }
  }
  private updateIcons() {
    const sim = this.sim!; const items: { pos: THREE.Vector3; label: string; color: string }[] = [];
    const off = sim.cfg.offTeam;
    if (this.flow.isUser(off) && sim.cfg.kind === 'scrimmage' && (sim.phase === 'presnap' || (sim.pass === 'pre' && sim.holder() === sim.qb && !sim.isRun))) {
      const pi = this.padIdx(off);
      for (const [idx, n] of sim.icons) { const b = PASS_BTNS[n - 1]; items.push({ pos: sim.players[idx].pos, label: this.input.glyph(pi, b), color: GLYPH_COLOR[b] ?? '#fff' }); }
    }
    this.r.setIcons(items);
    // user ring + catch marker
    const users = this.userTeams();
    const u = users.length ? sim.players[sim.userIdx[users[0]]] : null;
    this.r.setUser(u ? u.pos : null, users.length === 2 && users[0] === 1 ? '#5aa9ff' : '#ffe14a');
    if (sim.ball.state === 'air' && sim.phase === 'live') {
      const path = sim.ballPath(); const land = path.find(q => q.p.y < 1.6 && q.v.y < 0) ?? path[path.length - 1];
      this.r.setCatchMarker(land ? land.p : null);
    } else this.r.setCatchMarker(null);
  }
  private camUpdate(dt: number) {
    const sim = this.sim; const f = this.flow; const s = f.rules;
    const focus = new THREE.Vector3(), vel = new THREE.Vector3();
    let losZ = this.spotZ(); let dir = f.dirFor(s.possession); let presnap = !sim || sim.phase === 'presnap' || this.state === 'playcall';
    let airTarget: THREE.Vector3 | null = null; let user: { pos: THREE.Vector3; yaw: number } | null = null;
    if (sim && this.state !== 'playcall') {
      losZ = sim.cfg.losZ; dir = sim.dir;
      const h = sim.holder();
      if (h) { focus.copy(h.pos); vel.copy(h.vel); } else focus.copy(sim.ball.pos).setY(0);
      if (sim.ball.state === 'air') { vel.copy(sim.ball.vel).setY(0).multiplyScalar(0.3); const path = sim.ballPath(); const land = path.find(q => q.p.y < 1.6 && q.v.y < 0); airTarget = land ? land.p.clone().setY(0) : null; }
      const us = this.userTeams(); if (us.length) { const p = sim.players[sim.userIdx[us[0]]]; if (p) user = { pos: p.pos, yaw: p.yaw }; }
      presnap = sim.phase === 'presnap';
    } else focus.set(f.ballX, 0, losZ);
    // view from behind the user's team (single player), else behind the offense
    const us = this.userTeams(); let viewDir = dir;
    if (sim && us.length === 1) {
      const kickRecv = sim.cfg.kind === 'kickoff' || sim.cfg.kind === 'punt';
      if (us[0] !== sim.cfg.offTeam && !kickRecv) viewDir = (-dir) as 1 | -1;
      if (kickRecv && (sim.kick.state === 'return' || (sim.holder()?.team !== sim.cfg.offTeam && sim.holder()))) viewDir = (-dir) as 1 | -1;
    }
    if (sim && sim.holder() && sim.holder()!.team !== sim.cfg.offTeam && sim.cfg.kind === 'scrimmage') viewDir = (-dir) as 1 | -1;
    this.r.rig.update(dt, { focus, focusVel: vel, viewDir: viewDir as 1 | -1, losZ, ballInAir: !!sim && sim.ball.state === 'air', airTarget, user, live: this.state === 'live', presnap, defense: !!sim && sim.cfg.kind === 'scrimmage' && viewDir !== dir && (!sim.holder() || sim.holder()!.team === sim.cfg.offTeam) }, this.r.time);
  }
  private cycleCamera() { this.camIdx = (this.camIdx + 1) % CAM_MODES.length; this.r.rig.mode = CAM_MODES[this.camIdx]; this.showToast(`Camera: ${CAM_LABEL[this.r.rig.mode]}`); }

  // =================================================================== post-play
  private updatePost(dt: number) {
    const sim = this.sim!;
    sim.step(SIM_DT, [null, null]); this.processEvents();
    this.r.applyFrame(this.frame(sim), sim.ballView());
    this.r.updateOfficials(dt, sim.cfg.losZ, sim.dir, sim.ball.pos, true);
    this.r.setIcons([]); this.r.setCatchMarker(null);
    this.camUpdate(dt);
    if (this.stateT > 0.05 && !this.lastSummaryFor(sim)) {
      const before = { ...this.flow.rules, score: [...this.flow.rules.score] };
      let sum: PlaySummary;
      if (this.practice) { sum = this.flow.describe(sim, { score: before.score as [number, number], poss: before.possession, down: before.down, q: before.quarter, yl: before.yardLine }); }
      else sum = this.flow.finish(sim);
      (sim as any).__summary = sum; this.lastSummary = sum;
      this.presentSummary(sum);
    }
    const skip = this.input.pads[0].pressed.has('A') || this.input.pads[0].pressed.has('B');
    if (this.stateT > 3.2 || (skip && this.stateT > 0.6)) {
      if (this.lastSummary?.big && this.settings.autoReplay && !skip) { this.startReplay(true); return; }
      this.afterPlay();
    }
  }
  private lastSummaryFor(sim: PlaySim) { return (sim as any).__summary as PlaySummary | undefined; }
  private presentSummary(sum: PlaySummary) {
    const s = this.flow.rules;
    if (sum.td) { this.showBanner('TOUCHDOWN', `${this.flow.scoreText()}`, 3); this.audio.speak(`Touchdown! ${sum.text.replace(' — TOUCHDOWN!', '')}`, { force: true }); this.r.rig.shake(0.2); }
    else if (sum.turnover) { this.showBanner('TURNOVER', sum.text, 2.4); this.audio.speak(sum.text, { force: true }); }
    else if (/GOOD/.test(sum.text) && !/NO GOOD/.test(sum.text)) { this.showBanner("IT'S GOOD!", sum.text, 2.2); this.audio.roar(0.7); }
    else if (sum.firstDown) { this.showBanner('FIRST DOWN', '', 1.4); this.audio.roar(0.4); this.audio.speak(`${sum.text}. First down.`); }
    else this.audio.speak(sum.text);
    this.showLower3(sum.text);
    this.r.stadium?.updateBoard([this.flow.scoreText(), `${s.quarter > 4 ? 'OT' : 'Q' + s.quarter} ${clockText(s.clock)}`, sum.td ? 'TOUCHDOWN!' : downText(s)]);
    this.excitement = sum.big ? 1 : Math.max(0.25, this.excitement * 0.7);
    if (!sum.big) setTimeout(() => (this.excitement = 0.3), 2500);
  }
  private afterPlay() {
    const s = this.flow.rules;
    if (this.flow.over) { this.toFinal(); return; }
    if (s.halftimePending && !this.practice) { s.halftimePending = false; this.toHalftime(); return; }
    this.setState('playcall'); this.beginPlayCall();
  }

  // =================================================================== replay
  startReplay(auto = false) {
    if (!this.sim || this.sim.frames.length < 10) return;
    this.replay = { t: 0, speed: auto ? 0.6 : 1, cam: auto ? 1 : 0, yaw: 0, playing: true, auto };
    this.r.setIcons([]); this.r.setCatchMarker(null); this.r.setUser(null); this.r.setRouteArt([]);
    this.setState('replay');
    this.replayBar = h('div', { class: 'replaybar panel' }); this.hud.append(this.replayBar);
  }
  private replayBar: HTMLElement | null = null;
  private updateReplay(dt: number) {
    const sim = this.sim!; const fr = sim.frames; const p = this.input.pads[0]; const R = this.replay;
    // find the interesting window: last ~12 s of the play
    const start = Math.max(0, fr.length - 60 * 14);
    if (p.pressed.has('A')) R.playing = !R.playing;
    if (p.pressed.has('RIGHT')) R.speed = Math.min(2, R.speed * 2); if (p.pressed.has('LEFT')) R.speed = Math.max(0.125, R.speed / 2);
    if (p.pressed.has('Y')) R.cam = (R.cam + 1) % 4;
    const scrub = (p.down.has('RT') ? 1 : 0) - (p.down.has('LT') ? 1 : 0);
    if (R.playing) R.t += dt * R.speed * 60; R.t += scrub * dt * 90;
    R.yaw += p.rx * dt * 1.5;
    R.t = clamp(R.t, 0, fr.length - 1 - start);
    const i = start + Math.floor(R.t); const f = fr[i];
    this.r.applyFrame(f.players, f.ball);
    const ball = new THREE.Vector3(f.ball[0], Math.max(0.5, f.ball[2] !== undefined ? f.ball[1] : 0), f.ball[2]);
    if (R.cam === 0) { this.r.rig.mode = this.settings.camera; this.camUpdateReplay(dt, ball); }
    else if (R.cam === 1) this.r.rig.orbit(ball.clone().setY(1), Math.PI * 0.75 + R.yaw + R.t * 0.002, 0.25, 14, 34);
    else if (R.cam === 2) this.r.rig.orbit(ball.clone().setY(0.8), (sim.dir > 0 ? Math.PI : 0) + R.yaw, 0.1, 9, 45);
    else this.r.rig.orbit(ball.clone(), R.yaw, 1.2, 38, 40);
    if (this.replayBar) {
      clear(this.replayBar).append(h('span', { class: 'rec' }, '● REPLAY'), h('span', {}, `${(R.speed).toFixed(2)}x`), h('span', {}, ['Broadcast', 'Orbit', 'Ground', 'Sky'][R.cam]),
        h('span', { class: 'sub' }, `${this.input.glyph(0, 'A')} pause · ${this.input.glyph(0, 'LT')}/${this.input.glyph(0, 'RT')} scrub · ←/→ speed · ${this.input.glyph(0, 'Y')} camera · RS orbit · ${this.input.glyph(0, 'B')} exit`));
    }
    const ended = R.t >= fr.length - 1 - start;
    if (p.pressed.has('B') || (R.auto && ended && this.stateT > 1)) {
      this.replayBar?.remove(); this.replayBar = null; this.r.rig.mode = CAM_MODES[this.camIdx]; this.r.rig.snap();
      if (this.lastSummaryFor(sim)) this.afterPlay(); else this.setState('post');
    }
  }
  private camUpdateReplay(dt: number, ball: THREE.Vector3) {
    const sim = this.sim!;
    this.r.rig.update(dt, { focus: ball.clone().setY(0), focusVel: new THREE.Vector3(), viewDir: sim.dir, losZ: sim.cfg.losZ, ballInAir: false, live: true, presnap: false }, this.r.time);
  }

  // =================================================================== interstitials
  private interEl: HTMLElement | null = null;
  private toHalftime() {
    this.setState('halftime'); this.audio.horn();
    this.interEl = h('div', { class: 'center panel pause' }, h('div', { class: 'title' }, 'Halftime'), this.boxScore(), h('div', { class: 'sub', style: { marginTop: '14px' } }, `Press ${this.input.glyph(0, 'A')} to start the second half`));
    this.hud.append(this.interEl);
  }
  private toFinal() {
    if (this.state === 'final') return;
    this.setState('final'); this.audio.horn(); this.audio.roar(1);
    const f = this.flow; const s = f.rules; const w = s.winner;
    const winTxt = w === 'tie' ? 'Tie game' : w === null ? '' : `${f.team(w).city} ${f.team(w).name} win`;
    this.audio.speak(`That's the final. ${winTxt}, ${Math.max(...s.score)} to ${Math.min(...s.score)}.`, { force: true });
    this.r.stadium?.updateBoard(['FINAL', f.scoreText(), winTxt]);
    this.hooks.saveStats?.(f);
    this.interEl = h('div', { class: 'center panel pause' }, h('div', { class: 'title' }, `Final · ${f.scoreText()}`), h('div', { class: 'sub' }, winTxt), this.boxScore(), this.leaders(), h('div', { class: 'sub', style: { marginTop: '14px' } }, `Press ${this.input.glyph(0, 'A')} to return to the main menu`));
    this.hud.append(this.interEl);
  }
  private updateInterstitial() {
    const t = this.r.time; this.r.rig.orbit(new THREE.Vector3(0, 2, 0), t * 0.08, 0.38, 70, 42);
    if (this.input.pads[0].pressed.has('A') && this.stateT > 0.6) {
      this.interEl?.remove(); this.interEl = null;
      if (this.state === 'final') { this.hooks.onExit(this.flow); return; }
      this.r.rig.snap(); this.setState('playcall'); this.beginPlayCall();
    }
  }
  boxScore() {
    const f = this.flow; const st = f.rules.stats;
    const row = (label: string, fn: (i: 0 | 1) => string) => h('tr', {}, h('td', {}, label), h('td', {}, fn(0)), h('td', {}, fn(1)));
    return h('table', { class: 'stats-table' },
      h('tr', {}, h('th', {}, ''), h('th', {}, f.team(0).abbr), h('th', {}, f.team(1).abbr)),
      row('Score', i => String(f.rules.score[i])),
      row('Total yards', i => String(Math.round(st[i].passYds + st[i].rushYds))), row('Passing', i => String(Math.round(st[i].passYds))), row('Rushing', i => String(Math.round(st[i].rushYds))),
      row('First downs', i => String(st[i].firstDowns)), row('3rd down', i => `${st[i].thirdConv}/${st[i].thirdAtt}`), row('Turnovers', i => String(st[i].turnovers)),
      row('Penalties', i => `${st[i].penalties}-${st[i].penaltyYds}`), row('Time of poss.', i => clockText(st[i].top)));
  }
  leaders() {
    const f = this.flow; const all = [...f.stats.entries()].map(([id, l]) => ({ p: f.sides.flatMap(s => s.roster.players).find(x => x.id === id)!, l }));
    const best = (k: string) => all.filter(a => a.l[k]).sort((a, b) => b.l[k] - a.l[k])[0];
    const pass = best('passYds'), rush = best('rushYds'), rec = best('recYds'), tkl = best('tkl');
    const line = (t: string, a?: { p: { first: string; last: string; teamId: string }; l: Record<string, number> }, fmt?: (l: Record<string, number>) => string) => a ? h('div', { class: 'row2' }, h('span', { class: 'pill' }, t), `${a.p.first[0]}. ${a.p.last} (${a.p.teamId.toUpperCase()})`, h('span', { style: { marginLeft: 'auto' } }, fmt!(a.l))) : null;
    return h('div', { style: { marginTop: '12px' } },
      line('PASS', pass, l => `${l.cmp ?? 0}/${l.att ?? 0}, ${l.passYds ?? 0} yds, ${l.passTD ?? 0} TD, ${l.int ?? 0} INT`),
      line('RUSH', rush, l => `${l.rushAtt ?? 0} car, ${l.rushYds ?? 0} yds, ${l.rushTD ?? 0} TD`),
      line('REC', rec, l => `${l.rec ?? 0} rec, ${l.recYds ?? 0} yds, ${l.recTD ?? 0} TD`),
      line('TKL', tkl, l => `${l.tkl ?? 0} tkl, ${l.sack ?? 0} sk`));
  }

  // =================================================================== pause
  private pauseSel = 0;
  private openPause() {
    this.paused = true; this.pauseSel = 0; this.audio.uiOk();
    this.pauseEl = h('div', { class: 'center panel pause' }); this.hud.append(this.pauseEl); this.drawPause();
  }
  private pauseItems() {
    const f = this.flow; const team = this.userTeams()[0] ?? 0;
    return [
      { k: 'Resume', fn: () => this.closePause() },
      { k: `Camera: ${CAM_LABEL[this.r.rig.mode]}`, fn: () => { this.cycleCamera(); this.drawPause(); } },
      { k: 'Instant Replay', fn: () => { this.closePause(); if (this.sim && (this.state === 'post' || this.state === 'playcall' || this.state === 'presnap')) this.startReplay(false); } },
      { k: `Timeout (${f.rules.timeouts[team]} left)`, fn: () => { if (this.state === 'presnap' || this.state === 'playcall') { if (callTimeout(f.rules, team)) { this.showToast(`Timeout ${f.team(team).abbr}`); this.playClock = 40; } } this.closePause(); } },
      { k: `Auto replays: ${this.settings.autoReplay ? 'On' : 'Off'}`, fn: () => { this.settings.autoReplay = !this.settings.autoReplay; this.drawPause(); } },
      { k: `Commentary: ${this.audio.commentary ? 'On' : 'Off'}`, fn: () => { this.audio.commentary = !this.audio.commentary; this.drawPause(); } },
      { k: 'Quit to Main Menu', fn: () => { this.closePause(); this.hooks.onExit(this.flow); } },
    ];
  }
  private drawPause() {
    const el = this.pauseEl!; clear(el);
    el.append(h('div', { class: 'title' }, this.practice ? 'Practice' : 'Paused'), h('div', { class: 'sub' }, `${this.flow.scoreText()} · ${this.flow.situationText()}`));
    const list = h('div', { class: 'mlist', style: { marginTop: '16px' } });
    this.pauseItems().forEach((it, i) => list.append(h('div', { class: `mitem ${i === this.pauseSel ? 'sel' : ''}`, style: { fontSize: '20px' }, onclick: () => { this.pauseSel = i; it.fn(); } }, it.k)));
    el.append(list, this.boxScore(), h('div', { class: 'sub', style: { marginTop: '10px' } }, controlsHelp(this.input)));
  }
  private updatePause() {
    const m = this.input.menu(); const p = this.input.pads[0]; const n = this.pauseItems().length;
    if (m.down || p.pressed.has('DOWN')) { this.pauseSel = (this.pauseSel + 1) % n; this.audio.uiMove(); this.drawPause(); }
    if (m.up) { this.pauseSel = (this.pauseSel - 1 + n) % n; this.audio.uiMove(); this.drawPause(); }
    const sy = p.ly > 0.6 ? 1 : p.ly < -0.6 ? -1 : 0; if (sy && sy !== this.lastSY) { this.pauseSel = (this.pauseSel - sy + n) % n; this.drawPause(); } this.lastSY = sy;
    if (m.ok) this.pauseItems()[this.pauseSel].fn();
    if (m.back || p.pressed.has('START')) this.closePause();
  }
  private lastSY = 0;
  private closePause() { this.paused = false; this.pauseEl?.remove(); this.pauseEl = null; }

  // =================================================================== HUD
  private hudEl: HTMLElement | null = null; private ctlEl: HTMLElement | null = null; private meterEl: HTMLElement | null = null; private psEl: HTMLElement | null = null;
  private updateHud(dt: number) {
    const f = this.flow; const s = f.rules;
    if (!this.hudEl) { this.hudEl = h('div', { class: 'scorebug' }); this.hud.append(this.hudEl); }
    const showBug = this.state !== 'intro' && this.state !== 'replay';
    this.hudEl.classList.toggle('hidden', !showBug);
    if (showBug && Math.floor(this.r.time * 4) !== (this.hudEl as any).__t) {
      (this.hudEl as any).__t = Math.floor(this.r.time * 4);
      const team = (i: 0 | 1) => {
        const t = f.team(i);
        return h('div', { class: `sb-team ${s.possession === i && s.phase !== 'kickoff' ? 'pos' : ''}`, style: { background: `linear-gradient(90deg, ${t.primary}, ${shade(t.primary)})` } },
          teamBadge(t, 30), h('span', { class: 'ab' }, t.abbr), h('span', { class: 'sc' }, String(s.score[i])),
          h('div', { class: 'to' }, ...[0, 1, 2].map(k => h('i', { class: k < s.timeouts[i] ? '' : 'u' }))));
      };
      const pc = this.state === 'presnap' && this.sim?.cfg.kind === 'scrimmage' ? Math.max(0, Math.ceil(this.playClock)) : null;
      const kids: (HTMLElement | null)[] = [team(1), team(0),
        h('div', { class: 'sb-mid' }, h('span', { class: 'q' }, s.quarter > 4 ? 'OT' : `${['1st', '2nd', '3rd', '4th'][s.quarter - 1]}`), h('span', {}, clockText(s.clock))),
        h('div', { class: 'sb-dd' }, this.practice ? 'PRACTICE' : `${downText(s)}${s.phase === 'scrimmage' ? ' · ' + dirLabel(s.yardLine) : ''}`),
        pc !== null ? h('div', { class: 'sb-pc' }, `:${String(pc).padStart(2, '0')}`) : null];
      clear(this.hudEl).append(...kids.filter((k): k is HTMLElement => !!k));
    }
    // banner & lower third timers
    const rdt = this.realDt();
    if (this.bannerEl) { this.bannerT -= rdt; if (this.bannerT <= 0) { this.bannerEl.remove(); this.bannerEl = null; } }
    if (this.l3El) { this.l3T -= rdt; if (this.l3T <= 0) { this.l3El.remove(); this.l3El = null; } }
    if (this.toastEl) { this.toastT -= rdt; if (this.toastT <= 0) { this.toastEl.remove(); this.toastEl = null; } }
    // contextual controls
    const lines = this.controlHints();
    if (!this.ctlEl) { this.ctlEl = h('div', { class: 'ctlbar' }); this.hud.append(this.ctlEl); }
    const key = lines.join('|'); if ((this.ctlEl as any).__k !== key) { (this.ctlEl as any).__k = key; clear(this.ctlEl).append(...lines.map(l => h('div', {}, l))); }
    // kick meter
    const showMeter = this.state === 'presnap' && this.sim && this.sim.cfg.kind !== 'scrimmage' && this.sim.cfg.kind !== 'pat-two' && f.isUser(this.sim.cfg.offTeam);
    if (showMeter) {
      if (!this.meterEl) { this.meterEl = h('div', { class: 'meter' }); this.hud.append(this.meterEl); }
      const m = this.meter; clear(this.meterEl).append(h('div', { class: 'lbl' }, m.phase === 'idle' ? `Press ${this.input.glyph(0, 'A')} to start the kick meter` : 'Press again to kick · aim with the left stick'),
        h('div', { class: 'track' }, h('div', { class: 'fill', style: { width: `${(m.phase === 'idle' ? 0 : m.power) * 100}%` } })),
        h('div', { class: 'aim' }, h('i', { style: { left: `${50 + m.aim * 48}%` } })));
    } else if (this.meterEl) { this.meterEl.remove(); this.meterEl = null; }
  }
  private lastReal = performance.now();
  private realDt() { const n = performance.now(); const d = (n - this.lastReal) / 1000; this.lastReal = n; return Math.min(d, 0.5); }
  private controlHints(): string[] {
    const sim = this.sim; const g = (b: Btn) => this.input.glyph(0, b); const f = this.flow;
    if (this.state === 'playcall') return [`${g('X')} ${g('A')} ${g('B')} pick a play · ${g('Y')} pick highlighted`];
    if (!sim || this.userTeams().length === 0) return this.state === 'live' ? [`${g('SELECT')} camera · ${g('START')} pause`] : [];
    const team = this.userTeams()[0]; const off = team === sim.cfg.offTeam; const kick = sim.cfg.kind !== 'scrimmage' && sim.cfg.kind !== 'pat-two';
    if (this.state === 'presnap') {
      if (kick) return off ? [`${g('A')} kick meter · stick: aim`] : ['Return team set'];
      if (off) return this.presnapMode === 'none' ? [`${g('A')} snap`, `${g('Y')} hot route · ${g('LB')} motion · ${g('X')} audible`, `${g('RB')} flip play · ${g('DOWN')} slide protection`] : [`${g('B')} cancel`];
      return [`${g('B')} switch player · stick: move`, `${g('X')} press/off · ${g('Y')} show blitz · ${g('LB')} DL shift`, `${g('RB')} contain · ${g('UP')} QB spy`];
    }
    if (this.state === 'live') {
      const me = sim.players[sim.userIdx[team]]; const carrying = me && sim.holder() === me;
      if (off && carrying && me === sim.qb && sim.pass === 'pre' && !sim.isRun) return ['Tap icon = lob · hold = bullet', `${g('LB')} throw away · ${g('RT')} scramble`];
      if (carrying) return [`${g('RT')} sprint · ${g('LT')} protect`, `RS ← → juke · RS ↑ truck`, `${g('B')} spin · ${g('Y')} hurdle · ${g('A')} stiff arm · ${g('X')} ${me === sim.qb ? 'slide' : 'dive'}`];
      if (off) return [`${g('B')} switch to target · hold ${g('Y')} aggressive catch`];
      return [`${g('B')} switch · ${g('A')} dive tackle · ${g('RB')}/RS ↑ hit stick`, `hold ${g('Y')} play the ball · ${g('LT')} strafe`];
    }
    if (this.state === 'post') return [`${g('A')} continue · ${g('START')} pause (replay)`];
    void f; return [];
  }
  showBanner(big: string, small: string, t: number) {
    this.bannerEl?.remove();
    this.bannerEl = h('div', { class: 'banner' }, h('div', { class: 'big' }, big), small ? h('div', { class: 'small' }, small) : null);
    this.hud.append(this.bannerEl); this.bannerT = t;
  }
  showLower3(text: string) { this.l3El?.remove(); this.l3El = h('div', { class: 'lower3' }, text); this.hud.append(this.l3El); this.l3T = 3.5; }
  showToast(text: string) { this.toastEl?.remove(); this.toastEl = h('div', { class: 'toast' }, text); this.hud.append(this.toastEl); this.toastT = 2.4; }
  private updateDebug() {
    if (!this.settings.debug) { this.debugEl?.remove(); this.debugEl = null; return; }
    if (!this.debugEl) { this.debugEl = h('div', { class: 'debug' }); this.hud.append(this.debugEl); }
    const sim = this.sim; const st = this.r.stats(); const us = this.userTeams();
    const me = sim && us.length ? sim.players[sim.userIdx[us[0]]] : null;
    const lines = [
      `FPS ${this.fps.toFixed(0)}  calls ${st.calls}  tris ${(st.tris / 1000).toFixed(0)}k  geo ${st.geos} tex ${st.tex}`,
      `state ${this.state}  ${this.flow.situationText()}  ${this.flow.scoreText()}`,
      sim ? `sim ${sim.phase} t=${sim.t.toFixed(2)} tick ${sim.tick} kind ${sim.cfg.kind} pass ${sim.pass} kick ${sim.kick.state}` : '',
      sim ? `ball ${sim.ball.state} pos ${sim.ball.pos.x.toFixed(1)},${sim.ball.pos.y.toFixed(1)},${sim.ball.pos.z.toFixed(1)} v ${sim.ball.vel.length().toFixed(1)} holder ${sim.holder()?.name ?? '-'}` : '',
      sim?.cfg.offPlay ? `off ${sim.cfg.offPlay.name} (${sim.cfg.offPlay.formation})  def ${sim.cfg.defPlay?.name} (${sim.cfg.defPlay?.formation})` : '',
      me ? `user ${me.name} ${me.slot} mode ${MODE_NAMES[me.mode]} spd ${Math.hypot(me.vel.x, me.vel.z).toFixed(1)}/${me.maxSpeed.toFixed(1)} sta ${(me.stamina * 100).toFixed(0)}%` : '',
      sim ? `events ${sim.events.slice(-3).map(e => e.type).join(',')}  frames ${sim.frames.length}` : '',
      `weather ${this.flow.weather.kind} wind ${Math.hypot(this.flow.weather.wind.x, this.flow.weather.wind.z).toFixed(1)} yd/s  quality ${this.r.quality}`,
    ];
    this.debugEl.textContent = lines.filter(Boolean).join('\n');
  }
}
export function controlsHelp(input: Input) {
  const g = (b: Btn) => input.glyph(0, b);
  return `Move: stick/WASD · Sprint ${g('RT')} · Pass: ${g('A')} ${g('B')} ${g('X')} ${g('Y')} ${g('RB')} · Camera ${g('SELECT')} · Pause ${g('START')} · Debug \``;
}
function shade(hex: string) { const c = new THREE.Color(hex); c.offsetHSL(0, 0, -0.12); return '#' + c.getHexString(); }
function weatherText(f: GameFlow) {
  const w = f.weather; const ws = Math.hypot(w.wind.x, w.wind.z) * 0.9144 * 2.237; // yd/s -> mph
  const k = { clear: 'Clear', night: 'Night · Clear', rain: 'Rain', snow: 'Snow', fog: 'Fog', dome: 'Indoors' }[w.kind];
  return w.kind === 'dome' ? 'Indoors · 70°F' : `${k} · ${w.temp}°F · Wind ${ws.toFixed(0)} mph`;
}
void FIELD;
