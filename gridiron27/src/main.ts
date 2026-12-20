import './style.css';
import { h, clear, teamBadge, downloadText } from './ui/dom';
import { createDefaultLeague, importLeague, exportLeague, type League } from './data/league';
import { teamRatings, ATTR_KEYS, ATTR_LABEL, computeOverall, buildDepthChart } from './data/roster';
import { DIVISIONS } from './data/teams';
import { GameRenderer, type Quality, QUALITY } from './render/scene';
import { MenuScene } from './render/menuscene';
import { CAM_MODES, CAM_LABEL } from './render/camera';
import { Input, type Btn } from './core/input';
import { GameAudio } from './audio/audio';
import { SaveStore } from './core/save';
import { GameFlow } from './game/flow';
import { Match, controlsHelp } from './game/match';
import { mergeSettings, DIFF_LABEL, type Settings } from './game/settings';
import { createFranchise, standings, simWeek, advance, userGame, recordUserResult, quickSimGame, type Franchise } from './game/franchise';
import { RNG } from './core/rng';

const bootBar = document.getElementById('bootbar') as HTMLElement; const bootMsg = document.getElementById('bootmsg') as HTMLElement;
const progress = (p: number, m: string) => { bootBar.style.width = `${p * 100}%`; bootMsg.textContent = m.toUpperCase(); };
function fatal(msg: string, detail = '') {
  const boot = document.getElementById('boot')!; boot.classList.remove('hidden');
  boot.append(h('div', { class: 'err' }, `${msg}\n\n${detail}`));
}
function webglOK() { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } }

type Screen = 'main' | 'playnow' | 'practice' | 'franchise' | 'creation' | 'settings' | 'controls' | 'locked';

class App {
  league!: League; store!: SaveStore; settings!: Settings; input!: Input; audio = new GameAudio(); r!: GameRenderer;
  ui = document.getElementById('ui')!; menu: MenuScene | null = null; match: Match | null = null;
  screen: Screen = 'main'; sel = 0; el: HTMLElement | null = null; last = performance.now();
  franchise: Franchise | null = null; private lockedName = '';
  private navY = 0; private navX = 0;
  // play now config
  cfg = { home: 'kc', away: 'buf', side: 'home' as 'home' | 'away' | 'cpu' | '2p', row: 0 };

  async boot() {
    progress(0.1, 'Checking graphics');
    if (!webglOK()) { fatal('WebGL is not available.', 'GRIDIRON 27 renders with WebGL2/WebGL. Enable hardware acceleration in your browser settings, update your GPU driver, or try a current Chrome/Edge/Firefox/Safari.'); return; }
    progress(0.25, 'Opening saves');
    this.store = await SaveStore.open();
    const s = await this.store.load<Partial<Settings>>('settings');
    this.settings = mergeSettings(s.data);
    progress(0.4, 'Loading league');
    const custom = await this.store.load<League>('league:custom');
    this.league = custom.data ?? createDefaultLeague();
    if (custom.error) console.warn('league save', custom.error);
    const fr = await this.store.load<Franchise>('franchise:current'); this.franchise = fr.data;
    progress(0.6, 'Building stadium');
    this.input = new Input(this.settings.keys);
    try { this.r = new GameRenderer(document.getElementById('gl')!, this.settings.quality); }
    catch (e) { fatal('Could not start the renderer.', String(e)); return; }
    this.input.onDisconnect = i => { if (this.match) this.toast(`Controller ${i + 1} disconnected — game paused`); };
    this.input.onConnect = (i, id) => this.toast(`Controller ${i + 1} connected: ${id.slice(0, 40)}`);
    this.applyAudioSettings();
    progress(0.85, 'Warming up');
    this.openMenu();
    progress(1, 'Ready');
    setTimeout(() => document.getElementById('boot')!.classList.add('hidden'), 250);
    const unlock = () => { this.audio.start(); this.applyAudioSettings(); };
    window.addEventListener('pointerdown', unlock, { once: false }); window.addEventListener('keydown', unlock, { once: false });
    requestAnimationFrame(this.loop);
  }
  applyAudioSettings() { const v = this.settings.volume; this.audio.volume = { ...v }; this.audio.commentary = this.settings.commentary; this.audio.cadence = this.settings.cadence; this.audio.setVolumes(); }
  saveSettings() { void this.store.save('settings', this.settings); }
  loop = (now: number) => {
    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    try {
      this.input.poll(dt);
      if (this.match) this.match.update(dt);
      else { this.menu?.update(dt); this.updateMenu(); this.audio.update(dt); this.r.render(dt, 0.45); }
    } catch (e) { console.error(e); this.crash(e); return; }
    requestAnimationFrame(this.loop);
  };
  crash(e: unknown) {
    // recover to the main menu instead of leaving a dead screen
    try { this.match?.destroy(); } catch { /* ignore */ }
    this.match = null; this.toast(`Recovered from an error: ${(e as Error)?.message ?? e}`);
    this.openMenu(); requestAnimationFrame(this.loop);
  }
  toast(t: string) { const e = h('div', { class: 'toast' }, t); this.ui.append(e); setTimeout(() => e.remove(), 3500); }

