import { Vector3 } from 'three';
import { Ball, solveLaunch, simulateFlight } from '../src/sim/ball';
import { BALL } from '../src/sim/constants';
const calm = { x: 0, z: 0 };
describe('football physics', () => {
  it('falls under gravity and comes to rest after bouncing', () => {
    const b = new Ball(); b.launch(new Vector3(0, 2, 0), new Vector3(0, 0, 10), { quality: 1 });
    let touched = false; for (let i = 0; i < 60 * 8; i++) touched = b.step(1 / 60, calm) || touched;
    expect(touched).toBe(true); expect(b.pos.y).toBeLessThan(0.2); expect(b.vel.length()).toBeLessThan(1.5);
  });
  it('drag shortens the flight vs vacuum', () => {
    const v = new Vector3(0, 12, 25);
    const withDrag = simulateFlight(new Vector3(0, 2, 0), v, calm, BALL.dragSpiral, () => false);
    const vacuum = simulateFlight(new Vector3(0, 2, 0), v, calm, 0, () => false);
    expect(withDrag.p.z).toBeLessThan(vacuum.p.z - 1);
  });
  it('a wobbling pass travels less far than a tight spiral', () => {
    const run = (q: number) => { const b = new Ball(); b.launch(new Vector3(0, 2, 0), new Vector3(0, 10, 26), { quality: q }); for (let i = 0; i < 600 && b.pos.y > 0.13; i++) b.step(1 / 120, calm); return b.pos.z; };
    expect(run(0.2)).toBeLessThan(run(1));
  });
  it('wind pushes the ball downwind', () => {
    const run = (w: number) => { const b = new Ball(); b.launch(new Vector3(0, 2, 0), new Vector3(0, 12, 22), { quality: 1 }); for (let i = 0; i < 400 && b.pos.y > 0.13; i++) b.step(1 / 120, { x: w, z: 0 }); return b.pos.x; };
    expect(run(8)).toBeGreaterThan(0.3); expect(run(-8)).toBeLessThan(-0.3);
  });
  it('launch solver hits a moving target point within 0.3 yd including drag and wind', () => {
    const from = new Vector3(0, 2, 0), target = new Vector3(8, 1.4, 30); const wind = { x: -4, z: 3 };
    const v = solveLaunch(from, target, 1.6, wind, BALL.dragSpiral);
    const r = simulateFlight(from, v, wind, BALL.dragSpiral, (_p, _v, t) => t >= 1.6);
    expect(r.p.distanceTo(target)).toBeLessThan(0.3);
  });
  it('trajectory prediction matches actual integration', () => {
    const b = new Ball(); b.launch(new Vector3(0, 2, 0), new Vector3(3, 9, 20), { quality: 0.8 });
    const path = b.predictPath({ x: 2, z: 0 }, 3, 1 / 60);
    for (let i = 0; i < 60; i++) b.step(1 / 60, { x: 2, z: 0 });
    expect(b.pos.distanceTo(path[60].p)).toBeLessThan(0.05);
  });
});
