import * as T from 'three';
import { volume, type Joint } from '../volume';
import {
  type Parent,
  mesh,
  oval,
  ring,
  grid,
  TAU,
  group,
  vec,
  tuple,
  bell,
  clamp,
  cos,
  sin,
  sqrt,
  smoothstep,
} from '../sculpt';
import { joinWrist } from './wrist';
import { at, spot, around } from './space';
import { skin, brass, lightGold, nail, footSkin, fabric, burgundy } from './materials';

import { type Body, flight } from './anatomy';
import { physique } from './physique';
export const { hold, poleDirection } = flight;
const joint = (x: number, y: number, z: number, r: number): Joint => [...at(x, y, z), r];
function skinUV(geo: T.BufferGeometry) {
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.0066 * uv.getX(i), 0.0066 * uv.getY(i));
  return geo;
}
const base = new T.Color(0xe0a277),
  flush = new T.Color(0xc9674b);

export function torso(parent: Parent, rig: Body, prepared?: T.BufferGeometry) {
  const g = group(parent, '肩颈和双臂');
  const { arms, standing } = rig;
  const trunk = prepared ?? physique(rig);
  const figure = mesh(g, skin, trunk);
  const anchored = arms.map(({ shoulder }, i) => around(g, i ? '持枪臂' : '展臂', tuple(shoulder)));
  const grip = anchored[1],
    reach = anchored[0];
  const ringAt = arms[0].wrist;
  const bangle = group(reach.model, '乾坤圈', tuple(ringAt));
  bangle.quaternion.setFromUnitVectors(vec(0, 0, 1), ringAt.clone().sub(arms[0].elbow).normalize());
  ring(bangle, brass, [0, 0, 0], 18.16, 3.62);
  ring(bangle, lightGold, [0, 0, 1.3], 21.42, 0.58);
  ring(bangle, lightGold, [0, 0, -1.3], 21.42, 0.58);

  const palm = around(reach.model, '腕', tuple(ringAt));
  function extended(parent: Parent, side: number) {
    const wrist = arms[side].wrist;
    const mount = group(parent, side ? '左腕' : '右腕', tuple(wrist));
    const source = spot(253, 540, 245);
    const direction = spot(146, 601, 277).sub(source).normalize();
    const along = standing ? vec(-0.242, -0.964, 0.118).normalize() : vec(-0.831, -0.468, 0.349).normalize();
    const normal = standing ? vec(-0.93, 0.26, 0.35) : vec(0.11, 0.03, 1);
    function basis(d: T.Vector3, n: T.Vector3) {
      const across = vec().crossVectors(n, d).normalize();
      return new T.Matrix4().makeBasis(d, across, vec().crossVectors(d, across));
    }
    const target = group(mount, '掌指');
    target.quaternion.setFromRotationMatrix(basis(along, normal));
    target.scale.set(0.797, 0.962, 0.957);
    const hand = group(target, '掌骨');
    hand.quaternion.setFromRotationMatrix(basis(direction, vec(0, 0, 1)).invert());
    const ref = group(hand, '手部原点', tuple(source.negate()));
    openHand(ref);
    if (side) {
      // Mirror in wrist space, keeping a positive determinant for every
      // transform in the exported file. Reverse each reflected triangle.
      target.traverse((node) => {
        node.position.x *= -1;
        node.quaternion.set(node.quaternion.x, -node.quaternion.y, -node.quaternion.z, node.quaternion.w);
        if (!(node instanceof T.Mesh)) return;
        const geometry: T.BufferGeometry = node.geometry;
        geometry.scale(-1, 1, 1);
        const triangles = geometry.index!.array;
        for (let i = 0; i < triangles.length; i += 3) {
          const b = triangles[i + 1];
          triangles[i + 1] = triangles[i + 2];
          triangles[i + 2] = b;
        }
      });
    }
  }
  extended(palm.model, 0);
  if (standing) {
    extended(grip.model, 1);
    figure.geometry = skinUV(trunk);
    return { grip: grip.model, figure, animate: () => {} };
  }
  const hand = grippingHand(grip.model);
  const { joined: body, gripStart } = joinWrist(trunk, hand.geometry, hand.frame);
  figure.geometry = skinUV(body);
  figure.userData.gripStart = gripStart;

  // Analytic two-shoulder skinning, with a very small independent rib motion.
  const p = body.getAttribute('position') as T.BufferAttribute,
    n = body.getAttribute('normal') as T.BufferAttribute;
  const dst = p.array,
    ndst = n.array;
  const initial = dst.slice(),
    restNormals = ndst.slice();
  p.setUsage(T.DynamicDrawUsage);
  n.setUsage(T.DynamicDrawUsage);
  const weights = new Float32Array(dst.length);
  for (let k = 0; k < dst.length; k += 3) {
    const x = initial[k],
      y = initial[k + 1],
      z = initial[k + 2];
    weights[k] = smoothstep(-x + 0.87 * z, 75, 170);
    weights[k + 1] = k >= 3 * gripStart ? 1 : smoothstep(x - 0.69 * z, 48, 123);
    weights[k + 2] = bell(y - 812, 54) * bell(x + 22, 55) * smoothstep(z, -12, 40);
  }
  // Work directly on packed triples, preserving the quaternion evaluation
  // order used for the linked hand and weapon transforms.
  function blend(
    out: T.TypedArray,
    src: T.TypedArray,
    k: number,
    pivot: T.Object3D,
    weight: number,
    origin: T.Vector3,
    normal: boolean,
    lift: number,
  ) {
    const x = src[k],
      y = src[k + 1],
      z = src[k + 2];
    const vx = x - origin.x,
      vy = y - origin.y,
      vz = z - origin.z;
    const { x: a, y: b, z: c, w: d } = pivot.quaternion;
    const tx = 2 * (b * vz - c * vy),
      ty = 2 * (c * vx - a * vz),
      tz = 2 * (a * vy - b * vx);
    const rx = x + (vx + d * tx + b * tz - c * ty + origin.x - x) * weight;
    const ry = y + (vy + d * ty + c * tx - a * tz + origin.y - y) * weight;
    const rz = z + (vz + d * tz + a * ty - b * tx + origin.z - z) * weight;
    if (normal) {
      const inv = 1 / (sqrt(rx * rx + ry * ry + rz * rz) || 1);
      out[k] = rx * inv;
      out[k + 1] = ry * inv;
      out[k + 2] = rz * inv;
    } else {
      out[k] = rx + 0.56 * lift;
      out[k + 1] = ry + 0.85 * lift;
      out[k + 2] = rz + 1.91 * lift;
    }
  }
  const zero = vec();
  function animate(t: number) {
    reach.pivot.rotation.set(0.022 * sin(1.61 * t), 0.034 * sin(1.02 * t), 0.044 * sin(1.86 * t));
    grip.pivot.rotation.set(0.019 * sin(1.22 * t), 0.025 * sin(0.731 * t), 0.021 * sin(1.43 * t));
    palm.pivot.rotation.set(0.073 * sin(1.34 * t), 0.081 * sin(1.65 * t), 0.091 * sin(1.777 * t));
    const breath = sin(2.15 * t) + 0.14 * sin(4.3 * t);
    for (let k = 0; k < dst.length; k += 3) {
      const side = weights[k + 1] > 0 ? 1 : 0;
      const w = weights[k + side],
        lift = weights[k + 2] * breath;
      if (w > 0) {
        const joint = anchored[side].pivot;
        blend(dst, initial, k, joint, w, joint.position, false, lift);
        blend(ndst, restNormals, k, joint, w, zero, true, 0);
      } else {
        dst[k] = initial[k] + 0.56 * lift;
        dst[k + 1] = initial[k + 1] + 0.85 * lift;
        dst[k + 2] = initial[k + 2] + 1.91 * lift;
      }
    }
    p.needsUpdate = n.needsUpdate = true;
  }
  return { grip: grip.model, figure, animate };
}
function openHand(parent: Parent) {
  const g = group(parent, '展掌');
  const hand = volume(at(121, 634, 212), [153, 123, 124], 1.02, (x, y, z) => {
    const end = 1 - smoothstep(x + 561, 139, 225);
    return base.clone().lerp(flush, 0.04 + 0.39 * end + 0.17 * bell(z - 265, 7) * bell(y - 686, 21));
  });
  const stroke = hand.stroke;
  stroke(5, joint(258, 538, 242, 11), joint(242, 545, 253, 13.8), joint(223, 554, 265, 14.6));
  for (let i = 0; i < 4; i++) {
    stroke(
      6,
      joint(245 - i * 1.3, 550 - i * 3, 248 + i * 2, 9),
      joint(232 - 5 * i, 562 - i * 5, 256 + i * 4, 11),
      joint(213 - 7.1 * i, 574 - i * 5, 268 + i * 3, 8),
    );
  }
  const fingers: Joint[][] = [
    [
      joint(214, 574, 267, 7.4),
      joint(194, 589, 274, 6.46),
      joint(178, 606, 274, 5.28),
      joint(166, 622, 268, 4.39),
    ],
    [
      joint(208, 569, 273, 7.8),
      joint(183, 583, 280, 6.74),
      joint(164, 605, 278, 5.63),
      joint(150, 619, 275, 4.43),
    ],
    [
      joint(201, 564, 277, 7.2),
      joint(177, 578, 282, 6.18),
      joint(157, 593, 278, 5.16),
      joint(144, 606, 273, 4.14),
    ],
    [
      joint(195, 558, 277, 6.4),
      joint(178, 563, 278, 5.46),
      joint(160, 571, 272, 4.51),
      joint(148, 577, 267, 3.64),
    ],
  ];
  for (const chain of fingers) {
    stroke(2.1, ...chain);
    const [x, y, z, r] = chain[3],
      [a, b, c] = chain[2];
    const dir = vec(x - a, y - b, z - c).normalize();
    const normal = vec(0, 0, 1).addScaledVector(dir, -dir.z).normalize();
    const centre = vec(x, y, z)
      .addScaledVector(dir, -0.76 * r)
      .addScaledVector(normal, 0.887 * r);
    const plate = oval(g, nail, tuple(centre), [r * 0.7, r * 0.99, r * 0.189], 18);
    plate.quaternion.setFromRotationMatrix(
      new T.Matrix4().makeBasis(vec().crossVectors(dir, normal), dir, normal),
    );
  }
  stroke(6, joint(245, 553, 252, 12), joint(239, 567, 252, 11), joint(233, 578, 254, 8));
  stroke(3, joint(233, 578, 254, 8), joint(227, 591, 261, 6.6), joint(221, 601, 263, 5.4));
  oval(g, nail, at(223, 598, 267), [3.9, 5.8, 1.23], 14).rotation.z = -0.59;
  mesh(g, skin, skinUV(hand.surface(3, true)));
}

