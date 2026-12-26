import { useEffect, useRef, useState } from 'react';
import { DirectionalLight, HemisphereLight, Mesh, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildSolidModel } from '../bim/solid';
import { featureMaterial } from '../ModelViewport';
import { buildModelFeatures } from '../../shared/library.js';

export default function ModelPreview({ id, params }: { id: string; params?: Record<string, number> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState('');
  const [fallback, setFallback] = useState(false);
  const viewer = useRef<{ scene: Scene; camera: PerspectiveCamera; render: () => void } | null>(null);

  useEffect(() => {
    const node = canvas.current!;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ canvas: node, antialias: true });
    } catch {
      setFallback(true);
      return;
    }
    renderer.setClearColor('#e6edf1');
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    const scene = new Scene();
    const key = new DirectionalLight(0xffffff, 2.6);
    key.position.set(3, -4, 6);
    scene.add(key, new HemisphereLight(0xffffff, 0xc2cbd4, 1.9));
    const camera = new PerspectiveCamera(36, 1, 0.01, 100);
    camera.up.set(0, 0, 1);
    camera.position.set(1.9, -3.4, 1.5);
    const controls = new OrbitControls(camera, node);
    controls.enablePan = false;
    const render = () => renderer.render(scene, camera);
    controls.addEventListener('change', render);
    viewer.current = { scene, camera, render };
    const observer = new ResizeObserver(() => {
      if (!node.clientHeight || !node.clientWidth) return;
      renderer.setSize(node.clientWidth, node.clientHeight, false);
      camera.aspect = node.clientWidth / node.clientHeight;
      camera.updateProjectionMatrix();
      render();
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      viewer.current = null;
      controls.dispose();
      renderer.dispose();
    };
  }, []);

  useEffect(() => {
    const view = viewer.current;
    if (!view) return;
    let release: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      const { geometry, materials } = buildSolidModel(buildModelFeatures(id, params));
      const surface = { color: '#92a4b5', roughness: 0.6, metalness: 0.1, opacity: 1 };
      const slots = (materials.length ? materials : [null]).map((m) => featureMaterial(m, surface, false));
      const mesh = new Mesh(geometry, slots.length === 1 ? slots[0] : slots);
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      const box = geometry.boundingBox!;
      setSize(box.getSize(new Vector3()).toArray().map((n) => Number((n * 1000).toFixed(1))).join(' × ') + ' mm');
      const scale = 1 / Math.max(geometry.boundingSphere!.radius, 0.001);
      mesh.scale.setScalar(scale);
      mesh.position.copy(box.getCenter(new Vector3())).multiplyScalar(-scale);
      view.scene.add(mesh);
      view.render();
      release = () => {
        view.scene.remove(mesh);
        geometry.dispose();
        slots.forEach((slot) => { slot.map?.dispose(); slot.bumpMap?.dispose(); slot.dispose(); });
      };
    }, 100);
    return () => { window.clearTimeout(timer); release?.(); };
  }, [id, params]);

  return <>
    {fallback ? <img className="library-preview" src={`/library/${id}.png`} alt="默认尺寸预览" />
      : <canvas className="library-preview" ref={canvas} aria-label="三维预览，拖动旋转，滚轮缩放" />}
    <small>{fallback ? '默认尺寸预览' : `${size} · 拖动旋转，滚轮缩放`}</small>
  </>;
}
