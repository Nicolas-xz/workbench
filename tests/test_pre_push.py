"""pre-push 钩子和 publish.sh 共用的检查：个人数据扫描（tools/scan_private.sh）和公开版过滤（tools/public_tree.sh）。

在 tmp 里建临时仓库 + 临时 bare 远端，只在临时仓库里设 core.hooksPath。
「个人信息」全是假字符串，不碰真的 data/publish-blocklist.txt。
"""
import os
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
FAKE = "ZyxFakePerson"
LIST = "tools/publish-exclude.txt"
ENV = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}


def _bash() -> str | None:
    # Windows 上 PATH 里的 bash 可能是 WSL；优先用 git 自带的那个
    prefix = Path(subprocess.check_output(["git", "--exec-path"], text=True).strip()).parents[2]
    for c in (prefix / "bin" / "bash.exe", prefix / "usr" / "bin" / "bash.exe"):
        if c.exists():
            return str(c)
    return shutil.which("bash")


BASH = _bash()
pytestmark = pytest.mark.skipif(not BASH, reason="要 bash")


def git(repo, *args, check=True):
    return subprocess.run(["git", *args], cwd=repo, env=ENV, capture_output=True, text=True,
                          encoding="utf-8", errors="replace", check=check)


def write(repo: Path, rel: str, text: str):
    p = repo / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8", newline="\n")


def commit(repo, rel, text, *, force=False):
    write(repo, rel, text)
    git(repo, "add", *(["-f"] if force else []), rel)
    git(repo, "commit", "-q", "-m", f"add {rel}")


@pytest.fixture
def repo(tmp_path):
    remote, work = tmp_path / "remote.git", tmp_path / "work"
    git(tmp_path, "init", "-q", "--bare", str(remote))
    git(tmp_path, "init", "-q", "-b", "main", str(work))
    for k, v in [("user.name", "t"), ("user.email", "t@example.com"), ("commit.gpgsign", "false"),
                 ("core.autocrlf", "false"), ("core.hooksPath", "tools/hooks")]:
        git(work, "config", k, v)
    for rel in ("tools/publish.sh", "tools/public_tree.sh", "tools/scan_private.sh", "tools/hooks/pre-push"):
        if (ROOT / rel).exists():
            (work / rel).parent.mkdir(parents=True, exist_ok=True)
            (work / rel).write_bytes((ROOT / rel).read_bytes().replace(b"\r\n", b"\n"))
            os.chmod(work / rel, 0o755)
    write(work, ".gitignore", "data/\n")
    write(work, "data/publish-blocklist.txt", f"# 假名单\n\n{FAKE}\n")
    git(work, "add", "-A")
    git(work, "commit", "-q", "-m", "init")
    git(work, "remote", "add", "origin", str(remote))
    git(work, "push", "-q", "origin", "main")
    return work


def push(repo):
    return git(repo, "push", "origin", "main", check=False)


def remote_head(repo):
    return git(repo, "ls-remote", "origin", "refs/heads/main").stdout.split()[0]


def test_hit_refused_and_not_echoed(repo):
    commit(repo, "notes.md", "第一行\n这里写了 zyxfakeperson 的名字\n")
    before = remote_head(repo)
    r = push(repo)
    out = r.stdout + r.stderr
    assert r.returncode != 0
    assert "notes.md:2" in out
    assert FAKE.lower() not in out.lower()  # 只报文件和行号，不回显原文
    assert remote_head(repo) == before


def test_clean_push_ok(repo):
    commit(repo, "notes.md", "nothing personal\n")
    r = push(repo)
    assert r.returncode == 0, r.stderr
    assert remote_head(repo) == git(repo, "rev-parse", "HEAD").stdout.strip()


def test_missing_blocklist_refused(repo):
    (repo / "data/publish-blocklist.txt").unlink()
    commit(repo, "notes.md", "nothing personal\n")
    assert push(repo).returncode != 0


