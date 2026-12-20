/** All gameplay distances are in YARDS, times in seconds. */
export const FIELD = {
  halfWidth: 160 / 6, // 26.667 yd (53 1/3 yd wide)
  goal: 50, // goal lines at z = +-50
  endLine: 60, // end lines at z = +-60
  hash: 3.083, // NFL hash marks 70'9" from each sideline
  uprightHalf: 3.083, // 18'6" between uprights
  crossbar: 3.333, // 10 ft
  uprightTop: 3.333 + 11.67, // 35ft above crossbar
};
export const GRAVITY = 10.73; // 9.81 m/s^2 in yd/s^2
export const SIM_DT = 1 / 60;
export const BALL = {
  mass: 0.42, // kg
  // drag acceleration coefficient k so that a = -k |v_rel| v_rel (yd^-1). Spiral nose-first ~Cd 0.08.
  dragSpiral: 0.0019,
  dragWobble: 0.0042,
  dragTumble: 0.0065,
  restitution: 0.38,
  groundFriction: 0.55,
  carryHeight: 1.15,
};
