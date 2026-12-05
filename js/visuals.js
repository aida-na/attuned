// Visuals: just color. A soft, slowly drifting field of light in muted sunrise/sunset tones.
//
//   expression → the palette: mauve (neutral), warm apricot (smile), dusky blue (frown), rose (surprise),
//                fading over a couple of seconds, with a gentle glow the moment it changes
//   arousal    → how fast the light drifts
//   voice      → the light breathes brighter and wider while you speak
//
// It draws a few big soft blobs on a tiny canvas that the browser scales up smoothly,
// so it costs almost nothing and leaves the GPU to the music model.

// [hue, saturation, lightness] for: background, then three lights
const PALETTES = {
  neutral:  [[275, 0.22, 0.09], [310, 0.28, 0.42], [265, 0.22, 0.30], [340, 0.26, 0.52]],
  smile:    [[12, 0.30, 0.10], [26, 0.55, 0.58], [8, 0.42, 0.44], [42, 0.55, 0.66]],
  frown:    [[230, 0.30, 0.07], [222, 0.32, 0.36], [245, 0.26, 0.24], [205, 0.28, 0.44]],
  surprise: [[330, 0.28, 0.10], [348, 0.45, 0.55], [320, 0.36, 0.40], [12, 0.46, 0.62]],
};

const W = 96, H = 60; // tiny on purpose: the browser's smooth upscaling does the softening

const lerp = (a, b, t) => a + (b - a) * t;
const lerpHue = (a, b, t) => (a + ((((b - a) % 360) + 540) % 360 - 180) * t + 360) % 360;

export const SCENES = []; // one calm field; no scene switching

export function createVisuals(canvas) {
  const ctx = canvas.getContext("2d");
  canvas.width = W;
  canvas.height = H;

  let target = PALETTES.neutral;
  const cur = PALETTES.neutral.map((c) => [...c]);
  const s = { arousal: 0.25, energy: 0, glow: 0, t: 0, drift: 0 };

  // each light wanders on its own slow path
  const lights = [
    { x: 0.3, y: 0.55, r: 0.75, fx: 0.071, fy: 0.053, p: 0.0 },
    { x: 0.7, y: 0.4, r: 0.65, fx: 0.047, fy: 0.067, p: 2.1 },
    { x: 0.5, y: 0.75, r: 0.55, fx: 0.059, fy: 0.041, p: 4.2 },
  ];

  const hsl = ([h, sat, l], a = 1, lift = 0) =>
    `hsla(${h.toFixed(1)}, ${(sat * 100).toFixed(1)}%, ${Math.min(90, (l + lift) * 100).toFixed(1)}%, ${a})`;

  function frame(dt, mood, voice) {
    s.t += dt;
    s.arousal = lerp(s.arousal, mood.arousal, 0.02);
    s.energy = lerp(s.energy, voice.energy, 0.06);
    s.glow *= Math.exp(-dt * 0.8);
    s.drift += dt * (0.35 + s.arousal * 0.9);

    // ease every color toward the target palette (~2s)
    const k = 1 - Math.exp(-dt * 0.9);
    for (let i = 0; i < cur.length; i++) {
      cur[i][0] = lerpHue(cur[i][0], target[i][0], k);
      cur[i][1] = lerp(cur[i][1], target[i][1], k);
      cur[i][2] = lerp(cur[i][2], target[i][2], k);
    }

    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = hsl(cur[0]);
    ctx.fillRect(0, 0, W, H);

    ctx.globalCompositeOperation = "screen";
    const breathe = 1 + s.energy * 0.25 + s.glow * 0.15 + Math.sin(s.t * 0.4) * 0.03;
    lights.forEach((L, i) => {
      const x = (L.x + Math.sin(s.drift * L.fx * 6 + L.p) * 0.18) * W;
      const y = (L.y + Math.cos(s.drift * L.fy * 6 + L.p) * 0.14) * H;
      const r = L.r * W * breathe;
      const lift = s.energy * 0.08 + s.glow * 0.1;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, hsl(cur[i + 1], 0.85, lift));
      g.addColorStop(0.5, hsl(cur[i + 1], 0.35, lift * 0.5));
      g.addColorStop(1, hsl(cur[i + 1], 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    });
  }

  return {
    supported: true,
    scene: "color",
    setScene() {},
    setLite() {},
    onNote() {},
    react(name) {
      target = PALETTES[name] ?? PALETTES.neutral;
      s.glow = name === "neutral" ? 0.3 : 1;
    },
    frame,
  };
}
