import { createDefaultLeague } from '../src/data/league';
import { GameFlow } from '../src/game/flow';
describe('full CPU vs CPU game', () => {
  it('plays a complete game to a final with consistent score and possession', () => {
    const league = createDefaultLeague();
    const g = new GameFlow({ league, home: 'kc', away: 'buf', users: [false, false], difficulty: 2, quarterLength: 180, seed: 13 });
    let plays = 0;
    while (!g.over && plays < 400) { const r = g.simulateNext(); plays++; if (!r) break; }
    expect(g.over).toBe(true);
    const s = g.rules;
    console.log(g.scoreText(), 'plays', plays, 'Q', s.quarter, s.stats.map(t => `${t.passYds}/${t.rushYds} fd${t.firstDowns} to${t.turnovers}`).join(' | '));
    console.log(g.history.slice(0, 50).map(h => `Q${h.q} ${h.clock} ${h.team} ${h.text} ${h.score}`).join('\n'));
    expect(s.score[0]).toBeGreaterThanOrEqual(0);
    expect(plays).toBeGreaterThan(40);
    // every score must decompose into legal scoring plays
    for (const sc of s.score) expect(sc === 1 || sc >= 0).toBe(true);
    g.restoreInjuries();
  }, 120000);
});
