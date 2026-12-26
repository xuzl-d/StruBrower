import * as T from 'three';
import { type Animator, group, cos, sin, vec, TAU, smoothstep } from '../sculpt';
import { randomSource } from '../finish';

// Tileable scalar field. Trilinear sampling gives turbulence a stable
// world-space structure as the camera moves through the plumes.
function noiseField() {
  const rand = randomSource(1249);
  const size = 64;
  const samples = new Uint8Array(size ** 3);
  for (let i = 0; i < samples.length; i++) samples[i] = rand() * 256;
  const map = new T.Data3DTexture(samples, size, size, size);
  map.format = T.RedFormat;
  map.type = T.UnsignedByteType;
  map.minFilter = map.magFilter = T.LinearFilter;
  map.wrapS = map.wrapT = map.wrapR = T.RepeatWrapping;
  map.unpackAlignment = 1;
  map.needsUpdate = true;
  return map;
}
const vertex = `
  varying vec3 eye,farFace;
  varying float farDepth;
  void main(){
    eye=(inverse(modelViewMatrix)*vec4(0.,0.,0.,1.)).xyz*.01;
    farFace=position*.01;
    farDepth=-(modelViewMatrix*vec4(position,1.)).z;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  }
`;
const fragment = `
  precision highp sampler3D;
  varying vec3 eye,farFace;
  varying float farDepth;
  uniform sampler3D density;
  uniform mat4 projectionMatrix,modelViewMatrix;
  uniform vec3 extent;
  uniform sampler2D sceneDepth;
  uniform vec2 invSize;
  uniform float seconds,seed;
  float noise3(vec3 p){return texture(density,p*(1./64.)).r;}
  float fbm(vec3 p){
    vec3 d=vec3(noise3(p*.73),noise3(p*.67+5.75),noise3(p*.72+14.4))-.5;
    p+=d*1.53;
    return .519*noise3(p)+.283*noise3(2.27*p)+.14*noise3(4.36*p)+.058*noise3(9.2*p);
  }
  float fire(vec3 p){
    float t=seconds+seed;
    #if defined(BLADE)
      float u=clamp((p.y+.91)/2.21,0.,1.);
      float w=.078+.217*sin(3.14159*pow(u,.61))-.067*u;
      float base=max(0.,-p.y-.68);
      float edge=abs(abs(p.x)-w);
      float dist=length(vec2(edge,1.22*p.z));
      dist+=max(0.,abs(p.y-.14)-1.146);
      float spread=1.-smoothstep(-.16,1.28,p.y);
      float wick=max(0.,-p.y-1.07);
      if(dist>.52+.87*spread)return 0.;
      vec3 q=vec3(p.x*1.41,p.y*.845+t*1.42,p.z*1.7);
      q.x+=.12*sin(p.y*8.+4.*t)-base*.18;
      float g=fbm(q*5.29+seed);
      float core=.637*exp(-17.*dist);
      float tail=length(vec2(abs(p.x)-w-.38*wick,p.z*1.13));
      float sparks=.347*exp(-8.7*tail)*spread;
      float field=mix(dist,tail+.243*wick,spread);
      float plume=max(0.,1.63*(g-.425)+sparks-.814*field);
      return (core+plume*(.51+spread*.98))*(1.-smoothstep(1.09,1.36,p.y))*
        (1.-smoothstep(1.54,1.91,-p.y));
    #elif defined(TRAIL)
      float u=.5+.5*p.y/extent.y;
      float pulse=sin(3.14159*u);
      vec2 center=vec2(.116*sin(6.28*u+t*1.69)+.047*sin(16.7*u-2.37*t),
        .17*cos(7.5*u-1.61*t)+.227)*pulse;
      vec2 rad=p.xz-center;
      float d=length(rad);
      if(d>.49)return 0.;
      vec3 q=vec3(rad.x*9.,p.y*3.26+t*3.7,rad.y*8.2);
      float v=fbm(q);
      float f=exp(-14.*d)*(.352+.465*v)+1.94*(v-.462)-1.09*d;
      float land=1.-.6*pulse*pulse;
      return max(0.,f)*(.72+.295*land)*(1.-smoothstep(.0,max(pulse,.224),.224));
    #else
      float r=length(p.xy);
      float lift=max(0.,p.y-.22);
      vec3 q=vec3(p.x+.18*lift,p.y,p.z*1.4);
      float d=length(vec2(r-.777,q.z));
      if(d>.806)return 0.;
      float angle=1.83*t;
      vec2 v=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*q.xy;
      float base=noise3(vec3(v*4.,t));
      q.y-=t*1.64;
      q.x+=.15*sin(5.23*p.y-2.8*t);
      float g=fbm(q*6.15+seed);
      float main=exp(-19.13*d);
      float tongue=(1.015+lift*.493)*(g-.438)+.26*(base-.465);
      float inner=smoothstep(.39,.806,r);
      float density=max(0.,.704*main+1.61*tongue-d*(.90-.246*lift));
      // Work in wheel space. The foot is supported by the warm upper
      // rim, with the hot plume escaping to either side of the sole.
      float channel=abs(p.x+.09*sin(4.*p.y+t*2.31))+.14*abs(p.z);
      float contact=smoothstep(.531,.836,p.y)*(1.-smoothstep(.521,.946,channel));
      float spur=abs(channel-.872+.163*(p.y-.397)-.127*(base-.5));
      float wick=max(0.,(g-.464)*2.36-spur*1.83-.244*abs(p.z));
      density+=.756*wick*smoothstep(.31,.714,p.y)*(1.-smoothstep(1.02,1.52,p.y));
      return density*(1.-.99*contact)*(.29+.71*inner)*(1.-smoothstep(.583,.794,d));
    #endif
  }
  void main() {
    vec3 dir=normalize(farFace-eye);
    vec3 t0=(-extent-eye)/dir, t1=(extent-eye)/dir;
    vec3 nearT=min(t0,t1);
    float start=max(0.,max(nearT.x,max(nearT.y,nearT.z)));
    float stop=length(farFace-eye);
    if(invSize.x>0.){
      float z=-texture2D(sceneDepth,gl_FragCoord.xy*invSize).g;
      if(z>0.) stop*=min(1.,z/farDepth);
      if(stop<=start)discard;
    }
    float stepLen=(stop-start)/56.;
    float jit=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    float t=start+jit*stepLen;
    vec3 sum=vec3(0.);
    float hit=stop;
    for(int i=0;i<56;i++){
      vec3 p=eye+t*dir;
      float h=fire(p);
      if(h>.011){
        hit=min(hit,t);
        vec3 hue=mix(vec3(1.,.023,.001),vec3(1.,.347,.008),smoothstep(.13,.544,h));
        hue+=vec3(.211,.282,.126)*smoothstep(.453,.821,h);
        sum+=hue*(h*h+.069*h)*stepLen;
      }
      t+=stepLen;
    }
    if(hit>=stop || sum.r<.00006)discard;
    vec4 clip=projectionMatrix*modelViewMatrix*vec4(100.*(eye+dir*hit),1.);
    gl_FragDepth=(clip.z/clip.w+1.)*.5;
    #ifdef BLADE
      gl_FragColor=vec4(sum*41.,1.);
    #elif defined(TRAIL)
      gl_FragColor=vec4(sum*66.,1.);
    #else
      gl_FragColor=vec4(sum*93.,1.);
    #endif
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function ash(parent: T.Group, sources: T.Vector3[], animate: Animator[]) {
  const count = 2891,
    rng = randomSource(5802);
  const geometry = new T.BufferGeometry();
  const p = new T.BufferAttribute(new Float32Array(count * 3), 3);
  const color = new T.BufferAttribute(new Float32Array(count * 3), 3);
  const scale = new T.BufferAttribute(new Float32Array(count), 1);
  const tilt = new T.BufferAttribute(new Float32Array(count), 1);
  geometry.setAttribute('position', p);
  geometry.setAttribute('color', color);
  geometry.setAttribute('size', scale);
  geometry.setAttribute('tilt', tilt);
  const mat = new T.ShaderMaterial({
    transparent: true,
    vertexColors: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    uniforms: { pixels: { value: 1 } },
    vertexShader: `
      attribute float size,tilt;
      uniform float pixels;
      varying vec3 tint;
      varying vec2 axis;
      void main(){
        vec4 v=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*v;
        gl_PointSize=clamp(pixels*size/max(.51,-v.z),1.,66.*pixels);
        axis=vec2(cos(tilt),sin(tilt));
        tint=color;
      }`,
    fragmentShader: `
      varying vec3 tint;
      varying vec2 axis;
      void main(){
        vec2 uv=gl_PointCoord-.5;
        vec2 s=mat2(axis.x,-axis.y,axis.y,axis.x)*uv;
        float a=exp(-13.*s.x*s.x-176.*s.y*s.y)+.14*exp(-dot(uv,uv)*19.);
        gl_FragColor=vec4(tint,a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const obj = new T.Points(geometry, mat);
  const frame = new T.Vector2();
  obj.onBeforeRender = (renderer) => {
    mat.uniforms.pixels.value = Math.max(0.69, renderer.getDrawingBufferSize(frame).y / 814);
  };
  obj.userData.effect = true;
  obj.frustumCulled = false;
  obj.renderOrder = 6;
  parent.add(obj);
  const seeds = Array.from({ length: count }, () => Array.from({ length: 7 }, rng));
  animate.push((t) => {
    for (let i = 0; i < count; i++) {
      const [offset, rate, hue, size, side, phase, b] = seeds[i];
      const age = (1 + offset + t * (0.181 + 0.397 * rate)) % 1;
      const ang = phase * TAU;
      const spark = sin(18 * t + ang + 97 * hue);
      let value = smoothstep(age, 0, 0.061) * (1 - age) ** 1.73 * (0.687 + 0.277 * spark);
      const a = sources[i % 3];
      const w = side - 0.45;
      if (i < 1727) {
        const r = 63 + 64 * age;
        p.setXYZ(
          i,
          a.x + r * cos(ang) + age * (-234 + 161 * side) + 14 * sin(6 * age + ang),
          a.y + r * sin(ang) + age * (134 + 301 * b),
          a.z + w * 154 + age * 146 * sin(5.27 * b),
        );
      } else {
        p.setXYZ(i, phase * 2400 - 1120 - age * 401, -131 + 1451 * side + 315 * age, (b - 0.38) * 1381);
        value *= 0.47;
      }
      scale.setX(i, (83 + size ** 4 * 425) * (1 - 0.467 * age) * (b > 0.926 ? 1.824 : 1));
      tilt.setX(i, -0.756 + w * 1.4 + 0.269 * sin(ang + age * 3.6));
      color.setXYZ(i, value * 7.66, value * (0.341 + 1.518 * hue), value * 0.049);
    }
    p.needsUpdate = color.needsUpdate = scale.needsUpdate = tilt.needsUpdate = true;
  });
}

export function inferno(actor: T.Group, wheels: T.Group[], weapon: T.Group, animate: Animator[]) {
  const density = noiseField();
  const seconds = { value: 0 };
  const sceneDepth = { value: null as T.Texture | null };
  const invSize = { value: new T.Vector2() };
  const sources: T.Vector3[] = [];
  const a = wheels[0].position.clone().add(vec(9, -68, 6));
  const b = wheels[1].position.clone().add(vec(-41, 64, -3));
  const jet = group(actor, '流焰');
  jet.position.lerpVectors(a, b, 0.5);
  jet.quaternion.setFromUnitVectors(vec(0, 1, 0), vec().subVectors(b, a).normalize());
  jet.userData.effect = true;
  for (const [i, owner] of [...wheels, weapon, jet].entries()) {
    const blade = i === 2;
    const trail = i === 3;
    const e = trail
      ? vec(0.69, a.distanceTo(b) * 0.005 + 0.1, 0.83)
      : blade
        ? vec(1.018, 1.94, 0.736)
        : vec(1.59, 1.69, 0.633);
    const h = group(owner, blade ? '枪焰' : '轮焰', [0, blade ? 581 : 0, 0]);
    h.userData.effect = true;
    const mat = new T.ShaderMaterial({
      side: T.BackSide,
      blending: T.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      defines: blade ? { BLADE: 1 } : trail ? { TRAIL: 1 } : {},
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: {
        sceneDepth,
        invSize,
        density: { value: density },
        seconds,
        seed: { value: i * 3.913 },
        extent: { value: e },
      },
    });
    const box = new T.Mesh(new T.BoxGeometry(e.x * 200, e.y * 200, e.z * 200), mat);
    box.renderOrder = 5;
    box.userData.volume = true;
    h.add(box);
    if (trail) continue;
    const light = new T.PointLight(0xff721a, 3, 6.51, 1.51);
    light.position.set(0, blade ? -35 : -6, 13);
    h.add(light);
    h.updateWorldMatrix(true, false);
    sources.push(actor.worldToLocal(h.getWorldPosition(vec())));
    animate.push((t) => {
      if (blade) sources[i].copy(actor.worldToLocal(h.getWorldPosition(vec())));
      seconds.value = t;
      light.intensity =
        (blade ? 3.2 : 2.44) + 0.46 * sin(13.12 * t + i * 0.76) + 0.361 * cos(7.82 * t + 5.36 * i);
    });
  }
  ash(actor, sources, animate);
  return { sceneDepth, invSize };
}
