import * as T from 'three';
import { cloth } from './finish';
import {
  type Parent,
  type Point,
  type Section,
  m,
  group,
  loft,
  strand,
  oval,
  ring,
  bake,
  sin,
  cos,
  TAU,
  PI,
  vec,
  grid,
  mesh,
  sample,
  tuple,
  paint,
  texture,
} from './sculpt';

// The silk has a woven diamond pattern with a four-petal brocade repeat.
function brocade() {
  const mat = cloth(paint('菱花织锦', 0xffffff));
  mat.map = texture(1024, 512, (c) => {
    c.fillStyle = '#9f061a';
    c.fillRect(0, 0, 1024, 512);
    c.strokeStyle = '#c12b27';
    c.fillStyle = '#b7191c';
    c.lineWidth = 2;
    for (let i = 0; i <= 16; i++) {
      for (let j = 0; j <= 8; j++) {
        c.save();
        c.translate(i * 64, j * 64);
        c.beginPath();
        c.rotate(PI / 4);
        c.rect(-22.62, -22.62, 45.24, 45.24);
        c.stroke();
        for (let k = 0; k < 4; k++) {
          c.rotate(PI / 2);
          c.beginPath();
          c.ellipse(0, 11, 4.9, 7, 0, 0, TAU);
          c.fill();
        }
        c.restore();
      }
    }
  });
  return mat;
}

function gem(g: Parent, p: Point, r: number, stone = m.jade) {
  const mount = group(g, '嵌宝', p);
  oval(mount, m.bronze, [0, 0, 0], [r * 1.23, r * 1.23, r * 0.34]);
  ring(mount, m.edge, [0, 0, r * 0.19], r, r * 0.143, false, 32);
  oval(mount, stone, [0, 0, r * 0.21], [r * 0.87, r * 0.87, r * 0.48]);
  return mount;
}

// A raised lotus medallion with a chased midrib on each petal.
function lotus(g: Parent, at: Point, n: number, span: number, length: number, mat: T.Material) {
  for (let i = 0; i < n; i++) {
    const a = n === 1 ? 0 : span * (i / (n - 1) - 0.5);
    const flower = group(g, '莲纹', at);
    flower.rotation.z = a;
    const l = length * (0.71 + 0.29 * cos(a));
    const shape = (u: number, v: number) => {
      const w = sin(PI * v) * (0.71 + 0.47 * v);
      return vec((2 * u - 1) * l * 0.169 * w, l * v, l * (0.079 * sin(PI * u) * w - 0.092 * a * a * v * v));
    };
    mesh(flower, mat, grid(8, 16, shape));
    for (const u of [0.03, 0.5, 0.97]) {
      const p = Array.from({ length: 9 }, (_, j) => tuple(shape(u, j / 8)));
      strand(
        flower,
        u === 0.5 ? m.gold : m.edge,
        p,
        [0, l * 0.022, l * 0.024, l * 0.006],
        0.81,
        [0, 0, 1],
        13,
        6,
      );
    }
  }
}

