import { fibreCloud } from './gaussians';
import * as T from 'three';
import {
  type Parent,
  type Animator,
  grid,
  mesh,
  group,
  TAU,
  PI,
  sin,
  cos,
  vec,
  lerp,
  smoothstep,
  sample,
  paint,
  texture,
} from '../sculpt';
import { randomSource } from '../finish';
import { surface, width, hairline } from './features';
import { seal } from './space';
import { type HairLight, hairLight, lightingGLSL } from './hairLight';

function scalp(a: number, v: number) {
  const y = hairline(a) + 2.35 + 1.53*cos(16*a)*cos(7*a);
  const h = lerp(y, 68.98, Math.sin(PI * 0.5 * v)),
    x = width(h) * sin(a);
  const roll = smoothstep(v, 0, 0.15);
  const embed=1-smoothstep(v,0,.126);
  return vec(x * (1.001 + 0.021 * roll)-.91*sin(a)*embed, h + 4.56 * v, surface(x, h, cos(a) >= 0) * (1.002 + 0.033 * roll)-1.21*cos(a)*embed);
}

// A longitudinal fine-fibre map on the larger bundles. Flyaways are
// sub-millimetre meshes extending beyond the perimeter of the groom.
function filament(illumination: HairLight) {
  const random = randomSource(233);
  const map = texture(512, 1024, (c) => {
    c.fillStyle = '#6d5c59';
    c.fillRect(0, 0, 512, 1024);
    for (let j = -10; j < 612; j++) {
      const x = j * 0.88;
      const k = random() * 18,
        l = 91 + random() ** 2 * 163;
      c.strokeStyle = 'rgb(' + l + ',' + 0.932 * l + ',' + 0.922 * l + ')';
      c.lineWidth = 0.86 + random() * 1.87;
      c.beginPath();
      for (let i = 0; i < 41; i++) {
        c.lineTo(x + 2 * sin(i * 0.18 + k) + 2.7 * sin(i * 0.28 + j * 0.09), i * 26);
      }
      c.stroke();
    }
  });
  map.wrapS = map.wrapT = T.RepeatWrapping;
  const mat = paint('流焰发束', 0xffffff, 0.728);
  mat.map = map;
  mat.bumpMap = map;
  mat.bumpScale = 0.00048;
  mat.vertexColors = true;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, illumination.uniforms);
    shader.vertexShader =
      lightingGLSL +
      '\nattribute vec3 strand;\nvarying vec3 hairReflection;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
       #include <begin_vertex>
       vec3 toEye=-(modelViewMatrix*vec4(position,1.)).xyz;
       vec3 eyeHead=normalize((isOrthographic?vec3(0.,0.,1.):normalize(toEye))*mat3(modelViewMatrix));
       hairReflection=strandLight(position,strand,eyeHead,color,0.);
    `,
      );
    shader.fragmentShader =
      'varying vec3 hairReflection;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `outgoingLight=outgoingLight*.615+hairReflection*(.34+.838*texture2D(map,vMapUv).rgb);
       #include <opaque_fragment>`,
      );
  };
  return mat;
}
// Taper individual dark roots on both sides of the cap edge. They stay
// visible at profile angles as well as in exports without the splat pass.
function sideburns(parent: Parent) {
  const rand = randomSource(4303);
  const pos: number[] = [],
    uv: number[] = [],
    indices: number[] = [],
    col: number[] = [];
  const soft = paint('胎发', 0xffffff, 0.689);
  soft.vertexColors = true;
  for (let i = 0; i < 2186; i++) {
    const a = (rand() - 0.5) * (i < 1305 ? 2.86 : TAU);
    const edge = hairline(a);
    const top = Math.min(64, edge + 10 + rand() * 13.5);
    const span = rand(),
      curvature = (0.082 + 0.235 * rand()) * sin(a + 0.298) + 0.181 * (rand() - 0.5);
    const start = edge + .22 - 6.51 * span ** 2 - (1.436 * cos(27 * a) + 1.204 * sin(46 * a)) * sin(6 * a);
    const r = 0.042 + 0.158 * rand() ** 1.44;
    const shade = new T.Color(0x301b19).multiplyScalar(0.344 + 0.75 * rand() ** 2);
    const twist = TAU * rand();
    const row = 13,
      root = pos.length / 3;
    for (let j = 0; j <= row; j++) {
      const v = j / row;
      const f = smoothstep(v, 0, 0.468) * (1 - smoothstep(v, 0.7, 1));
      const h = lerp(start, top, v);
      const diameter = 0.008 + f * r;
      for (let k = 0; k < 3; k++) {
        const theta =
          a + v * curvature + 0.011 * sin(6.7 * v + twist) + (diameter * (k - 1)) / Math.max(10, width(h));
        const x = width(h) * sin(theta);
        const clearance = .062+v * (2.32 + 2.02 * span) + 0.421 * (k === 1 ? diameter : 0);
        const z = surface(x, h, cos(theta) >= 0);
        pos.push(x + sin(theta) * clearance, h, z + cos(theta) * clearance);
        const val = (k === 1 ? 1.16 : 0.784) * (0.78 + 0.26 * sin(7 * v + twist));
        col.push(shade.r * val, shade.g * val, shade.b * val);
        uv.push(k / 2, v);
        if (!k || !j) continue;
        const q = root + j * 3 + k;
        indices.push(q - 4, q - 3, q - 1, q - 1, q - 3, q);
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(col, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  mesh(parent, soft, geo).castShadow = false;
}

export function groom(face: Parent, actions: Animator[]) {
  const g = group(face, '冲天发');
  const under = paint('发根', 0x1c100f, 0.741);
  mesh(
    g,
    under,
    seal(
      grid(224, 34, (u, v) => scalp(TAU * u, v)),
      224,
    ),
  );
  sideburns(g);
  const random = randomSource(565);
  const illumination = hairLight();
  const fibres = fibreCloud(illumination),
    fur = randomSource(410);
  const black = new T.Color(0x231c1f),
    red = new T.Color(0x39211c);
  const tangents: number[] = [];
  const xyz: number[] = [],
    indices: number[] = [],
    shade: number[] = [],
    uv: number[] = [];
  const shifts: number[] = [],
    subpixel: number[] = [];
  // Give the locks a common sweep while allowing neighbouring tufts
  // to part. Apply the same rest shape to the transmission grid and wisps.
  function sweep(p: T.Vector3) {
    const s = smoothstep(p.y, 51, 231);
    const phase = 0.046 * p.y + 0.016 * p.z - 0.009 * p.x;
    const tip = smoothstep(p.y, 174, 288);
    const lee = 1 - smoothstep(p.z, -83, -20);
    return vec(
      p.x + s * (6 + 11.7 * sin(phase)) + tip * (33 + 23.6 * cos(p.x * 0.028)),
      p.y + s * 3.3 * cos(phase) - tip * (lee * 21 + (0.7 - smoothstep(p.x, -95, 97)) * 34 + 9.62),
      p.z - s * 6.3 * sin(1.16 * phase),
    );
  }
  function bundle(
    path: T.Vector3[],
    sizes: number[],
    phase: number,
    value: number,
    fine: boolean,
    spray: boolean,
  ) {
    const spline = new T.CatmullRomCurve3(path.map(sweep));
    const rows = fine ? 39 : 50,
      cols = fine ? 3 : 11;
    const frame = spline.computeFrenetFrames(rows, false);
    const twist = 1.88 * (random() - 0.5);
    const depth = fine ? 0.91 : 0.477 + random() * 0.37;
    const tint = black
      .clone()
      .lerp(red, 0.1 * random() ** 2)
      .multiplyScalar(value);
    const bright = 0.042 * random() + 0.42 * random() ** 4;
    const soft = fine && sizes[0] < 0.1;
    const ink = soft ? subpixel : indices;
    if (!fine && sizes[0] < 8) {
      const guides = 39;
      const arc = Array.from({ length: rows + 1 }, (_, j) => spline.getPointAt(j / rows));
      // Distribute fine strands around the whole cross section. The root
      // follows the surface and the tips fly free near the last control.
      for (let k = 0; k < guides; k++) {
        const a = (TAU * k) / guides + 0.13 * fur(),
          b = fur() * TAU,
          free = k % 8 === 0;
        const radial = 0.949 + 0.332 * fur();
        const pigment = 0.076 + 0.83 * fur() ** 2;
        const r = 0.138 + 0.241 * fur();
        const lift = free ? 4 + 21 * fur() : fur() * 4;
        const end = 0.83 + 0.17 * fur(),
          start = fur() * 0.16;
        let prev = vec();
        for (let j = 0; j <= rows; j++) {
          const v = j / rows,
            core = arc[j];
          const w = Math.max(0, sample(sizes, v));
          const roll = a + phase + v * twist + 0.38 * sin(v * 7 + b) + 0.193 * sin(10 * v + phase);
          const offset = w * (radial + 0.058 * sin(18 * v + b)) + lift * smoothstep(v, 0.44, 0.98);
          const p = core
            .clone()
            .addScaledVector(frame.normals[j], offset * cos(roll))
            .addScaledVector(frame.binormals[j], offset * depth * sin(roll));
          if (j > 0 && v > start && v < end) {
            const fade = smoothstep(v, start, start + 0.16) * (1 - smoothstep(v, end - 0.17, end));
            const wind = smoothstep(p.y, 38, 249),
              delay = v * 3.63 + phase * 0.349;
            const rgb = black
              .clone()
              .lerp(red, 0.22 + 0.437 * pigment)
              .multiplyScalar(0.63 + 0.698 * pigment + 0.14 * cos(16 * v + b) + 0.081 * sin(5 * v + a + b));
            fibres.segment(
              prev,
              p,
              r,
              rgb,
              (0.21 + 0.43 * pigment) * fade,
              vec(wind * 7.4 * sin(delay), wind * 7.4 * cos(delay), wind * 11.6),
            );
          }
          prev = p;
        }
      }
    }
    const root = xyz.length / 3;
    let prev = vec();
    for (let j = 0; j <= rows; j++) {
      const v = j / rows;
      const p = spline.getPointAt(v);
      const w = Math.max(0.021, sample(sizes, v));
      const wind = smoothstep(p.y, 38, 249);
      const edge = smoothstep(v, 0.53, 1);
      if (!fine) illumination.sample(p, w);
      const c = tint.clone().lerp(red, 0.186 * edge + 0.28 * bright * wind);
      const gain = (spray ? 1.09 : fine ? 0.943 : 1.01) * (0.717 + 0.28 * value);
      const u = frame.normals[j],
        b = frame.binormals[j];
      const delay = v * 3.63 + phase * 0.349;
      if (soft && j) {
        const density = spray ? 1.11 : 0.96;
        const tint = c.clone().multiplyScalar(gain * density);
        fibres.segment(
          prev,
          p,
          Math.max(0.143, 0.59 * w),
          tint,
          0.821 * smoothstep(w, 0.015, 0.297),
          vec(wind * 7.4 * sin(delay), wind * 7.4 * cos(delay), wind * 11.6),
        );
      }
      prev = p;
      for (let i = 0; i <= cols; i++) {
        const a = (TAU * i) / cols,
          roll = a + v * twist + phase;
        const r = w * (1 + 0.065 * sin(4 * a + phase + 3 * v) + 0.058 * sin(a * 8 + v));
        const pt = p
          .clone()
          .addScaledVector(u, r * cos(roll))
          .addScaledVector(b, r * depth * sin(roll));
        xyz.push(pt.x, pt.y, pt.z);
        tangents.push(...frame.tangents[j].toArray());
        const grad = gain * (fine ? 1 : 0.77 + 0.21 * sin(a * 2 + phase) + 0.074 * sin(a * 5 + phase));
        shade.push(c.r * grad, c.g * grad, c.b * grad);
        uv.push((i / cols) * 0.297 + 0.11 * phase, v);
        shifts.push(wind * 7.4 * sin(delay), wind * 7.4 * cos(delay), wind * 11.6);
        if (i && j) {
          const q = root + j * (cols + 1) + i;
          ink.push(q - cols - 2, q - cols - 1, q - 1, q - 1, q - cols - 1, q);
        }
      }
    }
  }
  // A guide controls the curl of a group, with root placement and lift
  // varying within that group. Separate guides around the skull preserve
  // the silhouette at the nape and temples when the head turns.
  const curls = [
    [
      [1, 85, 54],
      [20, 129, 59],
      [74, 165, 42],
      [73, 205, 31],
      [65, 220, 12],
      [86, 245, 7],
      [93, 269, 20],
    ],
    [
      [39, 82, 46],
      [75, 127, 57],
      [132, 150, 26],
      [159, 185, 8],
      [158, 224, -7],
      [176, 252, -2],
      [166, 305, 9],
    ],
    [
      [63, 85, 18],
      [101, 106, 25],
      [142, 122, 20],
      [158, 152, 11],
      [180, 170, 13],
      [202, 181, 32],
      [222, 171, 43],
    ],
    [
      [59, 91, -18],
      [77, 117, -50],
      [105, 134, -71],
      [137, 157, -82],
      [164, 189, -83],
      [175, 203, -67],
      [206, 212, -62],
    ],
    [
      [54, 85, -46],
      [87, 124, -59],
      [99, 163, -76],
      [89, 193, -78],
      [133, 221, -63],
      [132, 258, -37],
      [166, 290, -21],
    ],
    [
      [22, 87, -79],
      [37, 121, -92],
      [92, 148, -98],
      [102, 175, -87],
      [87, 201, -83],
      [84, 234, -79],
      [98, 249, -66],
    ],
    [
      [-15, 83, -73],
      [-7, 126, -94],
      [30, 164, -94],
      [52, 191, -80],
      [42, 217, -66],
      [29, 246, -69],
      [48, 253, -78],
    ],
    [
      [-40, 86, -62],
      [-35, 127, -73],
      [1, 165, -64],
      [6, 185, -53],
      [-22, 202, -37],
      [-24, 214, -16],
      [-13, 226, 3],
    ],
    [
      [-60, 87, -21],
      [-64, 126, -38],
      [-44, 153, -51],
      [-18, 175, -31],
      [-1, 184, -20],
      [-17, 207, -13],
      [-34, 224, -15],
    ],
    [
      [-64, 87, 14],
      [-60, 118, 22],
      [-23, 165, 32],
      [-9, 173, 26],
      [-4, 203, 19],
      [-22, 230, 17],
      [-23, 251, 26],
    ],
    [
      [-37, 85, 43],
      [-32, 117, 56],
      [1, 149, 57],
      [21, 171, 42],
      [11, 200, 28],
      [19, 230, 20],
      [47, 244, 16],
    ],
  ];
  for (let i = 0; i < 77; i++) {
    const guide = Math.floor(i / 7);
    const side = (i % 7) - 3;
    const a = ((guide + side / 7) / 11) * TAU;
    const x = sin(a),
      z = cos(a),
      r = scalp(a, 0),
      c = scalp(a, 0.236);
    r.x *= 0.943;
    r.z *= 0.961;
    r.y += 4.37 + 1.3 * random();
    c.x *= 0.984;
    c.z *= 0.987;
    const dr = random() * TAU,
      w = 0.803 + 0.384 * random();
    const path = [r, c, vec(58 * x + 3 * sin(dr), 69 + 6 * z, 56 * z - 10)];
    const fan = side * 0.277;
    const variance = 0.028 * random() + 0.079 * cos(dr) + 0.023 * fan;
    for (const [k, [X, Y, Z]] of curls[guide].entries()) {
      const part = k / 6;
      const sway = dr + part * 4.52;
      const loose = 6 + 4 * sin(3.7 * part) + 5.27 * part;
      const lift = part * variance * Y;
      path.push(
        vec(
          X + z * fan * (14 - 8 * part) + loose * sin(sway) + part * 8 * fan,
          Y + lift + 4 * cos(sway + 0.234),
          Z - x * fan * (15 - 7 * part) + loose * cos(sway * 0.92) + part * 12 * sin(dr),
        ),
      );
    }
    const sizes = [0.18, 4.51, 11.25, 13.76, 13.18, 11.92, 10.54, 7.4, 4.86, 2.46, 1.18, 0.017].map(
      (n) => n * w,
    );
    bundle(path, sizes, dr, 0.82 + random() * 0.77, false, false);
    const count = 7;
    for (let j = 0; j < count; j++) {
      const b = (j / count) * TAU,
        side = sin(b),
        dorsal = cos(b);
      const spread = random() ** 2,
        free = j % 4 === 0;
      const sprig = path.map((p, k) => {
        const v = k / (path.length - 1),
          s = smoothstep(v, 0, 0.25);
        const d = 10.46 * w * s * (1 + (0.094 + 0.84 * spread) * v) + (free ? 15 : 1) * v * v;
        return p
          .clone()
          .add(
            vec(d * sin(b + v * 3.17), v * 12 * dorsal + d * sin(k * 0.4 + b) * 0.244, d * cos(b + v * 2.11)),
          );
      });
      const p = sprig[sprig.length - 1];
      if (free) sprig.push(p.clone().add(vec(23 * side, 20 + 8 * dorsal, 24 * sin(dr + b))));
      const size = (0.304 + random() ** 2 * 0.96) * (free ? 0.49 : 1.03);
      bundle(
        sprig,
        [0.042, size, size, size * 0.871, size * 0.69, size * 0.38, 0.019],
        b + dr,
        0.64 + random() * 0.939,
        true,
        free && random() > 0.561,
      );
    }
  }
  // Short, tapered locks at the temples break up the contour around
  // the forehead. Their roots stay under the cap throughout the motion.
  for (const s of [-1, 1]) {
    const start = scalp(s * 0.526, 0);
    for (let i = 0; i < 24; i++) {
      const d = random(),
        a = d * 2.43,
        k = d * 4;
      const p = scalp(s * (0.471 + d * 0.52), 0.088);
      const tip = vec(s * (44 + 1.07 * k + 4.5 * random()), 32 - 15 * d + 6.6 * random(), 19 + 3.14 * k);
      bundle(
        [
          p.clone().add(vec(-1 * s, 6, -2)),
          p,
          vec(s * (32 + 2.68 * k), 39 + 5.13 * sin(a), start.z + 3.59),
          vec(s * (39.7 + 1.41 * k), 39 - 4.83 * d, 34.11 + 1.31 * k),
          tip,
          tip.clone().add(vec(s * (1.86 + 0.72 * k), 4 - 11 * d - 6.9 * random(), -3.3 - 0.21 * k)),
        ],
        [0.062, 0.307, 0.411, 0.237, 0.119, 0.019],
        a,
        0.81 + 0.33 * random(),
        true,
        false,
      );
    }
  }
  // An underlayer closes the crown and gives the tips depth from behind.
  for (let i = 0; i < 24; i++) {
    const a = (TAU * i) / 24,
      x = cos(a),
      z = sin(a);
    const h = 169 + random() * 37;
    bundle(
      [
        vec(x * 32, 39, 33 * z),
        vec(42 * x + 6, 81, 42 * z - 4),
        vec(64 * x, 122, 53 * z - 16),
        vec(65 * x + 23, h * 0.716, 43 * z - 11),
        vec(49 * x + 63, h * 0.867, 48 * z - 15),
        vec(28 * x + 71, h, 31 * z - 14),
      ],
      [14, 18, 18, 11, 5, 0.01],
      a,
      0.75,
      false,
      false,
    );
  }
  // Baby hairs soften the temple edge. Their roots are embedded in the skin.
  for (let i = 0; i < 115; i++) {
    const a = (random() - 0.5) * 3.67;
    const p = scalp(a, 0.006);
    const dir = vec(sin(a), 0, cos(a));
    const length = 1 + random() ** 2 * 6;
    const q = p.clone().addScaledVector(dir, -0.87);
    q.y -= length;
    const m = scalp(a + 0.028, 0.22).addScaledVector(dir, 4);
    bundle(
      [q, p.addScaledVector(dir, 0.83), m, m.clone().add(vec(6 * sin(a), 18, 7 * cos(a)))],
      [0.035, 0.45, 0.81, 0.21],
      a,
      1.25,
      true,
      false,
    );
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 23; i++) {
      const a = side * (1.212 + random() * 0.27);
      const root = scalp(a, 0.226),
        twist = random();
      const path = [
        root,
        vec((48.1 + 2.8 * twist) * side, 6.7, 13.2 + twist * 7.4),
        vec(side * (49.3 + twist * 2.7), -9, 8.49 + 7.94 * twist),
        vec(
          side * (45.53 + twist * 5.7),
          -11 - twist * 21 - random() * 5,
          5.72 + twist * 6.55 + 3.21 * sin(i),
        ),
      ];
      bundle(path, [0.063, 0.6, 0.325, 0.01], a, 1.3, true, false);
    }
  }
  // Fine crown hairs fan away from the hairline. Their tapered, tangential
  // roots follow the facial surface before clearing the scalp.
  for (let i = 0; i < 1236; i++) {
    const a = (fur() - 0.5) * 3.22;
    const span = hairline(a);
    const start = span - 2.86 - 8.56 * fur() ** 2,
      end = span + 7 + fur() * 19;
    const dir = sin(a) * 0.249 + (fur() - 0.44) * 0.147;
    const wave = 0.7 + 0.47 * fur();
    const color = new T.Color(0x241513).multiplyScalar(0.42 + 1.14 * fur());
    const width0 = 0.083 + 0.129 * fur();
    let prev = vec();
    for (let j = 0; j <= 17; j++) {
      const v = j / 17,
        y = lerp(start, end, v);
      const angle = a + dir * v + 0.011 * sin(v * 5 + wave + a * 3);
      const x = width(y) * sin(angle);
      const p = vec(x, y, surface(x, y, cos(angle) >= 0));
      p.x += sin(angle) * (.213 + v * 4.313);
      p.z += cos(angle) * (.213 + v * 5.09);
      if (j)
        fibres.segment(prev, p, width0 * (0.56 + 0.44 * v), color, .887*smoothstep(v,0,.328), vec());
      prev = p;
    }
  }
  // Longer lit wisps lift off the hot crown. Each path is swept in three
  // dimensions and surrounded by a sparse group of individual fibres.
  const flyaway = [
    [
      [-51, 74, 43],
      [-66, 120, 30],
      [-43, 167, 35],
      [24, 211, 43],
      [17, 252, 23],
      [-23, 283, 21],
      [-28, 309, 16],
      [-8, 324, 11],
      [11, 315, 4],
    ],
    [
      [-43, 74, 38],
      [-68, 147, -13],
      [-37, 189, -34],
      [-22, 228, -46],
      [-47, 250, -56],
      [-65, 235, -64],
      [-61, 213, -68],
    ],
    [
      [-26, 103, 46],
      [-22, 157, 63],
      [18, 208, 61],
      [24, 249, 53],
      [-13, 277, 20],
      [-37, 289, -13],
      [-35, 306, -32],
    ],
    [
      [1, 99, 52],
      [-6, 141, 67],
      [31, 183, 59],
      [58, 203, 38],
      [62, 253, 34],
      [40, 288, 37],
      [52, 313, 42],
      [84, 312, 46],
      [96, 287, 50],
    ],
    [
      [23, 100, 49],
      [39, 162, 49],
      [87, 194, 38],
      [96, 230, 43],
      [83, 277, 43],
      [99, 305, 38],
      [131, 311, 27],
      [154, 278, 15],
      [138, 265, 8],
    ],
    [
      [32, 119, 25],
      [73, 153, 44],
      [107, 160, 59],
      [129, 185, 37],
      [134, 230, 19],
      [151, 258, 6],
      [137, 307, -6],
      [124, 318, -13],
    ],
    [
      [45, 119, 18],
      [80, 167, 15],
      [122, 157, 2],
      [154, 174, -19],
      [162, 217, -12],
      [186, 235, -6],
      [207, 216, -3],
      [197, 190, -13],
    ],
    [
      [34, 92, 39],
      [62, 122, 51],
      [83, 114, 65],
      [120, 108, 72],
      [154, 136, 42],
      [176, 143, 1],
      [186, 127, -12],
    ],
    [
      [-28, 111, -62],
      [-18, 178, -86],
      [39, 204, -88],
      [89, 240, -72],
      [74, 287, -53],
      [84, 306, -23],
      [113, 308, 8],
      [138, 285, 38],
    ],
    [
      [-20, 118, -51],
      [12, 163, -85],
      [57, 184, -118],
      [111, 169, -145],
      [131, 192, -151],
      [129, 244, -121],
      [146, 266, -99],
    ],
  ];
  for (const [i, coords] of flyaway.entries()) {
    const spline = new T.CatmullRomCurve3(coords.map(([x, y, z]) => sweep(vec(x, y, z))));
    const rows = 88,
      frames = spline.computeFrenetFrames(rows, false);
    const arc = frames.tangents.map((_, j) => spline.getPointAt(j / rows));
    const count = i === 1 || i === 6 || i === 7 ? 9 : 20;
    for (let k = 0; k < count; k++) {
      const a = TAU * fur(),
        pulse = TAU * fur();
      const offset = 1.67 + fur() ** 0.91 * (k % 7 === 0 ? 38 : 15),
        r = 0.115 + 0.163 * fur();
      const gain = (i === 7 ? 0.13 : i === 1 || i === 0 ? 0.446 : 0.263) * (0.091 + 2.28 * fur() ** 2);
      const end = 0.54 + 0.46 * fur();
      let prev = vec();
      for (let j = 0; j <= rows; j++) {
        const v = j / rows;
        if (v > end) break;
        const roll = a + v * 3.96 + 0.66 * sin(v * 9.24 + pulse) + 0.186 * sin(v * 17 + a);
        const p = arc[j]
          .clone()
          .addScaledVector(frames.normals[j], offset * cos(roll) + 1.22 * sin(v * 17 + pulse))
          .addScaledVector(frames.tangents[j], v * offset * (0.42 * sin(a) + 0.19 * sin(9.5 * v + pulse)))
          .addScaledVector(frames.binormals[j], offset * sin(roll));
        const intensity = (0.398 + 0.73 * sin(7.13 * v + pulse) ** 2) * (0.59 + 1.33 * sin(11 * v + i) ** 2);
        const tint = black
          .clone()
          .lerp(red, 0.39 + 0.134 * intensity)
          .multiplyScalar(0.76 + 0.49 * gain * intensity);
        const wind = smoothstep(p.y, 45, 271);
        const wave = vec(wind * 9 * cos(4 * v + i), wind * 8 * sin(4 * v + i), wind * 16);
        const opacity = smoothstep(v, 0.061, 0.42) * (1 - smoothstep(v, end - 0.281, end));
        if (j) fibres.segment(prev, p, r, tint, 0.59 * opacity, wave);
        prev = p;
      }
    }
  }
  // Small locks depart tangentially from a lower hairline. Their individual
  // fibres separate at the bend, rejoining the wind-blown crown higher up.
  for (let i = 0; i < 15; i++) {
    const a = (i - 7) * 0.128 + 0.023 * sin(11 * i);
    const s = sin(a),
      f = cos(a),
      drift = sin(2.6 * a + 0.194);
    const p = scalp(a, 0.012);
    const phase = i * 7.01,
      h = hairline(a);
    const tip = vec(
      57 * s + 13 * drift + 30 + 10 * sin(phase),
      135 + 34 * fur(),
      58 * f - 18 + 13.5 * cos(phase),
    );
    const path = [
      p.clone().add(vec(-1.15 * s, -3.76, -1.98 * f)),
      p.clone().add(vec(1.3 * s + 0.18, 0.32, 1.31 * f)),
      vec(p.x + 4.2 * s + 2 * drift, h + 6.15, p.z + 7.36 * f),
      vec(p.x + 10.76 * s + 3.9 * drift, h + 16.8, p.z + 10.78 * f + 1.5 * sin(phase)),
      vec(p.x + 17.4 * s + 4.52 * drift, h + 28, p.z + 12 * f + 5 * sin(phase)),
      vec(68 * s + 7 * drift + 3.12 * sin(phase), 84.1 + 5.6 * sin(phase), 66.7 * f - 7.53),
      vec(67 * s + 10 * drift + 7 * sin(phase), 105.6 + 9.4 * cos(phase), 74.1 * f - 15.19 + 10 * cos(phase)),
      tip,
    ];
    bundle(
      path,
      [0.043, 1.75, 3.79, 4.29, 6.83, 7.82, 4.07, 0.02],
      phase,
      0.97 + 0.363 * fur(),
      false,
      false,
    );
  }
  // Follow the changing width behind the ear. These tapered wisps hide
  // the edge of the cap without crossing the helix or changing the crest.
  // At the temple a short fan wraps around the ear. Flyaways continue
  // the sweep from the nape and break the tight silhouette in backlight.
  const wisp=randomSource(44569);
  for(const s of [-1,1]){
    for(let j=0;j<51;j++){
      const t=(j+wisp())/51;
      const a=s*(1.94+.49*t);
      const k=wisp(), m=wisp();
      const q=scalp(a,.13+.067*k);
      const p=scalp(a,.047);
      const ray=2.71*sin(15.31*t)+2.26*(k-.5);
      const spread=2.5+9.68*k**2;
      const y=-32.41-14.86*t;
      const z=-14.57-18.9*t+ray;
      bundle([
        q.clone().add(vec(-2*s,1,1)),p,
        vec(s*(40.85-6.61*t),y+9+ray,z-3.7),
        vec(s*(41.26-7.3*t+ray),y+1.25+ray,z-9.31),
        vec(s*(44.6-5.45*t+spread*.33),y-3.27+2.76*ray,z-13-spread*.4),
        vec(s*(46.3-3.89*t+spread+ray),y-.25+8*(m-.5)+3.38*ray,z-17.45-spread*.92),
      ],[.042,.172,.216,.167,.106,.012],j*.325,.78+1.34*k,true,false);
    }
    for(let j=0;j<56;j++){
      const u=(j+wisp())/56;
      const a=(.98+.86*u)*s;
      const p=scalp(a,.03),f=scalp(a,.121), k=wisp();
      const bend=15.1*u+1.74*k,r=sin(bend),o=4+9.76*wisp()**3;
      bundle([p.clone().add(vec(-s*1.47,-3.22,-1.31)),p,
        f.clone().add(vec(s*(2.47+2.2*k),1.41+2*r,1.2*cos(bend))),
        vec(s*(49.1+2.62*r+o*.241),34.65-17*u+4.3*r,28-39*u+3.18*k),
        vec(s*(53.54+o*.6+3.29*r),47.3-23.7*u+5.2*r,22-39*u+8.52*k),
        vec(s*(52.34+o+2.15*r),59.54-25.1*u+6.56*r,13-36*u+6.23*k)
      ],[.024,.128,.212,.168,.127,.014],bend,.883+1.05*k,true,false);
    }
  }
  const nape = randomSource(3724);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 51; i++) {
      const t = (i + nape()) / 51;
      const a = side * (2.212 + 0.891 * t);
      const root = scalp(a, 0.103 + nape() * 0.083);
      const bend = 0.97 + 0.74 * nape();
      const phase = 15.2 * t + 0.896 * nape();
      const reach = 5.24 + 6.4 * Math.abs(cos(phase)) + 5.51 * nape() - 3.31 * t;
      const offset = 2.3 * sin(phase) + 2.91 * (nape() - 0.5);
      const x = 0.956 * root.x + offset;
      const z = -28.2 - 13.2 * sin(1.571 * t) + 1.84 * cos(phase);
      const path = [
        root.clone().add(vec(-2 * side, 4, 2)),
        root.clone().add(vec(-1.6 * side * (1 - t), -3.34, 0.51)),
        vec(x - side * 1.83 * (1 - t), -33.6 + 4.26 * sin(phase), z - 1.73 - 1.34 * t),
        vec(x * 0.829, -40.8 - 3.7 * t, z - 0.8 * cos(phase)),
        vec(x * 0.829 + side * 2.36 * sin(phase), -44.31 - 0.61 * reach, z - 2.16 - 2.76 * t),
        vec(x * 0.821 + side * 4.73 * sin(phase + 0.45), -44.31 - reach, z - 6.75 - 3.27 * bend),
      ];
      bundle(
        path,
        [0.044, 0.347 * bend, 0.493 * bend, 0.388 * bend, 0.18 * bend, 0.012],
        phase,
        0.81 + 0.27 * nape(),
        true,
        false,
      );
    }
  }
  const sortFibres = fibres.build(g, actions);
  const geo = new T.BufferGeometry();
  // The solid filament equivalents remain available to glTF consumers.
  // The interactive renderer integrates subpixel filaments as Gaussians.
  geo.setIndex(indices.concat(subpixel));
  geo.setDrawRange(0, indices.length);
  const p = new T.Float32BufferAttribute(xyz, 3);
  geo.setAttribute('position', p);
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new T.Float32BufferAttribute(shade, 3));
  geo.setAttribute('strand', new T.Float32BufferAttribute(tangents, 3));
  geo.computeVertexNormals();
  const rest = p.array.slice(),
    wave = new Float32Array(shifts);
  mesh(g, filament(illumination), geo).userData.fullGroom = true;
  actions.push((t) => {
    const a = sin(t * 2.101),
      b = cos(t * 2.101) - 1,
      c = sin(t * 1.634),
      d = cos(t * 1.634) - 1;
    const lean = sin(t * 1.17);
    const dst = p.array;
    for (let i = 0; i < rest.length; i += 3) {
      dst[i] = rest[i] + a * wave[i] + b * wave[i + 1] + lean * wave[i + 2];
      dst[i + 1] = rest[i + 1] + 0.42 * (a * wave[i + 1] - b * wave[i]);
      dst[i + 2] = rest[i + 2] + c * wave[i + 1] + d * wave[i];
    }
    p.needsUpdate = true;
  });
  return (renderer: T.WebGLRenderer, camera: T.Camera, lights: T.DirectionalLight[]) => {
    illumination.update(g, lights);
    sortFibres(renderer, camera);
  };
}
