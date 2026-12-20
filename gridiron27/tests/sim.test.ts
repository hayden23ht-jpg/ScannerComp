import { createDefaultLeague, quickConfig, runPlay } from '../src/sim/harness';
import { buildOffensePlaybook } from '../src/playbook/offense';
import { buildDefensePlaybook } from '../src/playbook/defense';
const league = createDefaultLeague();
describe('play simulation', () => {
  it('runs 300 varied scrimmage plays to a legal dead ball', () => {
    const off = buildOffensePlaybook(), def = buildDefensePlaybook();
    const tally: Record<string, number> = {};
    let passAtt = 0, comp = 0, passYds = 0, runs = 0, runYds = 0, ints = 0, sacks = 0;
    for (let i = 0; i < 300; i++) {
      const cfg = quickConfig(league, { offPlay: off[(i * 37) % off.length], defPlay: def[(i * 53) % def.length] }, i + 11);
      const sim = runPlay(cfg);
      expect(sim.phase).toBe('dead');
      expect(sim.result).toBeTruthy();
      const r = sim.result!;
      expect(Number.isFinite(r.endYardLine)).toBe(true);
      tally[sim.deadReason] = (tally[sim.deadReason] ?? 0) + 1;
      const designedRun = cfg.offPlay!.type === 'run';
      if (sim.passTarget >= 0 || sim.deadReason === 'incomplete') { passAtt++; if (r.passYds !== undefined) { comp++; passYds += r.passYds; } }
      else if (designedRun && r.rushYds !== undefined) { runs++; runYds += r.rushYds; }
      if (sim.events.some(e => e.type === 'int')) ints++;
      if (sim.events.some(e => e.type === 'sack')) sacks++;
    }
    const drops = 0; const s = { tally, passAtt, comp, compPct: comp / passAtt, ypa: passYds / passAtt, runs, ypc: runYds / runs, ints, sacks };
    console.log(JSON.stringify(s));
    expect(tally.time ?? 0).toBeLessThan(6);
    expect(s.compPct).toBeGreaterThan(0.35); expect(s.compPct).toBeLessThan(0.85);
    expect(s.ypc).toBeGreaterThan(1.5); expect(s.ypc).toBeLessThan(9);
  });
});