function tunic(g: Parent) {
  const profile: Section[] = [
    [2.47, 0.338, 0.301, -0.051, -0.031],
    [2.682, 0.393, 0.289, 0.015, 0],
    [2.875, 0.379, 0.285, 0.073, 0.028],
    [3.075, 0.421, 0.296, 0.103, 0.059],
    [3.31, 0.492, 0.354, 0.166, 0.093],
    [3.54, 0.547, 0.32, 0.207, 0.129],
    [3.691, 0.412, 0.24, 0.241, 0.137],
    [3.767, 0.221, 0.191, 0.264, 0.145],
  ];
  const top = loft(g, brocade(), profile, 96, 64, (p, a, v) => {
    p.y -= 0.062 * p.x;
    p.z += (0.005 + 0.019 * sin(PI * v) ** 3) * sin(13 * a + v * 7);
    p.z += 0.012 * sin(5 * a + v * 45) * Math.exp(-((v - 0.315) ** 2) / 0.018);
  });
  top.name = '红绫战衣';
  loft(g, m.skin, [
    [3.594, 0.204, 0.191, 0.22, 0.144],
    [3.811, 0.18, 0.173, 0.269, 0.147],
    [4.056, 0.23, 0.213, 0.337, 0.162],
    [4.19, 0.325, 0.287, 0.354, 0.175],
  ]);
  for (const s of [-1, 1]) {
    // Trace the bound edges on the deformed tunic so piping never dives
    // below a fold. The surface uses 96 columns and 64 height rings.
    const seam = (offset: number, relief: number) =>
      Array.from({ length: 43 }, (_, j) => {
        const column = 48 + s * (14 + offset);
        const p = vec().fromBufferAttribute(top.geometry.attributes.position, (20 + j) * 97 + column);
        const n = vec().fromBufferAttribute(top.geometry.attributes.normal, (20 + j) * 97 + column);
        return tuple(p.addScaledVector(n, relief));
      });
    strand(g, m.gold, seam(0, 0.002), [0.023, 0.033, 0.033, 0.031, 0.024], 0.37, [0, 0, 1], 48);
    strand(g, m.edge, seam(-2, 0.008), 0.008, 0.72, [0, 0, 1], 48, 6);
    strand(
      g,
      m.edge,
      [
        [0.028, 2.912, 0.393],
        [0.027 + s * 0.174, 2.992, 0.414],
        [0.058 + s * 0.307, 3.112, 0.374],
        [0.071 + s * 0.246, 3.126, 0.382],
        [0.067 + s * 0.251, 3.082, 0.395],
      ],
      [0.004, 0.013, 0.012, 0.009, 0.001],
    );
  }
  const collar = group(g, '襟口', [0.143, 3.763, 0.26]);
  collar.rotation.z = -0.059;
  ring(collar, m.wine, [0, 0, 0], 0.222, 0.027, true).scale.y = 0.894;
  ring(collar, m.gold, [0, 0.016, 0], 0.221, 0.011, true).scale.y = 0.894;
  const badge = group(g, '胸前金莲', [0.068, 3.03, 0.439]);
  badge.rotation.x = 0.315;
  lotus(badge, [0, 0, 0.01], 7, 2.59, 0.366, m.gold);
  lotus(badge, [0, -0.011, 0.039], 3, 1.08, 0.244, m.red);
  gem(badge, [0, 0.041, 0.064], 0.054);
  const halo = group(g, '乾坤圈', [0.133, 3.758, 0.245]);
  halo.rotation.x = 0.427;
  halo.rotation.z = -0.074;
  ring(halo, m.gold, [0, 0, 0], 0.51, 0.055, true).scale.y = 0.91;
  for (const a of [-1.39, -0.86, -0.61, -0.205, 0.205, 0.61, 0.86, 1.39, PI]) {
    const clasp = group(halo, '圈箍', [0.51 * sin(a), 0, 0.464 * cos(a)]);
    clasp.rotation.y = a;
    for (const x of [-0.022, 0.022]) {
      ring(clasp, m.edge, [x, 0, 0], 0.059, 0.012, false, 24).rotation.y = PI / 2;
    }
    ring(clasp, m.bronze, [0, 0, 0], 0.057, 0.018, false, 24).rotation.y = PI / 2;
  }
  gem(halo, [0, 0, 0.505], 0.098, m.ruby);
}

function belt(g: Parent) {
  const waist = group(g, '束腰', [0.014, 2.746, 0.048]);
  waist.rotation.z = -0.099;
  waist.rotation.x = 0.168;
  loft(waist, m.blue, [
    [-0.168, 0.44, 0.355],
    [-0.115, 0.469, 0.366],
    [0.102, 0.432, 0.35],
    [0.155, 0.419, 0.326],
  ]);
  for (const s of [-1, 1]) {
    for (const y of [0.096, 0.145]) {
      ring(
        waist,
        y === 0.096 ? m.bronze : m.edge,
        [0, y * s, 0],
        0.448 - 0.018 * s,
        y === 0.096 ? 0.017 : 0.024,
        true,
      ).scale.y = 0.799;
    }
  }
  for (let i = 0; i < 16; i++) {
    const a = (i * PI) / 8;
    const link = group(waist, '带扣', [0.453 * sin(a), 0, 0.361 * cos(a)]);
    link.rotation.y = a;
    oval(link, m.gold, [0, 0, 0], [0.042, 0.065, 0.022], 12).rotation.z = PI / 4;
    oval(link, m.teal, [0, 0, 0.016], [0.022, 0.032, 0.014], 12);
  }
  const seal = group(waist, '腰封', [0, 0, 0.385]);
  oval(seal, m.bronze, [0, 0, 0], [0.211, 0.197, 0.06]);
  ring(seal, m.gold, [0, 0, 0.048], 0.165, 0.027);
  for (let i = 0; i < 8; i++) {
    const a = (i * PI) / 4;
    oval(seal, m.edge, [0.14 * sin(a), 0.14 * cos(a), 0.075], [0.027, 0.075, 0.028], 16).rotation.z = -a;
  }
  gem(seal, [0, 0, 0.079], 0.097);
  for (const s of [-1, 1]) {
    const cord = [
      [s * 0.385, -0.061, 0.205],
      [s * 0.296, -0.183, 0.378],
      [s * 0.179, -0.177, 0.467],
      [s * 0.092, -0.08, 0.484],
    ] as Point[];
    strand(waist, m.gold, cord, 0.014);
    for (let j = 1; j < 7; j++) {
      const a = j / 7;
      oval(
        waist,
        j % 2 ? m.edge : m.jade,
        [s * (0.108 + 0.269 * a), -0.079 - 0.099 * sin(a * PI), 0.488 - 0.264 * a * a],
        [0.023, 0.023, 0.023],
        12,
      );
    }
  }
}

