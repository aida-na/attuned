// An illustrated natural world built on three.js (MIT): its physically based Water and Sky,
// plus clouds, aurora curtains, stars and a nebula. The ocean reflects all of it.
//
// "Scenes" are presets of the same world (light, camera, what's in the sky), and switching
// between them is a slow continuous change, like time passing:
//   sea     a low sun over the waves
//   sky     looking up into sunlit clouds
//   aurora  night, northern lights mirrored in the water
//   space   looking up into stars and a nebula
//
// Your expression moves the light: a smile raises the sun into golden light,
// a frown lowers it into blue dusk. Voice makes the sun and aurora glow.
//
// Then a Kuwahara pass flattens it into areas of color and an ink pass (flat tones + outlines +
// paper) turns it into an illustration. Press P to compare illustrated and realistic.

import * as THREE from "three";
import { Water } from "three/addons/objects/Water.js";
import { Sky } from "three/addons/objects/Sky.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";

export const SCENES = ["sea", "sky", "aurora", "space"];

const PRESETS = {
  sea:    { sun: 2.5, pitch: 1.5, height: 14, clouds: 0.45, stars: 0, aurora: 0, nebula: 0, exposure: 0.22 },
  sky:    { sun: 5,   pitch: 14,  height: 14, clouds: 1.0,  stars: 0, aurora: 0, nebula: 0, exposure: 0.22 },
  aurora: { sun: -9,  pitch: 11,  height: 10, clouds: 0.0,  stars: 1, aurora: 1, nebula: 0, exposure: 0.9 },
  space:  { sun: -16, pitch: 34,  height: 10, clouds: 0.0,  stars: 1, aurora: 0, nebula: 1, exposure: 0.9 },
};

// how the sky's atmosphere looks for each expression (three.js Sky parameters)
const MOOD_SKY = {
  neutral:  { sunOff: 0,    turbidity: 5,  rayleigh: 2.6, mie: 0.005 },
  smile:    { sunOff: 3.5,  turbidity: 6,  rayleigh: 2.0, mie: 0.005 },  // golden, sun up
  sad:      { sunOff: -4.5, turbidity: 2.5, rayleigh: 3.4, mie: 0.004 }, // clear, blue, sun down: dusk
  angry:    { sunOff: -2.2, turbidity: 9,  rayleigh: 0.45, mie: 0.02 },  // sun at the horizon through haze: a burning red sky
  surprise: { sunOff: 1.5,  turbidity: 7,  rayleigh: 2.8, mie: 0.012 },  // rosy glow around the sun
};

const NOISE = /* glsl */ `
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0.0, a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 6; i++) { v += a * noise(p); p = m * p; a *= 0.5; }
  return v;
}`;

