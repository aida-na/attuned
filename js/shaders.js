// Nature scenes, painted. Each scene is drawn by a fragment shader into an offscreen texture,
// then a second "paint" pass turns it into an oil painting:
//   • Kuwahara filter: averages color in small regions but keeps edges, so pixels become brush strokes
//   • impasto: light rakes across the paint, catching the ridges
//   • canvas weave and a little hand wobble
//
// Every scene gets the same inputs:
//   uHue, uSat  the mood color (muted sunrise/sunset tones)
//   uValence    sad ↔ happy-looking: the sun sinks or rises
//   uArousal    calm ↔ energetic: wind, waves, drift
//   uEnergy     voice loudness: glow
//   uPulse      soft flashes on melody notes
//   uBass       a gentle swell on the kick drum

const COMMON = `
precision highp float;
uniform vec2 uRes;
uniform float uTime, uHue, uSat, uValence, uArousal, uEnergy, uPulse, uBass;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0.0, a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 6; i++) { v += a * noise(p); p = m * p; a *= 0.5; }
  return v;
}
vec3 hsv(vec3 c){
  vec3 p = abs(fract(c.xxx + vec3(0.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}
// move a hue toward another the short way round the color wheel
float hueMix(float a, float b, float k){ return a + (fract(b - a + 0.5) - 0.5) * k; }

// a sunset palette built around the mood hue: glowing horizon, softer middle, dusky zenith
vec3 horizonCol(){ return hsv(vec3(uHue, uSat * 1.25, 0.95)); }
vec3 middleCol(){  return hsv(vec3(uHue - 0.05, uSat, 0.62)); }
vec3 zenithCol(){  return hsv(vec3(hueMix(uHue, 0.64, 0.6), uSat * 0.9, 0.26)); }
vec2 sunPos(){ return vec2(0.18, -0.02 + uValence * 0.1); } // smile → sunrise, frown → dusk

vec3 sunsetSky(vec2 p, float horizon, float disk){
  float h = p.y - horizon;
  vec3 col = mix(horizonCol(), middleCol(), smoothstep(0.0, 0.3, h));
  col = mix(col, zenithCol(), smoothstep(0.25, 0.85, h));
  vec2 s = sunPos();
  float d = length(p - s);
  vec3 sun = hsv(vec3(uHue + 0.03, 0.3, 1.0));
  col += sun * (exp(-d * 6.0) * (0.45 + uEnergy * 0.25) + smoothstep(0.065, 0.055, d) * 0.6 * disk);

  // painted clouds: stretched, slowly drifting, lit from the horizon side
  float t = uTime * (0.006 + uArousal * 0.012);
  vec2 cp = p * vec2(1.1, 3.6) + vec2(t * 3.0, 0.0);
  float c = fbm(cp + fbm(cp * 0.5 - t) * 1.3);
  float cloud = smoothstep(0.4, 0.7, c) * smoothstep(horizon + 0.02, horizon + 0.15, p.y);
  vec3 lit = hsv(vec3(uHue - 0.02, uSat * 1.1, 0.9));
  vec3 shade = hsv(vec3(hueMix(uHue, 0.7, 0.5), uSat * 0.7, 0.38));
  vec3 cloudCol = mix(lit, shade, smoothstep(0.55, 0.85, c) * smoothstep(horizon, horizon + 0.5, p.y));
  return mix(col, cloudCol, cloud * 0.9);
}

vec3 finish(vec3 col, vec2 uv){
  col = 1.0 - exp(-col * 1.6);
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(l), col, 0.9);               // muted, dusky colors
  col *= vec3(1.04, 1.0, 0.94);                // warm, like old varnish
  col *= 1.0 - 0.3 * dot(uv, uv);              // vignette
  return col;
}
`;

