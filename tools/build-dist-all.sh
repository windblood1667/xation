#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT_ROOT=${1:-$ROOT/dist}
CACHE="$ROOT/.cache/runtime"
NODE_VERSION=${XATION_NODE_VERSION:-26.14.0}
VERSION=${XATION_VERSION:-0.1.0}
TARGETS=${XATION_TARGETS:-"linux-x64 windows-x64 darwin-arm64 darwin-x64"}
PRESETS=${XATION_PRESETS:-standard}
ARCHIVE=${XATION_ARCHIVE:-0}
PLUGINS_PACK=${XATION_PLUGINS_PACK:-1}

if [ "$PRESETS" = "all" ]; then
  PRESETS="standard anthropic full echo"
fi

mkdir -p "$CACHE" "$OUT_ROOT"

ensure_runtime() {
  target=$1
  case "$target" in
    linux-x64)
      if [ ! -f "$CACHE/linux-x64/bin/node" ]; then
        mkdir -p "$CACHE/linux-x64"
        curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.gz" -o "$CACHE/linux-x64.tar.gz"
        tar -xzf "$CACHE/linux-x64.tar.gz" -C "$CACHE/linux-x64" --strip-components=1
        rm -f "$CACHE/linux-x64.tar.gz"
      fi
      ;;
    windows-x64)
      if [ ! -f "$CACHE/windows-x64/node.exe" ]; then
        mkdir -p "$CACHE/windows-x64"
        curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/win-x64/node.exe" -o "$CACHE/windows-x64/node.exe"
      fi
      ;;
    darwin-arm64)
      if [ ! -f "$CACHE/darwin-arm64/bin/node" ]; then
        mkdir -p "$CACHE/darwin-arm64"
        curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-darwin-arm64.tar.gz" -o "$CACHE/darwin-arm64.tar.gz"
        tar -xzf "$CACHE/darwin-arm64.tar.gz" -C "$CACHE/darwin-arm64" --strip-components=1
        rm -f "$CACHE/darwin-arm64.tar.gz"
      fi
      ;;
    darwin-x64)
      if [ ! -f "$CACHE/darwin-x64/bin/node" ]; then
        mkdir -p "$CACHE/darwin-x64"
        curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-darwin-x64.tar.gz" -o "$CACHE/darwin-x64.tar.gz"
        tar -xzf "$CACHE/darwin-x64.tar.gz" -C "$CACHE/darwin-x64" --strip-components=1
        rm -f "$CACHE/darwin-x64.tar.gz"
      fi
      ;;
    *)
      printf '未知目标平台：%s。下一步：使用 linux-x64、windows-x64、darwin-arm64 或 darwin-x64\n' "$target" >&2
      exit 2
      ;;
  esac
}

make_zip() {
  src_parent=$1
  src_name=$2
  dest_zip=$3
  rm -f "$dest_zip"
  if command -v zip >/dev/null 2>&1; then
    (cd "$src_parent" && zip -rq "$dest_zip" "$src_name")
  elif command -v powershell.exe >/dev/null 2>&1; then
    ps_src="$src_parent/$src_name"
    ps_dest="$dest_zip"
    if command -v cygpath >/dev/null 2>&1; then
      ps_src=$(cygpath -w "$ps_src")
      ps_dest=$(cygpath -w "$ps_dest")
    fi
    powershell.exe -NoProfile -Command "Compress-Archive -Path '$ps_src' -DestinationPath '$ps_dest' -Force"
  else
    python3 -c 'import os,sys,zipfile
parent,name,dest=sys.argv[1],sys.argv[2],sys.argv[3]
with zipfile.ZipFile(dest,"w",zipfile.ZIP_DEFLATED) as z:
  base=os.path.join(parent,name)
  for r,ds,fs in os.walk(base):
    for f in fs:
      p=os.path.join(r,f)
      z.write(p,os.path.relpath(p,parent))' "$src_parent" "$src_name" "$dest_zip"
  fi
}

