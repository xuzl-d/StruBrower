import * as T from 'three';
import { refreshNormals } from './normals';
import {
  type Parent,
  grid,
  mesh,
  group,
  sin,
  cos,
  PI,
  TAU,
  abs,
  sqrt,
  pow,
  lerp,
  clamp,
  bell,
  vec,
  texture,
  paint,
  smoothstep,
  bake,
} from '../sculpt';
import { faceAtlas, portraitU, portraitV } from './atlas';
import { seal } from './space';
import { type Body } from './anatomy';
import { flesh } from './materials';
import { randomSource } from '../finish';

// Cross-sections of the skull, from the underside of the chin to the crown.
// y, half breadth, anterior depth, lateral depth, posterior depth.
// The lateral landmark travels from the chin to the mandibular angle and
// then the zygomatic arch. It is not the midpoint of the front and back.
const sections = [
  [-69, 0, 43, 43, 43],
  [-68, 7.72, 48.88, 40.03, 36.62],
  [-66, 12.04, 51.14, 37.52, 28.12],
  [-62, 17.65, 52.5, 29.51, 10.02],
  [-58, 22.13, 51.99, 21.95, -6.61],
  [-53, 27.58, 50.62, 12, -22.45],
  [-48, 32.35, 49.64, 3.58, -36.88],
  [-44, 35.51, 49.65, -0.37, -42.59],
  [-39, 38.76, 50.1, -2, -46.07],
  [-31, 42.94, 50.66, -2.53, -48.69],
  [-23, 45.35, 50.2, -2.97, -51.12],
  [-16, 46.61, 49.56, -3.25, -52.4],
  [-10, 47.08, 50.15, -3.03, -54.4],
  [-3, 46.63, 52.36, -2.93, -56.47],
  [6, 46.63, 55.24, -2.56, -57.99],
  [14, 47.36, 55.36, -2.26, -58.27],
  [20, 48.1, 54.93, -2.2, -57.72],
  [30, 47.38, 51.24, -2.95, -54.61],
  [40, 44.94, 44.32, -4.11, -49.92],
  [50, 38.72, 35.05, -4.12, -42.64],
  [60, 27.14, 22.89, -4.09, -30.98],
  [67, 13.01, 10.8, -2.68, -16.16],
  [69, 0, -2.4, -2.4, -2.4],
];
// Interpolating in latitude gives both poles a round tangent. Spacing is
// tighter at the chin, jaw corner and brow, where the section turns fastest.
function profile(channel: number, rows = sections) {
  const latitudes = rows.map(([y]) => Math.asin(y / 69));
  const p = rows.map((row) => row[channel]);
  const m = p.map((_, i) => {
    const lo = Math.max(i - 1, 0),
      hi = Math.min(i + 1, p.length - 1);
    return (p[hi] - p[lo]) / (latitudes[hi] - latitudes[lo]);
  });
  return (y: number) => {
    const lat = Math.asin(clamp(y, rows[0][0], rows[rows.length - 1][0]) / 69);
    let i = 0,
      hi = p.length - 1;
    while (hi > i + 1) {
      const k = (i + hi) >> 1;
      if (lat < latitudes[k]) hi = k;
      else i = k;
    }
    const span = latitudes[i + 1] - latitudes[i];
    const t = (lat - latitudes[i]) / span;
    const d = p[i + 1] - p[i],
      s = m[i] * span,
      e = m[i + 1] * span;
    return p[i] + t * (s + t * (3 * d - 2 * s - e + t * (s + e - 2 * d)));
  };
}
export const width = profile(1);
const anterior = profile(2),
  lateral = profile(3),
  posterior = profile(4);
