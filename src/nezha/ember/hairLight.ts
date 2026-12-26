import * as T from 'three';
import { vec, clamp } from '../sculpt';

// Both the solid locks and the Gaussian filaments sample the lights in
// the scene. Store pigment only on the geometry. This density grid is
// in head space, so it follows the head, independent of the camera.
export function hairLight() {
  const nx = 58,
    ny = 64,
    nz = 60;
  const field = new Uint8Array(nx * ny * nz);
  const texture = new T.Data3DTexture(field, nx, ny, nz);
  texture.format = T.RedFormat;
  texture.magFilter = texture.minFilter = T.LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  const uniforms = {
    hairDensity: { value: texture },
    hairEnergy: { value: [vec(), vec(), vec()] },
    hairRay: { value: [vec(), vec(), vec()] },
  };
  function sample(p: T.Vector3, radius: number) {
    if (radius < 2.7) return;
    const x = p.x / 6 + 23.5,
      y = p.y / 6 + 9.5,
      z = p.z / 6 + 35.5;
    const r = radius * 0.154 + 0.69;
    for (let k = Math.max(0, Math.floor(z - r)); k < Math.min(nz, z + r + 1); k++)
      for (let j = Math.max(0, Math.floor(y - r)); j < Math.min(ny, y + r + 1); j++)
        for (let i = Math.max(0, Math.floor(x - r)); i < Math.min(nx, x + r + 1); i++) {
          const d = Math.hypot(x - i, y - j, z - k);
          const index = (k * ny + j) * nx + i;
          field[index] = Math.min(255, field[index] + clamp(r - d, 0, 1) * 128);
        }
  }
  const inv = new T.Quaternion();
  function update(g: T.Object3D, lights: T.DirectionalLight[]) {
    g.getWorldQuaternion(inv).invert();
    for (let i = 0; i < 3; i++) {
      const light = lights[i],
        energy = uniforms.hairEnergy.value[i];
      if (!light || !light.visible) {
        energy.setScalar(0);
        continue;
      }
      energy.set(light.color.r, light.color.g, light.color.b).multiplyScalar(light.intensity);
      uniforms.hairRay.value[i]
        .subVectors(light.position, light.target.position)
        .normalize()
        .applyQuaternion(inv);
    }
  }
  return { uniforms, sample, update };
}
export type HairLight = ReturnType<typeof hairLight>;

// Two tangent-aligned reflection lobes, with registered self-shadow
// and a warm transmission term for the sparse perimeter filaments.
export const lightingGLSL = `
  uniform highp sampler3D hairDensity;
  uniform vec3 hairRay[3];
  uniform vec3 hairEnergy[3];
  float shadowOfHair(vec3 p, vec3 d) {
    vec3 scale=1./vec3(348.,384.,360.);
    vec3 uv=(p+vec3(144.,60.,216.))*scale;
    vec3 ray=d*scale;
    float integral=.61*texture(hairDensity,uv+ray*5.).r
      +.91*texture(hairDensity,uv+ray*12.).r
      +1.16*texture(hairDensity,uv+ray*23.).r
      +1.42*texture(hairDensity,uv+ray*42.).r
      +1.76*texture(hairDensity,uv+ray*72.).r;
    return .032+.968*exp(-1.042*integral);
  }
  vec3 strandLight(vec3 p, vec3 tangent, vec3 eye, vec3 dye, float fine){
    vec3 T=normalize(tangent+vec3(.00001));
    float v=dot(T,eye);
    float open=smoothstep(23.,117.,p.y);
    float fuzz=smoothstep(113.,270.,p.y);
    float chroma=clamp(dye.r*23.,.16,1.);
    vec3 sum=dye*.253;
    for(int j=0;j<3;j++){
      vec3 L=hairRay[j];
      vec3 energy=hairEnergy[j];
      if(energy.r<.001)continue;
      float a=dot(T,L);
      float sinT=sqrt(max(.0,1.-a*a));
      float theta=dot(eye,L);
      float cosine=clamp((theta-a*v)/max(.002,sinT*sqrt(max(.0,1.-v*v))),-1.,1.);
      float transmit=pow(.5-.5*cosine,2.26);
      float h=dot(T,normalize(eye+L+vec3(.00001)));
      float primary=exp(-68.*(h-.094)*(h-.094));
      float secondary=exp(-17.*(h+.164)*(h+.164));
      float visibility=shadowOfHair(p,L);
      vec3 centre=vec3(.451*max(p.y-64.,0.),p.y,-13.-.076*p.y);
      float perimeter=clamp(.617 + dot(p-centre,L)*.014,.073,1.);
      float thin=(.28+.72*open)*(.89+.115*fuzz);
      vec3 reflection=vec3(.87,.646,.466)*primary*.037 + vec3(.94,.473,.291)*secondary*.026;
      vec3 scatter=vec3(1.,.341,.055)*transmit*(.053+.127*secondary+.027*fuzz);
      vec3 glints=(reflection*(.34+.66*open)+scatter*thin)*mix(.276,1.22,fine)*(.196+.976*perimeter);
      sum+=energy*visibility*sinT*(dye*.307+glints*(.26+.77*chroma));
    }
    return sum;
  }
`;
