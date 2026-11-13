#!/bin/sh
# Builds the universal (Apple Silicon + Intel) helper binary into public/mac/,
# where Vercel serves it to the installer, and writes its SHA-256.
set -eu
cd "$(dirname "$0")/.."
mkdir -p public/mac
clang -O2 -Wall -Wno-deprecated-declarations \
  -arch arm64 -arch x86_64 -mmacosx-version-min=12.0 \
  -framework IOKit -framework CoreFoundation \
  -o public/mac/rally-ptz-helper helper/rally-ptz-helper.c helper/native/uvc_core.c
shasum -a 256 public/mac/rally-ptz-helper | awk '{print $1}' > public/mac/rally-ptz-helper.sha256
echo "Built public/mac/rally-ptz-helper ($(cat public/mac/rally-ptz-helper.sha256))"
