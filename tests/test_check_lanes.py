"""check.py 分路跑：不超过几路、单独的真单独、内存不够退回一路；哪一路红了、卡了、起不来都要红；长测试分份一条不少；按停不留下子进程。"""
from collections import Counter
import importlib.util
import os
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("workbench_tools_check_lanes", ROOT / "tools" / "check.py")
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)
SOLO = list(check.SOLO)[:2]


def lanes(names, room=lambda _: True, act=lambda name: None):
    """跑一遍，返回 (结果, 每项的起止, 同时最多几项)。"""
    spans, now, most, lock = {}, set(), [0], threading.Lock()

    def run(name, cmd):
        with lock:
            assert name not in now and name not in spans, f"{name} 跑了两遍"
            now.add(name)
            most[0] = max(most[0], len(now))
        start = time.monotonic()
        try:
            time.sleep(0.05)
            rc = act(name) or 0
        finally:
            with lock:
                now.discard(name)
                spans[name] = start, time.monotonic()
        return check.CheckResult(name, "fail" if rc else "pass")

    return check.run_lanes([(n, [n]) for n in names], run, room), spans, most[0]


def test_lanes_overlap_up_to_the_limit_and_solo_steps_never_do():
    names, asked = ["a", SOLO[0], "b", "c", SOLO[1], "d", "e"], []
    results, spans, most = lanes(names, room=lambda mine: asked.append(len(mine)) or True)
    assert [r.name for r in results] == names and {r.status for r in results} == {"pass"} and most == check.LANES
    assert max(asked) < check.LANES  # 每一路都是真要开的那一刻才看内存，不是一开头全看完
    for s in SOLO:
        for other in set(names) - {s}:
            assert spans[s][0] >= spans[other][1] or spans[s][1] <= spans[other][0], (s, other)


def test_no_room_means_one_lane_but_everything_still_runs():
    asked = []
    results, _, most = lanes("abcd", room=lambda mine: asked.append(mine))
    assert most == 1 and len(results) == 4 and asked


def test_longest_starts_first():
    long = max(check.SECONDS, key=check.SECONDS.get)
    _, spans, _ = lanes(["a", "b", "c", "d", long], room=lambda _: False)
    assert min(spans, key=lambda n: spans[n][0]) == long


def test_room_uses_the_queue_threshold_and_holds_back_for_lanes_that_just_started(monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "tools"))
    import check_slot
    phys, commit = (need + peak for need, peak in zip(check_slot.MEMORY, check_slot.PEAK["full"]))
    monkeypatch.setattr(check_slot, "_running", lambda: {})
    monkeypatch.setattr(check_slot, "memory_gb", lambda: (phys, commit))
    assert check._room([5]) and check._room([999, 999])
    assert not check._room([5, 5])
    monkeypatch.setattr(check_slot, "memory_gb", lambda: (check_slot.MEMORY[0], check_slot.MEMORY[1] - 0.1))
    assert not check._room([999])

    def broken():
        raise OSError
    monkeypatch.setattr(check_slot, "memory_gb", broken)
    assert not check._room([999])


@pytest.mark.parametrize("at", [0, 3, 6])
@pytest.mark.parametrize("how", ["red", "crash"])
def test_one_bad_lane_is_red_wherever_it_is(at, how):
    names = ["a", "b", "c", "d", "e", *SOLO]

    def act(name):
        if name == names[at]:
            if how == "crash":
                raise OSError("坏在这")
            return 1
    results, *_ = lanes(names, act=act)
    assert [r.name for r in results if r.status != "pass"] == [names[at]]
    assert check.evaluate(results)[0] == check.EXIT_FAIL


def test_hung_and_unstartable_steps_are_red_through_the_whole_check(tmp_path, monkeypatch):
    monkeypatch.setattr(check, "STEP_TIMEOUT", 1.5)
    ok, hang = [sys.executable, "-c", ""], [sys.executable, "-c", "import time; time.sleep(60)"]
    steps = [], [("好的", ok), ("卡住", hang), ("起不来", ["没有这个程序"]), ("也好", ok)]
    results, code, summary, _ = check.run_checks(str(tmp_path), steps=steps, room=lambda _: True, has_config=lambda: False, is_web_changed=lambda _r: False)
    assert code == check.EXIT_FAIL
    assert {r.name: r.status for r in results if r.required} == {"好的": "pass", "卡住": "fail", "起不来": "fail", "也好": "pass"}
    assert "卡住" in summary and "起不来" in summary


