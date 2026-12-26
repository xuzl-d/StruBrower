import * as T from 'three';
import {
  abs,
  bell,
  cos,
  sin,
  sqrt,
  pow,
  exp,
  TAU,
  PI,
  clamp,
  lerp,
  grid,
  vec,
  mesh,
  oval,
  group,
  ring,
  strand,
  paint,
  texture,
  m,
  bake,
  type Parent,
  type Point,
  type Animator,
} from './sculpt';
import { complexionMaterial } from './finish';
import { hair } from './hair';

// Continuous profile, including the poles, avoids contour bands at the jaw.
const round = (v: number) => sqrt(Math.max(0, 4 * v * (1 - v)));
const width = (v: number) =>
  0.793 * round(v) * (1 + 0.087 * bell(v - 0.186, 0.156) + 0.018 * bell(v - 0.96, 0.154));
const depth = (v: number) =>
  0.779 * round(v) * (1 - 0.052 * bell(v - 0.168, 0.208) + 0.064 * bell(v - 0.822, 0.206));
const center = (v: number) => 0.251 * exp(-3.58 * v) - 0.061 * v - 0.022;

// The same smile weights drive the soft tissue, eyes and mouth.
function relief(x: number, y: number) {
  const a = abs(x);
  return (
    0.037 * bell(x, 0.089) * bell(y + 0.218, 0.151) +
    0.086 * bell(x, 0.083) * bell(y + 0.325, 0.059) +
    0.018 * bell(a - 0.064, 0.044) * bell(y + 0.339, 0.029) -
    0.014 * bell(x, 0.073) * bell(y + 0.37, 0.019) -
    0.047 * bell(a - 0.346, 0.246) * bell(y + 0.106, 0.171) +
    0.019 * bell(a - 0.344, 0.219) * bell(y - 0.124, 0.065) +
    0.034 * bell(a - 0.447, 0.241) * bell(y + 0.334, 0.174) +
    0.029 * bell(x, 0.209) * bell(y + 0.495, 0.166) +
    0.025 * bell(x, 0.192) * bell(y + 0.664, 0.086)
  );
}
function cheek(x: number, y: number) {
  return (
    0.02 * bell(abs(x) - 0.384, 0.2) * bell(y + 0.335, 0.143) -
    0.008 * bell(abs(x) - 0.186, 0.058) * bell(y + 0.438, 0.044)
  );
}
function jaw(x: number, y: number) {
  return -0.022 * bell(x, 0.214) * bell(y + 0.537, 0.092) + 0.012 * bell(x, 0.102) * bell(y + 0.626, 0.044);
}
function zAt(x: number, y: number) {
  const v = (y + 0.785) / 1.68,
    d = clamp(abs(x) / Math.max(width(v), 0.0001), 0, 1);
  return center(v) + depth(v) * pow(1 - pow(d, 2.35), 1 / 2.35) + relief(x, y);
}
function mark(g: Parent, mat: T.Material, pts: [number, number][], w: number[], dz = 0.009) {
  const p = pts.map(([x, y]): Point => [x, y, zAt(x, y) + dz]);
  return strand(g, mat, p, w, 0.45, [0, 0, 1], 28, 10);
}

interface Expression {
  smile: number;
  laugh: number;
  wink: number;
  blink: number;
  shift: number;
  lookX: number;
  lookY: number;
}