const WORLD_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
void main(){
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

// The flattening pass: generalized Kuwahara (8 soft sectors, Gaussian-weighted) turns detail into areas of color.
const PaintShader = {
  uniforms: {
    tDiffuse: { value: null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uRadius: { value: 6.0 },
    uAmount: { value: 1.0 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uRes;
    uniform float uRadius, uAmount;
    varying vec2 vUv;
    ${NOISE}
    float lum(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
    void main(){
      vec2 px = 1.0 / uRes;
      vec2 fc = vUv * uRes;
      vec2 wob = vec2(noise(fc * 0.02), noise(fc * 0.02 + 19.0)) - 0.5;   // a slightly unsteady hand
      vec2 uv = vUv + wob * px * 0.8;
      vec3 src = texture2D(tDiffuse, uv).rgb;

      vec3 m[8]; vec3 s[8]; float w[8];
      for (int k = 0; k < 8; k++) { m[k] = vec3(0.0); s[k] = vec3(0.0); w[k] = 0.0; }
      float sigma = uRadius * 0.5;
      for (int j = -6; j <= 6; j++) {
        for (int i = -6; i <= 6; i++) {
          vec2 o = vec2(float(i), float(j));
          float d = length(o);
          if (d > uRadius) continue;
          vec3 c = texture2D(tDiffuse, uv + o * px).rgb;
          float g = exp(-d * d / (2.0 * sigma * sigma));
          if (d < 0.5) {                       // the center pixel belongs to every sector
            for (int k = 0; k < 8; k++) { m[k] += c * g; s[k] += c * c * g; w[k] += g; }
            continue;
          }
          float f = (atan(o.y, o.x) + 3.14159265) / 6.2831853 * 8.0;
          int k0 = int(floor(f)) - (int(floor(f)) / 8) * 8;
          int k1 = k0 + 1 - ((k0 + 1) / 8) * 8;
          float t = fract(f);
          float g0 = g * (1.0 - t);
          float g1 = g * t;
          m[k0] += c * g0; s[k0] += c * c * g0; w[k0] += g0;
          m[k1] += c * g1; s[k1] += c * c * g1; w[k1] += g1;
        }
      }
      vec3 acc = vec3(0.0); float wsum = 0.0;
      for (int k = 0; k < 8; k++) {
        vec3 mean = m[k] / max(w[k], 1e-4);
        vec3 v = s[k] / max(w[k], 1e-4) - mean * mean;
        float sv = dot(abs(v), vec3(1.0));
        float wt = 1.0 / (1.0 + pow(sv * 400.0, 4.0));   // calm sectors win → flat areas, crisp edges
        acc += mean * wt; wsum += wt;
      }
      vec3 col = mix(src, acc / max(wsum, 1e-4), uAmount);
      col = max(col, src * smoothstep(0.35, 0.8, lum(src) - lum(col) + 0.3)); // stars and glints stay crisp

      gl_FragColor = vec4(col, 1.0);
    }`,
};

// The stylized pass, on top of the lightly flattened (Kuwahara) image. The look of a stylized 3D
// game render rather than a drawing:
//   outlines   thin, crisp dark lines on object edges only (strong edges; soft gradients get none)
//   palette    muted and low-contrast: desaturated, shadows pulled toward a deep teal, light toward olive
//   finish     the mood tint, a little haze, and very fine grain
const InkShader = {
  uniforms: {
    tDiffuse: { value: null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uLine: { value: 1.0 },
    uTint: { value: new THREE.Color(1, 1, 1) },
    uGrade: { value: 0.12 },
    uAmount: { value: 1.0 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uRes;
    uniform float uLine, uGrade, uAmount;
    uniform vec3 uTint;
    varying vec2 vUv;
    ${NOISE}
    float lum(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
    float L(vec2 uv){ return lum(texture2D(tDiffuse, uv).rgb); }
    void main(){
      vec2 px = 1.0 / uRes;
      vec2 fc = vUv * uRes;
      vec3 base = texture2D(tDiffuse, vUv).rgb;

      // muted, low-contrast palette: desaturate, lift the blacks a touch, soften the highlights
      float l = lum(base);
      // uGrade is the mood's strength: low at neutral (the muted look), high for any other mood,
      // so the muting and the teal/olive pull step aside and the mood's color comes through
      float moodK = smoothstep(0.1, 0.4, uGrade);
      vec3 col = mix(vec3(l), base, mix(0.62, 0.95, moodK));
      col = 0.05 + col * 0.86;
      // split tone: shadows toward deep teal, light toward a soft olive
      vec3 shadowTone = vec3(0.10, 0.17, 0.16), lightTone = vec3(0.78, 0.80, 0.62);
      col = mix(col, col * mix(shadowTone, lightTone, smoothstep(0.0, 0.8, l)) * 1.6, 0.35 * (1.0 - 0.7 * moodK));

      // thin, crisp outlines where there's a real edge (silhouettes), none on soft gradients
      float w = uLine;
      float tl = L(vUv + vec2(-w,  w) * px), tc = L(vUv + vec2(0.0,  w) * px), tr = L(vUv + vec2(w,  w) * px);
      float ml = L(vUv + vec2(-w, 0.0) * px),                                    mr = L(vUv + vec2(w, 0.0) * px);
      float bl = L(vUv + vec2(-w, -w) * px), bc = L(vUv + vec2(0.0, -w) * px), br = L(vUv + vec2(w, -w) * px);
      float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
      float gy = (tl + 2.0 * tc + tr) - (bl + 2.0 * bc + br);
      float edge = smoothstep(0.2, 0.55, length(vec2(gx, gy)));   // a gradual ramp: lines fade in, no hard steps
      col = mix(col, col * 0.45 + vec3(0.015, 0.025, 0.02), edge * 0.5);

      // the mood tint, a little haze toward the top of the frame, very fine grain
      col = mix(col, lum(col) * uTint * 1.9, uGrade);
      col = mix(col, vec3(lum(col)) * vec3(0.85, 0.95, 0.92) + 0.06, 0.12 * smoothstep(0.3, 1.0, vUv.y));
      col *= 1.0 + (hash(fc) - 0.5) * 0.035;

      gl_FragColor = vec4(mix(base, col, uAmount), 1.0);
    }`,
};

export function createNature3D(canvas) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance",
      preserveDrawingBuffer: location.hash === "#debug" }); // debug: lets screenshots capture finished frames
  } catch {
    return null;
  }
  let pixelRatio = Math.min(devicePixelRatio || 1, 1.5);
  let lite = false; // lighter rendering while the AI band shares the GPU
  renderer.setPixelRatio(pixelRatio);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.45;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 1, 30000);

  // --- sky (Preetham atmospheric scattering, from three.js) ---
  const sky = new Sky();
  sky.scale.setScalar(10000);
  scene.add(sky);
  const skyU = sky.material.uniforms;
  skyU.mieDirectionalG.value = 0.8;

  // --- ocean (three.js Water: planar reflection + animated normal map) ---
  const normals = new THREE.TextureLoader().load("vendor/three/textures/waternormals.jpg", (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
  });
  const water = new Water(new THREE.PlaneGeometry(10000, 10000), {
    textureWidth: 1024, textureHeight: 1024,
    waterNormals: normals,
    sunDirection: new THREE.Vector3(),
    sunColor: 0xffffff,
    waterColor: 0x0b1a26,
    distortionScale: 3.0,
  });
  water.rotation.x = -Math.PI / 2;
  scene.add(water);
  const waterU = water.material.uniforms;

  // --- clouds: one big deck overhead, lit by the low sun ---
  const cloudMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 }, uAmount: { value: 0 }, uSunDir: { value: new THREE.Vector3() },
      uLit: { value: new THREE.Color() }, uShade: { value: new THREE.Color() },
    },
    vertexShader: WORLD_VERT,
    fragmentShader: /* glsl */ `
      uniform float uTime, uAmount; uniform vec3 uSunDir, uLit, uShade;
      varying vec3 vWorld;
      ${NOISE}
      void main(){
        vec2 p = vWorld.xz * 0.00032 + vec2(uTime * 0.004, uTime * 0.0015);
        float n = fbm(p + fbm(p * 0.6 - uTime * 0.002) * 1.2);
        float a = smoothstep(0.48, 0.78, n);
        float far = smoothstep(14000.0, 3000.0, length(vWorld.xz));
        float toward = max(dot(normalize(vec3(vWorld.x, 0.0, vWorld.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0);
        vec3 col = mix(uShade, uLit, smoothstep(0.78, 0.5, n) * (0.4 + 0.6 * toward));
        gl_FragColor = vec4(col, a * far * uAmount);
      }`,
  });
  const clouds = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000), cloudMat);
  clouds.rotation.x = Math.PI / 2;
  clouds.position.y = 1400;
  scene.add(clouds);

  // --- aurora: curved ribbons of light far out over the sea ---
  const auroraMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uAmount: { value: 0 }, uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() }, uGlow: { value: 0 } },
    vertexShader: WORLD_VERT,
    fragmentShader: /* glsl */ `
      uniform float uTime, uAmount, uGlow; uniform vec3 uA, uB;
      varying vec2 vUv;
      ${NOISE}
      void main(){
        float t = uTime * 0.03;
        float x = vUv.x * 7.0;
        float fold = fbm(vec2(x * 0.5, t));
        float rays = pow(noise(vec2(vUv.x * 140.0 + fold * 20.0, t * 4.0)), 2.0);
        float base = smoothstep(0.0, 0.08, vUv.y) * pow(1.0 - vUv.y, 1.6);
        float band = smoothstep(0.25, 0.75, fbm(vec2(x + t * 2.0, 3.0)));
        float edge = smoothstep(0.0, 0.1, vUv.x) * smoothstep(1.0, 0.9, vUv.x);
        vec3 col = mix(uA, uB, smoothstep(0.1, 0.8, vUv.y));
        float a = base * band * (0.45 + 0.55 * rays) * edge * uAmount * (1.3 + uGlow * 0.7);
        gl_FragColor = vec4(col * a, a);
      }`,
  });
  for (const [z, x, s] of [[-6500, -800, 1.0], [-8000, 1800, 0.8], [-5200, 2600, 0.6]]) {
    const g = new THREE.PlaneGeometry(9000 * s, 2600 * s, 120, 1);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.sin(pos.getX(i) * 0.0006 + x) * 900 * s);
    const m = new THREE.Mesh(g, auroraMat);
    m.position.set(x, 1900 * s + 500, z);
    scene.add(m);
  }

  // --- stars ---
  const N = 6000;
  const starPos = new Float32Array(N * 3), starSize = new Float32Array(N), starPhase = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const u = Math.random(), v = Math.random() * 0.98 + 0.02;
    const theta = u * Math.PI * 2, y = v, r = Math.sqrt(1 - y * y);
    starPos.set([Math.cos(theta) * r * 4000, y * 4000, Math.sin(theta) * r * 4000], i * 3);
    starSize[i] = Math.pow(Math.random(), 6) * 1.8 + 1;
    starPhase[i] = Math.random() * 100;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute("size", new THREE.BufferAttribute(starSize, 1));
  starGeo.setAttribute("phase", new THREE.BufferAttribute(starPhase, 1));
  const starMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uAmount: { value: 0 }, uPR: { value: pixelRatio } },
    vertexShader: /* glsl */ `
      attribute float size; attribute float phase;
      uniform float uTime, uPR; varying float vTw;
      void main(){
        vTw = 0.65 + 0.35 * sin(uTime * (0.6 + fract(phase) * 1.5) + phase);
        gl_PointSize = size * uPR;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uAmount; varying float vTw;
      void main(){
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, d) * vTw * uAmount * 0.7;   // stay under the glow threshold
        gl_FragColor = vec4(vec3(1.0, 0.95, 0.88) * a, a);
      }`,
  });
  scene.add(new THREE.Points(starGeo, starMat));

  // --- nebula: a soft painted cloud of light high overhead ---
  const nebulaMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uAmount: { value: 0 }, uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() }, uGlow: { value: 0 } },
    vertexShader: WORLD_VERT,
    fragmentShader: /* glsl */ `
      uniform float uTime, uAmount, uGlow; uniform vec3 uA, uB;
      varying vec2 vUv;
      ${NOISE}
      void main(){
        vec2 p = (vUv - 0.5) * 3.0;
        float t = uTime * 0.01;
        vec2 q = vec2(fbm(p + t), fbm(p + vec2(5.2, 1.3) - t));
        vec2 r = vec2(fbm(p + 3.0 * q + vec2(1.7, 9.2)), fbm(p + 3.0 * q + vec2(8.3, 2.8)));
        float f = fbm(p + 3.0 * r);
        float mask = smoothstep(0.5, 0.1, length(vUv - 0.5));
        vec3 col = mix(uA, uB, clamp(length(q), 0.0, 1.0)) * pow(f, 2.2) * 1.6;
        float a = mask * uAmount * (0.7 + uGlow * 0.4);
        gl_FragColor = vec4(col * a, a);
      }`,
  });
  const nebula = new THREE.Mesh(new THREE.PlaneGeometry(7000, 7000), nebulaMat);
  nebula.position.set(0, 3200, -2600);
  nebula.lookAt(0, 0, 0);
  scene.add(nebula);

  // --- distant mountains: layered ridges fading into haze (atmospheric perspective) ---
  const ridgeMats = [];
  for (const [z, x0, w, seed, height, haze, rough] of [[-3200, -2600, 6500, 3.1, 420, 0.3, 9.0], [-4300, -1200, 9000, 7.7, 820, 0.6, 7.0]]) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uCol: { value: new THREE.Color() }, uFog: { value: new THREE.Color() }, uRim: { value: new THREE.Color() },
        uHaze: { value: haze }, uSeed: { value: seed }, uRough: { value: rough }, uBright: { value: 1 } },
      vertexShader: WORLD_VERT,
      fragmentShader: /* glsl */ `
        uniform vec3 uCol, uFog, uRim; uniform float uHaze, uSeed, uRough, uBright;
        varying vec2 vUv;
        ${NOISE}
        void main(){
          float x = vUv.x * uRough + uSeed;
          float ridge = 1.0 - abs(noise(vec2(x * 0.9, uSeed)) * 2.0 - 1.0);        // sharp peaks
          float h = 0.12 + 0.55 * pow(ridge, 1.6) + 0.18 * fbm(vec2(x * 3.0, uSeed + 1.0));
          float taper = smoothstep(0.0, 0.3, vUv.x) * smoothstep(1.0, 0.55, vUv.x);
          h *= pow(taper, 0.55) * (0.75 + 0.25 * noise(vec2(vUv.x * 30.0, uSeed)));   // ranges break up toward open sea
          if (vUv.y > h) discard;
          vec3 col = mix(uCol, uFog, uHaze);
          col += uRim * smoothstep(0.025, 0.0, h - vUv.y) * 0.5;               // light along the ridge line
          col = mix(col, uFog, smoothstep(0.14, 0.0, vUv.y) * 0.8);             // mist at the waterline
          col *= 0.9 + 0.2 * fbm(vUv * vec2(40.0, 8.0));                        // a little texture on the slopes
          gl_FragColor = vec4(col * uBright, 1.0);
        }`,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, height * 1.6), mat);
    mesh.position.set(x0, height * 0.8 - 2, z);
    scene.add(mesh);
    ridgeMats.push(mat);
  }

  // --- moon: for the night scenes; the sea reflects its path ---
  const moonMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uAmount: { value: 0 }, uCol: { value: new THREE.Color(1, 0.95, 0.85) } },
    vertexShader: WORLD_VERT,
    fragmentShader: /* glsl */ `
      uniform float uAmount; uniform vec3 uCol; varying vec2 vUv;
      ${NOISE}
      void main(){
        float d = length(vUv - 0.5) * 2.0;
        float disc = smoothstep(0.16, 0.15, d) * (0.85 + 0.15 * fbm(vUv * 18.0));
        float halo = exp(-d * 5.0) * 0.35;
        float a = (disc * 2.5 + halo) * uAmount;
        gl_FragColor = vec4(uCol * a, a);
      }`,
  });
  const moon = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), moonMat);
  {
    const dir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 24), THREE.MathUtils.degToRad(180 - 32));
    moon.position.copy(dir.multiplyScalar(3800));
    moon.lookAt(0, 0, 0);
  }
  scene.add(moon);
  sky.renderOrder = -1;

  // --- post: bloom for the sun, then the illustration ---
  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(pixelRatio);
  composer.addPass(new RenderPass(scene, camera));
  // The sky model renders the sun disk extremely bright; in a half-float buffer that can overflow
  // to infinity, which the glow would smear across the whole frame. Clamp it first.
  composer.addPass(new ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse; varying vec2 vUv;
      void main(){
        vec4 c = texture2D(tDiffuse, vUv);
        bvec3 bad = bvec3(c.r != c.r || c.r > 1e4, c.g != c.g || c.g > 1e4, c.b != c.b || c.b > 1e4);
        c.rgb = clamp(mix(c.rgb, vec3(40.0), vec3(bad)), 0.0, 40.0);
        gl_FragColor = vec4(c.rgb, 1.0);
      }`,
  }));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.25, 0.5, 0.95);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const paint = new ShaderPass(PaintShader);
  composer.addPass(paint);
  const ink = new ShaderPass(InkShader);
  composer.addPass(ink);

  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    paint.uniforms.uRes.value.set(w * pixelRatio, h * pixelRatio);
    paint.uniforms.uRadius.value = Math.min(6.0, (lite ? 2.5 : 3.0) * pixelRatio); // light: keeps detail
    ink.uniforms.uRes.value.set(w * pixelRatio, h * pixelRatio);
    ink.uniforms.uLine.value = 0.75 * pixelRatio; // thin, fine lines
  }
  addEventListener("resize", resize);
  resize();

  // --- state, eased toward targets every frame ---
  let presetName = "sea";
  let moodName = "neutral";
  const cur = { ...PRESETS.sea, ...MOOD_SKY.neutral };
  const sun = new THREE.Vector3();
  const color = new THREE.Color();
  const hsl = (h, s, l) => color.setHSL(((h % 360) + 360) % 360 / 360, s, l).clone();
  let time = 0;
  let painted = true;

  function frame(dt, s) {
    time += dt;
    const target = { ...PRESETS[presetName], ...MOOD_SKY[moodName] };
    const k = 1 - Math.exp(-dt * 0.5);           // slow: scenes drift into each other over a few seconds
    const km = 1 - Math.exp(-dt * 0.9);          // mood moves the light a bit faster
    for (const key of Object.keys(PRESETS.sea)) cur[key] += (target[key] - cur[key]) * k;
    for (const key of Object.keys(MOOD_SKY.neutral)) cur[key] += (target[key] - cur[key]) * km;

    // sun
    const night = cur.stars;                       // 0 day … 1 night
    const elevation = cur.sun + cur.sunOff * (1 - night);
    sun.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elevation), THREE.MathUtils.degToRad(180 + 12));
    skyU.sunPosition.value.copy(sun);
    skyU.turbidity.value = cur.turbidity;
    skyU.rayleigh.value = cur.rayleigh;
    skyU.mieCoefficient.value = cur.mie * (1 + s.energy * 0.6);
    waterU.sunDirection.value.copy(sun).normalize();
    renderer.toneMappingExposure = cur.exposure;

    // water
    waterU.time.value += dt * (0.35 + s.arousal * 0.5);
    waterU.distortionScale.value = 2.2 + s.arousal * 3.0 + s.bass * 0.6;
    waterU.waterColor.value.copy(hsl(s.hue + 180, 0.25, 0.035 + 0.02 * (1 - night)));

    // clouds
    cloudMat.uniforms.uTime.value = time;
    cloudMat.uniforms.uAmount.value = cur.clouds;
    cloudMat.uniforms.uSunDir.value.copy(sun);
    cloudMat.uniforms.uLit.value.copy(hsl(s.hue, 0.55, 0.62));
    cloudMat.uniforms.uShade.value.copy(hsl(s.hue + 40, 0.18, 0.2));

    // mountains: dark-violet slopes fading into the color of the horizon
    for (const m of ridgeMats) {
      m.uniforms.uCol.value.copy(hsl(s.hue + 200, 0.22, 0.05));
      m.uniforms.uFog.value.copy(hsl(s.hue, 0.4, 0.42));
      m.uniforms.uRim.value.copy(hsl(s.hue + 10, 0.5, 0.5));
      m.uniforms.uBright.value = 1.0 - night * 0.85;
    }
    moonMat.uniforms.uAmount.value = night * (1 - cur.nebula);

    // night sky
    starMat.uniforms.uTime.value = time;
    starMat.uniforms.uAmount.value = cur.stars;
    auroraMat.uniforms.uTime.value = time * (0.6 + s.arousal * 0.6);
    auroraMat.uniforms.uAmount.value = cur.aurora;
    auroraMat.uniforms.uA.value.copy(hsl(s.hue - 150, 0.6, 0.45));  // aurora base: cool green-teal family
    auroraMat.uniforms.uB.value.copy(hsl(s.hue, 0.55, 0.55));       // tips take the mood color
    auroraMat.uniforms.uGlow.value = s.energy + s.pulse * 0.3;
    nebulaMat.uniforms.uTime.value = time;
    nebulaMat.uniforms.uAmount.value = cur.nebula;
    nebulaMat.uniforms.uA.value.copy(hsl(s.hue - 60, 0.45, 0.4));
    nebulaMat.uniforms.uB.value.copy(hsl(s.hue, 0.5, 0.55));
    nebulaMat.uniforms.uGlow.value = s.energy;

    // camera: a slow, breathing drift
    camera.position.set(Math.sin(time * 0.05) * 6, cur.height + Math.sin(time * 0.3) * 0.6, 0);
    camera.rotation.set(THREE.MathUtils.degToRad(cur.pitch + Math.sin(time * 0.11) * 0.4), Math.sin(time * 0.04) * 0.02, 0);

    // paint and grade
    ink.uniforms.uTint.value.copy(hsl(s.hue, 0.72, 0.55));
    const grade = { neutral: 0.1, smile: 0.4, sad: 0.42, angry: 0.5, surprise: 0.38 }[moodName] ?? 0.1;
    ink.uniforms.uGrade.value += (grade - ink.uniforms.uGrade.value) * km;
    paint.uniforms.uAmount.value += ((painted ? 1 : 0) - paint.uniforms.uAmount.value) * Math.min(1, dt * 3);
    ink.uniforms.uAmount.value = paint.uniforms.uAmount.value;
    bloom.strength = 0.22 + s.energy * 0.15 + s.pulse * 0.08;

    composer.render(dt);
  }

  return {
    frame,
    setScene(name) { if (PRESETS[name]) presetName = name; return presetName; },
    get scene() { return presetName; },
    setMood(name) { if (MOOD_SKY[name]) moodName = name; },
    togglePaint() { painted = !painted; return painted; },
    // the AI music model runs on the same GPU; give it room by rendering at lower resolution
    setLite(on) {
      lite = on;
      pixelRatio = on ? 0.75 : Math.min(devicePixelRatio || 1, 1.5);
      renderer.setPixelRatio(pixelRatio);
      composer.setPixelRatio(pixelRatio);
      starMat.uniforms.uPR.value = pixelRatio;
      resize();
    },
    snap() { Object.assign(cur, PRESETS[presetName], MOOD_SKY[moodName]); }, // jump straight to the target (testing)
  };
}
