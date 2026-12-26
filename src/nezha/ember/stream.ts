import * as T from 'three';
import { refreshNormals } from './normals';
import {
  type Animator,
  type Parent,
  type Point,
  group,
  mesh,
  grid,
  vec,
  curve,
  texture,
  sample,
  sin,
  cos,
  smoothstep,
  clamp,
  TAU,
  PI,
} from '../sculpt';
import { randomSource } from '../finish';
import { fabric } from './materials';
import { at } from './space';

interface Drape {
  path: [number, number, number, number, number][];
  seed: number;
  small?: boolean;
  gold?: boolean;
}

// Each station gives the centre, cut half-width and roll of the cloth.
// The two long ends pass around the back of the shoulders before peeling
// away from one another. Three shorter ties grow from the waist knot.
const streamers: Drape[] = [
  {
    seed: 1.1,
    path: [
      [501, 442, -62, 20, 0.31],
      [426, 409, -69, 24, 1.284],
      [369, 351, -118, 38, 2.57],
      [247, 358, -136, 33, 3.46],
      [121, 279, -117, 36, 4.3],
      [4, 251, -99, 61, 5.63],
      [-159, 227, -23, 39, 6.5],
      [-306, 242, 64, 33, 7.42],
      [-366, 407, 137, 48, 8.92],
      [-269, 578, 209, 52, 10.22],
      [-114, 723, 253, 37, 10.75],
      [1, 942, 357, 99, 11.76],
      [146, 1122, 351, 98, 12.74],
      [324, 1214, 261, 91, 13.115],
      [478, 1370, 133, 73, 13.81],
      [529, 1596, -59, 4, 15.19],
    ],
  },
  {
    seed: 3.9,
    path: [
      [501, 442, -62, 20, -0.31],
      [589, 461, -132, 24, 0.56],
      [721, 366, -158, 32, -0.798],
      [846, 301, -166, 39, -2.021],
      [1004, 271, -110, 52, -2.63],
      [1072, 143, -43, 53, -3.51],
      [997, 24, -83, 74, -3.91],
      [868, -123, -203, 62, -5.65],
      [678, -89, -313, 49, -6.88],
      [462, 42, -341, 38, -7.88],
      [301, 37, -259, 43, -8.24],
      [141, 99, -69, 56, -9.36],
      [13, 272, 83, 65, -10.13],
      [-131, 391, 172, 39, -11.28],
      [-255, 363, 241, 13, -12.34],
      [-164, 265, 323, 4, -13.21],
    ],
  },
  {
    seed: 6.7,
    path: [
      [547, 612, -95, 17, 0.233],
      [571, 619, -243, 24, 1.161],
      [683, 574, -347, 31, 2.48],
      [823, 577, -283, 34, 3.99],
      [973, 575, -148, 64, 5.48],
      [1143, 652, -71, 69, 6.14],
      [1292, 716, -15, 49, 7.72],
      [1486, 699, 44, 52, 8.86],
      [1562, 562, 39, 38, 10.168],
      [1412, 489, -81, 33, 11.594],
      [1315, 606, -220, 44, 12.718],
      [1376, 801, -384, 31, 13.79],
      [1296, 953, -425, 3, 15.05],
    ],
  },
  {
    small: true,
    seed: 1.8,
    path: [
      [566, 622, 29, 10, 0.22],
      [561, 650, 124, 19, 0.08],
      [542, 700, 214, 24, -1.33],
      [506, 751, 277, 21, -2.63],
      [454, 826, 258, 16, -3.79],
      [471, 873, 249, 2, -5.23],
    ],
  },
  {
    small: true,
    seed: 0.18,
    path: [
      [565, 623, 28, 12, 0.13],
      [580, 664, 88, 14, 0.76],
      [550, 716, 172, 13, 1.07],
      [508, 743, 238, 13, 2.33],
      [470, 791, 200, 7, 3.46],
      [490, 837, 213, 1, 4.13],
    ],
  },
  {
    small: true,
    gold: true,
    seed: 4.12,
    path: [
      [570, 624, 31, 9, 0.12],
      [619, 670, 108, 11, -0.28],
      [656, 718, 128, 9, -1.32],
      [712, 774, 129, 11, -2.43],
      [763, 804, 149, 8, -2.71],
      [843, 828, 161, 1, -4.05],
    ],
  },
];

