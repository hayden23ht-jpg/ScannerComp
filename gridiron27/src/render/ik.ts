import { Object3D, Vector3, Quaternion, Matrix4 } from 'three';
const _A = new Vector3(), _d = new Vector3(), _pole = new Vector3(), _elbow = new Vector3(), _x = new Vector3(), _y = new Vector3(), _z = new Vector3();
const _m = new Matrix4(), _q = new Quaternion(), _pq = new Quaternion(), _cur = new Quaternion();
/** Orient `bone` so its local -Y axis points along `dir` (world) with local +Z toward `hint`, blended by weight. */
export function aimBone(bone: Object3D, dir: Vector3, hint: Vector3, weight = 1) {
  _y.copy(dir).normalize().negate();
  _z.copy(hint).addScaledVector(_y, -hint.dot(_y));
  if (_z.lengthSq() < 1e-8) _z.set(0, 0, 1).addScaledVector(_y, -_y.z);
  _z.normalize(); _x.crossVectors(_y, _z).normalize(); _z.crossVectors(_x, _y);
  _m.makeBasis(_x, _y, _z); _q.setFromRotationMatrix(_m);
  bone.parent!.getWorldQuaternion(_pq); _pq.invert();
  _q.premultiply(_pq);
  if (weight >= 1) bone.quaternion.copy(_q); else { _cur.copy(bone.quaternion); bone.quaternion.copy(_cur.slerp(_q, weight)); }
  bone.updateMatrixWorld(true);
}
/**
 * Analytic two-bone IK (shoulder-elbow-wrist / hip-knee-ankle). `pole` is a world-space point the
 * middle joint bends toward. Bones' local -Y axis runs along the limb.
 */
export function solveTwoBone(upper: Object3D, lower: Object3D, lenA: number, lenB: number, target: Vector3, pole: Vector3, weight = 1) {
  if (weight <= 0.001) return;
  upper.updateWorldMatrix(true, false);
  upper.getWorldPosition(_A);
  _d.subVectors(target, _A);
  const dist = Math.min(Math.max(_d.length(), 0.02), lenA + lenB - 0.002);
  _d.normalize();
  const cosA = Math.min(1, Math.max(-1, (lenA * lenA + dist * dist - lenB * lenB) / (2 * lenA * dist)));
  const sinA = Math.sqrt(1 - cosA * cosA);
  _pole.subVectors(pole, _A); _pole.addScaledVector(_d, -_pole.dot(_d));
  if (_pole.lengthSq() < 1e-8) _pole.set(0, 0, 1);
  _pole.normalize();
  _elbow.copy(_A).addScaledVector(_d, cosA * lenA).addScaledVector(_pole, sinA * lenA);
  const hint = _pole.clone();
  aimBone(upper, _elbow.clone().sub(_A), hint, weight);
  lower.updateWorldMatrix(true, false);
  lower.getWorldPosition(_elbow);
  aimBone(lower, _d.subVectors(target, _elbow), hint, weight);
}
