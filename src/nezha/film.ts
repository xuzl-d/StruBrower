import * as T from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

// Keep lighting, additive flames and halation in linear light until the last pass.
const vertex = `
  varying vec2 st;
  void main(){ st=uv; gl_Position=vec4(position.xy,0.,1.); }
`;
const contact = `
  varying vec2 st;
  uniform sampler2D depthMap;
  uniform vec2 texel;
  uniform mat4 inverseCamera;
  uniform bool orthographic;
  vec3 viewPos(vec2 q) {
    float z=texture2D(depthMap,q).r;
    vec4 p=inverseCamera*vec4(2.*vec3(q,z)-1.,1.);
    return p.xyz/p.w;
  }
  vec3 slope(vec3 p, vec2 axis){
    vec3 a=p-viewPos(st-axis), b=viewPos(st+axis)-p;
    return abs(a.z)<abs(b.z)?a:b;
  }
  void main() {
    vec3 p=viewPos(st);
    if(p.z < -175.){ gl_FragColor=vec4(1.,0.,0.,1.);return; }
    vec3 n=normalize(cross(slope(p,vec2(texel.x,0.)),slope(p,vec2(0.,texel.y))));
    float phi = 6.2831853*fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    vec2 v=vec2(cos(phi),sin(phi));
    vec2 radius=.159 / ((orthographic?1.:-p.z)*vec2(inverseCamera[0].x,inverseCamera[1].y));
    float shadow=0.;
    for(int i=0; i<20; i++){
      float f=(float(i)+1.)*.05;
      vec2 d=st+v*max(texel*1.74,radius*f*f);
      vec3 offset=viewPos(d)-p;
      float l=max(.0001,length(offset));
      shadow+=max(0.,dot(n,offset)/l-.087)*(1.-smoothstep(.037,.423,l));
      v=mat2(-.73737,.67549,-.67549,-.73737)*v;
    }
    gl_FragColor=vec4(exp(-.216*shadow),p.z,0.,1.);
  }
`;
const reduce = `
  varying vec2 st;
  uniform sampler2D inputMap;
  uniform vec2 sx;
  uniform bool extract;
  void main(){
    vec2 dy = vec2(0.,sx.y), dx=vec2(sx.x,0.);
    vec3 color=texture2D(inputMap,st).rgb*4.;
    color+=texture2D(inputMap,st-dx-dy).rgb+texture2D(inputMap,st-dx+dy).rgb;
    color+=texture2D(inputMap,st+dx-dy).rgb+texture2D(inputMap,st+dx+dy).rgb;
    color+=texture2D(inputMap,st+dx).rgb+texture2D(inputMap,st-dx).rgb;
    color+=texture2D(inputMap,st+dy).rgb+texture2D(inputMap,st-dy).rgb;
    color*=1./12.;
    float luma=dot(color,vec3(.33,.56,.11));
    if(extract) color*=smoothstep(.24,1.26,luma);
    gl_FragColor=vec4(color,1.);
  }
`;
const grade = `
  #ifdef FOR_FXAA
    #include <tonemapping_pars_fragment>
  #endif
  varying vec2 st;
  uniform sampler2D frameMap, aoMap, halo0, halo1, halo2, halo3, halo4;
  uniform bool warm;
  uniform float projectionScale;
  uniform vec2 texel;
  vec3 glow(sampler2D map, float spread){
    vec2 x=vec2(spread*texel.x,0.),y=vec2(0.,texel.y*spread);
    return .25*(texture2D(map,st+x+y).rgb+texture2D(map,st+x-y).rgb+
      texture2D(map,st-x+y).rgb+texture2D(map,st-x-y).rgb);
  }
  void main(){
    vec4 pixel=texture2D(frameMap,st);
    vec3 src=pixel.rgb;
    vec2 ao=texture2D(aoMap,st).xy;
    // Soft red diffusion only between nearby skin samples. The surface
    // shader tags its own pixels in the unused HDR alpha component.
    if(warm && abs(pixel.a-.437)<.074 && ao.y<0.){
      vec2 radius=texel*clamp(projectionScale/(-ao.y),.87,18.);
      vec3 scattered=src*1.5;
      float norm=1.5;
      vec2 direction=vec2(.985,.172);
      for(int j=0;j<10;j++){
        float r=(float(j)+.65)*.108;
        vec2 q=st+radius*direction*r;
        vec4 adj=texture2D(frameMap,q);
        float w=(1.-smoothstep(.03,.164,abs(adj.a-.437)))*
          (1.-smoothstep(.05,.162,abs(texture2D(aoMap,q).g-ao.y)))*(1.-.58*r*r);
        scattered+=w*adj.rgb;
        norm+=w;
        direction=mat2(-.73737,.67549,-.67549,-.73737)*direction;
      }
      src=mix(src,scattered/norm,vec3(.448,.268,.124));
    }
    float sum=ao.x*2.,w=2.;
    if(ao.y<0.){
      for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
        vec2 sampleAO=texture2D(aoMap,st+1.43*vec2(i,j)*texel).xy;
        float bilateral=1./(1.+23.*abs(ao.y-sampleAO.y));
        sum+=bilateral*sampleAO.x;
        w+=bilateral;
      }
      src*=mix(vec3(1.),vec3(sum/w),vec3(.846,.965,1.));
    }
    vec3 halo=glow(halo0,1.3)*.118+glow(halo1,2.6)*.157+
      glow(halo2,5.2)*.206+glow(halo3,10.4)*.224+glow(halo4,20.8)*.295;
    src+=(warm?.325:.235)*halo*vec3(1.,.913,.776);
    vec2 centered=2.*st-1.;
    src*=1.-.319*dot(centered,centered);
    src*=warm?vec3(1.077,1.016,.805):vec3(.976,.993,1.041);
    src=mix(src,vec3(dot(src,vec3(.2126,.7152,.0722))),warm?.023:.074);
    gl_FragColor=vec4(src,1.);
    #ifdef FOR_FXAA
      gl_FragColor.rgb=ACESFilmicToneMapping(gl_FragColor.rgb);
    #else
      #include <tonemapping_fragment>
    #endif
    gl_FragColor.rgb = (warm?vec3(.006,.003,.002):vec3(.002,.004,.008))+.987*gl_FragColor.rgb;
    #ifdef FOR_FXAA
      gl_FragColor=sRGBTransferOETF(gl_FragColor);
    #else
      #include <colorspace_fragment>
    #endif
    float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    gl_FragColor.rgb+=(grain-.5)*.018;
  }
`;

