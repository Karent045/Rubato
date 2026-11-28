#!/usr/bin/env bash
# Builds dist/Rubato-Setup.exe on Linux (no Wine needed): Electron app → zip → Go one-file installer.
set -euo pipefail
cd "$(dirname "$0")"
npm install --no-audit --no-fund
npx electron-builder --win dir --x64            # dist/win-unpacked (icon & version set by set-icon.js)
node -p "require('./package.json').version" > installer/version.txt
rm -f installer/app.zip && (cd dist/win-unpacked && zip -qr -6 ../../installer/app.zip .)
(cd uninstaller && GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-H=windowsgui -s -w" -o ../installer/uninstall.exe .)
node set-icon-exe.mjs installer/uninstall.exe "Удаление Rubato"
(cd installer && GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-H=windowsgui -s -w" -o ../dist/Rubato-Setup.exe .)
node set-icon-exe.mjs dist/Rubato-Setup.exe "Установка Rubato"
ls -la dist/Rubato-Setup.exe
