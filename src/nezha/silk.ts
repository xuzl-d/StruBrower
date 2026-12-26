import * as T from 'three';
import {
  type Parent,
  type Point,
  type Animator,
  group,
  grid,
  mesh,
  curve,
  sample,
  sin,
  cos,
  PI,
  TAU,
  vec,
  smoothstep,
  texture,
  paint,
} from './sculpt';
import { cloth } from './finish';

function damask(mask: boolean) {
  // A repeating meander border, a stylized lotus and paired auspicious clouds.
  const map = texture(512, 2048, (c) => {
    const crimson = mask ? '#050505' : '#c50b21',
      gold = mask ? '#e5e5e5' : '#ffbf5c';
    c.fillStyle = crimson;
    c.fillRect(0, 0, 512, 2048);
    c.fillStyle = gold;
    for (const side of [0, 1]) {
      c.save();
      c.translate(512 * side, 0);
      if (side) c.scale(-1, 1);
      c.fillRect(2, 0, 10, 2048);
      c.fillRect(21, 0, 3, 2048);
      c.fillRect(48, 0, 3, 2048);
      c.lineWidth = 3;
      c.strokeStyle = gold;
      for (let i = -1; i < 32; i++) {
        c.beginPath();
        const y = i * 64;
        c.moveTo(31, y);
        c.lineTo(42, y);
        c.lineTo(42, y + 39);
        c.lineTo(32, y + 39);
        c.lineTo(32, y + 18);
        c.stroke();
      }
      c.restore();
    }
    c.translate(256, 0);
    for (let j = 0; j < 2; j++) {
      c.save();
      c.translate(0, 512 + j * 1024);
      c.strokeStyle = mask ? '#414141' : '#ed4629';
      c.lineWidth = 4;
      for (let i = 0; i < 8; i++) {
        c.rotate(PI / 4);
        c.beginPath();
        c.moveTo(0, 20);
        c.bezierCurveTo(-57, 96, -33, 104, 0, 185);
        c.bezierCurveTo(33, 104, 57, 96, 0, 20);
        c.stroke();
        c.beginPath();
        c.moveTo(0, 28);
        c.bezierCurveTo(-14, 85, -11, 99, 0, 144);
        c.bezierCurveTo(11, 99, 14, 85, 0, 28);
        c.stroke();
      }
      c.globalAlpha = 0.73;
      for (let i = 0; i < 2; i++) {
        c.rotate(PI);
        for (const s of [-1, 1]) {
          c.save();
          c.scale(s, 1);
          c.beginPath();
          c.moveTo(0, 205);
          c.bezierCurveTo(225, 349, 144, 418, 69, 387);
          c.bezierCurveTo(20, 365, 56, 280, 97, 319);
          c.bezierCurveTo(122, 340, 92, 372, 74, 349);
          c.moveTo(83, 389);
          c.bezierCurveTo(45, 394, 3, 459, 0, 514);
          c.stroke();
          c.restore();
        }
      }
      c.restore();
    }
  });
  map.wrapT = T.RepeatWrapping;
  map.repeat.y = 5.25;
  if (mask) map.colorSpace = T.NoColorSpace;
  return map;
}

interface Sash {
  path: Point[];
  widths: number[];
  roll: number[];
}
const left: Sash = {
  path: [
    [-0.14, 3.717, -0.065],
    [-0.432, 3.48, -0.101],
    [-0.609, 3.093, 0.24],
    [-1.166, 2.846, 0.737],
    [-2.003, 2.897, 0.523],
    [-2.683, 3.593, -0.419],
    [-2.742, 4.426, -0.996],
    [-2.274, 5.009, -1.52],
    [-1.683, 5.043, -1.825],
    [-1.526, 4.547, -2.359],
    [-2.153, 3.968, -2.626],
    [-3.117, 4.083, -2.52],
    [-3.993, 4.548, -1.674],
    [-4.786, 4.189, -0.67],
  ],
  widths: [0.095, 0.172, 0.157, 0.211, 0.156, 0.224, 0.142, 0.205, 0.169, 0.181, 0.214, 0.231, 0.18, 0.163],
  roll: [
    0.1, 0.61, 0.492, -0.663, -1.55, -2.919, -3.789, -4.349, -5.175, -5.813, -6.582, -7.831, -8.931, -9.12,
  ],
};
const right: Sash = {
  path: [
    [0.136, 3.752, -0.056],
    [0.476, 3.653, -0.141],
    [0.724, 3.34, -0.235],
    [0.727, 3.172, -0.397],
    [1.041, 2.923, -0.811],
    [1.346, 2.625, -0.767],
    [1.574, 2.261, -0.459],
    [1.966, 2.046, 0.128],
    [2.698, 2.216, 0.482],
    [3.279, 2.75, 0.18],
    [4.02, 2.69, -0.65],
    [4.381, 2.153, -1.35],
    [4.174, 1.45, -1.938],
  ],
  widths: [0.102, 0.189, 0.164, 0.205, 0.211, 0.196, 0.127, 0.204, 0.221, 0.179, 0.222, 0.203, 0.119],
  roll: [
    -0.356, -0.681, -1.432, -1.797, -2.401, -2.725, -3.105, -3.423, -4.15, -5.47, -6.324, -6.933, -7.117,
  ],
};

