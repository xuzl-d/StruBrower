import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { head } from './face';
import { finish } from './finish';
import { wheels } from './fire';
import { arms, legs } from './pose';
import { robe } from './robe';
import { group, sin, cos, type Animator } from './sculpt';
import { silk } from './silk';
import { spear } from './spear';

export function lighting(scene: T.Scene, renderer: T.WebGLRenderer) {
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.91;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const pmrem = new T.PMREMGenerator(renderer);
  const studio = new RoomEnvironment();
  scene.environment = pmrem.fromScene(studio, 0.04).texture;
  scene.environmentIntensity = 0.143;
  studio.dispose();
  pmrem.dispose();

  function lamp(color: number, power: number, x: number, y: number, z: number) {
    const light = new T.DirectionalLight(color, power);
    light.position.set(x, y + 3, z);
    light.target.position.set(0, 3, 0);
    scene.add(light, light.target);
    return light;
  }
  const sun = lamp(0xffe0c2, 2.31, -5, 5, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -4.4, right: 4.4, bottom: -4.4, top: 4.4, near: 1, far: 22 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = 0.009;
  sun.shadow.bias = -0.00034;
  sun.shadow.intensity = 0.78;
  lamp(0xffb54d, 7.3, 3, 4, -6);
  lamp(0x70caff, 4.6, -4, 3, -6);
  const bounce = new T.PointLight(0xff873f, 4, 6);
  bounce.position.set(1, 1.5, 2.5);
  scene.add(bounce, new T.HemisphereLight(0xcedfff, 0xffb690, 0.293));
}

export function createNezha(scene: T.Scene) {
  finish();
  const actor = group(scene, '哪吒');
  const actions: Animator[] = [];
  const pivot = group(actor, '腰身', [0, 2.78, 0]);
  const upper = group(pivot, '上身', [0, -2.78, 0]);
  const { node: face, react, express } = head(upper, actions);
  robe(actor, upper);
  const { gripParent, gesture } = arms(upper);
  const liftSash = silk(upper, actions);
  spear(gripParent, actions);
  wheels(actor, legs(actor), actions);

  function update(t: number, gazeX = 0, gazeY = 0, rise = 0) {
    liftSash(rise);
    actions.forEach((fn) => fn(t));
    const phase = t - 1.21;
    const { wink, laugh } = express(t, gazeX, gazeY);
    gesture(phase, wink, laugh, rise);
    actor.position.y = 0.059 * sin(1.951 * phase);
    actor.rotation.y = 0.036 * sin(phase * 0.914);
    pivot.rotation.set(
      0.196 + 0.022 * sin(phase * 1.96),
      0.018 + 0.037 * sin(1.36 * phase),
      -0.174 + 0.026 * sin(phase * 1.175),
      'ZYX',
    );
    face.rotation.x -= 0.147;
    face.rotation.y += 0.074 * rise - 0.28;
    face.rotation.z += 0.191 + 0.025 * (1 - cos(phase * 1.756));
  }
  return { actor, face, react, update };
}
