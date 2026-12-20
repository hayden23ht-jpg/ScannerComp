import type { Vector3 } from 'three';
import type { TeamDef } from '../data/teams';
import type { Roster, PlayerData } from '../data/roster';
import type { OffPlay, DefPlay } from '../playbook/types';
import type { Wind } from './ball';
export type WeatherKind = 'clear' | 'night' | 'rain' | 'snow' | 'fog' | 'dome';
export interface Weather { kind: WeatherKind; wind: Wind; temp: number }
export interface SideData { team: TeamDef; roster: Roster; stamina: Map<string, number> }
export interface ControlState {
  /** world-space movement intent, |v|<=1 */
  move: { x: number; z: number };
  sprint: boolean; precision: boolean;
  /** actions pressed this tick */
  pressed: Set<string>;
  /** pass button released this tick: receiver index 1..5 and hold seconds */
  pass?: { n: number; hold: number };
  kickPower?: number; kickAim?: number;
}
export type PlayKindSim = 'scrimmage' | 'kickoff' | 'punt' | 'fg' | 'pat-kick' | 'pat-two';
export interface PlayConfig {
  kind: PlayKindSim; offTeam: 0 | 1; dir: 1 | -1; losZ: number; ballX: number; firstDownZ: number;
  offPlay?: OffPlay; defPlay?: DefPlay; sides: [SideData, SideData];
  users: [boolean, boolean]; difficulty: number; weather: Weather; seed: number;
  noDefense?: boolean; onside?: boolean; quarter: number;
  presnap?: PresnapAdjust;
}
export interface PresnapAdjust {
  hot?: Record<string, string>; motion?: string; slide?: number; press?: boolean | null; dlShift?: number; showBlitz?: boolean; spySlot?: string; contain?: boolean; cushion?: number;
}
export interface SimEvent { t: number; type: string; text: string; player?: number; team?: number; big?: boolean; pos?: Vector3 }
export type { PlayerData };
