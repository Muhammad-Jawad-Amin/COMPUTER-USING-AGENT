#!/bin/bash
set -e

./start_all.sh
./novnc_startup.sh

echo "✨ Computer Use Agent is ready!"
echo "➡️  Open http://localhost:8000 in your browser to begin"

exec uvicorn backend.main:app --host 0.0.0.0 --port 8000 --workers 1