NAMES = ["一", "两个", "abc", "带空格 的 名字", "重名", "重名", "带/斜杠(括号)", "😀表情", "换\\n行", "五个字的名", "连点两下", "再连点", "<root>x"]


@pytest.mark.parametrize("n, word", [(2, ""), (3, ""), (3, "连点")])
def test_split_file_runs_every_test_exactly_once(tmp_path, monkeypatch, n, word):
    f, log = tmp_path / "x.test.mjs", tmp_path / "log"
    f.write_text("import test from 'node:test';import fs from 'node:fs';const log=n=>fs.appendFileSync(process.env.LOG,JSON.stringify(n)+'\\n');"
                 + "".join(f"test('{x}',()=>log('{x}'));" for x in NAMES)
                 + "test('有子项',async t=>{log('有子项');await t.test('子一',()=>log('子一'));await t.test('子二二',()=>log('子二二'))});test(()=>log('匿名'));", encoding="utf-8")
    monkeypatch.setitem(check.SPLIT, "node x.test.mjs", (n, word))
    cmd = ["node", "--test", str(f)]

    def ran(cmds):
        log.write_text("", encoding="utf-8")
        for c in cmds:
            subprocess.run(c, env={**os.environ, "LOG": str(log)}, check=True, capture_output=True)
        return Counter(log.read_text(encoding="utf-8").splitlines())

    parts = check.split_long([("node x.test.mjs", cmd)])
    assert len(parts) == n + bool(word)
    assert ran(c for _, c in parts) == ran([cmd]) and sum(ran([cmd]).values()) == len(NAMES) + 4
    if word:
        assert set(ran([parts[-1][1]])) == {'"连点两下"', '"再连点"'}


def test_named_steps_exist_and_each_solo_one_says_why():
    names = {name for name, _ in check.split_steps(str(ROOT))[1]}
    if not (ROOT / "tools/publish-exclude.txt").exists():  # 公开版去掉了本机页的测试：名单里点名的文件没了就不查；本仓库里一个都不放过
        names |= {n for n in (*check.SOLO, *check.SPLIT, *check.SECONDS) if (m := re.search(r"\w+\.test\.mjs", n)) and not (ROOT / "tests" / m[0]).exists()}
    assert set(check.SOLO) <= names
    assert all(len(why) > 10 for why in check.SOLO.values())
    whole = {n.split("（")[0] for n in names}
    assert {*check.SPLIT, *check.SECONDS} <= whole | names


@pytest.mark.skipif(os.name != "nt", reason="作业对象只有 Windows 有")
def test_killing_the_check_takes_grandchildren_with_it(tmp_path):
    beat = tmp_path / "beat"
    child = f"import time\nwhile True:\n    open({str(beat)!r}, 'a').write('x'); time.sleep(0.05)"
    script = f"import sys, subprocess; sys.path.insert(0, {str(ROOT / 'tools')!r}); import check; check.die_together()\n" \
             f"check._run_cmd([sys.executable, '-c', 'import subprocess, sys; subprocess.run([sys.executable, \"-c\", sys.argv[1]])', {child!r}], {str(tmp_path)!r}, None)"
    # 用本体不用虚拟环境的壳：壳自己会带走一层，绑没绑就看不出来了
    p = subprocess.Popen([sys._base_executable, "-c", script])
    for _ in range(200):
        if beat.exists():
            break
        time.sleep(0.05)
    assert beat.exists()
    p.kill()
    p.wait(10)
    time.sleep(0.5)
    size = beat.stat().st_size
    time.sleep(0.5)
    assert beat.stat().st_size == size


def run_cmd(*cmd, cwd, timeout=60):
    rc, text = check._run_cmd(list(cmd), str(cwd), {**os.environ, "PYTHONUTF8": "1"}, timeout)
    saved = Path(text.splitlines()[-1].removeprefix("完整输出："))
    return rc, text, saved.read_text(encoding="utf-8")