def test_data_dir_refused(repo):
    commit(repo, "data/x.json", "{}\n", force=True)
    r = push(repo)
    assert r.returncode != 0
    assert "data/x.json" in r.stdout + r.stderr


def test_hit_in_middle_commit_refused(repo):
    # 后一个提交删掉了也不行：历史照样推上去
    commit(repo, "notes.md", f"{FAKE}\n")
    commit(repo, "notes.md", "fixed\n")
    assert push(repo).returncode != 0


def test_crlf_blocklist_still_matches(repo):
    (repo / "data/publish-blocklist.txt").write_bytes(f"# 假名单\r\n{FAKE}\r\n".encode())
    commit(repo, "notes.md", f"{FAKE}\n")
    assert push(repo).returncode != 0


def publish(repo):
    return subprocess.run([BASH, "tools/publish.sh", "测试"], cwd=repo, env=ENV, capture_output=True,
                          text=True, encoding="utf-8", errors="replace")


def test_publish_refuses_hit(repo):
    commit(repo, LIST, f"{LIST}\n")
    commit(repo, "notes.md", f"{FAKE}\n")
    r = publish(repo)
    assert r.returncode == 1
    assert "notes.md:1" in r.stdout


def test_publish_refuses_data_and_missing_blocklist(repo):
    commit(repo, LIST, f"{LIST}\n")
    commit(repo, "data/x.json", "{}\n", force=True)
    r = publish(repo)
    assert r.returncode == 1 and "data/x.json" in r.stdout
    git(repo, "rm", "-q", "--cached", "data/x.json")
    git(repo, "commit", "-q", "-m", "rm")
    (repo / "data/publish-blocklist.txt").unlink()
    r = publish(repo)
    assert r.returncode == 1
    assert "缺个人信息名单" in r.stdout


def test_publish_pushes_clean_snapshot(repo):
    commit(repo, "notes.md", "nothing personal\n")
    commit(repo, "local/page.js", "只在本机用\n")
    commit(repo, LIST, f"{LIST}\nlocal/\n")
    r = publish(repo)
    assert r.returncode == 0, r.stdout + r.stderr
    assert files(repo, remote_head(repo)) == files(repo, "HEAD") - {LIST, "local/page.js"}
    assert git(repo, "show", f"{remote_head(repo)}:notes.md").stdout == "nothing personal\n"
    head = remote_head(repo)
    assert "已经是这一版" in publish(repo).stdout and remote_head(repo) == head


# ---- 公开版：按清单去掉只在本机用的文件 ----
def files(repo, rev):
    return set(git(repo, "-c", "core.quotePath=false", "ls-tree", "-r", "--name-only", rev).stdout.splitlines())


def public_tree(repo, *args):
    return subprocess.run([BASH, "tools/public_tree.sh", *args], cwd=repo, env=ENV, capture_output=True,
                          text=True, encoding="utf-8", errors="replace")


@pytest.fixture
def listed(repo):
    """有清单的仓库：目录、中文名、带通配符的名字、已经不在的路径各一条。没推过。"""
    for rel in ("local/a.py", "local/deep/b.py", "docs/本机.md", "x[1].txt", "x1.txt", "localx.py"):
        write(repo, rel, rel)
    write(repo, LIST, f"# 注释\r\n\r\n{LIST}\r\nlocal/\r\ndocs/本机.md\r\nx[1].txt\r\ngone.py\r\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", "加只在本机用的文件")
    return repo


def test_public_tree_drops_listed_files_only(listed):
    write(listed, "staged.txt", "只在暂存区")
    git(listed, "add", "staged.txt")
    write(listed, "x1.txt", "工作区改了没提交")
    before = git(listed, "status", "--porcelain").stdout, git(listed, "ls-files", "-s").stdout
    r = public_tree(listed, "HEAD")
    assert r.returncode == 0, r.stderr
    gone = {LIST, "local/a.py", "local/deep/b.py", "docs/本机.md", "x[1].txt"}
    assert gone < files(listed, "HEAD")
    assert files(listed, r.stdout.strip()) == files(listed, "HEAD") - gone  # x1.txt、localx.py 名字像也不去掉
    assert git(listed, "show", f"{r.stdout.strip()}:x1.txt").stdout == "x1.txt"
    assert (git(listed, "status", "--porcelain").stdout, git(listed, "ls-files", "-s").stdout) == before


