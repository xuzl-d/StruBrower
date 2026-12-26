import * as T from 'three';
import { flight, neutral, cm, dimensions, stature } from './anatomy';

// Overlay only. Use the same shoulder transforms as the skinning pass so
// the markers follow breathing, the held pose and subsequent orbit changes.
export function measurements(actor: T.Group) {
  const panel = document.getElementById('measurements')!;
  const plot = document.getElementById('landmarks')!;
  const toggle = document.getElementById('ruler')!;
  const readout = document.getElementById('readout')!;
  const value = (a: T.Vector3, b: T.Vector3) => cm(a.distanceTo(b)).toFixed(1);
  const upper = neutral.arms[0],
    lower = neutral.legs[0];
  const entries = [
    ['肩到髋', cm(dimensions.shoulderToHip).toFixed(1)],
    ['上臂', value(upper.shoulder, upper.elbow)],
    ['前臂', value(upper.elbow, upper.wrist)],
    ['大腿', value(lower.hip, lower.knee)],
    ['小腿', value(lower.knee, lower.ankle)],
  ];
  readout.innerHTML =
    '<p>站姿尺寸</p><dl>' +
    entries.map(([label, n]) => '<dt>' + label + '</dt><dd>' + n + ' <small>cm</small></dd>').join('') +
    '</dl>' +
    '<p class="ratio">' +
    cm(stature).toFixed(0) +
    ' cm · ' +
    (stature / dimensions.head).toFixed(1) +
    ' 头身</p><div class="legend"><span>右侧</span><span>左侧</span></div>';
  const ns = 'http://www.w3.org/2000/svg';
  const create = (name: string) => document.createElementNS(ns, name);
  function limb(root: T.Object3D, points: T.Vector3[], index: number) {
    const g = create('g');
    g.setAttribute('class', index ? 'left' : 'right');
    const line = create('polyline');
    g.append(line);
    const dots = points.map(() => {
      const circle = create('circle');
      circle.setAttribute('r', '4.15');
      g.append(circle);
      return circle;
    });
    plot.append(g);
    const p = new T.Vector3();
    return (camera: T.Camera) => {
      const coords = points.map((v, i) => {
        p.copy(v).applyMatrix4(root.matrixWorld).project(camera);
        const x = (((1 + p.x) * innerWidth) / 2).toFixed(2),
          y = (((1 - p.y) * innerHeight) / 2).toFixed(2);
        dots[i].setAttribute('cx', x);
        dots[i].setAttribute('cy', y);
        return x + ',' + y;
      });
      line.setAttribute('points', coords.join(' '));
    };
  }
  type Draw = (camera: T.Camera) => void;
  function axial(root: T.Group, standing: boolean): Draw {
    const bind = standing ? neutral : flight;
    const path = create('path');
    path.setAttribute('class', 'axis');
    plot.append(path);
    const vector = new T.Vector3();
    function project(point: T.Vector3, object: T.Object3D, camera: T.Camera) {
      vector.copy(point).applyMatrix4(object.matrixWorld).project(camera);
      return [(0.5 + 0.5 * vector.x) * innerWidth, (0.5 - 0.5 * vector.y) * innerHeight];
    }
    const spine = standing ? root : root.getObjectByName('脊柱 · 形')!;
    const layers = [
      ...bind.arms.map((a) => a.shoulder),
      bind.shoulders.p,
      bind.belt.p,
      bind.pelvis.p,
      ...bind.legs.map((l) => l.hip),
    ];
    const scale = create('g'),
      lines = create('path'),
      label = create('text'),
      ticks = create('path');
    if (standing) {
      scale.setAttribute('class', 'height');
      ticks.setAttribute('class', 'light');
      scale.append(lines, ticks, label);
      plot.append(scale);
      label.textContent = cm(stature).toFixed(0) + ' cm';
    }
    return (camera) => {
      const [a, b, c, d, e, f, g] = layers.map((p, i) =>
        project(p, i < 4 ? spine : root, camera)
          .map((n) => n.toFixed(2))
          .join(' '),
      );
      path.setAttribute('d', 'M' + a + 'L' + b + 'M' + c + 'L' + d + 'L' + e + 'M' + f + 'L' + g);
      if (!standing) return;
      const [x, y] = project(bind.head, root, camera),
        [ox, bottom] = project(new T.Vector3(), root, camera);
      const top = project(new T.Vector3(0, stature, 0), root, camera)[1],
        height = bottom - top;
      const span =
        (((height * camera.projectionMatrix.elements[0]) / camera.projectionMatrix.elements[5]) *
          innerWidth) /
        innerHeight;
      const right = ox + span * 0.289;
      const clear =
        Math.abs(x - ox) < 0.15 * height &&
        y < bottom &&
        Math.abs(camera.matrixWorld.elements[9]) < 0.07 &&
        right < innerWidth - 59 &&
        top > 10 &&
        bottom < innerHeight - 24;
      scale.style.display = clear ? '' : 'none';
      if (!clear) return;
      const p = right;
      lines.setAttribute(
        'd',
        'M' +
          p +
          ' ' +
          top +
          'V' +
          bottom +
          ' M' +
          (p - 9) +
          ' ' +
          top +
          'h18 M' +
          (p - 9) +
          ' ' +
          bottom +
          'h18',
      );
      let grid = '';
      for (let i = 0; i <= 7; i++)
        grid += 'M' + (p - 16) + ' ' + (top + (height * i * dimensions.head) / stature) + 'h18 ';
      ticks.setAttribute('d', grid);
      label.setAttribute('x', String(p + 9));
      label.setAttribute('y', String(top + 4));
    };
  }
  let draw: Draw[] = [];
  function bind(root: T.Group, standing: boolean) {
    plot.replaceChildren();
    const { arms, legs } = standing ? neutral : flight;
    draw = [
      axial(root, standing),
      ...arms.map(({ shoulder, elbow, wrist }, i) =>
        limb(root.getObjectByName(i ? '持枪臂 · 形' : '展臂 · 形')!, [shoulder, elbow, wrist], i),
      ),
      ...legs.map(({ hip, knee, ankle }, i) => limb(root, [hip, knee, ankle], i)),
    ];
  }
  bind(actor, false);
  let marked = new URLSearchParams(location.search).get('joints') !== '0';
  let active = false;
  function show(inView: boolean) {
    active = inView;
    toggle.hidden = !active;
    panel.hidden = !(active && marked);
    toggle.setAttribute('aria-pressed', String(marked));
  }
  function update(camera: T.Camera) {
    if (active && marked) for (const fn of draw) fn(camera);
  }
  return {
    show,
    bind,
    update,
    flip() {
      marked = !marked;
      show(active);
    },
  };
}