  // ------------------------------------------------------------------ menus
  openMenu() {
    this.menu?.dispose();
    const ids = this.league.teams.map(t => t.id); const featured = this.league.teams.find(t => t.id === this.cfg.home) ?? this.league.teams[new RNG(Date.now()).int(0, ids.length - 1)];
    const opp = this.league.teams.find(t => t.id === this.cfg.away) ?? this.league.teams[0];
    this.menu = new MenuScene(this.r, featured, opp, this.league.rosters[featured.id]);
    this.show('main');
  }
  show(s: Screen) { this.screen = s; this.sel = 0; this.render(); }
  render() {
    this.el?.remove(); this.el = h('div', { class: 'screen' }); this.ui.append(this.el);
    switch (this.screen) {
      case 'main': this.renderMain(); break;
      case 'playnow': case 'practice': this.renderPlayNow(); break;
      case 'franchise': this.renderFranchise(); break;
      case 'creation': this.renderCreation(); break;
      case 'settings': this.renderSettings(); break;
      case 'controls': this.renderControls(); break;
      case 'locked': this.renderLocked(); break;
    }
  }
  private mainItems() {
    return [
      { k: 'Play Now', d: 'Exhibition: vs CPU, local 2-player, or CPU vs CPU', fn: () => this.show('playnow') },
      { k: 'Franchise', d: 'Lite: 17-game season, standings, play or sim each week', fn: () => this.show('franchise') },
      { k: 'Practice', d: 'Run any play from the playbook against the CPU', fn: () => this.show('practice') },
      { k: 'Superstar', d: 'Not implemented in this build', locked: true, fn: () => { this.lockedName = 'Superstar'; this.show('locked'); } },
      { k: 'Ultimate Squad', d: 'Not implemented in this build', locked: true, fn: () => { this.lockedName = 'Ultimate Squad'; this.show('locked'); } },
      { k: 'Creation Center', d: 'Edit players, import/export league JSON', fn: () => this.show('creation') },
      { k: 'Settings', d: 'Graphics, gameplay, audio', fn: () => this.show('settings') },
      { k: 'Controls', d: 'Controller and keyboard layout, remap keys', fn: () => this.show('controls') },
    ];
  }
  private renderMain() {
    const items = this.mainItems();
    const list = h('div', { class: 'mlist' }, ...items.map((it, i) => h('div', { class: `mitem ${i === this.sel ? 'sel' : ''} ${it.locked ? 'locked' : ''}`, onclick: () => { this.sel = i; this.audio.uiOk(); it.fn(); }, onmouseenter: () => { this.sel = i; this.highlightList(); } },
      it.k, h('small', {}, it.d), it.locked ? h('span', { class: 'tag' }, 'NOT IN BUILD') : null)));
    const fr = this.franchise ? `Franchise: ${this.franchise.team.toUpperCase()} · Week ${Math.min(17, this.franchise.week)}` : '';
    this.el!.append(h('div', { class: 'menu-left' },
      h('div', { class: 'brand' }, 'GRIDIRON ', h('span', {}, '27'), h('small', {}, 'NEXT-GEN FOOTBALL SIMULATION')),
      list,
      h('div', { class: 'foot' }, `${this.league.source} · ${fr}`)),
      this.hintbar([['A', 'Select'], ['B', 'Back']]));
  }
  private hintbar(items: [Btn, string][]) { return h('div', { class: 'hintbar' }, ...items.map(([b, t]) => h('span', { class: 'hint' }, h('b', {}, this.input.glyph(0, b)), t))); }
  private highlightList() { this.el?.querySelectorAll('.mitem, .opt').forEach((e, i) => e.classList.toggle('sel', i === this.sel)); }

