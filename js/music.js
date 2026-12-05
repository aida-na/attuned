// A small generative band built entirely from the Web Audio API, with three styles:
//
//   eno         ambient: soft piano loops of unrelated lengths drifting over a slow pad, no drums
//   khruangbin  desert funk: melodic bass riff, reverb-drenched clean guitar, tight drums, hats
//
// Mood steers every style:
//   valence  picks the mode (darker ↔ brighter) and opens up the tone
//   arousal  nudges tempo and makes the groove busier
//   voice    adds high sparkles while you speak

const SCALES = {
  minor:      [0, 2, 3, 5, 7, 8, 10],
  dorian:     [0, 2, 3, 5, 7, 9, 10],
  major:      [0, 2, 4, 5, 7, 9, 11],
  lydian:     [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  phrygianDominant: [0, 1, 4, 5, 7, 8, 10], // the "Thai funk / desert" sound
};

const softModes = (v) => (v < -0.2 ? "minor" : v < 0.12 ? "dorian" : v < 0.45 ? "major" : "lydian");

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function impulse(ctx, seconds, decay) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

function env(param, time, peak, attack, decayTo, decayTime) {
  param.setValueAtTime(0.0001, time);
  param.exponentialRampToValueAtTime(Math.max(peak, 0.0002), time + attack);
  param.exponentialRampToValueAtTime(Math.max(decayTo, 0.0001), time + attack + decayTime);
}

// ─────────────────────────────────────────────────────────────────────────────
// Styles. Each one decides tempo, mode, harmony and what plays on each 16th step.
// `m` is the musician's toolkit: instruments, the current chord, mood, timing.
// ─────────────────────────────────────────────────────────────────────────────
export const STYLES = {
  eno: {
    label: "Brian Eno",
    voice: "rhodes",
    root: 48, // C
    bpm: (a) => 60 + a * 12,
    swing: 0,
    mode: (v) => (v < -0.2 ? "minor" : v < 0.3 ? "major" : "lydian"),
    progression: [0, 3, 0, 5], // slow drift between a few chords
    barsPerChord: 4,
    onChord(m) {
      const [root, third, fifth, , ninth] = m.chord;
      m.I.pad(m.time, [root, fifth, ninth, third + 12], 0.06); // a long, slow cloud
    },
    step(m) {
      const { step, a, I, time, sixteenth } = m;
      // the "Music for Airports" trick: short piano loops of unrelated lengths (in 16ths), so they
      // drift in and out of phase and the music never quite repeats. More loops join as you liven up.
      const LOOPS = [[23, 7, 0.13], [29, 9, 0.11], [37, 4, 0.1], [43, 11, 0.08], [53, 13, 0.07]]; // [length, scale degree, velocity]
      const active = 2 + Math.round(a * 3);
      LOOPS.slice(0, active).forEach(([len, deg, vel], i) => {
        if (step % len === i * 5) I.rhodes(time, m.degreeNote(deg), vel, sixteenth * 16);
      });
      if (m.speaking && step % 4 === 3 && Math.random() < m.energy * 0.3) {
        I.rhodes(time, m.degreeNote(pick([9, 11, 14])) + 12, 0.04, sixteenth * 8, "sparkle");
      }
    },
  },

  khruangbin: {
    label: "Khruangbin",
    voice: "guitar",
    root: 45, // A
    bpm: (a) => 92 + a * 16,
    swing: 0.06,
    mode: (v) => (v < -0.2 ? "phrygianDominant" : v < 0.15 ? "dorian" : v < 0.5 ? "mixolydian" : "major"),
    progression: [0, 0, 6, 0], // long vamp on I, lift to ♭VII
    barsPerChord: 2,
    onChord(m) {
      m.I.pad(m.time, [], 0); // no pad: dry and spacious
    },
    step(m) {
      const { s, a, I, time, sixteenth, barInChord } = m;
      // the bass carries the melody: [step, scale-degree offset from chord root, length in 16ths]
      const RIFF = [[0, 0, 3], [3, 0, 1], [4, 4, 2], [6, 7, 2], [8, 6, 1], [10, 4, 2], [12, 2, 1], [14, 3, 2]];
      for (const [st, deg, len] of RIFF) {
        if (st !== s) continue;
        if (a < 0.35 && ![0, 4, 6, 10].includes(st)) continue;
        I.bassGuitar(time, m.degreeNote(deg) - 12, sixteenth * len * 0.9);
      }

      if (s === 4 || s === 12) I.snare(time, 0.05 + a * 0.04);
      if (s % 2 === 0) I.hat(time, s % 4 === 2 ? 0.015 : 0.009, s === 14 && a > 0.5);
      else if (a > 0.65) I.hat(time, 0.005);

      // offbeat muted guitar chord stabs
      if ((s === 6 || s === 14) && a > 0.25) {
        I.guitarChord(time, [m.degreeNote(2) + 12, m.degreeNote(4) + 12, m.degreeNote(6) + 12], 0.07 + a * 0.04);
      }

      // the singing guitar line: call and response, stepwise
      const playBar = barInChord === 1 || a > 0.55;
      if (playBar && m.free() && [0, 2, 3, 6, 8, 10, 11].includes(s) && Math.random() < 0.28 + a * 0.3) {
        m.melody = Math.max(4, Math.min(13, m.melody + pick([-2, -1, -1, 1, 1, 2, 0])));
        const len = sixteenth * (a > 0.5 ? pick([1, 2, 2]) : pick([2, 3, 4]));
        I.guitar(time, m.degreeNote(m.melody) + 12, 0.16 + a * 0.06, len, true);
        m.busy(len * 0.9);
      }
      if (m.speaking && s % 4 === 1 && Math.random() < m.energy * 0.35) {
        I.guitar(time, m.degreeNote(pick([7, 9, 11])) + 24, 0.05, sixteenth * 2, false, "sparkle");
      }
    },
  },
};

// ─────────────────────────────────────────────────────────────────────────────

export function createMusic(ctx, { onNote } = {}) {
  // ---------- mix ----------
  const master = ctx.createGain();
  master.gain.value = 0.85;
  const warmth = ctx.createBiquadFilter(); warmth.type = "lowpass"; warmth.frequency.value = 9500;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.25;
  // two paths after the master: clean, and a driven/distorted one that fades in when you look angry
  const clean = ctx.createGain(); clean.gain.value = 1;
  const dirty = ctx.createGain(); dirty.gain.value = 0;
  const shaper = ctx.createWaveShaper();
  shaper.curve = (() => { const n = 1024, c = new Float32Array(n); for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.tanh(x * 6) * 0.6; } return c; })();
  master.connect(clean).connect(warmth);
  master.connect(shaper).connect(dirty).connect(warmth);
  warmth.connect(comp).connect(ctx.destination);

  const reverb = ctx.createConvolver(); reverb.buffer = impulse(ctx, 4, 3);
  const reverbIn = ctx.createGain(); reverbIn.gain.value = 0.5;
  reverbIn.connect(reverb).connect(master);

  const spring = ctx.createConvolver(); spring.buffer = impulse(ctx, 1.6, 2);
  const springIn = ctx.createGain(); springIn.gain.value = 0.55;
  springIn.connect(spring).connect(master);

  const delay = ctx.createDelay(2);
  const feedback = ctx.createGain(); feedback.gain.value = 0.3;
  const delayTone = ctx.createBiquadFilter(); delayTone.type = "lowpass"; delayTone.frequency.value = 2500;
  const delayIn = ctx.createGain(); delayIn.gain.value = 0.22;
  delayIn.connect(delay); delay.connect(delayTone).connect(feedback).connect(delay);
  delayTone.connect(master); delayTone.connect(reverbIn);

  // Rhodes with tremolo
  const keysFilter = ctx.createBiquadFilter(); keysFilter.type = "lowpass"; keysFilter.Q.value = 0.5;
  const trem = ctx.createGain(); trem.gain.value = 0.85;
  const tremLfo = ctx.createOscillator(); tremLfo.frequency.value = 4;
  const tremDepth = ctx.createGain(); tremDepth.gain.value = 0.15;
  tremLfo.connect(tremDepth).connect(trem.gain); tremLfo.start();
  const keysBus = ctx.createGain(); keysBus.gain.value = 0.55;
  keysFilter.connect(trem).connect(keysBus);
  keysBus.connect(master); keysBus.connect(reverbIn);

  // guitar: chorus + spring reverb + a little delay
  const guitarIn = ctx.createGain();
  const chorus = ctx.createDelay(0.05); chorus.delayTime.value = 0.012;
  const chorusLfo = ctx.createOscillator(); chorusLfo.frequency.value = 0.9;
  const chorusDepth = ctx.createGain(); chorusDepth.gain.value = 0.0025;
  chorusLfo.connect(chorusDepth).connect(chorus.delayTime); chorusLfo.start();
  const guitarBus = ctx.createGain(); guitarBus.gain.value = 0.5;
  guitarIn.connect(guitarBus); guitarIn.connect(chorus).connect(guitarBus);
  guitarBus.connect(master); guitarBus.connect(springIn); guitarBus.connect(delayIn);

  // pad
  const padFilter = ctx.createBiquadFilter(); padFilter.type = "lowpass"; padFilter.Q.value = 0.6;
  const padBus = ctx.createGain(); padBus.gain.value = 0.07;
  padFilter.connect(padBus); padBus.connect(master); padBus.connect(reverbIn);

  // drums
  const drumBus = ctx.createGain(); drumBus.gain.value = 0.6; drumBus.connect(master);
  const drumVerb = ctx.createGain(); drumVerb.gain.value = 0.5; drumVerb.connect(reverbIn);
  const noise = (() => {
    const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  })();

  // lead + kalimba
  const leadFilter = ctx.createBiquadFilter(); leadFilter.type = "lowpass"; leadFilter.frequency.value = 2200;
  const leadBus = ctx.createGain(); leadBus.gain.value = 0.18;
  leadFilter.connect(leadBus); leadBus.connect(master); leadBus.connect(delayIn); leadBus.connect(reverbIn);
  const kalBus = ctx.createGain(); kalBus.gain.value = 0.45;
  kalBus.connect(master); kalBus.connect(delayIn); kalBus.connect(reverbIn);

  const emit = (time, midi, kind, vel) => {
    if (!onNote) return;
    setTimeout(() => onNote({ midi, kind, vel }), Math.max(0, (time - ctx.currentTime) * 1000));
  };

  // ---------- instruments ----------
  let padVoices = [];
  const I = {
    // FM electric piano: sine carrier + same-pitch modulator (bark) + fast high "tine"
    rhodes(time, midi, vel, dur, kind) {
      const f = mtof(midi);
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0.0001, time);
      amp.gain.exponentialRampToValueAtTime(vel, time + 0.006);
      amp.gain.exponentialRampToValueAtTime(vel * 0.35, time + 0.7);
      amp.gain.setTargetAtTime(0.0001, time + dur, 0.35);
      amp.connect(kind === "sparkle" ? reverbIn : keysFilter);
      const car = ctx.createOscillator(); car.frequency.value = f;
      const mod = ctx.createOscillator(); mod.frequency.value = f;
      const modGain = ctx.createGain(); env(modGain.gain, time, f * (0.6 + vel * 3), 0.005, f * 0.25, 0.9);
      const tine = ctx.createOscillator(); tine.frequency.value = Math.min(f * 14, 18000);
      const tineGain = ctx.createGain(); env(tineGain.gain, time, f * 0.5 * vel, 0.002, 1, 0.06);
      mod.connect(modGain).connect(car.frequency);
      tine.connect(tineGain).connect(car.frequency);
      car.connect(amp);
      for (const o of [car, mod, tine]) { o.start(time); o.stop(time + dur + 2); }
      if (kind) emit(time, midi, kind, vel);
    },

    chordHit(time, notes, vel, dur) {
      notes.forEach((n, i) => I.rhodes(time + i * 0.016 + rand(0, 0.006), n, vel * rand(0.85, 1.05), dur));
      emit(time, notes[0], "keys", vel);
    },

    pad(time, notes, level) {
      for (const v of padVoices) {
        v.gain.gain.cancelScheduledValues(time);
        v.gain.gain.setTargetAtTime(0, time, 1.0);
        v.oscs.forEach((o) => o.stop(time + 6));
      }
      padBus.gain.setTargetAtTime(level, time, 0.5);
      padVoices = notes.map((midi) => {
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, time);
        gain.gain.linearRampToValueAtTime(0.25, time + 2.5);
        gain.connect(padFilter);
        const oscs = [-9, 0, 9].map((cents) => {
          const o = ctx.createOscillator();
          o.type = "sawtooth"; o.frequency.value = mtof(midi); o.detune.value = cents;
          o.connect(gain); o.start(time);
          return o;
        });
        return { gain, oscs };
      });
    },

    sub(time, midi, dur) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.exponentialRampToValueAtTime(0.5, time + 0.03);
      g.gain.setTargetAtTime(0.32, time + 0.05, 0.3);
      g.gain.setTargetAtTime(0.0001, time + dur, 0.06);
      const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 240;
      g.connect(f).connect(master);
      const o = ctx.createOscillator(); o.frequency.value = mtof(midi);
      const o2 = ctx.createOscillator(); o2.type = "triangle"; o2.frequency.value = mtof(midi);
      const o2g = ctx.createGain(); o2g.gain.value = 0.25;
      o.connect(g); o2.connect(o2g).connect(g);
      for (const x of [o, o2]) { x.start(time); x.stop(time + dur + 0.5); }
    },

    // round, present finger bass that you can hear melodically
    bassGuitar(time, midi, dur) {
      const f = mtof(midi);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.exponentialRampToValueAtTime(0.45, time + 0.008);
      g.gain.setTargetAtTime(0.25, time + 0.02, 0.15);
      g.gain.setTargetAtTime(0.0001, time + dur, 0.04);
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 2;
      lp.frequency.setValueAtTime(f * 8, time);
      lp.frequency.setTargetAtTime(f * 3, time, 0.08);
      g.connect(lp).connect(master);
      const o = ctx.createOscillator(); o.type = "triangle"; o.frequency.value = f;
      const s = ctx.createOscillator(); s.type = "sine"; s.frequency.value = f;
      o.connect(g); s.connect(g);
      for (const x of [o, s]) { x.start(time); x.stop(time + dur + 0.3); }
    },

    // plucked clean guitar: bright filter snap that settles, optional slide into the note
    guitar(time, midi, vel, dur, slide = false, kind = "lead") {
      const f = mtof(midi);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.exponentialRampToValueAtTime(vel, time + 0.004);
      g.gain.exponentialRampToValueAtTime(vel * 0.4, time + 0.25);
      g.gain.setTargetAtTime(0.0001, time + dur, 0.12);
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 1.5;
      lp.frequency.setValueAtTime(f * 7, time);
      lp.frequency.setTargetAtTime(f * 2.2, time, 0.12);
      g.connect(lp).connect(guitarIn);
      const end = time + dur + 1;
      for (const [type, lvl] of [["sawtooth", 0.5], ["triangle", 1]]) {
        const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
        if (slide && Math.random() < 0.35) {
          o.detune.setValueAtTime(-100, time);
          o.detune.linearRampToValueAtTime(0, time + 0.07);
        }
        const og = ctx.createGain(); og.gain.value = lvl;
        o.connect(og).connect(g); o.start(time); o.stop(end);
      }
      emit(time, midi, kind, vel);
    },

    guitarChord(time, notes, vel) {
      notes.forEach((n, i) => {
        const t = time + i * 0.008;
        const f = mtof(n);
        const g = ctx.createGain(); env(g.gain, t, vel, 0.003, 0.0001, 0.11);
        const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = f * 4;
        g.connect(lp).connect(guitarIn);
        const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = f;
        o.connect(g); o.start(t); o.stop(t + 0.2);
      });
      emit(time, notes[0], "keys", vel);
    },

    // a dust click on the record
    crackle(time) {
      const src = ctx.createBufferSource(); src.buffer = noise;
      const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 2500;
      const g = ctx.createGain(); env(g.gain, time, rand(0.004, 0.02), 0.0005, 0.0001, 0.006);
      src.connect(hp).connect(g).connect(master);
      src.start(time, Math.random() * 0.9); src.stop(time + 0.02);
    },

    // warm nylon-string guitar: soft, round, a quick bright pluck that mellows
    nylon(time, midi, vel, dur, kind = "keys") {
      const f = mtof(midi);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.exponentialRampToValueAtTime(vel, time + 0.005);
      g.gain.exponentialRampToValueAtTime(vel * 0.3, time + 0.5);
      g.gain.setTargetAtTime(0.0001, time + dur, 0.3);
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 0.8;
      lp.frequency.setValueAtTime(Math.min(f * 5, 9000), time);
      lp.frequency.setTargetAtTime(f * 1.6, time, 0.15);
      g.connect(lp); lp.connect(master); lp.connect(springIn);
      for (const [type, lvl] of [["triangle", 1], ["sine", 0.6]]) {
        const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
        const og = ctx.createGain(); og.gain.value = lvl;
        o.connect(og).connect(g); o.start(time); o.stop(time + dur + 1.5);
      }
      if (kind) emit(time, midi, kind, vel);
    },

    kalimba(time, midi, vel, kind = "keys") {
      const f = mtof(midi);
      const g = ctx.createGain(); env(g.gain, time, vel, 0.002, 0.0001, 1.3);
      g.connect(kalBus);
      const o = ctx.createOscillator(); o.frequency.value = f; o.connect(g);
      const h = ctx.createOscillator(); h.frequency.value = f * 5.4;
      const hg = ctx.createGain(); env(hg.gain, time, vel * 0.35, 0.001, 0.0001, 0.12);
      h.connect(hg).connect(kalBus);
      for (const x of [o, h]) { x.start(time); x.stop(time + 1.4); }
      emit(time, midi, kind, vel);
    },

    lead(time, midi, dur, vel) {
      const f = mtof(midi);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.exponentialRampToValueAtTime(vel, time + 0.12);
      g.gain.setTargetAtTime(0.0001, time + dur, 0.18);
      g.connect(leadFilter);
      const vib = ctx.createOscillator(); vib.frequency.value = 5;
      const vibDepth = ctx.createGain();
      vibDepth.gain.setValueAtTime(0, time);
      vibDepth.gain.linearRampToValueAtTime(f * 0.006, time + 0.4);
      vib.connect(vibDepth);
      const oscs = [["sine", 1], ["triangle", 0.3]].map(([type, lvl]) => {
        const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
        vibDepth.connect(o.frequency);
        const og = ctx.createGain(); og.gain.value = lvl;
        o.connect(og).connect(g);
        return o;
      });
      for (const o of [...oscs, vib]) { o.start(time); o.stop(time + dur + 1.2); }
      emit(time, midi, "lead", vel);
    },

    kick(time, vel) {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(110, time);
      o.frequency.exponentialRampToValueAtTime(42, time + 0.12);
      const g = ctx.createGain(); env(g.gain, time, vel, 0.004, 0.0001, 0.38);
      o.connect(g).connect(drumBus); o.start(time); o.stop(time + 0.5);
      emit(time, 36, "kick", vel);
    },

    snap(time, vel) {
      const src = ctx.createBufferSource(); src.buffer = noise;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1900; bp.Q.value = 1.4;
      const g = ctx.createGain(); env(g.gain, time, vel, 0.002, 0.0001, 0.13);
      src.connect(bp).connect(g); g.connect(drumBus); g.connect(drumVerb);
      src.start(time, Math.random() * 0.5); src.stop(time + 0.2);
      emit(time, 60, "snap", vel);
    },

    snare(time, vel, roomy = false) {
      const src = ctx.createBufferSource(); src.buffer = noise;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1500; bp.Q.value = 0.7;
      const g = ctx.createGain(); env(g.gain, time, vel, 0.002, 0.0001, 0.16);
      src.connect(bp).connect(g); g.connect(drumBus); if (roomy) g.connect(drumVerb);
      const body = ctx.createOscillator(); body.type = "triangle"; body.frequency.value = 190;
      const bg = ctx.createGain(); env(bg.gain, time, vel * 0.8, 0.002, 0.0001, 0.07);
      body.connect(bg).connect(drumBus);
      src.start(time, Math.random() * 0.5); src.stop(time + 0.25);
      body.start(time); body.stop(time + 0.12);
      if (vel > 0.1) emit(time, 62, "snap", vel);
    },

    hat(time, vel, open = false) {
      const src = ctx.createBufferSource(); src.buffer = noise;
      const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 8000;
      const g = ctx.createGain(); env(g.gain, time, vel, 0.002, 0.0001, open ? 0.22 : 0.035);
      src.connect(hp).connect(g).connect(drumBus);
      src.start(time, Math.random() * 0.5); src.stop(time + 0.3);
    },

    // filtered noise sweeping upward: the "whoosh" for surprise
    riser(time, dur) {
      const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 3;
      bp.frequency.setValueAtTime(300, time);
      bp.frequency.exponentialRampToValueAtTime(7000, time + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.exponentialRampToValueAtTime(0.14, time + dur * 0.85);
      g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
      src.connect(bp).connect(g); g.connect(master); g.connect(reverbIn);
      src.start(time); src.stop(time + dur + 0.05);
    },

    shaker(time, vel) {
      const src = ctx.createBufferSource(); src.buffer = noise;
      const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 7000;
      const g = ctx.createGain(); env(g.gain, time, vel, 0.008, 0.0001, 0.05);
      src.connect(hp).connect(g).connect(drumBus);
      src.start(time, Math.random() * 0.5); src.stop(time + 0.1);
    },
  };

  // ---------- sequencer ----------
  const mood = { valence: 0, arousal: 0.25, voiceEnergy: 0, speaking: false };
  let styleName = "eno";
  let pendingStyle = null;
  let mode = "dorian";
  let step = 0, bar = 0, chordDegree = 0;
  let chord = [];
  let nextTime = 0, sixteenth = 0.2, busyUntil = 0;
  let melody = 8;
  let timer = null;
  let tempoArousal = 0.3; // tempo follows mood slowly, so the groove never lurches
  let aiMode = false;     // when the AI band (Magenta RT 2) is playing, the built-in band steps aside

  const noteIn = (root, degree) => {
    const scale = SCALES[mode];
    return root + scale[((degree % 7) + 7) % 7] + 12 * Math.floor(degree / 7);
  };

  function scheduleStep(time) {
    if (step % 16 === 0 && pendingStyle) {
      styleName = pendingStyle; pendingStyle = null; bar = 0;
    }
    const style = STYLES[styleName];
    const s = step % 16;
    const barInChord = bar % style.barsPerChord;

    const m = {
      time, s, step, sixteenth, barInChord, I, chord,
      a: mood.arousal, v: mood.valence, energy: mood.voiceEnergy, speaking: mood.speaking,
      get melody() { return melody; }, set melody(x) { melody = x; },
      degreeNote: (d) => noteIn(style.root, chordDegree + d),
      free: () => time >= busyUntil,
      busy: (len) => { busyUntil = time + len; },
    };

    if (s === 0 && barInChord === 0) {
      mode = style.mode(mood.valence);
      chordDegree = style.progression[Math.floor(bar / style.barsPerChord) % style.progression.length];
      chord = [0, 2, 4, 6, 8].map((i) => noteIn(style.root, chordDegree + i)); // root 3 5 7 9
      m.chord = chord;
      if (!aiMode) style.onChord?.(m);
    }

    if (!aiMode) style.step(m);
    step++;
    if (step % 16 === 0) bar++;
  }

  function tick() {
    const style = STYLES[styleName];
    tempoArousal += (mood.arousal - tempoArousal) * 0.015;
    sixteenth = 60 / style.bpm(tempoArousal) / 4;
    delay.delayTime.setTargetAtTime(sixteenth * 3, ctx.currentTime, 0.5);
    while (nextTime < ctx.currentTime + 0.15) {
      const swing = step % 2 === 1 ? sixteenth * style.swing : 0;
      scheduleStep(nextTime + swing);
      nextTime += sixteenth;
    }
    const t = ctx.currentTime;
    const v = mood.valence + 1;
    keysFilter.frequency.setTargetAtTime(1300 + v * 1100 + mood.arousal * 1600, t, 0.3);
    padFilter.frequency.setTargetAtTime(500 + v * 600 + mood.arousal * 900, t, 0.4);
    tremLfo.frequency.setTargetAtTime(3 + mood.arousal * 3, t, 0.5);
    // the whole mix gets muffled when you frown and opens up when you smile
    warmth.frequency.setTargetAtTime(1600 + v * 4200, t, 0.12);
  }

  // ---------- instant reactions to a change of expression ----------
  const STATE_VALENCE = { neutral: 0, smile: 0.75, sad: -0.75, angry: -0.4, surprise: 0.3 };

  function react(state) {
    const style = STYLES[styleName];
    const angry = state === "angry";
    clean.gain.setTargetAtTime(angry ? 0.35 : 1, ctx.currentTime, 0.15);
    dirty.gain.setTargetAtTime(angry ? 0.8 : 0, ctx.currentTime, 0.15);
    // No one-shot sounds on a change of expression: the music itself shifts (the key here, or the
    // AI band's direction and tone), so every change is heard without an effect on top.
    if (aiMode) return mode;
    mode = style.mode(STATE_VALENCE[state] ?? 0);
    chord = [0, 2, 4, 6, 8].map((i) => noteIn(style.root, chordDegree + i)); // same chord, new key
    style.onChord?.({ time: ctx.currentTime + 0.03, chord, I });
    return mode;
  }

  return {
    react,
    setAiMode(on) {
      aiMode = on;
      if (on) I.pad(ctx.currentTime, [], 0); // let the built-in pad fade out
    },
    get aiMode() { return aiMode; },
    setPaused(p) { p ? ctx.suspend() : ctx.resume(); }, // freezes the whole timeline; it picks up where it left off
    start() { nextTime = ctx.currentTime + 0.1; timer = setInterval(tick, 25); },
    stop() { clearInterval(timer); },
    setMood(m, voice) {
      mood.valence = m.valence; mood.arousal = m.arousal;
      mood.voiceEnergy = voice.energy; mood.speaking = voice.speaking;
    },
    setStyle(name) { if (STYLES[name]) pendingStyle = name; },
    get style() { return pendingStyle || styleName; },
    get mode() { return mode; },
    get muted() { return master.gain.value < 0.01; },
    toggleMute() {
      const muted = master.gain.value < 0.01;
      master.gain.setTargetAtTime(muted ? 0.85 : 0, ctx.currentTime, 0.05);
      return !muted;
    },
  };
}
