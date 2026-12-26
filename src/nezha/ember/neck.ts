import * as T from 'three';
import { abs, bell, cos, lerp, PI, smoothstep, TAU, vec } from '../sculpt';
import type { Body } from './anatomy';
import { mandibularPlane, type features } from './features';
import { portraitU, portraitV } from './atlas';
import { refreshNormals } from './normals';

type Sculpt = ReturnType<typeof features>['sculpt'];
// The intermediate loops follow the lower edge of the mandible, floor of
// the mouth and hyoid. Sample one symmetric periodic spline per landmark.
function section(points: number[][]) {
  const half = points.map(([x,y,z])=>vec(x,y,z));
  return new T.CatmullRomCurve3(
    half.concat(half.slice(1,-1).reverse().map(p=>vec(-p.x,p.y,p.z))),true,'catmullrom'
  );
}
const underside = section([
  [0,-69,43.21],[10.48,-67.57,39.46],[17.55,-64.28,31.42],
  [22.97,-60.22,20.24],[26.83,-55.78,9.9],[29.86,-51.03,0.23],
  [31.49,-46.76,-10.42],[31.3,-44.93,-19.74],[28.43,-44.85,-27.18],
  [23.47,-45.49,-34.38],[16.96,-46.72,-39.77],[8.86,-47.31,-42.52],[0,-47.62,-43.32],
]);
const floor = section([
  [0,-66.99,25.17],[7.83,-66.21,23.78],[14.1,-64.64,19.69],
  [18.52,-61.71,13.68],[21.45,-58.59,7.51],[23.64,-55.65,-0.63],
  [25.29,-53.31,-9.92],[25.92,-52.26,-18.4],[24.05,-52.19,-25.61],
  [19.92,-53.03,-31.5],[14.64,-54.46,-35.37],[7.6,-55.11,-37.74],[0,-55.38,-38.78],
]);
const hyoid = section([
  [0,-73.14,15.66],[6.04,-72.67,14.65],[11.59,-70.9,11.62],
  [16.6,-68.37,7.91],[19.85,-65.64,2.91],[22.24,-63.52,-3.22],
  [23.43,-61.76,-10.05],[23.28,-60.89,-16.83],[21.66,-60.94,-23.31],
  [17.34,-61.87,-28.38],[12.35,-62.81,-31.79],[6.52,-63.18,-33.94],[0,-63.38,-34.62],
]);