  private renderPlayNow() {
    const L = this.league; const T = (id: string) => L.teams.find(t => t.id === id)!;
    const card = (id: string, label: string, ctl: string) => {
      const t = T(id); const r = teamRatings(L.rosters[id]);
      return h('div', { class: 'tcard panel' }, h('div', { class: 'stripe', style: { background: `linear-gradient(135deg, ${t.primary} 0 40%, ${t.secondary} 40% 55%, ${t.accent} 55% 60%, transparent 60%)` } }),
        h('div', { class: 'sub' }, label), teamBadge(t, 96), h('div', { class: 'city' }, t.city), h('div', { class: 'name' }, t.name),
        h('div', { class: 'sub' }, `${t.conference} · ${t.division.replace(/^(AFC|NFC) /, '')} · ${t.stadium.name}`),
        h('div', { class: 'ratings' }, ...[['OVR', r.ovr], ['OFF', r.off], ['DEF', r.def], ['ST', r.st]].map(([k, v]) => h('div', { class: 'rt' }, h('b', {}, String(v)), h('span', {}, String(k))))),
        h('div', { class: 'sub' }, `Offense: ${t.offense} · Defense: ${t.defense}`),
        h('div', { class: `ctrlslot ${ctl !== 'CPU' ? 'on' : ''}` }, ctl));
    };
    const side = this.cfg.side; const practice = this.screen === 'practice';
    const ctlA = side === 'away' ? 'PLAYER 1' : side === '2p' ? 'PLAYER 2' : 'CPU';
    const ctlH = side === 'home' || side === '2p' ? 'PLAYER 1' : 'CPU';
    const opts = this.playOpts();
    this.el!.append(h('div', { class: 'ts' },
      card(this.cfg.away, practice ? 'Defense (CPU)' : 'Away', practice ? 'CPU' : ctlA),
      h('div', {}, h('div', { class: 'vs' }, practice ? 'PRACTICE' : 'VS'),
        h('div', { class: 'opts' }, ...opts.map((o, i) => h('div', { class: `opt ${i === this.sel ? 'sel' : ''}`, onclick: () => { this.sel = i; o.change(1); this.render(); } }, h('span', {}, o.k), h('b', {}, o.v)))),
        h('div', { style: { display: 'flex', gap: '10px', marginTop: '16px', justifyContent: 'center' } }, h('button', { class: 'btnx primary', onclick: () => this.startGame() }, practice ? 'Start Practice' : 'Kick Off'), h('button', { class: 'btnx', onclick: () => this.show('main') }, 'Back'))),
      card(this.cfg.home, practice ? 'Your Offense' : 'Home', practice ? 'PLAYER 1' : ctlH)),
      this.hintbar([['A', practice ? 'Start' : 'Kick Off'], ['B', 'Back'], ['LEFT', 'Change'], ['RIGHT', 'Change']]));
  }
  private playOpts() {
    const ids = this.league.teams.map(t => t.id); const cyc = (cur: string, d: number) => ids[(ids.indexOf(cur) + d + ids.length) % ids.length];
    const s = this.settings; const practice = this.screen === 'practice';
    const opts: { k: string; v: string; change: (d: number) => void }[] = [
      { k: practice ? 'Your team' : 'Home team', v: this.cfg.home.toUpperCase(), change: d => { this.cfg.home = cyc(this.cfg.home, d); if (this.cfg.home === this.cfg.away) this.cfg.home = cyc(this.cfg.home, d); } },
      { k: practice ? 'Opponent' : 'Away team', v: this.cfg.away.toUpperCase(), change: d => { this.cfg.away = cyc(this.cfg.away, d); if (this.cfg.home === this.cfg.away) this.cfg.away = cyc(this.cfg.away, d); } },
    ];
    if (!practice) opts.push({ k: 'Controllers', v: { home: 'P1 = Home', away: 'P1 = Away', cpu: 'CPU vs CPU', '2p': 'P1 Home · P2 Away' }[this.cfg.side], change: d => { const o = ['home', 'away', '2p', 'cpu'] as const; this.cfg.side = o[(o.indexOf(this.cfg.side as any) + d + 4) % 4]; } });
    opts.push(
      { k: 'Difficulty', v: DIFF_LABEL[s.difficulty], change: d => { s.difficulty = (s.difficulty + d + 4) % 4; this.saveSettings(); } },
      { k: 'Quarter length', v: `${s.quarterLength / 60} min`, change: d => { const L = [60, 120, 180, 300, 480, 600, 900]; s.quarterLength = L[(L.indexOf(s.quarterLength) + d + L.length) % L.length]; this.saveSettings(); } },
      { k: 'Weather', v: s.weather, change: d => { const W = ['auto', 'clear', 'night', 'rain', 'snow', 'fog'] as const; s.weather = W[(W.indexOf(s.weather) + d + W.length) % W.length]; this.saveSettings(); } },
    );
    return opts;
  }
  startGame(fr?: { home: string; away: string; users: [boolean, boolean] }) {
    this.audio.start(); this.applyAudioSettings();
    const practice = this.screen === 'practice' && !fr;
    const users: [boolean, boolean] = fr ? fr.users : practice ? [true, false] : this.cfg.side === 'home' ? [true, false] : this.cfg.side === 'away' ? [false, true] : this.cfg.side === '2p' ? [true, true] : [false, false];
    const flow = new GameFlow({ league: this.league, home: fr?.home ?? this.cfg.home, away: fr?.away ?? this.cfg.away, users, difficulty: this.settings.difficulty, quarterLength: this.settings.quarterLength, seed: (Date.now() % 1e6) | 0, weather: this.settings.weather });
    if (practice) { flow.rules.phase = 'scrimmage'; flow.rules.possession = 0; flow.rules.yardLine = 25; flow.rules.down = 1; flow.rules.toGo = 10; }
    this.menu?.dispose(); this.menu = null; this.el?.remove(); this.el = null;
    this.match = new Match(flow, this.r, this.input, this.audio, this.ui, this.settings, {
      onExit: f => { this.match?.destroy(); this.match = null; if (fr && f.over) this.finishFranchiseGame(f); this.openMenu(); if (fr) this.show('franchise'); },
      saveStats: f => void this.saveCareer(f),
    }, { practice });
  }
  async saveCareer(f: GameFlow) {
    const prev = (await this.store.load<Record<string, Record<string, number>>>('career')).data ?? {};
    for (const [id, l] of f.stats) { const c = prev[id] ?? {}; for (const [k, v] of Object.entries(l)) c[k] = (c[k] ?? 0) + v; c.gp = (c.gp ?? 0) + 1; prev[id] = c; }
    await this.store.save('career', prev);
  }

