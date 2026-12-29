"""tools/check_quick.py：没过要非 0 并说清哪一步；少跑了什么、认不出什么都要写出来。"""
import importlib.util
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
FOOTER = "合并前仍要跑完整的 tools/check.py"


@pytest.fixture
def quick(monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "tools"))
    spec = importlib.util.spec_from_file_location("workbench_tools_check_quick", ROOT / "tools" / "check_quick.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture
def repo(tmp_path):
    """小假仓库：一个快测试、一个慢测试、一个网页文件，都提交在基线 french-rules 上，再开一条分支。"""
    for name, text in {
        "tests/test_a.py": "from workbench import (\n    a,\n)\n",
        "tests/test_b.py": "",
        "tests/test_autostart.py": "SCRIPT = 'fixture-start.ps1'\n",
        "tests/x.test.mjs": "import '../web/x.js'\n",
        "src/workbench/a.py": "x = 1\n",
        "src/workbench/b.py": "x = 1\n",
        "web/x.js": "export const x = 1;\n",
        "fixture-start.ps1": "",
        "notes.md": "",
    }.items():
        p = tmp_path / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
    for args in (["init", "-b", "french-rules"], ["config", "user.name", "T"], ["config", "user.email", "t@example.com"],
                 ["add", "."], ["commit", "-m", "init"], ["checkout", "-b", "work"]):
        subprocess.run(["git", "-C", str(tmp_path), *args], check=True, capture_output=True)
    return tmp_path


class Runner:
    """不真跑：记下每条命令，跑 fail 这个 node 测试的那条算失败。"""
    def __init__(self, fail="\0"):
        self.cmds, self.fail = [], fail

    def __call__(self, cmd, root, env, timeout=None):
        assert timeout and timeout < 270  # 收工钩子最多等 270 秒
        self.cmds.append(cmd)
        return (1, "AssertionError: 坏在这") if cmd[-1].endswith(self.fail) and "--test" in cmd else (0, "")

    def ran(self, text):
        return any("pytest" in cmd and text in cmd for cmd in self.cmds)


def go(quick, repo, capsys, runner=None):
    code = quick.run(str(repo), runner=runner or Runner())
    return code, capsys.readouterr().out.strip().splitlines()


def test_every_full_check_step_is_run_or_named_as_skipped(quick, repo, capsys):
    """完整检查以后加了步骤，快速检查要么跟着跑，要么写明跳过；漏了这条会红。"""
    full, *_ = quick.check.run_checks(str(repo), runner=lambda *a, **k: (0, ""), has_config=lambda: True,
                                      is_web_changed=lambda _r: True, is_server_up=lambda _u: True)
    code, out = go(quick, repo, capsys)
    assert code == 0
    assert out[-1].startswith("跳过") and out[-1].endswith(FOOTER)
    for r in full:
        assert any(line.startswith(f"✓ {r.name}") for line in out) or r.name in out[-1], r.name


def test_failure_is_nonzero_and_names_step_and_error(quick, repo, capsys):
    code, out = go(quick, repo, capsys, Runner(fail="x.test.mjs"))
    assert code == 1
    i = next(i for i, line in enumerate(out) if line.startswith("✗ node x.test.mjs"))
    assert out[i + 1] == "AssertionError: 坏在这"
    assert out[-2] == "结论：未通过（失败：node x.test.mjs）"
    assert out[-1].endswith(FOOTER)


def test_no_test_file_is_silently_dropped(quick, repo, capsys):
    """几份 pytest：前几份点名跑的，最后一份全部排除；再排除的只能是最后一行写明的慢测试。"""
    r = Runner()
    _, out = go(quick, repo, capsys, r)
    args = [a for c in r.cmds if "pytest" in c for a in c]
    named = {a for a in args if a.startswith("tests/") and "::" not in a}
    ignored = {a.removeprefix("--ignore=") for a in args if a.startswith("--ignore=")}
    assert named and named < ignored
    assert ignored - named == {"tests/test_autostart.py"}
    assert "tests/test_autostart.py" in out[-1]


def test_slow_test_runs_when_the_change_touches_it(quick, repo, capsys):
    (repo / "fixture-start.ps1").write_text("changed", encoding="utf-8")
    r = Runner()
    _, out = go(quick, repo, capsys, r)
    assert r.ran("tests/test_autostart.py")
    assert "test_autostart" not in out[-1]


def test_node_test_that_opens_a_browser_is_skipped_and_named(quick, repo, capsys):
    (repo / "tests" / "shot.test.mjs").write_text("const { findBrowser } = await import('../tools/browser_helper.mjs')\n", encoding="utf-8")
    r = Runner()
    _, out = go(quick, repo, capsys, r)
    assert not any("--test" in c and c[-1].endswith("shot.test.mjs") for c in r.cmds)
    assert "node shot.test.mjs" in out[-1] and "node x.test.mjs" not in out[-1]


def _browser_files() -> set[str]:
    """从 browser_helper 倒着找：引它的、引「引它的文件」的……和 check.py 顺着追的方向相反，互相对得上才算没漏。"""
    files = {p.name: p.read_text(encoding="utf-8") for d in ("tests", "tools") for p in (ROOT / d).rglob("*.mjs")}
    hit, size = {n for n, text in files.items() if "browser_helper" in text}, 0
    while len(hit) > size:
        size = len(hit)
        hit |= {n for n, text in files.items() if any(f"/{h}'" in text or f'/{h}"' in text for h in hit)}
    return hit


def _parts(check, steps, name):
    """这份测试在这组里的步骤；拆成几份的，几份都要在（每条正好在一份里，由 test_check_lanes.py 守着）。"""
    n, word = check.SPLIT.get(name, (0, ""))
    want = [f"{name}（第 {i} 份）" for i in range(1, n + 1)] + ([f"{name}（{word}）"] if word else []) or [name]
    got = [s for s, _ in steps if s.split("（")[0] == name]
    return got == want, got


def test_every_browser_test_in_this_repo_runs_in_full_and_is_named_as_skipped_here(quick, capsys):
    """认的是真仓库：以后新加的浏览器测试，整套里一定单独跑到，快速检查里一定不跑、写进跳过清单。"""
    uses = [p for p in (ROOT / "tests").rglob("*.mjs") if p.name in _browser_files()]
    names = [f"node {p.name}" for p in uses if p.name.endswith(".test.mjs")]
    assert {"node gym_goal_form.test.mjs", "node gym_narrow.test.mjs", "node gym_coach_ui.test.mjs"} <= set(names)
    together, alone = quick.check.split_steps(str(ROOT))
    r = Runner()
    quick.run(str(ROOT), runner=r)
    last = capsys.readouterr().out.strip().splitlines()[-1]
    for name in names:
        assert _parts(quick.check, alone, name)[0] and not _parts(quick.check, together, name)[1], name
        assert name in last and not any(c[-1].endswith(name.removeprefix("node ")) for c in r.cmds if "--test" in c), name
    # pytest 借 .mjs 小脚本开浏览器的，也得标 browser
    for p in uses:
        for t in (ROOT / "tests").glob("test_*.py"):
            text = t.read_text(encoding="utf-8")
            assert p.name.endswith(".test.mjs") or f'"{p.name}"' not in text or "@pytest.mark.browser" in text, f"{t.name} 用到 {p.name}"


def test_browser_opened_through_shared_files_also_runs_alone(quick, tmp_path):
    """借别的文件开浏览器的也认得出：隔几层、动态 import、两个文件互相引都行；只引网页脚本的不算。"""
    for name, text in {
        "tests/direct.test.mjs": "import { page } from './rig.mjs'\n", "tests/late.test.mjs": "const rig = await import('./far.mjs')\n",
        "tests/far.mjs": "export * from './rig.mjs'\n", "tests/rig.mjs": "import './far.mjs'\nimport { launch } from '../tools/open.mjs'\n",
        "tools/open.mjs": "import { launchHeadlessBrowser } from './browser_helper.mjs'\n",
        "tests/loop.test.mjs": "import './a.mjs'\n", "tests/a.mjs": "import './b.mjs'\n", "tests/b.mjs": "import './a.mjs'\nimport './gone.mjs'\n",
        "tests/web.test.mjs": "import '../web/x.js'\n", "web/x.js": "// msedge\n",
    }.items():
        (tmp_path / name).parent.mkdir(exist_ok=True)
        (tmp_path / name).write_text(text, encoding="utf-8")
    opens = {p.name for p in (tmp_path / "tests").glob("*.test.mjs") if quick.check.opens_browser(str(p))}
    assert opens == {"direct.test.mjs", "late.test.mjs"}


def test_every_test_that_ends_up_in_a_browser_runs_alone(quick):
    """真仓库：借架子开浏览器的也一个不漏，都在开浏览器那组，不和不开浏览器的同时跑。"""
    names = {f"node {n}" for n in _browser_files() if n.endswith(".test.mjs")}
    assert {"node gym_page.test.mjs", "node home_real.test.mjs", "node week_live.test.mjs", "node french_stage.test.mjs", "node gym_train.test.mjs"} <= names
    together, alone = quick.check.split_steps(str(ROOT))
    assert [n for n in names if not _parts(quick.check, alone, n)[0]] == []
    assert [n for n in names if _parts(quick.check, together, n)[1]] == []


def test_unmatched_change_is_said_out_loud(quick, repo, capsys):
    (repo / "notes.md").write_text("changed", encoding="utf-8")
    for name in ("a.py", "b.py"):
        (repo / "src" / "workbench" / name).write_text("x = 2\n", encoding="utf-8")
    _, out = go(quick, repo, capsys)
    line = next(line for line in out if "没认出" in line)
    assert "notes.md" in line
    assert "a.py" not in line  # test_a.py 里多行 import 了它
    assert "b.py" not in line  # test_b.py 没 import，靠同名认出来（test_testmode.py 就是这样）


def test_unknown_base_runs_slow_tests_and_says_so(quick, repo, capsys):
    subprocess.run(["git", "-C", str(repo), "branch", "-D", "french-rules"], check=True, capture_output=True)
    r = Runner()
    _, out = go(quick, repo, capsys, r)
    assert r.ran("tests/test_autostart.py")
    assert any("没认出" in line and "french-rules" in line for line in out)


@pytest.mark.parametrize("name, text", [("src/workbench/a.py", "def f(:\n"), ("web/x.js", "export const x = (1;\n")])
def test_real_syntax_error_is_caught_with_file_and_line(quick, repo, name, text):
    (repo / name).write_text("\n" + text, encoding="utf-8")
    steps = {n: c for n, c in quick.syntax_steps(str(repo))}
    bad = {n: out for n, c in steps.items() for rc, out in [quick.check._run_cmd(
        [sys.executable, *c[3:]] if c[0] == "uv" else c, str(repo), None)] if rc}
    assert len(bad) == 1
    out = "".join(bad.values())
    assert name in out and "SyntaxError" in out and re.search(r"line 2|:2\b", out)


PUBLIC_EXCLUDED_SLOW = {"tests/test_autostart.py"}


def test_names_in_the_slow_lists_still_exist(quick):
    optional = set() if (ROOT / "tools/publish-exclude.txt").exists() else PUBLIC_EXCLUDED_SLOW
    for f in quick.SLOW:
        assert f in optional or (ROOT / f).exists(), f
    f, name = quick.END_TO_END.split("::")
    assert f"def {name}(" in (ROOT / f).read_text(encoding="utf-8")


def test_python_test_with_a_bom_or_that_cannot_be_parsed_is_not_missed(quick, repo):
    for name, text in {"test_b.py": "\ufefffrom workbench import a\n", "test_c.py": "def (:\n"}.items():
        (repo / "tests" / name).write_text(text, encoding="utf-8")
    assert quick.match_tests(str(repo), {"src/workbench/a.py"}) == ({f"tests/test_{x}.py" for x in ("a", "autostart", "b", "c")}, [])
    assert quick.match_tests(str(repo), {"web/没人用.js"}) == ({"tests/test_c.py"}, ["web/没人用.js"])  # 读不懂的不算认出了谁在用


def _make_public_copy(dest: Path) -> None:
    """在临时目录放一份公开版仓库副本：按 tools/publish-exclude.txt 去掉文件。"""
    exclude_file = ROOT / "tools/publish-exclude.txt"
    raw_rules = [
        ln.strip() for ln in exclude_file.read_text(encoding="utf-8").splitlines()
        if ln.strip() and not ln.strip().startswith("#")
    ]
    exact = {r for r in raw_rules if not r.endswith("/")}
    dirs = tuple(r for r in raw_rules if r.endswith("/"))
    tracked = subprocess.run(
        ["git", "-C", str(ROOT), "-c", "core.quotePath=false", "ls-files"],
        check=True, capture_output=True, text=True, encoding="utf-8",
    ).stdout.splitlines()
    for rel in tracked:
        if rel in exact or rel.startswith(dirs):
            continue
        src = ROOT / rel
        if not src.is_file():
            continue
        dst = dest / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
    for args in (
        ["init", "-q", "-b", "french-rules"],
        ["config", "user.name", "T"],
        ["config", "user.email", "t@example.com"],
        ["add", "."],
        ["commit", "-q", "-m", "public"],
    ):
        subprocess.run(["git", "-C", str(dest), *args], check=True, capture_output=True)


def test_public_copy_passes_check_quick_and_still_catches_other_missing_slow(tmp_path):
    """公开版去掉 publish-exclude.txt 里的文件（含 tests/test_autostart.py）后：本文件全部测试应通过；再缺别的慢测试或本机有清单时缺 autostart 仍要红。"""
    if not (ROOT / "tools/publish-exclude.txt").exists():
        pytest.skip("仅本机含排除清单时构建公开版副本")
    pub = tmp_path / "public"
    pub.mkdir()
    _make_public_copy(pub)
    assert not (pub / "tools/publish-exclude.txt").exists()
    assert not (pub / "tests/test_autostart.py").exists()

    env = {**os.environ, "PYTHONPATH": str(pub)}
    run_all = subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "-o", "addopts=", str(pub / "tests/test_check_quick.py")],
        cwd=pub, env=env, capture_output=True, text=True, timeout=60,
    )
    assert run_all.returncode == 0, run_all.stdout + run_all.stderr

    # 公开版里再删别的慢测试（tests/test_testmode.py），照样必须红
    testmode_path = pub / "tests/test_testmode.py"
    saved_testmode = testmode_path.read_bytes()
    testmode_path.unlink()
    run_missing_other = subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "-o", "addopts=",
         f"{pub / 'tests/test_check_quick.py'}::test_names_in_the_slow_lists_still_exist"],
        cwd=pub, env=env, capture_output=True, text=True, timeout=30,
    )
    assert run_missing_other.returncode == 1, run_missing_other.stdout + run_missing_other.stderr

    # 恢复 test_testmode.py，但补回 publish-exclude.txt（本机形态）而仍缺 test_autostart.py，照样必须红
    testmode_path.write_bytes(saved_testmode)
    (pub / "tools/publish-exclude.txt").write_text("tests/test_autostart.py\n", encoding="utf-8")
    run_local_missing = subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "-o", "addopts=",
         f"{pub / 'tests/test_check_quick.py'}::test_names_in_the_slow_lists_still_exist"],
        cwd=pub, env=env, capture_output=True, text=True, timeout=30,
    )
    assert run_local_missing.returncode == 1, run_local_missing.stdout + run_local_missing.stderr