@pytest.mark.parametrize("text", [None, "# 只有注释\n"])
def test_no_list_no_tree_no_publish(listed, text):
    git(listed, "rm", "-q", LIST)
    if text:
        write(listed, LIST, text)
        git(listed, "add", LIST)
    git(listed, "commit", "-q", "-m", "清单没了")
    before = remote_head(listed)
    r = public_tree(listed, "HEAD")
    assert r.returncode == 1 and not r.stdout and "publish-exclude.txt" in r.stderr
    assert publish(listed).returncode == 1 and remote_head(listed) == before


def test_direct_push_of_unfiltered_tree_refused(listed):
    before = remote_head(listed)
    r = push(listed)
    out = r.stdout + r.stderr
    assert r.returncode != 0 and remote_head(listed) == before
    assert "local/a.py" in out and LIST in out and "localx.py" not in out


def test_unfiltered_commit_hidden_under_a_clean_one_refused(listed):
    # 后一个提交把它们删了也不行：历史照样推上去
    git(listed, "rm", "-rq", "--", "local", LIST)
    git(listed, "commit", "-q", "-m", "删掉")
    before = remote_head(listed)
    r = push(listed)
    assert r.returncode != 0 and LIST in r.stdout + r.stderr and remote_head(listed) == before


def test_publish_goes_through_the_hook_and_scans_the_filtered_tree(listed):
    # 去掉的文件里有名单上的词不挡推送（它不会出去）；留下的文件里有就挡
    commit(listed, "local/a.py", f"{FAKE}\n")
    r = publish(listed)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "local/a.py" not in files(listed, remote_head(listed))
    commit(listed, "localx.py", f"{FAKE}\n")
    r = publish(listed)
    assert r.returncode == 1 and "localx.py:1" in r.stdout


def test_leftover_quant_file_stops_publish(listed):
    commit(listed, "web/Quant-new.js", "忘了写进清单\n")  # 名字前缀不分大小写
    before = remote_head(listed)
    r = publish(listed)
    assert r.returncode == 1 and "web/Quant-new.js" in r.stdout and remote_head(listed) == before


# ---- 公开版文字词表检查 ----
WORDS = "tools/publish-words.txt"
BAD_WORD = "XyzBlockedWord"


def _add_words(repo, text=f"# 注释\n\n{BAD_WORD}\n"):
    write(repo, WORDS, text)
    old = (repo / LIST).read_text(encoding="utf-8")
    if WORDS not in old.splitlines():
        write(repo, LIST, old.rstrip("\n") + f"\n{WORDS}\n")
    git(repo, "add", WORDS, LIST)
    git(repo, "commit", "-q", "-m", "加词表")


def test_word_list_blocks_hit_and_passes_when_removed(listed):
    _add_words(listed)
    # 过滤后的树不含词表本身
    clean_tree = public_tree(listed, "HEAD").stdout.strip()
    assert WORDS not in files(listed, clean_tree)
    assert public_tree(listed, "--check", clean_tree).returncode == 0
    # 放一处就红，只列文件和行号、不回显词本身
    commit(listed, "docs/note.md", f"第一行\n这里写了{BAD_WORD}\n")
    bad_tree = public_tree(listed, "HEAD").stdout.strip()
    r = public_tree(listed, "--check", bad_tree)
    out = r.stdout + r.stderr
    assert r.returncode == 1 and "docs/note.md:2" in out and BAD_WORD not in out
    assert publish(listed).returncode == 1
    # 去掉就绿
    commit(listed, "docs/note.md", "第一行\n改干净了\n")
    ok_tree = public_tree(listed, "HEAD").stdout.strip()
    assert public_tree(listed, "--check", ok_tree).returncode == 0
    assert publish(listed).returncode == 0


