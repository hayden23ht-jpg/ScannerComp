import { buildDefaultTeams, type TeamDef } from './teams';
import { generateRoster, type Roster, buildDepthChart, validateRoster } from './roster';
import { hashString } from '../core/rng';
export interface League { version: number; season: number; source: string; teams: TeamDef[]; rosters: Record<string, Roster> }
export const LEAGUE_VERSION = 1;
export function createDefaultLeague(seed = 27): League {
  const teams = buildDefaultTeams();
  const rosters: Record<string, Roster> = {};
  for (const t of teams) rosters[t.id] = generateRoster(t, hashString(t.id) ^ seed);
  return { version: LEAGUE_VERSION, season: 2027, source: 'GRIDIRON 27 fictional league (procedurally generated)', teams, rosters };
}
/** Validate + normalise an imported league JSON. Throws with a readable message on bad data. */
export function importLeague(json: string): League {
  const data = JSON.parse(json) as League;
  if (!data || !Array.isArray(data.teams) || typeof data.rosters !== 'object') throw new Error('Not a GRIDIRON league file (needs teams[] and rosters{})');
  if (data.teams.length < 2) throw new Error('League needs at least 2 teams');
  for (const t of data.teams) {
    const r = data.rosters[t.id];
    if (!r) throw new Error(`Missing roster for ${t.id}`);
    const errs = validateRoster(r).filter(e => !e.includes('expected 53'));
    if (errs.length) throw new Error(`Roster ${t.id}: ${errs.slice(0, 3).join('; ')}`);
    r.depth = buildDepthChart(r.players);
  }
  data.version = LEAGUE_VERSION;
  return data;
}
export function exportLeague(l: League) { return JSON.stringify(l); }
export function playerById(l: League, id: string) {
  const tid = id.slice(0, id.lastIndexOf('-'));
  return l.rosters[tid]?.players.find(p => p.id === id);
}