  // ------------------------------------------------------------------ franchise
  private renderFranchise() {
    const L = this.league; const f = this.franchise;
    if (!f) {
      const ids = L.teams.map(t => t.id);
      this.el!.append(h('div', { class: 'center panel pause' }, h('div', { class: 'title' }, 'New Franchise'), h('div', { class: 'sub' }, 'Choose the team you will coach'),
        h('div', { class: 'list', style: { marginTop: '12px', display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px' } }, ...ids.map(id => { const t = L.teams.find(x => x.id === id)!; return h('div', { class: 'row2', onclick: async () => { this.franchise = createFranchise(L, id); await this.store.save('franchise:current', this.franchise); this.render(); } }, teamBadge(t, 24), `${t.city} ${t.name}`); })),
        h('div', { style: { marginTop: '12px' } }, h('button', { class: 'btnx', onclick: () => this.show('main') }, 'Back'))));
      return;
    }
    const st = standings(L, f); const me = st.find(s => s.team === f.team)!; const t = L.teams.find(x => x.id === f.team)!;
    const g = userGame(f); const done = f.week > 17;
    const opp = g ? (g.home === f.team ? g.away : g.home) : '';
    const nm = (id: string) => L.teams.find(x => x.id === id)!.abbr;
    const div = st.filter(s => s.div === t.division);
    const left = h('div', { class: 'panel', style: { padding: '22px', width: '520px' } },
      h('div', { style: { display: 'flex', gap: '14px', alignItems: 'center' } }, teamBadge(t, 64), h('div', {}, h('div', { class: 'title' }, `${t.city} ${t.name}`), h('div', { class: 'sub' }, `Season ${f.season} · ${me.w}-${me.l}${me.t ? '-' + me.t : ''} · ${done ? 'Regular season complete' : 'Week ' + f.week}`))),
      g && !done ? h('div', { style: { marginTop: '16px' } }, h('div', { class: 'sub' }, `Week ${f.week}`), h('div', { class: 'title', style: { fontSize: '26px' } }, `${g.home === f.team ? 'vs' : '@'} ${L.teams.find(x => x.id === opp)!.city} ${L.teams.find(x => x.id === opp)!.name}`),
        h('div', { style: { display: 'flex', gap: '10px', marginTop: '10px' } },
          h('button', { class: 'btnx primary', onclick: () => this.startGame({ home: g.home, away: g.away, users: [g.home === f.team, g.away === f.team] }) }, 'Play Game'),
          h('button', { class: 'btnx', onclick: async () => { const [hs, as] = quickSimGame(L, g.home, g.away, new RNG(f.seed + f.week * 7)); recordUserResult(f, hs, as); advance(L, f); await this.store.save('franchise:current', f); this.toast(`Simmed: ${nm(g.away)} ${as} @ ${nm(g.home)} ${hs}`); this.render(); } }, 'Sim Game'))) : h('div', { class: 'sub', style: { marginTop: '16px' } }, 'Playoffs are not implemented in this build. Start a new franchise to play another season.'),
      h('div', { class: 'sub', style: { marginTop: '18px' } }, 'Division'),
      h('table', { class: 'stats-table' }, h('tr', {}, h('th', {}, 'Team'), h('th', {}, 'W'), h('th', {}, 'L'), h('th', {}, 'T'), h('th', {}, 'PF'), h('th', {}, 'PA')), ...div.map(s => h('tr', {}, h('td', {}, nm(s.team)), h('td', {}, String(s.w)), h('td', {}, String(s.l)), h('td', {}, String(s.t)), h('td', {}, String(s.pf)), h('td', {}, String(s.pa))))),
      h('div', { style: { display: 'flex', gap: '10px', marginTop: '16px' } }, h('button', { class: 'btnx', onclick: () => this.show('main') }, 'Back'), h('button', { class: 'btnx', onclick: async () => { if (confirm('Delete this franchise?')) { await this.store.remove('franchise:current'); this.franchise = null; this.render(); } } }, 'Delete Franchise')));
    const sched = h('div', { class: 'panel list', style: { padding: '14px', width: '380px' } }, h('div', { class: 'sub' }, 'Schedule'), ...f.schedule.filter(x => x.home === f.team || x.away === f.team).map(x => h('div', { class: `row2 ${x.week === f.week ? 'sel' : ''}` }, h('span', { class: 'pill' }, `W${x.week}`), `${x.home === f.team ? 'vs' : '@'} ${nm(x.home === f.team ? x.away : x.home)}`, h('span', { style: { marginLeft: 'auto' } }, x.played ? `${x.home === f.team ? x.hs : x.as}-${x.home === f.team ? x.as : x.hs} ${((x.home === f.team ? x.hs! : x.as!) > (x.home === f.team ? x.as! : x.hs!)) ? 'W' : 'L'}` : ''))));
    const league = h('div', { class: 'panel list', style: { padding: '14px', width: '300px' } }, h('div', { class: 'sub' }, 'League standings'), ...st.slice(0, 32).map((s, i) => h('div', { class: 'row2' }, h('span', { class: 'pill' }, String(i + 1)), nm(s.team), h('span', { style: { marginLeft: 'auto' } }, `${s.w}-${s.l}`))));
    this.el!.append(h('div', { style: { display: 'flex', gap: '18px', margin: 'auto', alignItems: 'flex-start' } }, left, sched, league));
  }
  private async finishFranchiseGame(flow: GameFlow) {
    const f = this.franchise; if (!f) return;
    recordUserResult(f, flow.rules.score[0], flow.rules.score[1]); advance(this.league, f); await this.store.save('franchise:current', f);
  }

  // ------------------------------------------------------------------ creation center
  private ccTeam = 'kc'; private ccPlayer: string | null = null;
  private renderCreation() {
    const L = this.league; const r = L.rosters[this.ccTeam]; const ids = L.teams.map(t => t.id);
    const teamSel = h('select', { class: 'input', onchange: (e: Event) => { this.ccTeam = (e.target as HTMLSelectElement).value; this.ccPlayer = null; this.render(); } }, ...ids.map(id => { const o = h('option', { value: id }, `${L.teams.find(t => t.id === id)!.city} ${L.teams.find(t => t.id === id)!.name}`); if (id === this.ccTeam) o.setAttribute('selected', ''); return o; }));
    const list = h('div', { class: 'list', style: { width: '420px' } }, ...r.players.slice().sort((a, b) => a.pos.localeCompare(b.pos) || b.ovr - a.ovr).map(p => h('div', { class: `row2 ${p.id === this.ccPlayer ? 'sel' : ''}`, onclick: () => { this.ccPlayer = p.id; this.render(); } }, h('span', { class: 'pill' }, p.pos), `#${p.number} ${p.first} ${p.last}`, h('span', { style: { marginLeft: 'auto' } }, `${p.ovr} OVR`))));
    const p = r.players.find(x => x.id === this.ccPlayer);
    const editor = h('div', { class: 'panel', style: { padding: '16px', width: '520px' } });
    if (p) {
      const field = (label: string, val: string | number, set: (v: string) => void, type = 'text') => h('label', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px', margin: '4px 0' } }, label, h('input', { class: 'input', value: String(val), type, onchange: (e: Event) => { set((e.target as HTMLInputElement).value); p.ovr = computeOverall(p.pos, p.attrs); r.depth = buildDepthChart(r.players); this.render(); } }));
      editor.append(h('div', { class: 'title', style: { fontSize: '24px' } }, `${p.first} ${p.last}`), h('div', { class: 'sub' }, `${p.pos} · ${p.archetype} · ${p.ovr} OVR · ${p.college}`),
        field('First name', p.first, v => (p.first = v.slice(0, 16))), field('Last name', p.last, v => (p.last = v.slice(0, 18))),
        field('Number', p.number, v => { const n = Math.max(0, Math.min(99, parseInt(v) || 0)); if (!r.players.some(o => o !== p && o.number === n)) p.number = n; else this.toast(`#${n} is taken`); }, 'number'),
        h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: '14px', maxHeight: '40vh', overflow: 'auto' } }, ...ATTR_KEYS.map(k => field(ATTR_LABEL[k], p.attrs[k], v => (p.attrs[k] = Math.max(0, Math.min(99, parseInt(v) || 0))), 'number'))));
    } else editor.append(h('div', { class: 'sub' }, 'Select a player to edit. Changes are saved to your custom league.'));
    const fileIn = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' }, onchange: async (e: Event) => {
      const file = (e.target as HTMLInputElement).files?.[0]; if (!file) return;
      try { this.league = importLeague(await file.text()); await this.store.save('league:custom', this.league); this.toast(`Imported league: ${this.league.teams.length} teams`); this.ccTeam = this.league.teams[0].id; this.render(); }
      catch (err) { this.toast(`Import failed: ${(err as Error).message}`); }
    } }) as HTMLInputElement;
    this.el!.append(h('div', { style: { margin: 'auto', display: 'flex', flexDirection: 'column', gap: '12px' } },
      h('div', { class: 'title' }, 'Creation Center'),
      h('div', { class: 'sub' }, 'All teams, players and logos are fictional. You can import your own league file (same JSON format as Export).'),
      h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center' } }, teamSel,
        h('button', { class: 'btnx primary', onclick: async () => { await this.store.save('league:custom', this.league); this.toast('League saved'); } }, 'Save League'),
        h('button', { class: 'btnx', onclick: () => downloadText('gridiron27-league.json', exportLeague(this.league)) }, 'Export JSON'),
        h('button', { class: 'btnx', onclick: () => fileIn.click() }, 'Import JSON'), fileIn,
        h('button', { class: 'btnx', onclick: async () => { if (!confirm('Reset to the default generated league?')) return; this.league = createDefaultLeague(); await this.store.remove('league:custom'); this.render(); } }, 'Reset'),
        h('button', { class: 'btnx', onclick: () => this.show('main') }, 'Back')),
      h('div', { style: { display: 'flex', gap: '14px' } }, h('div', { class: 'panel', style: { padding: '8px' } }, list), editor)));
    void DIVISIONS;
  }

  // ------------------------------------------------------------------ settings & controls
  private settingOpts() {
    const s = this.settings; const Q: Quality[] = ['low', 'medium', 'high', 'ultra'];
    const vol = (k: keyof Settings['volume'], label: string) => ({ k: label, v: `${Math.round(s.volume[k] * 100)}%`, change: (d: number) => { s.volume[k] = Math.max(0, Math.min(1, Math.round((s.volume[k] + d * 0.1) * 10) / 10)); this.applyAudioSettings(); } });
    return [
      { k: 'Graphics quality', v: `${s.quality.toUpperCase()} (reload)`, change: (d: number) => { s.quality = Q[(Q.indexOf(s.quality) + d + 4) % 4]; } },
      { k: 'Default camera', v: CAM_LABEL[s.camera], change: (d: number) => { s.camera = CAM_MODES[(CAM_MODES.indexOf(s.camera) + d + CAM_MODES.length) % CAM_MODES.length]; } },
      { k: 'Difficulty', v: DIFF_LABEL[s.difficulty], change: (d: number) => { s.difficulty = (s.difficulty + d + 4) % 4; } },
      { k: 'Quarter length', v: `${s.quarterLength / 60} min`, change: (d: number) => { const L = [60, 120, 180, 300, 480, 600, 900]; s.quarterLength = L[(L.indexOf(s.quarterLength) + d + L.length) % L.length]; } },
      { k: 'Route art (pre-snap)', v: s.routeArt ? 'On' : 'Off', change: () => { s.routeArt = !s.routeArt; } },
      { k: 'Auto instant replays', v: s.autoReplay ? 'On' : 'Off', change: () => { s.autoReplay = !s.autoReplay; } },
      { k: 'Controller vibration', v: s.vibration ? 'On' : 'Off', change: () => { s.vibration = !s.vibration; } },
      vol('master', 'Master volume'), vol('crowd', 'Crowd volume'), vol('sfx', 'Effects volume'), vol('commentary', 'Commentary volume'),
      { k: 'Commentary (system TTS)', v: s.commentary ? 'On' : 'Off', change: () => { s.commentary = !s.commentary; this.applyAudioSettings(); } },
      { k: 'QB cadence', v: s.cadence ? 'On' : 'Off', change: () => { s.cadence = !s.cadence; this.applyAudioSettings(); } },
      { k: 'Debug overlay', v: s.debug ? 'On' : 'Off', change: () => { s.debug = !s.debug; } },
    ];
  }
  private renderSettings() {
    const opts = this.settingOpts();
    this.el!.append(h('div', { class: 'center panel pause' }, h('div', { class: 'title' }, 'Settings'), h('div', { class: 'sub' }, `Renderer: WebGL2 · ${this.r.renderer.capabilities.maxTextureSize}px textures · current preset ${this.r.quality.toUpperCase()} (${QUALITY[this.r.quality].crowd} fans, shadows ${QUALITY[this.r.quality].shadow || 'off'})`),
      h('div', { class: 'opts' }, ...opts.map((o, i) => h('div', { class: `opt ${i === this.sel ? 'sel' : ''}`, onclick: () => { this.sel = i; o.change(1); this.saveSettings(); this.render(); } }, h('span', {}, o.k), h('b', {}, o.v)))),
      h('div', { style: { display: 'flex', gap: '10px', marginTop: '14px' } }, h('button', { class: 'btnx primary', onclick: () => { this.saveSettings(); this.show('main'); } }, 'Done'), h('button', { class: 'btnx', onclick: () => { this.saveSettings(); location.reload(); } }, 'Apply & Reload'))),
      this.hintbar([['LEFT', 'Change'], ['RIGHT', 'Change'], ['B', 'Back']]));
  }
  private rebinding: string | null = null;
  private renderControls() {
    const km = this.settings.keys; const names: Record<string, string> = { MUP: 'Move up', MDOWN: 'Move down', MLEFT: 'Move left', MRIGHT: 'Move right', A: '✕ / A — snap, receiver 1, stiff arm, dive tackle', B: '○ / B — receiver 2, spin, switch player', X: '□ / X — receiver 3, dive/slide, audible', Y: '△ / Y — receiver 4, hurdle, catch/play ball, hot route', RB: 'R1 / RB — receiver 5, hit stick, flip play', LB: 'L1 / LB — throw away, motion, kneel', RT: 'R2 / RT — sprint', LT: 'L2 / LT — protect / strafe', START: 'Pause', SELECT: 'Camera / formation filter', UP: 'D-pad up — category, QB spy', DOWN: 'D-pad down — category, slide protection', LEFT: 'D-pad left', RIGHT: 'D-pad right', RSUP: 'Right stick up — truck / hit stick', RSDOWN: 'Right stick down — protect', RSLEFT: 'Right stick left — juke', RSRIGHT: 'Right stick right — juke', LS: 'L3', RS: 'R3' };
    const rows = Object.keys(names).map(k => h('div', { class: 'row2', onclick: () => { this.rebinding = k; this.render(); } }, h('span', { style: { flex: '1' } }, names[k]), h('span', { class: 'pill' }, this.rebinding === k ? 'press a key…' : (km as any)[k].map((c: string) => c.replace(/^Key|^Digit/, '')).join(' / '))));
    this.el!.append(h('div', { class: 'center panel pause', style: { width: '760px' } }, h('div', { class: 'title' }, 'Controls'),
      h('div', { class: 'sub' }, 'PS5 DualSense and Xbox controllers use the standard layout automatically (button glyphs adapt). Click a row to rebind its primary keyboard key.'),
      h('div', { class: 'list', style: { maxHeight: '56vh', marginTop: '10px' } }, ...rows),
      h('div', { class: 'sub', style: { marginTop: '10px' } }, controlsHelp(this.input)),
      h('div', { style: { display: 'flex', gap: '10px', marginTop: '12px' } }, h('button', { class: 'btnx primary', onclick: () => { this.saveSettings(); this.show('main'); } }, 'Done'), h('button', { class: 'btnx', onclick: async () => { const { DEFAULT_KEYS } = await import('./core/input'); this.settings.keys = structuredClone(DEFAULT_KEYS); this.input.keyMap = this.settings.keys; this.saveSettings(); this.render(); } }, 'Reset Defaults'))));
    if (this.rebinding) {
      const k = this.rebinding;
      const on = (e: KeyboardEvent) => { e.preventDefault(); (this.settings.keys as any)[k] = [e.code, ...(this.settings.keys as any)[k].filter((c: string) => c !== e.code).slice(1)]; this.input.keyMap = this.settings.keys; this.rebinding = null; this.saveSettings(); window.removeEventListener('keydown', on, true); this.render(); };
      window.addEventListener('keydown', on, true);
    }
  }
  private renderLocked() {
    this.el!.append(h('div', { class: 'center panel pause' }, h('div', { class: 'title' }, this.lockedName), h('div', { class: 'sub', style: { marginTop: '8px' } }, 'NOT IMPLEMENTED IN THIS BUILD'),
      h('p', {}, `${this.lockedName} mode is planned but has not been built yet. It is listed so the menu reflects the full design; see DEVELOPMENT_STATUS.md for what exists today.`),
      h('button', { class: 'btnx primary', onclick: () => this.show('main') }, 'Back')));
  }

  // ------------------------------------------------------------------ pad navigation for menus
  updateMenu() {
    const m = this.input.menu(); const p = this.input.pads[0];
    const sy = p.ly > 0.6 ? 1 : p.ly < -0.6 ? -1 : 0, sx = p.lx > 0.6 ? 1 : p.lx < -0.6 ? -1 : 0;
    const up = m.up || (sy === 1 && this.navY !== 1), down = m.down || (sy === -1 && this.navY !== -1);
    const left = m.left || (sx === -1 && this.navX !== -1), right = m.right || (sx === 1 && this.navX !== 1);
    this.navY = sy; this.navX = sx;
    const kbUp = this.input.keys.has('ArrowUp') || this.input.keys.has('KeyW');
    void kbUp;
    if (this.screen === 'main') {
      const n = this.mainItems().length;
      if (down) { this.sel = (this.sel + 1) % n; this.audio.uiMove(); this.highlightList(); }
      if (up) { this.sel = (this.sel - 1 + n) % n; this.audio.uiMove(); this.highlightList(); }
      if (m.ok) { this.audio.uiOk(); this.mainItems()[this.sel].fn(); }
      return;
    }
    if (this.screen === 'playnow' || this.screen === 'practice' || this.screen === 'settings') {
      const opts = this.screen === 'settings' ? this.settingOpts() : this.playOpts(); const n = opts.length;
      if (down) { this.sel = (this.sel + 1) % n; this.audio.uiMove(); this.highlightList(); }
      if (up) { this.sel = (this.sel - 1 + n) % n; this.audio.uiMove(); this.highlightList(); }
      if (left || right) { opts[this.sel].change(right ? 1 : -1); this.audio.uiMove(); if (this.screen === 'settings') this.saveSettings(); this.render(); }
      if (m.ok && this.screen !== 'settings') { this.startGame(); return; }
      if (m.back || p.pressed.has('START') && this.screen === 'settings') { this.audio.uiBack(); this.show('main'); }
      return;
    }
    if (m.back && !this.rebinding) { this.audio.uiBack(); this.show('main'); }
  }
}

window.addEventListener('error', e => console.error('Unhandled', e.error));
const app = new App(); (window as any).__g27 = app;
app.boot().catch(e => fatal('GRIDIRON 27 failed to start.', String(e?.stack ?? e)));