export function film(renderer: T.WebGLRenderer, primary: T.PerspectiveCamera) {
  const hdr = renderer.extensions.has('EXT_color_buffer_float');
  const frame = new T.WebGLRenderTarget(1, 1, {
    type: hdr ? T.HalfFloatType : T.UnsignedByteType,
    samples: 4,
    depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType),
  });
  const ao = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false });
  const levels = Array.from(
    { length: 5 },
    () => new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false }),
  );
  const texel = { value: new T.Vector2(1, 1) };
  const aoPass = new T.ShaderMaterial({
    uniforms: {
      depthMap: { value: frame.depthTexture },
      texel,
      inverseCamera: { value: primary.projectionMatrixInverse },
      orthographic: { value: false },
    },
    vertexShader: vertex,
    fragmentShader: contact,
  });
  const filter = new T.ShaderMaterial({
    uniforms: {
      inputMap: { value: frame.texture },
      sx: { value: new T.Vector2() },
      extract: { value: false },
    },
    vertexShader: vertex,
    fragmentShader: reduce,
  });
  const display = new T.ShaderMaterial({
    uniforms: {
      frameMap: { value: frame.texture },
      aoMap: { value: ao.texture },
      texel,
      warm: { value: false },
      projectionScale: { value: 1 },
      ...Object.fromEntries(levels.map((l, i) => ['halo' + i, { value: l.texture }])),
    },
    vertexShader: vertex,
    fragmentShader: grade,
  });
  // A multisampled HDR resolve can dominate the frame on integrated GPUs.
  // During slow playback filter edges after the same exposure and sRGB
  // transfer. Use the same canvas resolution, hair count and lighting.
  const ldr = new T.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const playback = new T.ShaderMaterial({
    uniforms: { ...display.uniforms, toneMappingExposure: { value: renderer.toneMappingExposure } },
    defines: { FOR_FXAA: 1 },
    toneMapped: false,
    vertexShader: vertex,
    fragmentShader: grade,
  });
  const aa = new T.ShaderMaterial({
    ...FXAAShader,
    uniforms: { tDiffuse: { value: ldr.texture }, resolution: texel },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const quad = new FullScreenQuad(display);
  function run(mat: T.ShaderMaterial, dest: T.WebGLRenderTarget | null) {
    quad.material = mat;
    renderer.setRenderTarget(dest);
    quad.render(renderer);
  }
  // The far cloud deck is behind both the character and the transparent
  // fibres. Change its focus here, before compositing, so subpixel hairs
  // stay sharp even when they carry no opaque depth.
  const backdrop = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: {
        deck: { value: null as T.Texture | null },
        windowSize: { value: new T.Vector2() },
        drift: { value: new T.Vector2() },
        blur: { value: 0 },
        size: { value: new T.Vector2() },
      },
      vertexShader: vertex,
      fragmentShader: `
      uniform sampler2D deck;
      uniform vec2 windowSize,drift,size;
      uniform float blur;
      varying vec2 st;
      void main(){
        vec2 q=.5+drift+windowSize*(st-.5);
        vec3 color=textureLod(deck,q,blur*2.95).rgb;
        if(blur>.014){
          vec2 offset=vec2(.92,.389);
          for(int i=0;i<9;i++) {
            color+=textureLod(deck,q+offset*blur*6.91*size,blur*2.95).rgb;
            offset=mat2(.7660444,.6427876,-.6427876,.7660444)*offset;
          }
          color*=.1;
        }
        vec2 dir=st-vec2(-.054,.915);
        float ray=dot(dir,vec2(.7,.714));
        float shafts=.21*sin(74.*ray+3.62*dir.x)+.22*cos(156.*ray+7.3*dir.y)+.11*sin(259.*ray+4.5*dir.x);
        vec3 gold=vec3(1.,.614,.224);
        float cloud=smoothstep(.24,1.84,color.r);
        float falloff=exp(-3.12*dot(dir,dir));
        vec3 mist=gold*(.009+.094*falloff+.017*exp(-3.1*abs(ray))*max(0.,.44+shafts)*(.51+cloud));
        color*=vec3(1.088,1.045,.938)+cloud*gold*(.48+falloff);
        color+=mist+falloff*cloud*gold*(1.64+shafts);
        gl_FragColor=vec4(color*(1.-.18*blur),1.);
      }
    `,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
    }),
  );
  backdrop.name = '远云';
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -1e5;
  const gaze = new T.Vector3();
  const size = new T.Vector2();
  return (
    scene: T.Scene,
    camera: T.PerspectiveCamera | T.OrthographicCamera = primary,
    focus = 45,
    moving = false,
  ) => {
    scene.userData.portraitFocus = focus;
    if (!hdr) {
      renderer.render(scene, camera);
      return;
    }
    renderer.getDrawingBufferSize(size);
    const w = size.x,
      h = size.y;
    const fx = scene.userData.inspection ? null : scene.userData.volumes;
    aoPass.uniforms.inverseCamera.value = camera.projectionMatrixInverse;
    aoPass.uniforms.orthographic.value = camera instanceof T.OrthographicCamera;
    if (fx && !fx.sceneDepth.value) {
      scene.traverse((o) => {
        if (o.userData.volume) o.layers.set(1);
      });
      fx.sceneDepth.value = ao.texture;
    }
    display.uniforms.warm.value = !!fx && !scene.overrideMaterial;
    display.uniforms.projectionScale.value = 0.026 * h * camera.projectionMatrix.elements[5];
    texel.value.set(1 / w, 1 / h);
    const samples = moving ? 0 : 4;
    if (frame.samples !== samples) {
      frame.dispose();
      frame.samples = samples;
    }
    frame.setSize(w, h);
    ao.setSize(w, h);
    renderer.setRenderTarget(frame);
    const sky = scene.background;
    if (fx && sky instanceof T.Texture && sky.image && !scene.overrideMaterial) {
      camera.getWorldDirection(gaze);
      const u = backdrop.material.uniforms;
      const blur = 1 - T.MathUtils.smoothstep(focus, 6.5, 29);
      const pan = 0.067 * gaze.x + 0.018 * gaze.y,
        tilt = 0.052 * gaze.y;
      const zoom = 1 - 0.17 * blur;
      u.deck.value = sky;
      u.windowSize.value.set(sky.repeat.x * zoom, sky.repeat.y * zoom);
      u.drift.value.set(pan * (1 - u.windowSize.value.x), tilt * (1 - u.windowSize.value.y));
      u.blur.value = blur;
      u.size.value.set(1 / sky.image.width, 1 / sky.image.height);
      scene.add(backdrop);
      scene.background = null;
      try {
        renderer.render(scene, camera);
      } finally {
        scene.remove(backdrop);
        scene.background = sky;
      }
    } else renderer.render(scene, camera);
    run(aoPass, ao);
    // Clip volume integration against the nearest solid surface. The AO
    // pass already reconstructed linear view depth in the green channel.
    if (fx && !scene.overrideMaterial) {
      const background = scene.background,
        mask = camera.layers.mask;
      const clear = renderer.autoClear,
        shadows = renderer.shadowMap.autoUpdate;
      fx.invSize.value.set(1 / w, 1 / h);
      renderer.setRenderTarget(frame);
      renderer.autoClear = false;
      renderer.shadowMap.autoUpdate = false;
      scene.background = null;
      camera.layers.set(1);
      try {
        renderer.render(scene, camera);
      } finally {
        camera.layers.mask = mask;
        scene.background = background;
        renderer.autoClear = clear;
        renderer.shadowMap.autoUpdate = shadows;
      }
    }
    let previous = frame;
    for (const level of levels) {
      level.setSize(Math.max(1, previous.width >> 1), Math.max(1, previous.height >> 1));
      filter.uniforms.inputMap.value = previous.texture;
      filter.uniforms.sx.value.set(0.982 / previous.width, 0.982 / previous.height);
      filter.uniforms.extract.value = previous === frame;
      run(filter, level);
      previous = level;
    }
    if (moving) {
      ldr.setSize(w, h);
      playback.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
      run(playback, ldr);
      run(aa, null);
    } else run(display, null);
  };
}
