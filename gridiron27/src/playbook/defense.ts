import type { DefFormation, DefPlay, DefSlot, DefAssign, ZoneName } from './types';
import { DEF_FORMATIONS } from './formations';

/** Zone landmarks: lat (offense-right positive), depth off LOS, radius. */
export const ZONES: Record<ZoneName, { lat: number; depth: number; r: number; deep: boolean }> = {
  deep3L: { lat: -17, depth: 17, r: 9, deep: true }, deep3M: { lat: 0, depth: 19, r: 9, deep: true }, deep3R: { lat: 17, depth: 17, r: 9, deep: true },
  deep2L: { lat: -12, depth: 18, r: 12, deep: true }, deep2R: { lat: 12, depth: 18, r: 12, deep: true },
  deep4L: { lat: -19, depth: 15, r: 7, deep: true }, deep4ML: { lat: -7, depth: 17, r: 7, deep: true }, deep4MR: { lat: 7, depth: 17, r: 7, deep: true }, deep4R: { lat: 19, depth: 15, r: 7, deep: true },
  flatL: { lat: -19, depth: 4, r: 6, deep: false }, flatR: { lat: 19, depth: 4, r: 6, deep: false },
  curlL: { lat: -13, depth: 10, r: 6, deep: false }, curlR: { lat: 13, depth: 10, r: 6, deep: false },
  hookL: { lat: -6, depth: 8, r: 5.5, deep: false }, hookR: { lat: 6, depth: 8, r: 5.5, deep: false }, hookM: { lat: 0, depth: 9, r: 6, deep: false },
  tampa: { lat: 0, depth: 15, r: 7, deep: true },
};
const DL: DefSlot[] = ['LE','RE','DT1','DT2','DT3'];
function split(form: DefFormation) {
  const rushers = form.align.filter(a => DL.includes(a.slot) || (a.depth < 2 && !a.slot.startsWith('CB')));
  const cov = form.align.filter(a => !rushers.includes(a));
  return { rushers, cov };
}
type Cov = (form: DefFormation, cov: DefFormation['align'], a: Partial<Record<DefSlot, DefAssign>>) => boolean;
const byLat = (list: DefFormation['align']) => [...list].sort((x, y) => x.lat - y.lat);
const has = (cov: DefFormation['align'], s: DefSlot) => cov.find(c => c.slot === s);
function underneath(list: DefFormation['align'], zones: ZoneName[][], a: Partial<Record<DefSlot, DefAssign>>, match = false) {
  const s = byLat(list); const z = zones[Math.min(s.length, zones.length - 1)] ?? [];
  s.forEach((d, i) => { a[d.slot] = { kind: 'zone', zone: z[i] ?? 'hookM', match }; });
}
const UNDER3: ZoneName[][] = [[], ['hookM'], ['hookL','hookR'], ['flatL','hookM','flatR'], ['flatL','hookL','hookR','flatR'], ['flatL','hookL','hookM','hookR','flatR'], ['flatL','curlL','hookL','hookR','curlR','flatR']];
const UNDER2: ZoneName[][] = [[], ['hookM'], ['hookL','hookR'], ['curlL','hookM','curlR'], ['curlL','hookL','hookR','curlR'], ['curlL','hookL','hookM','hookR','curlR'], ['curlL','hookL','hookM','hookM','hookR','curlR']];
const safeties = (cov: DefFormation['align']) => cov.filter(c => c.slot === 'FS' || c.slot === 'SS' || c.slot === 'DB2');
const cbs = (cov: DefFormation['align']) => cov.filter(c => c.slot === 'CB1' || c.slot === 'CB2');
const COVERAGES: Record<string, Cov> = {
  'Cover 0': (f, cov, a) => { cov.forEach(c => a[c.slot] = { kind: 'man', press: c.slot.startsWith('CB') }); return true; },
  'Cover 1': (f, cov, a) => {
    const fs = has(cov, 'FS') ?? has(cov, 'SS'); if (!fs) return false;
    cov.forEach(c => a[c.slot] = { kind: 'man' }); a[fs.slot] = { kind: 'zone', zone: 'deep3M' }; return true;
  },
  'Press Man': (f, cov, a) => { if (!COVERAGES['Cover 1'](f, cov, a)) return false; cbs(cov).forEach(c => a[c.slot] = { kind: 'man', press: true }); if (has(cov,'NB')) a.NB = { kind: 'man', press: true }; return true; },
  'Off Man': (f, cov, a) => COVERAGES['Cover 1'](f, cov, a),
  'Cover 2': (f, cov, a) => {
    const s = safeties(cov), c = cbs(cov); if (s.length < 2 || c.length < 2) return false;
    const [sl, sr] = byLat(s); a[sl.slot] = { kind: 'zone', zone: 'deep2L' }; a[sr.slot] = { kind: 'zone', zone: 'deep2R' };
    for (const x of s.slice(2)) a[x.slot] = { kind: 'zone', zone: 'hookM' };
    const [cl, cr] = byLat(c); a[cl.slot] = { kind: 'zone', zone: 'flatL' }; a[cr.slot] = { kind: 'zone', zone: 'flatR' };
    underneath(cov.filter(x => !a[x.slot]), UNDER2, a); return true;
  },
  'Tampa 2': (f, cov, a) => { if (!has(cov, 'MLB')) return false; if (!COVERAGES['Cover 2'](f, cov, a)) return false; a.MLB = { kind: 'zone', zone: 'tampa' }; return true; },
  'Cover 2 Man': (f, cov, a) => {
    const s = safeties(cov); if (s.length < 2) return false;
    cov.forEach(c => a[c.slot] = { kind: 'man' });
    const [sl, sr] = byLat(s); a[sl.slot] = { kind: 'zone', zone: 'deep2L' }; a[sr.slot] = { kind: 'zone', zone: 'deep2R' }; return true;
  },
  'Cover 3': (f, cov, a, match = false) => {
    const c = cbs(cov); const fs = has(cov, 'FS'); if (c.length < 2 || !fs) return false;
    const [cl, cr] = byLat(c); a[cl.slot] = { kind: 'zone', zone: 'deep3L', match }; a[cr.slot] = { kind: 'zone', zone: 'deep3R', match }; a.FS = { kind: 'zone', zone: 'deep3M', match };
    underneath(cov.filter(x => !a[x.slot]), UNDER3, a, match); return true;
  },
  'Cover 3 Match': (f, cov, a) => (COVERAGES['Cover 3'] as any)(f, cov, a, true),
  'Cover 4': (f, cov, a) => {
    const s = safeties(cov), c = cbs(cov); if (s.length < 2 || c.length < 2) return false;
    const [cl, cr] = byLat(c), [sl, sr] = byLat(s);
    a[cl.slot] = { kind: 'zone', zone: 'deep4L' }; a[cr.slot] = { kind: 'zone', zone: 'deep4R' };
    a[sl.slot] = { kind: 'zone', zone: 'deep4ML' }; a[sr.slot] = { kind: 'zone', zone: 'deep4MR' };
    for (const x of s.slice(2)) a[x.slot] = { kind: 'zone', zone: 'hookM' };
    underneath(cov.filter(x => !a[x.slot]), UNDER3, a); return true;
  },
  'Cover 6': (f, cov, a) => {
    const s = safeties(cov), c = cbs(cov); if (s.length < 2 || c.length < 2) return false;
    const [cl, cr] = byLat(c), [sl, sr] = byLat(s);
    a[cr.slot] = { kind: 'zone', zone: 'deep4R' }; a[sr.slot] = { kind: 'zone', zone: 'deep4MR' };
    a[cl.slot] = { kind: 'zone', zone: 'flatL' }; a[sl.slot] = { kind: 'zone', zone: 'deep2L' };
    for (const x of s.slice(2)) a[x.slot] = { kind: 'zone', zone: 'hookM' };
    underneath(cov.filter(x => !a[x.slot]), UNDER2, a); return true;
  },
};
type Press = (f: DefFormation, a: Partial<Record<DefSlot, DefAssign>>, cov: string) => boolean;
const isMan = (c: string) => ['Cover 0', 'Cover 1', 'Press Man', 'Off Man', 'Cover 2 Man'].includes(c);
const PRESSURE: Record<string, Press> = {
  'Base': () => true,
  'MLB Blitz': (f, a) => { if (!a.MLB || a.MLB.kind === 'rush') return false; a.MLB = { kind: 'rush', gap: 0.6 }; return true; },
  'OLB Blitz': (f, a) => { const s = (['ROLB','LOLB'] as DefSlot[]).find(x => a[x] && a[x]!.kind !== 'rush'); if (!s) return false; a[s] = { kind: 'rush', gap: s === 'ROLB' ? -4.5 : 4.5, contain: true }; return true; },
  'Double A Gap': (f, a) => { if (!a.MLB || !a.MLB2 || a.MLB.kind === 'rush') return false; a.MLB = { kind: 'rush', gap: 0.6 }; a.MLB2 = { kind: 'rush', gap: -0.6 }; return true; },
  'Safety Blitz': (f, a, c) => { if (!a.SS || a.SS.kind === 'rush' || (a.SS.kind === 'zone' && (c === 'Cover 2' || c.startsWith('Cover 4') || c === 'Cover 6' || c === 'Tampa 2'))) return false; a.SS = { kind: 'rush', gap: 3 }; return true; },
  'CB Blitz': (f, a, c) => { if (!isMan(c) || !a.CB2) return false; a.CB2 = { kind: 'rush', gap: -6, contain: true }; return true; },
  'Nickel Blitz': (f, a, c) => { if (!a.NB || c === 'Cover 2' || c === 'Tampa 2') return false; a.NB = { kind: 'rush', gap: 5, contain: true }; return true; },
  'Zone Blitz': (f, a, c) => {
    if (isMan(c) || !a.MLB || !a.LE || a.MLB.kind !== 'zone') return false;
    const z = a.MLB.zone; a.MLB = { kind: 'rush', gap: 1.5 }; a.LE = { kind: 'zone', zone: z === 'tampa' ? 'hookM' : z }; return true;
  },
  'DL Stunt': (f, a) => { if (!a.DT1 || !a.LE) return false; a.DT1 = { kind: 'rush', stunt: 3 }; a.LE = { kind: 'rush', stunt: -2.5 }; return true; },
  'QB Spy': (f, a) => { const s = (['MLB','MLB2','SS'] as DefSlot[]).find(x => a[x] && a[x]!.kind !== 'rush'); if (!s) return false; a[s] = { kind: 'spy' }; return true; },
  'Edge Contain': (f, a) => { if (!a.LE || !a.RE) return false; a.LE = { kind: 'rush', contain: true }; a.RE = { kind: 'rush', contain: true }; return true; },
};
const COVER_LIST = Object.keys(COVERAGES);
const PRESS_FOR: Record<string, string[]> = {
  '4-3': ['Base','MLB Blitz','OLB Blitz','Zone Blitz','DL Stunt','QB Spy','Safety Blitz','CB Blitz'],
  '3-4': ['Base','OLB Blitz','Double A Gap','Zone Blitz','Safety Blitz','QB Spy','CB Blitz','DL Stunt'],
  'Nickel': ['Base','Nickel Blitz','Double A Gap','MLB Blitz','DL Stunt','QB Spy','Edge Contain','Safety Blitz'],
  'Dime': ['Base','Nickel Blitz','MLB Blitz','DL Stunt','QB Spy','Safety Blitz'],
  'Quarter': ['Base','Nickel Blitz','QB Spy','DL Stunt'],
  '46': ['Base','MLB Blitz','OLB Blitz','Safety Blitz','Edge Contain'],
  'Goal Line': ['Base','MLB Blitz','Edge Contain'],
  'Prevent': ['Base','QB Spy'],
};
let cache: DefPlay[] | null = null;
export function buildDefensePlaybook(): DefPlay[] {
  if (cache) return cache;
  const out: DefPlay[] = [];
  const seen = new Set<string>();
  for (const form of DEF_FORMATIONS) {
    const covs = form.family === 'Goal Line' ? ['Cover 0','Cover 1','Cover 2 Man','Cover 3']
      : form.family === 'Prevent' ? ['Cover 2','Cover 3','Cover 4','Tampa 2'] : COVER_LIST;
    for (const cov of covs) {
      for (const pr of PRESS_FOR[form.family] ?? ['Base']) {
        const { rushers, cov: covers } = split(form);
        const a: Partial<Record<DefSlot, DefAssign>> = {};
        for (const r of rushers) a[r.slot] = { kind: 'rush', contain: r.slot === 'LE' || r.slot === 'RE' || r.slot.includes('OLB') };
        if (!COVERAGES[cov](form, covers, a)) continue;
        if (!PRESSURE[pr](form, a, cov)) continue;
        const key = form.id + JSON.stringify(a);
        if (seen.has(key)) continue; seen.add(key);
        const blitzers = Object.values(a).filter(x => x?.kind === 'rush').length;
        out.push({
          id: `${form.id}:${cov}:${pr}`.toLowerCase().replace(/[^a-z0-9:]+/g, '-'), formation: form.id, coverage: cov, pressure: pr,
          name: pr === 'Base' ? cov : `${cov} ${pr}`, assign: a, manCushion: cov === 'Off Man' ? 7 : cov === 'Press Man' || cov === 'Cover 0' ? 1 : 5,
          tags: [isMan(cov) ? 'man' : 'zone', blitzers >= 5 ? 'blitz' : 'base', cov === 'Cover 0' || cov === 'Cover 1' ? 'single-high' : 'two-high'],
        });
      }
    }
  }
  cache = out;
  return out;
}