function complexion(g: Parent) {
  const skin = complexionMaterial(paint('面容', 0xffffff));
  skin.vertexColors = true;
  const warm = new T.Color(0xffc39d),
    blush = new T.Color(0xff776a),
    brow = new T.Color(0xbc6c54);
  const geo = grid(
    196,
    126,
    (u, v) => {
      v = 0.5 - 0.5 * cos(v * PI);
      const a = TAU * (u - 0.5),
        x = width(v) * sin(a),
        y = v * 1.68 - 0.785;
      return vec(x, y, cos(a) >= 0 ? zAt(x, y) : center(v) + depth(v) * cos(a));
    },
    (_, __, { x, y, z }) => {
      const a = abs(x),
        f = clamp(z * 4, 0, 1);
      return warm
        .clone()
        .lerp(
          blush,
          f *
            (0.591 * bell(a - 0.479, 0.178) * bell(y + 0.35, 0.108) +
              0.49 * bell(x, 0.095) * bell(y + 0.332, 0.058) +
              0.488 * bell(x, 0.19) * bell(y + 0.498, 0.051)),
        )
        .lerp(
          brow,
          f *
            (0.317 * bell(a - 0.373, 0.247) * bell(y - 0.039, 0.077) +
              0.174 * bell(a - 0.362, 0.214) * bell(y + 0.26, 0.045)),
        )
        .multiplyScalar(1 - 0.196 * bell(y + 0.77, 0.111) - 0.184 * bell(y - 0.399, 0.201));
    },
  );
  const base = geo.attributes.position.clone(),
    p = geo.attributes.position;
  const changes: number[][] = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    if (z > 0.019 && y < -0.19) changes.push([i, cheek(x, y), jaw(x, y), -0.024 * bell(y + 0.738, 0.123)]);
  }
  mesh(g, skin, geo);
  return ({ smile, laugh }: Expression) => {
    for (const [i, lift, open, drop] of changes) {
      p.setY(i, base.getY(i) + drop * laugh);
      p.setZ(i, base.getZ(i) + lift * smile + open * laugh);
    }
    p.needsUpdate = true;
    geo.computeVertexNormals();
  };
}

function eyePaint() {
  const map = texture(768, 512, (c) => {
    c.fillStyle = '#fff9ee';
    c.fillRect(0, 0, 768, 512);
    c.translate(384, 256);
    function dot(x: number, y: number, r: number, color: string | CanvasGradient) {
      c.beginPath();
      c.arc(x, y, r, 0, TAU);
      c.fillStyle = color;
      c.fill();
    }
    const grad = c.createLinearGradient(0, -187, 0, 187);
    ['#140f20', '#2e1620', '#6b2615', '#bb571c', '#ffb23b'].forEach((color, i) =>
      grad.addColorStop(i * 0.25, color),
    );
    dot(0, 0, 190, '#311a21');
    dot(0, 0, 174, grad);
    for (let i = 0; i < 124; i++) {
      const a = (TAU * i) / 124;
      c.beginPath();
      c.moveTo(112 * cos(a), 112 * sin(a));
      c.lineTo(171 * cos(a + 0.042), 171 * sin(a + 0.042));
      c.lineWidth = 2.8 + 2 * cos(7 * i);
      c.strokeStyle = 'rgba(255,201,97,' + (0.11 + 0.107 * sin(i * 18)) + ')';
      c.stroke();
    }
    dot(0, -13, 127, '#27101a');
    dot(0, -19, 117, '#140f19');
    const reflect = c.createLinearGradient(0, -155, 0, -34);
    reflect.addColorStop(0, 'rgba(166,202,255,.425)');
    reflect.addColorStop(1, 'rgba(115,145,193,.042)');
    c.fillStyle = reflect;
    c.beginPath();
    c.ellipse(1, -77, 149, 64, 0.15, 0, TAU);
    c.fill();
    dot(-65, -66, 37, '#fffcf5');
    dot(-17, -94, 12, '#ffffff');
    dot(93, 82, 15, '#ffedb9');
    dot(66, 104, 7, '#ffe989');
    dot(119, 53, 6, '#fff9ef');
  });
  const mat = paint('琥珀瞳', 0xffffff, 0.391);
  mat.map = mat.emissiveMap = map;
  mat.emissive.setHex(0xffe3cc);
  mat.emissiveIntensity = 0.079;
  mat.vertexColors = true;
  return mat;
}

