#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
DIST=${XATION_DIST_ROOT:-"$ROOT/dist"}
failures=0

check() {
  name=$1
  binary=$2
  runtime=$3
  dir="$DIST/$name"

  if [ ! -d "$dir" ]; then
    return 0
  fi

  for required in "$binary" "LICENSE" ".xation/runtime/$runtime" ".xation/version" ".xation/plugins"; do
    if [ ! -e "$dir/$required" ]; then
      printf '✗ %s 缺少 %s\n' "$name" "$required" >&2
      failures=$((failures + 1))
    fi
  done

  plugins=$(find "$dir/.xation/plugins" -maxdepth 1 -mindepth 1 -type d | wc -l | tr -d ' ')
  if [ "$plugins" -lt 5 ]; then
    printf '✗ %s 插件数量只有 %s\n' "$name" "$plugins" >&2
    failures=$((failures + 1))
  fi

  leaked=$(find "$dir/.xation/plugins" \( -name '*.ts' -o -name '*.map' -o -name 'test' -o -name 'tsconfig*.json' \) -print | head -5)
  if [ -n "$leaked" ]; then
    printf '✗ %s 插件目录混入源码或测试：%s\n' "$name" "$(echo "$leaked" | tr '\n' ' ')" >&2
    failures=$((failures + 1))
  fi

  printf '✓ %s 布局完整（%s 个插件）\n' "$name" "$plugins"
}

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) HOST_BINARY=xation.exe; HOST_RUNTIME=node.exe ;;
  *) HOST_BINARY=xation; HOST_RUNTIME=node ;;
esac

if [ -d "$DIST" ]; then
  for entry in "$DIST"/xation*; do
    [ -d "$entry" ] || continue
    name=$(basename "$entry")
    if [ "$name" = "archives" ]; then
      continue
    fi
    case "$name" in
      *win*) binary=xation.exe; runtime=node.exe ;;
      xation) binary=$HOST_BINARY; runtime=$HOST_RUNTIME ;;
      *) binary=xation; runtime=node ;;
    esac
    check "$name" "$binary" "$runtime"
  done
fi

if [ "$(uname -s)" = "Darwin" ] && command -v codesign >/dev/null 2>&1 && [ -f "$DIST/xation/xation" ]; then
  if codesign --verify "$DIST/xation/xation" >/dev/null 2>&1; then
    printf '✓ 本机发行版已签名（ad-hoc）\n'
  else
    printf '✗ 本机发行版签名无效\n' >&2
    failures=$((failures + 1))
  fi
fi

if [ "$failures" -ne 0 ]; then
  printf '发行目录检查失败：%s 处\n' "$failures" >&2
  exit 1
fi

printf '发行目录检查通过\n'
