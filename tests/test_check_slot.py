"""tools/check_slot.py：全机的检查排队跑。名额目录都用临时的，不碰真的；内存读数用假的，机器忙的时候也能测。"""
import importlib.util
import os
import re
import runpy
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(os.name != "nt", reason="只在 Windows 上排队")

TOOLS = Path(__file__).resolve().parents[1] / "tools"
PY = getattr(sys, "_base_executable", sys.executable)  # .venv 的 python 是个外壳，会再起一层；要对 PID、要强杀，得直接起本体
FAKE_MEMORY = ("import os, sys; sys.path.insert(0, sys.argv.pop(1)); import check_slot; "
               "check_slot.memory_gb = lambda: tuple(map(float, os.environ.get('FAKE_GB', '99 99').split())); ")
SLOT = [PY, "-c", FAKE_MEMORY + "sys.exit(check_slot.main())", str(TOOLS)]
HOLD = [PY, "-c", "import os; print('在跑', os.getpid(), flush=True); input()"]  # 跑到有人往 stdin 写一行为止
# 旧版脚本领名额的做法：不排号，挨个试锁，试到为止
OLD = """import msvcrt, os, subprocess, sys, time
kind, n, cmd = sys.argv[1], {"full": 1, "quick": 2}[sys.argv[1]], sys.argv[2:]
home = os.environ["WORKBENCH_CHECK_DIR"]
os.makedirs(home, exist_ok=True)
def grab():
    for i in range(n):
        fd = os.open(os.path.join(home, f"{kind}-{i}.lock"), os.O_RDWR | os.O_CREAT | os.O_BINARY)
        os.lseek(fd, 1 << 20, os.SEEK_SET)
        try:
            msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
        except PermissionError:
            os.close(fd)
            continue
        os.lseek(fd, 0, os.SEEK_SET)
        os.write(fd, f"旧区（PID {os.getpid()}，{time.strftime('%H:%M:%S')} 开始）".encode().ljust(512))
        return True
while not grab():
    time.sleep(0.1)
sys.exit(subprocess.run(cmd).returncode)"""


def entry(script):
    """在工作区里跑 tools/ 下的检查，走真的命令行入口，只有内存读数是假的：真的不够时会靠内存闸得到 75，测不到排队。"""
    return [PY, "-c", FAKE_MEMORY + f"import runpy; runpy.run_path('tools/{script}', run_name='__main__')", "tools"]


def assert_gave_up(line, at_least):
    """最后一行一字不差；秒数不能少于上限，忙的时候可以多一点。"""
    m = re.fullmatch(r"没轮到，这次没查（退出码 75）：等了 (\d+) 秒。不算通过，也不算没过", line)
    assert m and at_least <= int(m[1]) <= at_least + 20, line


@pytest.fixture
def env(tmp_path):
    clean = {k: v for k, v in os.environ.items() if k != "WORKBENCH_CHECK_SLOT"}  # 这份测试自己可能就在 check.py 里跑
    return {**clean, "WORKBENCH_CHECK_DIR": str(tmp_path / "slots"), "PYTHONUTF8": "1"}


@pytest.fixture
def start(tmp_path, env):
    """在名叫「甲区」的工作区里起一份，测完全部收掉。"""
    (tmp_path / "甲区" / ".git").mkdir(parents=True)
    started = []

    def go(*args, cmd=HOLD, gb="99 99", old=False):
        line = [PY, "-c", OLD, *args, *cmd] if old else [*SLOT, *args, "--", *cmd]
        started.append(subprocess.Popen(line, cwd=tmp_path / "甲区", env={**env, "FAKE_GB": gb}, encoding="utf-8",
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                        # 从正常优先级起：在 check.py 里跑时外层已经低了，不写这个，不降也测不出来
                                        creationflags=subprocess.NORMAL_PRIORITY_CLASS))
        return started[-1]

    yield go
    for p in started:
        p.kill()  # 名额先放
        p.stdin.close()  # 里面那条命令读到头，自己退
        p.stdout.close()
        p.wait()


