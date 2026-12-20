#!/bin/bash
# Bridge for ATEM launcher for macOS — double-click it in Finder.
# Starts the newest bridge next to this file and opens Workbench in Safari.
cd "$(dirname "$0")" || exit 1
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed."
  echo "Install the LTS version from https://nodejs.org and double-click this file again."
  read -r -p "Press Enter to close this window. " _
  exit 1
fi

node start-bridge.js "$@"
code=$?
if [ "$code" -ne 0 ]; then
  read -r -p "Press Enter to close this window. " _
fi
exit "$code"