export function hairline(a: number) {
  const front = cos(a);
  const temples = smoothstep(abs(sin(a)), 0.65, 1);
  const nape = lerp(-49.1, -5, smoothstep(front, -0.848, 0.163));
  // Leave a curved opening just above the ear, with a narrow temple point.
  const arch = smoothstep(-front, -0.096, 0.211) * (1 - smoothstep(-front, 0.275, 0.602));
  const side = lerp(nape, 3.44 - 6.26 * bell(front + 0.03, 0.121), arch);
  return (
    lerp(
      side - 5.41 * bell(front - 0.117, 0.067),
      37.5 -
        2.26 * bell(sin(a), 0.202) +
        8.21 * sin(a * 2.61) ** 2 -
        19 * temples +
        1.64 * sin(13 * a + 0.41) * sin(a * 8 - 1.71),
      smoothstep(front, 0.12, 0.66),
    ) +
    0.43 * sin(a * 17) +
    0.61 * sin(9 * a)
  );
}
const tip = (a: number, y: number, w: number, h: number) => bell(a, w) * bell(y, h);
// Sagittal landmarks. The central relief is narrow between the eye sockets,
// wider over the lips. Each row gives height, projected depth and half-span.
const midline = [
  [-69, 43, 14],
  [-66, 51.3, 15.4],
  [-62, 52.86, 16.1],
  [-59, 52.46, 16.6],
  [-55, 51.27, 16.1],
  [-53, 50.58, 15.2],
  [-51.4, 50.99, 14.7],
  [-49.2, 52.71, 14.06],
  [-47.86, 53.19, 14.36],
  [-46.51, 53.14, 14.3],
  [-45.28, 52.19, 15.1],
  [-44.77, 52.73, 14.3],
  [-44, 53.55, 14.36],
  [-42.65, 54.03, 14.22],
  [-41.43, 53.95, 13.2],
  [-39.6, 53.4, 11.75],
  [-37.15, 53.73, 10.2],
  [-36.09, 54.96, 8.33],
  [-35.08, 56.43, 7.52],
  [-34.25, 58.97, 6.97],
  [-32.81, 61.04, 6.28],
  [-29.94, 62.82, 6.17],
  [-28.1, 62.61, 6.05],
  [-24, 60.94, 5.77],
  [-20, 58.95, 5.48],
  [-16, 56.64, 5.57],
  [-12.3, 54.83, 6.08],
  [-10.17, 54.61, 6.84],
  [-8.29, 54.89, 7.56],
  [-4.44, 56.98, 8.94],
  [-1.15, 58.27, 9.67],
  [2.1, 58.47, 13.47],
  [7.2, 58.04, 15.48],
  [14.7, 56.65, 17.84],
  [21, 55.03, 22.1],
  [28, 52.33, 24.03],
  [34, 48.24, 26],
  [40, 44.32, 24],
];
const centralDepth = profile(1, midline);
const span = profile(2, midline);
function contour(x: number, y: number) {
  const a = abs(x);
  // The outer canthus wraps back into the temple. The lids are sampled
  // from this same surface, so the socket remains closed in a turn.
  function planes(u: number) {
    const socket =
      -4.82 * tip(u - 15.83, y + 7.53, 10.14, 8.35) -
      4.52 * tip(u - 34.4, y + 6.53, 7.74, 7.01) -
      1.76 * tip(u - 12.4, y + 8.62, 4.89, 6.34) +
      0.82 * tip(u - 22.3, y + 12.78 - 0.238 * (u - 22.3), 10.4, 1.68) -
      0.361 * tip(u - 21.4, y + 15.4 - 0.227 * (u - 21.4), 8.84, 1.74);
    const brow =
      3.15 * tip(u - 21, y - 1.71 - 0.28 * (u - 13), 18.56, 6.06) +
      0.87 * tip(u - 15.62, y + 0.74 - 0.296 * (u - 13), 10.81, 3.65) -
      0.64 * tip(u - 20, y + 3.2 - 0.287 * (u - 17.1), 13.9, 1.71) -
      0.94 * tip(u - 10.68, y - 15.74, 8.91, 11.32) +
      0.77 * tip(u, y - 16.12, 6.43, 10.78);
    const cheek =
      2.54 * tip(u - 28, y + 19.82 - 0.2 * (u - 28), 15.32, 13.1) +
      1.18 * tip(u - 19, y + 26.65, 17.79, 15.8) +
      0.67 * tip(u - 26.8, y + 40.32 - 0.19 * (u - 26), 13.89, 15.48);
    const wing =
      4.32 * tip(u - 7.79, y + 31.37, 3.54, 3.44) -
      0.196 * tip(u - 6.06, y + 28.89, 1.79, 2.18) -
      0.91 * tip(u - 10.61, y + 31.42, 1.4, 3.13) -
      2.25 * tip(u - 5.93, y + 33.54 - 0.134 * (u - 5.62), 3.15, 1.31);
    const mouth =
      0.56 * tip(u - 3.34, y + 41, 2.34, 2.34) -
      0.32 * tip(u - 14.13, y + 44.56, 1.62, 2.12) +
      0.17 * tip(u - 20.5, y + 39.7 + 0.68 * (u - 20.52), 8.12, 8.15);
    return socket + brow + cheek + wing + mouth;
  }
  const lipArc = (0.487 * smoothstep(a, 0, 17.85) + 0.429 * (1 - bell(a, 2.06)) + 0.332 * bell(a-4.17,2.75)) * bell(y + 44.1, 5.08);
  const v = y - lipArc;
  const relief = centralDepth(v) - anterior(y) - planes(0);
  // Wide perioral support continues underneath the narrow nasal spine.
  const support = 2.79 * bell(y + 38.5, 10.99);
  return (
    planes(a) +
    ((relief - support) * bell(x, span(v)) * (1-smoothstep(a,10.55,18.62)*bell(y+44,7.22)) + support * bell(x, 15.74)) * (1 - smoothstep(y, 33, 40))
  );
}
export function surface(x: number, y: number, frontSide = true) {
  const side = lateral(y);
  const a = clamp(abs(x) / Math.max(width(y), 0.00001), 0, 1);
  if (!frontSide) return side + (posterior(y) - side) * sqrt(1 - a * a);
  const n =
    2.12 + 0.046 * bell(y + 42.6, 14.38) + 0.159 * smoothstep(y, -43, -14) - 0.274 * smoothstep(y, 11, 64);
  const shell = side + (anterior(y) - side) * pow(1 - pow(a, n), 1 / n);
  return (
    shell +
    contour(x, y) * (1 - smoothstep(a, 0.84, 0.999)) * smoothstep(y, -69, -64) * (1 - smoothstep(y, 44, 61))
  );
}
function muscle(x: number, y: number) {
  return 1.52 * tip(abs(x) - 29, y + 25, 12.5, 11.3) - 0.393 * tip(abs(x) - 15.43, y + 43.2, 3.42, 3.2);
}
interface Expression {
  blink: number;
  wink: number;
  smile: number;
  lift: number;
  horizontal: number;
  vertical: number;
}

