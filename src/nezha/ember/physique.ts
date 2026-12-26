import * as T from 'three';
import { type Joint, volume } from '../volume';
import { abs, bell, clamp, cos, sample, sin, smoothstep, sqrt, tuple, vec } from '../sculpt';
import { type Body } from './anatomy';

// Section positions are axial distances from the shoulder line. These
// profiles are used in exactly the same local frame in both stances.
const flank = [61, 60, 57, 55, 54.8, 56, 60, 66, 72, 78, 85, 90, 92, 90, 73, 32, 12, 4];
const depth = [49, 51, 50, 48, 47, 47, 48, 50, 52, 53, 54, 54, 52, 46, 35, 22, 11, 3];
const joint = (v: T.Vector3, r: number): Joint => [v.x, v.y, v.z, r];
const base = new T.Color(0xe2a77b);
const flush = new T.Color(0xd17353);

function localSpace(body: Body) {
  const step = 5,
    bottom = -230,
    top = 76;
  const table = Array.from({ length: (top - bottom) * step + 1 }, (_, i) => {
    const h = bottom + i / step,
      t = i / ((top - bottom) * step);
    const plane = body.section(h);
    const arch = sample([0, 1, -1, -3, -4, -1, 2, 2, 0, -2, -7, -6, -5, -8, -10, -13, -13, -13], t);
    plane.p.addScaledVector(plane.z, arch);
    return { ...plane, h, w: sample(flank, t), d: sample(depth, t) };
  });
  const at = (h: number) => table[clamp(Math.round((h - bottom) * step), 0, table.length - 1)];
  const point = { u: 0, w: 0, h: 0, plane: table[0] };
  return function (x: number, y: number, z: number) {
    let h = y - body.shoulders.p.y;
    for (let i = 0; i < 3; i++) {
      const { p, y: axis, h: t } = at(h);
      h = t + (x - p.x) * axis.x + (y - p.y) * axis.y + (z - p.z) * axis.z;
    }
    const f = at(h);
    x -= f.p.x;
    y -= f.p.y;
    z -= f.p.z;
    point.h = h;
    point.plane = f;
    point.u = x * f.x.x + y * f.x.y + z * f.x.z;
    point.w = x * f.z.x + y * f.z.y + z * f.z.z;
    return point;
  };
}

