#!/bin/sh
set -e

ROOT=$(cd "$(dirname "$0")/.." && pwd)
TMP=$(mktemp -d -t xation-meta.XXXXXX)
trap 'rm -rf "$TMP"' EXIT

# 1. 内核里写一个领域词，纯度检查必须失败
cp -R "$ROOT/kernel" "$TMP/kernel"
printf '\nfunc promptHelper() {}\n' >> "$TMP/kernel/main.go"
if "$ROOT/tools/go.sh" -C "$TMP/kernel" test -run TestKernelHasNoDomainWords ./... >/dev/null 2>&1; then
  printf '守卫失效：内核里的领域词没有被抓住\n' >&2
  exit 1
fi
printf '注入领域词：被抓住\n'

# 2. 重复提供能力，能力图检查必须失败
mkdir -p "$TMP/bad-generic/plugins/a" "$TMP/bad-generic/plugins/b"
printf '{"name":"a","version":"1.0.0","main":"x.ts","provides":{"cap":"1.0.0"}}' > "$TMP/bad-generic/plugins/a/manifest.json"
printf '{"name":"b","version":"1.0.0","main":"x.ts","provides":{"cap":"1.0.0"}}' > "$TMP/bad-generic/plugins/b/manifest.json"
if node "$ROOT/tools/lint-generic.ts" "$TMP/bad-generic" >/dev/null 2>&1; then
  printf '守卫失效：重复提供能力没有被抓住\n' >&2
  exit 1
fi
printf '注入重复能力：被抓住\n'

# 3. 终端插件里塞一个模式名，策略归属检查必须失败
mkdir -p "$TMP/bad-policy/plugins/channel-terminal"
printf 'const leaked = "acceptEdits"\n' > "$TMP/bad-policy/plugins/channel-terminal/index.ts"
if node "$ROOT/tools/check-policy.ts" "$TMP/bad-policy/plugins/channel-terminal/index.ts" >/dev/null 2>&1; then
  printf '守卫失效：终端里的模式名没有被抓住\n' >&2
  exit 1
fi
printf '注入模式名：被抓住\n'

# 4. 写一个 any，代码规则检查必须失败
mkdir -p "$TMP/bad-code/sdk"
printf 'const value: any = 1\n' > "$TMP/bad-code/sdk/bad.ts"
if node "$ROOT/tools/lint-code.ts" "$TMP/bad-code" >/dev/null 2>&1; then
  printf '守卫失效：any 没有被抓住\n' >&2
  exit 1
fi
printf '注入 any：被抓住\n'
