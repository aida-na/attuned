"""
Bridge between the browser and Magenta RealTime 2 (Google's open live-music model).

The browser sends what it sees on your face ("smile", "frown", ...) over a WebSocket.
This script turns that into a blend of text prompts, feeds the blend to the model as a
style embedding, and plays the generated music straight to your speakers, 40ms at a time.

    browser ──ws://localhost:8765──▶ prompt blend ──▶ MRT2 (MLX, on your GPU) ──▶ speakers

Run:  ./server/run.sh          (after ./server/setup.sh once)
"""

import argparse
import asyncio
import json
import logging
import threading
import time
from collections import deque

import os
import sys

import numpy as np
from scipy.signal import lfilter
import sounddevice as sd
import websockets

try:  # orbax is only needed for training checkpoints; if it isn't installed, use the placeholder
    import orbax  # noqa: F401
except ImportError:
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "stubs"))

from magenta_rt import MagentaRT2StdMlxfn
from magenta_rt.config import MUSICCOCA

# force=True: magenta_rt's dependencies set up logging on import, which would otherwise hide every line below
logging.basicConfig(level=logging.INFO, format="%(asctime)s  %(message)s", datefmt="%H:%M:%S", force=True)
log = logging.getLogger("bridge")

# The prompts live in prompts.json next to this file. Edit and save it while the band plays:
# the bridge notices within a couple of seconds and re-embeds them in the background.
PROMPTS_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompts.json")


def load_prompts():
    with open(PROMPTS_PATH) as f:
        data = json.load(f)
    return data["styles"], data["moods"]


SAMPLE_RATE = 48_000
FRAMES_PER_CALL = 4          # 4 × 40ms = 160ms generated per step
TARGET_BUFFER_S = 0.6        # how much audio to keep queued (latency vs. safety)
BLEND_RATE = 0.35            # how fast the prompt blend moves toward the target, per step (the page's pace slider sets it)
RETOKENIZE_AT = 0.03         # only re-encode the blend when a weight moved at least this much

# The model takes a few seconds to change direction musically. These act instantly on its output,
# like a mixing desk, so every change of expression is audible right away.
#   cutoff: low-pass filter (Hz) · drive: saturation amount · gain: level
TONES = {
    "neutral":  {"cutoff": 16000.0, "drive": 1.0, "gain": 1.0},
    "smile":    {"cutoff": 18000.0, "drive": 1.0, "gain": 1.08},
    "sad":      {"cutoff": 1000.0,  "drive": 1.0, "gain": 0.7},   # muffled and quieter, as if through a wall
    "angry":    {"cutoff": 9000.0,  "drive": 4.0, "gain": 0.75},  # gritty and driven
    "surprise": {"cutoff": 18000.0, "drive": 1.0, "gain": 1.1},
}


