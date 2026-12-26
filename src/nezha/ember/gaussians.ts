// Analytic, anisotropic 3D Gaussian primitives. Their centres and principal
// axes come from the same groom guides as the mesh; no camera-facing hair
// cards or reference-image projections. Covariance in the two minor axes
// is isotropic. The major axis is aligned with the local strand tangent.
import * as T from 'three';
import { type Parent, type Animator, vec, clamp } from '../sculpt';

import { type HairLight, lightingGLSL } from './hairLight';

const vertex =
  lightingGLSL +
  `
  attribute float item;
  uniform sampler2D atlas;
  uniform vec2 viewport;
  uniform float seconds;
  varying vec2 unit;
  varying vec4 tint;
  vec4 readEntry(int i){
    return texelFetch(atlas,ivec2(i%1024,i/1024),0);
  }
  void main(){
    int id=4*int(item+.5);
    vec4 mean=readEntry(id),axis=readEntry(id+1);
    tint=readEntry(id+2);
    vec4 wave=readEntry(id+3);
    vec2 dir=vec2(sin(seconds*2.101),cos(seconds*2.101)-1.);
    vec2 second=vec2(sin(seconds*1.634),cos(seconds*1.634)-1.);
    mean.xyz+=vec3(dot(dir,wave.xy)+sin(seconds*1.17)*wave.z,
      .42*dot(dir,vec2(wave.y,-wave.x)),dot(second,wave.yx));
    vec3 v=(modelViewMatrix*vec4(mean.xyz,1.)).xyz;
    vec3 major=mat3(modelViewMatrix)*axis.xyz;
    vec3 eyeHead=normalize((isOrthographic?vec3(.0,.0,1.):normalize(-v))*mat3(modelViewMatrix));
    tint.rgb=strandLight(mean.xyz,axis.xyz,eyeHead,tint.rgb,1.);
    float r=mean.w*length(modelViewMatrix[0].xyz);
    if(v.z>=-.005){
      gl_Position=vec4(2.,2.,2.,1.);return;
    }

    // Use the active camera's Jacobian. In a scale drawing the projected
    // radius does not change with depth, even near a profile silhouette.
    vec2 f=.5*viewport*vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
    vec3 dx=isOrthographic?vec3(f.x,0.,0.):f.x/(-v.z)*vec3(1.,0.,-v.x/v.z);
    vec3 dy=isOrthographic?vec3(0.,f.y,0.):f.y/(-v.z)*vec3(0.,1.,-v.y/v.z);
    vec2 t=vec2(dot(dx,major),dot(dy,major));
    vec3 cov=r*r*vec3(dot(dx,dx),dot(dx,dy),dot(dy,dy))
             +vec3(t.x*t.x,t.x*t.y,t.y*t.y);
    float det0=max(1.e-14,cov.x*cov.z-cov.y*cov.y);
    // Pixel integration: expand subpixel footprints, preserving energy.
    cov.xz+=vec2(.16);
    float det=max(1.e-10,cov.x*cov.z-cov.y*cov.y);
    tint.a*=sqrt(det0/det);
    float mid=.5*(cov.x+cov.z);
    float diff=length(vec2(.5*(cov.x-cov.z),cov.y));
    float peak=mid+diff;
    vec2 eigen=abs(cov.y)>.00001?normalize(vec2(cov.y,peak-cov.x)):
      (cov.x>cov.z?vec2(1.,0.):vec2(0.,1.));
    vec2 normal=vec2(-eigen.y,eigen.x);
    unit=position.xy*2.85;
    vec2 offset=eigen*unit.x*sqrt(peak)+normal*unit.y*sqrt(det/peak);
    vec4 center=projectionMatrix*vec4(v,1.);
    center.xy+=offset*2./viewport*center.w;
    gl_Position=center;
  }
`;
const fragment = `
  varying vec2 unit;
  varying vec4 tint;
  void main() {
    float power=-.5*dot(unit,unit);
    float coverage=min(.98,tint.a*exp(power));
    if(coverage<.0025)discard;
    gl_FragColor=vec4(tint.rgb,coverage);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export function fibreCloud(illumination: HairLight) {
  const data: number[] = [];
  function segment(
    a: T.Vector3,
    b: T.Vector3,
    radius: number,
    color: T.Color,
    opacity: number,
    wave: T.Vector3,
  ) {
    const d = vec().subVectors(b, a);
    // Neighbouring ellipsoids overlap smoothly at 1.45 sigma spacing.
    data.push(
      a.x + 0.5 * d.x,
      a.y + 0.5 * d.y,
      a.z + 0.5 * d.z,
      radius,
      d.x * 0.692,
      d.y * 0.692,
      d.z * 0.692,
      0,
      color.r,
      color.g,
      color.b,
      opacity,
      wave.x,
      wave.y,
      wave.z,
      0,
    );
  }
  function build(parent: Parent, actions: Animator[]) {
    const n = data.length / 16,
      rows = Math.ceil(n / 256);
    const pixels = new Float32Array(4096 * rows);
    pixels.set(data);
    data.length = 0;
    const atlas = new T.DataTexture(pixels, 1024, rows, T.RGBAFormat, T.FloatType);
    atlas.needsUpdate = true;
    const viewport = new T.Vector2();
    const time = { value: 0 };
    const material = new T.ShaderMaterial({
      uniforms: {
        ...illumination.uniforms,
        atlas: { value: atlas },
        viewport: { value: viewport },
        seconds: time,
      },
      vertexShader: vertex,
      fragmentShader: fragment,
      transparent: true,
      depthWrite: false,
      side: T.FrontSide,
    });
    const geo = new T.InstancedBufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const order = new T.InstancedBufferAttribute(new Float32Array(n), 1);
    for (let i = 0; i < n; i++) order.setX(i, i);
    order.setUsage(T.DynamicDrawUsage);
    geo.setAttribute('item', order);
    geo.instanceCount = n;
    const cloud = new T.Mesh(geo, material);
    cloud.name = '发丝 · 三维高斯';
    cloud.userData.effect = true;
    cloud.userData.gaussianCount = n;
    cloud.renderOrder = 3;
    // Conservative bound includes the entire animated sweep of the tips.
    geo.boundingSphere = new T.Sphere(vec(47, 138, -27), 311);
    parent.add(cloud);
    actions.push((t) => {
      time.value = t;
    });

    // Back-to-front compositing. A 1-D counting sort updates only the
    // primitive index buffer and leaves all high precision data resident.
    const bins = new Uint32Array(4096);
    const labels = new Uint16Array(n);
    const forward = vec(),
      last = vec();
    const frustum = new T.Frustum();
    const clip = new T.Matrix4();
    let sortedAt = -100;
    // Sort before WebGLObjects uploads the instanced attributes. Waiting
    // for this mesh's onBeforeRender would draw the previous camera order.
    return (renderer: T.WebGLRenderer, camera: T.Camera) => {
      if (!cloud.visible || !camera.layers.test(cloud.layers)) return;
      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      if (!frustum.setFromProjectionMatrix(clip).intersectsObject(cloud)) return;
      renderer.getDrawingBufferSize(viewport);
      const m = cloud.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse, cloud.matrixWorld).elements;
      forward.set(m[2], m[6], m[10]).normalize();
      if (last.distanceToSquared(forward) < 0.000014 && Math.abs(time.value - sortedAt) < 0.088) return;
      last.copy(forward);
      const t = (sortedAt = time.value);
      const u = Math.sin(2.101 * t),
        v = Math.cos(2.101 * t) - 1;
      const wx = forward.x * u - forward.y * 0.42 * v + forward.z * (Math.cos(1.634 * t) - 1);
      const wy = forward.x * v + forward.y * 0.42 * u + forward.z * Math.sin(1.634 * t);
      const wz = forward.x * Math.sin(1.17 * t);
      bins.fill(0);
      for (let j = 0, i = 0; j < n; j++, i += 16) {
        const z =
          forward.x * pixels[i] +
          forward.y * pixels[i + 1] +
          forward.z * pixels[i + 2] +
          wx * pixels[i + 12] +
          wy * pixels[i + 13] +
          wz * pixels[i + 14];
        const bucket = clamp(Math.floor(2048 + z * 5), 0, 4095);
        labels[j] = bucket;
        bins[bucket]++;
      }
      let total = 0;
      for (let i = 0; i < bins.length; i++) {
        const count = bins[i];
        bins[i] = total;
        total += count;
      }
      for (let i = 0; i < n; i++) order.array[bins[labels[i]]++] = i;
      order.needsUpdate = true;
    };
  }
  return { segment, build };
}
