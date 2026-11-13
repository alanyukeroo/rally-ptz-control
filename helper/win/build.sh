#!/bin/sh
# Cross-compiles the Windows helper (x64) into public/win/ with its SHA-256.
# Needs mingw-w64 (macOS: brew install mingw-w64).
set -eu
cd "$(dirname "$0")/../.."
mkdir -p public/win
x86_64-w64-mingw32-g++ -O2 -std=c++17 -Wall -static -static-libgcc -static-libstdc++ -mwindows \
  -o public/win/rally-ptz-helper.exe helper/win/rally-ptz-helper-win.cpp \
  -lmfplat -lmf -lmfuuid -lole32 -lws2_32 -luuid
x86_64-w64-mingw32-strip public/win/rally-ptz-helper.exe
shasum -a 256 public/win/rally-ptz-helper.exe | awk '{print toupper($1)}' > public/win/rally-ptz-helper.exe.sha256
echo "Built public/win/rally-ptz-helper.exe ($(cat public/win/rally-ptz-helper.exe.sha256))"
