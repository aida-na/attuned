// Two demos, chosen on the intro screen:
//   Music demo     your face steers the music (AI band or built-in synth); the screen is just soft color
//   Painting demo  your face steers an illustrated natural world; no music at all
// They're separate on purpose: both want the GPU, and they don't always play well together.

import { createVoiceReader } from "./voice.js";
import { createMood, DEFAULT_PACE } from "./mood.js";
import { createMusic, STYLES } from "./music.js";
import { createColorField } from "./colorfield.js";

const $ = (id) => document.getElementById(id);
const video = $("cam");
const status = (msg) => { $("status").textContent = msg; };
const emptyFace = { present: false, smile: 0, frown: 0, browDown: 0, browUp: 0, browOuterUp: 0, eyesWide: 0, jawOpen: 0,
  squint: 0, eyeSquint: 0, sneer: 0, press: 0, chinRaise: 0 };

// keyboard
//   both demos:     C recalibrate face · D signals · H hide all · F fullscreen
//   music demo:     Q W E styles · M mute
//   painting demo:  1 2 3 4 scenes · P illustrated/realistic
const STYLE_KEYS = ["q", "w"];
const SCENE_LABELS = { sea: "Sea", sky: "Sky", aurora: "Aurora", space: "Space" };

// ---------- captions: say what just happened, in plain words ----------
const MODE_NAMES = { minor: "minor key", dorian: "soft minor key", major: "major key", lydian: "dreamy major key",
  mixolydian: "bluesy major key", phrygianDominant: "desert scale" };
const SYNTH_CAPTIONS = {
  smile:    (mode) => ["Smile", `${MODE_NAMES[mode]} · warm apricot`],
  sad:      (mode) => ["Sad", `${MODE_NAMES[mode]} · dusky blue · the sound goes soft and muffled`],
  angry:    (mode) => ["Angry", `${MODE_NAMES[mode]} · ember red · the sound turns gritty`],
  surprise: (mode) => ["Surprise", `${MODE_NAMES[mode]} · lavender light`],
  neutral:  (mode) => ["Neutral", `back to rest · ${MODE_NAMES[mode]} · mauve`],
};
// when the AI band plays, it decides the key itself, so the captions say what we ask it for
const AI_CAPTIONS = {
  smile:    ["Smile", "the band turns bright and joyful · warm apricot"],
  sad:      ["Sad", "the band turns slow and melancholic · the sound goes soft"],
  angry:    ["Angry", "the band turns tense and heavy · the sound turns gritty"],
  surprise: ["Surprise", "shimmering swells · lavender light"],
  neutral:  ["Neutral", "the band settles · mauve"],
};
const PAINT_CAPTIONS = {
  smile:    ["Smile", "the sun rises · warm golden light"],
  sad:      ["Sad", "dusk falls · cool blue light"],
  angry:    ["Angry", "the sky turns smoky red"],
  surprise: ["Surprise", "a lavender glow"],
  neutral:  ["Neutral", "the light settles"],
};

let captionTimer;
let captionShownAt = -Infinity;
function caption(title, detail) {
  captionShownAt = performance.now();
  $("capTitle").textContent = title;
  $("capDetail").textContent = detail;
  $("caption").classList.remove("off");
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => $("caption").classList.add("off"), 4500);
}

// ---------- signal bars (detail panel) ----------
const BARS = [
  ["smile", "smile"], ["frown", "mouth down"], ["browUp", "inner brow up"], ["browDown", "brow down"],
  ["sneer", "nose wrinkle"], ["press", "lips press"], ["chinRaise", "chin raise"], ["browOuterUp", "brow lift"], ["eyesWide", "eyes wide"],
  ["jawOpen", "jaw open"], ["energy", "voice"],
];
const fills = {};
for (const [key, label] of BARS) {
  $("bars").insertAdjacentHTML("beforeend", `<span>${label}</span><div class="track"><div class="fill" data-k="${key}"></div></div>`);
}
document.querySelectorAll("#bars .fill").forEach((el) => (fills[el.dataset.k] = el));

const camCtx = $("camview").getContext("2d");
const mapCtx = $("moodmap").getContext("2d");
const trail = [];