function skirt(g: Parent) {
  const base = group(g, '莲瓣战裙', [0, 2.652, 0]);
  base.rotation.z = -0.103;
  // Each lamella flares independently to cover the raised thigh and trail in the wind.
  function petal(a: number, under: boolean) {
    const front = cos(a);
    const raise = Math.max(0, sin(2 * a)) * Math.max(0, front);
    const length = (under ? 0.93 : 0.688) - 0.166 * front - 0.19 * raise;
    const shape = (u: number, v: number) => {
      const k = 2 * u - 1,
        w = sample([0.296, 0.368, 0.386, 0.345, 0.239, 0.002], v);
      const b = a + w * k + 0.14 * v;
      const r =
        0.402 +
        (under ? -0.046 : 0.06) +
        0.453 * v +
        0.13 * v * sin(a) ** 2 +
        (0.169 + raise * 0.29) * v * v +
        0.033 * cos(k * PI);
      const lift = Math.max(0, cos(b - 0.879)) ** 5;
      return vec(
        r * sin(b) - 0.089 * v * v,
        -length * v +
          0.018 * k * k * sin(PI * v) +
          0.066 * sin(PI * v) * raise +
          lift * (0.122 + 0.628 * v - 0.251 * v * v),
        0.013 + 0.83 * r * cos(b) - 0.179 * v * (1 - front) + 0.27 * v * raise,
      );
    };
    const mat = under ? m.blue : front > 0.67 ? m.silk : m.red;
    mesh(base, mat, grid(18, 28, shape, undefined, true));
    for (const u of [0.007, 0.993, 0.083, 0.917]) {
      const points = Array.from({ length: 15 }, (_, i) => tuple(shape(u, i / 14)));
      strand(
        base,
        u === 0.007 || u === 0.993 ? m.gold : under ? m.teal : m.edge,
        points,
        u === 0.007 || u === 0.993 ? 0.016 : 0.006,
        1,
        [0, 1, 0],
        22,
        7,
      );
    }
    for (const s of [-1, 1]) {
      const vine = [
        [0, 0.93],
        [0.226, 0.75],
        [0.31, 0.55],
        [0.178, 0.506],
        [0.138, 0.583],
        [0.206, 0.601],
      ].map(([u, v]) => tuple(shape(0.5 + s * u, v).add(vec(0.005 * sin(a), 0.005, 0.005 * cos(a)))));
      strand(base, under ? m.teal : m.gold, vine, [0, 0.018, 0.016, 0.013, 0.008, 0], 1, [0, 1, 0], 18, 7);
    }
    const p = shape(0.5, 0.756);
    oval(base, m.edge, tuple(p), [0.038, 0.065, 0.025], 16).rotation.set(-0.65, a, 0, 'YXZ');
  }
  for (let i = 0; i < 8; i++) {
    petal(((i + 0.5) * PI) / 4, true);
    petal((i * PI) / 4, false);
  }
  // Twin sash ends, dark lining and gold piping.
  for (const s of [-1, 1]) {
    const end: Point[] = [
      [0.304 * s, 0, -0.181],
      [0.661 * s, -0.22, -0.433],
      [0.855 * s - 0.25, -0.286, -0.898],
      [0.972 * s - 0.599, -0.537, -1.343],
      [0.932 * s - 0.809, -0.879, -1.826],
      [1.21 * s - 0.925, -0.881, -2.21],
    ];
    strand(base, m.wine, end, [0.105, 0.181, 0.223, 0.205, 0.152, 0.002], 0.15, [0, 0, 1], 52, 16, 1.42);
  }
}

export function robe(parent: Parent, upper: Parent) {
  const bodice = group(upper, '战衣与乾坤圈');
  tunic(bodice);
  bake(bodice);
  const g = group(parent, '莲瓣裙与腰封');

  belt(g);
  skirt(g);
  bake(g);
}
