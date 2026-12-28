#!/usr/bin/env bash
# 扫个人数据，publish.sh 和 tools/hooks/pre-push 共用这一份（item 118）。
# 用法：bash tools/scan_private.sh [提交...]（默认 HEAD）。命中或缺名单就退出 1；命中只报「提交:文件:行号」，不回显原文。
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
[ $# -gt 0 ] || set -- HEAD
for r in "$@"; do git rev-parse -q --verify "$r^{commit}" >/dev/null || { echo "认不出提交 $r"; exit 1; }; done
tmpd=$(mktemp -d); trap 'rm -rf "$tmpd"' EXIT
# 守门：个人数据、交接文档、带真数据的小样又进了 git 就不推
names="$tmpd/names"; bad_out="$tmpd/bad"; err="$tmpd/err"
: > "$names"
for r in "$@"; do
  if ! git ls-tree -r --name-only "$r" >> "$names" 2>"$err"; then
    echo "列文件出错（git ls-tree $r）：" >&2
    cat "$err" >&2
    exit 1
  fi
done
rc=0
grep -E '^(data/|docs/handoff/|docs/mockups/|\.impeccable/mockups/|docs/superpowers/specs/assets/)|\.(db|sqlite|ics|jsonl)$' "$names" > "$bad_out" 2>"$err" || rc=$?
if [ "$rc" -ne 0 ] && [ "$rc" -ne 1 ]; then
  echo "检查文件路径出错（grep 退出 $rc）：" >&2
  cat "$err" >&2
  exit "$rc"
fi
if [ "$rc" -eq 0 ] && [ -s "$bad_out" ]; then echo "这些不该推，先从 git 里拿掉："; sort -u "$bad_out"; exit 1; fi
# 守门 2（12-02 仓库公开后加）：内容里不能有个人信息。名单在 data/publish-blocklist.txt（只在本机，不进 git），
# 一行一个原文（身高体重、常去地点、同学姓名、电话邮箱等），# 开头是注释；另外拦 Windows 用户目录路径
block=data/publish-blocklist.txt
[ -s "$block" ] || { echo "缺个人信息名单 $block，补上再推"; exit 1; }
pat="$tmpd/pat"; hits_file="$tmpd/hits"; out="$tmpd/out"
tr -d '\r' < "$block" | grep -v -e '^[[:space:]]*$' -e '^#' > "$pat"  # 空行会匹配所有内容，必须去掉；CRLF 的 \r 不去就一个都匹配不上
: > "$hits_file"
run_grep() {
  local label="$1"; shift
  local grc=0
  git grep "$@" > "$out" 2>"$err" || grc=$?
  if [ "$grc" -ne 0 ] && [ "$grc" -ne 1 ]; then
    echo "扫描${label}出错（git grep 退出 $grc）：" >&2
    cat "$err" >&2
    exit "$grc"
  fi
  if [ "$grc" -eq 0 ]; then
    cut -d: -f1-3 "$out" >> "$hits_file"
  fi
}
run_grep "个人信息名单" -n -I -i -w -F -f "$pat" "$@" --
run_grep "Windows 用户目录路径" -n -I -E 'C:[\\/]+Users[\\/]+[A-Za-z0-9_.-]+' "$@" --
run_grep "体重变化写法" -n -I -E '(^|[^0-9.])([4-9][0-9]|1[0-4][0-9]) ?(→|->) ?([4-9][0-9]|1[0-4][0-9]) ?kg' "$@" --  # 12-11 加：「起点→目标 kg」这种写法名单拦不住
if [ -s "$hits_file" ]; then echo "这些地方有个人信息，换成示例值再推（只列位置）："; sort -u "$hits_file"; exit 1; fi
