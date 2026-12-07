#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-$ROOT/dist/xation}

rm -rf "$OUT"
mkdir -p "$OUT/data/runtime" "$OUT/plugins"

"$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$OUT/xation" .

NODE=$(command -v node || true)
if [ -z "$NODE" ]; then
  echo "找不到 node。下一步：安装 Node 24 以上，或把运行时放到 data/runtime/node" >&2
  exit 1
fi

cp "$NODE" "$OUT/data/runtime/node"
chmod +x "$OUT/data/runtime/node"

cp -R "$ROOT/plugins/." "$OUT/plugins/"
cp -R "$ROOT/contracts" "$OUT/contracts"
cp -R "$ROOT/sdk" "$OUT/sdk"
cp -R "$ROOT/tui" "$OUT/tui"
printf '0.0.1\n' > "$OUT/data/version"

printf '已生成 %s\n' "$OUT"
du -sh "$OUT" | awk '{print "体积：" $1}'
