import * as T from 'three';
import { type Parent, type Point, group, mesh, oval, vec, paint, bell } from './sculpt';
import { complexionMaterial } from './finish';

import { volume } from './volume';
const nail = complexionMaterial(paint('指甲', 0xf5ad90, 0.47));
const dermis = complexionMaterial(paint('掌心', 0xffffff));
dermis.vertexColors = true;

// Sculpt the palm, thenar eminence, knuckles and phalanges into a single skin.
// A narrow smooth union preserves the crease where two fingertips touch.
function handSkin(origin: Point, size: Point) {
  const base = new T.Color(0xeaa27a),
    flush = new T.Color(0xe37c62);
  return volume(origin, size, 0.006, (_, py, pz) =>
    base
      .clone()
      .lerp(
        flush,
        0.41 * bell(py - 0.33, 0.065) + 0.61 * bell(py - 0.515, 0.072) + 0.33 * bell(pz - 0.134, 0.029),
      ),
  );
}

export function swordFingers(parent: Parent, wrist: Point) {
  const hand = group(parent, '剑诀', wrist);
  hand.rotation.set(0.33, -0.091, 0.546, 'ZXY');
  const { stroke, surface } = handSkin([-0.23, -0.179, -0.164], [0.51, 0.81, 0.438]);
  stroke(0.03, [0, -0.037, 0, 0.091], [0.002, 0.058, 0.006, 0.091]);
  for (let i = 0; i < 4; i++) {
    const x = 0.094 - 0.066 * i;
    stroke(0.046, [x * 0.413, 0.056, 0, 0.063], [x * 0.86, 0.156, 0, 0.063], [x, 0.224, 0.003, 0.052]);
  }
  // Index and middle fingers on the thumb side of the right palm.
  for (let i = 0; i < 2; i++) {
    const x = 0.091 - 0.078 * i,
      h = 0.52 + i * 0.032;
    stroke(
      0.006,
      [x, 0.198, 0, 0.042],
      [x - 0.007, 0.273, 0.008, 0.037],
      [x - 0.018, 0.362, 0.017, 0.034],
      [x - 0.02, 0.382, 0.017, 0.033],
      [x - 0.027, h - 0.072, 0.019, 0.0295],
      [x - 0.029, h - 0.054, 0.017, 0.029],
      [x - 0.029, h - 0.019, 0.01, 0.026],
    );
    oval(hand, nail, [x - 0.029, h - 0.03, -0.014], [0.02, 0.027, 0.006], 16).rotation.x = -0.17;
  }
  for (let i = 0; i < 2; i++) {
    const x = -0.056 - 0.064 * i,
      h = 0.297 - 0.026 * i;
    stroke(
      0.011,
      [x, 0.194, -0.004, 0.042],
      [x, h, 0.032, 0.038],
      [x + 0.002, h - 0.006, 0.091, 0.036],
      [x + 0.004, h - 0.05, 0.123, 0.033],
      [x + 0.016, h - 0.114, 0.103, 0.03],
    );
  }
  stroke(0.024, [0.056, 0.059, 0.018, 0.061], [0.099, 0.112, 0.059, 0.064], [0.085, 0.144, 0.105, 0.052]);
  stroke(
    0.01,
    [0.092, 0.139, 0.097, 0.046],
    [0.048, 0.184, 0.154, 0.04],
    [-0.015, 0.21, 0.168, 0.038],
    [-0.061, 0.214, 0.161, 0.032],
  );
  mesh(hand, dermis, surface());
  oval(hand, nail, [-0.047, 0.216, 0.192], [0.031, 0.021, 0.008], 20).rotation.y = -0.14;
}

export function fist(parent: Parent, grip: Point, spearAxis: T.Vector3) {
  const hand = group(parent, '握枪', grip);
  hand.quaternion.setFromUnitVectors(vec(0, 1, 0), spearAxis);
  const { stroke, surface } = handSkin([-0.302, -0.253, -0.224], [0.548, 0.548, 0.489]);
  stroke(0.023, [-0.114, -0.014, -0.043, 0.093], [-0.117, -0.067, -0.071, 0.087]);
  for (let i = 0; i < 4; i++) {
    const y = 0.124 - 0.08 * i,
      r = 0.117 - 0.006 * i,
      w = 0.041 - 0.0012 * i;
    stroke(
      0.026,
      [-0.126, y * 0.599, -0.058, 0.061],
      [-0.059, y * 0.856, -0.113, 0.063],
      [0.044, y, -0.106, 0.052],
    );
    stroke(
      0.009,
      [0.045, y, -0.104, w + 0.007],
      [r, y, -0.05, w + 0.004],
      [r + 0.003, y, 0.013, w],
      [r * 0.633, y - 0.004, 0.086, w],
      [0.024, y - 0.008, 0.109, w],
      [-0.019, y - 0.007, 0.1, w - 0.002],
      [-0.057, y - 0.01, 0.076, w - 0.004],
    );
  }
  stroke(0.02, [-0.122, -0.071, -0.042, 0.079], [-0.139, -0.02, 0.016, 0.066], [-0.136, 0.052, 0.068, 0.061]);
  stroke(
    0.007,
    [-0.132, 0.046, 0.064, 0.057],
    [-0.094, 0.118, 0.119, 0.047],
    [-0.031, 0.142, 0.145, 0.041],
    [0.021, 0.123, 0.155, 0.038],
    [0.043, 0.094, 0.152, 0.032],
  );
  mesh(hand, dermis, surface());
  oval(hand, nail, [0.029, 0.114, 0.187], [0.032, 0.023, 0.008], 20).rotation.z = -0.853;
}