const SKY = COMMON + `
void main(){
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float horizon = -0.26;
  vec3 col = sunsetSky(p, horizon, 1.0);
  // rolling hills in two layers
  float far = horizon + 0.05 + 0.03 * sin(p.x * 2.3 + 1.0) + 0.04 * fbm(vec2(p.x * 3.0, 2.0));
  float near = horizon - 0.06 + 0.05 * sin(p.x * 1.7 - 0.6) + 0.05 * fbm(vec2(p.x * 2.0, 7.0));
  vec3 farCol = mix(middleCol(), zenithCol(), 0.55) * 0.75;
  vec3 nearCol = zenithCol() * 0.45;
  if (p.y < far) col = mix(farCol, horizonCol() * 0.5, 0.25 * smoothstep(far - 0.1, far, p.y));
  if (p.y < near) col = nearCol + horizonCol() * 0.06 * fbm(p * 8.0);
  gl_FragColor = vec4(finish(col, p), 1.0);
}
`;

const SEA = COMMON + `
void main(){
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float horizon = -0.04;
  vec3 col;
  if (p.y > horizon) {
    col = sunsetSky(p, horizon, 1.0);
  } else {
    float depth = 0.25 / (horizon - p.y + 0.02);          // perspective
    float t = uTime * (0.03 + uArousal * 0.05);
    vec2 wc = vec2(p.x * depth, depth) * vec2(1.4, 0.7);
    float w = fbm(wc * vec2(0.8, 2.2) + vec2(t * 0.3, t));
    float swell = 0.6 + uArousal * 0.6 + uBass * 0.15;

    // reflect the sky, broken up by the waves
    vec2 rp = vec2(p.x + (w - 0.5) * 0.04 * swell, horizon + (horizon - p.y) * 0.8);
    vec3 refl = sunsetSky(rp, horizon, 0.0); // the sun itself shows up as glints instead
    vec3 deep = zenithCol() * 0.55;
    float fres = smoothstep(-0.5, horizon, p.y);
    col = mix(deep, refl, 0.35 + 0.5 * fres);

    // the sun's path of light on the water
    vec2 s = sunPos();
    float path = exp(-abs(p.x - s.x) * (5.0 + 10.0 * (horizon - p.y)));
    float glint = smoothstep(0.55, 0.85, w) * path;
    col += hsv(vec3(uHue + 0.03, 0.3, 1.0)) * (glint * (0.7 + uEnergy * 0.4) + path * 0.12);
    col *= 0.85 + 0.25 * w;
  }
  gl_FragColor = vec4(finish(col, p), 1.0);
}
`;

const AURORA = COMMON + `
float fbm3(vec2 p){
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.03 + 1.7; a *= 0.5; }
  return v;
}
vec3 aurora(vec3 rd){
  vec3 acc = vec3(0.0);
  float spd = 0.01 + uArousal * 0.025;
  for (int i = 0; i < 30; i++) {
    float fi = float(i);
    float t = (0.9 + fi * 0.045) / (rd.y * 1.7 + 0.32);
    vec2 p = rd.xz * t;
    float n = fbm3(p * vec2(0.55, 1.6) + vec2(uTime * spd, fi * 0.03));
    float band = sin(p.x * 1.2 + n * 5.0 + uTime * spd * 2.0);
    float curtain = pow(max(0.0, 1.0 - abs(band)), 3.0 + uArousal * 2.0) * smoothstep(0.2, 0.6, n);
    vec3 c = hsv(vec3(uHue - 0.08 + fi * 0.008, uSat * 1.2, 1.0));
    acc += c * curtain * exp(-fi * 0.05) * (0.28 + uEnergy * 0.08 + uPulse * 0.03);
  }
  return acc;
}
float stars(vec3 rd){
  vec2 g = rd.xz / max(rd.y, 0.05) * 30.0;
  float h = hash(floor(g));
  return step(0.985, h) * smoothstep(0.35, 0.0, length(fract(g) - 0.5)) * (0.6 + 0.4 * sin(uTime * (0.5 + h) + h * 40.0));
}
void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec3 rd = normalize(vec3(uv.x, uv.y + 0.18, 1.0));
  vec3 skyCol = zenithCol() * 0.35;
  vec3 col;
  if (rd.y > 0.0) {
    col = skyCol * (1.0 - rd.y * 0.5) + stars(rd) * 0.7 + aurora(rd);
  } else {
    vec3 rr = vec3(rd.x + sin(rd.z * 40.0 / max(-rd.y, 0.02) + uTime * 0.5) * 0.004, -rd.y, rd.z);
    col = (skyCol + aurora(rr)) * 0.45;
  }
  col += horizonCol() * exp(-abs(rd.y) * 50.0) * 0.08;
  gl_FragColor = vec4(finish(col, uv), 1.0);
}
`;

