#!/usr/bin/env bash
# 把 PR/MR 标题改写成以 v<NEW_VERSION> 开头。
#
# 用法:  bin/parax-pr-title-rewrite.sh <NEW_VERSION> <CURRENT_TITLE>
# 输出:  改写后的标题(stdout)。
#
# 规则:PR 标题必须以 v<NEW_VERSION> 开头。三种情况:
#   1. 已经以 "v<NEW_VERSION> " 开头 -> 不变。
#   2. 以别的 "v<数字和点> " 前缀开头 -> 替换前缀。
#   3. 没有版本前缀 -> 前置 "v<NEW_VERSION> "。
#
# 版本前缀正则匹配两段以上点分数字(覆盖 v1.2 / v1.2.3 / v1.2.3.4),
# 3 段 4 段仓库都通用,但不会误剥 "version 5" 这类普通词。

set -euo pipefail

if [ $# -lt 2 ]; then
  echo "usage: $0 <NEW_VERSION> <CURRENT_TITLE>" >&2
  exit 2
fi

NEW_VERSION="$1"
TITLE="$2"

# 先拒掉畸形 NEW_VERSION:真实值是点分数字;带 shell 元字符或空白的是调用方 bug。
if ! printf '%s' "$NEW_VERSION" | grep -qE '^[0-9]+(\.[0-9]+)*$'; then
  echo "error: NEW_VERSION must be dot-separated digits, got: $NEW_VERSION" >&2
  exit 2
fi

# 字面前缀匹配(case 走 bash 的 glob,但 NEW_VERSION 已过正则校验、无 glob 元字符,安全)。
case "$TITLE" in
  "v$NEW_VERSION "*)
    printf '%s\n' "$TITLE"
    exit 0
    ;;
esac

REST=$(printf '%s' "$TITLE" | sed -E 's/^v[0-9]+(\.[0-9]+)+ //')
printf 'v%s %s\n' "$NEW_VERSION" "$REST"
