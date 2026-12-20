import { newGame, applyPlay, endQuarter, callTimeout, downText, betweenPlayRunoff } from '../src/sim/rules';
const scrim = (endYardLine: number, extra: any = {}) => ({ kind: 'scrimmage' as const, endYardLine, changeOfPossession: false, elapsed: 5, ...extra });
function atScrimmage() { const s = newGame(900, 1); s.phase = 'scrimmage'; s.possession = 0; s.yardLine = 25; s.down = 1; s.toGo = 10; return s; }
describe('rules engine', () => {
  it('advances downs and awards first downs', () => {
    const s = atScrimmage();
    applyPlay(s, scrim(29)); expect([s.down, s.toGo, s.yardLine]).toEqual([2, 6, 29]);
    applyPlay(s, scrim(36)); expect([s.down, s.toGo, s.yardLine]).toEqual([1, 10, 36]);
    expect(s.stats[0].firstDowns).toBe(1);
  });
  it('incomplete pass keeps the spot and stops the clock', () => {
    const s = atScrimmage(); s.clockRunning = true;
    applyPlay(s, scrim(40, { incomplete: true })); expect([s.down, s.yardLine, s.clockRunning]).toEqual([2, 25, false]);
  });
  it('turnover on downs', () => {
    const s = atScrimmage(); s.down = 4; s.toGo = 3;
    applyPlay(s, scrim(26)); expect(s.possession).toBe(1); expect(s.yardLine).toBe(74); expect(s.down).toBe(1);
  });
  it('touchdown then PAT then kickoff', () => {
    const s = atScrimmage();
    applyPlay(s, scrim(100)); expect(s.score).toEqual([6, 0]); expect(s.phase).toBe('pat');
    applyPlay(s, { kind: 'pat-kick', endYardLine: 85, changeOfPossession: false, elapsed: 0, kickGood: true });
    expect(s.score).toEqual([7, 0]); expect(s.phase).toBe('kickoff'); expect(s.possession).toBe(0);
  });
  it('two point conversion', () => {
    const s = atScrimmage(); s.phase = 'pat'; s.yardLine = 98;
    applyPlay(s, { kind: 'pat-two', endYardLine: 101, changeOfPossession: false, elapsed: 0 }); expect(s.score[0]).toBe(2);
  });
  it('safety awards 2 and free kick from the 20', () => {
    const s = atScrimmage(); s.yardLine = 2;
    applyPlay(s, scrim(-1)); expect(s.score).toEqual([0, 2]); expect(s.phase).toBe('kickoff'); expect(s.kickoffSpot).toBe(20); expect(s.possession).toBe(0);
  });
  it('interception returned for TD (pick six)', () => {
    const s = atScrimmage();
    applyPlay(s, scrim(-1, { changeOfPossession: true })); expect(s.score).toEqual([0, 6]);
  });
  it('interception in own end zone is a touchback', () => {
    const s = atScrimmage(); s.yardLine = 70;
    applyPlay(s, scrim(102, { changeOfPossession: true })); expect(s.possession).toBe(1); expect(s.yardLine).toBe(20);
  });
  it('field goal good and missed', () => {
    const s = atScrimmage(); s.yardLine = 70;
    applyPlay(s, { kind: 'fg', endYardLine: 70, changeOfPossession: false, elapsed: 4, kickGood: true }); expect(s.score[0]).toBe(3);
    const t = atScrimmage(); t.yardLine = 60;
    applyPlay(t, { kind: 'fg', endYardLine: 60, changeOfPossession: false, elapsed: 4, kickGood: false }); expect(t.possession).toBe(1); expect(t.yardLine).toBe(47);
  });
  it('kickoff touchback and return', () => {
    const s = newGame(900, 1);
    applyPlay(s, { kind: 'kickoff', endYardLine: 105, changeOfPossession: true, elapsed: 0, touchback: true }); expect(s.possession).toBe(1); expect(s.yardLine).toBe(25);
    const t = newGame(900, 1);
    applyPlay(t, { kind: 'kickoff', endYardLine: 72, changeOfPossession: true, elapsed: 6 }); expect(t.yardLine).toBe(28);
  });
  it('punt fair catch', () => {
    const s = atScrimmage(); s.down = 4;
    applyPlay(s, { kind: 'punt', endYardLine: 68, changeOfPossession: true, elapsed: 5, fairCatch: true }); expect(s.possession).toBe(1); expect(s.yardLine).toBe(32);
  });
  it('defensive penalty half the distance to goal', () => {
    const s = atScrimmage(); s.yardLine = 96; s.toGo = 4;
    applyPlay(s, scrim(96, { incomplete: true, penalty: { name: 'Offside', on: 'def', yards: 5, preSnap: true } })); expect(s.yardLine).toBe(98);
  });
  it('pass interference is a spot foul with automatic first down', () => {
    const s = atScrimmage(); s.down = 3;
    applyPlay(s, scrim(25, { incomplete: true, penalty: { name: 'Pass Interference', on: 'def', yards: 0, spot: 55, autoFirst: true } }));
    expect([s.down, s.yardLine]).toEqual([1, 55]);
  });
  it('quarters, halftime, overtime and game end', () => {
    const s = atScrimmage(); s.clock = 3; s.clockRunning = true;
    applyPlay(s, scrim(30)); expect(s.quarter).toBe(2);
    s.clock = 0; endQuarter(s); expect(s.quarter).toBe(3); expect(s.phase).toBe('kickoff'); expect(s.possession).toBe(1);
    s.quarter = 4; s.score = [10, 10]; endQuarter(s); expect(s.overtime).toBe(true);
    s.phase = 'scrimmage'; s.possession = 0; s.yardLine = 70; applyPlay(s, { kind: 'fg', endYardLine: 70, changeOfPossession: false, elapsed: 4, kickGood: true });
    expect(s.gameOver).toBe(true); expect(s.winner).toBe(0);
  });
  it('timeouts and runoff', () => {
    const s = atScrimmage(); expect(callTimeout(s, 0)).toBe(true); expect(s.timeouts[0]).toBe(2);
    s.timeouts[1] = 0; expect(callTimeout(s, 1)).toBe(false);
    s.clockRunning = true; s.clock = 100; betweenPlayRunoff(s, 30); expect(s.clock).toBe(70);
    expect(downText(s)).toBe('1st & 10');
  });
});