def test_word_list_skips_images_and_fonts(listed):
    _add_words(listed)
    for rel in ("docs/pic.png", "web/font.woff2", "docs/icon.svg"):
        write(listed, rel, f"假文件内容 {BAD_WORD}\n")
        git(listed, "add", rel)
    git(listed, "commit", "-q", "-m", "加图片字体")
    tree = public_tree(listed, "HEAD").stdout.strip()
    r = public_tree(listed, "--check", tree)
    assert r.returncode == 0, r.stdout + r.stderr


def test_missing_word_list_still_runs_and_warns(listed):
    tree = public_tree(listed, "HEAD").stdout.strip()
    r = public_tree(listed, "--check", tree)
    assert r.returncode == 0
    assert "没查这类词" in r.stdout + r.stderr


def test_word_list_file_itself_refused(listed):
    # 就算忘了把词表写进清单，未过滤提交也不能过 --check
    write(listed, WORDS, f"{BAD_WORD}\n")
    git(listed, "add", WORDS)
    git(listed, "commit", "-q", "-m", "词表没进清单")
    r = public_tree(listed, "--check", "HEAD")
    assert r.returncode == 1 and WORDS in r.stdout + r.stderr


def test_word_list_crlf_and_comments_only(listed):
    _add_words(listed)
    (listed / WORDS).write_bytes(f"# 假词表\r\n\r\n   \r\n{BAD_WORD}\r\n".encode("utf-8"))
    git(listed, "add", WORDS)
    git(listed, "commit", "-q", "-m", "CRLF 与空行词表")
    commit(listed, "docs/a.txt", f"干净的一行\n{BAD_WORD}\n")
    tree = public_tree(listed, "HEAD").stdout.strip()
    r = public_tree(listed, "--check", tree)
    out = r.stdout + r.stderr
    assert r.returncode == 1 and "docs/a.txt:2" in out and "docs/a.txt:1" not in out
    # 只有注释和空行时不当空模式乱命中，照常提示「没查这类词」
    (listed / WORDS).write_bytes(b"# only comment\r\n\r\n   \r\n")
    git(listed, "add", WORDS)
    git(listed, "commit", "-q", "-m", "空词表")
    r = public_tree(listed, "--check", tree)
    assert r.returncode == 0 and "没查这类词" in r.stdout + r.stderr


def test_word_list_reads_from_head_not_worktree(listed):
    _add_words(listed)
    commit(listed, "docs/leak.md", f"{BAD_WORD}\n")
    tree = public_tree(listed, "HEAD").stdout.strip()
    # 工作区删掉词表（未提交），HEAD 里还有 -> 照样要查并拦住
    (listed / WORDS).unlink()
    r = public_tree(listed, "--check", tree)
    out = r.stdout + r.stderr
    assert r.returncode == 1 and "docs/leak.md:1" in out and "没查这类词" not in out


def test_word_list_git_grep_error_fails(listed, tmp_path):
    _add_words(listed)
    commit(listed, "docs/clean.md", "ok\n")
    tree = public_tree(listed, "HEAD").stdout.strip()
    real_git = shutil.which("git")
    assert real_git
    fake_bin = tmp_path / "fakebin"
    fake_bin.mkdir()
    wrapper = fake_bin / "git"
    wrapper.write_text(
        "#!/usr/bin/env bash\n"
        "for a in \"$@\"; do\n"
        "  if [ \"$a\" = grep ]; then echo 'fatal: simulated git grep failure' >&2; exit 128; fi\n"
        "done\n"
        f"exec '{Path(real_git).as_posix()}' \"$@\"\n",
        encoding="utf-8",
        newline="\n",
    )
    os.chmod(wrapper, 0o755)
    fake_bash_path = subprocess.check_output(
        [BASH, "-c", f"printf '%s:%s' \"$(cygpath -u '{fake_bin.as_posix()}')\" \"$PATH\""], text=True
    ).strip()
    r = subprocess.run([BASH, "-c", f"PATH='{fake_bash_path}' bash tools/public_tree.sh --check '{tree}'"],
                       cwd=listed, env=ENV, capture_output=True, text=True, encoding="utf-8", errors="replace")
    assert r.returncode != 0, r.stdout + r.stderr
    assert "simulated" in (r.stdout + r.stderr)


