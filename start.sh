#!/bin/bash
# One command to run the whole demo: the web page + the AI band (Magenta RealTime 2).
#   bash start.sh            → full-quality model (M4 Pro / M5 Pro and up)
#   bash start.sh --model mrt2_small   → lighter model for other Macs
# Ctrl+C stops everything.
cd "$(dirname "$0")"

if ! lsof -i :5173 >/dev/null 2>&1; then
  python3 -m http.server 5173 >/dev/null 2>&1 &
  WEB=$!
  trap 'kill $WEB 2>/dev/null' EXIT
fi

if [ ! -d server/.venv ]; then
  echo "The AI band isn't set up yet. Run once:  bash server/setup.sh"
  echo "Meanwhile the page is at http://localhost:5173 (built-in synth only)."
  open "http://localhost:5173"
  wait
  exit
fi

# make sure the music model is downloaded (several GB, only the first time)
MODEL="mrt2_base"
for arg in "$@"; do case "$prev" in --model) MODEL="$arg";; esac; prev="$arg"; done
if [ ! -f "$HOME/Documents/Magenta/magenta-rt-v2/models/$MODEL/$MODEL.mlxfn" ]; then
  echo "Downloading the music model ($MODEL). This takes a few minutes, only the first time…"
  source server/.venv/bin/activate
  mrt models init || mrt models init --source gcs
  mrt models download "$MODEL" || mrt models download "$MODEL" --source gcs
  deactivate
  if [ ! -f "$HOME/Documents/Magenta/magenta-rt-v2/models/$MODEL/$MODEL.mlxfn" ]; then
    echo "The model still isn't there. Copy the messages above and send them to Claude."
    exit 1
  fi
fi

# the model files were exported with MLX 0.31.1; newer MLX can't read them ("Invalid string size")
export PATH="$HOME/.local/bin:$PATH"
if ! server/.venv/bin/python -c "import mlx.core as mx, sys; sys.exit(0 if mx.__version__ == '0.31.1' else 1)" 2>/dev/null; then
  echo "Installing the MLX version the model needs (0.31.1)…"
  (cd server && source .venv/bin/activate && uv pip install "mlx==0.31.1")
fi

echo "Starting the AI band… the page opens in a moment."
( sleep 4; open "http://localhost:5173" ) &
bash server/run.sh "$@"
