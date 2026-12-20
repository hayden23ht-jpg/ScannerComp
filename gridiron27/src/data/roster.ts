import { RNG } from '../core/rng';
import { clamp } from '../core/math';
import { FIRST, LAST, COLLEGES } from './names';
import type { TeamDef } from './teams';

export const POSITIONS = ['QB','HB','FB','WR','TE','LT','LG','C','RG','RT','LE','RE','DT','LOLB','MLB','ROLB','CB','FS','SS','K','P','LS'] as const;
export type Pos = typeof POSITIONS[number];
export const ATTR_KEYS = [
  // athletic
  'spd','acc','agi','cod','str','jmp','sta','bal','tgh','inj',
  // qb
  'thp','sac','mac','dac','tor','tup','rel','pac','pla',
  // receiving
  'cth','cit','spc','srr','mrr','drr','rls','bcl','hec',
  // rushing
  'bcv','btk','trk','sfa','spm','jkm','car','elu',
  // defense
  'tak','pow','pur','prc','mcv','zcv','prs','bsh','fmv','pmv',
  // blocking
  'pbk','rbk','ibl','bka','ftw','anc',
  // kicking
  'kpw','kac',
] as const;
export type AttrKey = typeof ATTR_KEYS[number];
export type Attrs = Record<AttrKey, number>;
export const ATTR_LABEL: Record<AttrKey, string> = {
  spd:'Speed',acc:'Acceleration',agi:'Agility',cod:'Change of Dir',str:'Strength',jmp:'Jumping',sta:'Stamina',bal:'Balance',tgh:'Toughness',inj:'Injury Res',
  thp:'Throw Power',sac:'Short Acc',mac:'Medium Acc',dac:'Deep Acc',tor:'Throw on Run',tup:'Throw Under Pressure',rel:'Release',pac:'Pocket Awareness',pla:'Play Action',
  cth:'Catching',cit:'Catch in Traffic',spc:'Spectacular Catch',srr:'Short Route',mrr:'Medium Route',drr:'Deep Route',rls:'Release',bcl:'Body Control',hec:'Hand-Eye',
  bcv:'BC Vision',btk:'Break Tackle',trk:'Trucking',sfa:'Stiff Arm',spm:'Spin Move',jkm:'Juke Move',car:'Carrying',elu:'Elusiveness',
  tak:'Tackling',pow:'Hit Power',pur:'Pursuit',prc:'Play Recognition',mcv:'Man Coverage',zcv:'Zone Coverage',prs:'Press',bsh:'Block Shedding',fmv:'Finesse Moves',pmv:'Power Moves',
  pbk:'Pass Block',rbk:'Run Block',ibl:'Impact Block',bka:'Block Awareness',ftw:'Footwork',anc:'Anchor',
  kpw:'Kick Power',kac:'Kick Accuracy',
};
export interface SeasonStats { [k: string]: number }
export interface PlayerData {
  id: string; teamId: string; first: string; last: string; number: number; pos: Pos;
  age: number; heightIn: number; weightLb: number; college: string; exp: number;
  ovr: number; potential: 'A'|'B'|'C'|'D'; archetype: string;
  contract: { years: number; salaryM: number };
  injury: { status: 'healthy'|'questionable'|'out'|'IR'; weeks: number };
  attrs: Attrs;
  stats: { season: SeasonStats; career: SeasonStats };
  equipment: { visor: boolean; sleeves: boolean; towel: boolean; gloves: boolean };
  status: 'active'|'practice'|'IR'|'FA';
}

