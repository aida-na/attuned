#!/bin/bash
# One-time setup for the AI band (Magenta RealTime 2). Apple Silicon Macs only.
set -e
cd "$(dirname "$0")"

if ! command -v uv >/dev/null; then
  echo "Installing uv (Python package manager)…"
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi

rm -rf .venv
uv venv --python 3.12 .venv
source .venv/bin/activate
# Only install package versions published 2+ weeks ago. Some company registries hold back brand-new
# releases until they're vetted; this stays inside that policy (and makes installs reproducible).
CUTOFF=$(date -v-14d +%Y-%m-%d 2>/dev/null || date -d '14 days ago' +%Y-%m-%d)
# mlx must be 0.31.1: the model files were exported with it
PKGS=("magenta-rt[mlx]" "mlx==0.31.1" sounddevice websockets)
if ! uv pip install --exclude-newer "$CUTOFF" "${PKGS[@]}"; then
  echo
  echo "Some packages were refused by this machine's package registry."
  echo "Retrying without the training-only libraries live playback doesn't need…"
  uv pip install --exclude-newer "$CUTOFF" --override overrides.txt "${PKGS[@]}"
fi

echo "Downloading the style model and audio codec…"
mrt models init || mrt models init --source gcs
echo "Downloading the music model (mrt2_base, a few GB)…"
MODEL="${1:-mrt2_base}"
case "$MODEL" in mrt2_*) ;; *) MODEL="mrt2_base";; esac   # ignore stray arguments
mrt models download "$MODEL" || mrt models download "$MODEL" --source gcs

echo
echo "Done. Start everything with:  bash start.sh"
