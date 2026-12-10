#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-$ROOT/dist/xation}
mkdir -p "$(dirname "$OUT")"
OUT="$(cd "$(dirname "$OUT")" && pwd)/$(basename "$OUT")"

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) WINDOWS=1 ;;
  *) WINDOWS=0 ;;
esac

BINARY=xation
RUNTIME=node
if [ "$WINDOWS" = 1 ]; then
  BINARY=xation.exe
  RUNTIME=node.exe
fi

rm -rf "$OUT"
mkdir -p "$OUT/.xation/runtime"

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$OUT/$BINARY" ./cmd/xation

NODE=$(command -v node || true)
if [ -z "$NODE" ]; then
  echo "找不到 node。下一步：安装 Node 24 以上" >&2
  exit 1
fi

cp "$NODE" "$OUT/.xation/runtime/$RUNTIME"
chmod +x "$OUT/.xation/runtime/$RUNTIME" 2>/dev/null || true

node "$ROOT/tools/bundle-dist.mjs" "$OUT/.xation" "$ROOT"
printf '0.0.1\n' > "$OUT/.xation/version"

if [ "$(uname -s)" = "Darwin" ] && command -v codesign >/dev/null 2>&1; then
  codesign --force --sign - "$OUT/$BINARY"
fi

printf '已生成 %s\n' "$OUT"
du -sh "$OUT" | awk '{print "体积：" $1}'
