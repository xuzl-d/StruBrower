import * as T from 'three';
import {
  type Parent,
  type Point,
  type Animator,
  group,
  ring,
  strand,
  oval,
  vec,
  grid,
  mesh,
  loft,
  band,
  m,
  sin,
  cos,
  TAU,
  PI,
  sample,
  bake,
  paint,
} from './sculpt';
import { grip, spearAxis } from './pose';
import { randomSource } from './finish';

function blade(g: Parent) {
  // A central diamond bevel and two recurved edges meet at the spear point.
  const fire = paint('赤焰刃', 0xff5315, 0.32, 0.42);
  fire.emissive.setHex(0xff3805).multiplyScalar(2.8);
  for (const side of [-1, 1]) {
    for (const face of [-1, 1]) {
      const point = (u: number, v: number) => {
        const w = sample([0.096, 0.219, 0.201, 0.137, 0.078, 0.036, 0.001], v);
        const d = sample([0.108, 0.113, 0.093, 0.073, 0.06, 0.038, 0.001], v);
        return vec(side * w * u, 1.744 + 1.245 * v, face * d * (1 - u * 0.92));
      };
      for (const [a, b, mat] of [
        [0, 0.203, m.gold],
        [0.203, 0.82, m.steel],
        [0.82, 0.893, m.bronze],
        [0.893, 1, m.edge],
      ] as const) {
        mesh(
          g,
          mat,
          grid(2, 36, (u, v) => point(a + (b - a) * u, v), undefined, side * face < 0),
        );
      }
      const ridge: Point[] = [
        [0.082, 1.644, 0.123],
        [0.25, 1.821, 0.073],
        [0.283, 2.024, 0.036],
        [0.246, 2.131, 0.036],
        [0.245, 2.275, 0.035],
        [0.314, 2.419, 0.004],
      ];
      strand(
        g,
        m.gold,
        ridge.map(([x, y, z]) => [x * side, y, z * face]),
        [0.059, 0.069, 0.03, 0.041, 0.024, 0.001],
        0.64,
      );
      strand(
        g,
        fire,
        ridge.map(([x, y, z]) => [(x - 0.007) * side, y, (z + 0.037) * face]),
        [0.019, 0.023, 0.009, 0.012, 0.009, 0],
        0.38,
      );
      const tongue: Point[] = [
        [0, 1.674, 0.129],
        [0.098, 1.864, 0.094],
        [0.091, 2.064, 0.069],
        [0.036, 2.317, 0.062],
        [0.017, 2.648, 0.032],
      ];
      strand(
        g,
        m.bronze,
        tongue.map(([x, y, z]) => [x * side, y, z * face]),
        [0.039, 0.043, 0.037, 0.021, 0],
        0.61,
      );
      strand(
        g,
        fire,
        tongue.map(([x, y, z]) => [x * side, y, (z + 0.019) * face]),
        [0.014, 0.019, 0.014, 0.008, 0],
        0.63,
      );
    }
  }
  for (const face of [-1, 1]) {
    strand(
      g,
      fire,
      [
        [0, 1.72, 0.151 * face],
        [0, 1.986, 0.123 * face],
        [0, 2.448, 0.078 * face],
        [0, 2.918, 0.016 * face],
      ],
      [0.043, 0.022, 0.016, 0],
      0.58,
    );
    oval(g, m.gold, [0, 1.736, 0.131 * face], [0.138, 0.171, 0.061]);
    oval(g, m.ruby, [0, 1.742, 0.175 * face], [0.09, 0.119, 0.047]);
    oval(g, fire, [0, 1.742, 0.219 * face], [0.022, 0.069, 0.012], 16);
  }
  for (let i = 0; i < 8; i++) {
    const a = (TAU * i) / 8,
      petal = group(g, '莲刃');
    petal.rotation.y = a;
    strand(
      petal,
      i % 2 ? m.bronze : m.gold,
      [
        [0, 1.504, 0.086],
        [0, 1.623, 0.131],
        [0, 1.768, 0.142],
        [0, 1.873, 0.112],
      ],
      [0.029, 0.064, 0.032, 0],
      0.473,
    );
  }
}

export function spear(parent: Parent, animate: Animator[]) {
  const pole = group(parent, '火尖枪', grip);
  pole.quaternion.setFromUnitVectors(vec(0, 1, 0), spearAxis);
  const g = group(pole, '枪身与枪刃');
  const lacquer = paint('乌木', 0x311523, 0.41, 0.27);
  const shaft = new T.CylinderGeometry(0.052, 0.063, 6.296, 28);
  mesh(g, lacquer, shaft, [0, -1.53, 0]);
  for (const p of [-4.511, -3.69, -2.594, -1.361, -0.57, 0.58, 1.196]) {
    const r = 0.064 - 0.002 * p;
    band(g, m.bronze, p, r + 0.002, 0.121);
    for (const s of [-1, 1]) band(g, m.edge, p + s * 0.042, r + 0.004, 0.017);
  }
  for (let j = 0; j < 22; j++) {
    const y = -0.485 + j * 0.046;
    const r = ring(g, j % 5 === 0 ? m.bronze : m.red, [0, y, 0], 0.058, 0.008, true, 20);
    r.rotation.z = 0.214;
  }
  loft(
    g,
    m.gold,
    [
      [-5.13, 0.001],
      [-4.883, 0.067],
      [-4.738, 0.101],
      [-4.626, 0.064],
      [-4.58, 0.07],
    ],
    32,
    24,
  );
  ring(g, m.edge, [0, -4.723, 0], 0.096, 0.018, true);
  loft(
    g,
    m.bronze,
    [
      [1.179, 0.052],
      [1.305, 0.091],
      [1.4, 0.077],
      [1.517, 0.124],
      [1.656, 0.111],
    ],
    36,
    22,
  );
  for (const y of [1.314, 1.364, 1.492, 1.548])
    ring(g, m.edge, [0, y, 0], y < 1.4 ? 0.082 : 0.126, 0.018, true, 32);
  const tip = group(g, '三昧真火');
  tip.rotation.y = -0.38;
  blade(tip);
  bake(g);

  const random = randomSource(345);
  const fringe = group(pole, '红缨', [0, 1.465, 0]);
  for (let i = 0; i < 58; i++) {
    const a = (i * TAU) / 58,
      x = sin(a),
      z = cos(a),
      l = 0.48 + 0.56 * random();
    const flare = 0.084 + 0.174 * random();
    strand(
      fringe,
      [m.coral, m.red, m.silk, m.silk, m.wine][i % 5],
      [
        [0.071 * x, 0, 0.067 * z],
        [0.141 * x - 0.082, -l * 0.19, 0.14 * z],
        [flare * x - 0.312, -l * 0.48, flare * z],
        [0.19 * x - 0.591, -l * 0.604, 0.17 * z],
        [0.167 * x - 0.751, -l * 0.79, 0.114 * z + 0.12],
        [0.21 * x - l, -l * 0.813, 0.125 * z + 0.213],
      ],
      [0.016, 0.035, 0.028, 0.024, 0.011, 0.001],
      0.58,
      [0, 0, 1],
      22,
      6,
    );
  }
  bake(fringe);
  animate.push((t) => {
    fringe.rotation.z = 0.088 * sin(3.03 * t);
    fringe.rotation.x = -0.166 + 0.151 * sin(t * 2.16 + PI * 0.4);
  });
}