function eyes(face: Parent) {
  const iris = eyePaint(),
    lash = paint('睫毛', 0x2b1318, 0.78);
  const water = paint('下睑', 0x994132, 0.7),
    brow = paint('眉', 0x2b1520, 0.81);
  const lid = complexionMaterial(paint('眼睑', 0xffb18a));
  const layers: ((state: Expression) => void)[] = [];
  for (const s of [-1, 1]) {
    for (const [layer, mat] of [iris, lash, water, lid, brow].entries()) {
      const cols = 44,
        rows = [20, 4, 2, 7, 6][layer];
      const geo = grid(
        cols,
        rows,
        () => vec(),
        layer === 0
          ? (u, v) =>
              new T.Color(0xfff8ee).multiplyScalar(1 - 0.499 * exp((v - 1) * 5) - 0.177 * pow(2 * u - 1, 4))
          : undefined,
        s < 0,
      );
      const obj = mesh(face, mat, geo);
      obj.castShadow = false;
      const { position, uv } = geo.attributes;
      layers.push(({ smile, laugh, wink, blink, shift, lookX, lookY }) => {
        const close = Math.max(blink, s < 0 ? wink : 0);
        const grin = 0.68 * smile + 0.32 * laugh;
        for (let i = 0; i <= cols; i++) {
          const u = i / cols,
            w = sin(PI * u);
          const x = s * (0.133 + 0.455 * u);
          const sill = -0.171 + 0.042 * u + 0.015 * grin;
          const shut = sill + 0.064 * w;
          const low = lerp(sill - (0.136 - 0.047 * grin) * pow(w, 0.61), shut, close);
          const high = lerp(
            sill + (0.172 + 0.027 * u - 0.017 * laugh + 0.012 * shift) * pow(w, 0.61),
            shut,
            close,
          );
          for (let j = 0; j <= rows; j++) {
            const v = j / rows,
              n = j * (cols + 1) + i;
            let y = lerp(low, high, v),
              dz = 0.011 + 0.058 * (1 - close) * w * (1 - (2 * v - 1) ** 2);
            if (layer === 1) {
              y = high + (v - 0.24) * (0.004 + 0.024 * pow(w, 0.61) + 0.006 * u);
              dz = 0.022 + 0.007 * sin(PI * v);
            } else if (layer === 2) {
              y = low + (v - 0.6) * (0.002 + 0.006 * w);
              dz = 0.017;
            } else if (layer === 3) {
              y = high + (0.008 + 0.033 * w) * v;
              dz = 0.016 * (1 - v) + 0.009 * w * sin(v * PI) - 0.007 * v;
            } else if (layer === 4) {
              y =
                0.083 +
                0.065 * sin((0.865 * u + 0.043) * PI) +
                0.024 * u +
                0.02 * shift +
                0.016 * s +
                0.012 * smile +
                0.041 * (s < 0 ? -wink : wink) +
                0.022 * laugh +
                (v - 0.5) * (0.003 + 0.054 * pow(w, 0.65) * (1.35 - u * 0.72));
              dz = 0.006 + 0.009 * sin(v * PI) * w;
            }
            position.setXYZ(n, x, y, zAt(x, y) + dz + cheek(x, y) * smile);
            if (layer === 0)
              uv.setXY(n, 0.5 + (x - s * 0.342 - lookX) / 0.662, 0.5 + (y + 0.124 - lookY) / 0.463);
          }
        }
        position.needsUpdate = true;
        if (layer === 0) uv.needsUpdate = true;
        geo.computeVertexNormals();
      });
    }
  }
  return (state: Expression) => layers.forEach((f) => f(state));
}

function smileMouth(g: Parent) {
  const mouth = paint('笑口', 0x51151f, 0.81),
    lip = paint('唇色', 0xce5e52, 0.66);
  const tooth = paint('虎牙', 0xfff3dd, 0.48),
    tongue = paint('舌尖', 0xf07470, 0.59);
  const parts: ((state: Expression) => void)[] = [];
  for (const [layer, mat] of [mouth, tongue, tooth, lip].entries()) {
    const cols = 54,
      rows = 6;
    const geo = grid(cols, rows, () => vec());
    const obj = mesh(g, mat, geo);
    obj.castShadow = false;
    const p = geo.attributes.position;
    parts.push(({ smile, laugh, wink }) => {
      const width = 0.122 + 0.054 * smile + 0.025 * laugh;
      const tilt = 0.01 + 0.01 * wink;
      for (let i = 0; i <= cols; i++) {
        const u = (2 * i) / cols - 1,
          w = 1 - u * u,
          x = width * u;
        const top = -0.46 + (0.011 + 0.023 * smile) * u * u + 0.011 * laugh * w + tilt * u;
        const gap = (0.009 + 0.101 * smile + 0.073 * laugh) * pow(w, 0.845);
        let a = top - gap,
          b = top,
          dz = 0.011;
        if (layer === 1) {
          b = a + gap * 0.503 * pow(w, 1.23);
          dz = 0.014;
        } else if (layer === 2) {
          a = top - gap * (0.23 + 0.476 * bell(u - 0.527, 0.146));
          dz = 0.017;
        } else if (layer === 3) {
          b = a + 0.002;
          a -= 0.013 * w;
          dz = 0.013;
        }
        for (let j = 0; j <= rows; j++) {
          const v = j / rows,
            y = lerp(a, b, v);
          const z = zAt(x, y) + cheek(x, y) * smile + jaw(x, y) * laugh + dz + 0.003 * w * sin(v * PI);
          p.setXYZ(j * (cols + 1) + i, x, y, z);
        }
      }
      p.needsUpdate = true;
      geo.computeVertexNormals();
    });
  }
  return (state: Expression) => parts.forEach((f) => f(state));
}

