// Turns face + voice signals into something the art can play.
//
// The face picks one of five clear STATES: neutral, smile, sad, angry, surprise.
// A state has to hold for a moment before it counts (so a blink doesn't trigger anything),
// and it takes a stronger expression to enter a state than to stay in it (hysteresis),
// so it doesn't flicker at the edges. Every state change fires onChange → the music and
// visuals react right away, like an instrument.
//
// It also produces two continuous numbers:
//   valence  -1 (looks sad) .. +1 (looks happy)    → color and harmony
//   arousal   0 (calm)      ..  1 (energetic)      → tempo and busyness
// Voice does NOT count toward mood. It only drives size and brightness (see visuals).
//
// Everyone's resting face is different (a naturally low brow can read as a frown), so it first
// CALIBRATES: for a few seconds it learns what your relaxed face looks like, then measures every
// expression relative to that. Press C to recalibrate, e.g. when a volunteer steps up.
//
// These are guesses from muscle movement. A fake smile counts as a smile.

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

// PACE (0 slow .. 1 fast) sets how quickly the mood follows your face, from the slider in the dock:
//   hold    seconds a new expression must last before it counts (3s at slowest, 0.1s at fastest)
//   follow  how fast valence/arousal glide toward the new state
export const DEFAULT_PACE = 0.7; // ≈ 0.28s hold, the original feel
const holdFor = (p) => 0.1 * Math.pow(30, 1 - p);
const followFor = (p) => 1.5 + 8 * p;

// thresholds: [enter, stay]
const T = { surprise: [0.4, 0.26], smile: [0.35, 0.2], angry: [0.28, 0.17], sad: [0.2, 0.12] }; // sad's signals are subtle, so it needs less
const ORDER = ["surprise", "smile", "angry", "sad"]; // first match wins

const CALIBRATE_S = 3;
const KEYS = ["smile", "frown", "browDown", "browUp", "browOuterUp", "eyesWide", "jawOpen", "squint", "eyeSquint", "sneer", "press", "chinRaise"];

// Each state is a recipe of facial muscle movements (relative to your calibrated neutral face):
//   surprise  whole brow up, eyes wide, jaw drops
//   smile     mouth corners up
//   angry     brows pulled DOWN and together, nose wrinkles, lips press, eyes narrow
//   sad       INNER brows pulled up, mouth corners down, chin pushed up (and not angry-looking)
function scores(f) {
  return {
    surprise: (f.eyesWide + f.browOuterUp) / 2 + f.jawOpen * 0.5,
    smile: f.smile,
    angry: f.browDown * 0.75 + f.sneer * 0.6 + f.press * 0.45 + f.eyeSquint * 0.25 - f.smile * 0.5,
    sad: f.frown * 1.3 + f.browUp * 0.7 + f.chinRaise * 0.5 - f.browDown * 0.25 - f.smile * 0.5,
  };
}

function rawState(f, current) {
  if (!f.present) return "neutral";
  const s = scores(f);
  for (const name of ORDER) {
    const [enter, stay] = T[name];
    if (s[name] > (current === name ? stay : enter)) return name;
  }
  return "neutral";
}

function describeFace(f) {
  if (!f.present) return "no face found";
  if (f.smile > 0.45) return f.squint > 0.35 ? "big smile" : "smiling";
  if (f.eyesWide > 0.3 && (f.jawOpen > 0.25 || f.browUp > 0.45)) return "surprised";
  if (f.browDown > 0.35 && (f.sneer > 0.2 || f.press > 0.25)) return "scowling";
  if (f.frown > 0.25 && f.browUp > 0.2) return "downturned, brows raised";
  if (f.frown > 0.25) return "frowning";
  if (f.browDown > 0.4) return "furrowed brow";
  if (f.jawOpen > 0.35) return "mouth open";
  if (f.smile > 0.2) return "slight smile";
  return "neutral";
}

function describeVoice(v) {
  if (!v.speaking) return "quiet";
  if (v.energy > 0.65) return "loud";
  if (v.pitchLift > 0.3) return "rising";
  return "speaking";
}

export function createMood({ onChange, onCalibrated } = {}) {
  const m = { state: "neutral", valence: 0, arousal: 0.3, intensity: 0, expression: "—", voice: "—", face: null, calibrating: false };
  let hold = holdFor(DEFAULT_PACE), follow = followFor(DEFAULT_PACE);
  let candidate = "neutral";
  let held = 0;

  // your neutral face
  let baseline = Object.fromEntries(KEYS.map((k) => [k, 0]));
  let cal = null; // { t, sum, n } while calibrating

  // how far each signal is from YOUR resting face, rescaled back to 0..1
  function relative(f) {
    const out = { present: f.present };
    for (const k of KEYS) out[k] = clamp((f[k] - baseline[k]) / Math.max(0.2, 1 - baseline[k]));
    return out;
  }

  return {
    get state() { return m.state; },
    get baseline() { return baseline; },
    setPace(p) { hold = holdFor(p); follow = followFor(p); },
    calibrate() {
      cal = { t: 0, sum: Object.fromEntries(KEYS.map((k) => [k, 0])), n: 0 };
      m.calibrating = true;
    },
    update(rawFace, voice, dt) {
      if (cal) {
        if (rawFace.present) {
          cal.t += dt; cal.n++;
          for (const k of KEYS) cal.sum[k] += rawFace[k];
        }
        if (cal.t >= CALIBRATE_S && cal.n > 0) {
          baseline = Object.fromEntries(KEYS.map((k) => [k, cal.sum[k] / cal.n]));
          cal = null;
          m.calibrating = false;
          onCalibrated?.(baseline);
        }
      }
      const face = cal ? { ...relative(rawFace), present: false } : relative(rawFace); // hold still while learning
      m.face = relative(rawFace);
      const raw = rawState(face, m.state);
      if (raw !== candidate) { candidate = raw; held = 0; } else held += dt;
      if (candidate !== m.state && held >= hold) {
        const prev = m.state;
        m.state = candidate;
        onChange?.(m.state, prev);
      }

      // each state has a clear target; how strongly you express it pushes further
      const s = scores(face);
      let v = 0, a = 0.3, k = 0;
      if (m.state === "smile")    { k = clamp(s.smile);    v = 0.45 + k * 0.55; a = 0.45 + k * 0.15; }
      if (m.state === "sad")      { k = clamp(s.sad * 1.5);   v = -0.5 - k * 0.5; a = 0.15; }
      if (m.state === "angry")    { k = clamp(s.angry * 1.5); v = -0.45 - k * 0.3; a = 0.8 + k * 0.2; }
      if (m.state === "surprise") { k = clamp(s.surprise); v = 0.25; a = 0.8 + k * 0.2; }
      m.intensity = k;

      const rate = 1 - Math.exp(-dt * follow); // at the default pace ~0.15s, so it feels like playing an instrument
      m.valence += (v - m.valence) * rate;
      m.arousal += (a - m.arousal) * rate;
      m.expression = cal ? "learning your face…" : describeFace(m.face);
      m.voice = describeVoice(voice);
      return m;
    },
  };
}
