// Listens to the microphone and measures three simple things:
// energy (how loud), pitch (how high), and brightness (how "sharp" the sound is).
// The mic is analysed only. It is never connected to the speakers.

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

function detectPitch(buf, sampleRate) {
  const n = 1024;
  const minLag = Math.floor(sampleRate / 500); // up to 500 Hz
  const maxLag = Math.floor(sampleRate / 70);  // down to 70 Hz
  let energy = 0;
  for (let i = 0; i < n; i++) energy += buf[i] * buf[i];
  if (energy < 1e-4) return 0;

  let bestLag = -1, best = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let c = 0;
    for (let i = 0; i < n; i++) c += buf[i] * buf[i + lag];
    if (c > best) { best = c; bestLag = lag; }
  }
  if (bestLag < 0 || best / energy < 0.35) return 0; // not clearly voiced
  return sampleRate / bestLag;
}

export function createVoiceReader(ctx, stream) {
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.6;
  source.connect(analyser);

  const time = new Float32Array(analyser.fftSize);
  const freq = new Uint8Array(analyser.frequencyBinCount);

  let floor = 0.01;       // background noise level, learned over time
  let peak = 0.08;        // loudest recent level, for auto-scaling
  let pitchBase = 0;      // your usual speaking pitch, learned over time

  const out = { energy: 0, pitch: 0, pitchLift: 0, brightness: 0, speaking: false };

  return {
    read() {
      analyser.getFloatTimeDomainData(time);
      let sum = 0;
      for (let i = 0; i < time.length; i++) sum += time[i] * time[i];
      const rms = Math.sqrt(sum / time.length);

      floor = rms < floor ? floor * 0.9 + rms * 0.1 : floor * 0.9995 + rms * 0.0005;
      peak = Math.max(peak * 0.9995, rms, 0.04);

      out.energy = clamp((rms - floor * 1.8) / (peak - floor * 1.8 + 1e-4));
      out.speaking = out.energy > 0.12;

      const p = out.speaking ? detectPitch(time, ctx.sampleRate) : 0;
      if (p) {
        out.pitch = p;
        pitchBase = pitchBase ? pitchBase * 0.995 + p * 0.005 : p;
        out.pitchLift = clamp((p - pitchBase) / pitchBase * 3, -1, 1);
      } else {
        out.pitchLift *= 0.9;
      }

      analyser.getByteFrequencyData(freq);
      let num = 0, den = 0;
      for (let i = 0; i < freq.length; i++) { num += i * freq[i]; den += freq[i]; }
      out.brightness = den ? clamp((num / den) / (freq.length * 0.25)) : 0;

      return out;
    },
  };
}