function grippingHand(parent: Parent) {
  const g = group(parent, '握枪', tuple(hold));
  g.quaternion.setFromRotationMatrix(flight.gripFrame);
  const hand = volume([-48, -78, -53], [96, 125, 100], 0.862, (x, y, z) =>
    base
      .clone()
      .lerp(flush, 0.075 + 0.27 * bell(x - 16, 11) + 0.094 * bell(y - 12, 6))
      .multiplyScalar(1 - 0.137 * bell(Math.hypot(x, z) - 8.62, 3.27)),
  );
  const stroke = hand.stroke;
  // The heel of the palm flattens from the carpal arch into the four
  // metacarpals. The finger bases fan out along the axis of the spear.
  stroke(4.6, [-6.38, -50.66, -26.31, 12.79], [-0.74, -31.49, -24.7, 12.18], [0.56, -19, -21.32, 11.39]);
  stroke(
    5.7,
    [-2.5, -22, -21.82, 10.5],
    [-8.2, -8.7, -17.3, 10.17],
    [-13, 6, -11, 8.06],
    [-11, 12, -9.8, 6.89],
  );
  stroke(4.4, [-13, -14, -14, 7.7], [-15.66, -10, -6.4, 7.9], [-15.47, 4, -7.75, 6.8]);
  for (let i = 0; i < 4; i++) {
    const y = -16.3 + i * 10.82,
      x = 15 - i * 0.43,
      r = 5.87 - i * 0.22;
    stroke(
      3.8,
      [0.46 - i * 3.38, -22 + i * 4.75, -22.36 + i * 0.94, 7.48],
      [2, y * 0.92 - 2.47, -16.73, 7.23],
      [x - 2, y, -10.67, 6.97 - i * 0.31],
    );
    stroke(
      1.24,
      [x - 1, y, -11, 6.67 - i * 0.33],
      [x + 2, y, 0, r + 0.38],
      [x - 0.4, y + 1, 8.3, r],
      [6, y + 1.6, 13.25, r - 0.17],
      [0, y + 1.77, 13.91, r - 0.49],
      [-7.51 + i * 0.41, y + 0.79, 11.14, r - 0.82],
    );
    oval(
      g,
      nail,
      [-4.9 + i * 0.35, y + 1.49, 16.81 - 0.22 * i],
      [4.33 - 0.16 * i, 3.39 - 0.13 * i, 1.22],
      18,
    ).rotation.y = -0.437;
  }
  stroke(4.8, [-13, -11, -15, 9.16], [-17, -16.79, -3, 8.41], [-18, -17, 7, 7.36]);
  stroke(2.2, [-18, -17, 7, 7.36], [-12, -13, 16, 6.7], [-7, -4, 20, 6.6], [1, 0, 21, 5.8]);
  oval(g, nail, [-2, -1, 26.4], [5.1, 4.1, 1.2], 16).rotation.z = 0.39;
  const geometry = hand.surface(4, true);
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getZ(i),
      r = Math.hypot(x, z);
    if (r < 8.46) p.setXYZ(i, (8.46 * x) / r, p.getY(i), (8.46 * z) / r);
  }
  g.updateMatrix();
  return { geometry, frame: g.matrix };
}