archive_dir() {
  out=$1
  target=$2
  preset=$3
  archive_root="$OUT_ROOT/archives"
  mkdir -p "$archive_root"
  stage=$(mktemp -d -t xation-archive.XXXXXX)
  cp -R "$out" "$stage/xation"

  if [ "$preset" = "standard" ]; then
    base="xation-v${VERSION}-${target}"
  else
    base="xation-${preset}-v${VERSION}-${target}"
  fi

  case "$target" in
    windows-*)
      make_zip "$stage" xation "$archive_root/${base}.zip"
      printf '已打包 %s\n' "$archive_root/${base}.zip"
      ;;
    *)
      tar -C "$stage" -czf "$archive_root/${base}.tar.gz" xation
      printf '已打包 %s\n' "$archive_root/${base}.tar.gz"
      ;;
  esac
  rm -rf "$stage"
}

write_checksums() {
  archive_root="$OUT_ROOT/archives"
  [ -d "$archive_root" ] || return 0
  if command -v sha256sum >/dev/null 2>&1; then
    (cd "$archive_root" && rm -f SHA256SUMS.txt && sha256sum * > SHA256SUMS.txt)
  elif command -v shasum >/dev/null 2>&1; then
    (cd "$archive_root" && rm -f SHA256SUMS.txt && shasum -a 256 * > SHA256SUMS.txt)
  fi
}

for target in $TARGETS; do
  ensure_runtime "$target"

  case "$target" in
    linux-x64)
      goos=linux; goarch=amd64; binary=xation; runtime_src="$CACHE/linux-x64/bin/node"; runtime_dst=node
      ;;
    windows-x64)
      goos=windows; goarch=amd64; binary=xation.exe; runtime_src="$CACHE/windows-x64/node.exe"; runtime_dst=node.exe
      ;;
    darwin-arm64)
      goos=darwin; goarch=arm64; binary=xation; runtime_src="$CACHE/darwin-arm64/bin/node"; runtime_dst=node
      ;;
    darwin-x64)
      goos=darwin; goarch=amd64; binary=xation; runtime_src="$CACHE/darwin-x64/bin/node"; runtime_dst=node
      ;;
  esac

  kernel_tmp=$(mktemp -t xation-kernel.XXXXXX)
  CGO_ENABLED=0 GOOS="$goos" GOARCH="$goarch" "$ROOT/tools/go.sh" -C "$ROOT/kernel" build -o "$kernel_tmp" ./cmd/xation

  for preset in $PRESETS; do
    if [ "$preset" = "standard" ]; then
      out="$OUT_ROOT/xation-${target}"
    else
      out="$OUT_ROOT/xation-${preset}-${target}"
    fi
    rm -rf "$out"
    mkdir -p "$out/.xation/runtime" "$out/.xation/plugins"
    cp "$kernel_tmp" "$out/$binary"
    if [ "$goos" != "windows" ]; then
      chmod +x "$out/$binary"
    fi
    cp "$runtime_src" "$out/.xation/runtime/$runtime_dst"
    if [ "$goos" != "windows" ]; then
      chmod +x "$out/.xation/runtime/$runtime_dst"
    fi
    node "$ROOT/tools/bundle-dist.mjs" "$out/.xation" "$ROOT" "$preset"
    printf '%s\n' "$VERSION" > "$out/.xation/version"
    cp "$ROOT/LICENSE" "$out/LICENSE"

    if [ "$goos" = "darwin" ] && [ "$(uname -s)" = "Darwin" ] && command -v codesign >/dev/null 2>&1; then
      codesign --force --sign - "$out/$binary"
    fi

    printf '已生成 %s（预设：%s，平台：%s）\n' "$out" "$preset" "$target"
    if [ "$ARCHIVE" = "1" ]; then
      archive_dir "$out" "$target" "$preset"
    fi
  done

  rm -f "$kernel_tmp"
done

if [ "$ARCHIVE" = "1" ] && [ "$PLUGINS_PACK" = "1" ]; then
  pack_stage=$(mktemp -d -t xation-plugins-pack.XXXXXX)
  node "$ROOT/tools/bundle-dist.mjs" --plugins-pack "$pack_stage/xation-plugins" "$ROOT"
  make_zip "$pack_stage" xation-plugins "$OUT_ROOT/archives/xation-plugins-v${VERSION}.zip"
  rm -rf "$pack_stage"
  printf '已打包 %s\n' "$OUT_ROOT/archives/xation-plugins-v${VERSION}.zip"
  write_checksums
  printf '已生成 %s\n' "$OUT_ROOT/archives/SHA256SUMS.txt"
fi
