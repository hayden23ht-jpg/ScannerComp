import { createDefaultLeague } from '../src/data/league';
import { createFranchise, standings, simWeek, recordUserResult, advance, userGame } from '../src/game/franchise';
describe('franchise lite', () => {
  const L = createDefaultLeague();
  it('schedules 17 games per team, one per week, no self games', () => {
    const f = createFranchise(L, 'kc', 7);
    for (const t of L.teams) {
      const gs = f.schedule.filter(g => g.home === t.id || g.away === t.id);
      expect(gs.length).toBe(17);
      expect(new Set(gs.map(g => g.week)).size).toBe(17);
      expect(gs.filter(g => g.home === g.away).length).toBe(0);
      const divGames = gs.filter(g => L.teams.find(x => x.id === (g.home === t.id ? g.away : g.home))!.division === t.division);
      expect(divGames.length).toBe(6);
    }
  });
  it('simulates a whole season into consistent standings', () => {
    const f = createFranchise(L, 'kc', 9);
    while (f.week <= 17) { simWeek(L, f, true); const ug = userGame(f)!; recordUserResult(f, ug.home === 'kc' ? 24 : 17, ug.home === 'kc' ? 17 : 24); advance(L, f); }
    const st = standings(L, f);
    const games = st.reduce((s, x) => s + x.w + x.l + x.t, 0);
    expect(games).toBe(32 * 17);
    const pf = st.reduce((s, x) => s + x.pf, 0), pa = st.reduce((s, x) => s + x.pa, 0); expect(pf).toBe(pa);
    expect(st.find(s => s.team === 'kc')!.w).toBe(17);
  });
});
