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

# 1b. 内核子模块里写一个领域词，递归纯度检查必须失败
rm -f "$TMP/kernel/main.go"
printf 'package wire\nfunc promptLeak() {}\n' > "$TMP/kernel/internal/wire/leak.go"
if "$ROOT/tools/go.sh" -C "$TMP/kernel" test -run TestKernelHasNoDomainWords . >/dev/null 2>&1; then
  printf '守卫失效：内核子模块里的领域词没有被抓住\n' >&2
  exit 1
fi
rm -f "$TMP/kernel/internal/wire/leak.go"
printf '注入子模块领域词：被抓住\n'

# 1c. 内核子模块膨胀超过分模块上限（550 行），体积检查必须失败
{
  printf 'package wire\n'
  i=0
  while [ "$i" -lt 560 ]; do
    printf 'var bloat%d = %d\n' "$i" "$i"
    i=$((i + 1))
  done
} > "$TMP/kernel/internal/wire/bloat.go"
if "$ROOT/tools/go.sh" -C "$TMP/kernel" test -run TestKernelStaysSmallEnough . >/dev/null 2>&1; then
  printf '守卫失效：内核子模块超限没有被抓住\n' >&2
  exit 1
fi
rm -f "$TMP/kernel/internal/wire/bloat.go"
printf '注入子模块超限：被抓住\n'

# 2a. 声明已废弃的 provides 字段，依赖图检查必须失败
mkdir -p "$TMP/bad-provides/plugins/a"
printf '{"name":"a","version":"1.0.0","main":"x.ts","provides":{"cap":"1.0.0"}}' > "$TMP/bad-provides/plugins/a/manifest.json"
if node "$ROOT/tools/lint-generic.ts" "$TMP/bad-provides" >/dev/null 2>&1; then
  printf '守卫失效：废弃的 provides 没有被抓住\n' >&2
  exit 1
fi
printf '注入废弃 provides：被抓住\n'

# 2b. 默认发行集缺少硬依赖，依赖图检查必须失败
mkdir -p "$TMP/bad-generic/plugins/a" "$TMP/bad-generic/plugins/b" "$TMP/bad-generic/tools"
printf '{"name":"a","version":"1.0.0","main":"x.ts","requires":{"b":"^1.0.0"}}' > "$TMP/bad-generic/plugins/a/manifest.json"
printf '{"name":"b","version":"1.0.0","main":"x.ts"}' > "$TMP/bad-generic/plugins/b/manifest.json"
printf '["a"]\n' > "$TMP/bad-generic/tools/default-plugins.json"
if node "$ROOT/tools/lint-generic.ts" "$TMP/bad-generic" >/dev/null 2>&1; then
  printf '守卫失效：默认发行集缺少硬依赖没有被抓住\n' >&2
  exit 1
fi
printf '注入缺失硬依赖：被抓住\n'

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

# 5-7. 通用化规则：未使用泛型、空成员、按插件名特判
run_rule() {
  name=$1
  expect=$2
  dir="$TMP/rule-$name"
  mkdir -p "$dir/plugins/model-echo" "$dir/sdk"
  printf '{"name":"model-echo","version":"1.0.0","main":"x.ts"}' > "$dir/plugins/model-echo/manifest.json"
  cat > "$dir/sdk/bad.ts"

  if OUTPUT=$(node "$ROOT/tools/lint-generic.ts" "$dir" 2>&1); then
    printf '守卫失效：%s 没有被抓住\n' "$name" >&2
    exit 1
  fi

  printf '%s' "$OUTPUT" | grep -q "$expect" || {
    printf '守卫抓错了（%s）：%s\n' "$name" "$OUTPUT" >&2
    exit 1
  }
  printf '注入 %s：被抓住\n' "$name"
}

run_rule unused '泛型' <<'TS'
function wrap<T>(value: number) { return value }
TS

run_rule branch '特判' <<'TS'
function pick(runtime: string) { if (runtime === 'model-echo') { return 1 } return 0 }
TS

run_rule empty '空成员' <<'TS'
function todo(): never { throw new Error('unsupported') }
TS

# 8. 声明了配置项却没有任何取值覆盖，配置规则必须失败
mkdir -p "$TMP/rule-config/plugins/x"
printf '{"name":"x","version":"1.0.0","main":"x.ts","config":{"theme":"dark"}}' > "$TMP/rule-config/plugins/x/manifest.json"
if node "$ROOT/tools/lint-generic.ts" "$TMP/rule-config" >/dev/null 2>&1; then
  printf '守卫失效：未覆盖的配置项没有被抓住\n' >&2
  exit 1
fi
printf '注入未覆盖配置项：被抓住\n'

# 9. 两种取值都覆盖时，配置规则必须通过
mkdir -p "$TMP/rule-config-ok/plugins/x/test"
printf '{"name":"x","version":"1.0.0","main":"x.ts","config":{"theme":"dark"}}' > "$TMP/rule-config-ok/plugins/x/manifest.json"
printf 'test("config.theme.dark", () => {})\ntest("config.theme.light", () => {})\n' > "$TMP/rule-config-ok/plugins/x/test/a.test.ts"
if ! node "$ROOT/tools/lint-generic.ts" "$TMP/rule-config-ok" >/dev/null 2>&1; then
  printf '守卫误伤：两种取值都覆盖了却报错\n' >&2
  exit 1
fi
printf '两种取值覆盖：放行\n'

# 10. 仓库根目录出现公共契约，契约归属检查必须失败
mkdir -p "$TMP/bad-public-contract/contracts/chat-model"
printf 'export const leaked = true\n' > "$TMP/bad-public-contract/contracts/chat-model/types.ts"
if OUTPUT=$(node "$ROOT/tools/lint-generic.ts" "$TMP/bad-public-contract" 2>&1); then
  printf '守卫失效：仓库级公共契约没有被抓住\n' >&2
  exit 1
fi
printf '%s' "$OUTPUT" | grep -q '公共契约' || {
  printf '守卫抓错了（公共契约）：%s\n' "$OUTPUT" >&2
  exit 1
}
printf '注入仓库级公共契约：被抓住\n'

# 11. 同名契约副本内容不同，契约归属检查必须失败
mkdir -p "$TMP/bad-contract-copy/plugins/a/contracts/chat-model"
mkdir -p "$TMP/bad-contract-copy/plugins/b/contracts/chat-model"
printf '{"name":"a","version":"1.0.0","main":"x.ts"}' > "$TMP/bad-contract-copy/plugins/a/manifest.json"
printf '{"name":"b","version":"1.0.0","main":"x.ts"}' > "$TMP/bad-contract-copy/plugins/b/manifest.json"
printf 'export const version = 1\n' > "$TMP/bad-contract-copy/plugins/a/contracts/chat-model/types.ts"
printf 'export const version = 2\n' > "$TMP/bad-contract-copy/plugins/b/contracts/chat-model/types.ts"
if OUTPUT=$(node "$ROOT/tools/lint-generic.ts" "$TMP/bad-contract-copy" 2>&1); then
  printf '守卫失效：同名契约副本不一致没有被抓住\n' >&2
  exit 1
fi
printf '%s' "$OUTPUT" | grep -q '同名契约 chat-model.*不一致' || {
  printf '守卫抓错了（契约副本）：%s\n' "$OUTPUT" >&2
  exit 1
}
printf '注入同名契约副本不一致：被抓住\n'
