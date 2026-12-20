/**
 * Pure football rules state machine. Positions are expressed as yard lines relative to the team
 * in possession at the snap: 0 = own goal line, 100 = opponent goal line (<=0 / >=100 are end zones).
 */
export type Phase = 'kickoff' | 'scrimmage' | 'pat' | 'final';
export interface RulesState {
  quarter: number; clock: number; quarterLength: number;
  possession: 0 | 1; down: number; toGo: number; yardLine: number;
  score: [number, number]; timeouts: [number, number];
  phase: Phase; kickoffSpot: number; openingReceiver: 0 | 1;
  clockRunning: boolean; gameOver: boolean; winner: 0 | 1 | null | 'tie';
  log: string[]; driveStart: number; drivePlays: number; driveStartTime: number;
  safetyKick: boolean; overtime: boolean; otFirstPossessionDone: boolean;
  halftimePending: boolean; twoMinuteWarned: [boolean, boolean];
  stats: TeamGameStats[];
}
export interface TeamGameStats { firstDowns: number; thirdAtt: number; thirdConv: number; fourthAtt: number; fourthConv: number; penalties: number; penaltyYds: number; turnovers: number; top: number; rzTrips: number; rzTD: number; passYds: number; rushYds: number; plays: number }
const emptyStats = (): TeamGameStats => ({ firstDowns: 0, thirdAtt: 0, thirdConv: 0, fourthAtt: 0, fourthConv: 0, penalties: 0, penaltyYds: 0, turnovers: 0, top: 0, rzTrips: 0, rzTD: 0, passYds: 0, rushYds: 0, plays: 0 });
export function newGame(quarterLength = 300, openingReceiver: 0 | 1 = 1): RulesState {
  return {
    quarter: 1, clock: quarterLength, quarterLength, possession: (1 - openingReceiver) as 0 | 1, down: 1, toGo: 10, yardLine: 35,
    score: [0, 0], timeouts: [3, 3], phase: 'kickoff', kickoffSpot: 35, openingReceiver, clockRunning: false, gameOver: false, winner: null,
    log: [], driveStart: 25, drivePlays: 0, driveStartTime: quarterLength, safetyKick: false, overtime: false, otFirstPossessionDone: false,
    halftimePending: false, twoMinuteWarned: [false, false], stats: [emptyStats(), emptyStats()],
  };
}
export type PlayKind = 'scrimmage' | 'kickoff' | 'punt' | 'fg' | 'pat-kick' | 'pat-two';
export interface Penalty { name: string; on: 'off' | 'def'; yards: number; autoFirst?: boolean; lossOfDown?: boolean; spot?: number; preSnap?: boolean }
export interface PlayResult {
  kind: PlayKind;
  /** yard line where the ball is dead, relative to the team that had possession at the snap */
  endYardLine: number;
  /** true if the opposing team possesses the ball at the end (INT, fumble lost, kick return) */
  changeOfPossession: boolean;
  incomplete?: boolean; outOfBounds?: boolean; elapsed: number;
  kickGood?: boolean; touchback?: boolean; fairCatch?: boolean;
  penalty?: Penalty; passYds?: number; rushYds?: number; turnover?: boolean;
  desc?: string;
}
export const dirLabel = (yl: number) => (yl === 50 ? '50' : yl < 50 ? `OWN ${Math.round(yl)}` : `OPP ${Math.round(100 - yl)}`);

function stopClockRule(s: RulesState) {
  // clock stops on out of bounds in the last 2:00 of the 1st half and last 5:00 of the 2nd half
  return (s.quarter === 2 && s.clock <= 120) || (s.quarter >= 4 && s.clock <= 300);
}
function score(s: RulesState, team: 0 | 1, pts: number, what: string) {
  s.score[team] += pts; s.log.push(`${what} (+${pts})`);
  if (s.overtime && pts > 0) endGame(s);
}
function endGame(s: RulesState) {
  s.gameOver = true; s.phase = 'final'; s.clockRunning = false;
  s.winner = s.score[0] === s.score[1] ? 'tie' : s.score[0] > s.score[1] ? 0 : 1;
}
function setFirstDown(s: RulesState, team: 0 | 1, yl: number) {
  if (team !== s.possession) { s.drivePlays = 0; s.driveStart = yl; s.driveStartTime = s.clock; }
  s.possession = team; s.yardLine = yl; s.down = 1; s.toGo = Math.min(10, 100 - yl); s.phase = 'scrimmage';
}
function kickoffAfterScore(s: RulesState, kicker: 0 | 1) { s.possession = kicker; s.phase = 'kickoff'; s.kickoffSpot = 35; s.yardLine = 35; s.clockRunning = false; s.safetyKick = false; }
function touchdown(s: RulesState, team: 0 | 1) {
  score(s, team, 6, 'TOUCHDOWN');
  if (s.gameOver) return;
  s.possession = team; s.phase = 'pat'; s.yardLine = 85; s.down = 1; s.toGo = 15; s.clockRunning = false;
}
function safety(s: RulesState, scoringTeam: 0 | 1) {
  score(s, scoringTeam, 2, 'SAFETY');
  if (s.gameOver) return;
  const kicker = (1 - scoringTeam) as 0 | 1;
  s.possession = kicker; s.phase = 'kickoff'; s.kickoffSpot = 20; s.yardLine = 20; s.safetyKick = true; s.clockRunning = false;
}

