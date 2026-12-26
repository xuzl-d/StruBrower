import * as T from 'three';
import { abs, clamp, lerp, smoothstep, texture, bell } from '../sculpt';
import faceUrl from './face-v2.jpg';
import { skin } from './materials';
import clothUrl from './damask.jpg';

export let portrait: T.Texture;
export let brocade: T.Texture;

export async function prepareMaterials() {
  const loader = new T.TextureLoader();
  [portrait, brocade] = await Promise.all([faceUrl, clothUrl].map((u) => loader.loadAsync(u)));
  for (const t of [portrait, brocade]) {
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 8;
  }
  brocade.wrapS = T.RepeatWrapping;
}

// Bake the orthographic face painting into a UV island. Leave the sockets
// clear for the independently animated corneas and lids. The falloff at
// the temples, mandible and scalp meets the neutral rear island at the seam.
// The face and the torso are one indexed surface. The upper half of this
// atlas is the portrait; the lower half continues its base tone with the
// same pore and freckle field used by the extremities.
const sheetWidth = 2048;
export const portraitU = (x: number) => 0.5 + (x * portrait.image.width) / (146 * sheetWidth);
export const portraitV = (y: number) => 0.75 + y / 292;

export function faceAtlas(width: (y: number) => number) {
  const size = portrait.image.width;
  return texture(sheetWidth, size*2, (c) => {
    const origin = (sheetWidth-size)/2;
    c.fillStyle = '#e0a177';
    c.fillRect(0,0,sheetWidth,2*size);
    c.drawImage(portrait.image, origin, 0);
    const data = c.getImageData(origin, 0, size, size);
    const rgb = data.data;
    const base = [224, 161, 119],
      lid = [184, 113, 77];
    for (let j = 0; j < size; j++) {
      const y = (0.5 - (j + 0.5) / size) * 146;
      const radius = Math.max(0.01, width(clamp(y, -69, 69)));
      for (let i = 0; i < size; i++) {
        const x = abs((i + 0.5) / size - 0.5) * 146;
        const t = clamp((x - 9.24) / 26.62, 0, 1);
        const center = -5.96 + t * 6.32 - 0.31 * Math.sin(Math.PI * t);
        const shape = Math.pow(Math.sin(Math.PI * t), 0.69);
        const mask =
          smoothstep(x, 7.6, 9.27) *
          (1 - smoothstep(x, 36.2, 40.05)) *
          (1 - smoothstep(abs(y - center), 1.13 + 3.91 * shape, 3.1 + 4.62 * shape));
        const lower=smoothstep(-y,32,58);
        const fade = (1 - smoothstep(x / radius, 0.709-.216*lower, 0.961-.168*lower)) * (1 - smoothstep(abs(y), 54, 67));
        const occlusion = 0.936 + 0.091 * bell(y - center + 3, 3.2);
        const settle = 0.179 * bell(y - center + 6.12, 5.82) * bell(x - 21.54, 15.14);
        const socket = 1 - 0.066 * bell(y + 4.37, 9.45) * bell(x - 21.3, 16.6);
        for (let k = 0; k < 3; k++) {
          const p = (j * size + i) * 4 + k;
          rgb[p] = lerp(
            base[k],
            lerp(lerp(rgb[p], base[k], settle), lid[k] * occlusion, mask) * socket,
            fade,
          );
        }
      }
    }
    c.putImageData(data, origin, 0);
    // Blend the pigmentation gradually past the underside of the chin.
    const motes = skin.map!.image;
    const repeat = 414;
    for (let y=size;y<2*size;y+=repeat) {
      for (let x=0;x<sheetWidth;x+=repeat) c.drawImage(motes,x,y,repeat,repeat);
    }
    const trunk = c.getImageData(0,size,sheetWidth,size);
    for(let y=0;y<size;y++) {
      const weight = smoothstep(y,8,225);
      for(let i=y*sheetWidth*4;i<(y+1)*sheetWidth*4;i+=4) {
        for (let k=0;k<3;k++) {
          const n=trunk.data[i+k] / (242-1.3*k) - 1;
          trunk.data[i+k] = base[k] * (1+weight*n);
        }
      }
    }
    c.putImageData(trunk,0,size);
  });
}
