import type { OffFormation, OffPlay, OffSlot, OffAssign, RouteName, RunScheme } from './types';
import { OFF_FORMATIONS } from './formations';

const RECEIVER_SLOTS: OffSlot[] = ['WR1','WR2','WR3','WR4','WR5','TE','TE2','TE3','RB','FB'];
const OL_SLOTS: OffSlot[] = ['C','LG','RG','LT','RT'];
type R = [RouteName, number?] | 'block';
interface PassSpec { name: string; s?: R[]; w?: R[]; back?: R | 'block'; fb?: R | 'block'; prog?: string[]; tags?: string[]; drop?: number; type?: OffPlay['type']; minRec?: number; teBlock?: boolean }

/** Receivers by side, ordered outside-in: #1 is the widest. */
export function receiverNumbers(form: OffFormation) {
  const recs = form.align.filter(a => RECEIVER_SLOTS.includes(a.slot));
  const backs = recs.filter(a => Math.abs(a.lat) < 2.2 && a.depth > 2.5 && (a.slot === 'RB' || a.slot === 'FB'));
  const wide = recs.filter(a => !backs.includes(a));
  const right = wide.filter(a => a.lat > 0).sort((a, b) => b.lat - a.lat);
  const left = wide.filter(a => a.lat < 0).sort((a, b) => a.lat - b.lat);
  const strongSign = right.length >= left.length ? 1 : -1;
  return { strong: strongSign > 0 ? right : left, weak: strongSign > 0 ? left : right, strongSign, backs };
}

