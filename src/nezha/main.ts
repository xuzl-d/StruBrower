import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import lotusSky from './clouds.jpg';
import storm from './ember/storm.jpg';
import { prepareMaterials } from './ember/atlas';
import { ember, illuminate } from './ember/show';
import { prepareStanding, type StanceMeshes } from './ember/standing';
import { measurements } from './ember/measure';
import { film } from './film';
import { createNezha, lighting } from './scene';
import { clamp, PI, smoothstep, vec } from './sculpt';

const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const loading = document.getElementById('loading')!;
const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
const toast = document.getElementById('toast')!;
let hideMessage = 0;
function notify(text: string) {
  toast.textContent = text;
  toast.classList.add('visible');
  clearTimeout(hideMessage);
  hideMessage = window.setTimeout(() => toast.classList.remove('visible'), 2400);
}

async function start() {
  const renderer = new T.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
  const scene = new T.Scene();
  // A local close-up can open on the same frame without a file:// query.
  const query = new URLSearchParams(location.search || document.documentElement.dataset.start);
  const classic = query.get('form') === 'lotus';
  const closeup = !classic && query.has('closeup');
  const skyUrl = classic ? lotusSky : storm;
  const standReady = classic ? undefined : prepareStanding();
  if (classic) {
    document.querySelector<HTMLButtonElement>('[data-view=rear34]')!.hidden = true;
    document.querySelector<HTMLButtonElement>('[data-mode=shape]')!.hidden = true;
    document.querySelector<HTMLButtonElement>('[data-mode=studio]')!.hidden = true;
    document.querySelector<HTMLButtonElement>('[data-view=hair]')!.hidden = true;
    document.querySelector('.signature span')!.textContent = '莲生';
    document.title = '哪吒 · 踏火凌云';
  }
  const [sky] = await Promise.all([
    new T.TextureLoader().loadAsync(skyUrl),
    classic ? null : prepareMaterials(),
  ]);
  (classic ? lighting : illuminate)(scene, renderer);
  const camera = new T.PerspectiveCamera(classic ? 27 : 12, 1, classic ? 0.08 : 0.25, 180);
  const render = film(renderer, camera);
  const orthographic = new T.OrthographicCamera(-1, 1, 1, -1, 0.05, 180);
  let inspecting = false;
  const activeCamera = () => {
    if (!inspecting) return camera;
    const halfHeight = camera.position.distanceTo(controls.target) * Math.tan((camera.fov * PI) / 360);
    const halfWidth = halfHeight * camera.aspect;
    Object.assign(orthographic, { left: -halfWidth, right: halfWidth, bottom: -halfHeight, top: halfHeight });
    orthographic.quaternion.copy(camera.quaternion);
    // A close look at the wrist or raised knee should change scale without
    // moving the near plane through the model. Keep the depth range fixed.
    orthographic.position.copy(controls.target);
    orthographic.translateZ(40);
    orthographic.updateProjectionMatrix();
    orthographic.updateMatrixWorld();
    return orthographic;
  };
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.112;
  controls.autoRotateSpeed = 1.26;
  controls.rotateSpeed = 0.78;
  controls.minDistance = 1.68;
  controls.maxDistance = classic ? 94 : 156;
  controls.maxTargetRadius = classic ? 6.5 : 10.3;
  controls.cursor.set(0, classic ? 2.3 : 5.5, 0);

  const airborne = classic ? null : ember(scene);
  const model = airborne ?? createNezha(scene);
  const { face, react, update } = model;
  const changePose = airborne?.changePose;
  let actor = model.actor;
  let cached: StanceMeshes | undefined,
    ready = false;
  void standReady?.then((mesh) => {
    cached = mesh;
    ready = true;
  });
  let checking = false,
    firstPose = closeup || query.get('pose') !== 'flight',
    switchCount = 0;
  const poseNav = document.querySelector<HTMLElement>('.stance')!;
  let posedAt = -1;
  function choosePose(stand: boolean, force = false) {
    if (!changePose || (!force && checking === stand)) return;
    checking = stand;
    actor = changePose(stand, cached);
    document
      .querySelectorAll<HTMLButtonElement>('[data-pose]')
      .forEach((el) => el.setAttribute('aria-pressed', String((el.dataset.pose === 'stand') === stand)));
    button('play').disabled = stand;
    rig?.bind(actor, stand);
    time = 1.21;
    gaze.set(0, 0);
    attention.set(0, 0);
    posedAt = -1;
    dirty = true;
  }
  const rig = classic || closeup ? null : measurements(actor);
  const groom = actor.getObjectByName('流焰发束') as T.Mesh | undefined;
  const baseCount = groom?.geometry.drawRange.count ?? Infinity;
  const prefersStill = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let live = !prefersStill && !query.has('still');
  let time = 1.21,
    dirty = true,
    previous = performance.now();
  sky.colorSpace = T.SRGBColorSpace;
  scene.background = sky;
  const clay = new T.MeshStandardMaterial({ color: 0xc8c2b8, roughness: 0.81, side: T.DoubleSide });
  const wire = new T.MeshBasicMaterial({ color: 0x5bc7cc, wireframe: true, side: T.DoubleSide });
  function highlight(name: 'mode' | 'view', value: string) {
    document
      .querySelectorAll<HTMLButtonElement>('[data-' + name + ']')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[name] === value)));
  }
  const primaryNav = document.querySelector<HTMLElement>('.views:not(.angles)')!;
  const angleNav = document.querySelector<HTMLElement>('.views.angles')!;
  const headAngles: Record<string, [string, number]> = {
    front: ['正面', 0],
    left34: ['左前', 45],
    left: ['左侧', 90],
    rear: ['背面', 180],
    right: ['右侧', -90],
    right34: ['右前', -45],
  };
  const hair = face.getObjectByName('冲天发');
  if (closeup) {
    document.title = '哪吒 · 脸型近看';
    const mode = document.querySelector<HTMLButtonElement>('[data-mode=shape]')!;
    mode.textContent = '正交';
    mode.title = '摆正头部，等比例检查脸型';
    angleNav.replaceChildren(
      ...Object.entries(headAngles).map(([name, [label, yaw]]) => {
        const control = document.createElement('button');
        control.dataset.view = name;
        control.textContent = label;
        control.title = label + ' · ' + Math.abs(yaw) + '°';
        return control;
      }),
    );
  }
  let resume = false,
    studio = false;
  function display(mode: string) {
    const revision = ++switchCount;
    const unshaded = mode === 'clay' || mode === 'mesh';
    const orthogonal = mode === 'shape' || (closeup && unshaded);
    if (orthogonal && firstPose && !ready && standReady) {
      notify('正在准备站姿…');
      void standReady.then(() => {
        if (revision === switchCount) {
          toast.classList.remove('visible');
          toast.textContent = '';
          display(mode);
        }
      });
      return;
    }
    const previous = inspecting;
    inspecting = orthogonal;
    studio = mode === 'studio';
    primaryNav.hidden = inspecting;
    angleNav.hidden = !inspecting;
    poseNav.hidden = closeup || !inspecting;
    rig?.show(inspecting);
    button('react').hidden = inspecting;
    groom?.geometry.setDrawRange(0, mode === 'full' || inspecting || studio ? baseCount : Infinity);
    scene.userData.inspection = !classic && mode !== 'full';
    if (previous !== inspecting) {
      if (inspecting) {
        resume = live;
        play(false);
        choosePose(firstPose, true);
        aim('front', true);
      } else {
        choosePose(false);
        if (resume) play(true);
        aim(closeup ? 'face' : 'hero', true);
      }
    }
    scene.overrideMaterial = mode === 'clay' ? clay : mode === 'mesh' ? wire : null;
    scene.background =
      mode === 'full'
        ? sky
        : new T.Color(inspecting || studio ? 0x282730 : mode === 'clay' ? 0x2c3745 : 0x071320);
    // Toggle the flight rig even when the neutral rig is currently on
    // display, so switching poses does not bring the props back.
    model.actor.traverse((part) => {
      if (part.userData.effect)
        part.visible = mode === 'full' || ((inspecting || studio) && !!part.userData.gaussianCount);
      if (part.userData.accessory) part.visible = !inspecting;
    });
    if (closeup && hair) {
      // Keep a clear silhouette in the geometry passes. Switching materials
      // does not reset the current inspection angle or the zoom.
      hair.visible = !unshaded;
      const brows = face.getObjectByName('剑眉');
      if (brows) brows.visible = !unshaded;
      hair.traverse((part) => {
        if (part.userData.gaussianCount) part.visible = !unshaded;
      });
    }
    renderer.shadowMap.enabled = mode !== 'mesh';
    highlight('mode', mode);
    dirty = true;
  }
  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
    b.onclick = () => display(b.dataset.mode!);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-pose]').forEach((el) => {
    el.onclick = async () => {
      firstPose = el.dataset.pose === 'stand';
      const revision = ++switchCount;
      if (firstPose && !ready) await standReady;
      if (!inspecting || revision !== switchCount) return;
      play(false);
      choosePose(firstPose);
      orbit(false);
    };
  });

  // Interpolate the staging as well as the camera for narrow viewports.
  function framing(view: string) {
    const a = camera.aspect;
    if (!classic) {
      const take = (aim: T.Vector3, h: number, w: number, yaw: number, pitch: number) => ({
        aim,
        radius: Math.max(h, w / a) / (2 * Math.tan((camera.fov * PI) / 360)),
        yaw,
        pitch,
        rise: 0,
      });
      if (inspecting) {
        if (closeup) {
          const target = face.getWorldPosition(vec()).add(vec(0, -0.1, 0.095));
          return take(target, innerHeight < 540 ? 2.25 : 2.02, 1.73, headAngles[view]?.[1] ?? 0, 0);
        }
        const yaw =
          ({ front: 0, left: 90, right: -90, rear: 180, above: -34, below: 27 } as Record<string, number>)[
            view
          ] ?? 0;
        const pitch = view === 'above' ? 53 : view === 'below' ? -46 : 0;
        return take(
          vec(-0.17, 5.85, 0.19),
          innerHeight < 550 ? 18.35 : a < 0.82 ? 16.43 : 15.79,
          9.91,
          yaw,
          pitch,
        );
      }
      switch (view) {
        case 'rear34':
          return take(vec(0.08, 5.21, 0), innerHeight < 550 ? 17.27 : 15.42, 10.41, -135.2, -3);
        case 'face':
          if (closeup) return take(vec(-0.032, 9.274, 0.813), 2.29, 1.92, -9.15, 4.67);
          return take(vec(0.067, 9.36, 0.623), 3.32, 2.43, -8, 1.84);
        case 'hair':
          return take(vec(0.868, 10.25, 0.49), innerHeight < 550 ? 7.28 : 6.02, 5.403, -10, 1.8);
        case 'spear':
          return take(vec(4.021, 1.676, 0.693), 5.61, 4.47, -16, 4);
        case 'wheels':
          return take(vec(-0.79, 1.342, 0.12), 6.83, 5.96, -5, 4.2);
        default:
          return take(
            vec(0.52 * (1 - smoothstep(a, 0.59, 1.03)), 5.24, 0),
            innerHeight < 550 ? 17.94 : 15.68,
            11.88,
            0.01,
            0.06,
          );
      }
    }
    const rise = view === 'hero' ? 1 - smoothstep(a, 0.68, 1.337) : 0;
    switch (view) {
      case 'face':
        return { aim: vec(0.501, 4.34, 0.808), radius: Math.max(6.42, 6.29 / a), yaw: -9, pitch: 3, rise };
      case 'spear':
        return { aim: vec(2.89, 3.484, 1.317), radius: Math.max(4.775, 6.89 / a), yaw: 7, pitch: 3, rise };
      case 'wheels':
        return { aim: vec(-0.115, 0.236, -0.047), radius: Math.max(6.18, 9.37 / a), yaw: 2, pitch: 4, rise };
      default:
        return {
          aim: vec(0.032 + 0.109 * rise, 2.348 + 0.22 * rise, 0),
          radius: Math.max(innerHeight < 570 ? 17.16 : 15.93 + 2.15 * rise, (22.13 - 8.28 * rise) / a),
          yaw: -3.5 + 7.8 * rise,
          pitch: 0.96,
          rise,
        };
    }
  }
  let view = 'hero',
    raised = 0;
  let tween: ((now: number) => void) | undefined;
  function orbit(on: boolean) {
    controls.autoRotate = on;
    button('orbit').setAttribute('aria-pressed', String(on));
    dirty = true;
  }
  function aim(viewName: string, immediate = false) {
    view = inspecting && viewName === 'hero' ? 'front' : viewName;
    highlight('view', view);
    orbit(false);
    const { aim: to, radius, yaw, pitch, rise } = framing(view);
    // Consume any pending inertia before an exact orthographic snap.
    controls.enableDamping = false;
    controls.update(0);
    controls.enableDamping = true;
    const previousRise = raised;
    const from = controls.target.clone();
    const begin = new T.Spherical().setFromVector3(camera.position.clone().sub(from));
    const end = new T.Spherical(radius, ((90 - pitch) * PI) / 180, (yaw * PI) / 180);
    const delta = Math.atan2(Math.sin(end.theta - begin.theta), Math.cos(end.theta - begin.theta));
    const start = performance.now();
    tween = (now: number) => {
      const k = immediate || prefersStill ? 1 : smoothstep(now - start, 0, 785);
      raised = T.MathUtils.lerp(previousRise, rise, k);
      controls.target.lerpVectors(from, to, k);
      camera.position
        .setFromSphericalCoords(
          T.MathUtils.lerp(begin.radius, end.radius, k),
          T.MathUtils.lerp(begin.phi, end.phi, k),
          begin.theta + delta * k,
        )
        .add(controls.target);
      camera.lookAt(controls.target);
      dirty = true;
      if (k === 1) tween = undefined;
    };
    tween(start);
  }
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => {
    b.onclick = () => aim(b.dataset.view!);
  });
  let pixelRatio = 1;
  function fit() {
    const a = innerWidth / innerHeight;
    camera.aspect = a;
    camera.updateProjectionMatrix();
    pixelRatio = Math.min(
      Math.max(devicePixelRatio, 1.23),
      2,
      Math.sqrt(2460000 / (innerWidth * innerHeight)),
    );
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(innerWidth, innerHeight, false);
    const skyAspect = classic ? 2 : 1.778;
    sky.repeat.set(Math.min(1, a / skyAspect), Math.min(1, skyAspect / a));
    sky.offset.set((1 - sky.repeat.x) * 0.5, (1 - sky.repeat.y) * 0.5);
    aim(view, true);
  }
  window.addEventListener('resize', fit);
  fit();
  function play(on: boolean) {
    live = on && !checking;
    const b = button('play');
    b.classList.toggle('paused', !live);
    b.title = live ? '暂停动作（空格）' : '继续动作（空格）';
    b.setAttribute('aria-label', live ? '暂停动作' : '继续动作');
    dirty = true;
  }
  play(live);
  // Handle deep links after every control and motion target exists.
  button('ruler').onclick = () => {
    rig?.flip();
    dirty = true;
  };
  button('play').onclick = () => play(!live);
  button('orbit').onclick = () => {
    tween = undefined;
    orbit(!controls.autoRotate);
  };
  function wink() {
    if (checking) return;
    if (!live) play(true);
    react();
  }
  button('react').onclick = wink;
  controls.addEventListener('start', () => {
    tween = undefined;
    orbit(false);
  });
  controls.addEventListener('change', () => {
    dirty = true;
  });
  const ray = new T.Raycaster();
  const attention = new T.Vector2(),
    gaze = new T.Vector2();
  let lastLook = -10;
  canvas.addEventListener('pointermove', (e) => {
    if (e.buttons || e.pointerType === 'touch' || !live) return;
    attention.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
    lastLook = time;
  });
  canvas.addEventListener('pointerleave', () => attention.set(0, 0));
  let startX = 0,
    startY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    startX = e.clientX;
    startY = e.clientY;
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!e.isPrimary || e.button !== 0 || Math.hypot(startX - e.clientX, startY - e.clientY) > 5) return;
    ray.setFromCamera(
      new T.Vector2((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2),
      activeCamera(),
    );
    if (ray.intersectObject(face).length) return wink();
    // The cheeks, nose and forehead now belong to the same mesh as
    // the shoulders. Restrict taps to its head, not the rest of the skin.
    const skin = airborne && actor.getObjectByName('面容');
    if (!skin?.userData.cranium) return;
    const hit = ray.intersectObject(skin,false)[0];
    if (hit?.face && hit.face.a < skin.userData.cranium) wink();
  });
  const screen = button('screen');
  screen.hidden = !document.fullscreenEnabled;
  screen.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      notify('浏览器未允许全屏');
    }
  };
  window.addEventListener('keydown', (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.repeat) return;
    if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      play(!live);
    }
    if (e.code === 'KeyR') aim('hero');
    if (!classic && !inspecting && e.code === 'KeyL') display(studio ? 'full' : 'studio');
    if (e.code === 'KeyH') document.body.classList.toggle('hidden-ui');
    if (e.code === 'Escape') document.body.classList.remove('hidden-ui');
  });

  button('save').onclick = async () => {
    const b = button('save');
    b.disabled = true;
    notify('正在导出当前姿势…');
    try {
      const { download, snapshot } = await import('./export');
      download(
        await snapshot(actor),
        classic ? '哪吒·莲生.glb' : checking ? '哪吒·站姿.glb' : '哪吒·浴火.glb',
      );
      notify('已生成 GLB 静态模型');
    } catch (error) {
      console.error(error);
      notify('模型导出失败，请重试');
    } finally {
      b.disabled = false;
    }
  };
  button('shot').onclick = async () => {
    const b = button('shot');
    b.disabled = true;
    try {
      const { download } = await import('./export');
      renderer.setPixelRatio(
        Math.min(2880 / Math.max(innerWidth, innerHeight), Math.sqrt(5200000 / (innerWidth * innerHeight))),
      );
      render(scene, activeCamera(), controls.getDistance());
      canvas.toBlob((blob) => {
        if (blob) download(blob, classic ? '哪吒·莲生.png' : checking ? '哪吒·站姿.png' : '哪吒·浴火.png');
        else notify('图片保存失败，请重试');
      });
    } finally {
      renderer.setPixelRatio(pixelRatio);
      dirty = true;
      b.disabled = false;
    }
  };

  if (!classic && query.get('mode') === 'shape') {
    if (firstPose) await standReady;
    display('shape');
  }
  if (!classic && query.get('mode') === 'studio') display('studio');
  const fromUrl = query.get('view');
  if (
    fromUrl &&
    [...document.querySelectorAll<HTMLButtonElement>('.views:not([hidden]) button:not([hidden])')].some(
      (b) => b.dataset.view === fromUrl,
    )
  )
    aim(fromUrl, true);
  if (query.has('clean')) document.body.classList.add('hidden-ui');
  let previousRise = -1;
  function draw(moving = false) {
    if (time !== posedAt || (classic && previousRise !== raised)) {
      update(time, gaze.x, gaze.y, raised);
      posedAt = time;
      previousRise = raised;
    }
    const camera = activeCamera();
    render(scene, camera, controls.getDistance(), moving);
    rig?.update(camera);
    dirty = false;
  }
  controls.update();
  draw();
  loading.hidden = true;
  // Keep the original four samples for stills, exports and fast GPUs.
  // Use actual frame timings to avoid degrading a fast device or dropping
  // resolution. Ignore start-up, shader compilation and hidden tabs.
  const quality = query.get('quality');
  let efficient = quality === 'motion',
    observed = 0,
    elapsed = 0,
    settled = true;
  let motionUntil = 0;
  controls.addEventListener('change', () => {
    motionUntil = performance.now() + 115;
  });
  renderer.setAnimationLoop((now) => {
    const dt = clamp((now - previous) * 0.001, 0, 0.085);
    previous = now;
    if (document.hidden) return;
    tween?.(now);
    controls.update(dt);
    if (live) {
      time += dt;
      if (time - lastLook > 1.35) attention.set(0, 0);
      gaze.lerp(attention, 1 - Math.exp(-dt * 7.9));
    }
    const inMotion = !!(live || tween || controls.autoRotate || now < motionUntil);
    if (!classic && !efficient && quality !== 'full' && inMotion && dt > 0) {
      if (++observed > 6) elapsed += dt;
      if (observed === 22) {
        efficient = elapsed > 16 / 29;
        elapsed = 0;
        observed = 0;
      }
    }
    const playback = !classic && efficient && inMotion;
    if (live || dirty || (!settled && !playback)) {
      draw(playback);
      settled = !playback;
    }
  });
  document.addEventListener('visibilitychange', () => {
    previous = performance.now();
    dirty = true;
  });
  canvas.addEventListener('webglcontextlost', () => {
    loading.hidden = false;
    loading.textContent = '正在恢复三维视图…';
  });
  canvas.addEventListener('webglcontextrestored', () => location.reload());
}
start().catch((error) => {
  console.error(error);
  loading.textContent = '三维视图启动失败，请使用支持 WebGL 2 的浏览器并开启硬件加速。';
});