/** Apply a resolved play to the rules state. Mutates and returns state. */
export function applyPlay(s: RulesState, r: PlayResult): RulesState {
  if (s.gameOver) return s;
  const off = s.possession, def = (1 - off) as 0 | 1;
  s.stats[off].top += r.elapsed;
  s.clock = Math.max(0, s.clock - r.elapsed);

  // ---------------- penalties (accepted by the non-offending team when it helps) --------------
  if (r.penalty && r.kind === 'scrimmage') {
    const p = r.penalty; const offender = p.on === 'off' ? off : def;
    let accept = true;
    if (!p.preSnap) {
      if (p.on === 'def') {
        // offense declines if the play gained more than the penalty
        const gain = r.changeOfPossession ? -99 : r.incomplete ? 0 : r.endYardLine - s.yardLine;
        if (gain >= p.yards && !p.autoFirst) accept = false;
        if (r.endYardLine >= 100 && !r.changeOfPossession) accept = false;
      } else {
        if (r.changeOfPossession) accept = false;
        const gain = r.incomplete ? 0 : r.endYardLine - s.yardLine;
        if (gain < -p.yards) accept = false;
      }
    }
    if (accept) {
      s.stats[offender].penalties++; s.stats[offender].penaltyYds += p.yards;
      s.log.push(`PENALTY ${p.name} on ${p.on === 'off' ? 'offense' : 'defense'}`);
      if (p.on === 'def') {
        const base = p.spot !== undefined ? p.spot : s.yardLine;
        let yards = p.yards;
        if (p.spot === undefined) yards = Math.min(yards, Math.max(0, (100 - s.yardLine) / 2)); // half the distance
        const nl = Math.min(99, base + yards);
        if (p.autoFirst || nl - s.yardLine >= s.toGo) { s.yardLine = nl; s.down = 1; s.toGo = Math.min(10, 100 - nl); s.stats[off].firstDowns++; }
        else { s.toGo -= nl - s.yardLine; s.yardLine = nl; }
      } else {
        const yards = Math.min(p.yards, s.yardLine / 2);
        s.yardLine -= yards; s.toGo += yards;
        if (p.lossOfDown) s.down++;
        if (s.down > 4) { s.log.push('TURNOVER ON DOWNS'); setFirstDown(s, def, 100 - s.yardLine); }
      }
      s.clockRunning = false;
      return finishPlay(s);
    }
  }

  switch (r.kind) {
    case 'kickoff': case 'punt': {
      const receiving = r.changeOfPossession ? def : off;
      // endYardLine is relative to the kicking team; convert for the receiver
      let yl = receiving === off ? r.endYardLine : 100 - r.endYardLine;
      if (r.touchback) yl = r.kind === 'kickoff' ? 25 : 20;
      if (receiving === def && yl >= 100) { touchdown(s, def); break; }
      if (receiving === def && yl <= 0) { yl = r.kind === 'kickoff' ? 25 : 20; }
      if (receiving === off && yl >= 100) { touchdown(s, off); break; } // kicking team recovers in end zone
      if (r.kind === 'punt') s.log.push(`Punt, ${r.fairCatch ? 'fair catch' : r.touchback ? 'touchback' : 'returned'}`);
      if (receiving === def) s.stats[off].plays += r.kind === 'punt' ? 1 : 0;
      setFirstDown(s, receiving, Math.max(1, Math.min(99, yl)));
      s.clockRunning = !r.touchback && !r.fairCatch && !r.outOfBounds && s.quarter !== 5 ? true : false;
      if (s.phase !== 'scrimmage') s.phase = 'scrimmage';
      break;
    }
    case 'fg': {
      s.stats[off].plays++;
      if (r.kickGood) { score(s, off, 3, 'FIELD GOAL'); if (!s.gameOver) kickoffAfterScore(s, off); }
      else { s.log.push('Field goal NO GOOD'); const spot = Math.max(20, 100 - (s.yardLine - 7)); setFirstDown(s, def, spot); s.clockRunning = false; }
      break;
    }
    case 'pat-kick': {
      if (r.kickGood) score(s, off, 1, 'Extra point'); else s.log.push('Extra point NO GOOD');
      kickoffAfterScore(s, off); break;
    }
    case 'pat-two': {
      if (!r.changeOfPossession && r.endYardLine >= 100) score(s, off, 2, 'Two-point conversion');
      else s.log.push('Two-point attempt failed');
      kickoffAfterScore(s, off); break;
    }
    case 'scrimmage': {
      const st = s.stats[off]; st.plays++; s.drivePlays++;
      if (r.passYds) st.passYds += r.passYds; if (r.rushYds) st.rushYds += r.rushYds;
      const was3 = s.down === 3, was4 = s.down === 4;
      if (was3) st.thirdAtt++; if (was4) st.fourthAtt++;
      if (s.yardLine >= 80 && s.drivePlays === 1) st.rzTrips++;
      if (r.changeOfPossession) {
        st.turnovers++;
        const yl = 100 - r.endYardLine; // relative to the defense now in possession
        s.log.push('TURNOVER');
        if (yl >= 100) { touchdown(s, def); break; }
        setFirstDown(s, def, yl <= 0 ? 20 : yl);
        s.clockRunning = false;
        break;
      }
      if (r.incomplete) {
        s.down++; s.clockRunning = false;
      } else {
        const yl = r.endYardLine;
        if (yl >= 100) { if (s.yardLine >= 80) st.rzTD++; if (was3) st.thirdConv++; if (was4) st.fourthConv++; touchdown(s, off); break; }
        if (yl <= 0) { safety(s, def); break; }
        const gained = yl - s.yardLine;
        if (gained >= s.toGo) {
          s.yardLine = yl; s.down = 1; s.toGo = Math.min(10, 100 - yl); st.firstDowns++;
          if (was3) st.thirdConv++; if (was4) st.fourthConv++;
          if (s.yardLine >= 80 && s.drivePlays > 1 && s.yardLine - gained < 80) st.rzTrips++;
        } else { s.yardLine = yl; s.down++; s.toGo -= gained; }
        s.clockRunning = !(r.outOfBounds && stopClockRule(s));
      }
      if (s.down > 4) { s.log.push('TURNOVER ON DOWNS'); setFirstDown(s, def, 100 - s.yardLine); s.clockRunning = false; }
      break;
    }
  }
  return finishPlay(s);
}
function finishPlay(s: RulesState): RulesState {
  // two minute warning
  const half = s.quarter <= 2 ? 0 : 1;
  if ((s.quarter === 2 || s.quarter === 4) && s.clock <= 120 && !s.twoMinuteWarned[half] && s.clock > 0) {
    s.twoMinuteWarned[half] = true; s.clockRunning = false; s.log.push('TWO-MINUTE WARNING');
  }
  if (s.clock <= 0 && s.phase !== 'pat' && !s.gameOver) endQuarter(s);
  return s;
}
export function endQuarter(s: RulesState) {
  s.clockRunning = false;
  if (s.quarter === 1 || s.quarter === 3) { s.quarter++; s.clock = s.quarterLength; s.log.push(`END OF Q${s.quarter - 1}`); return; }
  if (s.quarter === 2) {
    s.quarter = 3; s.clock = s.quarterLength; s.halftimePending = true; s.log.push('HALFTIME');
    s.possession = s.openingReceiver; s.phase = 'kickoff'; s.kickoffSpot = 35; s.yardLine = 35; s.timeouts = [3, 3];
    return;
  }
  if (s.quarter === 4) {
    if (s.score[0] !== s.score[1]) { endGame(s); return; }
    s.quarter = 5; s.overtime = true; s.clock = Math.min(600, s.quarterLength * 2 / 3 * 2); s.log.push('OVERTIME');
    s.possession = s.openingReceiver; s.phase = 'kickoff'; s.kickoffSpot = 35; s.yardLine = 35; s.timeouts = [2, 2];
    return;
  }
  endGame(s);
}
export function callTimeout(s: RulesState, team: 0 | 1): boolean {
  if (s.timeouts[team] <= 0 || s.gameOver) return false;
  s.timeouts[team]--; s.clockRunning = false; s.log.push(`TIMEOUT`); return true;
}
/** Clock that runs between plays (huddle + play clock) when the clock is running. */
export function betweenPlayRunoff(s: RulesState, seconds: number) {
  if (!s.clockRunning || s.gameOver) return;
  s.clock = Math.max(0, s.clock - seconds);
  if (s.clock <= 0) endQuarter(s);
}
export function downText(s: RulesState) {
  if (s.phase === 'kickoff') return 'KICKOFF';
  if (s.phase === 'pat') return 'PAT';
  const ord = ['1st', '2nd', '3rd', '4th'][Math.min(3, s.down - 1)];
  const toGo = s.yardLine + s.toGo >= 100 ? 'Goal' : String(Math.max(1, Math.round(s.toGo)));
  return `${ord} & ${toGo}`;
}
export const clockText = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