export function physique(body: Body) {
  const { arms, head, shoulders, standing } = body;
  const local = localSpace(body);
  const low = vec(-155, body.belt.p.y - 62, -145),
    high = vec(154, head.y + 28, 147);
  for (const { wrist, elbow } of arms) {
    for (const point of [wrist, elbow]) {
      low.min(point.clone().addScalar(-38));
      high.max(point.clone().addScalar(38));
    }
  }
  const torso = volume(tuple(low), tuple(high.clone().sub(low)), 2.11, (x, y, z) => {
    const { u, w, h } = local(x, y, z);
    const elbow = Math.min(...arms.map(({ elbow: e }) => (x - e.x) ** 2 + (y - e.y) ** 2 + (z - e.z) ** 2));
    // Under-jaw occlusion follows the head in the two bind poses. Fade it
    // before the collarbones, independently of the local throat relief.
    const chin = head.y - y - 0.38 * (z - head.z);
    const throatShade = (1 - smoothstep(chin, 49, 105)) * bell(x - head.x, 38.5);
    const warmth =
      0.342 * throatShade + 0.255 * Math.exp(-elbow / 1180) + 0.068 * bell(h - 2, 28) * bell(abs(u) - 91, 24);
    const ao =
      0.164 * bell(h + 190, 26) * bell(u, 63) +
      0.066 * bell(h - 72, 30) * bell(u, 41) +
      0.256 * throatShade +
      0.128 * bell(abs(u) - 80, 15) * bell(h + 29, 24) +
      0.062 * (1 - smoothstep(w, -50, 36)) * bell(u, 18);
    return base
      .clone()
      .lerp(flush, warmth)
      .multiplyScalar(1 - ao + 0.014 * sin(z * 0.244) * sin(x * 0.27) * cos(y * 0.17));
  });
  // Ribcage, waist and lower belly. Shape the full dorsal plane as well,
  // with matched scapulae, sacrospinal columns and soft lat insertions.
  torso.carve([-170, low.y, -138], [145, shoulders.p.y + 122, 136], 11.7, (x, y, z) => {
    const { h, u, w, plane: f } = local(x, y, z);
    if (h < -231 || h > 79) return 12;
    const r = abs(u);
    const shape = sqrt((u / f.w) ** 2 + (w / f.d) ** 2);
    let d = (shape - 1) * f.d;
    const cap = Math.max(-225 - h, h - 74);
    if (abs(d) > 20 || h < -211 || h > 60) return Math.max(cap, d);
    if (w < 0) {
      const channel = 3.26 * bell(u, 7.62) * bell(h + 57, 106);
      const blade = 4.01 * bell(r - 42, 24) * bell(h + 7, 41);
      const column = 2.29 * bell(r - 14.2, 10) * bell(h + 101, 63);
      const lat = 3.26 * bell(r - 57 - 0.127 * h, 16) * bell(h + 62, 34);
      d += (channel - blade - column - lat) * smoothstep(-w, 1, 23);
    } else {
      const line = h + 37 - 0.0041 * (r - 29) ** 2;
      const pec = 7.44 * bell(r - 40, 34) * bell(h + 17, 25) - 2.41 * bell(line, 5.84) * bell(r - 38, 34);
      const ridge = 2.81 * bell(h - 15 - 0.162 * r, 5.38) * bell(r - 39, 31);
      const core =
        bell(r - 17, 15) * (3.69 * bell(h + 56, 18) + 3.47 * bell(h + 87, 17.7) + 2.65 * bell(h + 119, 19.7));
      const navel = -3 * bell(u, 4.67) * bell(h + 137, 5.8);
      const grove = -1.28 * bell(u, 5.5) * bell(h + 57, 78);
      const oblique = 2.8 * bell(r - 38 - 0.12 * (h + 91), 11.3) * bell(h + 89, 49);
      d -= (pec + ridge + core + grove + navel + oblique) * smoothstep(w, 0, 25);
    }
    return Math.max(cap, d);
  });

  const { stroke } = torso;
  const nape = shoulders.p
    .clone()
    .lerp(head, 0.53)
    .add(vec(0, 0, -10));
  const throat = shoulders.p
    .clone()
    .lerp(head, 0.32)
    .add(vec(0, 0, -8));
  const occiput = head.clone().add(vec(0, -27, -10));
  stroke(12, joint(throat, 24.7), joint(nape, 21.36), joint(occiput, 23.8));
  for (const s of [-1, 1]) {
    const shoulder = arms[(s + 1) / 2].shoulder;
    const trapezius = shoulders.point(55 * s, 12, -10);
    const origin = nape
      .clone()
      .lerp(throat, 0.69)
      .addScaledVector(shoulders.x, s * 10)
      .addScaledVector(shoulders.z, -6);
    stroke(11.3, joint(shoulder, 22), joint(trapezius, 19.4), joint(origin, 13.4));
    stroke(
      10.2,
      joint(shoulders.point(39 * s, 3, 15), 20),
      joint(shoulders.point(70 * s, 3, 7), 21),
      joint(shoulder, 22),
    );
  }
  for (const [i, { shoulder, elbow, wrist }] of arms.entries()) {
    const upper = elbow.clone().sub(shoulder).normalize();
    const lower = wrist.clone().sub(elbow).normalize();
    // Use an anatomical front tangent even when an arm is close to
    // vertical. Project it onto each bone's cross section before twisting.
    const elbowPlane = vec().crossVectors(upper, lower).normalize();
    const forward = vec().crossVectors(elbowPlane, upper).normalize();
    if (forward.z < 0) forward.negate();
    const frontRef = standing ? vec(0, 0, 1) : forward.lerp(vec(0, 0, 1), 0.38).normalize();
    function armSegment(a: T.Vector3, b: T.Vector3, top: boolean) {
      const dir = b.clone().sub(a),
        length = dir.length();
      dir.normalize();
      const front = frontRef.clone().addScaledVector(dir, -dir.dot(frontRef)).normalize();
      const out = vec()
        .crossVectors(dir, front)
        .multiplyScalar(i ? -1 : 1)
        .normalize();
      const radii = top
        ? [29.4, 29, 27.2, 24.6, 22.9, 22.2, 22.3, 21.56, 19.2, 17.44, 17.01]
        : [16.64, 18.9, 20.75, 21.2, 20.7, 19, 17.3, 15.38, 13.91, 12.77, 12.89];
      const profile = Array.from({ length: 2049 }, (_, j) => {
        const v = j / 2048;
        const r = sample(radii, v);
        const lean = top
          ? 2.19 * bell(v - 0.1, 0.18) - 1.24 * bell(v - 0.64, 0.214)
          : 1.82 * bell(v - 0.265, 0.32);
        const flat = top ? 1 - 0.065 * bell(v - 0.5, 0.319) : 1 - 0.098 * smoothstep(v, 0.61, 1);
        return { v, r, lean, flat };
      });
      const lo = tuple(a.clone().min(b).addScalar(-60)),
        hi = tuple(a.clone().max(b).addScalar(60));
      torso.carve(lo, hi, top ? 16.1 : 7.6, (x, y, z) => {
        x -= a.x;
        y -= a.y;
        z -= a.z;
        const h = dir.x * x + dir.y * y + dir.z * z;
        const { v, r, lean, flat } = profile[clamp(Math.round((h / length) * 2048), 0, 2048)];
        const u = (out.x * x + out.y * y + out.z * z - lean) / flat,
          w = (front.x * x + front.y * y + front.z * z) * flat;
        const dh = h - clamp(h, 0, length);
        const d = sqrt(u * u + w * w + dh * dh) - r;
        if (abs(d) > 9) return d;
        if (top) {
          const cap = 2.61 * bell(v - 0.114, 0.172) * bell(u - 18, 16.5);
          const split = 1.61 * bell(v - 0.328 - 0.0031 * w, 0.054) * bell(u - 9, 13);
          const biceps = 2.09 * bell(v - 0.582, 0.221) * bell(w - 18, 9.81);
          const triceps = 2.25 * bell(v - 0.454, 0.226) * bell(w + 19, 10.6);
          return d - cap + split - biceps - triceps;
        }
        const flexor = 1.6 * bell(u + 6.5 - 19 * v, 7.44) * bell(v - 0.329, 0.261);
        const wristBone = 0.85 * bell(v - 0.944, 0.041) * bell(u - 9, 8);
        const tendon = 0.73 * bell(u - 8.4 + 11 * v, 3.51) * bell(v - 0.84, 0.26);
        return d - tendon - flexor - wristBone;
      });
    }
    armSegment(shoulder, elbow, true);
    armSegment(elbow, wrist, false);
  }
  const geo = torso.surface(10, true);
  // Fine sculpting after smoothing, in the same local rib frame.
  const { position: p, color } = geo.attributes;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const { u, w, h, plane: f } = local(x, y, z);
    const r = abs(u);
    if (r > 96 || h < -196 || h > 57) continue;
    const amount =
      smoothstep(abs(w), 16, 37) *
      (1 - smoothstep(r, 58, 86)) *
      smoothstep(h, -196, -155) *
      (1 - smoothstep(h, 31, 55));
    if (amount < 0.0001) continue;
    let relief: number, tint: number;
    if (w > 0) {
      const bottom = h + 36.9 - 0.0044 * (r - 29) ** 2 - 0.024 * u;
      const fold = bell(bottom, 3.89) * bell(r - 34, 28);
      const chest = bell(bottom - 17, 16) * bell(r - 34.5, 26);
      const edge = bell(u, 4.98) * bell(h + 15, 26);
      const notch = bell(u, 7) * bell(h - 13, 8.5);
      const arc = h - 15 - 0.158 * r + 1.45 * sin(0.117 * r);
      const collar = bell(arc, 3.82) * bell(r - 33, 29.8);
      const hollow = bell(arc - 6, 4.51) * bell(r - 34, 26);
      const rectus = bell(r - 15, 13);
      const abdomen = h - 0.056 * u;
      const planes =
        bell(abdomen + 57, 14.9) + 0.94 * bell(abdomen + 87, 15) + 0.73 * bell(abdomen + 118, 16.7);
      const lines = bell(abdomen + 72.5, 5.11) + 0.7 * bell(abdomen + 103, 4.99);
      const mid = bell(u, 3.92) * bell(h + 85, 61);
      const oblique = bell(r - 34 - 0.09 * (h + 83), 6.1) * bell(h + 82, 46);
      const side = bell(r - 49, 11) * bell(h + 56, 25);
      relief =
        2.56 * chest -
        1.64 * fold -
        1.52 * edge -
        1.69 * notch +
        2.35 * collar -
        1.19 * hollow +
        rectus * (2.34 * planes - 0.69 * lines) -
        0.91 * mid -
        1.04 * oblique +
        1.12 * side * cos(0.306 * h - 0.241 * r);
      tint =
        1 +
        0.032 * chest -
        0.185 * fold -
        0.091 * edge -
        0.19 * notch +
        0.056 * collar -
        0.13 * hollow -
        0.067 * mid -
        0.076 * oblique -
        0.071 * rectus * lines +
        0.039 * rectus * planes;
    } else {
      const spine = bell(u, 6.2) * bell(h + 53, 102);
      const shoulder = bell(r - 39.7, 26) * bell(h + 11, 32);
      const blade = bell(r - 25 - 0.172 * h, 5.1) * bell(h + 12, 29);
      const incline = bell(h + 44 - 0.399 * r, 5.71) * bell(r - 43, 23);
      const back = bell(r - 22 - 0.173 * (h + 95), 10.6) * bell(h + 87, 56);
      const hollow = bell(r - 40 - 0.182 * (h + 85), 7.31) * bell(h + 81, 35);
      relief = 2.35 * spine - 2.46 * shoulder + 1.64 * blade + 1.81 * incline - 1.7 * back + 1.51 * hollow;
      tint = 1 - 0.148 * spine - 0.079 * blade - 0.086 * incline + 0.062 * back - 0.06 * hollow;
    }
    const d = 0.79 * relief * amount;
    p.setXYZ(i, p.getX(i) + d * f.z.x, p.getY(i) + d * f.z.y, p.getZ(i) + d * f.z.z);
    const mul = 1 + 0.77 * amount * (tint - 1);
    color.setXYZ(i, color.getX(i) * mul, color.getY(i) * mul, color.getZ(i) * mul);
  }
  geo.computeVertexNormals();
  return geo;
}