def test_word_list_grep_filter_error_fails(listed, tmp_path):
    _add_words(listed)
    commit(listed, "docs/clean.md", "ok\n")
    tree = public_tree(listed, "HEAD").stdout.strip()
    real_grep = shutil.which("grep")
    if not real_grep:
        # Git Bash 里 grep 不一定在 Windows PATH 上，从 bash 找
        real_grep = subprocess.check_output([BASH, "-c", "command -v grep"], text=True).strip()
    fake_bin = tmp_path / "fakegrep"
    fake_bin.mkdir()
    wrapper = fake_bin / "grep"
    wrapper.write_text(
        "#!/usr/bin/env bash\n"
        "for a in \"$@\"; do\n"
        "  if [ \"$a\" = -v ]; then echo 'grep: simulated filter failure' >&2; exit 2; fi\n"
        "done\n"
        f"exec '{real_grep}' \"$@\"\n",
        encoding="utf-8",
        newline="\n",
    )
    os.chmod(wrapper, 0o755)
    fake_bash_path = subprocess.check_output(
        [BASH, "-c", f"printf '%s:%s' \"$(cygpath -u '{fake_bin.as_posix()}')\" \"$PATH\""], text=True
    ).strip()
    r = subprocess.run([BASH, "-c", f"PATH='{fake_bash_path}' bash tools/public_tree.sh --check '{tree}'"],
                       cwd=listed, env=ENV, capture_output=True, text=True, encoding="utf-8", errors="replace")
    assert r.returncode != 0, r.stdout + r.stderr
    assert "grep" in (r.stdout + r.stderr)


# ---- 单 2：scan_private.sh 和 public_tree.sh 其余出错路径也不能吞掉 ----
def _fake_git(tmp_path: Path, name: str, script_body: str) -> dict:
    real_git = shutil.which("git")
    assert real_git
    fake_bin = tmp_path / name
    fake_bin.mkdir(exist_ok=True)
    wrapper = fake_bin / "git"
    wrapper.write_text(
        "#!/usr/bin/env bash\n"
        f"{script_body}\n"
        f"exec '{Path(real_git).as_posix()}' \"$@\"\n",
        encoding="utf-8",
        newline="\n",
    )
    os.chmod(wrapper, 0o755)
    fake_bash_path = subprocess.check_output(
        [BASH, "-c", f"printf '%s:%s' \"$(cygpath -u '{fake_bin.as_posix()}')\" \"$PATH\""], text=True
    ).strip()
    return {"path": fake_bash_path}


def _run_with_bash_path(repo: Path, fake_bash_path: str, cmd: str):
    return subprocess.run(
        [BASH, "-c", f"PATH='{fake_bash_path}' {cmd}"],
        cwd=repo, env=ENV, capture_output=True, text=True, encoding="utf-8", errors="replace",
    )


def test_scan_private_ls_tree_error_fails(repo, tmp_path):
    commit(repo, "notes.md", "nothing personal\n")
    envp = _fake_git(
        tmp_path, "git_lstree_fail",
        'if [ "$1" = "ls-tree" ]; then echo "fatal: simulated ls-tree error" >&2; exit 128; fi',
    )
    r = _run_with_bash_path(repo, envp["path"], "bash tools/scan_private.sh HEAD")
    out = r.stdout + r.stderr
    assert r.returncode != 0, out
    assert "ls-tree" in out or "simulated" in out