@pytest.fixture
def slot(monkeypatch, env):
    monkeypatch.setenv("WORKBENCH_CHECK_DIR", env["WORKBENCH_CHECK_DIR"])
    monkeypatch.delenv("WORKBENCH_CHECK_SLOT", raising=False)
    spec = importlib.util.spec_from_file_location("check_slot", TOOLS / "check_slot.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def running(p):
    """等到它里面的命令跑起来。"""
    line = p.stdout.readline()
    if not line.startswith("在跑"):
        p.kill()
        p.stdin.close()  # 里面的命令在等输入，不收掉下面就读不到头：该红的变成挂住
        pytest.fail(line + p.stdout.read())
    return int(line.split()[1])


def test_second_full_waits_says_who_is_ahead_then_starts_right_after(start):
    first = start("full")
    running(first)
    second = start("full", "--wait", "50")
    line = second.stdout.readline()
    assert re.search(rf"甲区（PID {first.pid}，\d\d:\d\d:\d\d 开始）.*已等 \d+ 秒", line), line
    time.sleep(1.5)
    assert second.poll() is None
    t = time.monotonic()
    first.communicate("\n")
    running(second)  # 中间没有再刷一行，不然这里读到的是排队那句
    assert time.monotonic() - t < 20


def test_three_quick_together_fourth_waits_and_full_is_counted_apart(start):
    three = [start("quick") for _ in range(3)]
    for p in three:
        running(p)
    fourth = start("quick", "--wait", "0")
    out = fourth.communicate()[0].splitlines()
    assert fourth.returncode == 75
    assert len(out) == 2 and all(f"PID {p.pid}，" in out[0] for p in three)
    assert_gave_up(out[1], 0)
    running(start("full", "--wait", "0"))


def queued(p):
    """等到它说在排队，返回那一行：这时号已经拿到了。"""
    line = p.stdout.readline()
    assert line.startswith("排队："), line
    return line


def test_first_come_first_served_and_a_killed_or_expired_one_does_not_block(start):
    holder = start("full")
    running(holder)
    killed = start("full")
    assert "在排" not in queued(killed)
    expired = start("full", "--wait", "5")
    assert "前面还有 1 份在排" in queued(expired)
    third = start("full", "--wait", "20")
    assert "前面还有 2 份在排" in queued(third)
    fourth = start("full", "--wait", "20")
    assert "前面还有 3 份在排" in queued(fourth)
    expired.wait()
    assert expired.returncode == 75
    killed.kill()  # 强杀队首
    killed.wait()
    holder.kill()  # 强杀正在跑的
    holder.wait()
    running(third)
    late = start("full", "--wait", "0")
    assert "前面还有 1 份在排" in queued(late)  # 第四份还在排，没越过第三份
    third.communicate("\n")
    running(fourth)


def test_head_short_of_memory_is_not_overtaken(start):
    head = start("quick", gb="1 1")
    assert "内存不够" in queued(head)
    later = start("quick", "--wait", "2")
    out = later.communicate()[0].splitlines()
    assert later.returncode == 75 and "前面还有 1 份在排" in out[0], out
    running(start("full", "--wait", "0"))  # 整套另排
    head.kill()
    head.wait()
    running(start("quick", "--wait", "0"))


def test_started_together_only_as_many_as_memory_holds(start):
    """读数够 3 份的门槛，但刚开跑的还没用上内存：只能放 2 份。"""
    together = [start("quick", "--wait", "1", gb="6 8") for _ in range(4)]
    first = [p.stdout.readline() for p in together]
    went = [p for p, line in zip(together, first) if line.startswith("在跑")]
    gave_up = [p for p in together if p not in went and p.wait(timeout=30) == 75]
    assert (len(went), len(gave_up)) == (2, 2), first


def test_killed_while_holding_the_gate_does_not_block(start, env):
    running(start("full"))  # 先把目录建好
    code = ("import msvcrt, os, sys; fd = os.open(sys.argv[1], os.O_RDWR | os.O_CREAT); "
            "msvcrt.locking(fd, msvcrt.LK_NBLCK, 1); print('锁上了', flush=True); input()")
    p = subprocess.Popen([PY, "-c", code, os.path.join(env["WORKBENCH_CHECK_DIR"], "queue.lock")], env=env,
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8")
    try:
        assert p.stdout.readline() == "锁上了\n"
        waiting = start("quick")
        assert "别人正在领名额" in queued(waiting)
    finally:
        p.kill()
        p.communicate()
    running(waiting)


def test_old_and_new_scripts_mixed_all_finish_and_never_share_a_slot(start):
    """各自打印起止时刻，不写公共文件：Windows 上几个进程同时追加会互相盖掉。"""
    code = "import time; a = time.time_ns(); time.sleep(0.2); print('段', a, time.time_ns())"
    procs = [start("quick", cmd=[PY, "-c", code], old=i % 2 == 0) for i in range(10)]
    outs = [p.communicate(timeout=60)[0] for p in procs]
    assert [p.returncode for p in procs] == [0] * 10
    spans = [tuple(map(int, re.search(r"段 (\d+) (\d+)", o).groups())) for o in outs]
    assert max(sum(a <= t < b for a, b in spans) for t, _ in spans) <= 3


def test_waits_for_an_old_holder_and_old_waits_for_a_new_one(start):
    old = start("full", old=True)
    running(old)
    new = start("full")
    assert f"前面是 旧区（PID {old.pid}，" in queued(new)
    old.communicate("\n")
    running(new)
    old = start("full", old=True)
    time.sleep(0.5)
    assert old.poll() is None
    new.communicate("\n")
    running(old)


def test_killed_holder_frees_the_slot_even_if_its_child_lives_on(start):
    first = start("full")
    child = running(first)
    first.kill()
    first.wait()
    running(start("full", "--wait", "10"))
    os.kill(child, signal.SIGTERM)  # 还活着才杀得到，不然这里报错


def test_gives_up_with_75_after_the_wait_limit(start):
    running(start("full"))
    p = start("full", "--wait", "2")
    out = p.communicate()[0].splitlines()
    assert p.returncode == 75
    assert "甲区" in out[-2]
    assert_gave_up(out[-1], 2)


def test_child_of_a_holder_does_not_queue_again(start):
    """check.py 跑 pytest、pytest 里又起一份检查：再领就是自己等自己。"""
    p = start("full", cmd=[*SLOT, "full", "--wait", "0", "--", PY, "-c", "print('里面那份跑了')"])
    assert p.communicate()[0] == "里面那份跑了\n"
    assert p.returncode == 0


@pytest.mark.parametrize("code", [0, 1, 3, 75, 0xC0000005])
def test_wrapped_exit_code_comes_back_unchanged(start, code):
    p = start("quick", cmd=[PY, "-c", f"import ctypes; ctypes.windll.kernel32.ExitProcess(ctypes.c_uint({code}))"])
    assert p.communicate()[0] == ""
    assert p.returncode == code


def test_holder_and_its_children_run_below_normal(start):
    show = "import ctypes; k = ctypes.windll.kernel32; print(k.GetPriorityClass(ctypes.c_void_p(-1)))"
    assert start("quick", cmd=[PY, "-c", show]).communicate()[0].strip() == str(subprocess.BELOW_NORMAL_PRIORITY_CLASS)


def test_low_memory_waits_and_enough_memory_runs(slot, monkeypatch, capsys):
    phys, commit = slot.MEMORY
    readings = [(phys - 0.1, commit), (phys, commit - 0.1), (phys, commit)]
    monkeypatch.setattr(slot, "memory_gb", lambda: readings.pop(0))
    monkeypatch.setattr(slot.time, "sleep", lambda _s: None)
    os.close(slot.claim("full", "甲区", 60))
    assert readings == []
    assert "内存不够" in capsys.readouterr().out


def test_needs_4g_of_free_physical_memory(slot, monkeypatch, capsys):
    monkeypatch.setattr(slot, "memory_gb", lambda: (3.5, 99))
    with pytest.raises(SystemExit) as e:
        os.close(slot.claim("full", "甲区", 0))
    assert e.value.code == 75
    assert "空闲 3.5G（要 4G）" in capsys.readouterr().out
    monkeypatch.setattr(slot, "memory_gb", lambda: (4, 99))
    os.close(slot.claim("full", "甲区", 0))


def claims(slot, monkeypatch, kind, gb):
    monkeypatch.setattr(slot, "memory_gb", lambda: gb)
    try:
        return slot.claim(kind, "甲区", 0)
    except SystemExit as e:
        assert e.code == 75
        return None


def test_third_quick_needs_spare_memory_even_when_a_lower_slot_is_free(slot, monkeypatch, capsys):
    monkeypatch.setattr(slot, "RAMP", 0)
    fds = [claims(slot, monkeypatch, "quick", (4, 5)) for _ in range(2)]
    assert None not in fds
    assert claims(slot, monkeypatch, "quick", (5.9, 99)) is None
    assert "空闲 5.9G（要 6G）、还能提交 99.0G（要 8G）" in capsys.readouterr().out
    assert claims(slot, monkeypatch, "quick", (99, 7.9)) is None
    fds.append(claims(slot, monkeypatch, "quick", (6, 8)))
    assert fds[2] is not None
    os.close(fds[0])  # 空出来的是 quick-0，但还有两份在跑
    assert claims(slot, monkeypatch, "quick", (5.9, 7.9)) is None
    os.close(fds[1])
    os.close(claims(slot, monkeypatch, "quick", (4, 5)))
    os.close(fds[2])


def test_just_started_ones_keep_their_peak_reserved(slot, monkeypatch, capsys):
    full = claims(slot, monkeypatch, "full", (4, 5))
    assert claims(slot, monkeypatch, "quick", (5.2, 99)) is None
    assert "空闲 3.9G（要 4G）" in capsys.readouterr().out
    assert claims(slot, monkeypatch, "quick", (99, 7.1)) is None
    os.close(claims(slot, monkeypatch, "quick", (5.4, 7.3)))
    monkeypatch.setattr(slot, "RAMP", 0)  # 过了预留时间，读数里已经有它了
    os.close(claims(slot, monkeypatch, "quick", (4, 5)))
    os.close(full)


@pytest.mark.parametrize("now, info, fresh", [
    ("12:00:30", "甲区（PID 1，12:00:00 开始）", True), ("12:02:00", "甲区（PID 1，12:00:00 开始）", False),
    ("00:00:10", "甲区（PID 1，23:59:50 开始）", True), ("12:00:00", "刚开始的一份", True)])
def test_start_time_is_read_from_the_lock_file(slot, monkeypatch, now, info, fresh):
    monkeypatch.setattr(slot.time, "localtime", lambda: time.strptime(now, "%H:%M:%S"))
    assert slot._just_started(info) is fresh


@pytest.mark.parametrize("error", [OSError, KeyboardInterrupt])
def test_number_is_given_up_when_waiting_breaks_off(slot, monkeypatch, error):
    """排着队出错会不排队直接跑，进程还在：号不放，后面的要等它整份跑完。"""
    def broken(_s):
        raise error
    with monkeypatch.context() as m:
        m.setattr(slot, "memory_gb", lambda: (0, 0))
        m.setattr(slot.time, "sleep", broken)
        with pytest.raises(error):
            slot.claim("quick", "甲区", 60)
    os.close(claims(slot, monkeypatch, "quick", (99, 99)))


def test_low_memory_until_the_limit_is_also_75_with_the_reason(slot, monkeypatch, capsys):
    monkeypatch.setattr(slot, "memory_gb", lambda: (0.5, 0.5))
    with pytest.raises(SystemExit) as e:
        slot.claim("quick", "甲区", 0)
    assert e.value.code == 75
    out = capsys.readouterr().out.splitlines()
    assert "内存不够" in out[-2]
    assert_gave_up(out[-1], 0)


def test_repeats_the_waiting_line_once_a_minute(slot, monkeypatch, capsys):
    now = [0.0]
    monkeypatch.setattr(slot.time, "monotonic", lambda: now[0])
    monkeypatch.setattr(slot.time, "sleep", lambda s: now.__setitem__(0, now[0] + s))
    monkeypatch.setattr(slot, "memory_gb", lambda: (0, 0))
    with pytest.raises(SystemExit):
        slot.claim("full", "甲区", 150)
    waited = re.findall(r"已等 (\d+) 秒", capsys.readouterr().out)
    assert waited == ["0", "60", "120", "150"]


def _raise(*_a):
    raise OSError("坏了")


@pytest.mark.parametrize("broken", ["目录建不了", "没有 LOCALAPPDATA", "锁文件打不开", "排号文件打不开", "锁文件写不进", "读内存失败"])
def test_queue_errors_are_one_line_and_the_check_goes_on(slot, monkeypatch, capsys, tmp_path, broken):
    lowered = []
    monkeypatch.setattr(slot, "memory_gb", _raise if broken == "读内存失败" else lambda: (99, 99))
    monkeypatch.setattr(slot, "lower_priority", lambda: lowered.append(1))
    if broken == "目录建不了":
        (tmp_path / "slots").write_text("", encoding="utf-8")
    elif broken == "没有 LOCALAPPDATA":
        monkeypatch.delenv("WORKBENCH_CHECK_DIR")
        monkeypatch.delenv("LOCALAPPDATA")
    elif broken == "锁文件打不开":  # 也是 PermissionError，不能当成被别人锁着
        (tmp_path / "slots" / "full-0.lock").mkdir(parents=True)
    elif broken == "排号文件打不开":
        (tmp_path / "slots" / "queue.lock").mkdir(parents=True)
    elif broken == "锁文件写不进":
        monkeypatch.setattr(slot.os, "write", _raise)
    monkeypatch.setenv("WORKBENCH_CHECK_SLOT", "")  # enter 会改它，测完还原
    slot.enter("full", str(tmp_path), 0)
    out = capsys.readouterr().out.splitlines()
    assert len(out) == 1 and out[0].startswith("排队出错，这次不排队"), out
    assert lowered == [1] and os.environ["WORKBENCH_CHECK_SLOT"] == "1"


def test_real_memory_reading_is_sane(slot):
    phys, commit = slot.memory_gb()
    assert 0 < phys < 4096 and 0 < commit < 4096


# --- 两个检查的命令行入口 ---


@pytest.fixture
def fake_repo(tmp_path):
    """假工作区：脚本是真的，里面没有要跑的东西。没拦住也不会把整套检查跑起来。"""
    root = tmp_path / "乙区"
    (root / "tools").mkdir(parents=True)
    for f in TOOLS.glob("check*.py"):
        shutil.copy(f, root / "tools")
    return root


@pytest.mark.parametrize("script, kind", [("check.py", "full"), ("check_quick.py", "quick")])
def test_both_checks_queue_at_the_command_line(start, env, fake_repo, script, kind):
    holders = [start(kind) for _ in range(3 if kind == "quick" else 1)]
    for h in holders:
        running(h)
    r = subprocess.run([*entry(script), "--wait", "0"], cwd=fake_repo, env=env, capture_output=True, encoding="utf-8")
    assert r.returncode == 75, r.stdout + r.stderr
    out = r.stdout.splitlines()
    assert "前面是 甲区" in out[-2]
    assert_gave_up(out[-1], 0)


def test_changed_check_gives_back_its_quick_slot_before_queueing_for_the_full_one(start, env, fake_repo, slot):
    full, quick = start("full"), [start("quick") for _ in range(3)]
    for p in [full, *quick]:
        running(p)
    (fake_repo / ".gitignore").write_text("__pycache__/", encoding="utf-8")
    for args in (["init"], ["add", "."], ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-m", "init"]):
        subprocess.run(["git", "-C", str(fake_repo), *args], check=True, capture_output=True)
    (fake_repo / "tests").mkdir()
    (fake_repo / "tests/a.test.mjs").touch()
    p = subprocess.Popen([*entry("check.py"), "--changed", "HEAD", "--wait", "60"], cwd=fake_repo, env=env, encoding="utf-8", stdout=subprocess.PIPE)
    try:
        assert p.stdout.readline().count("甲区") == 3, "先排快速"
        (fake_repo / "pyproject.toml").touch()  # 排队时又改了管着整个仓库的
        for q in quick:
            q.communicate("\n")
        assert p.stdout.readline().count("甲区") == 1, "改排整套"
        assert [kind for kind, _ in slot._running()] == ["full"]
    finally:
        p.kill()
        p.stdout.close()


@pytest.mark.parametrize("script", ["check.py", "check_quick.py"])
def test_broken_queue_does_not_stop_the_check(env, git_repo, fake_repo, script):
    (git_repo / "slots").write_text("", encoding="utf-8")  # 名额目录的位置被一个文件占了
    r = subprocess.run(entry(script), cwd=fake_repo, env=env, capture_output=True, encoding="utf-8")
    out = r.stdout.splitlines()
    assert out[0].startswith("排队出错，这次不排队"), r.stdout + r.stderr
    summary = next(line for line in out if line.startswith("结论："))
    assert r.returncode == (0 if summary.startswith("结论：通过") else 1), r.stdout
    assert "Traceback" not in r.stderr


@pytest.mark.parametrize("script", ["check.py", "check_quick.py"])
def test_each_script_spells_out_the_wait_option(script):
    """收工钩子读脚本文本，靠带引号的 --wait 认它会不会排队；挪进 check_slot.py 就认不出，75 会被当成没过。"""
    assert '"--wait"' in (TOOLS / script).read_text(encoding="utf-8")


def test_check_killed_mid_run_frees_the_slot_and_takes_its_child_along(start, env, fake_repo):
    """收工钩子到点直接强杀 check.py，来不及收尾：下一份马上领到，它起的测试也跟着没，不留下浏览器。子进程还活着也领得到，见 test_killed_holder_…。"""
    (fake_repo / "tests").mkdir()
    (fake_repo / "tests" / "slow.test.mjs").write_text(
        "import fs from 'node:fs'; fs.writeFileSync('pid.tmp', `${process.pid} ${process.ppid}`); fs.renameSync('pid.tmp', 'pid.txt');\n"
        "await new Promise((r) => setTimeout(r, 60000));\n", encoding="utf-8")
    p = subprocess.Popen(entry("check.py"), cwd=fake_repo, env=env, stdout=subprocess.DEVNULL)
    pid_file = fake_repo / "pid.txt"
    try:
        while not pid_file.exists():
            assert p.poll() is None
            time.sleep(0.1)
        busy = start("full", "--wait", "0")
        assert f"乙区（PID {p.pid}，" in busy.communicate()[0]
        p.kill()  # Windows 上就是 TerminateProcess，finally 不会走
        p.wait()
        running(start("full", "--wait", "10"))
    finally:
        p.kill()
        pids = pid_file.read_text().split() if pid_file.exists() else []
        killed = [subprocess.run(["taskkill", "/F", "/PID", pid], capture_output=True).returncode for pid in pids]
    assert killed and killed[0] == 128  # 128＝没有这个进程：已经跟着没了


@pytest.mark.parametrize("script", ["check.py", "check_quick.py"])
@pytest.mark.parametrize("args", [["--wiat", "5"], ["--wai", "5"], ["--wait"], ["--wait", "-1"], ["--wait", "abc"], ["5"]])
def test_unknown_arguments_are_an_error(env, fake_repo, script, args):
    r = subprocess.run([PY, f"tools/{script}", *args], cwd=fake_repo, env=env, capture_output=True, encoding="utf-8")
    assert r.returncode == 64, r.stdout + r.stderr  # 0/1/2/3/75 都有别的意思
    assert "结论" not in r.stdout


@pytest.fixture
def git_repo(tmp_path):
    subprocess.run(["git", "init", str(tmp_path)], check=True, capture_output=True)
    subprocess.run(["git", "-C", str(tmp_path), "-c", "user.name=T", "-c", "user.email=t@example.com",
                    "commit", "--allow-empty", "-m", "init"], check=True, capture_output=True)
    return tmp_path


def test_quick_prints_only_known_lines_after_the_first_result(env, git_repo):
    """收工钩子靠这几种行分清「没跑完」和「真没过」：排队的话只能在所有步骤结果之前。"""
    (git_repo / "tests").mkdir()
    for name in ("test_a.py", "test_b.py"):  # 没有测试文件就分不出前两份
        (git_repo / "tests" / name).touch()
    code = """import runpy, sys; sys.path.insert(0, sys.argv[1]); import check, check_slot
readings = [(0, 0), (99, 99)]
check_slot.memory_gb = lambda: readings.pop(0)  # 先等一次再领到
check.ROOT = sys.argv[2]
check._run_cmd = lambda cmd, root, env, timeout=None: (1, "报错第一行\\n报错第二行") if cmd[0] == "node" else (0, "")
script = sys.argv[1] + "/check_quick.py"
sys.argv = [script]
runpy.run_path(script, run_name="__main__")"""
    r = subprocess.run([PY, "-c", code, str(TOOLS), str(git_repo)], env=env, capture_output=True, encoding="utf-8")
    assert r.returncode == 1, r.stderr
    lines = r.stdout.replace("\n报错第一行\n报错第二行\n", "\n").splitlines()
    first = next(i for i, line in enumerate(lines) if line[0] in "✓✗")
    assert any(line.startswith("排队：") for line in lines[:first])
    assert [line for line in lines[first:] if not re.match("[✓✗] |结论：|跳过：", line)] == []
    assert len(lines[first:]) == 7  # 五步、结论、跳过


def test_quick_time_limit_starts_after_the_slot(monkeypatch, git_repo):
    monkeypatch.syspath_prepend(str(TOOLS))
    for name in ("check", "check_slot"):
        monkeypatch.delitem(sys.modules, name, raising=False)
    import check
    import check_slot
    monkeypatch.setattr(sys, "argv", ["check_quick.py"])
    queued, real, limits = [0], time.monotonic, []
    monkeypatch.setattr(time, "monotonic", lambda: real() + queued[0])
    monkeypatch.setattr(check_slot, "enter", lambda *a: queued.__setitem__(0, 500))  # 排了 500 秒才轮到
    monkeypatch.setattr(check, "ROOT", str(git_repo))
    monkeypatch.setattr(check, "_run_cmd", lambda cmd, root, env, timeout=None: limits.append(timeout) or (0, ""))
    with pytest.raises(SystemExit) as e:
        runpy.run_path(str(TOOLS / "check_quick.py"), run_name="__main__")
    assert e.value.code == 0
    assert queued == [500] and limits and min(limits) > 200


def test_other_systems_import_and_skip_the_queue(env):
    code = ("import subprocess, sys, os; sys.modules['msvcrt'] = None; sys.path.insert(0, sys.argv[1]); os.name = 'posix'; "
            "import check_slot; check_slot.enter('full', '.', 0); print('没排队')")
    r = subprocess.run([PY, "-c", code, str(TOOLS)], env=env, capture_output=True, encoding="utf-8")
    assert r.stdout == "没排队\n", r.stderr
    assert not Path(env["WORKBENCH_CHECK_DIR"]).exists()


# --- 没写前缀也排队：真要开浏览器的领 quick，没指定文件的 pytest 领 full ---

OPEN = "import { launchHeadlessBrowser } from '../tools/browser_helper.mjs';\n"
NODE_FILES = {
    "tools/open.mjs": "import { launchHeadlessBrowser } from './browser_helper.mjs';\nconst b = await launchHeadlessBrowser('slot-t-'); await b.close();\n",
    # 开了、关了、再开：两个同时开，关掉再开一个
    "tools/many.mjs": "import { launchHeadlessBrowser as open } from './browser_helper.mjs';\n"
                      "for (const b of await Promise.all([open('slot-t-'), open('slot-t-')])) await b.close();\n"
                      "await open('slot-t-'); console.log('都开过了'); process.stdin.on('data', () => process.exit(0));\n",
    "tools/stay.mjs": "import { launchHeadlessBrowser } from './browser_helper.mjs';\nawait launchHeadlessBrowser('slot-t-'); setInterval(() => {}, 1000);\n",
    "tools/crash.mjs": "import { launchHeadlessBrowser } from './browser_helper.mjs';\nawait launchHeadlessBrowser('slot-t-'); throw new Error('测试崩了');\n",
    "tests/open.test.mjs": "import test from 'node:test';\n" + OPEN
                           + "let b; test.before(async () => { b = await launchHeadlessBrowser('slot-t-'); }, { timeout: 2000 });\n"
                             "test('开着', { timeout: 2000 }, () => {}); test.after(() => b.close());\n",
    "tests/inside.test.mjs": "import test from 'node:test';\n" + OPEN
                             + "test('自己开', { timeout: 6000 }, async () => { await (await launchHeadlessBrowser('slot-t-')).close(); });\n",
    "tests/hang.test.mjs": "import test from 'node:test';\n" + OPEN
                           + "test('卡住', { timeout: 2000 }, async () => { await launchHeadlessBrowser('slot-t-'); await new Promise(() => setTimeout(() => process.exit(), 20000)); });\n",
    "tests/plain.test.mjs": "import test from 'node:test';\nimport { sleep } from '../tools/browser_helper.mjs';\ntest('不开', async () => { await sleep(10); });\n",
}
SHOW = "def test_{0}():\n    from tools import check_slot\n    print('占着', sorted(check_slot._running()))\n"
PY_FILES = {"tests/test_a.py": SHOW.format("a"), "tests/test_b.py": "import pytest\n@pytest.mark.browser\n" + SHOW.format("web") + SHOW.format("b")}
NODE = shutil.which("node")
PYTEST = [sys.executable, "-m", "pytest", "-s", "-p", "no:cacheprovider"]


@pytest.fixture
def repo(tmp_path):
    """假工作区「丙区」：browser_helper.mjs、check_slot.py、conftest.py 都是真的，只换掉浏览器（一个只会睡的小程序）、内存读数、最多等多久。"""
    def copy(src, dst, *swaps):
        text = src.read_text(encoding="utf-8")
        for a, b in swaps:
            assert a in text, f"{src.name} 里找不到「{a}」，这里要跟着改"
            text = text.replace(a, b)
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_text(text, encoding="utf-8")

    root = tmp_path / "丙区"
    copy(TOOLS / "browser_helper.mjs", root / "tools" / "browser_helper.mjs",
         ("spawn(\n    exe,\n    [", 'spawn(\n    process.execPath,\n    ["-e", "setInterval(() => fs.existsSync(\'停\') && process.exit(), 200)", "--",'),
         ('{ stdio: "ignore" },\n  );', '{ stdio: "ignore", detached: true },\n  );'),  # 不跟着主进程没：强杀后它还活着
         ("const port = await waitDevtoolsPort(profile);", 'console.log("开了", browser.pid);\n    return { cdp, close };'))
    copy(TOOLS / "check_slot.py", root / "tools" / "check_slot.py",
         ('if __name__ == "__main__":', "memory_gb = lambda: tuple(map(float, os.environ.get('FAKE_GB', '99 99').split()))\n"
                                       "if 'FAKE_WAIT' in os.environ:\n    WAIT = dict.fromkeys(SLOTS, int(os.environ['FAKE_WAIT']))\n"
                                       'if __name__ == "__main__":'))
    copy(TOOLS.parent / "tests" / "conftest.py", root / "tests" / "conftest.py", ("@pytest.fixture(autouse=True)", "@pytest.fixture"))  # 那些保险要读 workbench，每份慢几秒
    copy(TOOLS.parent / "pyproject.toml", root / "pyproject.toml")
    (root / "tmp").mkdir()
    for name, text in {**NODE_FILES, **PY_FILES}.items():
        (root / name).write_text(text, encoding="utf-8")
    return root


@pytest.fixture
def bare(repo, env):
    """在「丙区」里直接起一条命令，不写前缀。测完连它开的假浏览器一起收掉。"""
    started = []

    def go(*cmd, **extra):
        more = {"ONE_SCREEN_BROWSER": PY, "TEMP": str(repo / "tmp"), "TMP": str(repo / "tmp"), "PATH": os.path.dirname(PY) + os.pathsep + env["PATH"], **extra}
        clean = {k: v for k, v in env.items() if not k.startswith("NODE_TEST")}
        started.append(subprocess.Popen([str(c) for c in cmd], cwd=repo, env={**clean, **more}, encoding="utf-8", errors="replace",
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT))
        return started[-1]

    yield go
    for p in started:
        p.kill()
        p.wait()
        p.stdin.close()
        p.stdout.close()  # 不读到底：万一有孤儿占着管道，会一直等
    (repo / "停").touch()  # 假浏览器看到就自己退


def until(p, word):
    """读到带 word 的那一行为止，返回读到的全部。"""
    got = ""
    while word not in got:
        line = p.stdout.readline()
        assert line, f"没等到「{word}」：\n{got}"
        got += line
    return got


def rest(p, limit=30):
    try:
        return p.communicate(timeout=limit)[0]
    except subprocess.TimeoutExpired:
        p.kill()
        pytest.fail(f"{limit} 秒还没完：\n{p.communicate()[0]}")


def fill(start, kind, n=None):
    held = [start(kind) for _ in range(n or {"full": 1, "quick": 3}[kind])]
    for p in held:
        running(p)
    return held


def eventually(check, what, limit=15):
    end = time.monotonic() + limit
    while not check():
        assert time.monotonic() < end, what
        time.sleep(0.1)


WAYS = {"node --test": [NODE, "--test", "tests/open.test.mjs"], "直接跑测试": [NODE, "tests/open.test.mjs"], "直接跑脚本": [NODE, "tools/open.mjs"],
        "pytest 指定文件": [*PYTEST, "tests/test_b.py"], "pytest 只挑一条": [*PYTEST, "tests/test_b.py::test_web"]}


def test_browser_waits_without_prefix_and_waiting_is_not_counted_in_the_time_limit(start, bare):
    """等的 5 秒比测试自己的 2 秒时限长：算进去就会报超时。"""
    held = fill(start, "quick")
    ways = {name: bare(*cmd) for name, cmd in WAYS.items()}
    said = {name: until(p, "排队：") for name, p in ways.items()}
    assert all("甲区（PID" in s and "开了" not in s and "占着" not in s for s in said.values()), said
    time.sleep(5)
    assert [name for name, p in ways.items() if p.poll() is not None] == []
    for h in held:
        h.communicate("\n")
    for name, p in ways.items():
        out = rest(p)
        assert p.returncode == 0 and ("开了" in out or "占着 [('quick'" in out), f"{name}\n{out}"


def test_time_limit_still_works_after_the_wait(start, bare):
    held = fill(start, "quick")
    p = bare(NODE, "--test", "tests/hang.test.mjs")
    until(p, "排队：")
    time.sleep(3)
    for h in held:
        h.communicate("\n")
    assert "开了" in until(p, "timed out after 2000ms")


@pytest.mark.parametrize("args", [[], ["tests"], ["."], ["tests/test_a.py", "tests/test_b.py"], ["-m", "not browser"]], ids=" ".join)
def test_whole_pytest_takes_the_full_slot(start, bare, args):
    """换个写法指到全部文件，也是整套。里面有带浏览器的也不再多领一个 quick。"""
    out = bare(*PYTEST, *args).communicate()[0]
    assert "passed" in out and set(re.findall(r"占着 (.*)", out)) == {"[('full', 0)]"}, out
    running(start("full"))
    p = bare(*PYTEST, *args, FAKE_WAIT="0")
    out = p.communicate()[0]
    assert p.returncode == 75 and "占着" not in out, out


def test_only_looking_at_the_whole_suite_does_not_queue(start, bare):
    fill(start, "full")
    fill(start, "quick")
    p = bare(*PYTEST, "--collect-only", FAKE_WAIT="0")
    out = p.communicate()[0]
    assert p.returncode == 0 and "排队" not in out, out


@pytest.mark.parametrize("cmd", [[NODE, "--test", "tests/plain.test.mjs"], [*PYTEST, "tests/test_a.py"], [*PYTEST, "tests/test_b.py", "-m", "not browser"],
                                 [NODE, "--test", "--test-name-pattern=没有这条", "tests/inside.test.mjs"]],
                         ids=["node", "pytest", "pytest 去掉带浏览器的", "node 没挑到开浏览器的"])
def test_named_files_without_a_browser_never_queue(start, bare, cmd):
    fill(start, "full")
    fill(start, "quick")
    p = bare(*cmd, FAKE_WAIT="0")
    out = p.communicate()[0]
    assert p.returncode == 0 and "排队" not in out, out


@pytest.mark.parametrize("cmd", [[NODE, "--test", "tests/open.test.mjs"], [NODE, "tools/open.mjs"], [*PYTEST, "tests/test_b.py"], PYTEST],
                         ids=["node --test", "脚本", "pytest", "整套 pytest"])
@pytest.mark.parametrize("kind", ["full", "quick"])
def test_already_in_the_queue_does_not_take_another(start, bare, kind, cmd):
    """外面那份就是最后一个名额：里面再领就是自己等自己。"""
    fill(start, "full" if kind == "quick" else "quick")
    if kind == "quick":
        fill(start, "quick", 2)
    p = bare(PY, "tools/check_slot.py", kind, "--", *cmd, FAKE_WAIT="0")
    out = p.communicate()[0]
    assert p.returncode == 0 and "排队" not in out and ("开了" in out or "占着" in out), out


def test_one_process_takes_one_slot_however_many_browsers(start, bare, slot):
    fill(start, "quick", 2)
    p = bare(NODE, "tools/many.mjs", FAKE_WAIT="0")
    out = until(p, "都开过了")
    assert out.count("开了") == 3 and "排队" not in out, out
    assert sum(info.startswith("丙区（") for info in slot._running().values()) == 1
    p.communicate("\n")
    assert p.returncode == 0


def test_several_files_in_one_run_take_one_each_and_never_deadlock(start, bare):
    """一次几个文件，每个开浏览器的文件各占一个；只剩一个名额时一个接一个，不会互相等死。"""
    fill(start, "quick", 2)
    p = bare(NODE, "--test", "tests/open.test.mjs", "tests/inside.test.mjs", "tests/plain.test.mjs")
    out = rest(p)
    assert p.returncode == 0 and out.count("开了") == 2, out


@pytest.mark.parametrize("name", ["node --test", "直接跑脚本", "pytest 指定文件"])
def test_no_turn_is_said_word_for_word_and_is_not_a_pass(start, bare, name):
    fill(start, "quick")
    p = bare(*WAYS[name], FAKE_WAIT="1")
    out = p.communicate()[0]
    line = next((x for x in out.splitlines() if "没轮到，这次没查" in x), out)
    assert_gave_up(line.removeprefix("# "), 1)  # node --test 接管道时每行前面加「# 」
    assert "开了" not in out and "占着" not in out, out
    if name == "node --test":  # 总的退出码是 node 自己定的，只能是 1；这个文件的是 75
        assert p.returncode == 1 and "exitCode: 75" in out, out
    else:
        assert p.returncode == 75 and "Traceback" not in out and "failed" not in out, out


@pytest.mark.parametrize("how", ["强杀", "崩掉"])
def test_dead_process_frees_the_slot_while_its_browser_lives_on(bare, slot, how):
    p = bare(NODE, "tools/stay.mjs" if how == "强杀" else "tools/crash.mjs")
    browser = int(re.search(r"开了 (\d+)", until(p, "开了"))[1])
    if how == "强杀":
        assert list(slot._running()) == [("quick", 0)]
        p.kill()
    try:
        p.wait(timeout=20)
        eventually(lambda: not slot._running(), "进程没了，名额还占着")
    finally:
        os.kill(browser, signal.SIGTERM)  # 还活着才杀得到，不然这里报错


def test_killed_while_waiting_leaves_nobody_in_the_queue(start, bare, slot):
    fill(start, "quick")
    p = bare(NODE, "tools/open.mjs")
    until(p, "排队：")
    queue = slot._open("queue.lock")

    def waiting():
        eventually(lambda: slot._lock(queue, slot.GATE), "闸门一直被占着")
        try:
            return slot._tickets(queue, slot.TICKETS["quick"], slot.TICKETS["quick"] + slot.SPAN)
        finally:
            slot._unlock(queue, slot.GATE)

    try:
        assert len(waiting()) == 1
        p.kill()
        eventually(lambda: not waiting(), "主进程没了，替它排队的还在")
    finally:
        os.close(queue)


@pytest.mark.parametrize("broken", ["目录建不了", "找不到 python"])
@pytest.mark.parametrize("name", ["node --test", "直接跑脚本"])
def test_broken_queue_does_not_stop_the_browser(bare, env, name, broken):
    extra = {}
    if broken == "目录建不了":
        Path(env["WORKBENCH_CHECK_DIR"]).write_text("", encoding="utf-8")
    else:
        extra["PATH"] = os.path.join(os.environ["SYSTEMROOT"], "System32")
    p = bare(*WAYS[name], **extra)
    out = p.communicate()[0]
    assert p.returncode == 0 and out.count("排队出错，这次不排队，直接跑：") == 1 and "开了" in out, out


def test_other_systems_open_the_browser_without_queueing(start, bare):
    fill(start, "quick")
    fake = "data:text/javascript,Object.defineProperty(process, 'platform', { value: 'linux' })"
    p = bare(NODE, "--import", fake.replace(" ", "%20"), "tools/open.mjs", FAKE_WAIT="0")
    out = p.communicate()[0]
    assert p.returncode == 0 and "排队" not in out and "开了" in out, out


def test_every_browser_goes_through_the_one_door():
    """自己起浏览器会绕过排队。另起带浏览器的脚本的测试要自己先领：等在子进程里会算进它的时限，几个子进程还会各领一个。"""
    root = TOOLS.parent
    files = [f for d in ("tools", "tests") for f in (root / d).rglob("*") if f.suffix in (".mjs", ".js", ".py", ".ps1", ".sh") and f != Path(__file__)]
    text = {f.relative_to(root).as_posix(): f.read_text(encoding="utf-8", errors="replace") for f in files}
    assert [f for f, t in text.items() if "remote-debugging-" in t] == ["tools/browser_helper.mjs"]
    opens = [f.split("/")[1] for f, t in text.items() if f.startswith("tools/") and f != "tools/browser_helper.mjs" and "launchHeadlessBrowser(" in t]
    spawns = [f for f, t in text.items() if f.endswith(".test.mjs") and "spawn(process.execPath" in t and any(o.removesuffix(".mjs") in t for o in opens)]
    assert len(spawns) >= 4 and [f for f in spawns if "await holdSlot()" not in text[f]] == []