function foot(parent: Parent, s: number) {
  const shape = volume([-43, -41, -53], [86, 89, 184], 0.96, (x, y, z) =>
    base
      .clone()
      .lerp(
        flush,
        0.05 +
          0.19 * bell(z - 102, 19) +
          0.14 * bell(y + 24, 9) +
          0.094 * bell(s * x - 18, 6) +
          0.078 * bell(z + 10, 15) * bell(y, 14),
      ),
  );
  const stroke = shape.stroke;
  stroke(5, [0, 12, -3, 17.1], [0, -8, -7, 19.6], [0, -9, 9, 16.8]);
  // Form both malleoli within the heel field. The lateral one sits lower
  // and farther back. Broad falloff keeps the ankle continuous in profile.
  for (const medial of [-1, 1]) {
    const height = medial === 1 ? 8.7 : 4.3;
    const back = medial === 1 ? -3.6 : -8.9;
    shape.carve([-28, -15, -26], [28, 27, 14], 5.1, (x, y, z) => {
      const u = medial * s * x - 12.6;
      const h = y - height;
      const d = z - back - 0.11 * h;
      return sqrt(u * u + 0.47 * h * h + 0.76 * d * d) - (medial === 1 ? 6.77 : 7.29);
    });
  }
  stroke(6, [0, -3, 1, 17], [0, -5, 24, 17.5], [s, -10, 47, 15.5], [1, -13, 67, 13.2]);
  for (const t of [-1, 0, 1]) {
    stroke(4, [t * 7, -9, 10, 11], [t * 9, -9, 31, 11], [t * 13, -13, 53, 11.9], [t * 15, -14, 72, 10.2]);
  }
  for (let i = 0; i < 5; i++) {
    const x = s * (17.8 - i * 9.23),
      end = [107, 105, 100, 94, 87][i],
      r = [6.66, 5.31, 4.92, 4.61, 4][i];
    stroke(1.9, [x, -13, 69, r + 1.6], [x * 1.052, -16, (65 + end) * 0.5, r], [x * 1.15, -17, end, r * 0.87]);
    const plate = oval(
      parent,
      nail,
      [x * 1.15, -17 + 0.694 * r, end - r * 0.39],
      [r * 0.631, r * 0.202, r * 0.762],
      18,
    );
    plate.rotation.x = 0.084;
  }
  // Shallow extensor tracks converge towards the ankle. Leave the toe
  // ends and central contact patch under the metatarsals undisturbed.
  const geo = shape.surface(4);
  const { position, color } = geo.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = s * position.getX(i),
      y = position.getY(i),
      z = position.getZ(i);
    const arch = smoothstep(x, 1.5, 15) * bell(z - 27, 20) * (1 - smoothstep(y, -21, -10));
    const top = smoothstep(y, -9, 1) * smoothstep(z, 4, 27) * (1 - smoothstep(z, 60, 79));
    let tendons = 0;
    for (let j = 0; j < 4; j++) {
      const offset = (17.8 - 9.23 * j) * (0.34 + 0.0091 * z);
      tendons += (j === 0 ? 0.762 : 0.492) * bell(x - offset, j ? 2.04 : 2.66);
    }
    const tendon = tendons * top;
    position.setY(i, y + 3.16 * arch + tendon);
    const tone = 1 - 0.098 * arch + 0.048 * tendon - 0.026 * top;
    color.setXYZ(i, color.getX(i) * tone, color.getY(i) * tone, color.getZ(i) * tone);
  }
  geo.computeVertexNormals();
  mesh(parent, footSkin, skinUV(geo));
}
export function shins(parent: Parent, { legs }: Body) {
  return legs.map(({ ankle: origin, knee, rotation }, i) => {
    const anchor = tuple(origin);
    const g = group(parent, i ? '落足' : '提足', anchor);
    g.rotation.copy(rotation);
    const instep = group(g, '足背与趾');
    instep.scale.set(1.113, 1, 1.083);
    // Match the ankle origin to the heel and metatarsal support plane.
    instep.position.y = -0.497;
    foot(instep, i ? -1 : 1);
    const a = vec(...anchor);
    const ankle = knee.clone().sub(a).normalize();
    const k = group(parent, '绑腿', anchor);
    const across = vec(1, 0, 0).applyEuler(rotation);
    across.addScaledVector(ankle, -across.dot(ankle)).normalize();
    k.quaternion.setFromRotationMatrix(
      new T.Matrix4().makeBasis(across, ankle, vec().crossVectors(across, ankle)),
    );
    const len = knee.distanceTo(a);
    const calf = volume([-58, -13, -56], [116, len + 48, 112], 1.92, (x, y, z) =>
      base
        .clone()
        .lerp(flush, 0.12 * bell(y - 16, 14) + 0.164 * bell(y - len, 22))
        .multiplyScalar(1 - 0.21 * bell(y - 177, 43) + 0.02 * sin(x * 0.6) * cos(z * 0.58)),
    );
    calf.stroke(
      6,
      [0, 12, 0, 15.9],
      [0, 51, -1, 16.7],
      [0, 85, -3, 20.5],
      [0, 126, -5.67, 26.66],
      [i ? -1.38 : 1.38, 151, -5.1, 29.6],
      [0, len * 0.78, 1, 24],
      [0, len, 0, 23],
    );
    const leg = calf.surface(5, true);
    const vertices = leg.attributes.position;
    for (let j = 0; j < vertices.count; j++) {
      const x = vertices.getX(j),
        y = vertices.getY(j),
        z = vertices.getZ(j);
      const s = i ? -1 : 1;
      const ridge = (1 - smoothstep(z, -23, -3)) * bell(y - 145, 49);
      const muscle =
        ridge *
        (2.76 * bell(x - 11 * s, 11.6) * bell(y - 147, 38) +
          2.03 * bell(x + 10 * s, 10.8) * bell(y - 164, 40) -
          1.13 * bell(x, 3.94));
      const tibia = smoothstep(z, 6, 16) * bell(x - 3.61 * s, 4.87) * bell(y - 96, 66);
      const tendon = 1.18 * (1 - smoothstep(z, -12, 0)) * bell(y - 62, 49) * bell(x, 5);
      vertices.setZ(j, z - muscle + 1.21 * tibia - tendon);
    }
    leg.computeVertexNormals();
    mesh(k, skin, skinUV(leg));

    binding(k, instep, i);
    return g;
  });
}

