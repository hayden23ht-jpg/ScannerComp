/** Headless helpers to run plays without rendering (tests, CPU-vs-CPU quick sim, balancing). */
import { PlaySim } from './playsim';
import type { PlayConfig, SideData, Weather } from './types';
import { createDefaultLeague, type League } from '../data/league';
import { buildOffensePlaybook } from '../playbook/offense';
import { buildDefensePlaybook } from '../playbook/defense';
import { SIM_DT } from './constants';
export function sides(league: League, a: string, b: string): [SideData, SideData] {
  const t = (id: string) => ({ team: league.teams.find(x => x.id === id)!, roster: league.rosters[id], stamina: new Map<string, number>() });
  return [t(a), t(b)];
}
export function runPlay(cfg: PlayConfig, maxT = 45) {
  const sim = new PlaySim(cfg);
  sim.recording = false;
  sim.snap();
  let n = 0;
  while (sim.phase !== 'dead' && n < maxT / SIM_DT) { sim.step(SIM_DT, [null, null]); n++; }
  return sim;
}
export function quickConfig(league: League, over: Partial<PlayConfig> = {}, seed = 1): PlayConfig {
  const off = buildOffensePlaybook(), def = buildDefensePlaybook();
  const weather: Weather = { kind: 'clear', wind: { x: 0, z: 0 }, temp: 65 };
  return {
    kind: 'scrimmage', offTeam: 0, dir: 1, losZ: -25, ballX: 0, firstDownZ: -15,
    offPlay: off[seed % off.length], defPlay: def[(seed * 7) % def.length], sides: sides(league, 'kc', 'buf'),
    users: [false, false], difficulty: 2, weather, seed, quarter: 1, ...over,
  };
}
export { createDefaultLeague };
