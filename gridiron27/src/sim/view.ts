/** Flat per-player animation/pose state. Written by the sim each tick, read by the renderer and stored by replay. */
export const V = {
  x: 0, y: 1, z: 2, yaw: 3, speed: 4, phase: 5, mode: 6, modeT: 7, lean: 8, crouch: 9,
  hLx: 10, hLy: 11, hLz: 12, hLw: 13, hRx: 14, hRy: 15, hRz: 16, hRw: 17,
  lookX: 18, lookY: 19, lookZ: 20, lookW: 21, fallYaw: 22, carry: 23, twist: 24, act: 25, vx: 26, vz: 27,
} as const;
export const STRIDE = 28;
export const BALL_STRIDE = 8; // x y z qx qy qz qw state
export const enum M {
  STANCE = 0, RUN = 1, BACKPEDAL = 2, BLOCK = 3, THROW = 4, CATCH = 5, CARRY = 6, TACKLE = 7, FALL = 8, DOWN = 9,
  JUMP = 10, DIVE = 11, CELEBRATE = 12, KICK = 13, HOLD = 14, SHUFFLE = 15, JUKE = 16, SPIN = 17, TRUCK = 18, STIFF = 19,
  GETUP = 20, IDLE = 21, HANDOFF = 22, QBSTANCE = 23, SNAP = 24, PUNT = 25,
}
export const MODE_NAMES = ['STANCE','RUN','BACKPEDAL','BLOCK','THROW','CATCH','CARRY','TACKLE','FALL','DOWN','JUMP','DIVE','CELEBRATE','KICK','HOLD','SHUFFLE','JUKE','SPIN','TRUCK','STIFF','GETUP','IDLE','HANDOFF','QBSTANCE','SNAP','PUNT'];