@pytest.mark.parametrize("which,needle,label", [
    (1, "-f", "名单"),
    (2, "A-Za-z0-9_.-", "用户目录"),
    (3, "kg", "体重"),
])
def test_scan_private_each_git_grep_error_fails(repo, tmp_path, which, needle, label):
    commit(repo, "notes.md", "nothing personal\n")
    envp = _fake_git(
        tmp_path, f"git_grep_fail_{which}",
        'for a in "$@"; do if [ "$a" = "grep" ]; then\n'
        f'  for b in "$@"; do if [[ "$b" == *"{needle}"* ]]; then '
        f'echo "fatal: simulated grep {which} failure" >&2; exit 128; fi; done\n'
        'fi; done',
    )
    r = _run_with_bash_path(repo, envp["path"], "bash tools/scan_private.sh HEAD")
    out = r.stdout + r.stderr
    assert r.returncode != 0, out
    assert label in out, out
    assert FAKE not in out


def test_public_tree_list_show_error_fails(listed, tmp_path):
    tree = public_tree(listed, "HEAD").stdout.strip()
    envp = _fake_git(
        tmp_path, "git_show_list_fail",
        'if [ "$1" = "show" ] && [[ "${2:-}" == *"tools/publish-exclude.txt" ]]; then '
        'echo "fatal: simulated show exclude error" >&2; exit 128; fi',
    )
    r_check = _run_with_bash_path(listed, envp["path"], f"bash tools/public_tree.sh --check '{tree}'")
    out_check = r_check.stdout + r_check.stderr
    assert r_check.returncode != 0, out_check
    assert "清单" in out_check or "simulated" in out_check
    r_tree = _run_with_bash_path(listed, envp["path"], "bash tools/public_tree.sh HEAD")
    out_tree = r_tree.stdout + r_tree.stderr
    assert r_tree.returncode != 0, out_tree
    assert "清单" in out_tree or "simulated" in out_tree


def test_public_tree_check_ls_tree_error_fails(listed, tmp_path):
    tree = public_tree(listed, "HEAD").stdout.strip()
    # 只拦第 19 行那一次 ls-tree（不带 -- 参数），证明它不会再被 || true 吞掉
    envp = _fake_git(
        tmp_path, "git_pt_lstree_fail",
        'has_lt=0; has_dd=0\n'
        'for a in "$@"; do [ "$a" = "ls-tree" ] && has_lt=1; [ "$a" = "--" ] && has_dd=1; done\n'
        'if [ "$has_lt" -eq 1 ] && [ "$has_dd" -eq 0 ]; then '
        'echo "fatal: simulated ls-tree failure" >&2; exit 128; fi',
    )
    r = _run_with_bash_path(listed, envp["path"], f"bash tools/public_tree.sh --check '{tree}'")
    out = r.stdout + r.stderr
    assert r.returncode != 0, out
    assert "ls-tree" in out or "simulated" in out


# ---- 单 3：ls-tree 判断词表与清单存在、blob 读不出、read_list 中 tr 半途失败 ----
def _unlink_blob(repo: Path, spec: str):
    oid = git(repo, "rev-parse", spec).stdout.strip()
    obj = repo / ".git" / "objects" / oid[:2] / oid[2:]
    assert obj.exists(), f"找不到对象 {obj}"
    os.chmod(obj, 0o644)
    obj.unlink()


def test_word_list_blob_unreadable_fails(listed):
    _add_words(listed)
    commit(listed, "docs/leak.md", f"{BAD_WORD}\n")
    tree = public_tree(listed, "HEAD").stdout.strip()
    _unlink_blob(listed, f"HEAD:{WORDS}")
    r = public_tree(listed, "--check", tree)
    out = r.stdout + r.stderr
    assert r.returncode != 0, out
    assert "没查这类词" not in out


