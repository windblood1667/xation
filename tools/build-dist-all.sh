#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT_ROOT=${1:-$ROOT/dist}
CACHE="$ROOT/.cache/runtime"
NODE_VERSION=${XATION_NODE_VERSION:-26.14.0}

mkdir -p "$CACHE"

if [ ! -f "$CACHE/win/node.exe" ]; then
  mkdir -p "$CACHE/win"
  curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/win-x64/node.exe" -o "$CACHE/win/node.exe"
fi

if [ ! -x "$CACHE/linux/bin/node" ]; then
  mkdir -p "$CACHE/linux"
  curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.gz" -o "$CACHE/linux.tar.gz"
  tar -xzf "$CACHE/linux.tar.gz" -C "$CACHE/linux" --strip-components=1
fi

prepare() {
  out=$1
  rm -rf "$out"
  mkdir -p "$out/data/runtime" "$out/plugins"
  cp -R "$ROOT/plugins/." "$out/plugins/"
  cp -R "$ROOT/contracts" "$out/contracts"
  cp -R "$ROOT/sdk" "$out/sdk"
  cp -R "$ROOT/tui" "$out/tui"
  printf '0.0.1\n' > "$out/data/version"
}

# 本机发行版
OUT="$OUT_ROOT/xation"
prepare "$OUT"
"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$OUT/xation" .
cp "$(command -v node)" "$OUT/data/runtime/node"
chmod +x "$OUT/data/runtime/node"

if [ "$(uname -s)" = "Darwin" ] && command -v codesign >/dev/null 2>&1; then
  codesign --force --sign - "$OUT/xation"
fi

printf '已生成 %s\n' "$OUT"

# Windows
OUT="$OUT_ROOT/xation-win"
prepare "$OUT"
GOOS=windows GOARCH=amd64 "$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$OUT/xation.exe" .
cp "$CACHE/win/node.exe" "$OUT/data/runtime/node.exe"
printf '已生成 %s\n' "$OUT"

# Linux
OUT="$OUT_ROOT/xation-linux"
prepare "$OUT"
GOOS=linux GOARCH=amd64 "$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$OUT/xation" .
cp "$CACHE/linux/bin/node" "$OUT/data/runtime/node"
chmod +x "$OUT/data/runtime/node"
printf '已生成 %s\n' "$OUT"

printf '\n产物：\n'
file "$OUT_ROOT/xation/xation" "$OUT_ROOT/xation-win/xation.exe" "$OUT_ROOT/xation-linux/xation" |
  sed "s#$OUT_ROOT/##"