def test_red_node_items_come_first_with_their_assertion_even_when_buried(tmp_path):
    (tmp_path / "x.test.mjs").write_text(
        "import test from 'node:test';import assert from 'node:assert/strict';test('坏的甲',()=>assert.equal(1,2,'甲不对'));"
        "test('套',async t=>{await t.test('里面坏',()=>assert.fail('乙不对'))});test('以后修',{todo:true},()=>assert.fail('丙'));"
        "for(let i=0;i<40;i++)test('好的'+i,()=>{});test('卡住',{timeout:20},()=>new Promise(r=>setTimeout(r,200)));", encoding="utf-8")
    rc, text, full = run_cmd("node", "--test", "x.test.mjs", cwd=tmp_path)
    red = text.split("末尾几行")[0]
    assert rc == 1 and red.startswith("not ok 1 - 坏的甲")
    assert all(x in red for x in ("甲不对", "里面坏", "乙不对", "卡住", "timed out after 20ms", "x.test.mjs:1:"))
    assert "以后修" not in red and "好的" not in red
    assert "ok 20 - 好的" in full and "# fail" in full


def test_red_pytest_items_show_the_assertion_and_how_many_never_ran(tmp_path):
    (tmp_path / "test_x.py").write_text(
        "import pytest\ndef test_a(): pass\n@pytest.mark.parametrize('x', range(5))\ndef test_b(x): assert x < 1, '乙不对' * 30\n"
        "@pytest.mark.skip\ndef test_c(): pass\n@pytest.mark.browser\ndef test_d(): pass\n", encoding="utf-8")
    pytest_cmd = [sys.executable, *dict(check.build_base_steps(str(tmp_path)))["pytest"][3:]]
    rc, text, _ = run_cmd(*pytest_cmd, "-m", "not browser", "test_x.py", cwd=tmp_path)
    assert rc == 1 and text.startswith("FAILED test_x.py::test_b[1]")
    assert "乙不对" * 30 in text.split("末尾几行")[0]
    assert "还有 4 条没跑" in text  # 选中 7 条：过 2、红 1


def test_timeout_keeps_what_was_printed_before_it_hung(tmp_path):
    rc, text, full = run_cmd(sys.executable, "-c", "import time; print('卡住' + '前', flush=True); time.sleep(60)", cwd=tmp_path, timeout=2)
    assert rc == 1 and text.startswith("命令执行超时") and "卡住前" in text and "卡住前" in full


def test_keys_in_the_environment_are_neither_printed_nor_saved(tmp_path):
    env = {**os.environ, "PYTHONUTF8": "1", "XX_API_KEY": "abcdef-123456", "XX_PASS": "abc"}
    code = "import os; k = os.environ['XX_API_KEY']; print('值', k); print({'XX_API_KEY': k[:9] + '...'}); print('XX_PASS=' + 'abc'); print('abc 照旧')"
    _, text = check._run_cmd([sys.executable, "-c", code], str(tmp_path), env)
    saved = Path(text.splitlines()[-1].removeprefix("完整输出：")).read_text(encoding="utf-8")
    for out in (text, saved.split("\n\n", 1)[1]):
        assert "abcdef" not in out and "XX_PASS=***" in out and "abc 照旧" in out


def test_long_pytest_files_get_their_own_part_and_no_file_is_lost_or_run_twice():
    slow, normal, parts = check.split_pytest(str(ROOT))
    assert set(check.HEAVY) <= set(normal)
    named = [a for _, args in parts for a in args if a.startswith("tests/") and "::" not in a]
    rest = [a.removeprefix("--ignore=") for a in parts[-1][1] if a.startswith("--ignore=")]
    assert len(named) == len(set(named)) and sorted(rest) == sorted([*named, *slow])  # 最后一份跑剩下的：别处点了名的它都不跑
    assert all([f for f in args if f in normal] == [h] for h in check.HEAVY for name, args in parts if name == f"pytest {h}")
    assert {f"pytest {h}" for h in check.HEAVY} <= {name for name, _ in parts}
