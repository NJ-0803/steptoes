#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null; then echo "Node.js is needed. Install it from https://nodejs.org then double-click this again."; read -n1 -p "Press any key"; exit 1; fi
node server.js
