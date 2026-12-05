# attuned

A small browser toy that watches your face and listens to your voice, then turns what it senses into music and color as it happens.

Made for a talk at DevFest Miami 2026. Everything runs locally in your browser. Nothing is recorded or uploaded.

## Run it

You need a local server, because browsers only allow camera access on `localhost` or `https`.

```bash
npm start            # serves on http://localhost:5173
# or, without Node:
python3 -m http.server 5173
```

Open http://localhost:5173 in Chrome, click **audio** or **visuals**, and allow the camera and microphone.

**Two demos**, picked on the intro screen:

- **audio** (music demo): your face steers the music (the AI band if `bash start.sh` is running, otherwise a basic built-in synth). The screen is just soft color.
- **visuals** (painting demo): your face steers an illustrated natural world (sea, sky, aurora, space). No music.

They're separate on purpose: both want the GPU, and they don't always play well together.

**Keys:** `C` recalibrate your neutral face · `D` signals panel · `H` hide everything · `F` fullscreen
How it was built: `I` anywhere (or open `how.html`). Music demo: `Q` Brian Eno · `W` Khruangbin · `M` mute. Painting demo: `1`–`4` sea / sky / aurora / space · `P` illustrated or realistic

The control dock fades away when you stop moving the mouse.

## How it works

```
webcam ─► MediaPipe Face Landmarker ─► 52 muscle scores ─┐
                                                        ├─► mood (valence, arousal) ─┬─► music (Web Audio)
mic ─────► Web Audio analyser ─► loudness, pitch ───────┘                            └─► visuals (canvas)
```

| File | What it does |
|---|---|
| `js/face.js` | Gets facial "blendshapes" from MediaPipe: smile, frown, brows, eyes, jaw |
| `js/voice.js` | Measures loudness, pitch, and how bright your voice sounds |
| `js/mood.js` | Combines them into **valence** (sad-looking ↔ happy-looking) and **arousal** (calm ↔ energetic) |
| `js/music.js` | A generative band with two styles: **Brian Eno** (ambient: soft piano loops of unrelated lengths drifting over a slow pad, no drums), **Khruangbin** (melodic bass riff, reverb-soaked guitar, phrygian-dominant when you look sad) |
| `server/mrt_bridge.py` | Optional AI band: runs Google's Magenta RealTime 2 on your Mac, steered by your expression over a WebSocket |
| `js/colorfield.js` | Music demo visuals: a soft field of color that follows your expression, deliberately light so the GPU goes to the music |
| `js/painting.js`, `js/nature3d.js` | Painting demo: a natural world on three.js (Water, Sky, clouds, aurora, stars, mountains), drawn as an illustration: a Kuwahara filter flattens it, then flat tones, ink outlines and paper grain. Your expression moves the sun |

**It plays like an instrument.** Your face picks one of five states (neutral, smile, sad, angry, surprise), measured against your own neutral face, which it learns in the first 3 seconds (press `C` to relearn). The moment it changes, the music switches key and plays a signature gesture, the painting's light shifts (the sun rises when you smile, sinks to blue dusk when you look sad, and burns red when you look angry), and a caption says what happened. Add `#debug` to the URL to get `app.simulate("smile")` in the console for testing without a camera.

**What changes what**

| You do | The music | The visuals |
|---|---|---|
| Smile | Chords move from minor → dorian → major → lydian; the Rhodes opens up | Blue → violet → warm orange |
| Raise brows, open eyes, speak louder | Slightly faster (72–96 BPM), busier groove, shaker, more lead notes | Faster motion, more saturation, more turbulence (and more kaleidoscope mirrors) |
| Talk | Soft high Rhodes sparkles | The center grows and glows with your voice |
| (the music itself) | | Kicks thump, snaps and chords flash, lead notes ripple |

## The AI band (optional, Apple Silicon)

By default the music comes from a small synth band written in Web Audio. For a much richer sound, run
[Magenta RealTime 2](https://github.com/magenta/magenta-realtime), Google's open live-music model, on your Mac:

```bash
bash server/setup.sh
bash start.sh
```

`setup.sh` runs once: it installs magenta-rt and downloads the model (several GB). `start.sh` starts the AI band and the page together. The band rests (silent, GPU free) whenever the music demo isn't open.

The page connects automatically. Your expression shifts a blend of text prompts the model is following
(`smile` → "upbeat, joyful…", `sad` → "slow, sorrowful…", `angry` → "tense, dark…"), and the bridge shapes the tone instantly (muffled when sad, gritty when angry) so every change is heard right away. Edit `server/prompts.json` while it plays: changes are picked up live. Tune the model with `bash start.sh --temperature 1.25 --cfg 5` (the defaults; lower temperature = steadier, higher = wanders more; higher cfg = follows the prompt more closely).
`mrt2_base` needs an M4 Pro / M5 Pro or better for real time; use `./server/run.sh --model mrt2_small` on other Macs.

## What it gets wrong

- **It sees muscles, not feelings.** A polite smile and a real one look almost the same. It can tell you're smiling. It can't tell if you're happy.
- **Faces aren't universal.** Resting faces, cultural expression norms, glasses, beards, and lighting all shift the scores.
- **Loud doesn't mean excited.** Mic level depends on the room and the distance to the mic. The tool adapts to your background noise and loudest recent level, but it's still guessing.
- **Feedback loops.** If the speakers are loud and close to the mic, the music can count as "your voice." Echo cancellation helps. Headphones or a separate speaker help more.

Try your own mappings in `mood.js`. That's where most of the opinions live.

## License

MIT. Includes [three.js](https://threejs.org) (MIT) in `vendor/three/`. Magenta RealTime 2: code Apache 2.0, weights CC BY 4.0.
