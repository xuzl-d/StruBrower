import { fist, swordFingers } from './hands';
import {
  type Parent,
  type Point,
  group,
  axis,
  oval,
  ring,
  strand,
  loft,
  band,
  bake,
  sin,
  cos,
  PI,
  TAU,
  vec,
  tuple,
  m,
  bell,
} from './sculpt';

export const grip: Point = [1.572, 3.338, 0.578];
export const spearAxis = vec(0.713, 0.469, 0.528).normalize();

function bracer(parent: Parent, elbow: Point, wrist: Point) {
  const { g, len } = axis(parent, '护臂', elbow, wrist);
  const cuff = group(g, '护腕', [0, len - 0.054, 0]);
  loft(cuff, m.blue, [
    [-0.344, 0.161],
    [-0.304, 0.176],
    [-0.189, 0.152],
    [-0.085, 0.143],
    [0.011, 0.142],
    [0.013, 0.117],
  ]);
  for (const [y, r] of [
    [-0.322, 0.179],
    [-0.281, 0.173],
    [-0.042, 0.153],
    [0.006, 0.155],
  ]) {
    band(cuff, m.gold, y, r, 0.034);
    ring(cuff, m.edge, [0, y + 0.01, 0], r, 0.008, true, 32);
  }
  for (let i = 0; i < 6; i++) {
    const a = (i * PI) / 3,
      tile = group(cuff, '鱼鳞纹');
    tile.rotation.y = a;
    for (const s of [-1, 1]) {
      strand(
        tile,
        m.gold,
        [
          [s * 0.079, -0.267, 0.139],
          [s * 0.053, -0.209, 0.154],
          [0, -0.147, 0.156],
          [0, -0.08, 0.151],
        ],
        [0.009, 0.014, 0.019, 0],
        0.65,
        [0, 0, 1],
        12,
        7,
      );
    }
    oval(tile, m.ruby, [0, -0.22, 0.159], [0.029, 0.039, 0.018], 12);
  }
}
function upperArm(parent: Parent, shoulder: Point, elbow: Point, wrist: Point) {
  const { g } = axis(parent, '臂膀', shoulder, elbow);
  const toElbow = (v: number): Point => tuple(vec(...shoulder).lerp(vec(...elbow), v));
  const toWrist = (v: number): Point => tuple(vec(...elbow).lerp(vec(...wrist), v));
  const outward = vec(...elbow)
    .sub(vec(...shoulder))
    .cross(vec(...wrist).sub(vec(...elbow)))
    .normalize();
  strand(
    parent,
    m.skin,
    [
      shoulder,
      toElbow(0.246),
      toElbow(0.473),
      toElbow(0.677),
      toElbow(0.873),
      elbow,
      toWrist(0.149),
      toWrist(0.32),
      toWrist(0.581),
      toWrist(0.828),
      wrist,
      toWrist(1.084),
    ],
    [0.182, 0.196, 0.177, 0.176, 0.142, 0.143, 0.154, 0.158, 0.135, 0.116, 0.105, 0.079],
    1,
    tuple(outward),
    64,
    32,
  );
  // Layered sleeve and a narrow gold armlet.
  loft(
    g,
    m.red,
    [
      [-0.169, 0.159],
      [-0.094, 0.212],
      [0.024, 0.232],
      [0.139, 0.231],
      [0.219, 0.219],
      [0.231, 0.185],
    ],
    52,
    28,
    (p, a, v) => {
      p.y += 0.017 * sin(4 * a + v);
      p.z += 0.011 * cos(9 * a + 0.8 * v);
    },
  );
  ring(g, m.gold, [0, 0.201, 0], 0.224, 0.021, true);
  ring(g, m.edge, [0, 0.156, 0], 0.237, 0.009, true);
  band(g, m.gold, 0.314, 0.19, 0.066);
  ring(g, m.edge, [0, 0.31, 0], 0.193, 0.009, true);
}