function gauze(gold: boolean, focus: { value: number }) {
  const mat = fabric(gold ? '束发金绦' : '混天绫 · 朱纱', 0xffffff, 0.713);
  const random = randomSource(gold ? 681 : 571);
  mat.map = texture(384, 1536, (c) => {
    c.fillStyle = gold ? '#d47d2d' : '#be2116';
    c.fillRect(0, 0, 384, 1536);
    for (let i = 0; i < 680; i++) {
      c.beginPath();
      const x = 384 * random();
      c.moveTo(x, 0);
      c.bezierCurveTo(x + 12 * random() - 6, 585, x + 6 * random() - 3, 973, x, 1536);
      c.strokeStyle = i % 2 ? 'rgba(65,4,1,.079)' : 'rgba(253,152,47,.073)';
      c.lineWidth = 0.54 + 2 * random();
      c.stroke();
    }
    // Weave across the warp, leaving individual strands near the frayed edge.
    for (let i = 0; i < 26000; i++) {
      const x = random() * 384,
        y = random() * 1536;
      c.fillStyle = i % 2 ? 'rgba(255,176,92,.135)' : 'rgba(54,9,4,.15)';
      c.fillRect(x, y, 0.23 + random() * 1.53, 1 + random() ** 4 * 37);
    }
    for (let i = 0; i < 220; i++) {
      const x = 192 + (i % 2 ? -1 : 1) * (164 + 28 * random());
      c.beginPath();
      c.moveTo(x, 0);
      c.bezierCurveTo(x + 54 * random() - 27, 515, x + 42 * random() - 21, 974, x, 1536);
      c.lineWidth = 0.45 + 0.862 * random();
      c.strokeStyle = i % 3 ? 'rgba(250,144,46,.19)' : 'rgba(63,4,0,.25)';
      c.stroke();
    }
    // Low contrast woven cloud scrolls, wrapped at the selvage.
    for (let j = 0; j < 8; j++) {
      c.save();
      c.translate(192, j * 192);
      if (j % 2) c.scale(-1, 1);
      c.beginPath();
      c.moveTo(-128, 192);
      c.bezierCurveTo(-117, 93, 96, 127, 129, 0);
      c.bezierCurveTo(94, 78, -114, -32, -86, 68);
      c.bezierCurveTo(-74, 95, 7, 66, -1, 38);
      c.bezierCurveTo(-4, 31, -17, 25, -41, 40);
      c.lineWidth = 3.6;
      c.strokeStyle = 'rgba(255,177,91,.173)';
      c.stroke();
      c.restore();
    }
    for (const x of [6, 12, 371, 377]) {
      c.fillStyle = 'rgba(255,174,72,.35)';
      c.fillRect(x, 0, 1.4, 1536);
    }
  });
  mat.map.wrapT = T.RepeatWrapping;
  mat.vertexColors = true;
  mat.transparent = !gold;
  mat.forceSinglePass = true;
  // Resolve the nearest fold even when two overlapping triangles belong
  // to one draw call. Mesh-level transparent sorting cannot separate them.
  mat.depthWrite = true;
  if (!gold) mat.userData.solidWeave = true;
  mat.opacity = gold ? 1 : 0.949;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.focus = focus;
    shader.fragmentShader =
      'uniform float focus;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
       // A close portrait can look through a foreground loop of silk.
       // Only dissolve the fold nearer than the face, not the backdrop.
       float front=focus-vViewPosition.z;
       float nearSilk=1.-smoothstep(1.94,3.46,front);
       float farSilk=1.-.786*smoothstep(3.381,6.24,front);
       diffuseColor.a*=mix(nearSilk,farSilk,smoothstep(23.,42.,focus));
       float rim=pow(1.-abs(dot(normal,normalize(vViewPosition))),2.);
       vec3 sun=normalize(mat3(viewMatrix)*vec3(-.49,.63,-.78));
       float backlit=clamp(dot(-sun,normalize(vViewPosition)),0.,1.);
       float lit=abs(dot(normal,sun));
       float gauze=abs(2.*vMapUv.x-1.);
       float thin=smoothstep(.69,1.,gauze);
       float gaps=.5+.5*sin(vMapUv.x*547.+1.34*sin(vMapUv.y*21.));
       diffuseColor.a*=1.-thin*(.69+.21*gaps);
       if(diffuseColor.a<.024)discard;
       vec3 transmitted=vec3(1.51,.259,.026)*diffuseColor.r;
       totalEmissiveRadiance+=diffuseColor.rgb*(.192+.176*rim+.124*lit)
          +transmitted*(.34+.786*thin)*(.1+backlit*lit*.83);`,
      );
  };
  return mat;
}

export function stream(parent: Parent, animate: Animator[]) {
  const g = group(parent, '混天绫');
  const focus = { value: 50 };
  const cloth = gauze(false, focus),
    gold = gauze(true, focus);
  for (const [arm, { path, small, seed, gold: yellow }] of streamers.entries()) {
    const spline = curve(path.map(([x, y, z]): Point => at(x, y, z)));
    const widths = path.map((a) => a[3]),
      rolls = path.map((a) => a[4]);
    const cols = small ? 16 : 36,
      rows = small ? 93 : 336;
    const geo = grid(
      cols,
      rows,
      () => vec(),
      (u, v) => {
        const ridge =
          1 + 0.107 * cos(39 * u + 17 * v) + 0.064 * cos(61 * u - 20 * v) + 0.058 * cos(113 * u + 9 * v);
        const edge = 1 + 0.276 * Math.pow(2 * u - 1, 8);
        return new T.Color(0xfff6db).multiplyScalar(
          ridge * edge * (0.78 + 0.206 * sin(v * 18 + seed) + 0.095 * cos(33 * v)),
        );
      },
    );
    const { position, uv } = geo.attributes;
    const steps = small ? 1.6 : spline.getLength() / 438;
    for (let j = 0; j < uv.count; j++) uv.setY(j, uv.getY(j) * steps);
    const obj = mesh(g, yellow ? gold : cloth, geo);
    obj.frustumCulled = false;
    // Large translucent veils transmit sunlight. The narrow waist knots
    // and ribbons still cast contact shadows onto the trousers.
    obj.castShadow = !!small;
    obj.onBeforeRender = (_, scene) => {
      focus.value = scene.userData.portraitFocus ?? 50;
    };
    const frames = Array.from({ length: rows + 1 }, (_, i) => {
      const v = i / rows;
      return {
        p: spline.getPoint(v),
        width: sample(widths, v),
        angle: sample(rolls, v),
        center: vec(),
        axis: vec(),
        limit: 1,
      };
    });
    // Transport the width along the rest curve. Projecting a fixed axis
    // onto a tangent parallel to it would otherwise turn silk inside out.
    const turnFrame = new T.Quaternion();
    const axis = vec(0, 0, 1);
    const phases: number[] = [];
    const rest = frames.map((_, i) => {
      const tangent = frames[Math.min(rows, i + 1)].p
        .clone()
        .sub(frames[Math.max(0, i - 1)].p)
        .normalize();
      const side = vec().crossVectors(axis, tangent);
      if (side.lengthSq() < 0.000001) side.set(0, 1, 0);
      return { tangent, preferred: side.normalize(), across: vec() };
    });
    let phase = 0;
    for (let i = 0; i <= rows; i++) {
      const { tangent, across, preferred } = rest[i];
      if (i === 0) across.copy(preferred);
      else {
        turnFrame.setFromUnitVectors(rest[i - 1].tangent, tangent);
        across.copy(rest[i - 1].across).applyQuaternion(turnFrame);
      }
      const delta =
        Math.atan2(vec().crossVectors(across, preferred).dot(tangent), across.dot(preferred)) - phase;
      phase += delta - PI * Math.round(delta / PI);
      phases.push(phase);
    }
    const window = small ? 8 : 19;
    for (let i = 0; i <= rows; i++) {
      let sum = 0,
        w = 0;
      for (let k = -window; k <= window; k++) {
        const weight = 1 + cos((PI * k) / window);
        sum += phases[clamp(i + k, 0, rows)] * weight;
        w += weight;
      }
      rest[i].across.applyAxisAngle(rest[i].tangent, sum / w);
    }
    const across = vec(),
      normal = vec(),
      p = vec(),
      diff = vec();
    const seam = vec();
    const edges = Array.from({ length: cols + 1 }, (_, i) => {
      const u = (2 * i) / cols - 1;
      return { u, rim: Math.pow(u, 6), cut: 0.793 * u * u - 0.351 * u };
    });
    animate.push((t) => {
      for (let j = 0; j <= rows; j++) {
        const v = j / rows;
        const { p, center } = frames[j];
        const gust = TAU * v * (small ? 1.14 : 2.92) - 1.951 * t + seed;
        const lift = smoothstep(v, 0, 0.139);
        const amp = (small ? 13 : 36) * lift * (0.39 + 0.61 * v);
        center.copy(p);
        center.x += amp * sin(gust);
        center.y += amp * 0.68 * cos(gust * 1.286);
        center.z += amp * 1.5 * sin(gust - 0.632);
      }
      // Limit the inner selvage at tight bends by the local curvature.
      // Otherwise a wide strip can double back onto itself at a sharp turn.
      for (let j = 0; j <= rows; j++) {
        frames[j].axis
          .subVectors(frames[Math.min(j + 1, rows)].center, frames[Math.max(j - 1, 0)].center)
          .normalize();
      }
      for (let j = 1; j < rows; j++) {
        const frame = frames[j];
        const arc = frames[j - 1].center.distanceTo(frames[j + 1].center);
        const turn = diff.subVectors(frames[j + 1].axis, frames[j - 1].axis).length();
        frame.limit = clamp((0.79 * arc) / Math.max(0.001, turn * frame.width), 0.294, 1);
      }
      for (let j = 0; j <= rows; j++) {
        const v = j / rows,
          { width: span, angle, center, axis: forward } = frames[j];
        let envelope = 0;
        for (let l = -3; l <= 3; l++) envelope += frames[clamp(j + l, 0, rows)].limit;
        const width =
          span * (envelope / 7) * (1 + 0.073 * sin(43 * v + seed) + 0.032 * sin(98 * v - 2.47 * t));
        const gust = TAU * v * (small ? 1.56 : 4.301) - 2.168 * t + seed;
        turnFrame.setFromUnitVectors(rest[j].tangent, forward);
        across
          .copy(rest[j].across)
          .applyQuaternion(turnFrame)
          .applyAxisAngle(
            forward,
            angle + 0.53 * smoothstep(v, 0.04, 0.43) * sin(gust * 0.816) + 0.136 * sin(gust * 1.91),
          );
        normal.crossVectors(forward, across);
        const swelling = sin(gust * 0.783);
        const taper = clamp((v - 0.93) / 0.07, 0, 1) * width;
        for (let i = 0; i <= cols; i++) {
          const { u, rim, cut: factor } = edges[i];
          const fold = gust + 0.62 * sin(4.6 * u + gust * 0.716);
          const fray = rim * (0.047 * sin(gust * 3.3 + u * 16) + 0.024 * cos(gust * 7.64 - u * 17.7));
          const ridge =
            0.171 * sin(u * 6.88 + fold + 1.44 * sin(v * 32.41)) +
            0.078 * cos(13.6 * u - fold * 0.7 + 1.18 * sin(v * 51.78 - u)) +
            0.037 * sin(u * 26 + fold + 1.71 * cos(v * 118.41)) +
            0.0092 * cos(u * 42.5 - fold + 3.4 * sin(v * 173.4 + 4.24 * u)) +
            fray;
          const belly = width * (ridge + 0.261 * cos(u * PI + 0.26 * gust) * swelling + 0.188 * u * u);
          const cut = taper * factor;
          p.copy(center)
            .addScaledVector(across, (u + 0.84 * fray) * width)
            .addScaledVector(normal, belly)
            .addScaledVector(forward, cut);
          // The two halves rotate in opposite directions. Ease both edges
          // into the same pleated section across the shoulder blades.
          if (arm < 2 && v < 0.035) {
            const q = arm === 0 ? -u : u;
            const fluting = 1.7 * sin(7.1 * q) + 0.58 * cos(12.6 * q) + 0.36 * sin(3.8 * t + q * 4);
            seam.set(7.37 * q + 0.42 * fluting, 15.74 * q, -3.51 * q + 0.89 * fluting).add(center);
            p.lerp(seam, 1 - smoothstep(v, 0, 0.035));
          }
          position.setXYZ(j * (cols + 1) + i, p.x, p.y, p.z);
        }
      }
      position.needsUpdate = true;
      refreshNormals(geo);
    });
  }
  return g;
}
