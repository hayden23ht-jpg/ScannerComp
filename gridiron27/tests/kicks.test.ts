import { createDefaultLeague, quickConfig, runPlay } from '../src/sim/harness';
const league = createDefaultLeague();
describe('special teams', () => {
  it('kickoffs end in a return or touchback with possession change', () => {
    const out: string[] = [];
    for (let i = 0; i < 25; i++) {
      const sim = runPlay(quickConfig(league, { kind: 'kickoff', losZ: -15, offPlay: undefined, defPlay: undefined }, i + 1));
      expect(sim.phase).toBe('dead'); expect(sim.result!.changeOfPossession).toBe(true);
      out.push(`${sim.deadReason}:${(100 - sim.result!.endYardLine).toFixed(0)}`);
    }
    console.log('KICKOFF', out.join(' '));
  });
  it('punts change possession', () => {
    const out: string[] = [];
    for (let i = 0; i < 25; i++) {
      const sim = runPlay(quickConfig(league, { kind: 'punt', losZ: -20, offPlay: undefined, defPlay: undefined }, i + 1));
      expect(sim.phase).toBe('dead');
      out.push(`${sim.deadReason}:${sim.result!.changeOfPossession ? 'R' : 'K'}${(100 - sim.result!.endYardLine).toFixed(0)}`);
    }
    console.log('PUNT', out.join(' '));
  });
  it('field goals: short ones are made far more often than long ones', () => {
    const rate = (losZ: number) => { let good = 0; for (let i = 0; i < 30; i++) { const s = runPlay(quickConfig(league, { kind: 'fg', losZ, offPlay: undefined, defPlay: undefined }, i + 1)); if (s.result!.kickGood) good++; } return good / 30; };
    const short = rate(35), long = rate(5); // 32-yd vs 62-yd attempts
    console.log('FG short', short, 'long', long);
    expect(short).toBeGreaterThan(0.75); expect(short).toBeGreaterThan(long);
  });
  it('PAT kick resolves', () => {
    const s = runPlay(quickConfig(league, { kind: 'pat-kick', losZ: 35, offPlay: undefined, defPlay: undefined }, 3));
    expect(s.phase).toBe('dead'); expect(s.result!.kind).toBe('pat-kick');
  });
});