/** Position profiles: [mean,sd] for key attributes; everything else defaults low. */
type Prof = Partial<Record<AttrKey, number>>;
const base = (o: Prof): Prof => o;
const PROFILES: Record<Pos, { h: [number, number]; w: [number, number]; a: Prof; arche: string[] }> = {
  QB: { h:[74,2], w:[220,12], arche:['Field General','Strong Arm','Scrambler','Improviser'], a: base({spd:72,acc:76,agi:74,cod:72,str:60,jmp:68,thp:85,sac:82,mac:78,dac:74,tor:72,tup:72,rel:80,pac:76,pla:76,cth:40,bcv:62,car:65,btk:45,jkm:60,elu:60,tak:25,bal:70}) },
  HB: { h:[70.5,1.5], w:[210,12], arche:['Elusive Back','Power Back','Receiving Back'], a: base({spd:88,acc:89,agi:87,cod:86,str:68,jmp:80,cth:66,cit:58,srr:60,mrr:52,drr:40,rls:58,bcl:70,hec:64,bcv:80,btk:76,trk:70,sfa:70,spm:72,jkm:80,car:80,elu:80,pbk:48,rbk:40,bal:82,tak:35}) },
  FB: { h:[72,1], w:[245,8], arche:['Blocking FB','Utility'], a: base({spd:75,acc:78,agi:70,cod:68,str:78,jmp:65,cth:62,cit:58,srr:52,rls:50,bcv:60,btk:72,trk:76,sfa:62,car:76,elu:50,pbk:66,rbk:76,ibl:76,bka:70,ftw:66,anc:68,bal:76,tak:45}) },
  WR: { h:[73,2.2], w:[200,12], arche:['Deep Threat','Slot','Physical','Route Technician'], a: base({spd:90,acc:89,agi:88,cod:86,str:56,jmp:86,cth:82,cit:72,spc:74,srr:80,mrr:78,drr:76,rls:78,bcl:80,hec:80,bcv:66,btk:56,trk:45,sfa:52,spm:62,jkm:74,car:70,elu:74,rbk:42,bal:76,tak:30}) },
  TE: { h:[77,1.2], w:[252,9], arche:['Vertical Threat','Blocking TE','Possession'], a: base({spd:79,acc:80,agi:74,cod:70,str:74,jmp:76,cth:76,cit:74,spc:62,srr:70,mrr:66,drr:58,rls:66,bcl:70,hec:72,bcv:58,btk:66,trk:68,sfa:62,car:72,elu:52,pbk:62,rbk:66,ibl:64,bka:66,ftw:62,anc:64,bal:74,tak:40}) },
  LT: { h:[78,1], w:[318,10], arche:['Pass Protector','Agile'], a: base({spd:56,acc:68,agi:60,cod:52,str:86,jmp:50,pbk:82,rbk:76,ibl:74,bka:78,ftw:80,anc:80,bal:78,tak:30}) },
  LG: { h:[76.5,1], w:[318,10], arche:['Power','Agile'], a: base({spd:52,acc:66,agi:56,cod:48,str:88,jmp:46,pbk:76,rbk:80,ibl:78,bka:76,ftw:70,anc:82,bal:80,tak:30}) },
  C:  { h:[76,1], w:[308,9], arche:['Anchor','Agile'], a: base({spd:52,acc:66,agi:58,cod:50,str:86,jmp:46,pbk:78,rbk:78,ibl:74,bka:82,ftw:72,anc:80,bal:80,tak:30}) },
  RG: { h:[76.5,1], w:[318,10], arche:['Power','Agile'], a: base({spd:52,acc:66,agi:56,cod:48,str:88,jmp:46,pbk:76,rbk:80,ibl:78,bka:76,ftw:70,anc:82,bal:80,tak:30}) },
  RT: { h:[78,1], w:[322,10], arche:['Power','Pass Protector'], a: base({spd:55,acc:67,agi:58,cod:50,str:88,jmp:48,pbk:80,rbk:78,ibl:76,bka:76,ftw:76,anc:82,bal:78,tak:30}) },
  LE: { h:[76,1.3], w:[270,12], arche:['Speed Rusher','Power Rusher','Run Stopper'], a: base({spd:78,acc:84,agi:74,cod:68,str:80,jmp:70,tak:76,pow:76,pur:78,prc:70,bsh:76,fmv:76,pmv:76,zcv:40,mcv:30,bal:74}) },
  RE: { h:[76,1.3], w:[270,12], arche:['Speed Rusher','Power Rusher','Run Stopper'], a: base({spd:78,acc:84,agi:74,cod:68,str:80,jmp:70,tak:76,pow:76,pur:78,prc:70,bsh:76,fmv:76,pmv:76,zcv:40,mcv:30,bal:74}) },
  DT: { h:[75,1], w:[305,14], arche:['Nose Tackle','Penetrator'], a: base({spd:66,acc:78,agi:64,cod:56,str:90,jmp:56,tak:76,pow:78,pur:70,prc:70,bsh:78,fmv:68,pmv:80,zcv:30,mcv:25,bal:80}) },
  LOLB: { h:[74.5,1], w:[245,8], arche:['Pass Rusher','Run Stopper','Coverage'], a: base({spd:80,acc:84,agi:78,cod:74,str:74,jmp:76,tak:78,pow:76,pur:80,prc:72,bsh:70,fmv:70,pmv:68,zcv:64,mcv:58,prs:50,cth:48,bal:74}) },
  MLB: { h:[73.5,1], w:[240,7], arche:['Field General','Run Stopper','Coverage'], a: base({spd:79,acc:83,agi:76,cod:72,str:72,jmp:74,tak:82,pow:78,pur:82,prc:80,bsh:70,fmv:58,pmv:62,zcv:68,mcv:60,prs:45,cth:50,bal:76}) },
  ROLB: { h:[74.5,1], w:[245,8], arche:['Pass Rusher','Run Stopper','Coverage'], a: base({spd:80,acc:84,agi:78,cod:74,str:74,jmp:76,tak:78,pow:76,pur:80,prc:72,bsh:70,fmv:70,pmv:68,zcv:64,mcv:58,prs:50,cth:48,bal:74}) },
  CB: { h:[71.5,1.5], w:[192,8], arche:['Man to Man','Zone','Slot'], a: base({spd:91,acc:90,agi:89,cod:88,str:52,jmp:86,tak:62,pow:56,pur:78,prc:70,mcv:80,zcv:78,prs:72,bsh:40,cth:62,cit:52,spc:52,hec:62,bal:72}) },
  FS: { h:[72,1.2], w:[203,7], arche:['Zone','Hybrid','Run Support'], a: base({spd:88,acc:87,agi:84,cod:82,str:58,jmp:84,tak:70,pow:66,pur:84,prc:76,mcv:70,zcv:80,prs:50,bsh:46,cth:64,cit:54,spc:54,hec:62,bal:72}) },
  SS: { h:[72,1.2], w:[210,7], arche:['Run Support','Hybrid','Zone'], a: base({spd:86,acc:86,agi:82,cod:80,str:64,jmp:82,tak:76,pow:74,pur:82,prc:74,mcv:68,zcv:76,prs:56,bsh:52,cth:58,cit:52,spc:48,hec:58,bal:74}) },
  K: { h:[72,1.5], w:[195,10], arche:['Accurate','Power'], a: base({spd:58,acc:60,agi:58,str:45,kpw:86,kac:84,tak:20}) },
  P: { h:[74,1.5], w:[210,10], arche:['Accurate','Power'], a: base({spd:58,acc:60,agi:58,str:45,kpw:84,kac:80,tak:20}) },
  LS: { h:[74,1], w:[240,8], arche:['Long Snapper'], a: base({spd:60,acc:65,str:70,pbk:58,rbk:50,bka:60,ftw:56,anc:58,tak:45}) },
};
/** Overall rating weights per position (normalized automatically). */
const OVR_W: Record<Pos, Prof> = {
  QB: {thp:3,sac:3,mac:3,dac:2.5,tor:1.5,tup:2,rel:1,pac:2,pla:1,spd:0.8,agi:0.5},
  HB: {spd:3,acc:2,agi:2,cod:1.5,bcv:2.5,btk:1.5,trk:1,jkm:1,elu:1.5,car:1.5,cth:1,bal:1},
  FB: {rbk:3,ibl:2,pbk:2,str:2,trk:1,cth:1,car:1,spd:0.5},
  WR: {spd:3,acc:1.5,agi:1.5,cth:3,cit:1.5,spc:1,srr:1.5,mrr:1.5,drr:1.5,rls:1.5,jmp:0.8,hec:1},
  TE: {cth:2.5,cit:2,rbk:2,pbk:1.5,spd:1.5,str:1,srr:1,mrr:1,ibl:1},
  LT: {pbk:3.5,rbk:2.5,str:2,ftw:2,anc:2,bka:1.5,ibl:1,acc:0.5},
  LG: {pbk:2.5,rbk:3.5,str:2.5,anc:2,bka:1.5,ibl:1.5,ftw:1},
  C:  {pbk:3,rbk:3,str:2,anc:2,bka:2.5,ibl:1,ftw:1},
  RG: {pbk:2.5,rbk:3.5,str:2.5,anc:2,bka:1.5,ibl:1.5,ftw:1},
  RT: {pbk:3.5,rbk:2.5,str:2,ftw:2,anc:2,bka:1.5,ibl:1},
  LE: {fmv:2.5,pmv:2.5,bsh:2.5,acc:2,spd:1,str:1.5,tak:1.5,pur:1.5,prc:1},
  RE: {fmv:2.5,pmv:2.5,bsh:2.5,acc:2,spd:1,str:1.5,tak:1.5,pur:1.5,prc:1},
  DT: {pmv:2.5,bsh:3,str:3,fmv:1.5,tak:1.5,pur:1,prc:1,acc:1},
  LOLB: {tak:2,pur:2,prc:1.5,spd:1.5,bsh:1.5,fmv:1,pmv:1,zcv:1,acc:1},
  MLB: {tak:3,pur:2,prc:2.5,zcv:1.5,mcv:1,bsh:1.5,spd:1.5,pow:1},
  ROLB: {tak:2,pur:2,prc:1.5,spd:1.5,bsh:1.5,fmv:1,pmv:1,zcv:1,acc:1},
  CB: {mcv:3,zcv:3,spd:3,prs:1.5,agi:1.5,acc:1.5,prc:1,cth:0.8,jmp:0.8,tak:0.8},
  FS: {zcv:3,mcv:1.5,spd:2.5,pur:2,prc:2,tak:1.5,cth:0.8},
  SS: {zcv:2.5,mcv:1.5,tak:2.5,pur:2,prc:2,spd:2,pow:1},
  K: {kpw:3,kac:3},
  P: {kpw:3,kac:3},
  LS: {pbk:2,str:1,bka:1},
};
export function computeOverall(pos: Pos, a: Attrs): number {
  const w = OVR_W[pos]; let s = 0, t = 0;
  for (const k in w) { const wk = w[k as AttrKey]!; s += a[k as AttrKey] * wk; t += wk; }
  // stretch so that roster averages ~72 and elite ~95
  return Math.round(clamp((s / t - 50) * 1.35 + 45, 35, 99));
}
/** Standard 53-man composition (depth order matters). */
export const ROSTER_TEMPLATE: [Pos, number][] = [
  ['QB',3],['HB',3],['FB',1],['WR',6],['TE',3],['LT',2],['LG',1],['C',2],['RG',1],['RT',2],
  ['LE',2],['RE',2],['DT',4],['LOLB',2],['MLB',3],['ROLB',2],['CB',6],['FS',2],['SS',2],['K',1],['P',1],['LS',1],
];
const NUM_RANGES: Record<string, [number, number][]> = {
  QB: [[1,19]], HB: [[20,49],[0,9]], FB: [[30,49]], WR: [[10,19],[80,89],[0,9]], TE: [[80,89],[40,49]],
  OL: [[60,79]], DL: [[90,99],[50,79]], LB: [[40,59],[90,99]], DB: [[20,49],[0,9]], K: [[1,19]], LS: [[40,59],[60,69]],
};
function numGroup(p: Pos) {
  if (['LT','LG','C','RG','RT'].includes(p)) return 'OL';
  if (['LE','RE','DT'].includes(p)) return 'DL';
  if (['LOLB','MLB','ROLB'].includes(p)) return 'LB';
  if (['CB','FS','SS'].includes(p)) return 'DB';
  if (p === 'P') return 'K';
  return p;
}
export function generatePlayer(rng: RNG, pos: Pos, teamId: string, quality: number, depthIdx: number, used: Set<number>, idx: number): PlayerData {
  const prof = PROFILES[pos];
  const tier = clamp(quality * 0.6 + 0.4 - depthIdx * 0.11 + rng.gauss() * 0.07, 0, 1.15); // starters better than backups
  const shift = (tier - 0.6) * 22;
  const attrs = {} as Attrs;
  for (const k of ATTR_KEYS) {
    const m = prof.a[k];
    const v = m === undefined ? 20 + rng.next() * 25 : m + shift + rng.gauss() * 5;
    attrs[k] = Math.round(clamp(v, 12, 99));
  }
  // physical correlations
  const heightIn = Math.round(prof.h[0] + rng.gauss() * prof.h[1]);
  const weightLb = Math.round(prof.w[0] + rng.gauss() * prof.w[1] + (heightIn - prof.h[0]) * 4);
  attrs.sta = Math.round(clamp(attrs.sta + 30, 50, 99));
  attrs.tgh = Math.round(clamp(70 + rng.gauss() * 10, 40, 99));
  attrs.inj = Math.round(clamp(75 + rng.gauss() * 10, 40, 99));
  if (pos === 'K' || pos === 'P') { attrs.kpw = Math.round(clamp(attrs.kpw, 60, 99)); }
  const grp = numGroup(pos); const ranges = NUM_RANGES[grp] ?? [[1, 99]];
  let number = 0;
  for (let tries = 0; tries < 200; tries++) {
    const r = ranges[tries < 120 ? 0 : rng.int(0, ranges.length - 1)];
    number = rng.int(r[0], r[1]);
    if (!used.has(number)) break;
  }
  used.add(number);
  const age = clamp(Math.round(22 + depthIdx * 0.5 + rng.next() * 9), 21, 38);
  const ovr = computeOverall(pos, attrs);
  return {
    id: `${teamId}-${idx}`, teamId, first: rng.pick(FIRST), last: rng.pick(LAST), number, pos,
    age, heightIn, weightLb, college: rng.pick(COLLEGES), exp: Math.max(0, age - 22),
    ovr, potential: (age < 25 ? rng.pick(['A','B','B','C'] as const) : rng.pick(['B','C','C','D'] as const)),
    archetype: rng.pick(prof.arche),
    contract: { years: rng.int(1, 5), salaryM: Math.round((0.8 + Math.pow(ovr / 99, 6) * 45) * 10) / 10 },
    injury: { status: 'healthy', weeks: 0 }, attrs,
    stats: { season: {}, career: {} },
    equipment: { visor: rng.chance(0.35), sleeves: rng.chance(0.45), towel: rng.chance(0.3), gloves: ['WR','HB','CB','FS','SS','TE','LT','LG','C','RG','RT'].includes(pos) || rng.chance(0.4) },
    status: 'active',
  };
}
export interface Roster { teamId: string; players: PlayerData[]; depth: Record<string, string[]> }
export function generateRoster(team: TeamDef, seed: number): Roster {
  const rng = new RNG(seed);
  const used = new Set<number>();
  const players: PlayerData[] = [];
  let idx = 0;
  for (const [pos, n] of ROSTER_TEMPLATE) for (let d = 0; d < n; d++) players.push(generatePlayer(rng, pos, team.id, team.quality, d, used, idx++));
  return { teamId: team.id, players, depth: buildDepthChart(players) };
}
export function buildDepthChart(players: PlayerData[]): Record<string, string[]> {
  const depth: Record<string, string[]> = {};
  for (const p of POSITIONS) depth[p] = players.filter(x => x.pos === p && x.status === 'active' && x.injury.status !== 'out' && x.injury.status !== 'IR').sort((a, b) => b.ovr - a.ovr).map(x => x.id);
  depth.KR = players.filter(p => ['WR','HB','CB'].includes(p.pos)).sort((a, b) => b.attrs.spd + b.attrs.elu - a.attrs.spd - a.attrs.elu).slice(0, 2).map(p => p.id);
  depth.PR = depth.KR.slice();
  return depth;
}
export function teamRatings(r: Roster) {
  const by = (pos: Pos, n: number) => r.depth[pos].slice(0, n).map(id => r.players.find(p => p.id === id)!.ovr);
  const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
  const off = avg([...by('QB',1),...by('QB',1),...by('HB',1),...by('WR',3),...by('TE',1),...by('LT',1),...by('LG',1),...by('C',1),...by('RG',1),...by('RT',1)]);
  const def = avg([...by('LE',1),...by('RE',1),...by('DT',2),...by('LOLB',1),...by('MLB',1),...by('ROLB',1),...by('CB',3),...by('FS',1),...by('SS',1)]);
  const st = avg([...by('K',1),...by('P',1)]);
  return { ovr: Math.round(off * 0.46 + def * 0.46 + st * 0.08), off: Math.round(off), def: Math.round(def), st: Math.round(st) };
}
export function validateRoster(r: Roster): string[] {
  const errs: string[] = [];
  if (r.players.length !== 53) errs.push(`roster has ${r.players.length} players, expected 53`);
  const nums = new Set<number>();
  for (const p of r.players) {
    if (nums.has(p.number)) errs.push(`duplicate jersey number ${p.number}`);
    nums.add(p.number);
    for (const k of ATTR_KEYS) if (!(p.attrs[k] >= 0 && p.attrs[k] <= 99)) errs.push(`${p.id} ${k} out of range`);
    if (p.ovr < 0 || p.ovr > 99) errs.push(`${p.id} ovr out of range`);
  }
  for (const [pos, n] of ROSTER_TEMPLATE) if (r.players.filter(p => p.pos === pos).length < n) errs.push(`not enough ${pos}`);
  return errs;
}