// Allocate more of the longitudinal edges to the nasal bridge and lips
// without stretching the back of the head or shifting the UV seam.
function meridian(u: number) {
  const a = (u - 0.5) * TAU;
  return a - 0.397 * a * bell(a, 0.437);
}
// Sample the same facial atlas on the head and the moving eyelid margins.
function faceUV(uv: T.BufferAttribute | T.InterleavedBufferAttribute, i: number, x: number, y: number) {
  const a = abs(x);
  // Transfer the painted landmarks onto the changed orbital rim and
  // lower face. Position, not UV, determines the silhouette and relief.
  const orbital = smoothstep(y, -24, -11) * (1 - smoothstep(y, 11, 23)) * smoothstep(a, 1.5, 10);
  const browMask = bell(y - 5.86, 10.91) * smoothstep(a, 1, 9);
  const mouth = bell(y + 42.3, 8.6) * bell(a - 15.6, 10.9);
  const lip = bell(a, 14.8) * bell(y + 44.85, 6.22);
  const forehead = smoothstep(y, -5, 10) * (1 - smoothstep(y, 27, 41));
  const paintX =
    x * (1 - 0.049 * forehead * bell(a, 13.1) - 0.032 * orbital + 0.085 * mouth + 0.021 * browMask);
  const paintY =
    y +
    2.01 +
    1.03 * bell(y + 34, 8.53) * bell(a, 11.25) +
    1.46 * bell(y + 45, 8.65) * bell(a, 22.1) +
    0.635 * mouth -
    0.165 * (y + 44.93) * lip +
    4.26 * forehead +
    1.35 * orbital +
    (-0.23 - 0.017 * (a - 20.6) - 0.378 * (y - 5.42 - 0.216 * (a - 22))) * browMask;
  // Keep a margin of unpainted skin on the side of the mandible.
  // A vertical UV shift changes the width of the footprint near the
  // chin, so the previous unscaled UV crossed the atlas boundary.
  const radius = Math.max(0.01, width(y));
  const inset = smoothstep(a / radius, 0.621, 0.962);
  const edgeX = (x * (width(paintY) + 0.88)) / radius;
  uv.setXY(i, portraitU(lerp(paintX, edgeX, inset)), portraitV(paintY));
}
// A gradual reduction in the malar plane preserves the width of the
// cheekbone while bringing the mandibular border towards the chin.
export function mandibularPlane(p:T.Vector3) {
  const {x,y,z}=p;
  const rim=smoothstep(-y,13,65)*smoothstep(z,-25,26);
  const lower=bell(y+63,11.7);
  p.x*=1-rim*(.105+.097*lower)*(.43+.57*smoothstep(abs(x),8,23));
  p.z-=1.74*lower*smoothstep(z,13,43);
  return p;
}
// The same falloff moves the brow ridge and its individual hairs.
function browWeight(a:number,y:number) {
  return tip(a - 21.14, y - 2.97 - .294 * (a - 21.14), 18.75, 6.41) * smoothstep(a,2,9);
}
function browArc(lift:number,wink:number,s:number) {
  return lift * (s > 0 ? 2.18 : 1.74) + .31 * s + wink * (s > 0 ? 3.56 : -2.12);
}
function brows(parent: Parent) {
  const mat=paint('剑眉',0xffffff,.91);
  mat.vertexColors=true;
  const base:number[]=[],weights:number[]=[],tint:number[]=[],index:number[]=[];
  const random=randomSource(47715);
  const steps=6;
  for(const s of [-1,1]) {
    const count=412;
    for(let i=0;i<count;i++){
      const u=(i+random())/count;
      const end=.127+.872*u;
      const root=Math.max(.008,end-(.074+.139*random())*smoothstep(end,.067,.393)+.019*(random()-.5));
      const fan=random();
      const level=.034+.91*fan;
      const direction=(.788-random()*.547)*(1-smoothstep(end,.11,.56))-.117+.091*random();
      const bend=(random()-.54)*.178;
      const start=base.length/3;
      const radius=.038+.061*random();
      const alpha=.078+.169*random();
      const hue=new T.Color(0x3a251e).lerp(new T.Color(0x523523),random()*.82).multiplyScalar(.641+random()*.88);
      for(let j=0;j<=steps;j++) {
        const v=j/steps,t=lerp(root,end,v),d=sin(PI*v);
        const x=4.41+33.61*t;
        const height=lerp(level-.51*direction,level+.48*direction,v)+bend*d;
        const taper=1-smoothstep(t,.772,.999);
        const bottom=-5.23+10.52*t+1.21*smoothstep(t,.6,1);
        const top=bottom+(.48+5.17*(smoothstep(t,0,.228)-.034*bell(t-.438,.179))+.654*bell(t-.741,.136))*taper;
        const y=lerp(bottom,top,height)+.214*sin(4.19*v+7.74*fan+2.2*end)+.136*sin(2.7*fan+6.26*t);
        const z=surface(x,y)+.096+alpha*d+.081*v;
        const r=radius*(.59+.41*smoothstep(v,0,.181))*(1-.986*smoothstep(v,.32,1))*(.672+.31*taper);
        const light=.62+.29*d+.266*v;
        for(const edge of [-1,1]){
          const q=y+edge*r;
          base.push(s*(x-.271*edge*r),q,z+.222*edge*r);
          weights.push(browWeight(x,q));
          tint.push(hue.r*light,hue.g*light,hue.b*light);
        }
        const p=start+2*j;
        if(j>0) {
          if(s>0) index.push(p-2,p,p-1,p-1,p,p+1);
          else index.push(p-2,p-1,p,p-1,p+1,p);
        }
      }
    }
  }
  const geo=new T.BufferGeometry();
  const position=new T.Float32BufferAttribute(base,3);
  geo.setAttribute('position',position);
  geo.setAttribute('color',new T.Float32BufferAttribute(tint,3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const obj=mesh(parent,mat,geo);
  obj.castShadow=false;
  return ({wink,lift}:Expression)=>{
    const left=browArc(lift,wink,-1),right=browArc(lift,wink,1);
    for(let i=0;i<position.count;i++) {
      const k=i*3,dy=weights[i]*(base[k]<0?left:right);
      position.setY(i,base[k+1]+dy);position.setZ(i,base[k+2]+.19*dy);
    }
    position.needsUpdate=true;
    refreshNormals(geo);
  };
}

function headSkin(atlas: T.Texture) {
  const skin = flesh('面容');
  skin.map = atlas;
  skin.roughness=.599;
  skin.bumpScale=.00117;
  // Bilinear depth comparisons keep the moving key light from creating
  // visible stair steps along the nose and the edge of the cheek in close-up.
  const skinLight = skin.onBeforeCompile;
  skin.onBeforeCompile = function (shader, renderer) {
    skinLight.call(this, shader, renderer);
    // A narrower diffusion lobe on the strong back light preserves the
    // illuminated ridge without washing out the orbital and nasal planes.
    shader.fragmentShader=shader.fragmentShader.replace('vec3 scatter = vec3(0.254, 0.16, 0.108);',
      `float hard = smoothstep(3.8,10.,directLight.color.r);
       vec3 scatter = mix(vec3(.24,.167,.102),vec3(.118,.064,.046),hard);`);
    // Narrow oily highlight along the septum and on the vermilion.
    shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
       vec2 mm=(vMapUv-vec2(.5,.75))*vec2(238.45,292.);
       vec2 bridge=(mm-vec2(0.,-22.3))*vec2(.132,.076);
       vec2 lip=(mm-vec2(0.,-44.3))*vec2(.082,.413);
       roughnessFactor-=.198*exp(-dot(bridge,bridge))+.174*exp(-dot(lip,lip));`);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <shadowmap_pars_fragment>',
      T.ShaderChunk.shadowmap_pars_fragment
        .replace('#if defined( SHADOWMAP_TYPE_PCF )', '#if 0')
        .replace(
          '#elif defined( SHADOWMAP_TYPE_PCF_SOFT )',
          '#elif defined( SHADOWMAP_TYPE_PCF ) || defined( SHADOWMAP_TYPE_PCF_SOFT )',
        )
        .replace(
          'return step( compare, depth );',
          'return smoothstep(compare - 0.00047, compare + 0.00047, depth);',
        ),
    );
  };
  // Along the exposed mandibular border, from the chin through the
  // gonion to the nape. The underside is connected to the torso in
  // neck.ts. There is no pole, cap, or interior surface under the chin.
  const jaw = [
    [0, -66.44, 50.94],
    [11.51, -64.82, 46.59],
    [19.83, -61.66, 35.95],
    [25.56, -57.85, 23.66],
    [30.29, -53.16, 12.48],
    [33.96, -48.06, 1.22],
    [35.24, -43.55, -10.47],
    [33.81, -40.38, -20.07],
    [30.75, -39.64, -27.89],
    [25.39, -39.95, -34.98],
    [18.57, -40.55, -40.28],
    [9.74, -41.05, -43.92],
    [0, -41.25, -45.02],
  ].map(([x,y,z])=>vec(x,y,z));
  const loop = new T.CatmullRomCurve3(
    jaw.concat(jaw.slice(1,-1).reverse().map(p=>vec(-p.x,p.y,p.z))),true,'catmullrom'
  );
  const cols = 288, rows = 272;
  const track = Array.from({length:cols+1},(_,i)=>{
    const a = meridian(i/cols);
    const rim=loop.getPoint((a/TAU+1)%1);
    const x=width(rim.y)*sin(a), z=surface(x,rim.y,cos(a)>=0);
    return {a,rim,dx:rim.x-x,dz:rim.z-z};
  });
  const geo = grid(
    cols,rows,
    (u, v) => {
      const {a,rim,dx,dz}=track[Math.round(u*cols)];
      const h = lerp(jaw[0].y,69,sin(PI/2*v));
      const y = h+(rim.y-jaw[0].y)*(1-smoothstep(h,jaw[0].y,10));
      const x=width(y)*sin(a), z=surface(x,y,cos(a)>=0);
      const adjust=1-smoothstep(h,jaw[0].y,-25);
      return mandibularPlane(vec(x+dx*adjust,y,z+dz*adjust));
    },
    (u, v, { x, y, z }) => {
      const edge = hairline(meridian(u));
      const a=abs(x);
      const ao =
        1 -
        0.817 * smoothstep(y, edge - 8.22, edge + 3.67) -
        0.17 * (1-smoothstep(v,0,0.126)) -
        0.316 * tip(z + 15, y + 16.7, 12.61, 23.3) * smoothstep(a, 30, 41) -
        0.095 * smoothstep(a, 39, 50) -
        0.061 * tip(a - 22.19, y + 17.3, 18.2, 8.2);
      const cheek = smoothstep(a, 14.6, 33.6) * bell(y + 26.6, 27.21) * smoothstep(z,-27,12);
      const lip = smoothstep(z, 37, 50) * tip(x, y + 47.8, 12.81, 2.27);
      const mouthY=-45.375+.588*bell(a-3.74,2.96)+.682*smoothstep(a,7,14.33);
      const part=smoothstep(z,37,49)*bell(y-mouthY,.495)*(1-smoothstep(a,12,15.37));
      const warm=0.118*cheek+0.121*(1-smoothstep(z,-11,48))*bell(y+37,42)+.28*(1-smoothstep(v,0,.101))*smoothstep(z,-15,27);
      return new T.Color(
        1.001,
        1 - warm - 0.129 * lip,
        1 - 1.23*warm - 0.107 * lip,
      ).multiplyScalar((1-.653*part)*Math.max(0.034, ao) * (0.889 + 0.111 * smoothstep(z, -12, 40)));
    },
  );
  const { position: p, uv } = geo.attributes;
  const rest = p.clone();
  const deltas: number[][] = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i);
    const a = abs(x);
    const front = abs(uv.getX(i) - 0.5) < 0.25;
    if (front) {
      faceUV(uv, i, x, y);
    } else {
      const a=uv.getX(i)-0.5, t=smoothstep(abs(a),.25,.482);
      uv.setXY(i,portraitU(Math.sign(a)*lerp(57,0,smoothstep(t,.65,1))),portraitV(lerp(y,-71,smoothstep(t,0,.63))));
    }
    if (!front) continue;
    const falloff =
      smoothstep(p.getZ(i), 12, 29) *
      (1 - smoothstep(a / Math.max(width(y), 0.01), 0.778, 0.989)) *
      smoothstep(y, -68, -60);
    if (!falloff) continue;
    const corner = tip(a - 15.55, y + 44.2, 9.7, 5.4);
    const brow = browWeight(a,y);
    const cheek = tip(a - 27, y + 27, 17, 9);
    if (y < -8 || brow > 0.001)
      deltas.push([
        i,
        muscle(x, y) * falloff,
        corner * falloff,
        cheek * falloff,
        brow * falloff,
        x < 0 ? -1 : 1,
      ]);
  }
  function deform({ smile, lift, wink }: Expression) {
    for (const [i, dz, corner, cheek, brow, s] of deltas) {
      const arch = brow * browArc(lift,wink,s);
      p.setX(i, rest.getX(i) + corner * smile * s * 1.94);
      p.setY(i, rest.getY(i) + arch + smile * (cheek + corner * (2.3 - 1.31 * s - wink * s)));
      p.setZ(i, rest.getZ(i) + dz * smile + 0.19 * arch);
    }
    p.needsUpdate = true;
  }
  return {geo,cols,rows,skin,deform};
}

// The helix, branching antihelix, concha and lobe share one surface.
// Normalized ear coordinates follow the same folds on either side.
function detail(parent: Parent) {
  const g = group(parent, '耳廓');
  const skin = flesh('耳廓');
  const base = new T.Color(0xe4a17c),
    warm = new T.Color(0xb4563e);
  for (const s of [-1, 1]) {
    const ear = group(g, '耳', [0, -13.62, -16.37]);
    const cols = 128;
    const surface = grid(
      cols,
      104,
      (u, v) => {
        const angle = TAU * (u - 0.5),
          lat = PI * (v - 0.5);
        const h = sin(lat),
          radial = cos(lat);
        const x = radial * sin(angle),
          z = radial * cos(angle);
        const arch = 0.884 * Math.sqrt(Math.max(0, 1 - ((h - 0.045) / 0.974) ** 2));
        const helix =
          3.42 * bell(x - arch, 0.145) * smoothstep(h, -0.812, -0.199) +
          1.69 *
            bell(h - 0.852 + 0.55 * x * x, 0.143) *
            (1 - smoothstep(x, 0.06, 0.62)) *
            bell(x - 0.07, 0.5);
        const fork = 0.124 + 0.318 * bell(h + 0.05, 0.316);
        const antihelix =
          2.37 * bell(x - fork, 0.148) * bell(h + 0.068, 0.559) +
          1.51 * bell(h - 0.244 + 0.278 * x, 0.092) * bell(x - 0.011, 0.417) +
          1.03 * bell(h + 0.383 - 0.145 * x, 0.135) * bell(x - 0.139, 0.356);
        const bowl =
          4.16 * tip(x + 0.087, h + 0.085, 0.38, 0.26) +
          1.89 * tip(x + 0.405, h + 0.32, 0.192, 0.112) +
          2.44 * tip(x - 0.219, h - 0.499, 0.272, 0.251) +
          1.34 * bell(x - arch + 0.231, 0.113) * bell(h - 0.237, 0.613);
        const tragus = 3.53 * tip(x + 0.416, h + 0.101, 0.186, 0.177);
        const lobe = 1.57 * tip(x + 0.127, h + 0.758, 0.638, 0.244);
        // Positive x runs back along the helix. Its exposed surface
        // faces laterally, with a narrower, forward-turning lobule.
        const relief = smoothstep(z, 0, 0.412) * (helix + antihelix + tragus + lobe - bowl);
        const forward = -5.83 * h - 13.82 * x * (1 + h * 0.164 - 0.062 * bell(h + 0.5, 0.323)) + 0.278 * z;
        const base = 45.12 + 1.36 * h - 2.81 * smoothstep(-h, 0.332, 1) + 8.09 * x;
        return vec(
          s * (base + (10.32 - 3.05 * smoothstep(z, -0.28, 0.19)) * z + 1.18 * relief),
          19.79 * h,
          forward + 0.009 * relief,
        );
      },
      (u, v, p) => {
        const h = sin(PI * (v - 0.5)),
          x = sin(TAU * (u - 0.5)) * cos(PI * (v - 0.5));
        const canal = tip(x + 0.266, h - 0.033 - 0.57 * (x + 0.266), 0.131, 0.218);
        const notch = tip(x + 0.411, h + 0.316 - 0.13 * x, 0.144, 0.122);
        const fold = bell(x - 0.68 * sqrt(Math.max(0, 1 - h * h)), 0.098) * bell(h - 0.158, 0.558);
        const auricle = tip(x - 0.119, h - 0.507 + 0.119 * x, 0.416, 0.225);
        const concha = tip(x + 0.046, h + 0.142, 0.372, 0.212);
        const crest = tip(x + 0.43, h + 0.105, 0.134, 0.186);
        const shade = clamp(
          0.24 * bell(h, 0.92) -
            0.461 * crest +
            0.724 * concha +
            0.721 * auricle +
            0.495 * fold +
            0.794 * canal +
            0.827 * notch,
          0,
          1,
        );
        const warmth = smoothstep(cos(TAU * (u - 0.5)), -0.29, 0.49);
        return base
          .clone()
          .lerp(warm, 0.215 + 0.723 * shade * warmth)
          .multiplyScalar(
            0.871 +
              0.134 * smoothstep(abs(p.x), 41.1, 51.1) -
              warmth *
                Math.min(
                  0.701,
                  0.294 * concha +
                    0.336 * auricle +
                    0.298 * fold +
                    0.473 * canal +
                    0.512 * notch -
                    0.176 * crest,
                ),
          );
      },
      s < 0,
    );
    mesh(ear, skin, seal(surface, cols));
  }
  bake(g);
}

function amber() {
  const mat = new T.MeshPhysicalMaterial({
    name: '琥珀眼',
    color: 0xffffff,
    roughness: 0.34,
    specularIntensity: 0.118,
    ior: 1.38,
    side: T.DoubleSide,
  });
  mat.vertexColors = true;
  mat.map = texture(768, 384, (c) => {
    c.fillStyle = '#cbb2a5';
    c.fillRect(0, 0, 768, 384);
    c.translate(384, 192);
    function circle(x: number, y: number, r: number, fill: string | CanvasGradient) {
      c.fillStyle = fill;
      c.beginPath();
      c.arc(x, y, r, 0, TAU);
      c.fill();
    }
    const iris = c.createLinearGradient(0, -118, 0, 126);
    ['#1b1311', '#291a13', '#62351a', '#a66428', '#db9043'].forEach((c, i) => iris.addColorStop(i * 0.25, c));
    circle(0, 0, 145, '#281a19');
    circle(0, 0, 126, iris);
    const random = randomSource(188);
    for (let i = 0; i < 234; i++) {
      const a = (i / 234) * TAU,
        r = 61 + random() * 32;
      c.beginPath();
      c.moveTo(r * cos(a), r * sin(a));
      c.lineTo(116 * cos(a + 0.014), 116 * sin(a + 0.014));
      c.lineWidth = 0.71 + random() * 1.3;
      c.strokeStyle = 'rgba(246,176,73,' + 0.52 * random() + ')';
      c.stroke();
    }
    for(let j=0;j<538;j++) {
      const a=(j/538)*TAU, span=.005+.021*random();
      const low=56+14*random(),high=81+44*random();
      c.beginPath();
      c.moveTo(cos(a)*low,sin(a)*low);
      c.bezierCurveTo(cos(a+span)*83,sin(a+span)*83,cos(a-.81*span)*91,sin(a-.81*span)*91,cos(a)*high,sin(a)*high);
      c.strokeStyle=random()>.42?'rgba(47,18,7,.48)':'rgba(255,178,79,.46)';
      c.lineWidth=.48+1.21*random();
      c.stroke();
    }
    circle(0, -6, 69, '#281316');
    circle(0, -9, 61, '#161117');
    const sky = c.createLinearGradient(0, -95, 0, 21);
    sky.addColorStop(0, 'rgba(255,228,202,.5)');
    sky.addColorStop(1, 'rgba(163,190,255,0)');
    c.beginPath();
    c.ellipse(-8, -48, 99, 42, 0.186, 0, TAU);
    c.fillStyle = sky;
    c.fill();
    circle(-76, -31, 17.21, '#fff9dd');
    circle(-24, -42, 6.62, '#fff9ef');
    circle(70, 50, 8.01, '#ffbf5d');
  });
  mat.emissiveMap = mat.map;
  mat.emissive.set(0xffcb88);
  mat.emissiveIntensity = 0.141;
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
       // Warm caustic in the lower iris and a small moving corneal glint.
       vec2 iris=(vMapUv-.5)*vec2(2.,1.);
       float radius=length(iris);
       float lower=exp(-285.*pow(abs(radius-.267),2.))*smoothstep(.012,.219,-iris.y);
       vec3 sky=reflect(-normalize(vViewPosition),normal);
       float glint=pow(max(0.,dot(sky,normalize(vec3(-.29,.244,.93)))),435.);
       totalEmissiveRadiance+=vec3(.047,.015,.005)*lower+vec3(.618,.477,.263)*glint+1.1*vec3(1.,.792,.47)*smoothstep(.873,.986,texture2D(emissiveMap,vMapUv).g);`,
    );
  };
  return mat;
}

const lashes = paint('睫线', 0x341e17, 0.86);
const crease = paint('眼褶', 0x713427, 0.836);

// Short tapered fibres grow directly from the moving lid margins.
// Curled tips point out of the face, not toward the review camera.
function fringe(g: Parent, side: number, cols: number, lower: boolean) {
  const random = randomSource(lower ? 885 : 847);
  const arcs: { column: number; length: number; spread: number; width: number; lift: number }[] = [];
  const tris: number[] = [];
  const steps = 5;
  for (let i = lower ? 16 : 10; i < cols; i++) {
    if (lower && random() < 0.54) continue;
    const u = i / cols;
    const fan = smoothstep(u, 0.1, 0.85);
    const length = (0.79 + random() * 0.44) * (lower ? 2.56 : 4.16) * (0.42 + 0.58 * fan);
    const spread = (0.18 + 1.03 * fan + 0.29 * (random() - 0.5)) * side;
    const width = (lower ? 0.054 : 0.084) * (0.81 + 0.36 * random());
    const base = arcs.length * (steps + 1) * 2;
    arcs.push({ column: i, length, spread, width, lift: 0.57 + 0.33 * random() });
    for (let j = 0; j < steps; j++) {
      const k = base + 2 * j;
      tris.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const hair = new T.BufferGeometry();
  const data = new T.BufferAttribute(new Float32Array(6 * (steps + 1) * arcs.length), 3);
  hair.setIndex(tris);
  hair.setAttribute('position', data);
  hair.setAttribute('normal', new T.BufferAttribute(new Float32Array(data.count * 3), 3));
  const obj = mesh(g, paint('睫线', lower ? 0x5a3327 : 0x301b17, 0.91), hair);
  obj.castShadow = false;
  return (lid: T.BufferAttribute | T.InterleavedBufferAttribute, close: number) => {
    let p = 0;
    for (const arc of arcs) {
      const root = arc.column + (cols + 1) * (lower ? 8 : 2);
      for (let j = 0; j <= steps; j++) {
        const t = j / steps,
          d = arc.length * t;
        const x = lid.getX(root) + arc.spread * d;
        const slope = lower ? -0.67 : 0.124 + 0.86 * t - 0.87 * close;
        const y = lid.getY(root) + arc.lift * slope * d;
        const z = lid.getZ(root) + (0.905 - 0.34 * t) * d;
        const radius = arc.width * (1 - 0.978 * t);
        const tilt = side * (0.66 + 0.41 * t);
        data.setXYZ(p++, x - radius, y + radius * tilt, z + radius * arc.spread);
        data.setXYZ(p++, x + radius, y - radius * tilt, z - radius * arc.spread);
      }
    }
    data.needsUpdate = true;
    refreshNormals(hair);
  };
}

function eyes(g: Parent, atlas: T.Texture) {
  const lowerLid = flesh('眼缘'),
    lid = flesh('眼睑');
  lowerLid.map = lid.map = atlas;
  const iris = amber();
  const meniscus = paint('泪线',0x9e5a42,.327);
  meniscus.vertexColors=true;
  const move: ((state: Expression) => void)[] = [];
  for (const s of [-1, 1]) {
    for (const [layer, material] of [iris, lashes, lowerLid, lid, crease,meniscus].entries()) {
      const cols = 90,
        rows = [30, 6, 10, 12, 3, 4][layer];
      const geo = grid(
        cols,
        rows,
        () => vec(),
        layer === 0
          ? (u, v) =>
              new T.Color(0xfff1e7).multiplyScalar(
                Math.max(0.226, 1.063 - 0.381 * v * v - 0.507 * pow(2 * u - 1, 2)),
              )
          : layer === 2
            ? (u, v) =>
                new T.Color(1, 1 - 0.119 * v, 1 - 0.122 * v).multiplyScalar(
                  0.856 +
                    0.118 * bell(v - 0.617, 0.192) -
                    0.421 * bell(v - 0.933, 0.103) -
                    0.114 * pow(2 * u - 1, 4),
                )
            : layer === 3
              ? (u, v) =>
                  new T.Color(0xfff7ee).multiplyScalar(
                    0.918 +
                      0.082 * bell(v - 0.42, 0.223) -
                      0.148 * bell(v - 0.71, 0.121) -
                      0.116 * pow(2 * u - 1, 4),
                  )
              : layer===5 ? (u,v)=>new T.Color(1,.68+.32*u,.58+.42*u).multiplyScalar(.55+.61*bell(v-.47,.24)) : undefined,
        s < 0,
      );
      const obj = mesh(g, material, geo);
      obj.castShadow = false;
      const updateFringe = layer === 1 || layer === 2 ? fringe(g, s, cols, layer === 2) : null;
      const { position, uv } = geo.attributes;
      move.push(({ blink, wink, smile, lift, horizontal, vertical }) => {
        const close = s < 0 ? Math.max(blink, wink) : blink;
        for (let i = 0; i <= cols; i++) {
          const u = i / cols,
            w = sin(PI * u),
            f = pow(w, 0.776);
          const x = s * (10.02 + 22.67 * u);
          const sill = -9.57 + 5.24 * u + 0.263 * smile - 0.31 * w - 0.944 * u ** 7;
          const shut = sill + (0.64 + smile * 1.49) * w;
          const lo = lerp(sill - f * (4.93 - .97 * smile - .681 * u), shut, close);
          const hi = lerp(sill + f * (2.93 + u * .76 + 0.476 * lift - 0.129 * s), shut, close);
          const eyeOffset = 21.89 * s + horizontal;
          for (let j = 0; j <= rows; j++) {
            const v = j / rows,
              k = j * (cols + 1) + i;
            let y = lerp(lo, hi, v);
            let height = 0.41 + (1 - close) * 1.58 * w * (1 - (2 * v - 1) ** 2);
            if (layer === 1) {
              y = hi + (v - 0.27) * (0.176 + 1.156 * f + 1.297 * u * smoothstep(1 - u, 0, 0.068));
              height = 1.04 + (0.31 + u * 0.197) * sin(PI * v);
            } else if (layer === 2) {
              y = lo + (v - 0.815) * (0.56 + 2.12 * f);
              height = -0.082 + 0.68 * smoothstep(v, 0, 0.68) + 0.436 * bell(v - 0.758, 0.245);
            } else if (layer === 3) {
              y = hi + (0.94 + 3.06 * w) * v;
              height = 1.037 + 0.97 * w * sin(PI * v) - 1.225 * smoothstep(v, 0.05, 0.93);
            } else if (layer === 4) {
              y = hi + 0.719 + 2.484 * w + 0.369 * w * (v - 0.54);
              height = 0.614 * w;
            } else if(layer===5){
              y=lo+(.19+.31*bell(u,.147))*(v-.23);
              height=1.06+.158*sin(PI*v);
            }
            const edge = smoothstep(w, 0, 0.276);
            height *= 0.18 + 0.82 * edge;
            if (layer > 0) y = lerp(layer === 2 ? lo : hi, y, 0.16 + 0.84 * edge);
            position.setXYZ(k, x, y, surface(x, y) + height + smile * muscle(x, y));
            if (layer === 2 || layer === 3) faceUV(uv, k, x, y);
            if (layer === 0) uv.setXY(k, 0.5 + (x - eyeOffset) / 25.51, 0.5 + (y + 7.65 - vertical) / 12.755);
          }
        }
        position.needsUpdate = true;
        updateFringe?.(position, close);
        if (layer === 0 || layer === 2 || layer === 3) uv.needsUpdate = true;
        refreshNormals(geo);
      });
    }
  }
  return (state: Expression) => move.forEach((fn) => fn(state));
}

export function features(parent: Parent, rig: Body) {
  const face = group(parent, '哪吒 · 眉目', [rig.head.x, rig.head.y, rig.head.z]);
  const atlas = faceAtlas(width);
  const sculpt = headSkin(atlas),
    bristles=brows(face),gaze = eyes(face, atlas);
  detail(face);
  let touch = -20,
    previous = 0;
  function express(t: number, x: number, y: number) {
    previous = t;
    const phase = (t + 10.61) % 10.61;
    const wink = Math.max(bell(t - touch - 0.34, 0.167), 0.934 * bell(phase - 6.415, 0.18));
    const blink = Math.max(bell(phase - 2.953, 0.077), bell(phase - 8.322, 0.083), bell(phase - 8.62, 0.074));
    const smile = clamp(
      0.158 + 0.095 * cos(1.17 * t) + 0.55 * bell(phase - 6.6, 0.934) + 0.69 * bell(t - touch - 0.41, 0.38),
      0,
      1,
    );
    const lift = 0.464 * sin(t * 1.98) + 0.37 * wink;
    const look = 1.51 * bell(phase - 3.61, 0.78);
    const state = {
      wink,
      blink,
      smile,
      lift,
      horizontal: x * 1.95 + 0.49 + 0.48 * sin(t * 1.267) + look,
      vertical: 1.341 + 0.324 * sin(1.834 * t) + 1.11 * y,
    };
    sculpt.deform(state);bristles(state);
    gaze(state);
    face.rotation.set(
      0.238 + 0.026 * sin(1.92 * t) - 0.034 * wink - 0.061 * y,
      -0.181 + 0.068 * sin(1.08 * t) - 0.073 * wink + 0.108 * x,
      -0.238 + 0.046 * sin(1.592 * t) + 0.082 * wink,
      'ZXY',
    );
    if (rig.standing) face.rotation.set(0, 0, 0);
  }
  return {
    face,
    sculpt,
    express,
    react: () => {
      touch = previous;
    },
  };
}
