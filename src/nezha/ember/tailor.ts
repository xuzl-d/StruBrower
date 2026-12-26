import * as T from 'three';
import { volume } from '../volume';
import { type Body, dimensions } from './anatomy';
import { abs, bell, clamp, cos, lerp, PI, sample, sin, smoothstep, sqrt, tuple, vec } from '../sculpt';

function ramp(data: number[]) {
  const a = Float32Array.from({ length: 1601 }, (_, i) => sample(data, i / 1600));
  return (t: number) => a[clamp(Math.round(t * 1600), 0, 1600)];
}
function legSpace(rig: Body, i: number) {
  const { hip, knee, ankle } = rig.legs[i];
  const raised = !rig.standing && i === 0;
  const thigh = knee.clone().sub(hip).normalize();
  const calf = ankle.clone().sub(knee).normalize();
  const cross = vec().crossVectors(thigh, calf);
  if (cross.lengthSq() < 0.0001) cross.set(1, 0, 0);
  if (cross.x < 0) cross.negate();
  cross.normalize();
  const front = vec().crossVectors(thigh, cross).normalize();
  const shin = vec().crossVectors(calf, cross).normalize();
  const end = raised ? 137 : 84;
  const L = dimensions.thigh,
    phase = 0.691 + 2.057 * i;
  const high = raised
    ? ramp([53, 58, 62, 66, 67, 65, 64, 63, 60, 56, 53])
    : ramp([52, 57, 61, 63, 60, 57, 58, 61, 68, 74, 70]);
  const low = raised
    ? ramp([53, 58, 65, 70, 75, 78, 77, 72, 66, 54, 29])
    : ramp([70, 73, 76, 76, 75, 72, 69, 63, 55, 44, 31]);
  const bias = raised
    ? ramp([0, 3, 8, 13, 15, 17, 16, 13, 8, 3, 0])
    : ramp([0, 2, 4, 6, 4, 3, 1, 0, 3, 1, 0]);
  const direction = i ? 1 : -1;
  // Press against the inside seam in a narrow standing stance. A soft
  // surface constraint leaves two separate openings below the gusset.
  function medial(d: number, x: number, z: number, l: number) {
    if (!rig.standing) return d;
    const seam =
      10 + 1.86 * sin(l * 0.051 + phase) + 0.0047 * z * z - direction * x - 75 * (1 - smoothstep(l, 32, 102));
    const k = Math.max(0, 27 - abs(d - seam));
    return Math.max(d, seam) + (k * k) / 108;
  }

  // The angular coordinate follows the former and latter segments of the
  // same crease. The folds pinch together on the inside of a bent knee.
  function upper(x: number, y: number, z: number) {
    x -= hip.x;
    y -= hip.y;
    z -= hip.z;
    const l = thigh.x * x + thigh.y * y + thigh.z * z;
    const t = clamp(l / L, 0, 1);
    const u = cross.x * x + cross.y * y + cross.z * z;
    const v = front.x * x + front.y * y + front.z * z + bias(t);
    const pad = l - t * L;
    const d = medial(
      sqrt(u * u + v * v * 0.964 + pad * pad) - high(t) * (rig.standing ? 0.89 : 1),
      x + hip.x,
      z,
      l,
    );
    if (abs(d) > 26) return d;
    const a = Math.atan2(u, v);
    const wave = sin(3 * a - 4.46 * t + phase);
    const flow = 7 * a + 1.78 * sin(4.62 * t + phase) + 2.01 * t + 0.731 * wave;
    const tension = smoothstep(t, 0, 0.28) * (1 - 0.79 * smoothstep(t, 0.71, 1.13));
    const pleat =
      3.47 * cos(flow) + 1.83 * sin(2 * flow + 0.44) + 1.69 * sin(11 * a + 1.77 * cos(7 * t + a) + phase);
    const turn = t + 0.19 * sin(a + phase + 0.411 * t) + 0.043 * wave;
    const side = 1 - smoothstep(v, 19, 60) * Number(raised) * 0.71;
    const diagonal =
      4.25 * bell(turn - 0.64, 0.076) -
      5.62 * bell(turn - 0.711, 0.032) +
      6.47 * bell(turn - 0.847, 0.08) -
      6.12 * bell(turn - 0.91, 0.024) +
      3.6 * bell(turn - 0.332, 0.077) -
      3.27 * bell(turn - 0.289, 0.031);
    const bulge =
      (raised ? 0.69 : 1.11) * (3.62 * sin(3 * a + 1.36 + phase + 5 * t) + 1.34 * sin(4 * a - 3.61 * t));
    const bellows = 0.824 * sin(17 * a + 2.43 * wave + 11 * t) + 0.47 * cos(26 * a + 0.46 * wave - 17 * t);
    return (
      d -
      tension *
        (rig.standing ? smoothstep((x + hip.x) * direction, 9, 39) : 1) *
        (side * (pleat + diagonal) + bulge + bellows)
    );
  }
  function lower(x: number, y: number, z: number) {
    x -= knee.x;
    y -= knee.y;
    z -= knee.z;
    const h = calf.x * x + calf.y * y + calf.z * z;
    const u = cross.x * x + cross.y * y + cross.z * z;
    const v = shin.x * x + shin.y * y + shin.z * z;
    if (h < -107 || h > end + 36 || abs(u) > 108 || abs(v) > 112) return 22;
    const a = Math.atan2(u, v);
    const t0 = clamp(h / end, 0, 1);
    const drape =
      t0 * (9.2 * sin(3 * a + phase - 0.12) + 3.72 * cos(5 * a + phase) + 1.16 * sin(10 * a + phase));
    const t = clamp((h - drape) / end, 0, 1);
    const loose = sin(4 * a + phase + 2.71 * t);
    const d = medial(
      sqrt(u * u + 0.974 * v * v + Math.min(0, h) ** 2) - low(t) * (rig.standing ? 0.85 : 1),
      x + knee.x,
      z,
      h + L,
    );
    const cap = h - drape - end;
    if (d > 27 || d < -31) return Math.max(d, cap);
    const main = 8 * a + phase + 1.17 * t + 1.02 * loose;
    const puff = 3.85 * sin(3 * a + phase - 3 * t) + 2.23 * cos(5 * a - 2.76 * t + phase);
    const pleat = 4.75 * sin(main) + 1.42 * cos(2 * main + 0.436) + 0.858 * sin(21 * a + 3.62 * t);
    const wrap = t + 0.18 * sin(a + phase + 1.23 * t) + 0.103 * cos(3 * a - 2.06 * t);
    const valley =
      -7.21 * bell(wrap - 0.67, 0.058) +
      6.38 * bell(wrap - 0.533, 0.117) -
      4.83 * bell(wrap - 0.851, 0.031) +
      4.04 * bell(wrap - 0.791, 0.084) +
      3.77 * cos(9.4 * t + 2.31 * sin(a - 0.416) + 0.92 * loose);
    const gather = sin(13 * a + phase + 7 * t + 0.893 * loose) + 0.53 * sin(24 * a + 4.15 * t);
    const side = raised ? 0.86 - 0.36 * smoothstep(v, 24, 58) * (1 - t) : 1.0;
    const release = smoothstep(h, raised ? -14 : -36, raised ? 45 : 17);
    const wrinkle =
      (puff + pleat + valley) * side * (1 - 0.39 * smoothstep(t, 0.85, 1)) + (1.27 + 3 * t) * gather;
    return Math.max(
      d - release * wrinkle * (rig.standing ? smoothstep((x + knee.x) * direction, 8, 39) : 1),
      cap,
    );
  }
  // Measure around the knee, including the convex arc. A mirrored pair of
  // cloth panels meets along the inner and outer seams. No UV wrap crosses
  // a triangle at the back or near the undercut of the elevated leg.
  const jointAngle = thigh.angleTo(calf);
  function pattern(p: T.Vector3) {
    const q = p.clone().sub(knee);
    const a = q.dot(thigh),
      b = q.dot(calf),
      x = q.dot(cross);
    const r = q.dot(front),
      s = q.dot(shin);
    let v: number, l: number;
    if (a > 0 && b < 0) {
      const arc = clamp(Math.atan2(a, r), 0, jointAngle);
      v = arc * 54;
      l = Math.hypot(r, a);
    } else if (a + b >= 0) {
      v = b + jointAngle * 54;
      l = s;
    } else {
      v = a;
      l = r;
    }
    const u = Math.atan2(abs(l), x * direction) / PI;
    const remain = end + jointAngle * 54 - v;
    const y = clamp(remain / (raised ? 431 : 503), 0.006, 0.995);
    return {
      u: (i ? 0.127 : 0.09) + 0.59 * u + 0.027 * sin(y * 7.6 + phase) + 0.018 * cos(y * 12 - 3.18 * u),
      v: y,
    };
  }
  return { hip, knee, upper, lower, pattern, end };
}

