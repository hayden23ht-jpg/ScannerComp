/**
 * Default league: 32 ORIGINAL fictional franchises placed in the 32 pro-football markets and
 * the 2-conference / 8-division structure. No real club names, logos or marks are used.
 * Real-world identities can be loaded by the user through Creation Center -> Import League JSON.
 */
export type StadiumType = 'outdoor' | 'dome' | 'retractable';
export type OffPhilosophy = 'west-coast' | 'air-raid' | 'power-run' | 'zone-run' | 'spread-option' | 'balanced';
export type DefPhilosophy = '4-3' | '3-4' | 'nickel-heavy';
export interface TeamDef {
  id: string; city: string; name: string; abbr: string;
  conference: 'AFC' | 'NFC'; division: string;
  primary: string; secondary: string; accent: string;
  stadium: { name: string; type: StadiumType; turf: 'grass' | 'artificial'; capacity: number };
  offense: OffPhilosophy; defense: DefPhilosophy;
  /** 0..1, how often the coach passes in neutral situations */
  passBias: number; aggression: number;
  quality: number; // roster strength seed 0..1
}
type Row = [string, string, string, string, string, string, StadiumType, OffPhilosophy, DefPhilosophy, number];
const D: Record<string, Row[]> = {
  'AFC East': [
    ['Buffalo', 'Blizzard', 'BUF', '#1b3a8c', '#e8eef7', '#c8102e', 'outdoor', 'balanced', '4-3', 0.74],
    ['Miami', 'Mantas', 'MIA', '#0f8f8a', '#f2f2f2', '#f08a24', 'outdoor', 'spread-option', '4-3', 0.6],
    ['New England', 'Ironsides', 'NE', '#14213d', '#b8c1cc', '#9b1c24', 'outdoor', 'power-run', '3-4', 0.45],
    ['New York', 'Empire', 'NYE', '#1d5c3a', '#ffffff', '#111111', 'outdoor', 'west-coast', 'nickel-heavy', 0.4],
  ],
  'AFC North': [
    ['Baltimore', 'Ironclads', 'BAL', '#2b1d5c', '#111111', '#c9a227', 'outdoor', 'spread-option', '3-4', 0.78],
    ['Cincinnati', 'Riverhawks', 'CIN', '#e0521b', '#151515', '#ffffff', 'outdoor', 'air-raid', '4-3', 0.6],
    ['Cleveland', 'Foundry', 'CLE', '#4a2511', '#ff7a1a', '#f5efe6', 'outdoor', 'power-run', '4-3', 0.42],
    ['Pittsburgh', 'Forge', 'PIT', '#121212', '#f0b623', '#9aa0a6', 'outdoor', 'balanced', '3-4', 0.6],
  ],
  'AFC South': [
    ['Houston', 'Comets', 'HOU', '#0b2240', '#b5121b', '#ffffff', 'retractable', 'west-coast', '4-3', 0.62],
    ['Indianapolis', 'Racers', 'IND', '#0d3fa6', '#ffffff', '#a2aaad', 'retractable', 'zone-run', '4-3', 0.5],
    ['Jacksonville', 'Barracudas', 'JAX', '#00586b', '#d6a83a', '#111111', 'outdoor', 'air-raid', 'nickel-heavy', 0.44],
    ['Tennessee', 'Mustangs', 'TEN', '#4b92db', '#0c2340', '#c8102e', 'outdoor', 'power-run', '3-4', 0.4],
  ],
  'AFC West': [
    ['Denver', 'Summit', 'DEN', '#fb4f14', '#0b1f41', '#ffffff', 'outdoor', 'balanced', '3-4', 0.55],
    ['Kansas City', 'Stampede', 'KC', '#c8102e', '#ffb81c', '#ffffff', 'outdoor', 'air-raid', '4-3', 0.82],
    ['Las Vegas', 'Highrollers', 'LV', '#16161a', '#a5acaf', '#7a1fa2', 'dome', 'west-coast', '4-3', 0.45],
    ['Los Angeles', 'Thunderbolts', 'LAT', '#0a72c4', '#ffc20e', '#ffffff', 'dome', 'air-raid', '3-4', 0.6],
  ],
  'NFC East': [
    ['Dallas', 'Wranglers', 'DAL', '#002a5c', '#b0b7bc', '#ffffff', 'retractable', 'balanced', '4-3', 0.62],
    ['New York', 'Harbormen', 'NYH', '#0b2265', '#a71930', '#ffffff', 'outdoor', 'power-run', '3-4', 0.45],
    ['Philadelphia', 'Liberty', 'PHI', '#004c54', '#a5acaf', '#111111', 'outdoor', 'spread-option', '4-3', 0.8],
    ['Washington', 'Sentinels', 'WAS', '#5a1414', '#ffb612', '#ffffff', 'outdoor', 'west-coast', '4-3', 0.6],
  ],
  'NFC North': [
    ['Chicago', 'Grizzlies', 'CHI', '#0b162a', '#c83803', '#ffffff', 'outdoor', 'power-run', '4-3', 0.5],
    ['Detroit', 'Motormen', 'DET', '#0076b6', '#b0b7bc', '#111111', 'dome', 'power-run', '4-3', 0.8],
    ['Green Bay', 'Lumberjacks', 'GB', '#203731', '#ffb612', '#ffffff', 'outdoor', 'west-coast', '3-4', 0.68],
    ['Minnesota', 'Northmen', 'MIN', '#4f2683', '#ffc62f', '#ffffff', 'dome', 'air-raid', '3-4', 0.66],
  ],
  'NFC South': [
    ['Atlanta', 'Firebirds', 'ATL', '#a71930', '#111111', '#a5acaf', 'retractable', 'zone-run', '3-4', 0.52],
    ['Carolina', 'Copperheads', 'CAR', '#0085ca', '#101820', '#bfc0bf', 'outdoor', 'balanced', '4-3', 0.38],
    ['New Orleans', 'Krewe', 'NO', '#101820', '#d3bc8d', '#ffffff', 'dome', 'west-coast', '4-3', 0.46],
    ['Tampa Bay', 'Corsairs', 'TB', '#d50a0a', '#34302b', '#ff7900', 'outdoor', 'air-raid', '3-4', 0.6],
  ],
  'NFC West': [
    ['Arizona', 'Scorpions', 'ARI', '#97233f', '#ffffff', '#ffb612', 'retractable', 'spread-option', '3-4', 0.44],
    ['Los Angeles', 'Stars', 'LAS', '#003594', '#ffd100', '#ffffff', 'dome', 'west-coast', '3-4', 0.62],
    ['San Francisco', 'Fog', 'SF', '#aa0000', '#b3995d', '#ffffff', 'outdoor', 'zone-run', '4-3', 0.74],
    ['Seattle', 'Orcas', 'SEA', '#002244', '#69be28', '#a5acaf', 'outdoor', 'balanced', '4-3', 0.58],
  ],
};
const STADIUM_WORDS = ['Field', 'Stadium', 'Park', 'Dome', 'Arena', 'Bowl'];
export function buildDefaultTeams(): TeamDef[] {
  const out: TeamDef[] = [];
  let i = 0;
  for (const [division, rows] of Object.entries(D)) {
    for (const r of rows) {
      const [city, name, abbr, primary, secondary, accent, type, offense, defense, quality] = r;
      const passBias = { 'air-raid': 0.68, 'west-coast': 0.6, balanced: 0.55, 'spread-option': 0.5, 'zone-run': 0.47, 'power-run': 0.42 }[offense];
      out.push({
        id: abbr.toLowerCase(), city, name, abbr, conference: division.slice(0, 3) as 'AFC' | 'NFC', division,
        primary, secondary, accent,
        stadium: {
          name: `${city} ${type === 'dome' ? 'Dome' : STADIUM_WORDS[i % STADIUM_WORDS.length]}`,
          type, turf: type === 'outdoor' && i % 3 !== 0 ? 'grass' : 'artificial', capacity: 61000 + ((i * 7919) % 19000),
        },
        offense, defense, passBias, aggression: 0.35 + ((i * 37) % 50) / 100, quality,
      });
      i++;
    }
  }
  return out;
}
export const DIVISIONS = Object.keys(D);
