/**
 * Procedural stadium audio (no sample assets): crowd bed and swells from filtered noise, referee
 * whistle, pads collision thuds, ball pops, kick thumps, an organ/horn stinger, plus QB cadence and
 * play-by-play through the browser's built-in speech synthesis (generic system voices; no cloned voices).
 */
export class GameAudio {
  ctx: AudioContext | null = null; master!: GainNode; crowdGain!: GainNode; crowdFilter!: BiquadFilterNode; sfx!: GainNode;
  private noise!: AudioBuffer; private excite = 0.2; private targetExcite = 0.2;
  volume = { master: 0.8, crowd: 0.8, sfx: 0.9, commentary: 0.9 };
  commentary = true; cadence = true; muted = false;
  private voices: SpeechSynthesisVoice[] = [];
  private lastSpeak = 0;
  /** must be called from a user gesture */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as any).webkitAudioContext; if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = this.volume.master; this.master.connect(ctx.destination);
    this.sfx = ctx.createGain(); this.sfx.gain.value = this.volume.sfx; this.sfx.connect(this.master);
    // pink-ish noise buffer
    const len = ctx.sampleRate * 3; this.noise = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = this.noise.getChannelData(ch); let b0 = 0, b1 = 0, b2 = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0527; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.12; } }
    // crowd bed: two detuned noise layers through band filters with slow "murmur" LFO
    this.crowdFilter = ctx.createBiquadFilter(); this.crowdFilter.type = 'bandpass'; this.crowdFilter.frequency.value = 700; this.crowdFilter.Q.value = 0.6;
    this.crowdGain = ctx.createGain(); this.crowdGain.gain.value = 0.15;
    const src = ctx.createBufferSource(); src.buffer = this.noise; src.loop = true; src.connect(this.crowdFilter);
    const src2 = ctx.createBufferSource(); src2.buffer = this.noise; src2.loop = true; src2.playbackRate.value = 0.73;
    const f2 = ctx.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = 420; src2.connect(f2); f2.connect(this.crowdGain);
    this.crowdFilter.connect(this.crowdGain); this.crowdGain.connect(this.master);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.23; const lg = ctx.createGain(); lg.gain.value = 0.03; lfo.connect(lg); lg.connect(this.crowdGain.gain); lfo.start();
    src.start(); src2.start();
    const loadVoices = () => { this.voices = speechSynthesis?.getVoices?.() ?? []; };
    loadVoices(); if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = loadVoices;
  }
  setVolumes() { if (!this.ctx) return; this.master.gain.value = this.muted ? 0 : this.volume.master; this.sfx.gain.value = this.volume.sfx; }
  /** crowd excitement 0..1 */
  setExcitement(e: number) { this.targetExcite = e; }
  update(dt: number) {
    if (!this.ctx) return;
    this.excite += (this.targetExcite - this.excite) * Math.min(1, dt * 1.8);
    const e = this.excite;
    this.crowdGain.gain.setTargetAtTime((0.08 + e * 0.5) * this.volume.crowd, this.ctx.currentTime, 0.1);
    this.crowdFilter.frequency.setTargetAtTime(500 + e * 1400, this.ctx.currentTime, 0.2);
  }
  private burst(freq: number, q: number, dur: number, gain: number, type: BiquadFilterType = 'bandpass') {
    if (!this.ctx) return; const c = this.ctx; const t = c.currentTime;
    const s = c.createBufferSource(); s.buffer = this.noise; const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.sfx); s.start(t, Math.random() * 2); s.stop(t + dur + 0.05);
  }
  private tone(freq: number, dur: number, gain: number, type: OscillatorType = 'sine', when = 0) {
    if (!this.ctx) return; const c = this.ctx; const t = c.currentTime + when;
    const o = c.createOscillator(); o.type = type; o.frequency.value = freq; const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.sfx); o.start(t); o.stop(t + dur + 0.05); return o;
  }
  whistle(long = false) {
    if (!this.ctx) return; const c = this.ctx; const t = c.currentTime; const dur = long ? 0.9 : 0.45;
    const o = c.createOscillator(); o.frequency.value = 2950; const trem = c.createOscillator(); trem.frequency.value = 42; const tg = c.createGain(); tg.gain.value = 180; trem.connect(tg); tg.connect(o.frequency);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.03); g.gain.setValueAtTime(0.12, t + dur - 0.08); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.sfx); o.start(t); trem.start(t); o.stop(t + dur + 0.05); trem.stop(t + dur + 0.05);
  }
  hit(power: number) { this.burst(180, 0.8, 0.18 + power * 0.12, 0.25 + power * 0.5, 'lowpass'); this.burst(1200, 2, 0.06, 0.12 * power); }
  pads() { this.burst(260, 1.2, 0.12, 0.18, 'lowpass'); }
  catchPop() { this.burst(1600, 3, 0.05, 0.2); this.tone(320, 0.06, 0.05, 'triangle'); }
  kick() { this.burst(90, 0.7, 0.2, 0.7, 'lowpass'); this.burst(2400, 1, 0.04, 0.15); }
  roar(amount = 1) { this.setExcitement(Math.min(1, 0.4 + amount * 0.6)); setTimeout(() => this.setExcitement(0.25), 2600 + amount * 1500); }
  groan() { this.burst(300, 0.5, 1.4, 0.25, 'lowpass'); }
  horn() { [0, 0.18, 0.36].forEach((w, i) => this.tone([392, 523, 659][i], 0.5, 0.06, 'sawtooth', w)); }
  organ() { [523, 587, 659, 784, 659, 784].forEach((f, i) => this.tone(f, 0.18, 0.05, 'square', i * 0.16)); }
  uiMove() { this.tone(880, 0.05, 0.03, 'triangle'); }
  uiOk() { this.tone(660, 0.08, 0.05, 'triangle'); this.tone(990, 0.1, 0.04, 'triangle', 0.06); }
  uiBack() { this.tone(440, 0.08, 0.04, 'triangle'); }
  speak(text: string, opts: { rate?: number; pitch?: number; force?: boolean; voice?: 'pbp' | 'qb' } = {}) {
    if (!('speechSynthesis' in window) || this.muted) return;
    if (opts.voice !== 'qb' && !this.commentary) return;
    if (opts.voice === 'qb' && !this.cadence) return;
    const now = performance.now();
    if (!opts.force && now - this.lastSpeak < 1200 && speechSynthesis.speaking) return;
    if (opts.force) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const en = this.voices.filter(v => v.lang.startsWith('en'));
    if (en.length) u.voice = opts.voice === 'qb' ? en[Math.min(1, en.length - 1)] : en[0];
    u.rate = opts.rate ?? 1.08; u.pitch = opts.pitch ?? 1; u.volume = this.volume.commentary * this.volume.master;
    speechSynthesis.speak(u); this.lastSpeak = now;
  }
}
