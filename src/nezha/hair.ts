import { randomSource } from './finish';
import {
  type Animator,
  type Parent,
  type Point,
  m,
  group,
  mesh,
  grid,
  vec,
  tuple,
  curve,
  sample,
  TAU,
  cos,
  sin,
  pow,
  strand,
  oval,
  ring,
  bake,
} from './sculpt';

const random = randomSource(71);

function lock(g: Parent, pts: Point[], widths: number[], depth: number, ref: Point = [0, 0, 1]) {
  strand(g, m.hair, pts, widths, depth, ref, 32, 16);
  const path = curve(pts);
  // A lock has a solid core, a groomed surface and fine flyaways.
  const n = ref[2] < 0 ? 6 : 17;
  for (let i = 0; i < n; i++) {
    const detail: Point[] = [];
    const f = ((2 * i) / n - 1) * 0.94,
      phase = random() * TAU;
    const free = i % 5 === 0,
      limit = random() * (free ? 0.042 : 0.008);
    const radius = 0.0011 + random() * 0.0022;
    for (let j = 0; j <= 10; j++) {
      const t = j / 10,
        w = Math.max(0, sample(widths, t));
      const tangent = path.getTangent(t);
      const across = vec()
        .crossVectors(tangent, vec(...ref))
        .normalize();
      const out = vec().crossVectors(across, tangent);
      const side = f + 0.041 * sin(phase + 6 * t);
      detail.push(
        tuple(
          path
            .getPoint(t)
            .addScaledVector(across, w * side + limit * f * t * t)
            .addScaledVector(
              out,
              w * depth * Math.sqrt(1 - side * side) + limit * (0.86 + 0.34 * sin(phase + 5 * t)) * t,
            )
            .addScaledVector(tangent, free ? 0.091 * t * t * t : 0),
        ),
      );
    }
    strand(
      g,
      i % 3 === 0 ? m.glint : m.night,
      detail,
      [0, radius, radius, radius * 0.74, 0],
      0.79,
      ref,
      26,
      4,
    );
  }
}

