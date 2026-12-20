/**
 * Franchise (lite): a 17-game regular season with divisional scheduling, standings, a fast
 * ratings-based simulator for games the user does not play, and save/restore. Playoffs, trades,
 * the draft, contracts and progression are NOT implemented (see DEVELOPMENT_STATUS.md).
 */
import type { League } from '../data/league';
import { teamRatings } from '../data/roster';
import { RNG } from '../core/rng';

export interface Game { week: number; home: string; away: string; hs?: number; as?: number; played?: boolean; userGame?: boolean }
export interface Franchise { id: string; team: string; season: number; week: number; schedule: Game[]; seed: number; created: number }
export interface Standing { team: string; w: number; l: number; t: number; pf: number; pa: number; div: string; conf: string }

export function createFranchise(league: League, team: string, seed = Date.now() % 100000): Franchise {
  return { id: `fr-${seed}`, team, season: league.season, week: 1, schedule: makeSchedule(league, seed), seed, created: Date.now() };
}
/** 17 games: 6 divisional (home & away), plus 11 rotating cross-division games; every team plays once per week (32 teams → 16 games/week). */
export function makeSchedule(league: League, seed: number): Game[] {
  const rng = new RNG(seed); const ids = league.teams.map(t => t.id);
  const div = new Map(league.teams.map(t => [t.id, t.division]));
  const need = new Map<string, number>(ids.map(i => [i, 0]));
  const pairs: [string, string][] = [];
  // divisional double round robin
  for (const a of ids) for (const b of ids) if (a < b && div.get(a) === div.get(b)) { pairs.push([a, b], [b, a]); need.set(a, need.get(a)! + 2); need.set(b, need.get(b)! + 2); }
  // cross-division weeks: circle-method pairing of the 8 divisions, teams matched with a rotating offset
  const divs = [...new Set(league.teams.map(t => t.division))]; for (let i = divs.length - 1; i > 0; i--) { const j = rng.int(0, i); [divs[i], divs[j]] = [divs[j], divs[i]]; }
  const teamsOf = (d: string) => league.teams.filter(t => t.division === d).map(t => t.id);
  const divRoundsX: [string, string][][] = [];
  const arr = [...divs];
  for (let r = 0; r < arr.length - 1; r++) { const pr: [string, string][] = []; for (let i = 0; i < arr.length / 2; i++) pr.push([arr[i], arr[arr.length - 1 - i]]); divRoundsX.push(pr); arr.splice(1, 0, arr.pop()!); }
  const rounds: [string, string][][] = [];
  for (let k = 0; k < 4 && rounds.length < 11; k++) for (const pr of divRoundsX) {
    if (rounds.length >= 11) break;
    const round: [string, string][] = [];
    for (const [da, db] of pr) { const A = teamsOf(da), B = teamsOf(db); for (let i = 0; i < 4; i++) round.push((i + k + rounds.length) % 2 ? [A[i], B[(i + k) % 4]] : [B[(i + k) % 4], A[i]]); }
    rounds.push(round);
  }
  // divisional rounds: 6 per division of 4 teams (round robin x2) — build them as weeks
  const divRounds: [string, string][][] = [[], [], [], [], [], []];
  const byDiv = new Map<string, string[]>(); for (const t of league.teams) { const l = byDiv.get(t.division) ?? []; l.push(t.id); byDiv.set(t.division, l); }
  for (const [, t] of byDiv) {
    const [a, b, c, d] = t; const rr: [string, string][][] = [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]];
    rr.forEach((wk, i) => { divRounds[i].push(...wk); divRounds[i + 3].push(...wk.map(([x, y]) => [y, x] as [string, string])); });
  }
  void pairs; void need;
  const weeks = [...rounds, ...divRounds];
  // interleave: divisional games late in the season
  const sched: Game[] = [];
  const orderW = [0, 1, 2, 11, 3, 4, 12, 5, 6, 13, 7, 8, 14, 9, 15, 10, 16];
  orderW.forEach((wi, k) => { const wk = weeks[wi]; if (wk) for (const [home, away] of wk) sched.push({ week: k + 1, home, away }); });
  return sched;
}
/** Fast statistical result (used for non-user games and "Sim Game"). */
export function quickSimGame(league: League, home: string, away: string, rng: RNG): [number, number] {
  const r = (id: string) => teamRatings(league.rosters[id]);
  const H = r(home), A = r(away);
  const offH = (H.off - A.def) / 10, offA = (A.off - H.def) / 10;
  const pts = (edge: number, homeAdv: number) => {
    let p = 0; const drives = 11 + rng.int(-1, 1);
    for (let i = 0; i < drives; i++) { const x = rng.next() + edge * 0.06 + homeAdv; if (x > 0.78) p += 7; else if (x > 0.62) p += 3; else if (x > 0.6) p += 6; }
    return p;
  };
  let hs = pts(offH, 0.02), as = pts(offA, 0);
  if (hs === as && rng.chance(0.85)) { if (rng.chance(0.55)) hs += 3; else as += 3; }
  return [hs, as];
}
export function simWeek(league: League, f: Franchise, skipUser = true) {
  const rng = new RNG(f.seed * 31 + f.week);
  for (const g of f.schedule) {
    if (g.week !== f.week || g.played) continue;
    if (skipUser && (g.home === f.team || g.away === f.team)) continue;
    const [hs, as] = quickSimGame(league, g.home, g.away, rng); g.hs = hs; g.as = as; g.played = true;
  }
}
export function userGame(f: Franchise) { return f.schedule.find(g => g.week === f.week && (g.home === f.team || g.away === f.team)) ?? null; }
export function recordUserResult(f: Franchise, hs: number, as: number) { const g = userGame(f); if (g) { g.hs = hs; g.as = as; g.played = true; g.userGame = true; } }
export function advance(league: League, f: Franchise) { simWeek(league, f, true); if (f.schedule.filter(g => g.week === f.week).every(g => g.played)) f.week++; }
export function standings(league: League, f: Franchise): Standing[] {
  const m = new Map<string, Standing>(league.teams.map(t => [t.id, { team: t.id, w: 0, l: 0, t: 0, pf: 0, pa: 0, div: t.division, conf: t.conference }]));
  for (const g of f.schedule) {
    if (!g.played) continue; const h = m.get(g.home)!, a = m.get(g.away)!;
    h.pf += g.hs!; h.pa += g.as!; a.pf += g.as!; a.pa += g.hs!;
    if (g.hs! > g.as!) { h.w++; a.l++; } else if (g.hs! < g.as!) { a.w++; h.l++; } else { h.t++; a.t++; }
  }
  return [...m.values()].sort((x, y) => (y.w + y.t / 2) - (x.w + x.t / 2) || (y.pf - y.pa) - (x.pf - x.pa));
}