const PASS: PassSpec[] = [
  { name: 'Four Verticals', s: [['go'], ['seam'], ['seam']], w: [['go'], ['seam']], back: ['checkflat'], prog: ['s2','w2','s1','w1','b'], tags: ['deep'] , drop: 7},
  { name: 'Slants', s: [['slant'], ['slant', 3], ['flat']], w: [['slant'], ['slant', 3]], back: 'block', prog: ['s1','s2','w1','w2','s3'], tags: ['quick'], drop: 3 },
  { name: 'Mesh', s: [['go'], ['drag', 5], ['flat']], w: [['corner', 12], ['drag', 2]], back: ['arrow'], prog: ['w2','s2','b','w1'], tags: ['short'], drop: 5 },
  { name: 'Flood', s: [['go'], ['sail', 10], ['flat']], w: [['post', 12], ['in', 10]], back: ['flat'], prog: ['s2','s3','b','w1'], tags: ['medium'], drop: 5 },
  { name: 'Stick', s: [['go'], ['stick', 6], ['flat']], w: [['slant'], ['stick', 6]], back: ['flat'], prog: ['s2','s3','b','w1'], tags: ['quick'], drop: 3 },
  { name: 'Smash', s: [['hitch', 5], ['corner', 11], ['seam']], w: [['hitch', 5], ['corner', 11]], back: 'block', prog: ['s2','s1','w2','w1'], tags: ['medium'], drop: 5 },
  { name: 'Curl Flats', s: [['curl', 12], ['flat'], ['curl', 8]], w: [['curl', 12], ['flat']], back: 'block', prog: ['s1','s2','w1','w2'], tags: ['medium'], drop: 5 },
  { name: 'Drive', s: [['go'], ['drag', 3], ['in', 12]], w: [['in', 12], ['seam']], back: ['checkflat'], prog: ['s2','w1','b'], tags: ['short'], drop: 5 },
  { name: 'Dagger', s: [['in', 15], ['seam'], ['flat']], w: [['go'], ['drag', 3]], back: ['checkflat'], prog: ['s1','w2','b'], tags: ['medium'], drop: 7 },
  { name: 'Levels', s: [['in', 12], ['in', 5], ['go']], w: [['comeback', 15], ['slant']], back: 'block', prog: ['s2','s1','w1'], tags: ['medium'], drop: 5 },
  { name: 'Crossers', s: [['go'], ['cross', 12], ['flat']], w: [['post', 14], ['cross', 7]], back: ['checkflat'], prog: ['s2','w2','b','w1'], tags: ['medium'], drop: 5 },
  { name: 'Deep Posts', s: [['post', 12], ['seam'], ['flat']], w: [['post', 12], ['drag', 3]], back: 'block', prog: ['s1','w1','w2'], tags: ['deep'], drop: 7 },
  { name: 'Corner Strike', s: [['curl', 10], ['corner', 12], ['flat']], w: [['go'], ['corner', 12]], back: ['checkflat'], prog: ['s2','w2','s1','b'], tags: ['medium'], drop: 5 },
  { name: 'Hitches', s: [['hitch', 5], ['hitch', 5], ['hitch', 5]], w: [['hitch', 5], ['hitch', 5]], back: ['checkflat'], prog: ['s1','w1','s2','w2'], tags: ['quick'], drop: 3 },
  { name: 'Comebacks', s: [['comeback', 15], ['seam'], ['flat']], w: [['comeback', 15], ['curl', 10]], back: 'block', prog: ['s1','w1','s2'], tags: ['medium'], drop: 7 },
  { name: 'Quick Outs', s: [['out', 5], ['out', 3], ['seam']], w: [['out', 5], ['slant']], back: ['checkflat'], prog: ['s1','s2','w1'], tags: ['quick'], drop: 3 },
  { name: 'Deep Outs', s: [['out', 12], ['seam'], ['flat']], w: [['out', 12], ['drag', 3]], back: 'block', prog: ['s1','w1','s3'], tags: ['medium'], drop: 7 },
  { name: 'Double Move', s: [['outup', 6], ['postcorner', 10], ['flat']], w: [['go'], ['seam']], back: 'block', prog: ['s1','s2','w1'], tags: ['deep'], drop: 7 },
  { name: 'Post Wheel', s: [['post', 10], ['wheel'], ['drag', 3]], w: [['go'], ['in', 12]], back: ['swing'], prog: ['s2','s1','w2','b'], tags: ['deep'], drop: 7 },
  { name: 'Spacing', s: [['hitch', 6], ['sit', 5], ['flat']], w: [['hitch', 6], ['sit', 5]], back: ['checkflat'], prog: ['s2','s3','w2','b'], tags: ['quick'], drop: 3 },
  { name: 'Shallow Cross', s: [['go'], ['drag', 3], ['in', 10]], w: [['go'], ['curl', 10]], back: ['checkflat'], prog: ['s2','s3','w2'], tags: ['short'], drop: 5 },
  { name: 'Y-Cross', s: [['go'], ['cross', 15], ['flat']], w: [['post', 12], ['drag', 3]], back: ['flat'], prog: ['s2','w1','b'], tags: ['medium'], drop: 7, minRec: 3 },
  { name: 'Snag', s: [['corner', 10], ['whip', 4], ['flat']], w: [['slant'], ['sit', 5]], back: ['flat'], prog: ['s2','s1','s3'], tags: ['quick'], drop: 3 },
  { name: 'Verts Max Protect', s: [['go'], ['post', 14]], w: [['go'], ['post', 14]], back: 'block', fb: 'block', teBlock: true, prog: ['s1','w1','s2'], tags: ['deep'], drop: 7 },
  // screens
  { name: 'HB Screen', s: [['go'], ['go']], w: [['go'], ['in', 10]], back: ['screen'], prog: ['b'], tags: ['screen'], drop: 5, type: 'screen' },
  { name: 'Bubble Screen', s: [['screen'], ['bubble'], ['bubble']], w: [['slant'], ['seam']], back: 'block', prog: ['s2','s3'], tags: ['screen'], drop: 0, type: 'screen', minRec: 3 },
  { name: 'WR Screen', s: [['screen'], ['go']], w: [['go'], ['seam']], back: 'block', prog: ['s1'], tags: ['screen'], drop: 1, type: 'screen' },
];
const PA: PassSpec[] = [
  { name: 'PA Shot', s: [['post', 12], ['go']], w: [['go'], ['in', 14]], back: 'block', prog: ['s1','w1','s2'], tags: ['deep','pa'], drop: 7, type: 'playaction' },
  { name: 'PA Boot', s: [['flat'], ['cross', 12], ['corner', 12]], w: [['post', 12], ['drag', 3]], back: ['flat'], prog: ['s2','w2','b','s1'], tags: ['medium','pa','boot'], drop: 6, type: 'playaction' },
  { name: 'PA Crossers', s: [['go'], ['cross', 14]], w: [['cross', 9], ['seam']], back: ['checkflat'], prog: ['s2','w1','b'], tags: ['medium','pa'], drop: 7, type: 'playaction' },
  { name: 'PA Slide', s: [['in', 12], ['flat']], w: [['go'], ['seam']], back: 'block', fb: ['flat'], prog: ['s2','s1','w1'], tags: ['short','pa'], drop: 5, type: 'playaction' },
];
interface RunSpec { name: string; scheme: RunScheme; aim: number; carrier?: OffSlot; tags?: string[]; needsFB?: boolean; qb?: boolean; rpo?: boolean }
const RUNS: RunSpec[] = [
  { name: 'Inside Zone', scheme: 'inside-zone', aim: 2 },
  { name: 'Inside Zone Weak', scheme: 'inside-zone', aim: -2 },
  { name: 'Outside Zone', scheme: 'outside-zone', aim: 6 },
  { name: 'Outside Zone Weak', scheme: 'outside-zone', aim: -6 },
  { name: 'Power O', scheme: 'power', aim: 2.5 },
  { name: 'Counter', scheme: 'counter', aim: -2.5 },
  { name: 'Trap', scheme: 'trap', aim: 0.8 },
  { name: 'Stretch', scheme: 'stretch', aim: 8 },
  { name: 'HB Toss', scheme: 'toss', aim: 9 },
  { name: 'HB Dive', scheme: 'dive', aim: 0.7 },
  { name: 'HB Draw', scheme: 'draw', aim: 1 },
  { name: 'Sweep', scheme: 'sweep', aim: 10, needsFB: true },
  { name: 'Iso', scheme: 'dive', aim: -1.2, needsFB: true },
  { name: 'Read Option', scheme: 'read-option', aim: 2 },
  { name: 'QB Sneak', scheme: 'qb-sneak', aim: 0.6, qb: true },
  { name: 'QB Draw', scheme: 'qb-draw', aim: 0.8, qb: true },
  { name: 'RPO Bubble', scheme: 'inside-zone', aim: 2, rpo: true },
  { name: 'RPO Glance', scheme: 'inside-zone', aim: -2, rpo: true },
];

