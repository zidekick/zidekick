#!/bin/bash
# Copy only reviewed runtime inputs, including when building from a source archive.
set -euo pipefail
cd "$(dirname "$0")/../.."
dest="$1"
while IFS= read -r file; do
  [[ "$file" != /* && "$file" != *..* && -f "$file" ]] || exit 1
  entry="$file"
  while [[ "$entry" != "." ]]; do
    [[ ! -L "$entry" ]] || { echo "Refusing symlink: $entry" >&2; exit 1; }
    entry="$(dirname "$entry")"
  done
  mkdir -p "$dest/$(dirname "$file")"
  cp -X "$file" "$dest/$file"
done < packaging/macos/runtime-files.txt
