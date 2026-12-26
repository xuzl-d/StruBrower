import * as T from 'three';
import {
  type Animator,
  type Parent,
  type Point,
  group,
  strand,
  mesh,
  loft,
  oval,
  ring,
  sample,
  grid,
  vec,
  tuple,
  PI,
  TAU,
  bake,
  paint,
  band,
} from '../sculpt';
import { brass, lightGold, copper, steel, onyx, burgundy } from './materials';
import { footContact, rims } from './anatomy';
import { hold, poleDirection } from './form';

const hot = paint('淬火刃', 0xffae39, 0.462, 0.64);
hot.emissive.setHex(0xff6809).multiplyScalar(2.68);
const edge = paint('流火金', 0xe76418, 0.319, 0.72);
edge.emissive.setHex(0xff4203).multiplyScalar(1.19);

// Four bevels around a central ridge. The same frame defines the grip,
// shaft, butt ornament and the incandescent point in the opposite direction.
export function weapon(parent: Parent) {
  const g = group(parent, '火尖枪', tuple(hold));
  const side = vec()
    .crossVectors(poleDirection, vec(0, 0, 1))
    .normalize();
  g.quaternion.setFromRotationMatrix(
    new T.Matrix4().makeBasis(side, poleDirection, vec().crossVectors(side, poleDirection)),
  );
  mesh(g, brass, new T.CylinderGeometry(7.68, 7.36, 1082, 28), [0, -54, 0]);
  for (const y of [-563, -451, -327, -175, -72, 71, 224, 342, 415, 449]) {
    band(g, copper, y, 8.45, 18, 1.45);
    for (const s of [-1, 1]) band(g, lightGold, y + s * 7.41, 8.9, 2.86, 1.2);
    band(g, brass, y, 8.63, 3.05, 1.33);
  }
  for (let j = 0; j < 25; j++) {
    const tie = ring(g, j % 6 === 0 ? brass : burgundy, [0, -51 + 4.21 * j, 0], 7.4, 1.46, true, 18);
    tie.rotation.z = -0.228;
  }
  loft(
    g,
    copper,
    [
      [-618, 2],
      [-602, 15],
      [-595, 13],
      [-589, 10],
      [-580, 8],
    ],
    32,
    18,
  );
  ring(g, lightGold, [0, -591, 0], 11, 2.4, true, 30);
  for (const s of [-1, 1]) {
    strand(
      g,
      brass,
      [
        [s * 2, -598, 0],
        [s * 18, -610, 0],
        [s * 23, -622, 0],
        [s * 14, -639, 1],
        [s * 16, -652, 3],
      ],
      [8, 6, 4, 3, 0.08],
      1.1,
    );
    strand(
      g,
      lightGold,
      [
        [0, -598, s * 10],
        [s * 9, -615, s * 12],
        [0, -637, s * 5],
        [-s * 5, -649, 0],
      ],
      [3, 3, 2, 0.07],
    );
  }
  strand(
    g,
    lightGold,
    [
      [0, -595, 0],
      [4, -621, 1],
      [-7, -641, 1],
      [-6, -662, 0],
      [4, -674, 0],
    ],
    [12, 8, 7, 4, 0.15],
    0.91,
  );
  loft(
    g,
    onyx,
    [
      [439, 8],
      [451, 11],
      [473, 13],
      [481, 19],
      [497, 21],
      [514, 8],
    ],
    36,
    28,
  );
  for (const y of [451, 459, 478, 485]) ring(g, lightGold, [0, y, 0], y < 472 ? 11 : 18, 2.63, true, 32);
  for (let i = 0; i < 8; i++) {
    const petal = group(g, '护刃');
    petal.rotation.y = (i * PI) / 4;
    strand(
      petal,
      i % 2 ? brass : copper,
      [
        [0, 452, 10],
        [0, 478, 18],
        [0, 495, 23],
        [0, 517, 12],
        [0, 539, 6],
      ],
      [3, 7, 8, 5, 0.01],
      0.48,
    );
  }
  for (const s of [-1, 1]) {
    for (const z of [-1, 1]) {
      function point(u: number, v: number) {
        const w = sample([8, 23, 30, 29, 23, 17, 12, 6, 0.16], v);
        const d = sample([17, 19, 13, 10, 9, 7, 4, 2, 0.05], v);
        return vec(s * u * w, 493 + 216 * v, z * d * (1 - 0.978 * u));
      }
      for (const [a, b, mat] of [
        [0, 0.101, hot],
        [0.101, 0.24, lightGold],
        [0.24, 0.82, steel],
        [0.82, 0.93, brass],
        [0.93, 1, hot],
      ] as const) {
        mesh(
          g,
          mat,
          grid(3, 38, (u, v) => point(a + (b - a) * u, v), undefined, s * z < 0),
        );
      }
      const path: Point[] = [
        [s * 4, 477, z * 17],
        [s * 20, 505, z * 11],
        [s * 42, 535, z * 2],
        [s * 38, 562, z * 5],
        [s * 34, 588, z * 4],
        [s * 45, 610, 0],
      ];
      strand(g, brass, path, [7, 9, 6, 3.4, 4, 0.08], 0.685);
      strand(
        g,
        edge,
        path.map(([a, b, c]) => [a, b, c + z * 3.5]),
        [1, 2.2, 2.4, 1.4, 1, 0.02],
        0.58,
      );
      strand(
        g,
        copper,
        [
          [0, 495, z * 18],
          [s * 11, 524, z * 16],
          [s * 18, 546, z * 10],
          [s * 12, 572, z * 9],
          [s * 5, 613, z * 6],
        ],
        [5, 6, 4, 2, 0.13],
        0.61,
      );
    }
    oval(g, lightGold, [0, 496, 19 * s], [14.2, 25.1, 5]);
    oval(g, onyx, [0, 497, 22 * s], [10.2, 21, 5]);
    oval(g, hot, [0, 501, 27 * s], [4, 13.81, 2.69]);
  }
  bake(g);
  return g;
}
function spokes(parent: Parent) {
  const g = group(parent, '金轮');
  ring(g, copper, [0, 0, 0], 70, 8, false, 96);
  ring(g, edge, [0, 0, 0], 77.8, 1.42, false, 96);
  ring(g, brass, [0, 0, 0], 15.1, 5.48, false, 42);
  for (const s of [-1, 1]) {
    ring(g, brass, [0, 0, 6.41 * s], 69.7, 3.61, false, 88);
    ring(g, lightGold, [0, 0, 7.7 * s], 72.38, 1.32, false, 88);
    ring(g, brass, [0, 0, 4.6 * s], 62.3, 1.5, false, 88);
    ring(g, onyx, [0, 0, 5.26 * s], 11.6, 4, false, 42);
    oval(g, copper, [0, 0, 9 * s], [12.5, 12.5, 7.2], 22);
    ring(g, lightGold, [0, 0, 14 * s], 8.8, 1.81, false, 36);
    oval(g, brass, [0, 0, 16.1 * s], [6.4, 6.4, 4], 16);
  }
  for (let i = 0; i < 8; i++) {
    const sp = group(g, '轮辐');
    sp.rotation.z = (TAU * i) / 8;
    const guide: Point[] = [
      [1, 12, 0],
      [4, 23, 0],
      [6, 42, 0],
      [-2, 62, 0],
      [-5, 70, 0],
    ];
    strand(sp, i % 2 ? brass : copper, guide, [7, 8, 4.63, 3, 6], 0.74, [0, 0, 1], 22, 10);
    for (const s of [-1, 1]) {
      strand(
        sp,
        lightGold,
        [
          [1, 12, s * 6],
          [5, 24, s * 6],
          [7, 42, s * 3.16],
          [-2, 62, s * 2.25],
        ],
        [1, 2.09, 1.2, 0.4],
        1,
        [0, 0, 1],
        16,
        6,
      );
      oval(sp, lightGold, [0, 68.9, 8 * s], [2.5, 3.6, 2], 12);
    }
    const ornament = ring(sp, brass, [0, 59, 0], 5.46, 1.68, false, 14);
    ornament.scale.set(0.76, 1.48, 1.42);
  }
  bake(g);
  return g;
}
export function windWheels(parent: Parent, feet: T.Group[], actions: Animator[]) {
  return feet.map((foot, i) => {
    const g = group(parent, i ? '风火轮 · 右' : '风火轮 · 左');
    // Lower the axle to the first contact of the complete rim profile
    // against the measured sole, including both gilded eccentric rails.
    const sole = foot.getObjectByName('足部') as T.Mesh;
    foot.updateWorldMatrix(true, true);
    const p = vec(),
      toFoot = foot.matrixWorld.clone().invert().multiply(sole.matrixWorld);
    const xyz = sole.geometry.attributes.position;
    let level = Infinity;
    for (let j = 0; j < xyz.count; j++) {
      p.fromBufferAttribute(xyz, j).applyMatrix4(toFoot);
      if (p.y > 0) continue;
      for (const [radius, width, offset] of rims) {
        const d = Math.abs(p.x) - offset;
        if (Math.abs(d) >= width) continue;
        const r = radius + Math.sqrt(width * width - d * d);
        const x = p.z - footContact;
        if (Math.abs(x) >= r) continue;
        level = Math.min(level, p.y - Math.sqrt(r * r - x * x));
      }
    }
    if (!Number.isFinite(level)) throw Error('No support found for wheel');
    g.position.copy(vec(0, level, footContact).applyQuaternion(foot.quaternion)).add(foot.position);
    g.quaternion
      .copy(foot.quaternion)
      .multiply(new T.Quaternion().setFromAxisAngle(vec(0, 1, 0), i ? -PI / 2 : PI / 2));
    const wheel = spokes(g);
    actions.push((t) => {
      wheel.rotation.z = t * (i ? -1.865 : 2.065) + 0.671 * i;
    });
    return g;
  });
}
