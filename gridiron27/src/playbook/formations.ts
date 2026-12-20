import type { OffFormation, DefFormation, OffSlot, DefSlot, Align } from './types';
const OL: Align<OffSlot>[] = [
  { slot: 'C', lat: 0, depth: 0.45 }, { slot: 'LG', lat: -1.25, depth: 0.55 }, { slot: 'RG', lat: 1.25, depth: 0.55 },
  { slot: 'LT', lat: -2.5, depth: 0.65 }, { slot: 'RT', lat: 2.5, depth: 0.65 },
];
const f = (id: string, name: string, family: string, personnel: string, shotgun: boolean, rest: [OffSlot, number, number][]): OffFormation =>
  ({ id, name, family, personnel, shotgun, align: [...OL, ...rest.map(([slot, lat, depth]) => ({ slot, lat, depth }))] });
const UC = 1.0, GUN = 5, PISTOL = 4;
export const OFF_FORMATIONS: OffFormation[] = [
  f('sb-ace', 'Singleback Ace', 'Singleback', '12', false, [['QB',0,UC],['RB',0,7],['TE',3.8,0.7],['TE2',-3.8,0.7],['WR1',-17,0.6],['WR2',17,1.4]]),
  f('sb-doubles', 'Singleback Doubles', 'Singleback', '11', false, [['QB',0,UC],['RB',0,7],['TE',3.8,0.7],['WR1',-17,0.6],['WR3',-9,1.4],['WR2',17,1.4]]),
  f('sb-trips', 'Singleback Trips TE', 'Trips', '11', false, [['QB',0,UC],['RB',0,7],['TE',3.8,0.7],['WR3',10,1.4],['WR2',17,0.6],['WR1',-17,0.6]]),
  f('sb-bunch', 'Singleback Bunch', 'Bunch', '11', false, [['QB',0,UC],['RB',0,7],['TE',7.8,1.6],['WR2',9,0.6],['WR3',10.3,1.6],['WR1',-17,0.6]]),
  f('i-pro', 'I-Form Pro', 'I-Form', '21', false, [['QB',0,UC],['FB',0,4.3],['RB',0,7],['TE',3.8,0.7],['WR1',-17,0.6],['WR2',17,1.4]]),
  f('i-twins', 'I-Form Twins Flex', 'I-Form', '21', false, [['QB',0,UC],['FB',0,4.3],['RB',0,7],['TE',-3.8,0.7],['WR1',11,1.4],['WR2',17,0.6]]),
  f('strong-i', 'Strong I', 'Strong I', '21', false, [['QB',0,UC],['FB',1.6,4.3],['RB',0,7],['TE',3.8,0.7],['WR1',-17,0.6],['WR2',17,1.4]]),
  f('weak-i', 'Weak I', 'Weak I', '21', false, [['QB',0,UC],['FB',-1.6,4.3],['RB',0,7],['TE',3.8,0.7],['WR1',-17,0.6],['WR2',17,1.4]]),
  f('gun-doubles', 'Shotgun Doubles', 'Shotgun', '11', true, [['QB',0,GUN],['RB',1.6,5],['TE',3.8,0.7],['WR1',-17,0.6],['WR3',-9,1.4],['WR2',17,1.4]]),
  f('gun-trips', 'Shotgun Trips', 'Trips', '10', true, [['QB',0,GUN],['RB',-1.6,5],['WR4',6.5,1.4],['WR3',11,1.4],['WR2',17,0.6],['WR1',-17,0.6]]),
  f('gun-bunch', 'Shotgun Bunch', 'Bunch', '10', true, [['QB',0,GUN],['RB',-1.6,5],['WR2',9,0.6],['WR3',10.3,1.6],['WR4',8,1.6],['WR1',-17,0.6]]),
  f('gun-spread', 'Shotgun Spread', 'Spread', '10', true, [['QB',0,GUN],['RB',1.6,5],['WR1',-18,0.6],['WR4',-9,1.4],['WR3',9,1.4],['WR2',18,0.6]]),
  f('gun-empty', 'Shotgun Empty', 'Empty', '10', true, [['QB',0,GUN],['RB',-5,1.4],['WR1',-18,0.6],['WR4',-10,1.4],['WR3',10,1.4],['WR2',18,0.6]]),
  f('gun-te-trips', 'Shotgun Trey Open', 'Shotgun', '11', true, [['QB',0,GUN],['RB',1.6,5],['TE',-6.5,1.4],['WR4',-11,1.4],['WR1',-17,0.6],['WR2',17,0.6]]),
  f('pistol-ace', 'Pistol Ace', 'Pistol', '12', false, [['QB',0,PISTOL],['RB',0,7],['TE',3.8,0.7],['TE2',-3.8,0.7],['WR1',-17,0.6],['WR2',17,1.4]]),
  f('pistol-doubles', 'Pistol Doubles', 'Pistol', '11', false, [['QB',0,PISTOL],['RB',0,7],['TE',3.8,0.7],['WR1',-17,0.6],['WR3',-9,1.4],['WR2',17,1.4]]),
  f('goal-line', 'Goal Line', 'Goal Line', '23', false, [['QB',0,UC],['FB',0,4],['RB',0,6.5],['TE',3.8,0.7],['TE2',-3.8,0.7],['TE3',5,1.5]]),
  f('jumbo', 'Jumbo', 'Jumbo', '13', false, [['QB',0,UC],['RB',0,7],['TE',3.8,0.7],['TE2',-3.8,0.7],['TE3',5,1.5],['WR1',-14,0.6]]),
  f('wildcat', 'Wildcat', 'Wildcat', '21', true, [['RB',0,GUN],['FB',1.6,5],['TE',3.8,0.7],['WR1',-17,0.6],['WR2',17,1.4],['QB',-10,1.4]]),
];
const d = (id: string, name: string, family: string, rows: [DefSlot, number, number][]): DefFormation =>
  ({ id, name, family, align: rows.map(([slot, lat, depth]) => ({ slot, lat, depth })) });
