#!/bin/bash
# Start the AI band. Leave this running, then open http://localhost:5173 and press Begin.
cd "$(dirname "$0")"
source .venv/bin/activate
# if orbax isn't installed (see overrides.txt), use the placeholder so imports still work
python -c "import orbax" 2>/dev/null || export PYTHONPATH="$PWD/stubs:$PYTHONPATH"
python mrt_bridge.py "$@"