function assignFromSpec(form: OffFormation, spec: PassSpec): OffPlay | null {
  const { strong, weak, backs, strongSign } = receiverNumbers(form);
  const nRec = strong.length + weak.length + backs.length;
  if (nRec < (spec.minRec ?? 2)) return null;
  const assign: Partial<Record<OffSlot, OffAssign>> = {};
  for (const s of OL_SLOTS) assign[s] = { kind: 'passpro' };
  assign.QB = { kind: 'qb' };
  const keyOf = new Map<string, OffSlot>();
  const put = (list: typeof strong, routes: R[] | undefined, prefix: string, sideSign: number) => {
    list.forEach((a, i) => {
      const isInlineTE = a.slot.startsWith('TE') && Math.abs(a.lat) < 5;
      let r = routes?.[Math.min(i, (routes?.length ?? 1) - 1)] ?? ['go'];
      if (i >= (routes?.length ?? 0)) r = i % 2 ? ['seam'] : ['curl', 10];
      if (spec.teBlock && isInlineTE) r = 'block';
      if (r === 'block') assign[a.slot] = { kind: 'passpro' };
      else assign[a.slot] = { kind: 'route', route: r[0], depth: r[1], side: (sideSign > 0 ? 1 : -1) };
      keyOf.set(`${prefix}${i + 1}`, a.slot);
    });
  };
  put(strong, spec.s, 's', strongSign);
  put(weak, spec.w, 'w', -strongSign);
  for (const b of backs) {
    const r = b.slot === 'FB' ? (spec.fb ?? 'block') : (spec.back ?? 'block');
    if (r === 'block') assign[b.slot] = { kind: 'passpro' };
    else assign[b.slot] = { kind: 'route', route: r[0], depth: r[1], side: (b.lat === 0 ? strongSign : Math.sign(b.lat)) as 1 | -1 };
    keyOf.set(b.slot === 'FB' ? 'f' : 'b', b.slot);
  }
  // read progression
  let n = 1;
  for (const k of spec.prog ?? []) { const slot = keyOf.get(k); const a = slot && assign[slot]; if (a && a.kind === 'route' && !a.read) a.read = n++; }
  for (const slot of RECEIVER_SLOTS) { const a = assign[slot]; if (a && a.kind === 'route' && !a.read) a.read = n++; }
  if (n === 1) return null;
  const type = spec.type ?? 'pass';
  return {
    id: `${form.id}:${spec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name: spec.name, formation: form.id, concept: spec.name,
    type, assign, dropback: form.shotgun ? Math.max(0, (spec.drop ?? 5) - 4) : (spec.drop ?? 5), tags: spec.tags ?? [],
    run: type === 'playaction' ? { scheme: 'inside-zone', aimLat: 2 * strongSign, carrier: 'RB' } : undefined,
  };
}
function runPlay(form: OffFormation, spec: RunSpec): OffPlay | null {
  const slots = new Set(form.align.map(a => a.slot));
  const { strongSign, strong, weak } = receiverNumbers(form);
  const wildcat = form.id === 'wildcat';
  let carrier: OffSlot = spec.carrier ?? 'RB';
  if (spec.qb) { if (wildcat) return null; carrier = 'QB'; }
  if (!slots.has(carrier)) return null;
  if (spec.needsFB && !slots.has('FB')) return null;
  if (spec.rpo && !form.shotgun) return null;
  if (spec.scheme === 'read-option' && !(form.shotgun || form.id.startsWith('pistol'))) return null;
  if (spec.scheme === 'qb-sneak' && form.shotgun) return null;
  if (form.id === 'gun-empty' && !spec.qb) return null;
  const assign: Partial<Record<OffSlot, OffAssign>> = {};
  for (const s of OL_SLOTS) assign[s] = { kind: 'runblock' };
  if (!wildcat) assign.QB = { kind: 'qb' };
  for (const a of form.align) {
    if (OL_SLOTS.includes(a.slot) || a.slot === carrier || (a.slot === 'QB' && !wildcat)) continue;
    if (a.slot === 'FB') assign.FB = { kind: 'lead' };
    else assign[a.slot] = { kind: 'runblock' };
  }
  if (wildcat) assign.QB = { kind: 'runblock' };
  assign[carrier] = { kind: 'carry' };
  let type: OffPlay['type'] = 'run';
  if (spec.rpo) {
    type = 'rpo';
    const list = spec.aim > 0 ? weak : strong; // throw opposite the run
    const target = list[list.length - 1] ?? list[0];
    if (!target) return null;
    assign[target.slot] = { kind: 'route', route: spec.name.includes('Bubble') ? 'bubble' : 'slant', side: (Math.sign(target.lat) || 1) as 1 | -1, read: 1 };
  }
  return {
    id: `${form.id}:${spec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name: spec.name, formation: form.id, concept: spec.name, type,
    assign, dropback: 0, tags: [spec.qb ? 'qbrun' : 'run', spec.scheme],
    run: { scheme: spec.scheme, aimLat: spec.aim * strongSign, carrier, qbKeep: spec.scheme === 'read-option' },
  };
}
let cache: OffPlay[] | null = null;
export function buildOffensePlaybook(): OffPlay[] {
  if (cache) return cache;
  const plays: OffPlay[] = [];
  for (const form of OFF_FORMATIONS) {
    const goal = form.id === 'goal-line' || form.id === 'jumbo';
    if (form.id !== 'wildcat') {
      const specs = goal ? [...PA, PASS.find(p => p.name === 'Slants')!, PASS.find(p => p.name === 'Corner Strike')!] : [...PASS, ...PA];
      for (const s of specs) {
        if (s.type === 'playaction' && form.id === 'gun-empty') continue;
        if (s.name === 'HB Screen' && !form.align.some(a => a.slot === 'RB' && a.depth > 2.5)) continue;
        const p = assignFromSpec(form, s); if (p) plays.push(p);
      }
    }
    for (const r of RUNS) { const p = runPlay(form, r); if (p) plays.push(p); }
  }
  cache = plays;
  return plays;
}
export function flipOffPlay(p: OffPlay): OffPlay {
  const a: OffPlay['assign'] = {};
  for (const [k, v] of Object.entries(p.assign)) a[k as OffSlot] = v ? { ...v, side: v.side ? (-v.side as 1 | -1) : v.side } : v;
  return { ...p, assign: a, run: p.run ? { ...p.run, aimLat: -p.run.aimLat } : undefined, tags: p.tags, flipped: !p.flipped };
}
