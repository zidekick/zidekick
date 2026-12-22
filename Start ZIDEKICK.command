#!/bin/zsh
set -e
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then
  echo 'Node.js 22 or later is required.'
  read -r '?Press Enter to close.'
  exit 1
fi
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  echo 'Node.js 22 or later is required.'
  read -r '?Press Enter to close.'
  exit 1
fi
DATA="$HOME/Library/Application Support/ZIDEKICK"
umask 077
echo 'Starting ZIDEKICK. Press Control-C to stop.'
exec node src/server.mjs --daten "$DATA" --port 8787 --mac-open