def test_word_list_ls_tree_error_fails(listed, tmp_path):
    _add_words(listed)
    commit(listed, "docs/clean.md", "ok\n")
    tree = public_tree(listed, "HEAD").stdout.strip()
    envp = _fake_git(
        tmp_path, "git_words_lstree_fail",
        'if [ "$1" = "ls-tree" ] && [[ "$*" == *"tools/publish-words.txt"* ]]; then '
        'echo "fatal: simulated words ls-tree failure" >&2; exit 128; fi',
    )
    r = _run_with_bash_path(listed, envp["path"], f"bash tools/public_tree.sh --check '{tree}'")
    out = r.stdout + r.stderr
    assert r.returncode != 0, out
    assert "没查这类词" not in out


def test_exclude_list_blob_unreadable_fails(listed):
    # 把一个只在清单里出现的文件放进待查树，删掉 HEAD 清单对象后 --check 不能跳过清单放行
    write(listed, "web/secret.js", "private\n")
    git(listed, "add", "web/secret.js")
    git(listed, "commit", "-q", "-m", "加未公开文件")
    bad_tree = git(listed, "rev-parse", "HEAD^{tree}").stdout.strip()
    # 先把 bad_tree 里会撞固定名单的两个文件去掉，只留下 web/secret.js
    tmp_idx = listed / ".git" / "tmp_test_idx"
    env_idx = {**ENV, "GIT_INDEX_FILE": str(tmp_idx)}
    subprocess.run(["git", "read-tree", bad_tree], cwd=listed, env=env_idx, check=True)
    subprocess.run(["git", "rm", "-q", "-r", "--cached", "--ignore-unmatch",
                    LIST, "local", "docs/本机.md", "x[1].txt"], cwd=listed, env=env_idx, check=True)
    only_secret_tree = subprocess.check_output(["git", "write-tree"], cwd=listed, env=env_idx, text=True).strip()
    tmp_idx.unlink(missing_ok=True)
    old = (listed / LIST).read_text(encoding="utf-8")
    write(listed, LIST, old.rstrip("\n") + "\nweb/secret.js\n")
    git(listed, "add", LIST)
    git(listed, "commit", "-q", "-m", "把 web/secret.js 加进清单")
    _unlink_blob(listed, f"HEAD:{LIST}")
    r = public_tree(listed, "--check", only_secret_tree)
    out = r.stdout + r.stderr
    assert r.returncode != 0, out
    assert "清单" in out or "publish-exclude.txt" in out


def test_read_list_tr_fails_midway_stops_tree_build(listed, tmp_path):
    write(listed, "web/secret.js", "private\n")
    old = (listed / LIST).read_text(encoding="utf-8")
    write(listed, LIST, f"{LIST}\nweb/secret.js\n" + "\n".join(
        x for x in old.splitlines() if x.strip() and x.strip() != LIST
    ) + "\n")
    git(listed, "add", "web/secret.js", LIST)
    git(listed, "commit", "-q", "-m", "清单里放 web/secret.js")
    real_tr = subprocess.check_output([BASH, "-c", "command -v tr"], text=True).strip()
    fake_bin = tmp_path / "faketr"
    fake_bin.mkdir()
    wrapper = fake_bin / "tr"
    wrapper.write_text(
        "#!/usr/bin/env bash\n"
        # 只吐第一行（清单自己）就报错退出，模拟写一半失败
        "if [ \"${1:-}\" = \"-d\" ]; then\n"
        "  IFS= read -r first || true\n"
        "  printf '%s\\n' \"$first\"\n"
        "  echo 'tr: simulated write failure' >&2\n"
        "  exit 1\n"
        "fi\n"
        f"exec '{real_tr}' \"$@\"\n",
        encoding="utf-8",
        newline="\n",
    )
    os.chmod(wrapper, 0o755)
    fake_bash_path = subprocess.check_output(
        [BASH, "-c", f"printf '%s:%s' \"$(cygpath -u '{fake_bin.as_posix()}')\" \"$PATH\""], text=True
    ).strip()
    r = _run_with_bash_path(listed, fake_bash_path, "bash tools/public_tree.sh HEAD")
    out = r.stdout + r.stderr
    assert r.returncode != 0, out
    assert "tr" in out or "清单" in out