function drawSense(face, voice, mood) {
  $("expr").textContent = mood.expression;
  $("voiceLabel").textContent = mood.voice;
  if (video.readyState >= 2) {
    const cw = camCtx.canvas.width, ch = camCtx.canvas.height;
    camCtx.save(); camCtx.scale(-1, 1);
    camCtx.drawImage(video, -cw, 0, cw, ch);
    camCtx.restore();
  }
  if ($("detail").classList.contains("off")) return;

  const values = { ...face, energy: voice.energy };
  for (const [key] of BARS) fills[key].style.width = `${Math.round((values[key] || 0) * 100)}%`;

  const W = mapCtx.canvas.width;
  const x = (mood.valence + 1) / 2 * W, y = (1 - mood.arousal) * W;
  trail.push([x, y]); if (trail.length > 80) trail.shift();
  mapCtx.clearRect(0, 0, W, W);
  mapCtx.strokeStyle = "#ffffff1c";
  mapCtx.beginPath(); mapCtx.moveTo(W / 2, 0); mapCtx.lineTo(W / 2, W); mapCtx.moveTo(0, W / 2); mapCtx.lineTo(W, W / 2); mapCtx.stroke();
  mapCtx.strokeStyle = "#ffffff55"; mapCtx.beginPath();
  trail.forEach(([tx, ty], i) => (i ? mapCtx.lineTo(tx, ty) : mapCtx.moveTo(tx, ty)));
  mapCtx.stroke();
  mapCtx.fillStyle = "#fff"; mapCtx.beginPath(); mapCtx.arc(x, y, 4.5, 0, Math.PI * 2); mapCtx.fill();
}

// ---------- the AI band (Magenta RealTime 2), if `bash start.sh` is running ----------
function connectBand(music, onChange) {
  let ws = null;
  const send = (msg) => { if (ws?.readyState === 1) ws.send(JSON.stringify(msg)); };
  function open() {
    ws = new WebSocket("ws://localhost:8765");
    ws.onopen = () => {
      music.setAiMode(true);
      send({ type: "style", style: music.style });
      send({ type: "mute", muted: music.muted });
      onChange(true);
    };
    ws.onclose = () => {
      if (music.aiMode) { music.setAiMode(false); onChange(false); }
      setTimeout(open, 3000); // keep trying, so you can start the bridge any time
    };
    ws.onerror = () => {};
  }
  open();
  return { send };
}

// on the intro screen: is the AI band running? (for the music demo)
let introOpen = true;
(function checkBand() {
  if (!introOpen) return;
  const ws = new WebSocket("ws://localhost:8765");
  ws.onopen = () => { $("bandStatus").textContent = "♪ AI band ready (Magenta RealTime 2)"; ws.close(); };
  ws.onerror = () => {
    $("bandStatus").textContent = "♪ AI band not running, so the music demo uses the basic built-in synth. Start it with: bash start.sh";
    setTimeout(checkBand, 3000);
  };
})();

// hide the dock and cursor when the mouse is still
let idleTimer;
function wake() {
  document.body.classList.remove("idle");
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => document.body.classList.add("idle"), 2500);
}
addEventListener("mousemove", wake);

// ---------- start ----------
$("startMusic").addEventListener("click", () => start("music"));
$("startPaint").addEventListener("click", () => start("paint"));