class Band:
    def __init__(self, model: str, gain: float, temperature: float, top_k: int, cfg: float):
        log.info("Loading %s … (first time takes a minute)", model)
        log.info("settings: temperature %.2f · top_k %d · prompt strength (cfg) %.1f", temperature, top_k, cfg)
        self.mrt = MagentaRT2StdMlxfn(
            size=model,
            temperature=temperature,   # lower = steadier, more repetitive; higher = more adventurous
            top_k=top_k,
            cfg_scales={"musiccoca": cfg, "notes": 0.1, "drums": 1.0},  # musiccoca = how closely it follows the prompt
        )
        self.style_lock = threading.Lock()  # the style model isn't safe to call from two threads at once
        log.info("Embedding prompts …")
        self.style_emb, self.mood_emb = self._embed_all(*load_prompts())
        self.prompts_mtime = os.path.getmtime(PROMPTS_PATH)

        self.style = "eno"
        self.mood = "neutral"
        self.intensity = 0.0
        self.gain = gain
        self.muted = False
        self.paused = False  # the page's pause button: silent, GPU free
        self.blend_rate = BLEND_RATE
        self.listeners = 0  # music-demo pages connected; with none, the band rests (silent, GPU free)
        # current blend weight of the mood prompt, eased toward its target
        self.mood_weight = {k: 0.0 for k in self.mood_emb}
        self.style_weight = {k: (1.0 if k == self.style else 0.0) for k in self.style_emb}

        # Encoding a blend into style tokens runs a separate model on the CPU, so we cache the tokens
        # and only re-encode when the blend has actually moved.
        self.tokens = None
        self.tokens_for = None
        try:
            cfg = next(c for c in self.mrt.input_configs if c.key == MUSICCOCA.key)
            self.rvq_levels = cfg.rvq_truncation_level
        except Exception:
            self.rvq_levels = None

        # instant tone shaping per mood, applied to the generated audio (see _shape)
        self.tone = dict(TONES["neutral"])
        self.lp_state = np.zeros((1, 2), dtype=np.float32)
        self.low_state = np.zeros((1, 2), dtype=np.float32)  # softener: low-end split
        self.env_state = np.zeros(1, dtype=np.float32)       # softener: level follower

        # speed stats
        self.gen_time = 0.0
        self.gen_audio = 0.0
        self.underruns = 0
        self.last_report = time.time()

        self.buf: deque[np.ndarray] = deque()
        self.buffered = 0
        self.lock = threading.Lock()
        self.state = None
        self.running = True
        log.info("Ready.")

    def _embed_all(self, styles, moods):
        with self.style_lock:
            embed = lambda text: np.asarray(self.mrt.embed_style(text, use_mapper=True), dtype=np.float32)
            return {k: embed(v) for k, v in styles.items()}, {k: embed(v) for k, v in moods.items() if v}

    def watch_prompts(self):
        """Reload prompts.json whenever it changes, without interrupting the music."""
        while self.running:
            time.sleep(1.0)
            try:
                mtime = os.path.getmtime(PROMPTS_PATH)
                if mtime == self.prompts_mtime:
                    continue
                self.prompts_mtime = mtime
                styles, moods = self._embed_all(*load_prompts())
                self.style_emb, self.mood_emb = styles, moods
                self.style_weight = {k: self.style_weight.get(k, 1.0 if k == self.style else 0.0) for k in styles}
                self.mood_weight = {k: self.mood_weight.get(k, 0.0) for k in moods}
                self.tokens = None  # force a re-encode with the new prompts
                log.info("prompts.json reloaded")
            except Exception as e:  # a typo in the file shouldn't stop the band
                log.warning("couldn't reload prompts.json: %s", e)

    # ---------- the blend ----------
    def _targets(self):
        styles = {k: (1.0 if k == self.style else 0.0) for k in self.style_emb}
        strength = 0.85 + 0.55 * self.intensity  # about level with the style: the band stays itself but clearly turns
        moods = {k: (strength if k == self.mood else 0.0) for k in self.mood_emb}
        return styles, moods

    def _ease(self):
        ts, tm = self._targets()
        for k in self.style_weight:
            self.style_weight[k] += (ts[k] - self.style_weight[k]) * self.blend_rate
        for k in self.mood_weight:
            self.mood_weight[k] += (tm[k] - self.mood_weight[k]) * self.blend_rate

    def _conditioning(self):
        """Style tokens for the current blend, re-encoded only when the blend has moved."""
        self._ease()
        now = np.array(list(self.style_weight.values()) + list(self.mood_weight.values()))
        if self.tokens is not None and np.max(np.abs(now - self.tokens_for)) < RETOKENIZE_AT:
            return self.tokens
        emb = self._embedding()
        if self.rvq_levels is None:
            return emb  # fallback: let the library tokenize every call
        with self.style_lock:
            toks = self.mrt._style_model.tokenize(emb).tolist()
        toks = (toks + [-1] * self.rvq_levels)[: self.rvq_levels]
        self.tokens, self.tokens_for = toks, now
        return toks

    def _embedding(self) -> np.ndarray:
        parts = [(w, self.style_emb[k]) for k, w in self.style_weight.items() if w > 1e-3]
        parts += [(w, self.mood_emb[k]) for k, w in self.mood_weight.items() if w > 1e-3]
        total = sum(w for w, _ in parts)
        mix = sum(w * e for w, e in parts) / total
        # keep the mixed vector at the same length as a real prompt's embedding
        ref = np.mean([np.linalg.norm(e) for _, e in parts])
        return (mix / (np.linalg.norm(mix) + 1e-8) * ref).astype(np.float32)

    # ---------- generation thread ----------
    def generate_forever(self):
        while self.running:
            if self.listeners == 0 or self.paused:
                time.sleep(0.05)  # nobody's listening (e.g. the painting demo is on): leave the GPU alone
                continue
            if self.buffered < TARGET_BUFFER_S * SAMPLE_RATE:
                t0 = time.perf_counter()
                cond = self._conditioning()
                wav, self.state = self.mrt.generate(
                    conditioning={MUSICCOCA.key: cond}, frames=FRAMES_PER_CALL, state=self.state
                )
                chunk = self._shape(np.asarray(wav.samples, dtype=np.float32))
                self.gen_time += time.perf_counter() - t0
                self.gen_audio += len(chunk) / SAMPLE_RATE
                with self.lock:
                    self.buf.append(chunk)
                    self.buffered += len(chunk)
                self._report()
            else:
                time.sleep(0.004)

    def _shape(self, x: np.ndarray) -> np.ndarray:
        """Low-pass + saturation + level, easing toward the current mood's settings."""
        target = TONES.get(self.mood, TONES["neutral"])
        for k in self.tone:
            self.tone[k] += (target[k] - self.tone[k]) * 0.5  # ~0.3s to settle
        a = np.exp(-2 * np.pi * self.tone["cutoff"] / SAMPLE_RATE)  # one-pole low-pass
        y = np.empty_like(x)
        for ch in range(x.shape[1]):
            y[:, ch], zf = lfilter([1 - a], [1, -a], x[:, ch], zi=self.lp_state[:, ch])
            self.lp_state[:, ch] = zf
        d = self.tone["drive"]
        if d > 1.01:
            y = np.tanh(y * d) / np.tanh(d)
        y = self._soften(y)
        return (y * self.tone["gain"]).astype(np.float32)

    def _soften(self, y: np.ndarray) -> np.ndarray:
        """Keep the beat in the background: turn the low end (kick thump) down about 6 dB, then
        squash sharp peaks (drum hits) with a quick compressor so the music around them stays."""
        a = np.exp(-2 * np.pi * 160.0 / SAMPLE_RATE)
        low = np.empty_like(y)
        for ch in range(y.shape[1]):
            low[:, ch], zf = lfilter([1 - a], [1, -a], y[:, ch], zi=self.low_state[:, ch])
            self.low_state[:, ch] = zf
        y = y - 0.5 * low
        b = np.exp(-1.0 / (0.004 * SAMPLE_RATE))  # ~4 ms level follower
        env, self.env_state = lfilter([1 - b], [1, -b], np.abs(y).max(axis=1), zi=self.env_state)
        threshold, ratio = 0.12, 4.0
        gain = np.where(env > threshold, (threshold / np.maximum(env, 1e-6)) ** (1 - 1 / ratio), 1.0)
        return y * gain[:, None] * 1.4  # a little makeup gain for what the compressor took

    def _report(self):
        if time.time() - self.last_report < 5 or self.gen_time == 0:
            return
        speed = self.gen_audio / self.gen_time
        verdict = "smooth" if speed > 1.15 else "borderline" if speed > 1.0 else "TOO SLOW (gaps)"
        log.info("speed: %.2fx real time (%s) · dropouts in last 5s: %d", speed, verdict, self.underruns)
        self.gen_time = self.gen_audio = 0.0
        self.underruns = 0
        self.last_report = time.time()

    # ---------- audio callback ----------
    def callback(self, out, frames, _time, status):
        if status:
            log.warning("audio: %s", status)
        out.fill(0)
        filled = 0
        with self.lock:
            while filled < frames and self.buf:
                chunk = self.buf[0]
                n = min(len(chunk), frames - filled)
                out[filled:filled + n] = chunk[:n]
                filled += n
                if n == len(chunk):
                    self.buf.popleft()
                else:
                    self.buf[0] = chunk[n:]
                self.buffered -= n
        if filled < frames and self.running and self.listeners > 0 and not self.paused:
            self.underruns += 1
        g = 0.0 if (self.muted or self.paused or self.listeners == 0) else self.gain
        np.tanh(out * g, out=out)  # gentle limiter

    # ---------- messages from the browser ----------
    def handle(self, msg: dict):
        t = msg.get("type")
        if t == "mood":
            self.mood = msg.get("state") if msg.get("state") in self.mood_emb else "neutral"
            self.intensity = float(msg.get("intensity", 0.5))
        elif t == "style" and msg.get("style") in self.style_emb:
            self.style = msg["style"]
            log.info("style → %s", self.style)
        elif t == "pause":
            self.paused = bool(msg.get("paused"))
            log.info("paused" if self.paused else "playing")
        elif t == "pace":
            p = min(1.0, max(0.0, float(msg.get("value", 0.7))))
            self.blend_rate = 0.04 + 0.45 * p  # 0.355 at the default pace (0.7)
        elif t == "mute":
            self.muted = bool(msg.get("muted"))