// A single surface for both trouser legs and the seat. Blending is done
// before extraction, so no ball or intersecting tubes appear in rear views.
export function tailored(rig: Body) {
  const legs = [legSpace(rig, 0), legSpace(rig, 1)];
  const light = new T.Color(0xfff4ed);
  const lo = vec(-144, 114, -172),
    hi = vec(132, 687, 135);
  for (const { hip, knee } of legs) {
    lo.min(hip.clone().addScalar(-142)).min(knee.clone().add(vec(-172, -195, -149)));
    hi.max(hip.clone().addScalar(137)).max(knee.clone().addScalar(149));
  }
  const cloth = volume(tuple(lo), tuple(hi.clone().sub(lo)), 2.67, () => light);
  const waist = rig.belt,
    hip = rig.pelvis;
  const w = ramp([61, 69, 78, 89, 96, 101, 103, 100, 91, 75, 42, 8]);
  const d = ramp([49, 54, 59, 63, 67, 69, 70, 68, 63, 52, 33, 7]);
  const center = hip.p.clone().sub(waist.p);
  const extent = -center.dot(waist.y);
  const v = vec(),
    axis = vec();
  cloth.carve([-177, hip.p.y - 148, -164], [144, waist.p.y + 51, 96], 14, (x, y, z) => {
    v.set(x, y, z).sub(waist.p);
    const h = -v.dot(waist.y);
    const f = clamp(h / extent, 0, 1),
      t = clamp((h + 4) / (extent + 82), 0, 1);
    v.addScaledVector(center, -f);
    const u = v.dot(axis.lerpVectors(waist.x, hip.x, f).normalize());
    const r = v.dot(axis.lerpVectors(waist.z, hip.z, f).normalize()) + 3.91 * sin(t * PI);
    const dist = (sqrt((u / w(t)) ** 2 + (r / d(t)) ** 2) - 1) * d(t);
    const cap = Math.max(-h - 1, h - extent - 77);
    if (abs(dist) > 24) return Math.max(cap, dist);
    const a = Math.atan2(u, r);
    const pleat =
      2.35 * sin(9 * a + 4.83 * t + 0.41 * sin(7 * a)) + 1.6 * cos(14 * a + 0.714 * cos(11 * t) + 6 * t);
    const fold = sin(2 * a + 1.83 * t);
    const gather = 2.28 * sin(19.2 * t + 3.7 * fold + 7 * a) + 1.31 * cos(32 * t + 3 * fold + 3 * a);
    const amount = smoothstep(h, 2, 38) * (1 - smoothstep(t, 0.67, 1));
    return Math.max(cap, dist - amount * (pleat + gather));
  });
  for (const { hip, knee, upper, lower, end } of legs) {
    cloth.carve(
      tuple(hip.clone().min(knee).addScalar(-126)),
      tuple(hip.clone().max(knee).addScalar(126)),
      31,
      upper,
    );
    cloth.carve(
      tuple(knee.clone().add(vec(-167, -end - 84, -184))),
      tuple(knee.clone().add(vec(151, 151, 160))),
      21.1,
      lower,
    );
  }
  const geo = cloth.surface(4, true);
  const { position, normal, uv, color } = geo.attributes;
  const p = vec(),
    n = vec();
  const shades = new Float32Array(position.count),
    sum = new Float32Array(position.count);
  const idx = geo.index!.array;
  for (let j = 0; j < idx.length; j += 3)
    for (let k = 0; k < 3; k++) {
      const a = idx[j + k],
        b = idx[j + ((k + 1) % 3)];
      p.fromBufferAttribute(position, b).sub(v.fromBufferAttribute(position, a));
      n.fromBufferAttribute(normal, a);
      shades[a] += p.dot(n) / Math.max(0.04, p.length());
      sum[a]++;
    }
  for (let j = 0; j < position.count; j++) {
    p.fromBufferAttribute(position, j);
    const a = legs[0].pattern(p),
      b = legs[1].pattern(p);
    const h = -v.copy(p).sub(waist.p).dot(waist.y);
    const diff = legs.map((leg) => Math.min(leg.upper(p.x, p.y, p.z), leg.lower(p.x, p.y, p.z)));
    const blend = smoothstep(diff[0] - diff[1], -33, 33);
    const center = 1 - smoothstep(Math.min(p.distanceTo(legs[0].hip), p.distanceTo(legs[1].hip)), 74, 164);
    const u = lerp(lerp(a.u, b.u, blend), 0.487 + 0.0033 * (p.x - waist.p.x), center);
    const v0 = lerp(lerp(a.v, b.v, blend), 0.998 - 0.00149 * h, center);
    const crease = shades[j] / Math.max(1, sum[j]);
    const ao = clamp(1 - 3.42 * crease, 0.38, 1.19);
    const edge = 0.62 + 0.38 * smoothstep(v0, 0.019, 0.128);
    const top = 0.733 + 0.267 * smoothstep(h, 4, 67);
    const brightness = ao * edge * top * (2.27 + 0.139 * sin(47 * u + 4 * v0));
    uv.setXY(j, u, v0);
    color.setXYZ(j, brightness, brightness * 0.954, brightness * 0.917);
  }
  return geo;
}