// Keep one vertex per location, even along the back of the head and at the
// crown. One continuous index buffer carries the expression, turning head,
// throat, rib cage, arms and (in flight) spear hand. No hidden neck cap.
export function joinNeck(figure:T.Mesh, rig:Body, face:T.Group, sculpt:Sculpt) {
  const {geo:head,cols,rows,skin}=sculpt;
  const source:T.BufferGeometry=figure.geometry;
  const torso=source.attributes.position, skull=head.attributes.position;
  const {head:center}=rig;
  const axis=center.clone().sub(rig.shoulders.p).normalize();
  const right=vec().crossVectors(axis,vec(0,0,1)).normalize();
  const forward=vec().crossVectors(right,axis);
  const spine=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(right,axis,forward));
  const local=vec();
  const top=cols*rows;
  const count=top+1;
  const ringSteps=[8,12,9,8];
  const bands=ringSteps.reduce((sum,n)=>sum+n,0);
  const torsoStart=count+(bands-1)*cols;
  const faces:number[]=[];
  for (let j=0;j<rows;j++) for(let i=0;i<cols;i++){
    const a=j*cols+i, b=j*cols+(i+1)%cols;
    if (j===rows-1) faces.push(a,b,top);
    else faces.push(a,b,a+cols,a+cols,b,b+cols);
  }
  const remove=new Uint8Array(torso.count),onRim=new Uint8Array(torso.count);
  for(let i=0;i<torso.count;i++) {
    local.fromBufferAttribute(torso,i).sub(center);
    const x=local.dot(right), y=local.dot(axis), z=local.dot(forward);
    if(x*x+z*z>3600)continue;
    const cut=-69.05-10.83*smoothstep(z,-4.63,13.31);
    if(y>cut) remove[i]=1;
    if(abs(y-cut)<7.5) onRim[i]=1;
  }
  const tri=source.index!.array;
  const ids=new Int32Array(torso.count).fill(-1);
  const boundary=new Map<number,[number,number]>();
  // Cancel the twin half-edges in the cut band. The remaining edges
  // describe the actual torso opening in the same direction as the jaw.
  function side(a:number,b:number){
    if(!onRim[a]||!onRim[b])return;
    if(!boundary.delete(b*torso.count+a))boundary.set(a*torso.count+b,[b,a]);
  }
  for(let i=0;i<tri.length;i+=3) {
    const a=tri[i], b=tri[i+1], c=tri[i+2];
    if(remove[a]||remove[b]||remove[c])continue;
    ids[a]=ids[b]=ids[c]=0;
    side(a,b);side(b,c);side(c,a);
  }
  const next=new Map(boundary.values());
  const ring=[...next.keys()];
  if(ring.length<64||ring.length!==boundary.size)throw Error('Invalid throat cross section');
  for(let i=1;i<ring.length;i++)ring[i]=next.get(ring[i-1])!;
  if(new Set(ring).size!==ring.length||next.get(ring[ring.length-1])!==ring[0])throw Error('Disconnected neck');
  let total=torsoStart,startGrip=Infinity;
  const bodyLookup:number[]=[];
  for(let i=0;i<ids.length;i++)if(ids[i]===0){
    if(i===figure.userData.gripStart)startGrip=total;
    ids[i]=total++;bodyLookup.push(i);
  }
  if(Number.isFinite(startGrip))figure.userData.gripStart=startGrip;
  for(let i=0;i<tri.length;i+=3){
    const a=ids[tri[i]], b=ids[tri[i+1]], c=ids[tri[i+2]];
    if(a>=0&&b>=0&&c>=0)faces.push(a,b,c);
  }
  const geometry=new T.BufferGeometry();
  const position=new T.BufferAttribute(new Float32Array(total*3),3);
  const uv=new T.BufferAttribute(new Float32Array(total*2),2);
  const color=new T.BufferAttribute(new Float32Array(total*3),3);
  geometry.setAttribute('position',position);
  geometry.setAttribute('normal',new T.BufferAttribute(new Float32Array(total*3),3));
  geometry.setAttribute('uv',uv);
  geometry.setAttribute('color',color);
  const base=new T.Color(0xe0a177);
  for(let i=0;i<count;i++) {
    const k=i+Math.floor(i/cols);
    uv.setXY(i,head.attributes.uv.getX(k),head.attributes.uv.getY(k));
    color.setXYZ(i,head.attributes.color.getX(k),head.attributes.color.getY(k),head.attributes.color.getZ(k));
  }
  const sourceColor=source.attributes.color;
  for(const i of bodyLookup) {
    const k=ids[i];
    local.fromBufferAttribute(torso,i).sub(center);
    const h=local.dot(axis), x=local.dot(right), z=local.dot(forward);
    // Match the undertone as the neck broadens into the collarbones.
    const flush=bell(h+81,33)*bell(x,45);
    const line=abs(x)-19.6+0.36*(-h-76);
    const column=bell(h+89,18)*smoothstep(z,-13,11);
    const underChin=bell(h+73,29.61)*bell(x,29.46)*smoothstep(z,-21,7);
    const tint=(1-0.129*flush-.412*underChin)*(1+column*(0.086*bell(line,4.05)-0.098*bell(line-5.84,4.64)));
    color.setXYZ(k,
      tint*sourceColor.getX(i)/base.r,
      tint*sourceColor.getY(i)/base.g*(1-0.226*flush),
      tint*sourceColor.getZ(i)/base.b*(1-0.279*flush)
    );
    const u=torso.getX(i), v=torso.getY(i)+.33*torso.getZ(i);
    uv.setXY(k,0.5+u/1035, .448+(v-910)/1587);
  }
  // Order the irregular, coarser torso edge by arc length. Use its
  // angular projection only as a guide. Shared indices close the surface.
  const outline=ring.map(i=>vec().fromBufferAttribute(torso,i).sub(center));
  const theta=outline.map(v=>Math.atan2(v.dot(right),v.dot(forward)+10));
  let start=0;
  for(let i=1;i<theta.length;i++)if(cos(theta[i])<cos(theta[start]))start=i;
  ring.push(...ring.splice(0,start));
  outline.push(...outline.splice(0,start));
  const arc=[0];
  for(let i=0;i<ring.length;i++)arc.push(arc[i]+outline[i].distanceTo(outline[(i+1)%ring.length]));
  const turns=arc.map(a=>TAU*a/arc[ring.length]-PI);
  const edge=outline.map((v,i)=>{
    let a=Math.atan2(v.dot(right),v.dot(forward)+10);
    if(abs(a-turns[i])>PI)a+=a>0?-TAU:TAU;
    return lerp(turns[i],a,.69);
  });
  for(let j=0;j<5;j++){
    const old=edge.slice(),n=old.length;
    for(let i=0;i<n;i++)edge[i]=(2*old[i]+(i===0?old[n-1]-TAU:old[i-1])+(i===n-1?old[0]+TAU:old[i+1]))/4;
  }
  const offset=edge[0]+PI;
  for(let i=0;i<edge.length;i++)edge[i]-=offset;
  edge.push(PI);
  const lower=outline.map((_,i)=>{
    const m=vec(),n=outline.length;
    for(let j=-4;j<=4;j++)m.addScaledVector(outline[(i+n+j)%n],(5-abs(j))/25);
    return m;
  });
  const stepAngle=(i:number)=>{const a=TAU*(i/cols-.5);return a-.397*a*bell(a,.437)};
  const rings=[underside,floor,hyoid];
  const guides=Array.from({length:cols},(_,i)=>{
    const a=stepAngle(i);
    let n=0;
    while(n+1<ring.length&&edge[n+1]<a)n++;
    const f=(a-edge[n])/(edge[n+1]-edge[n]);
    const end=lower[n].clone().lerp(lower[(n+1)%ring.length],f);
    return {a,key:rings.map((s,j)=>{const p=s.getPoint((a/TAU+1)%1);return p.clone().lerp(mandibularPlane(p),[1,.49,0][j])}),end};
  });
  function index(j:number,i:number){return j===0?i%cols:count+(j-1)*cols+(i%cols)}
  for(let j=1;j<bands;j++){
    const t=j/bands;
    for(let i=0;i<cols;i++){
      const lo=index(j,i),hi=index(j-1,i), lo1=index(j,i+1),hi1=index(j-1,i+1);
      faces.push(hi,lo,hi1,hi1,lo,lo1);
      const guide=guides[i], r=guide.a;
      const undersideShade=bell(t-.464,.342)*smoothstep(cos(r),-.96,.85);
      const warmth=.39*undersideShade+.175*bell(t-.64,.52);
      const tint=.762-.26*undersideShade-.064*bell(t-.3,.29)*bell(abs(r)-1.22,.423);
      const mix=smoothstep(t,0,.372);
      const end=smoothstep(t,.63,1.02);
      const x=guide.end.x+center.x,z=guide.end.z+center.z;
      const y=guide.end.y+center.y;
      const u=lerp(uv.getX(i),portraitU(0)+x/1035,smoothstep(t,.43,.99));
      const v=lerp(uv.getY(i),portraitV(-71.92),smoothstep(t,0,.41));
      uv.setXY(lo,u,lerp(v,.448+(y+.33*z-910)/1587,smoothstep(t,.42,1)));
      const k=i;
      const rgb=color.array;
      for(let l=0;l<3;l++){
        const c=tint*(l===0?1:l===1?1-.59*warmth:1-.71*warmth);
        const last= (.729-.25*smoothstep(cos(r),-.11,.82))*(l===0?1:l===1?.771:.696);
        rgb[lo*3+l]=lerp(lerp(rgb[3*k+l],c,mix),last,end);
      }
    }
  }
  let i=0,j=0;
  while(i<cols||j<ring.length){
    const a=index(bands-1,i),b=ids[ring[j%ring.length]];
    if(j===ring.length||(i<cols&&stepAngle(i+1)<edge[j+1]))faces.push(a,b,index(bands-1,++i));
    else faces.push(a,b,ids[ring[++j%ring.length]]);
  }
  geometry.setIndex(faces);
  figure.geometry=geometry;
  figure.material=skin;
  figure.name=skin.name;
  figure.userData.cranium=count;
  figure.userData.chin=index(ringSteps[0],cols/2);
  figure.userData.torsoStart=torsoStart;
  figure.userData.neckColumns=cols;
  const byIndex=new Map<number,Set<number>>();
  for(const k of ring)byIndex.set(ids[k],new Set());
  for(let j=bands-4;j<bands;j++)for(let i=0;i<cols;i++)byIndex.set(index(j,i),new Set());
  for(let i=0;i<faces.length;i+=3)for(let j=0;j<3;j++){
    const nb=byIndex.get(faces[i+j]);
    if(nb)nb.add(faces[i+(j+1)%3]).add(faces[i+(j+2)%3]);
  }
  const relax=[...byIndex].map(([id,links])=>({id,links:[...links],temp:vec()}));
  function fair(attr:T.BufferAttribute,iterations:number,factor:number) {
    const data=attr.array;
    for(let pass=0;pass<iterations;pass++) {
      for(const {temp,links} of relax){
        temp.set(0,0,0);
        for(const b of links){temp.x+=data[b*3];temp.y+=data[b*3+1];temp.z+=data[b*3+2]}
        temp.multiplyScalar(1/links.length)
      }
      for(const {temp,id} of relax){
        const k=3*id;
        data[k]+=factor*(temp.x-data[k]);
        data[k+1]+=factor*(temp.y-data[k+1]);
        data[k+2]+=factor*(temp.z-data[k+2]);
      }
    }
  }
  fair(color,13,.52);
  // Sternomastoid insertion and the depression above the collarbone.
  const accents = bodyLookup.map((i)=>{
    local.fromBufferAttribute(torso,i).sub(center);
    const x=local.dot(right), y=local.dot(axis), z=local.dot(forward);
    const line=abs(x)-19.6+.36*(-y-76);
    return smoothstep(z,-10,12)*bell(y+89,19)*(
       1.66*bell(line,4.03)-.654*bell(line-5.64,5.74)+1.01*bell(x,5.12)*bell(y+86,6.72)
    );
  });
  const controls=Array.from({length:5},()=>vec()), tangents=Array.from({length:5},()=>vec());
  const joints=[.998,.808,.382].map(w=>({w,q:new T.Quaternion()}));
  const rot=new T.Matrix4();
  const output=position.array, sourcePositions=skull.array;
  // Fair the transition across the jaw, with broader filtering at the
  // occiput. The chin and the lip contours are kept out of this pass.
  const band:number[]=[];
  const work=new Float32Array((cols*25)*3);
  for(let i=0;i<cols;i++){
    const a=abs(stepAngle(i));
    if(a<.193) continue;
    const strength=lerp(.2,.472,smoothstep(a,1.67,2.81))*smoothstep(a,.193,.61);
    for(let y=-11;y<=12;y++){
      const id=(v:number)=>3*(v<0?index(-v,i):cols*v+i);
      const k=id(y);
      const l=3*(i===0?cols-1:-1),r=3*(i===cols-1?1-cols:1);
      band.push(k,id(y-1),id(y+1),k+l,k+r,strength*bell(y,7.72));
    }
  }
  function smoothJaw(){
    for(let pass=0;pass<18;pass++) {
      for(let t=0,k=0;t<band.length;t+=6){
        const a=band[t],b=band[t+1],c=band[t+2],l=band[t+3],r=band[t+4],w=band[t+5];
        for(let j=0;j<3;j++){
          work[k++]=lerp(output[a+j],.384*(output[b+j]+output[c+j])+.116*(output[l+j]+output[r+j]),w);
        }
      }
      for(let t=0,k=0;t<band.length;t+=6){
        const a=band[t];
        output[a]=work[k++];output[a+1]=work[k++];output[a+2]=work[k++];
      }
    }
  }
  function drape() {
    rot.makeRotationFromQuaternion(face.quaternion);
    const m=rot.elements;
    for(let i=0,k=0;i<count;i++,k+=3) {
      const src=3*(i+Math.floor(i/cols));
      const x=sourcePositions[src],y=sourcePositions[src+1],z=sourcePositions[src+2];
      output[k]  =m[0]*x+m[4]*y+m[8]*z+center.x;
      output[k+1]=m[1]*x+m[5]*y+m[9]*z+center.y;
      output[k+2]=m[2]*x+m[6]*y+m[10]*z+center.z;
    }
    const src=torso.array;
    for(let j=0,k=3*torsoStart;j<bodyLookup.length;j++,k+=3) {
      const i=3*bodyLookup[j],d=accents[j];
      output[k]  =src[i]+d*forward.x;
      output[k+1]=src[i+1]+d*forward.y;
      output[k+2]=src[i+2]+d*forward.z;
    }
    for (const {w,q} of joints)q.copy(spine).slerp(face.quaternion,w);
    for(let i=0;i<cols;i++){
      const {a,key,end}=guides[i];
      const [p0,p1,p2,p3,p4]=controls;
      p0.fromBufferAttribute(position,i).sub(center);
      for(let j=0;j<3;j++) controls[j+1].copy(key[j]).applyQuaternion(joints[j].q);
      p4.copy(end);
      const [d0,d1,d2,d3,d4]=tangents;
      d0.fromBufferAttribute(position,i+cols).sub(center).sub(p0).normalize()
        .multiplyScalar(-.742*p1.distanceTo(p0));
      d1.subVectors(p2,p0).multiplyScalar(.454);
      d2.subVectors(p3,p1).multiplyScalar(.414);
      d3.subVectors(p4,p2).multiplyScalar(.425);
      d4.subVectors(p4,p3).multiplyScalar(.936);
      // Rounded chin with a horizontal tangent at the chin landmark.
      const soft=bell(a,.624);
      local.set(0,1,0).applyQuaternion(face.quaternion);
      d1.addScaledVector(local,-soft*d1.dot(local));
      d2.addScaledVector(local,-soft*d2.dot(local));
      local.set(0,0,1).applyQuaternion(joints[2].q);
      d3.addScaledVector(local,-.63*soft*d3.dot(local));
      let j=0;
      for(let n=0;n<ringSteps.length;n++){
        const cnt=ringSteps[n],p=controls[n],to=controls[n+1],u=tangents[n],v=tangents[n+1];
        for(let k=1;k<=cnt;k++){
          ++j;
          if(j===bands)break;
          const t=k/cnt,f=t*t*(3-2*t),h=t*(1-t)*(1-t),g=-t*t*(1-t);
          position.setXYZ(index(j,i),
             center.x+lerp(p.x,to.x,f)+u.x*h+v.x*g,
             center.y+lerp(p.y,to.y,f)+u.y*h+v.y*g,
             center.z+lerp(p.z,to.z,f)+u.z*h+v.z*g);
        }
      }
    }
    fair(position,9,.48);
    smoothJaw();
    position.needsUpdate=true;
    refreshNormals(geometry);
  }
  drape();
  geometry.computeBoundingSphere();
  geometry.boundingSphere!.radius+=45;
  return drape;
}
