import * as T from 'three';
import { vec, cos, sin, smoothstep, clamp } from '../sculpt';
import { spot, metersPerUnit } from './space';

// Build the bind stance before posing. The origin is the standing floor,
// +Y is up, +Z is forward. Hair, wheels and heels lifted by the pose
// do not contribute to stature. 5.75 design units are one centimetre.
export const dimensions = {
  head: 138,
  neckToCenter: 126,
  shoulderSpan: 180,
  shoulderToHip: 282,
  hipSpan: 106,
  upperArm: 181,
  forearm: 152,
  thigh: 275,
  shin: 254,
  ankleClearance: 29,
} as const;
const D = dimensions;
export const stature = D.head / 2 + D.neckToCenter + D.shoulderToHip + D.thigh + D.shin + D.ankleClearance;
export const cm = (u: number) => u * metersPerUnit * 100;
export const footContact = 48;
export const rims = [
  [70, 8, 0],
  [77.8, 1.42, 0],
  [69.7, 3.61, 6.41],
  [72.38, 1.32, 7.7],
] as const;

export function twoBone(root: T.Vector3, end: T.Vector3, guide: T.Vector3, a: number, b: number) {
  const dir = end.clone().sub(root);
  const distance = dir.length();
  if (distance > a + b || distance <= Math.abs(a - b)) throw Error('Unreachable joint ' + distance);
  dir.divideScalar(distance);
  const bend = guide.clone().sub(root);
  bend.addScaledVector(dir, -dir.dot(bend)).normalize();
  const projection = (a * a - b * b + distance * distance) / (2 * distance);
  const rise = Math.sqrt(a * a - projection * projection);
  return root.clone().addScaledVector(dir, projection).addScaledVector(bend, rise);
}

function station(root: T.Vector3, direction: T.Vector3, length: number) {
  return root.clone().addScaledVector(direction.normalize(), length);
}
function frame(p: T.Vector3, roll: number, yaw: number, pitch: number) {
  const q = new T.Quaternion().setFromEuler(new T.Euler(pitch, yaw, roll, 'ZXY'));
  const x = vec(1, 0, 0).applyQuaternion(q),
    y = vec(0, 1, 0).applyQuaternion(q),
    z = vec(0, 0, 1).applyQuaternion(q);
  function point(u: number, v = 0, w = 0) {
    return p.clone().addScaledVector(x, u).addScaledVector(y, v).addScaledVector(z, w);
  }
  return { p, x, y, z, q, point };
}

function buildBody(standing: boolean) {
  const bend = Number(!standing);
  const origin = vec(-11 * bend, D.ankleClearance + D.shin + D.thigh, -48 * bend);
  const pelvis = frame(origin, -0.134 * bend, 0.072 * bend, -0.05 * bend);
  // Integrate a unit tangent along the lumbar and thoracic spine. Turning
  // a section never changes the arc length from the hips to the shoulders.
  const line = [origin];
  for (let h = 0; h < D.shoulderToHip; h++) {
    const k = (h + 0.5) / D.shoulderToHip;
    const side = bend * (-0.125 + 0.204 * smoothstep(k, 0.46, 0.98));
    const lean = bend * (0.028 + 0.422 * smoothstep(k, 0.13, 0.92));
    line.push(line[h].clone().add(vec(side, Math.sqrt(1 - side * side - lean * lean), lean)));
  }
  function section(h: number) {
    const k = clamp(D.shoulderToHip + h, 0, D.shoulderToHip),
      i = Math.floor(k);
    const p = line[i].clone();
    if (i < D.shoulderToHip) p.lerp(line[i + 1], k - i);
    const roll = bend * (-0.135 - 0.196 * smoothstep(h, -162, -4));
    const yaw = bend * (0.072 + 0.366 * smoothstep(h, -248, -25));
    const pitch = bend * (-0.05 + 0.283 * smoothstep(h, -209, -6));
    const f = frame(p, roll, yaw, pitch);
    if (h > 0) p.addScaledVector(f.y, h);
    return f;
  }
  const shoulders = section(0),
    belt = section(-191);
  const head = station(shoulders.p, vec(0.301 * bend, 0.948, 0.222 * bend), D.neckToCenter);
  const poleDirection = vec(0.667, -1, 0.468).normalize();
  const hold = spot(731, 721, -143);
  const side = vec()
    .crossVectors(poleDirection, vec(0, 0, 1))
    .normalize();
  const gripFrame = new T.Matrix4()
    .makeBasis(side, poleDirection, vec().crossVectors(side, poleDirection))
    .multiply(new T.Matrix4().makeRotationY(1.91))
    .setPosition(hold);
  const arms = [-1, 1].map((s) => {
    const shoulder = shoulders.point((s * D.shoulderSpan) / 2);
    if (standing) {
      const elbow = station(shoulder, vec(s * 0.32, -0.96, -0.072), D.upperArm);
      const wrist = station(elbow, vec(s * 0.326, -0.96, 0.092), D.forearm);
      return { shoulder, elbow, wrist };
    }
    const wrist = s < 0 ? spot(250, 537, 278) : vec(-0.74, -31.49, -24.7).applyMatrix4(gripFrame);
    const guide = s < 0 ? spot(352, 469, 152) : spot(654, 570, -200);
    const elbow = twoBone(shoulder, wrist, guide, D.upperArm, D.forearm);
    return { shoulder, elbow, wrist };
  });
  const legs = [-1, 1].map((s) => {
    const hip = pelvis.point((s * D.hipSpan) / 2);
    if (standing) {
      const knee = hip.clone().add(vec(0, -D.thigh, 0));
      const ankle = knee.clone().add(vec(0, -D.shin, 0));
      return { hip, knee, ankle, rotation: new T.Euler(0.02446, 0.052 * s, 0, 'YXZ') };
    }
    // Both limbs use a sagittal hinge. Flexion and extension take place
    // in one plane. The feet can turn out a few degrees at the ankle.
    const raised = s < 0;
    const yaw = raised ? -0.448 : 0.394,
      tilt = raised ? -0.207 : 0.104;
    const plane = new T.Euler(0, yaw, tilt, 'ZYX');
    const axis = (pitch: number) => vec(0, -cos(pitch), sin(pitch)).applyEuler(plane);
    const knee = station(hip, axis(raised ? 1.887 : -0.143), D.thigh);
    const ankle = station(knee, axis(raised ? -0.122 : -0.304), D.shin);
    const rotation = new T.Euler(
      raised ? 0.371 : 0.453,
      yaw + (raised ? -0.154 : 0.187),
      tilt + (raised ? 0.041 : 0.069),
      'ZYX',
    );
    return { hip, knee, ankle, rotation };
  });
  return { standing, head, section, shoulders, belt, pelvis, arms, legs, hold, poleDirection, gripFrame };
}

export type Body = ReturnType<typeof buildBody>;
export const neutral = buildBody(true);
export const flight = buildBody(false);
export const { arms, legs } = flight;
