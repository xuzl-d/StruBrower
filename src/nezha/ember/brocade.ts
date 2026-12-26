import * as T from 'three';
import {
  type Parent,
  group,
  mesh,
  oval,
  ring,
  grid,
  strand,
  vec,
  tuple,
  TAU,
  PI,
  sin,
  cos,
  bake,
} from '../sculpt';
import { brocade } from './atlas';
import { fabric, brass, lightGold, copper, burgundy, onyx, scarlet, goldSilk } from './materials';
import { type Body } from './anatomy';
import { tailored } from './tailor';
import { seal } from './space';

function damask() {
  const mat = fabric('玄色火云锦', 0xffffff, 0.89);
  mat.map = brocade;
  mat.emissiveMap = brocade;
  mat.emissive.set(0xffb98d);
  mat.emissiveIntensity = 0.446;
  mat.roughness = 0.78;
  mat.color.setScalar(1.48);
  mat.vertexColors = true;
  return mat;
}

function waist(parent: Parent, rig: Body) {
  const belt = group(parent, '莲花腰封', tuple(rig.belt.p));
  belt.quaternion.copy(rig.belt.q);
  function point(a: number, k: number, r = 0) {
    return vec((73 - 4 * k + r) * sin(a), k * 21.4 - 4.2 * cos(a * 3), (60 - 2 * k + r) * cos(a));
  }
  mesh(
    belt,
    onyx,
    grid(96, 12, (u, v) => point(TAU * u, 2 * v - 1)),
  );
  mesh(
    belt,
    burgundy,
    seal(
      grid(96, 9, (u, v) => point(TAU * u, 1 - 0.41 * v, -v * 28)),
      96,
    ),
  );
  for (const h of [-0.978, -0.866, 0.09, 0.232, 0.932]) {
    const p = Array.from({ length: 65 }, (_, i) => tuple(point((TAU * i) / 64, h, 1.4)));
    strand(belt, h === 0.09 ? lightGold : brass, p, h === 0.09 ? 2 : 1.24, 1, [0, 1, 0], 96, 8);
  }
  for (let i = 0; i < 20; i++) {
    const angle = (i * TAU) / 20;
    const gem = group(belt, '錾金纹', tuple(point(angle, 0.564, 0.51)));
    gem.rotation.y = angle;
    const p = oval(gem, brass, [0, 0, 0], [4, 5, 1.5], 14);
    p.rotation.z = 0.79;
    for (let s = 0; s < 2; s++) {
      const f = s ? 1 : -1;
      strand(
        gem,
        copper,
        [
          [f * 1, 5, 0],
          [f * 7, 2, 0],
          [f * 9, -2, -0.1],
          [f * 5, -4, 0],
          [f * 5, 0, 0],
        ],
        [0.2, 1.24, 1.1, 0.95, 0.22],
        0.74,
        [0, 0, 1],
        10,
        6,
      );
    }
  }
  const bow = group(belt, '腰绫');
  for (let i = 0; i < 3; i++) {
    const p = Array.from({ length: 33 }, (_, j) => {
      const a = (j * TAU) / 32;
      return tuple(point(a, -1.01 + 0.188 * i + 0.254 * sin(a * 3 + i), 2.5 + i));
    });
    strand(bow, i === 1 ? scarlet : burgundy, p, 8.3, 0.54, [0, 1, 0], 72, 12);
  }
  const badge = group(belt, '金莲', tuple(point(0.231, -0.29, 9)));
  badge.rotation.x = -0.23;
  for (let i = -3; i <= 3; i++) {
    const petal = group(badge, '花瓣');
    petal.rotation.z = i * 0.397;
    const l = 34 - 2.8 * Math.abs(i);
    const shape = (u: number, v: number) =>
      vec(
        (u - 0.5) * 17 * Math.pow(sin(PI * v), 0.79),
        v * l,
        5 * sin(PI * u) * sin(v * PI) - v * v * 6 + Math.abs(i) * 1.5,
      );
    mesh(petal, i % 2 ? brass : copper, grid(12, 24, shape));
    for (const j of [0, 0.5, 1]) {
      strand(
        petal,
        j === 0.5 ? brass : lightGold,
        Array.from({ length: 8 }, (_, k) => tuple(shape(j, k / 7))),
        [1, 0.64, 0.76, 0.1],
        0.75,
        [0, 0, 1],
        14,
        6,
      );
    }
  }
  oval(badge, brass, [0, -1, 4], [14, 11, 6]);
  ring(badge, lightGold, [0, -1, 10], 7, 1.62);
  oval(badge, copper, [0, -1, 10], [6, 6, 3]);
  oval(badge, goldSilk, [0, -1, 12], [3, 3, 2]);
}
export function apparel(parent: Parent, rig: Body, prepared?: T.BufferGeometry) {
  const g = group(parent, '云锦与束带');
  mesh(g, damask(), prepared ?? tailored(rig));
  waist(g, rig);
  bake(g);
}