// In the portrait pose, send the free ends over and under the figure.
// Retain the wrap around the shoulders and the width of the fabric.
const lifted: Point[][] = [
  [...left.path.slice(0, 11), [-3.004, 4.416, -2.52], [-3.271, 5.415, -1.72], [-2.659, 6.356, -0.697]],
  [
    ...right.path.slice(0, 8),
    [2.556, 2.134, 0.482],
    [2.917, 1.715, 0.18],
    [2.577, 1.084, -0.65],
    [2.525, 0.43, -1.35],
    [2.931, 0.148, -1.938],
  ],
];

export function silk(parent: Parent, animate: Animator[]) {
  const g = group(parent, '混天绫');
  let rise = 0;
  const mat = cloth(paint('金线云纹绡', 0xffffff));
  mat.map = damask(false);
  mat.metalnessMap = damask(true);
  mat.metalness = 0.86;
  mat.roughness = 0.589;
  for (const [side, { path, widths, roll }] of [left, right].entries()) {
    const n = 208,
      m = 24,
      spline = curve(path),
      raised = curve(lifted[side]);
    const geo = grid(m, n, () => vec());
    const clothMesh = mesh(g, mat, geo);
    clothMesh.frustumCulled = false;
    const position = geo.attributes.position;
    const up = vec(0, 0, 1),
      across = vec(),
      forward = vec(),
      camber = vec(),
      p = vec();
    const frames = Array.from({ length: n + 1 }, (_, i) => {
      const v = i / n;
      return {
        center: spline.getPoint(v),
        t: spline.getTangent(v),
        angle: sample(roll, v),
        width: sample(widths, v),
        target: raised.getPoint(v),
        direction: raised.getTangent(v),
      };
    });
    animate.push((time) => {
      for (let j = 0; j <= n; j++) {
        const v = j / n,
          { center, t, angle, width, target, direction } = frames[j];
        const free = smoothstep(v, 0, 0.345),
          gust = v * TAU * 1.97 - time * 2.265 + 0.87 * side;
        const tail = smoothstep(v, 0.59, 1),
          wave = 0.083 * free + 0.146 * tail;
        const x = wave * sin(gust),
          y = wave * 0.785 * cos(gust * 1.13),
          z = wave * 0.899 * sin(gust - 0.631);
        forward.lerpVectors(t, direction, rise);
        forward.x += wave * 0.654 * cos(gust);
        forward.y -= wave * 0.83 * sin(gust * 1.13);
        forward.normalize();
        across
          .crossVectors(up, forward)
          .normalize()
          .applyAxisAngle(forward, angle + 0.49 * free * sin(gust * 1.212));
        camber.crossVectors(forward, across);
        for (let i = 0; i <= m; i++) {
          const u = (i / m) * 2 - 1;
          const ridge = 0.008 * sin(10 * u + gust * 3) * cos(gust) + 0.005 * sin(18 * u + 2 * gust);
          const sag = width * (0.247 * cos(u * PI) * sin(gust * 0.83) + 0.166 * u * u) + ridge;
          const tip = smoothstep(v, 0.96, 1) * (0.202 * u * u - 0.174 * u);
          p.lerpVectors(center, target, rise)
            .addScaledVector(across, u * width)
            .addScaledVector(camber, sag)
            .addScaledVector(forward, tip);
          position.setXYZ(j * (m + 1) + i, p.x + x, p.y + y, p.z + z);
        }
      }
      position.needsUpdate = true;
      geo.computeVertexNormals();
    });
  }
  return (amount: number) => {
    rise = amount;
  };
}
