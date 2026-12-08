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
mkdir -p "$OUT/data/runtime" "$OUT/plugins"

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$OUT/$BINARY" .

NODE=$(command -v node || true)
if [ -z "$NODE" ]; then
  echo "找不到 node。下一步：安装 Node 24 以上，或把运行时放到 data/runtime/$RUNTIME" >&2
  exit 1
fi

cp "$NODE" "$OUT/data/runtime/$RUNTIME"
chmod +x "$OUT/data/runtime/$RUNTIME" 2>/dev/null || true

cp -R "$ROOT/plugins/." "$OUT/plugins/"
rm -rf "$OUT/plugins/model-echo"
cp -R "$ROOT/plugins-official/model-openai" "$OUT/plugins/model-openai"
cp -R "$ROOT/contracts" "$OUT/contracts"
cp -R "$ROOT/sdk" "$OUT/sdk"
cp -R "$ROOT/tui" "$OUT/tui"
printf '0.0.1\n' > "$OUT/data/version"

if [ "$(uname -s)" = "Darwin" ] && command -v codesign >/dev/null 2>&1; then
  codesign --force --sign - "$OUT/$BINARY"
fi

printf '已生成 %s\n' "$OUT"
du -sh "$OUT" | awk '{print "体积：" $1}'
