import type { Pos } from '../data/roster';
export type OffSlot = 'QB'|'C'|'LG'|'RG'|'LT'|'RT'|'RB'|'FB'|'TE'|'TE2'|'TE3'|'WR1'|'WR2'|'WR3'|'WR4'|'WR5';
export type DefSlot = 'LE'|'RE'|'DT1'|'DT2'|'DT3'|'LOLB'|'MLB'|'MLB2'|'ROLB'|'CB1'|'CB2'|'NB'|'DB'|'DB2'|'FS'|'SS';
/** lat: yards to the offense's RIGHT of the ball; depth: yards from LOS (offense: behind, defense: off the ball). */
export interface Align<S extends string> { slot: S; lat: number; depth: number }
export interface OffFormation { id: string; name: string; family: string; personnel: string; align: Align<OffSlot>[]; shotgun: boolean }
export interface DefFormation { id: string; name: string; family: string; align: Align<DefSlot>[] }
export type RouteName = 'go'|'fade'|'slant'|'out'|'in'|'post'|'corner'|'curl'|'comeback'|'hitch'|'flat'|'wheel'|'drag'|'cross'|'seam'|'stick'|'whip'|'swing'|'bubble'|'arrow'|'angle'|'postcorner'|'outup'|'sail'|'checkflat'|'screen'|'sit';
export type OffAssignKind = 'route'|'passpro'|'runblock'|'carry'|'qb'|'lead'|'screenblock';
export interface OffAssign { kind: OffAssignKind; route?: RouteName; depth?: number; side?: 1|-1; read?: number }
export type RunScheme = 'inside-zone'|'outside-zone'|'power'|'counter'|'trap'|'stretch'|'toss'|'dive'|'draw'|'sweep'|'read-option'|'qb-sneak'|'qb-draw';
export interface OffPlay {
  id: string; name: string; formation: string; concept: string;
  type: 'pass'|'run'|'playaction'|'screen'|'rpo';
  assign: Partial<Record<OffSlot, OffAssign>>;
  run?: { scheme: RunScheme; aimLat: number; carrier: OffSlot; qbKeep?: boolean };
  dropback: number; // yards QB drops (0 = immediate)
  tags: string[];
  flipped?: boolean;
}
export type ZoneName = 'deep3L'|'deep3M'|'deep3R'|'deep2L'|'deep2R'|'deep4L'|'deep4ML'|'deep4MR'|'deep4R'|'flatL'|'flatR'|'curlL'|'curlR'|'hookL'|'hookR'|'hookM'|'tampa';
export type DefAssign =
  | { kind: 'rush'; gap?: number; contain?: boolean; stunt?: number }
  | { kind: 'man'; press?: boolean }
  | { kind: 'zone'; zone: ZoneName; match?: boolean }
  | { kind: 'spy' };
export interface DefPlay { id: string; name: string; formation: string; coverage: string; pressure: string; assign: Partial<Record<DefSlot, DefAssign>>; tags: string[]; manCushion: number }
export const SLOT_POS: Record<OffSlot, Pos> = { QB:'QB',C:'C',LG:'LG',RG:'RG',LT:'LT',RT:'RT',RB:'HB',FB:'FB',TE:'TE',TE2:'TE',TE3:'TE',WR1:'WR',WR2:'WR',WR3:'WR',WR4:'WR',WR5:'WR' };
export const DSLOT_POS: Record<DefSlot, Pos> = { LE:'LE',RE:'RE',DT1:'DT',DT2:'DT',DT3:'DT',LOLB:'LOLB',MLB:'MLB',MLB2:'MLB',ROLB:'ROLB',CB1:'CB',CB2:'CB',NB:'CB',DB:'CB',DB2:'FS',FS:'FS',SS:'SS' };
