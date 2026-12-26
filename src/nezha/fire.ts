import * as T from 'three';
import {
  type Animator,
  type Parent,
  type Point,
  mesh,
  grid,
  group,
  vec,
  sin,
  cos,
  PI,
  TAU,
  m,
  paint,
  ring,
  strand,
  oval,
  bake,
  smoothstep,
  clamp,
  lerp,
} from './sculpt';
import { randomSource } from './finish';

function rotor(parent: Parent) {
  const g = group(parent, '金轮');
  const core = paint('炽金', 0xff6312, 0.33, 0.61);
  core.emissive.setHex(0xff4606).multiplyScalar(4.6);
  const ember = paint('熔铜', 0xd33906, 0.48, 0.55);
  ember.emissive.setHex(0xff1a02).multiplyScalar(1.72);
  ring(g, m.bronze, [0, 0, 0], 0.542, 0.088, false, 96);
  ring(g, core, [0, 0, 0], 0.611, 0.024, false, 112);
  ring(g, m.gold, [0, 0, 0], 0.155, 0.049);
  for (const s of [-1, 1]) {
    ring(g, m.gold, [0, 0, s * 0.074], 0.552, 0.037);
    ring(g, ember, [0, 0, s * 0.078], 0.504, 0.018);
    ring(g, core, [0, 0, s * 0.094], 0.586, 0.012);
    ring(g, m.edge, [0, 0, s * 0.061], 0.467, 0.018);
    ring(g, m.bronze, [0, 0, s * 0.048], 0.137, 0.055);
    ring(g, core, [0, 0, s * 0.099], 0.14, 0.014);
    oval(g, m.gold, [0, 0, s * 0.063], [0.114, 0.114, 0.077]);
    oval(g, ember, [0, 0, s * 0.126], [0.059, 0.059, 0.031], 18);
  }
  for (let i = 0; i < 8; i++) {
    const spoke = group(g, '焰瓣');
    spoke.rotation.z = (i * PI) / 4;
    strand(
      spoke,
      m.bronze,
      [
        [0.061, 0.125, 0],
        [0.125, 0.21, 0],
        [0.118, 0.342, 0],
        [0.016, 0.474, 0],
      ],
      [0.029, 0.061, 0.059, 0.024],
      0.733,
    );
    for (const s of [-1, 1]) {
      strand(
        spoke,
        m.gold,
        [
          [0.024, 0.144, 0.026 * s],
          [0.071, 0.255, 0.04 * s],
          [0.076, 0.333, 0.043 * s],
          [-0.055, 0.419, 0.054 * s],
          [-0.14, 0.419, 0.017 * s],
        ],
        [0.009, 0.021, 0.03, 0.016, 0],
        0.848,
        [0, 0, 1],
        18,
        7,
      );
      strand(
        spoke,
        ember,
        [
          [0.082, 0.116, 0.035 * s],
          [0.132, 0.213, 0.047 * s],
          [0.123, 0.343, 0.05 * s],
          [0.012, 0.476, 0.048 * s],
        ],
        [0.004, 0.019, 0.012, 0.002],
        0.587,
        [0, 0, 1],
        18,
        7,
      );
      oval(spoke, m.edge, [0, 0.553, 0.108 * s], [0.026, 0.034, 0.016], 12);
    }
  }
  bake(g);
  return g;
}