async function start(demo) {
  $("startMusic").disabled = $("startPaint").disabled = true;
  document.body.classList.add("starting"); // hides the landing status lines

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480, facingMode: "user" },
      // echo cancellation keeps the music from the speakers from counting as "your voice"
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
    });
  } catch (err) {
    document.body.classList.remove("starting");
    status(`Couldn't get camera/mic: ${err.message}. Check the browser's permission settings.`);
    $("startMusic").disabled = $("startPaint").disabled = false;
    return;
  }

  const audio = new AudioContext();
  await audio.resume();
  video.srcObject = stream;
  await video.play();

  let face = null;
  try {
    const { createFaceReader } = await import("./face.js"); // loaded lazily so the page still works offline
    face = await createFaceReader(video);
  } catch (err) {
    console.error(err);
    console.warn("Face model didn't load, so it's running on voice only.");
  }

  // ----- the demo's own parts -----
  document.body.classList.add(demo);
  let visuals, music = null, band = null, setStyle = () => {}, toggleMute = () => {};
  let painted = true;
  if (demo === "paint") {
    const { createPainting, SCENES } = await import("./painting.js"); // three.js only loads for this demo
    visuals = createPainting($("gl"));
    SCENES.forEach((name, i) => addChip("scenes", `${SCENE_LABELS[name]}<span class="key">${i + 1}</span>`,
      () => visuals.setScene(name), () => visuals.scene === name));
    addChip("tools", ICONS.style, () => { painted = visuals.togglePaint(); }, () => painted, "illustrated / realistic (P)");
  } else {
    visuals = createColorField($("gl"));
    music = createMusic(audio);
    band = connectBand(music, (on) => {
      caption(on ? "AI band connected" : "AI band disconnected", on ? "→ Magenta RealTime 2 is playing" : "→ back to the built-in synth");
      if (on) { band.send({ type: "pace", value: pace }); band.send({ type: "pause", paused }); }
    });
    setStyle = (name) => { music.setStyle(name); band.send({ type: "style", style: name }); };
    toggleMute = () => { music.toggleMute(); setTimeout(() => band.send({ type: "mute", muted: music.muted }), 120); };
    Object.entries(STYLES).forEach(([name, s], i) => addChip("styles", `${s.label}<span class="key">${STYLE_KEYS[i].toUpperCase()}</span>`,
      () => setStyle(name), () => music.style === name));
    addChip("tools", ICONS.sound, () => toggleMute(), () => !music.muted, "sound (M)");
    music.start();
  }
  addChip("tools", ICONS.calibrate, () => recalibrate(), () => false, "calibrate your neutral face (C)");
  addChip("tools", ICONS.pause, () => togglePause(), () => paused, "pause (space)");
  addChip("tools", ICONS.signals, () => $("detail").classList.toggle("off"), () => !$("detail").classList.contains("off"), "signals (D)");
  addChip("tools", ICONS.how, () => toggleHow(), () => false, "how it was built (I)");

  function onExpression(state) {
    visuals.react(state);
    let title, detail;
    if (music) {
      band.send({ type: "mood", state, intensity: 0.6 });
      const mode = music.react(state);
      [title, detail] = music.aiMode ? AI_CAPTIONS[state] : SYNTH_CAPTIONS[state](mode);
    } else {
      [title, detail] = PAINT_CAPTIONS[state];
    }
    caption(title, `→ ${detail}`);
  }
  // ----- pace: how quickly the mood follows your face (slider in the dock, [ and ] keys) -----
  let pace = DEFAULT_PACE;
  try { const saved = parseFloat(localStorage.getItem("pace")); if (saved >= 0 && saved <= 1) pace = saved; } catch {}
  function setPace(p) {
    pace = Math.min(1, Math.max(0, p));
    $("pace").value = pace;
    mood.setPace(pace);
    band?.send({ type: "pace", value: pace });
    try { localStorage.setItem("pace", pace); } catch {}
  }
  $("pace").addEventListener("input", (e) => setPace(parseFloat(e.target.value)));

  // ----- pause: freezes the mood, the music and the visuals -----
  let paused = false;
  function togglePause() {
    paused = !paused;
    music?.setPaused(paused);
    band?.send({ type: "pause", paused });
    caption(paused ? "Paused" : "Playing", paused ? "→ press space to continue" : "→ following your face again");
  }

  const mood = createMood({
    onChange: onExpression,
    onCalibrated: () => caption("Got it", "→ that's your neutral face · now try a smile"),
  });
  const recalibrate = () => {
    if (!face) return;
    mood.calibrate();
    caption("Relax your face", "→ learning what neutral looks like for you…");
  };
  setPace(pace);
  if (location.hash === "#debug") window.app = { simulate: onExpression, music, visuals }; // testing without a camera

  introOpen = false;
  $("intro").classList.add("gone");
  recalibrate();
  $("ui").classList.remove("off");
  refreshDock();
  wake();

  let last = performance.now();
  let lastVoiceCaption = -Infinity;
  let sinceDraw = 0; // while the AI band shares the GPU, draw at 30 fps instead of 60
  let n = 0;
  function loop(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (paused) { requestAnimationFrame(loop); return; }
    const f = face ? face.read() : emptyFace;
    const v = voice.read();
    const m = mood.update(f, v, dt);

    // voice gets its own caption the first time it gets loud (then at most every 12s)
    if (v.energy > 0.65 && now - lastVoiceCaption > 12000 && now - captionShownAt > 3000) {
      lastVoiceCaption = now;
      caption("Louder voice", "→ the light grows and glows");
    }
    if (music) music.setMood(m, v);
    sinceDraw += dt;
    if (!music?.aiMode || sinceDraw >= 1 / 31) { visuals.frame(sinceDraw, m, v); sinceDraw = 0; }
    if (++n % 3 === 0) {
      drawSense(m.face || f, v, m);
      if (music) $("modeLabel").textContent = music.aiMode ? "♪ AI band" : "♪ built-in synth";
      if (band && n % 15 === 0) band.send({ type: "mood", state: m.state, intensity: m.intensity });
    }
    requestAnimationFrame(loop);
  }
  const voice = createVoiceReader(audio, stream);
  requestAnimationFrame(loop);

  addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (e.target === $("pace") && k.startsWith("arrow")) return; // arrows move the slider
    if (k === " ") { e.preventDefault(); document.activeElement?.blur(); togglePause(); }
    if (k === "[") setPace(pace - 0.1);
    if (k === "]") setPace(pace + 0.1);
    if (music) {
      const si = STYLE_KEYS.indexOf(k);
      if (si >= 0) setStyle(Object.keys(STYLES)[si]);
      if (k === "m") toggleMute();
    } else {
      if (k >= "1" && k <= "4") visuals.setScene(["sea", "sky", "aurora", "space"][Number(k) - 1]);
      if (k === "p") painted = visuals.togglePaint();
    }
    if (k === "d") $("detail").classList.toggle("off");
    if (k === "c") recalibrate();
    if (k === "h") $("ui").classList.toggle("off");
    if (k === "f") document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    setTimeout(refreshDock, 100);
  });
}