const CBS: [DefSlot, number, number][] = [['CB1', 17, 6], ['CB2', -17, 6]];
export const DEF_FORMATIONS: DefFormation[] = [
  d('43-over', '4-3 Over', '4-3', [['LE',3.6,0.8],['RE',-3.6,0.8],['DT1',1.0,0.8],['DT2',-1.7,0.8],['LOLB',4.6,4.5],['MLB',0,5],['ROLB',-4.6,4.5],...CBS,['FS',-4,13],['SS',5,11]]),
  d('43-under', '4-3 Under', '4-3', [['LE',3.0,0.8],['RE',-3.8,0.8],['DT1',1.7,0.8],['DT2',-0.6,0.8],['LOLB',4.8,2],['MLB',-0.8,5],['ROLB',-3.5,4.5],...CBS,['FS',0,13],['SS',6,10]]),
  d('34-odd', '3-4 Odd', '3-4', [['LE',2.8,0.8],['DT1',0,0.8],['RE',-2.8,0.8],['LOLB',5,1.2],['ROLB',-5,1.2],['MLB',1.6,5],['MLB2',-1.6,5],...CBS,['FS',-4,13],['SS',5,11]]),
  d('34-bear', '3-4 Bear', '3-4', [['LE',2.0,0.8],['DT1',0,0.8],['RE',-2.0,0.8],['LOLB',4.4,1.2],['ROLB',-4.4,1.2],['MLB',1.6,4.5],['MLB2',-1.6,4.5],...CBS,['FS',0,13],['SS',4,8]]),
  d('nickel-425', 'Nickel 4-2-5', 'Nickel', [['LE',3.6,0.8],['RE',-3.6,0.8],['DT1',1.0,0.8],['DT2',-1.7,0.8],['MLB',1.6,5],['MLB2',-1.6,5],...CBS,['NB',9,5],['FS',-5,13],['SS',5,12]]),
  d('nickel-335', 'Nickel 3-3-5', 'Nickel', [['LE',2.8,0.8],['DT1',0,0.8],['RE',-2.8,0.8],['LOLB',4.5,4],['MLB',0,5],['ROLB',-4.5,4],...CBS,['NB',9,5],['FS',-5,13],['SS',5,12]]),
  d('dime-416', 'Dime 4-1-6', 'Dime', [['LE',3.6,0.8],['RE',-3.6,0.8],['DT1',1.0,0.8],['DT2',-1.7,0.8],['MLB',0,5.5],...CBS,['NB',9,5],['DB',-9,5],['FS',-5,14],['SS',5,13]]),
  d('quarter-317', 'Quarter 3-1-7', 'Quarter', [['LE',2.8,0.8],['DT1',0,0.8],['RE',-2.8,0.8],['MLB',0,6],...CBS,['NB',9,5],['DB',-9,5],['DB2',0,10],['FS',-6,15],['SS',6,15]]),
  d('46-bear', '46 Defense', '46', [['LE',4.2,0.8],['RE',-3.6,0.8],['DT1',1.25,0.8],['DT2',-1.25,0.8],['LOLB',5.5,1.5],['ROLB',-5,1.5],['MLB',0,4.5],['SS',2.5,4.5],...CBS,['FS',0,13]]),
  d('goal-line', 'Goal Line 6-3-2', 'Goal Line', [['LE',3.8,0.8],['DT1',1.3,0.8],['DT2',-0.1,0.8],['DT3',-1.4,0.8],['RE',-3.8,0.8],['LOLB',5.5,1],['MLB',1.5,3],['MLB2',-1.5,3],['ROLB',-5.5,1],['CB1',12,3],['CB2',-12,3]]),
  d('prevent', 'Prevent 3-2-6', 'Prevent', [['LE',2.8,0.8],['DT1',0,0.8],['RE',-2.8,0.8],['MLB',2,7],['MLB2',-2,7],['CB1',17,10],['CB2',-17,10],['NB',9,9],['DB',-9,9],['FS',-6,22],['SS',6,22]]),
];
export const offFormation = (id: string) => OFF_FORMATIONS.find(x => x.id === id)!;
export const defFormation = (id: string) => DEF_FORMATIONS.find(x => x.id === id)!;
