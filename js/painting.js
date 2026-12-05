// Visuals demo: the illustrated natural world (nature3d.js), with no music.
//
//   expression → the light: a smile raises the sun into warm golden light, sad sinks it into blue dusk,
//                angry turns the sky a smoky, burning red, surprise brings a lavender glow
//   arousal    → wind on the water, how fast the sky moves
//   voice      → the sun, aurora and nebula glow brighter

import { createNature3D, SCENES } from "./nature3d.js";
export { SCENES };

const lerp = (a, b, t) => a + (b - a) * t;
import { PALETTE, moodHue } from "./palette.js";
// the light takes the key hue of the shared palette (the same colors as the audio demo)
const STATE_HUE = Object.fromEntries(Object.keys(PALETTE).map((m) => [m, moodHue(m)]));

export function createPainting(canvas) {
  const world = createNature3D(canvas);
  const s = { hue: STATE_HUE.neutral, valence: 0, arousal: 0.25, energy: 0, pulse: 0, bass: 0 };
  let targetHue = STATE_HUE.neutral;
  const hueToward = (from, to, k) => (from + ((((to - from) % 360) + 540) % 360 - 180) * k + 360) % 360;

  return {
    supported: !!world,
    get scene() { return world?.scene ?? "sea"; },
    setScene(name) { return world?.setScene(name); },
    togglePaint() { return world?.togglePaint(); },
    setLite() {},
    onNote() {},
    snap() { world?.snap(); },
    react(name) {
      targetHue = STATE_HUE[name] ?? STATE_HUE.neutral;
      world?.setMood(name);
      s.pulse = Math.min(1, s.pulse + 0.4);
    },
    frame(dt, mood, voice) {
      s.valence = lerp(s.valence, mood.valence, 0.03);
      s.arousal = lerp(s.arousal, mood.arousal, 0.02);
      s.energy = lerp(s.energy, voice.energy, 0.05);
      s.hue = hueToward(s.hue, targetHue, 1 - Math.exp(-dt * 1.1));
      s.pulse *= Math.exp(-dt * 2.5);
      world?.frame(dt, s);
    },
  };
}
