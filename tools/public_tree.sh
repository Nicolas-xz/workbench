#!/usr/bin/env bash
# 公开版 = 一个提交去掉它自己的 tools/publish-exclude.txt 里列的文件。publish.sh 推它，pre-push 钩子用 --check 认出没过滤的提交。
# 用法：bash tools/public_tree.sh <提交>            打印过滤后的树的哈希（用临时 index，不碰工作区和暂存区）
#       bash tools/public_tree.sh --check <提交...>  还有不该公开的文件，或文字里出现词表里的词，就列出来、退出 1
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
export GIT_LITERAL_PATHSPECS=1
list_of() { git show "$1:tools/publish-exclude.txt" 2>/dev/null | tr -d '\r' | grep -v -e '^[[:space:]]*$' -e '^#'; }

if [ "${1:-}" = --check ]; then
  shift
  [ $# -gt 0 ] || exit 0
  # 过滤时清单和词表自己也去掉了，所以树里还有就是没过滤，不管当前提交有没有清单
  list="tools/publish-exclude.txt
tools/publish-words.txt
$(list_of HEAD || true)"
  IFS=$'\n'; set -f
  bad=$(for c in "$@"; do
    git -c core.quotePath=false ls-tree -r --name-only "$c" | grep -iE '(^|/)quant[^/]*$' || true
    git -c core.quotePath=false ls-tree -r --name-only "$c" -- $list
  done | sort -u)
  [ -z "$bad" ] || { echo "这些只在本机用，不能公开（用 tools/publish.sh 推，它会去掉）："; echo "$bad"; exit 1; }
  if git cat-file -e "HEAD:tools/publish-words.txt" 2>/dev/null; then
    tmpw=$(mktemp -d); trap 'rm -rf "$tmpw"' EXIT
    raw="$tmpw/raw"; clean="$tmpw/clean"; pat="$tmpw/pat"; out="$tmpw/out"; err="$tmpw/err"
    git show "HEAD:tools/publish-words.txt" > "$raw"
    tr -d '\r' < "$raw" > "$clean"
    rc=0
    grep -v -e '^[[:space:]]*$' -e '^#' "$clean" > "$pat" 2>"$err" || rc=$?
    if [ "$rc" -ne 0 ] && [ "$rc" -ne 1 ]; then
      echo "处理词表出错（grep 退出 $rc）：" >&2
      cat "$err" >&2
      exit "$rc"
    fi
    if [ "$rc" -eq 0 ] && [ -s "$pat" ]; then
      rc=0
      env -u GIT_LITERAL_PATHSPECS git -c core.quotePath=false grep -n -I -F -f "$pat" "$@" -- \
        . ':!*.png' ':!*.jpg' ':!*.jpeg' ':!*.webp' ':!*.gif' ':!*.ico' ':!*.avif' ':!*.svg' \
        ':!*.woff' ':!*.woff2' ':!*.ttf' ':!*.otf' ':!*.eot' > "$out" 2>"$err" || rc=$?
      if [ "$rc" -ne 0 ] && [ "$rc" -ne 1 ]; then
        echo "扫公开版词表出错（git grep 退出 $rc）：" >&2
        cat "$err" >&2
        exit "$rc"
      fi
      if [ "$rc" -eq 0 ]; then
        echo "公开版文字里还有不该出现的词（只列位置）："
        cut -d: -f1-3 "$out" | sort -u
        exit 1
      fi
    else
      echo "没查这类词"
    fi
  else
    echo "没查这类词"
  fi
  exit 0
fi

c=$(git rev-parse -q --verify "${1:?用法：bash tools/public_tree.sh <提交>}^{commit}") || { echo "认不出提交 $1" >&2; exit 1; }
list=$(list_of "$c") || { echo "这个提交里没有 tools/publish-exclude.txt（或是空的），不知道该去掉什么，不推。至少把清单自己写进去" >&2; exit 1; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
export GIT_INDEX_FILE="$tmp/index"
git read-tree "$c"
printf '%s\n' "$list" | git rm -r -f -q --cached --ignore-unmatch --pathspec-from-file=- >&2
git write-tree