async def serve(band: Band, port: int):
    async def on_client(ws):
        listening = False
        await ws.send(json.dumps({"type": "status", "ready": True, "model": "Magenta RealTime 2"}))
        try:
            async for raw in ws:
                try:
                    msg = json.loads(raw)
                except (ValueError, TypeError):
                    continue
                if not listening:  # the music demo sends messages; a quick status check doesn't
                    listening = True
                    band.listeners += 1
                    log.info("Music demo connected: the band is playing.")
                band.handle(msg)
        finally:
            if listening:
                band.listeners -= 1
                if band.listeners == 0:
                    log.info("Music demo closed: the band is resting.")

    async with websockets.serve(on_client, "localhost", port):
        log.info("Listening on ws://localhost:%d — open the page and press Begin.", port)
        await asyncio.Future()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="mrt2_base", help="mrt2_base (M4 Pro / M5 Pro and up) or mrt2_small")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--gain", type=float, default=1.0)
    ap.add_argument("--temperature", type=float, default=1.25, help="lower = steadier, higher = more adventurous")
    ap.add_argument("--topk", type=int, default=40)
    ap.add_argument("--cfg", type=float, default=5.0, help="how closely the music follows the prompt")
    ap.add_argument("--bench", action="store_true", help="measure generation speed, no audio")
    args = ap.parse_args()

    band = Band(args.model, args.gain, args.temperature, args.topk, args.cfg)
    if args.bench:
        for _ in range(3):  # warm up
            band.mrt.generate(conditioning={MUSICCOCA.key: band._conditioning()}, frames=FRAMES_PER_CALL, state=band.state)
        t0, audio = time.perf_counter(), 0.0
        while time.perf_counter() - t0 < 10:
            wav, band.state = band.mrt.generate(conditioning={MUSICCOCA.key: band._conditioning()}, frames=FRAMES_PER_CALL, state=band.state)
            audio += len(wav.samples) / SAMPLE_RATE
        speed = audio / (time.perf_counter() - t0)
        print(f"\n{args.model}: {speed:.2f}x real time → {'OK for live use' if speed > 1.15 else 'too slow for live use'}")
        return
    threading.Thread(target=band.generate_forever, daemon=True).start()
    threading.Thread(target=band.watch_prompts, daemon=True).start()
    with sd.OutputStream(samplerate=SAMPLE_RATE, channels=2, dtype="float32", callback=band.callback, blocksize=960):
        try:
            asyncio.run(serve(band, args.port))
        except KeyboardInterrupt:
            band.running = False


if __name__ == "__main__":
    main()