// A tileable noise atlas. Three moving octaves break up the surfaces of
// the fire plumes without changing the silhouette of the actual metal wheels.
function noiseMap() {
  const random = randomSource(253);
  const n = 256,
    data = new Uint8Array(n * n);
  for (let i = 0; i < data.length; i++) data[i] = random() * 255;
  const texture = new T.DataTexture(data, n, n, T.RedFormat);
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

const flameVertex = `
  varying vec2 st;
  void main(){
    st=uv;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  }`;
const flameFragment = `
  varying vec2 st;
  uniform sampler2D noiseMap;
  uniform float clock, layer;
  float noise(vec2 p) { return texture2D(noiseMap, p/256.).r; }
  float turbulent(vec2 p){
    vec2 e = vec2(noise(p*.68+clock*.32),noise(.7*p+17.8));
    p += (e-.5)*1.7;
    return noise(p)*.48 + noise(p*2.27+clock*.8)*.29 +
      noise(p*4.91-clock*.68)*.16 + noise(9.3*p)*.07;
  }
  void main(){
    float t=clock*.83+layer*9.;
    #ifdef TRAIL
      vec2 p=vec2(6.*st.x+layer*8.,st.y*7.-t*5.8);
      float h=st.y;
      float mask=pow(max(0.,sin(st.x*3.14159)),.75)*smoothstep(0.,.19,h);
    #else
      float a=6.2831853*st.x;
      vec2 dir=vec2(sin(a+t*.91),cos(a+t*.91));
      vec2 p=dir*(5.+st.y*4.)-vec2(0.,t*3.);
      float h=st.y;
      float mask=smoothstep(0.,.087,h);
    #endif
    float n=turbulent(p+1.1*vec2(noise(p*.3),noise(p*.3+6.)));
    float intensity=clamp((1.-h)*mask+n*1.232-.953,0.,1.) * (1.-smoothstep(.78,1.,h));
    vec3 fire=vec3(3.3,.105,.002)*smoothstep(.018,.41,intensity)
             +vec3(3.28,.99,.014)*smoothstep(.345,.8,intensity)
             +vec3(3.9,3.36,.57)*smoothstep(.68,1.,intensity);
    gl_FragColor=vec4(fire,.594*mask);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

function fire(parent: Parent, noise: T.DataTexture, time: { value: number }, id: number) {
  const g = group(parent, '轮焰');
  g.userData.effect = true;
  for (let i = 0; i < 4; i++) {
    const trail = i > 1,
      s = i % 2 ? 1 : -1;
    const mat = new T.ShaderMaterial({
      uniforms: { noiseMap: { value: noise }, clock: time, layer: { value: i + id * 3.1 } },
      defines: trail ? { TRAIL: 1 } : {},
      vertexShader: flameVertex,
      fragmentShader: flameFragment,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
      transparent: true,
      depthWrite: false,
    });
    const geo = grid(trail ? 22 : 144, 30, (u, v) => {
      if (trail) {
        const k = 2 * u - 1;
        return vec(
          -0.073 - 1.82 * v + 0.15 * sin(v * 7 + k * 3) * v,
          -0.392 + 0.316 * s + k * (0.61 - 0.373 * v) + v * 0.743 + 0.18 * sin(v * 7 + 0.57 * s),
          0.119 * s + 0.11 * sin(v * 11 + u * 3) - v * 0.86,
        );
      }
      const a = u * TAU + v * 0.71,
        back = Math.max(0, -cos(a));
      const r = 0.548 + v * (0.361 + 0.391 * back + 0.141 * sin(5 * a + v) ** 2);
      return vec(
        r * cos(a) - v * v * 0.83 * back,
        r * sin(a) + v * v * (0.11 + 0.47 * back),
        s * (0.065 + 0.093 * sin(v * PI)) + 0.098 * v * cos(6 * a) - v * 0.102,
      );
    });
    const obj = mesh(g, mat, geo);
    obj.castShadow = obj.receiveShadow = false;
    obj.renderOrder = 2;
  }
}

export function wheels(parent: Parent, axles: Point[], animate: Animator[]) {
  const noise = noiseMap(),
    time = { value: 0 };
  axles.forEach((at, i) => {
    const g = group(parent, i ? '风火轮 · 前' : '风火轮 · 后', at);
    g.rotation.y = i ? 0.37 : -0.418;
    g.rotation.x = i ? -0.164 : 0.179;
    const wheel = rotor(g);
    fire(g, noise, time, i);
    const light = new T.PointLight(0xff520e, 3.1, 3.7, 1.7);
    light.position.set(0, 0.281, 0.268);
    light.userData.effect = true;
    g.add(light);
    animate.push((t) => {
      time.value = t;
      wheel.rotation.z = -t * 2.17 + i * 0.317;
      light.intensity = 2.45 + 0.439 * sin(8.73 * t + i) + 0.287 * sin(23.97 * t);
    });
  });
  sparks(parent, axles, animate);
}

function sparks(parent: Parent, axles: Point[], animate: Animator[]) {
  const random = randomSource(82),
    n = 890;
  const geo = new T.BufferGeometry();
  const pos = new T.BufferAttribute(new Float32Array(n * 3), 3);
  const color = new T.BufferAttribute(new Float32Array(n * 3), 3);
  const size = new T.BufferAttribute(new Float32Array(n), 1);
  geo.setAttribute('position', pos);
  geo.setAttribute('color', color);
  geo.setAttribute('size', size);
  const mat = new T.ShaderMaterial({
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    vertexColors: true,
    vertexShader: `
      attribute float size;
      varying vec3 tint;
      void main(){
        vec4 mv=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*mv;
        gl_PointSize=clamp(size / -mv.z,1.,32.);
        tint=color;
      }`,
    fragmentShader: `
      varying vec3 tint;
      void main(){
        vec2 p=gl_PointCoord-.5;
        float a=dot(p,p);
        gl_FragColor=vec4(tint,exp(-a*22.));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const points = new T.Points(geo, mat);
  points.frustumCulled = false;
  points.userData.effect = true;
  points.renderOrder = 3;
  parent.add(points);
  const seed = Array.from({ length: n }, () => [random(), random(), random(), random(), random()]);
  animate.push((t) => {
    for (let i = 0; i < n; i++) {
      const [start, h, a, speed, w] = seed[i];
      const age = (start + t * (0.21 + 0.357 * speed)) % 1;
      const [x, y, z] = axles[i % 2];
      const r = 0.677 + 0.216 * w + age * 0.557;
      const flicker = clamp(0.7 + 0.4 * sin(t * 16 + a * 85), 0.15, 1);
      const glow = smoothstep(age, 0, 0.045) * (1 - age) ** 2 * flicker;
      if (i < 620) {
        pos.setXYZ(
          i,
          x + r * cos(a * TAU) - age * 3.9,
          y + r * sin(a * TAU) + age * (1.147 + 2.6 * h),
          z + 0.27 * sin(a * 17) + 0.71 * age * sin(w * TAU),
        );
      } else {
        pos.setXYZ(i, lerp(-7, 7, a) - age * 1.619, lerp(-1, 7, h) + age * 1.906, lerp(-5, 3, speed));
      }
      color.setXYZ(i, 7.5 * glow, (0.621 + 2.81 * h) * glow, 0.169 * glow);
      size.setX(i, (32 + 108 * w * w) * (1 - 0.47 * age));
    }
    pos.needsUpdate = color.needsUpdate = size.needsUpdate = true;
  });
}