export function arms(parent: Parent) {
  // Give each shoulder its own pivot. Both the grip and the entire spear
  // inherit the same transform, including during the anticipation of a laugh.
  function shoulder(name: string, at: Point) {
    const joint = group(parent, name, at);
    const limb = group(joint, '护臂与手势', tuple(joint.position.clone().negate()));
    return { joint, limb };
  }
  const front: Point = [-0.304, 3.556, 0.193],
    back: Point = [0.56, 3.489, 0.201];
  const sign = shoulder('剑诀', front),
    weapon = shoulder('持枪', back);
  const elbowL: Point = [-0.974, 3.249, 0.531],
    wristL: Point = [-1.463, 3.524, 1.012];
  const elbowR: Point = [1.154, 3.487, 0.057],
    wristR: Point = [1.442, 3.356, 0.484];
  upperArm(sign.limb, front, elbowL, wristL);
  upperArm(weapon.limb, back, elbowR, wristR);
  bracer(sign.limb, elbowL, wristL);
  bracer(weapon.limb, elbowR, wristR);
  swordFingers(sign.limb, wristL);
  fist(weapon.limb, grip, spearAxis);
  bake(sign.limb);
  bake(weapon.limb);
  function gesture(phase: number, wink: number, laugh: number, rise: number) {
    const wave = sin(1.97 * phase);
    sign.joint.rotation.set(
      0.032 * wave - 0.058 * wink,
      0.056 * sin(1.413 * phase) + 0.125 * wink,
      0.043 * sin(1.677 * phase) - 0.119 * wink + 0.057 * laugh,
    );
    weapon.joint.rotation.set(
      -0.034 * wave + 0.021 * laugh,
      0.021 * sin(1.486 * phase) - 0.036 * wink,
      -0.033 * sin(1.42 * phase) - 0.056 * wink + 0.052 * laugh + 0.576 * rise,
    );
  }
  return { gripParent: weapon.limb, gesture };
}

// The wheel axle is derived from the sole in local foot space so it stays
// directly under the foot, including the lifted and banked leading leg.
export const stances: { hip: Point; knee: Point; ankle: Point; bank: number; turn: number }[] = [
  {
    hip: [-0.219, 2.54, -0.096],
    knee: [-0.606, 1.557, -0.09],
    ankle: [-1.438, 0.883, -0.687],
    bank: 0.39,
    turn: -0.733,
  },
  {
    hip: [0.212, 2.52, 0.066],
    knee: [1.021, 2.214, 0.805],
    ankle: [0.917, 1.236, 0.395],
    bank: -0.164,
    turn: 1.03,
  },
];

function boot(parent: Parent, s: number) {
  // Curled cloud toe with separate welt and sole.
  loft(
    parent,
    m.dark,
    [
      [-0.244, 0.122, 0.271, 0.087],
      [-0.231, 0.164, 0.32, 0.106],
      [-0.186, 0.184, 0.342, 0.117],
      [-0.112, 0.183, 0.346, 0.12],
      [-0.035, 0.168, 0.293, 0.092],
      [0.033, 0.149, 0.211, 0.031],
      [0.124, 0.14, 0.161, 0.005],
      [0.159, 0.133, 0.153],
    ],
    52,
    38,
    (p, _, v) => {
      p.y += 0.125 * (p.z + 0.108) ** 3 * 5 * (1 - v * 0.36);
    },
  );
  for (const y of [-0.204, -0.171]) {
    const p = Array.from({ length: 33 }, (_, i): Point => {
      const a = (i * TAU) / 32,
        z = 0.114 + 0.346 * cos(a);
      return [0.184 * sin(a), y + 0.569 * (z + 0.108) ** 3, z];
    });
    strand(parent, y < -0.19 ? m.bronze : m.edge, p, 0.014, 1, [0, 1, 0], 38, 8);
  }
  strand(
    parent,
    m.red,
    [
      [0, 0.017, 0.11],
      [0, 0.005, 0.251],
      [0, 0.009, 0.386],
      [0, 0.074, 0.459],
      [0, 0.148, 0.471],
    ],
    [0.117, 0.145, 0.099, 0.054, 0.001],
    0.428,
    [0, 1, -1],
  );
  for (const side of [-1, 1]) {
    const p: Point[] = [
      [side * 0.138, 0.014, -0.002],
      [side * 0.15, -0.026, 0.17],
      [side * 0.111, -0.004, 0.33],
      [side * 0.05, 0.062, 0.445],
      [0, 0.143, 0.47],
    ];
    strand(parent, m.gold, p, [0.017, 0.023, 0.019, 0.014, 0], 1, [1, 0, 0]);
    strand(
      parent,
      m.edge,
      [
        [side * 0.18, -0.108, 0.061],
        [side * 0.173, -0.074, 0.194],
        [side * 0.146, -0.08, 0.297],
        [side * 0.133, -0.039, 0.317],
        [side * 0.146, -0.026, 0.261],
      ],
      [0.002, 0.014, 0.018, 0.009, 0],
      1,
      [1, 0, 0],
    );
  }
  oval(parent, m.gold, [s * 0.013, 0.042, 0.211], [0.038, 0.029, 0.056], 16);
}