export function head(parent: Parent, animate: Animator[]) {
  const h = group(parent, '哪吒 · 眉目', [0.179, 4.498, 0.46]);
  h.scale.set(0.805, 0.784, 0.79);
  const fixed = group(h, '发饰与莲印');
  const shape = complexion(h),
    look = eyes(h),
    grin = smileMouth(h);
  for (const s of [-1, 1]) {
    const ear = group(fixed, '耳', [0.763 * s, -0.226, 0.079]);
    ear.rotation.y = s * 0.566;
    oval(ear, m.skin, [0, 0, 0], [0.145, 0.181, 0.095]).rotation.z = -s * 0.35;
    oval(ear, m.ear, [0.024 * s, 0.01, 0.048], [0.096, 0.118, 0.056]).rotation.z = -s * 0.35;
    strand(
      ear,
      m.skin,
      [
        [-0.015 * s, -0.072, 0.092],
        [0.057 * s, 0.011, 0.102],
        [0.061 * s, 0.07, 0.082],
        [-0.018 * s, 0.074, 0.082],
      ],
      [0.01, 0.024, 0.02, 0.004],
    );
    ring(ear, m.gold, [0.012 * s, -0.208, 0.018], 0.079, 0.018).rotation.y = -0.42 * s;
    oval(ear, m.edge, [0.014 * s, -0.131, 0.069], [0.043, 0.043, 0.046], 16);
    mark(
      fixed,
      m.lip,
      [
        [0.031 * s, -0.365],
        [0.047 * s, -0.357],
        [0.065 * s, -0.358],
      ],
      [0, 0.005, 0],
      0.003,
    );
    mark(
      fixed,
      m.silk,
      [
        [0.006 * s, 0.108],
        [0.079 * s, 0.161],
        [0.093 * s, 0.224],
        [0.125 * s, 0.25],
      ],
      [0, 0.016, 0.009, 0],
    );
  }
  mark(
    fixed,
    m.silk,
    [
      [0, 0.115],
      [-0.023, 0.206],
      [0.011, 0.281],
      [-0.004, 0.355],
    ],
    [0, 0.035, 0.019, 0],
  );
  mark(
    fixed,
    m.edge,
    [
      [0, 0.147],
      [-0.007, 0.186],
      [0.004, 0.219],
    ],
    [0, 0.01, 0],
    0.026,
  );
  bake(fixed);
  hair(h, animate);
  let touched = -100,
    last = 0;
  function express(t: number, gazeX: number, gazeY: number) {
    last = t;
    const u = t % 11.2,
      respond = bell(t - touched - 0.541, 0.409);
    const wink = Math.max(bell(u - 5.26, 0.211), bell(t - touched - 0.343, 0.18));
    const laugh = Math.max(bell(u - 5.61, 0.784), bell(u - 9.24, 0.877), respond);
    const smile = clamp(0.537 + 0.397 * cos(t * 1.136 - 1.47) + 0.684 * laugh, 0, 1);
    const state: Expression = {
      laugh,
      smile,
      wink,
      blink: Math.max(bell(u - 3.31, 0.084), bell(u - 8.26, 0.082), bell(u - 8.531, 0.07)),
      shift: 0.57 * sin(t * 1.831) + 0.46 * laugh,
      lookX: 0.01 * sin(t * 1.053) - 0.021 * bell(u - 3.164, 0.634) + 0.037 * gazeX,
      lookY: 0.008 * sin(t * 1.48) + 0.021 * wink + 0.023 * gazeY,
    };
    shape(state);
    look(state);
    grin(state);
    h.rotation.set(
      0.011 + 0.035 * sin(t * 1.732) - 0.042 * laugh - 0.063 * gazeY,
      0.183 + 0.096 * sin(0.901 * t) - 0.082 * wink + 0.116 * gazeX,
      -0.066 + 0.078 * cos(1.27 * t) + 0.163 * wink,
      'YXZ',
    );
    return state;
  }
  return {
    node: h,
    express,
    react: () => {
      touched = last;
    },
  };
}