const SPACE = COMMON + `
void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float t = uTime * (0.008 + uArousal * 0.015);
  // a slow swirl, like a painted night sky
  float r = length(uv);
  vec2 p = uv * (1.3 - uEnergy * 0.08);
  float ang = 0.6 * exp(-r * 1.5) * (1.0 + uArousal * 0.5);
  p = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * p;

  vec2 q = vec2(fbm(p + t), fbm(p + vec2(5.2, 1.3) - t));
  vec2 w = vec2(fbm(p + 3.0 * q + vec2(1.7, 9.2)), fbm(p + 3.0 * q + vec2(8.3, 2.8)));
  float f = fbm(p + 3.0 * w);

  vec3 col = zenithCol() * 0.45;
  col = mix(col, middleCol(), smoothstep(0.35, 0.8, f) * 0.8);
  col = mix(col, horizonCol(), smoothstep(0.6, 0.95, f * length(q)) * 0.7);
  col += hsv(vec3(hueMix(uHue, 0.62, 0.5), uSat, 0.6)) * pow(w.y, 4.0) * 0.5;

  // stars, a few big and soft, many small
  vec2 g = uv * 32.0;
  float h = hash(floor(g));
  col += vec3(1.0, 0.95, 0.85) * step(0.965, h) * smoothstep(0.5, 0.0, length(fract(g) - 0.5)) * (0.6 + 0.4 * sin(uTime * 0.7 + h * 50.0));
  vec2 g2 = uv * 9.0;
  float h2 = hash(floor(g2) + 3.0);
  col += horizonCol() * step(0.93, h2) * smoothstep(0.3, 0.0, length(fract(g2) - 0.5)) * 0.8;
  // glow at the center that breathes with your voice
  col += horizonCol() * exp(-r * r * 6.0) * (0.12 + uEnergy * 0.25 + uPulse * 0.05);
  gl_FragColor = vec4(finish(col, uv), 1.0);
}
`;

// The oil-painting pass.
const PAINT = `
precision highp float;
uniform sampler2D uScene;
uniform vec2 uRes;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float lum(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }

void main(){
  vec2 px = 1.0 / uRes;
  vec2 fc = gl_FragCoord.xy;
  // the hand isn't perfectly steady: a little wobble in where each stroke samples from
  vec2 wob = vec2(noise(fc * 0.03), noise(fc * 0.03 + 17.0)) - 0.5;
  vec2 uv = (fc + wob * 7.0) * px;

  // Kuwahara: look at 4 overlapping square regions around the pixel,
  // take the average color of the calmest one. Flat areas become strokes; edges stay sharp.
  vec3 m0 = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0), m3 = vec3(0.0);
  vec3 s0 = vec3(0.0), s1 = vec3(0.0), s2 = vec3(0.0), s3 = vec3(0.0);
  for (int j = -4; j <= 4; j++) {
    for (int i = -4; i <= 4; i++) {
      vec3 c = texture2D(uScene, uv + vec2(float(i), float(j)) * px).rgb;
      vec3 c2 = c * c;
      if (i <= 0 && j <= 0) { m0 += c; s0 += c2; }
      if (i >= 0 && j <= 0) { m1 += c; s1 += c2; }
      if (i <= 0 && j >= 0) { m2 += c; s2 += c2; }
      if (i >= 0 && j >= 0) { m3 += c; s3 += c2; }
    }
  }
  float n = 25.0;
  m0 /= n; m1 /= n; m2 /= n; m3 /= n;
  float v0 = dot(s0 / n - m0 * m0, vec3(1.0));
  float v1 = dot(s1 / n - m1 * m1, vec3(1.0));
  float v2 = dot(s2 / n - m2 * m2, vec3(1.0));
  float v3 = dot(s3 / n - m3 * m3, vec3(1.0));
  vec3 col = m0; float best = v0;
  if (v1 < best) { best = v1; col = m1; }
  if (v2 < best) { best = v2; col = m2; }
  if (v3 < best) { best = v3; col = m3; }

  // impasto: light coming from the upper left catches the ridges of the paint
  float gx = lum(texture2D(uScene, uv + vec2(2.0, 0.0) * px).rgb) - lum(texture2D(uScene, uv - vec2(2.0, 0.0) * px).rgb);
  float gy = lum(texture2D(uScene, uv + vec2(0.0, 2.0) * px).rgb) - lum(texture2D(uScene, uv - vec2(0.0, 2.0) * px).rgb);
  float stroke = noise(fc * vec2(0.09, 0.35)) - 0.5;         // directional brush texture
  col *= 1.0 + (-gx + gy) * 0.5 + stroke * 0.06;

  // canvas weave
  float weave = sin(fc.x * 1.7) * sin(fc.y * 1.7) * 0.5 + 0.5;
  col *= 0.95 + weave * 0.06 + (hash(fc) - 0.5) * 0.03;
  gl_FragColor = vec4(col, 1.0);
}
`;

