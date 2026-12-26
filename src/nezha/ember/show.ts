import { inferno } from './inferno';
import { stream } from './stream';
import { weapon, windWheels } from './forge';
import { groom } from './groom';
import { joinNeck } from './neck';
import { features } from './features';
import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { type Animator, group, sin, smoothstep, vec } from '../sculpt';
import { torso, shins } from './form';
import { apparel } from './brocade';
import { around, metersPerUnit } from './space';
import { flight, neutral } from './anatomy';
import type { StanceMeshes } from './standing';

export function illuminate(scene: T.Scene, renderer: T.WebGLRenderer) {
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.953;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const pmrem = new T.PMREMGenerator(renderer);
  const studio = new RoomEnvironment();
  scene.environment = pmrem.fromScene(studio, 0.04).texture;
  scene.environmentIntensity = 0.091;
  studio.dispose();
  pmrem.dispose();

  function lamp(color: number, power: number, x: number, y: number, z: number) {
    const light = new T.DirectionalLight(color, power);
    light.position.set(x, y + 6, z);
    light.target.position.set(0, 6, 0);
    scene.add(light, light.target);
    return light;
  }
  const sun = lamp(0xffcc79, 13.92, -7.16, 3.98, -10.57);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -7.7, right: 7.7, bottom: -7.7, top: 7.7, near: 0.75, far: 27 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = 0.015;
  sun.shadow.bias = -0.000185;
  sun.shadow.intensity = 0.909;
  sun.shadow.radius = 3.78;
  const key = lamp(0xffd1a7, 1.42, -8.53, 6.6, 3.83);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -6.8, right: 6.8, bottom: -7.75, top: 7.75, near: 0.48, far: 24 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = 0.014;
  key.shadow.bias = -0.00019;
  key.shadow.intensity = 0.692;
  key.shadow.radius = 5.1;
  const fill=lamp(0xffce91,.569,3.65,-.99,7.82);
  const bounce = lamp(0xf08a35, 3.55, 4, 0.5, -5);
  const view = vec();
  const ambient = new T.HemisphereLight(0xffca89, 0xfc964a, 0.32);
  const soft = new T.HemisphereLight(0xfff3e1, 0xdbdee8, 1.32);
  const studioKey = lamp(0xffeeda, 2.36, -4, 4, 5);
  const outline = lamp(0xffeed7, 2.05, 3, 4, -4);
  scene.add(ambient, soft);
  const inspectionLights = [studioKey, outline],
    cinemaLights = [sun, key, bounce];
  scene.userData.hairLights = cinemaLights;
  const sunDir = sun.position.clone().sub(sun.target.position).normalize();
  const warmDir = bounce.position.clone().sub(bounce.target.position).normalize();
  // Maintain headroom on the reverse angle, where the rim light becomes
  // a frontal source. World positions and cast shadow directions stay fixed.
  scene.onBeforeRender = (_renderer, _scene, camera) => {
    const inspect = !!scene.userData.inspection;
    scene.userData.hairLights = inspect ? inspectionLights : cinemaLights;
    fill.visible = ambient.visible = sun.visible = bounce.visible = key.visible = !inspect;
    studioKey.visible = soft.visible = outline.visible = inspect;
    if (inspect) {
      studioKey.position.set(-4.7, 5.5, 7).applyQuaternion(camera.quaternion).add(studioKey.target.position);
      outline.position.set(6, 3, -6).applyQuaternion(camera.quaternion).add(outline.target.position);
      studioKey.updateMatrixWorld();
      outline.updateMatrixWorld();
      return;
    }
    camera.getWorldDirection(view);
    sun.intensity = 2.72 + 11.2 * smoothstep(view.dot(sunDir), -0.675, 0.535);
    bounce.intensity = 1.77 + 1.78 * smoothstep(view.dot(warmDir), -0.637, 0.473);
  };
}
export function ember(scene: T.Scene, standing = false) {
  const rig = standing ? neutral : flight;
  const actor = group(scene, '哪吒 · 浴火');
  actor.scale.setScalar(0.01);
  actor.userData.metersPerUnit = metersPerUnit;
  const actions: Animator[] = [];
  const { model: upper, pivot } = around(actor, '脊柱', [rig.belt.p.x, rig.belt.p.y, rig.belt.p.z]);
  const shoulders = torso(upper, rig);
  actions.push(shoulders.animate);
  const feet = shins(actor, rig);
  apparel(actor, rig);
  if (!standing) {
    const spear = weapon(shoulders.grip);
    const wheels = windWheels(actor, feet, actions);
    scene.userData.volumes = inferno(actor, wheels, spear, actions);
    const shawl = stream(upper, actions);
    for (const item of [spear, ...wheels, shawl]) item.userData.accessory = true;
  }
  const { face, sculpt, express, react } = features(upper, rig);
  const poseSkin = joinNeck(shoulders.figure,rig,face,sculpt);
  let standSkin: (() => void) | undefined;
  const sortFibres = groom(face, actions);
  const lightScene = scene.onBeforeRender;
  scene.onBeforeRender = function (...args) {
    lightScene.apply(this, args);
    sortFibres(args[0], args[2], scene.userData.hairLights);
  };
  let rest: T.Group | undefined;
  let checking = standing;
  function changePose(inRest: boolean, prepared?: StanceMeshes) {
    if (standing) return actor;
    if (inRest && !rest) {
      rest = group(scene, '哪吒 · 站姿');
      rest.scale.copy(actor.scale);
      rest.userData.metersPerUnit = metersPerUnit;
      const bind = torso(rest, neutral, prepared?.skin);
      standSkin=joinNeck(bind.figure,neutral,face,sculpt);
      shins(rest, neutral);
      apparel(rest, neutral, prepared?.cloth);
    }
    if (rest) rest.visible = inRest;
    actor.visible = !inRest;
    checking = inRest;
    // Share the actual head and groom. Moving them between the two
    // shoulder frames also keeps the static export in the displayed pose.
    const parent = inRest ? rest! : upper;
    if (face.parent !== parent) parent.add(face);
    face.position.copy((inRest ? neutral : flight).head);
    return inRest ? rest! : actor;
  }
  function update(time: number, gazeX = 0, gazeY = 0) {
    const t = checking ? 0 : time - 1.21;
    express(t, checking ? 0 : gazeX, checking ? 0 : gazeY);
    if (checking) face.quaternion.identity();
    actor.position.y = 0.09 * sin(t * 1.838);
    actor.rotation.y = 0.044 * sin(t * 0.79);
    pivot.rotation.set(
      0.022 * sin(t * 1.69) + 0.006 * gazeY,
      0.031 * sin(t * 0.913) + 0.007 * gazeX,
      0.019 * sin(t * 1.476),
    );
    actions.forEach((fn) => fn(t));
    if(checking && standSkin) standSkin(); else poseSkin();
  }
  return { actor, face, update, react, changePose };
}
