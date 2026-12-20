import { buildOffensePlaybook, flipOffPlay } from '../src/playbook/offense';
import { buildDefensePlaybook } from '../src/playbook/defense';
import { offFormation, defFormation } from '../src/playbook/formations';
describe('playbooks', () => {
  it('has at least 250 unique offensive plays with full 11-man assignments', () => {
    const plays = buildOffensePlaybook();
    expect(new Set(plays.map(p => p.id)).size).toBe(plays.length);
    expect(plays.length).toBeGreaterThanOrEqual(250);
    for (const p of plays) {
      const f = offFormation(p.formation);
      expect(f.align.length).toBe(11);
      for (const a of f.align) expect(p.assign[a.slot], `${p.id} ${a.slot}`).toBeTruthy();
    }
  });
  it('has at least 150 unique defensive plays with full assignments', () => {
    const plays = buildDefensePlaybook();
    expect(new Set(plays.map(p => p.id)).size).toBe(plays.length);
    expect(plays.length).toBeGreaterThanOrEqual(150);
    for (const p of plays) { const f = defFormation(p.formation); expect(f.align.length).toBe(11); for (const a of f.align) expect(p.assign[a.slot], `${p.id} ${a.slot}`).toBeTruthy(); }
  });
  it('every pass play has a read progression and flipping mirrors run aim', () => {
    for (const p of buildOffensePlaybook()) {
      if (p.type === 'pass') expect(Object.values(p.assign).some(a => a?.read === 1)).toBe(true);
      if (p.run) expect(flipOffPlay(p).run!.aimLat).toBe(-p.run.aimLat);
    }
  });
});
