#!/usr/bin/env bash
# 公开版 = 一个提交去掉它自己的 tools/publish-exclude.txt 里列的文件。publish.sh 推它，pre-push 钩子用 --check 认出没过滤的提交。
# 用法：bash tools/public_tree.sh <提交>            打印过滤后的树的哈希（用临时 index，不碰工作区和暂存区）
#       bash tools/public_tree.sh --check <提交...>  还有不该公开的文件，或文字里出现词表里的词，就列出来、退出 1
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
export GIT_LITERAL_PATHSPECS=1
tmpd=$(mktemp -d); trap 'rm -rf "$tmpd"' EXIT
read_list() {
  local ref="$1" dest="$2" entry="$tmpd/list_entry" raw="$tmpd/list_raw" clean="$tmpd/list_clean" err="$tmpd/list_err" rc=0
  : > "$dest"
  if ! git ls-tree "$ref" -- tools/publish-exclude.txt > "$entry" 2>"$err"; then
    echo "查清单 $ref:tools/publish-exclude.txt 出错：" >&2
    cat "$err" >&2
    return 1
  fi
  if [ ! -s "$entry" ]; then
    return 10
  fi
  if ! git show "$ref:tools/publish-exclude.txt" > "$raw" 2>"$err"; then
    echo "读清单 $ref:tools/publish-exclude.txt 出错：" >&2
    cat "$err" >&2
    return 1
  fi
  if ! tr -d '\r' < "$raw" > "$clean" 2>"$err"; then
    echo "处理清单 $ref:tools/publish-exclude.txt 出错（tr 失败）：" >&2
    cat "$err" >&2
    return 1
  fi
  grep -v -e '^[[:space:]]*$' -e '^#' "$clean" > "$dest" 2>"$err" || rc=$?
  if [ "$rc" -ne 0 ] && [ "$rc" -ne 1 ]; then
    echo "处理清单 $ref:tools/publish-exclude.txt 出错（grep 退出 $rc）：" >&2
    cat "$err" >&2
    return "$rc"
  fi
  return 0
}

if [ "${1:-}" = --check ]; then
  shift
  [ $# -gt 0 ] || exit 0
  # 过滤时清单和词表自己也去掉了，所以树里还有就是没过滤，不管当前提交有没有清单
  extra_list=""
  lrc=0
  read_list HEAD "$tmpd/head_list" || lrc=$?
  if [ "$lrc" -eq 0 ]; then
    extra_list=$(cat "$tmpd/head_list")
  elif [ "$lrc" -ne 10 ]; then
    exit "$lrc"
  fi
  list="tools/publish-exclude.txt
tools/publish-words.txt
$extra_list"
  IFS=$'\n'; set -f
  names="$tmpd/names"; bad_out="$tmpd/bad"; err="$tmpd/err"
  : > "$bad_out"
  for c in "$@"; do
    if ! git -c core.quotePath=false ls-tree -r --name-only "$c" > "$names" 2>"$err"; then
      echo "列文件出错（git ls-tree $c）：" >&2
      cat "$err" >&2
      exit 1
    fi
    rc=0
    grep -iE '(^|/)quant[^/]*$' "$names" >> "$bad_out" 2>"$err" || rc=$?
    if [ "$rc" -ne 0 ] && [ "$rc" -ne 1 ]; then
      echo "查文件名出错（grep 退出 $rc）：" >&2
      cat "$err" >&2
      exit "$rc"
    fi
    if ! git -c core.quotePath=false ls-tree -r --name-only "$c" -- $list >> "$bad_out" 2>"$err"; then
      echo "列清单文件出错（git ls-tree $c）：" >&2
      cat "$err" >&2
      exit 1
    fi
  done
  bad=$(sort -u "$bad_out")
  [ -z "$bad" ] || { echo "这些只在本机用，不能公开（用 tools/publish.sh 推，它会去掉）："; echo "$bad"; exit 1; }
  words_entry="$tmpd/words_entry"
  if ! git ls-tree HEAD -- tools/publish-words.txt > "$words_entry" 2>"$err"; then
    echo "查词表 HEAD:tools/publish-words.txt 出错：" >&2
    cat "$err" >&2
    exit 1
  fi
  if [ -s "$words_entry" ]; then
    raw="$tmpd/raw"; clean="$tmpd/clean"; pat="$tmpd/pat"; out="$tmpd/out"
    if ! git show "HEAD:tools/publish-words.txt" > "$raw" 2>"$err"; then
      echo "读词表 HEAD:tools/publish-words.txt 出错：" >&2
      cat "$err" >&2
      exit 1
    fi
    if ! tr -d '\r' < "$raw" > "$clean" 2>"$err"; then
      echo "处理词表出错（tr 失败）：" >&2
      cat "$err" >&2
      exit 1
    fi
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
lrc=0
read_list "$c" "$tmpd/c_list" || lrc=$?
if [ "$lrc" -eq 10 ] || [ ! -s "$tmpd/c_list" ]; then
  echo "这个提交里没有 tools/publish-exclude.txt（或是空的），不知道该去掉什么，不推。至少把清单自己写进去" >&2
  exit 1
fi
[ "$lrc" -eq 0 ] || exit "$lrc"
export GIT_INDEX_FILE="$tmpd/index"
git read-tree "$c"
git rm -r -f -q --cached --ignore-unmatch --pathspec-from-file="$tmpd/c_list" >&2
git write-tree