// ---------- how it was built (I, from anywhere: the landing or a running demo) ----------
// how.html opens over everything in a frame, so a running demo keeps its state underneath
function toggleHow() {
  const open = $("how");
  if (open) { open.remove(); return; }
  const f = document.createElement("iframe");
  f.id = "how"; f.src = "how.html"; f.title = "how it was built";
  document.body.append(f);
  f.addEventListener("load", () => f.contentWindow.focus());
}
addEventListener("message", (e) => { if (e.data === "how:close") $("how")?.remove(); });
addEventListener("keydown", (e) => {
  if (e.target === $("pace") || e.metaKey || e.ctrlKey) return;
  if (e.key.toLowerCase() === "i") toggleHow();
  if (e.key === "Escape") $("how")?.remove();
});

// ---------- dock chips ----------
// icon buttons: an icon with class show-on appears while the button is on, show-off while it's off
const ICONS = {
  "pause": "<svg class=\"show-off\" viewBox=\"0 0 16 16\"><rect x=\"4\" y=\"3\" width=\"2.6\" height=\"10\" rx=\"0.8\"/><rect x=\"9.4\" y=\"3\" width=\"2.6\" height=\"10\" rx=\"0.8\"/></svg><svg class=\"show-on\" viewBox=\"0 0 16 16\"><path d=\"M5 3.2v9.6a.6.6 0 0 0 .9.5l7.6-4.8a.6.6 0 0 0 0-1L5.9 2.7a.6.6 0 0 0-.9.5z\"/></svg>",
  "sound": "<svg class=\"show-on\" viewBox=\"0 0 16 16\"><path d=\"M2 6h2.5L8 3v10L4.5 10H2z\"/><path class=\"line\" d=\"M10.5 5.5a3.5 3.5 0 0 1 0 5M12.5 3.5a6.3 6.3 0 0 1 0 9\"/></svg><svg class=\"show-off\" viewBox=\"0 0 16 16\"><path d=\"M2 6h2.5L8 3v10L4.5 10H2z\"/><path class=\"line\" d=\"M10.5 6l4 4M14.5 6l-4 4\"/></svg>",
  "calibrate": "<svg viewBox=\"0 0 16 16\"><circle class=\"line\" cx=\"8\" cy=\"8\" r=\"5\"/><circle cx=\"8\" cy=\"8\" r=\"1.6\"/><path class=\"line\" d=\"M8 1v2.5M8 12.5V15M1 8h2.5M12.5 8H15\"/></svg>",
  "how": "<svg viewBox=\"0 0 16 16\"><circle class=\"line\" cx=\"8\" cy=\"8\" r=\"6\"/><rect x=\"7.25\" y=\"7\" width=\"1.5\" height=\"4.5\" rx=\"0.75\"/><circle cx=\"8\" cy=\"4.9\" r=\"0.9\"/></svg>",
  "style": "<svg viewBox=\"0 0 16 16\"><path class=\"line\" d=\"M8 1.8l4.2 5.4L8 14.2 3.8 7.2z\"/><path class=\"line\" d=\"M8 8.2v6\"/><circle cx=\"8\" cy=\"7.6\" r=\"1.2\"/></svg>",
  "signals": "<svg viewBox=\"0 0 16 16\"><rect x=\"2\" y=\"9\" width=\"2.4\" height=\"5\" rx=\"0.6\"/><rect x=\"6.8\" y=\"5\" width=\"2.4\" height=\"9\" rx=\"0.6\"/><rect x=\"11.6\" y=\"2\" width=\"2.4\" height=\"12\" rx=\"0.6\"/></svg>",
};
const chips = [];
function addChip(group, html, onClick, isOn, label) {
  const b = document.createElement("button");
  b.className = "chip";
  // a key hint like <span class="key">Q</span> becomes the tooltip, so the button face stays clean
  const key = html.match(/<span class="key">(.*?)<\/span>/);
  b.innerHTML = html.replace(/<span class="key">.*?<\/span>/, "");
  if (key) b.title = `${b.textContent} (${key[1].toUpperCase()})`;
  if (label) { b.title = label; b.setAttribute("aria-label", label); b.classList.add("icon"); }
  b.onclick = () => { onClick(); setTimeout(refreshDock, 100); };
  $(group).appendChild(b);
  chips.push([b, isOn]);
}
function refreshDock() {
  for (const [b, isOn] of chips) b.classList.toggle("on", !!isOn());
}
