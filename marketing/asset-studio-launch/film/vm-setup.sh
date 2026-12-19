#!/bin/bash
# Runs on the temporary GCP render VM (Ubuntu 24.04). Installs Node 22,
# Playwright Chromium with its system libraries, and the film's packages.
set -e
cd ~
if ! command -v node >/dev/null; then
  curl -fsSL https://nodejs.org/dist/v22.12.0/node-v22.12.0-linux-x64.tar.xz | sudo tar -xJ -C /usr/local --strip-components=1
fi
mkdir -p film && cd film
[ -f package.json ] || npm init -y >/dev/null
npm i --no-save playwright@1.49.1 ffmpeg-static@5.2.0 >/dev/null 2>&1
sudo npx playwright install-deps chromium >/dev/null 2>&1
npx playwright install chromium >/dev/null 2>&1
node node_modules/ffmpeg-static/install.js >/dev/null 2>&1 || true
sudo apt-get install -y -q fonts-noto-core >/dev/null 2>&1 || true
echo VM-READY