export function hair(h: Parent, animate: Animator[]) {
  const g = group(h, '双髻与鬓发');
  mesh(
    g,
    m.night,
    grid(112, 60, (u, v) => {
      const a = TAU * (u - 0.5),
        b = (1 - v) * (1.69 - 0.65 * cos(a));
      const r = 1 + 0.012 * cos(22 * a + 0.6 * b);
      return vec(0.88 * sin(a) * sin(b) * r, 0.064 + 0.927 * cos(b), -0.066 + 0.88 * cos(a) * sin(b) * r);
    }),
  );
  for (const s of [-1, 1]) {
    // Swept hair at the nape, combed up to the base of each bun.
    for (let i = 0; i < 8; i++) {
      const a = 0.09 + i * 0.2;
      lock(
        g,
        [
          [s * 0.67, 0.691, -0.18],
          [s * (0.129 + 0.673 * sin(a)), 0.517, -0.061 - 0.707 * cos(a)],
          [s * 0.878 * sin(a), 0.07, -0.061 - 0.875 * cos(a)],
          [s * 0.807 * sin(a), -0.303, -0.06 - 0.79 * cos(a)],
          [s * 0.54 * sin(a + 0.118), -0.677 + 0.32 * pow(sin(a), 4), -0.067 - 0.459 * cos(a)],
        ],
        [0.062, 0.143, 0.121, 0.116, 0.001],
        0.51,
        [sin(a) * s, 0, -cos(a)],
      );
    }
    lock(
      g,
      [
        [0.21 * s, 0.845, 0.22],
        [0.586 * s, 0.585, 0.418],
        [0.775 * s, 0.25, 0.34],
        [0.81 * s, -0.074, 0.25],
        [0.952 * s, -0.176, 0.181],
      ],
      [0.092, 0.211, 0.141, 0.084, 0],
      0.64,
      [s * 0.68, 0, 0.7],
    );
    lock(
      g,
      [
        [0.477 * s, 0.72, 0.326],
        [0.619 * s, 0.431, 0.481],
        [0.678 * s, 0.139, 0.551],
        [0.737 * s, -0.224, 0.481],
        [0.817 * s, -0.394, 0.383],
      ],
      [0.158, 0.156, 0.081, 0.057, 0],
      0.8,
      [s * 0.57, 0, 0.8],
    );
    lock(
      g,
      [
        [0.123 * s, 0.794, 0.384],
        [0.383 * s, 0.653, 0.56],
        [0.61 * s, 0.391, 0.553],
        [0.711 * s, 0.182, 0.431],
        [0.849 * s, 0.099, 0.392],
      ],
      [0.123, 0.154, 0.146, 0.082, 0],
      0.76,
    );
    const bun = group(g, '发髻', [0.795 * s, 0.777, -0.115]);
    bun.rotation.z = -0.88 * s;
    bun.rotation.x = -0.13;
    oval(bun, m.night, [0, 0.051, 0], [0.439, 0.415, 0.41], 38);
    for (let i = -2; i <= 2; i++) {
      const x = i * 0.144,
        r = 0.401 * Math.sqrt(1 - (x * x) / 0.167);
      const p: Point[] = [];
      for (let j = 0; j <= 12; j++) {
        const a = (j * TAU) / 12;
        p.push([x + 0.071 * sin(a + 0.72 * i), 0.042 - r * cos(a), 0.94 * r * sin(a)]);
      }
      strand(bun, i === -1 ? m.night : m.hair, p, 0.084, 1.26, [1, 0, 0], 48, 12);
      for (let k = 0; k < 2; k++) {
        strand(
          bun,
          k ? m.night : m.glint,
          p.map(([x, y, z]) => [
            x + 0.016 + k * 0.041,
            0.042 + (y - 0.042) * (1.208 - k * 0.055),
            z * (1.208 - k * 0.055),
          ]),
          0.007,
          0.62,
          [1, 0, 0],
          40,
          5,
        );
      }
    }
    for (let j = 0; j < 38; j++) {
      const points: Point[] = [];
      const a = random() * TAU,
        tilt = random() - 0.5;
      for (let i = 0; i <= 14; i++) {
        const k = i / 14,
          b = a + TAU * k;
        const r = 0.436 + 0.034 * sin(3 * b + j) + 0.015 * sin(5 * b + j);
        points.push([tilt * 0.41 + 0.12 * sin(b * 2 + j), 0.04 + r * cos(b), r * sin(b)]);
      }
      strand(bun, j % 4 ? m.hair : m.glint, points, [0, 0.0028, 0.0021, 0], 1, [1, 0, 0], 56, 4);
    }
    for (let i = 0; i < 3; i++) {
      const tie = ring(
        bun,
        i === 2 ? m.gold : m.silk,
        [0, -0.245 + i * 0.051, 0],
        0.405 + 0.028 * i,
        i === 2 ? 0.018 : 0.054,
        true,
      );
      tie.rotation.z = (i - 1) * 0.15;
      tie.rotation.x += (i - 1) * 0.13;
    }
    for (const a of [-0.86, 0, 0.86]) {
      const petal = oval(bun, m.gold, [0.133 * sin(a), -0.11 + 0.104 * cos(a), 0.474], [0.047, 0.139, 0.028]);
      petal.rotation.z = -a;
      petal.rotation.x = 0.25;
    }
    oval(bun, m.edge, [0, -0.108, 0.502], [0.088, 0.089, 0.039]);
    oval(bun, m.ruby, [0, -0.108, 0.535], [0.061, 0.062, 0.029]);
    // Short free ribbons respond to the same breeze as the long sash.
    const bow = group(h, '飘带', [s * 0.891, 0.612, -0.064]);
    strand(
      bow,
      m.silk,
      [
        [0, 0, 0],
        [s * 0.266, -0.061, 0.013],
        [s * 0.496, 0.09, -0.075],
        [s * 0.728, 0.083, -0.289],
        [s * 0.831, -0.046, -0.39],
      ],
      [0.046, 0.065, 0.052, 0.034, 0],
      0.22,
      [0, 0, 1],
      32,
      10,
      0.97,
    );
    strand(
      bow,
      m.red,
      [
        [0, 0, 0],
        [s * 0.234, -0.125, 0.021],
        [s * 0.395, -0.214, -0.079],
        [s * 0.57, -0.196, -0.36],
      ],
      [0.052, 0.041, 0.059, 0],
      0.24,
      [0, 0, 1],
      26,
      10,
      -1.63,
    );
    animate.push((t) => {
      bow.rotation.x = 0.14 * cos(3.28 * t + s);
      bow.rotation.z = 0.161 * sin(2.5 * t + s);
    });
  }
  // An asymmetric part leaves the flame seal unobstructed.
  lock(
    g,
    [
      [0.29, 0.79, 0.309],
      [0.067, 0.746, 0.539],
      [-0.18, 0.573, 0.724],
      [-0.426, 0.409, 0.707],
      [-0.659, 0.304, 0.578],
      [-0.813, 0.329, 0.401],
    ],
    [0.116, 0.199, 0.175, 0.132, 0.065, 0],
    0.69,
  );
  lock(
    g,
    [
      [0.178, 0.86, 0.182],
      [0.285, 0.696, 0.568],
      [0.347, 0.512, 0.738],
      [0.486, 0.382, 0.69],
      [0.649, 0.284, 0.587],
    ],
    [0.131, 0.181, 0.149, 0.076, 0],
    0.74,
  );
  lock(
    g,
    [
      [0.008, 0.744, 0.52],
      [0.086, 0.567, 0.764],
      [0.205, 0.389, 0.795],
      [0.262, 0.287, 0.77],
    ],
    [0.073, 0.11, 0.061, 0],
    0.73,
  );
  lock(
    g,
    [
      [0.118, 0.646, 0.632],
      [-0.063, 0.509, 0.78],
      [-0.236, 0.333, 0.766],
      [-0.232, 0.244, 0.763],
    ],
    [0.088, 0.124, 0.078, 0],
    0.76,
  );
  lock(
    g,
    [
      [-0.033, 0.669, 0.598],
      [-0.211, 0.521, 0.775],
      [-0.37, 0.346, 0.753],
      [-0.505, 0.253, 0.645],
    ],
    [0.041, 0.075, 0.054, 0],
    0.62,
  );
  strand(
    g,
    m.hair,
    [
      [0.124, 0.872, 0.314],
      [-0.105, 1.052, 0.286],
      [-0.344, 1.062, 0.236],
      [-0.463, 0.941, 0.232],
    ],
    [0.032, 0.022, 0.009, 0],
  );
  strand(
    g,
    m.hair,
    [
      [-0.146, 0.898, 0.155],
      [0.029, 1.07, 0.099],
      [0.252, 1.078, 0.144],
      [0.31, 1.023, 0.154],
    ],
    [0.041, 0.026, 0.008, 0],
  );
  for (const s of [-1, 1]) {
    strand(
      g,
      m.hair,
      [
        [0.794 * s, 0.261, 0.376],
        [0.795 * s, 0.013, 0.343],
        [0.819 * s, -0.328, 0.336],
        [0.766 * s, -0.502, 0.303],
      ],
      [0.028, 0.026, 0.014, 0],
    );
  }
  for (const s of [-1, 1]) {
    lock(
      g,
      [
        [0.13 * s, 0.821, 0.115],
        [0.241 * s, 0.792, 0.429],
        [0.485 * s, 0.643, 0.628],
        [0.72 * s, 0.27, 0.563],
        [0.752 * s, -0.018, 0.419],
      ],
      [0.037, 0.084, 0.059, 0.036, 0],
      0.47,
    );
    lock(
      g,
      [
        [0.432 * s, 0.611, 0.52],
        [0.618 * s, 0.343, 0.59],
        [0.669 * s, 0.076, 0.61],
        [0.674 * s, -0.214, 0.594],
        [0.711 * s, -0.369, 0.537],
      ],
      [0.042, 0.036, 0.032, 0.013, 0],
      0.58,
    );
  }
  bake(g);
}
