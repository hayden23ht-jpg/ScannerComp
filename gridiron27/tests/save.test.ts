import { SaveStore, MemoryBackend, seal, unseal, checksum } from '../src/core/save';
import { createDefaultLeague, exportLeague, importLeague } from '../src/data/league';
describe('save integrity', () => {
  it('round-trips a full league through a sealed envelope', async () => {
    const store = new SaveStore(new MemoryBackend());
    const L = createDefaultLeague();
    await store.save('league:custom', L);
    const r = await store.load<typeof L>('league:custom');
    expect(r.error).toBeUndefined();
    expect(r.data!.teams.length).toBe(32);
    expect(JSON.stringify(r.data)).toBe(JSON.stringify(L));
  });
  it('detects corruption and recovers from the backup', async () => {
    const b = new MemoryBackend(); const store = new SaveStore(b);
    await store.save('franchise:1', { week: 4, wins: 3 });
    const env: any = await b.get('franchise:1'); env.data.wins = 99; await b.set('franchise:1', env);
    const r = await store.load<{ week: number; wins: number }>('franchise:1');
    expect(r.recovered).toBe(true); expect(r.data!.wins).toBe(3); expect(r.error).toMatch(/checksum/);
  });
  it('rejects unknown versions and garbage', () => {
    expect(unseal({ v: 999, sum: '', data: 1 }).ok).toBe(false);
    expect(unseal('nope').ok).toBe(false);
    const e = seal({ a: 1 }); expect(unseal(e).ok).toBe(true);
    expect(checksum('abc')).not.toBe(checksum('abd'));
  });
  it('league JSON export/import round trip validates', () => {
    const L = createDefaultLeague();
    const back = importLeague(exportLeague(L));
    expect(back.teams.length).toBe(32);
    expect(() => importLeague('{"teams": 5}')).toThrow();
  });
});