export function legs(parent: Parent) {
  const g = group(parent, '云裤与战靴');
  const axles = stances.map(({ hip, knee, ankle, bank, turn }, i) => {
    const s = i * 2 - 1;
    const { g: thigh, len: l } = axis(g, '绉绸', hip, knee);
    loft(
      thigh,
      m.ivory,
      [
        [-0.21, 0.191],
        [0, 0.285, 0.312],
        [0.22 * l, 0.313, 0.334],
        [0.45 * l, 0.29, 0.312],
        [0.61 * l, 0.304, 0.32],
        [0.83 * l, 0.271, 0.278],
        [l, 0.235],
        [l + 0.169, 0.164],
        [l + 0.224, 0.01],
      ],
      76,
      48,
      (p, a, v) => {
        const r =
          0.02 * (0.74 * sin(a * 7 + v * 3) + 0.38 * sin(a * 13 - v * 4)) * bell(v - 0.42, 0.259) +
          0.013 * sin(v * 30 + 2 * sin(a)) * bell(v - 0.567, 0.14);
        p.x += r * sin(a);
        p.z += r * cos(a);
      },
    );
    const { g: shank, len: d } = axis(g, '绑腿', ankle, knee);
    loft(
      shank,
      m.ivory,
      [
        [d * 0.36, 0.144],
        [d * 0.515, 0.178],
        [d * 0.56, 0.22],
        [d * 0.622, 0.257],
        [d * 0.703, 0.244],
        [d * 0.767, 0.241],
        [d * 0.873, 0.216],
        [d, 0.226],
        [d + 0.161, 0.092],
      ],
      64,
      42,
      (p, a, v) => {
        const r =
          (0.013 * sin(8 * a + v * 4) + 0.014 * cos(23 * v + 1.57 * sin(a * 2))) * bell(v - 0.41, 0.288);
        p.x += r * sin(a);
        p.z += r * cos(a);
      },
    );
    loft(shank, m.blue, [
      [-0.087, 0.125],
      [0, 0.162],
      [0.16 * d, 0.152],
      [0.36 * d, 0.172],
      [0.53 * d, 0.204],
      [0.55 * d, 0.184],
    ]);
    for (let j = 0; j < 5; j++) {
      const r = 0.154 + 0.043 * (j / 4) ** 1.8,
        y = 0.102 + j * 0.083;
      const lace = band(shank, m.red, y, r + 0.013, 0.104);
      lace.rotation.z = j % 2 ? 0.198 : -0.136;
      lace.position.x = Math.sin(lace.rotation.z) * y;
    }
    for (const [y, r] of [
      [0.073, 0.18],
      [0.47, 0.216],
      [0.528, 0.227],
    ]) {
      band(shank, m.gold, y, r, 0.052);
      ring(shank, m.edge, [0, y + 0.012, 0], r, 0.009, true, 32);
    }
    const foot = group(g, '云履', ankle);
    foot.rotation.set(0, turn, bank, 'ZXY');
    boot(foot, s);
    return tuple(vec(0, -0.879, 0.048).applyQuaternion(foot.quaternion).add(foot.position));
  });
  bake(g);
  return axles;
}