const VERT = `
attribute vec2 pos;
void main(){ gl_Position = vec4(pos, 0.0, 1.0); }
`;

export const SHADER_SCENES = { sky: SKY, sea: SEA, aurora: AURORA, space: SPACE };

export function createShaderLayer(canvas) {
  const gl = canvas.getContext("webgl", { antialias: false, premultipliedAlpha: false });
  if (!gl) return null;

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  const vs = compile(gl.VERTEX_SHADER, VERT);
  function program(src, uniforms) {
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, src));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    const u = {};
    for (const k of uniforms) u[k] = gl.getUniformLocation(prog, k);
    return { prog, u, pos: gl.getAttribLocation(prog, "pos") };
  }

  const SCENE_UNIFORMS = ["uRes", "uTime", "uHue", "uSat", "uValence", "uArousal", "uEnergy", "uPulse", "uBass"];
  const programs = {};
  for (const [name, src] of Object.entries(SHADER_SCENES)) {
    try { programs[name] = program(src, SCENE_UNIFORMS); }
    catch (err) { console.error(`Scene "${name}" failed:`, err); }
  }
  let paint = null;
  try { paint = program(PAINT, ["uScene", "uRes"]); }
  catch (err) { console.error("Paint pass failed:", err); }

  // offscreen texture the scene is drawn into, then painted from
  const tex = gl.createTexture();
  const fbo = gl.createFramebuffer();

  const SCALE = 0.7; // render below native resolution; the paint hides it and it keeps things smooth
  function resize() {
    canvas.width = Math.floor(innerWidth * SCALE);
    canvas.height = Math.floor(innerHeight * SCALE);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  addEventListener("resize", resize);
  resize();

  function draw(p) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(p.pos);
    gl.vertexAttribPointer(p.pos, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  return {
    has: (name) => !!programs[name],
    render(name, s) {
      const p = programs[name];
      if (!p) return;
      gl.viewport(0, 0, canvas.width, canvas.height);

      // 1. draw the scene offscreen (or straight to the screen if painting isn't available)
      gl.bindFramebuffer(gl.FRAMEBUFFER, paint ? fbo : null);
      gl.useProgram(p.prog);
      gl.uniform2f(p.u.uRes, canvas.width, canvas.height);
      gl.uniform1f(p.u.uTime, s.time);
      gl.uniform1f(p.u.uHue, s.hue);
      gl.uniform1f(p.u.uSat, s.sat);
      gl.uniform1f(p.u.uValence, s.valence);
      gl.uniform1f(p.u.uArousal, s.arousal);
      gl.uniform1f(p.u.uEnergy, s.energy);
      gl.uniform1f(p.u.uPulse, s.pulse);
      gl.uniform1f(p.u.uBass, s.bass);
      draw(p);
      if (!paint) return;

      // 2. paint it
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.useProgram(paint.prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(paint.u.uScene, 0);
      gl.uniform2f(paint.u.uRes, canvas.width, canvas.height);
      draw(paint);
    },
  };
}