// Fit the wraps to both surfaces in shin space. The extensor side of a
// pointed foot and the Achilles have very different cross sections.
function binding(leg: T.Group, foot: T.Group, side: number) {
  const count = 72,
    steps = 35;
  const hull = new Float32Array(count * steps);
  const p = vec();
  leg.updateWorldMatrix(true, true);
  foot.updateWorldMatrix(true, true);
  const inv = leg.matrixWorld.clone().invert();
  for (const part of [leg, foot])
    part.traverse((m) => {
      if (!(m instanceof T.Mesh)) return;
      const xf = inv.clone().multiply(m.matrixWorld);
      const pos = m.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(xf);
        if (p.y < 2 || p.y > 70) continue;
        const a = (Math.atan2(p.x, p.z) * count) / TAU;
        const h = p.y * 0.5,
          rad = Math.hypot(p.x, p.z);
        const u = Math.round(a),
          v = Math.round(h);
        for (let x = u - 3; x <= u + 3; x++)
          for (let y = Math.max(v - 2, 0); y <= Math.min(v + 2, steps - 1); y++) {
            const index = y * count + ((x + count) % count);
            hull[index] = Math.max(hull[index], rad - 0.16 * (x - a) ** 2 - 0.436 * (y - h) ** 2);
          }
      }
    });
  for (let i = 0; i < 7; i++) {
    const src = hull.slice();
    for (let j = 0; j < src.length; j++) {
      const l = j % count,
        base = j - l;
      hull[j] =
        0.36 * src[j] +
        0.16 *
          (src[base + ((l + 1) % count)] +
            src[base + ((l + count - 1) % count)] +
            (src[j - count] ?? src[j]) +
            (src[j + count] ?? src[j]));
    }
  }
  function winding(a: number, h: number, r: number) {
    const x = count * (((a / TAU) % 1) + 1),
      y = clamp(h * 0.5, 0, steps - 1.01);
    const i = Math.floor(x),
      j = Math.floor(y),
      u = x - i,
      v = y - j;
    const row = (t: number) =>
      hull[t * count + (i % count)] * (1 - u) + hull[t * count + ((i + 1) % count)] * u;
    // Avoid following individual tendon grooves too tightly.
    const d = Math.max(16.18, row(j) * (1 - v) + row(j + 1) * v) + r;
    return vec(d * sin(a), h, d * cos(a));
  }
  mesh(
    leg,
    burgundy,
    grid(84, 38, (u, v) => {
      const a = TAU * u;
      const edge = 1 - smoothstep(Math.min(v, 1 - v), 0, 0.055);
      return winding(a, 14.6 + 37.6 * v + sin(a * 2), 1.22 - 3.74 * edge);
    }),
  );
  const linen = fabric('赤绢缠足', 0xffffff, 0.812);
  linen.vertexColors = true;
  // A single long strip. Each course laps the one below and tucks
  // back under the previous layer at the end of the winding.
  const turns = 5.48;
  const helix = (u: number, v: number) => {
    const t = v * turns,
      a = t * TAU + 2.62 * side;
    const k = sin(a * 1.18 + side),
      wave = 2.24 * sin(a * 0.798 + side) + 1.344 * k + 0.594 * sin(2.33 * a);
    const h = 12.55 + 6.09 * t + 13.28 * u + wave * 0.89;
    const hem = 0.656 * bell(u - 0.066, 0.064) + 0.366 * bell(u - 0.81, 0.067);
    const fold =
      0.44 * sin(12 * u + 2.53 * k) +
      0.22 * cos(28 * u - 3.73 * wave * 0.25) +
      0.13 * sin(49 * u + 0.3 * wave);
    const end = 1 - smoothstep(Math.min(v, 1 - v), 0, 0.047);
    const rim = 1 - smoothstep(Math.min(u, 1 - u), 0, 0.061);
    const r = 2.74 + 1.72 * (1 - u) + fold + hem + 0.21 * sin(2 * a) - 1.71 * rim - 5.57 * end;
    return winding(a, h, r - 2.84 * (1 - smoothstep(h, 10, 17)));
  };
  const wrap = grid(29, 454, helix, (u, v) => {
    const phase = turns * TAU * v;
    const dye =
      0.4 + 0.17 * sin(phase * 0.713) + 0.15 * cos(phase * 0.262) + 0.073 * sin(27 * u + 1.511 * phase);
    const dyeColor = new T.Color(0x82180e).lerp(new T.Color(0xd6441c), dye);
    const selvage = 0.51 * bell(u - 0.072, 0.022) + 0.224 * bell(u - 0.141, 0.017);
    return dyeColor.multiplyScalar(
      0.817 + 0.074 * cos(34 * u - 0.775 * phase) + selvage - 0.28 * bell(u, 0.051),
    );
  });
  const uv = wrap.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.126, uv.getY(i) * 4.1);
  mesh(leg, linen, wrap);
}
