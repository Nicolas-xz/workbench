"""双击启动的四处毛病：真实用 cmd.exe、powershell.exe、launch.py 跑通每条路径。"""
import http.server
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

from tools import launch

ROOT = Path(__file__).parents[1]
pytestmark = pytest.mark.skipif(os.name != "nt", reason="start.cmd / start.ps1 只在 Windows 上跑")

FAKE_STARTER = """
import os, pathlib, time
def prepare(choice):
    mark = os.environ.get("TEST_PREPARE_LOG")
    if mark:
        with open(mark, "a", encoding="utf-8") as fh:
            fh.write(f"{choice}\\n")
    gate = os.environ.get("TEST_PREPARE_GATE")
    if gate:
        pathlib.Path(gate + ".entered").write_text(choice, encoding="utf-8")
        deadline = time.monotonic() + 20
        while not pathlib.Path(gate + ".go").exists() and time.monotonic() < deadline:
            time.sleep(0.05)
    if os.environ.get("TEST_PREPARE_FAIL") == "1":
        raise SystemExit("准备阶段模拟失败。")
"""

FAKE_UVICORN = """
import http.server, json

class Config:
    def __init__(self, app, log_level="warning"):
        self.app = app

class _Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = json.dumps({"status": "ok"}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *args):
        pass

class Server:
    def __init__(self, config):
        self.config = config
    def run(self, sockets):
        sock = sockets[0]
        sock.listen(5)
        srv = http.server.ThreadingHTTPServer(sock.getsockname(), _Handler, bind_and_activate=False)
        srv.socket = sock
        srv.server_address = sock.getsockname()
        try:
            srv.serve_forever(poll_interval=0.1)
        except KeyboardInterrupt:
            pass
        finally:
            srv.server_close()
"""

FAKE_SITECUSTOMIZE = """
import os, webbrowser
_log = os.environ.get("TEST_BROWSER_LOG")
if _log:
    def _record(url, *args, **kwargs):
        with open(_log, "a", encoding="utf-8") as fh:
            fh.write(url + "\\n")
        return True
    webbrowser.open = _record
"""


def _hidden_startup():
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = subprocess.SW_HIDE
    return si


def _kill_tree(proc):
    if proc is None:
        return
    if proc.poll() is None:
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True)
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        pass


def _decode(raw: bytes) -> str:
    for enc in ("utf-8", "gbk"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def _clean_path_without_uv() -> str:
    sys_root = os.environ.get("SystemRoot", r"C:\Windows")
    return os.pathsep.join([
        os.path.join(sys_root, "System32"),
        os.path.join(sys_root, "System32", "WindowsPowerShell", "v1.0"),
    ])


def _path_without_powershell() -> str:
    sys_root = os.environ.get("SystemRoot", r"C:\Windows")
    return os.path.join(sys_root, "System32")


def _base_env(tmp_path: Path, *, with_uv: bool = True, with_powershell: bool = True) -> dict[str, str]:
    env = os.environ.copy()
    env["LOCALAPPDATA"] = str(tmp_path / "localappdata")
    env["UV_OFFLINE"] = "1"
    env["UV_PYTHON"] = sys._base_executable
    env.pop("WORKBENCH_LAUNCH_NOTICE", None)
    if not with_powershell:
        env["PATH"] = _path_without_powershell()
    elif not with_uv:
        env["PATH"] = _clean_path_without_uv()
    return env


def _copy_starter_files(dest: Path, *, with_lock: bool = True, with_fake_runtime: bool = False):
    dest.mkdir(parents=True, exist_ok=True)
    shutil.copy(ROOT / "start.cmd", dest / "start.cmd")
    tools_dir = dest / "tools"
    tools_dir.mkdir(exist_ok=True)
    shutil.copy(ROOT / "tools" / "start.ps1", tools_dir / "start.ps1")
    shutil.copy(ROOT / "tools" / "launch.py", tools_dir / "launch.py")
    if with_lock:
        (dest / "pyproject.toml").write_text(
            '[project]\nname = "wb-start-test"\nversion = "0.1.0"\nrequires-python = ">=3.12"\n',
            encoding="utf-8",
        )
        env = os.environ.copy()
        env["UV_OFFLINE"] = "1"
        env["UV_PYTHON"] = sys._base_executable
        r = subprocess.run(["uv", "lock", "--offline"], cwd=dest, env=env, capture_output=True, text=True)
        assert r.returncode == 0, r.stderr
    if with_fake_runtime:
        (tools_dir / "starter.py").write_text(FAKE_STARTER, encoding="utf-8")
        (tools_dir / "uvicorn.py").write_text(FAKE_UVICORN, encoding="utf-8")
        (tools_dir / "workbench").mkdir(exist_ok=True)
        (tools_dir / "workbench" / "__init__.py").write_text("", encoding="utf-8")
        (tools_dir / "workbench" / "api.py").write_text("app = object()\n", encoding="utf-8")
        (tools_dir / "sitecustomize.py").write_text(FAKE_SITECUSTOMIZE, encoding="utf-8")


def _listening_ports_in_range() -> list[int]:
    busy = []
    for port in range(8890, 8900):
        with socket.socket() as s:
            s.settimeout(0.15)
            if s.connect_ex(("127.0.0.1", port)) == 0:
                busy.append(port)
    return busy


def _wait_for_url(run_file: Path, proc: subprocess.Popen, timeout: float = 20.0) -> str:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        assert proc.poll() is None, f"进程提前退出({proc.returncode}): {_decode(proc.stdout.read() + proc.stderr.read())}"
        if run_file.exists():
            try:
                data = json.loads(run_file.read_text(encoding="utf-8"))
                if data.get("status") == "ready" and data.get("url"):
                    return data["url"]
            except (OSError, ValueError):
                pass
        time.sleep(0.1)
    raise AssertionError(f"等待 {run_file} 写入就绪网址超时")


def _launch_env(dest: Path, browser_log: Path, extra: dict[str, str] | None = None) -> dict[str, str]:
    env = _base_env(dest)
    env["PYTHONPATH"] = str(dest / "tools")
    env["TEST_BROWSER_LOG"] = str(browser_log)
    if extra:
        env.update(extra)
    return env


def _run_cmd(cwd: Path, env: dict[str, str], stdin_bytes: bytes = b"\r\n", page: int = 65001, timeout: int = 30):
    return subprocess.run(
        ["cmd.exe", "/d", "/c", f"chcp {page} >nul && call .\\start.cmd"],
        cwd=cwd,
        env=env,
        input=stdin_bytes,
        capture_output=True,
        timeout=timeout,
        startupinfo=_hidden_startup(),
        creationflags=subprocess.CREATE_NEW_CONSOLE,
    )


def _start_local_http(body_bytes: bytes, status: int = 200):
    """在 8890-8899 中找一个空闲端口起临时 HTTP 服务，返回 (server, url)。"""
    class _H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(status)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body_bytes)))
            self.end_headers()
            self.wfile.write(body_bytes)
        def log_message(self, *args):
            pass

    for port in range(8899, 8889, -1):
        try:
            srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), _H)
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            return srv, f"http://127.0.0.1:{port}/install.ps1"
        except OSError:
            continue
    raise RuntimeError("8890-8899 没有空闲端口给测试用")


# ── 1. 报错别乱说原因 ─────────────────────────────────────────────────────────


def test_1_missing_uv_lock_does_not_blame_blocked_and_pauses(tmp_path):
    """缺 uv.lock 时 start.ps1 已用中文报错，start.cmd 只停住窗口，不再打印 If scripts are blocked。"""
    _copy_starter_files(tmp_path, with_lock=False)
    proc = subprocess.Popen(
        ["cmd.exe", "/d", "/c", "chcp 65001 >nul && call .\\start.cmd"],
        cwd=tmp_path, env=_base_env(tmp_path), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        startupinfo=_hidden_startup(), creationflags=subprocess.CREATE_NEW_CONSOLE,
    )
    try:
        time.sleep(1.5)
        assert proc.poll() is None, "start.cmd 应该停在 pause 让用户看清中文报错"
        proc.stdin.write(b"\r\n")
        proc.stdin.flush()
        out_b, err_b = proc.communicate(timeout=15)
        out = _decode(out_b + err_b)
        assert proc.returncode == 1
        assert "文件不全" in out
        assert "If scripts are blocked" not in out
        assert "ask your administrator" not in out
    finally:
        _kill_tree(proc)


def test_1_uv_sync_failure_does_not_blame_blocked(tmp_path):
    """准备失败（uv sync 失败）时只显示真实中文原因，不出现 If scripts are blocked。"""
    _copy_starter_files(tmp_path, with_lock=False)
    (tmp_path / "pyproject.toml").write_text(
        '[project]\nname = "broken"\nversion = "0.1.0"\ndependencies = ["nonexistent-pkg-xyz-99999"]\n',
        encoding="utf-8",
    )
    (tmp_path / "uv.lock").write_text("version = 1\n", encoding="utf-8")
    res = _run_cmd(tmp_path, _base_env(tmp_path))
    out = _decode(res.stdout + res.stderr)
    assert res.returncode == 1
    assert "准备失败" in out
    assert "If scripts are blocked" not in out
    assert "ask your administrator" not in out


def test_1_uv_install_offline_and_script_failure_use_explained_code(tmp_path):
    """断网和假安装脚本失败时，start.ps1 报「uv 没装成」并用专门退出码（非 1），start.cmd 不说被管理员拦。"""
    _copy_starter_files(tmp_path, with_lock=True)
    srv, fail_url = _start_local_http(b"exit 1\n", status=200)
    try:
        env = _base_env(tmp_path, with_uv=False)
        r_fail = subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
             "-File", str(tmp_path / "tools" / "start.ps1"), "-UvInstallUrl", fail_url],
            cwd=tmp_path, env=env, input=b"Y\r\n", capture_output=True, timeout=30,
        )
        out_fail = _decode(r_fail.stdout + r_fail.stderr)
        assert r_fail.returncode not in (0, 1), f"应使用专门退出码而非 1，实际 {r_fail.returncode}: {out_fail}"
        assert "uv 没装成" in out_fail

        srv.shutdown()
        srv.server_close()
        r_net = subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
             "-File", str(tmp_path / "tools" / "start.ps1"), "-UvInstallUrl", fail_url],
            cwd=tmp_path, env=env, input=b"Y\r\n", capture_output=True, timeout=30,
        )
        out_net = _decode(r_net.stdout + r_net.stderr)
        assert r_net.returncode == r_fail.returncode and r_net.returncode not in (0, 1), out_net
        assert "uv 没装成" in out_net

        cmd_dir = tmp_path / "via-cmd"
        cmd_dir.mkdir()
        shutil.copy(ROOT / "start.cmd", cmd_dir / "start.cmd")
        (cmd_dir / "tools").mkdir()
        (cmd_dir / "tools" / "start.ps1").write_text(
            f"Write-Host 'uv 没装成。'\nexit {r_fail.returncode}\n", encoding="utf-8-sig"
        )
        r_cmd = _run_cmd(cmd_dir, _base_env(cmd_dir))
        out_cmd = _decode(r_cmd.stdout + r_cmd.stderr)
        assert r_cmd.returncode == 1
        assert "uv 没装成" in out_cmd
        assert "If scripts are blocked" not in out_cmd
    finally:
        srv.shutdown()
        srv.server_close()


def test_1_unexpected_ps1_exception_explains_in_chinese_without_blocked_msg(tmp_path):
    """start.ps1 遇到没料到的异常时也要先用中文说清再以专门码退出，start.cmd 不说脚本被拦。"""
    _copy_starter_files(tmp_path, with_lock=True)
    env = _base_env(tmp_path, with_uv=False)
    env["LOCALAPPDATA"] = ""
    res = _run_cmd(tmp_path, env)
    out = _decode(res.stdout + res.stderr)
    assert res.returncode == 1
    assert "出错" in out
    assert "If scripts are blocked" not in out
    assert "ask your administrator" not in out


def test_1_cmd_blames_blocked_only_when_ps1_never_ran(tmp_path):
    """只有 start.ps1 没跑起来（被系统禁退出 1，或 powershell 找不到）时，start.cmd 才说 If scripts are blocked。"""
    blocked_dir = tmp_path / "blocked"
    blocked_dir.mkdir()
    shutil.copy(ROOT / "start.cmd", blocked_dir / "start.cmd")
    (blocked_dir / "tools").mkdir()
    (blocked_dir / "tools" / "start.ps1").write_text("exit 1\n", encoding="utf-8-sig")
    r_blocked = _run_cmd(blocked_dir, _base_env(blocked_dir))
    assert r_blocked.returncode == 1
    assert b"If scripts are blocked" in r_blocked.stdout

    no_ps_dir = tmp_path / "no-ps"
    _copy_starter_files(no_ps_dir, with_lock=True)
    r_nops = _run_cmd(no_ps_dir, _base_env(no_ps_dir, with_powershell=False))
    assert r_nops.returncode == 1
    assert b"If scripts are blocked" in r_nops.stdout


def test_1_launch_explained_error_does_not_add_generic_or_blocked_msg(tmp_path):
    """launch.py 自己用中文说明原因（SystemExit(str)）时，start.ps1 不追加「未能正常运行」，start.cmd 不说脚本被拦。"""
    _copy_starter_files(tmp_path, with_lock=True)
    (tmp_path / "tools" / "starter.py").write_text(
        'def prepare(choice): raise SystemExit("8890-8899 端口都无法使用模拟。")\n', encoding="utf-8"
    )
    res = _run_cmd(tmp_path, _base_env(tmp_path), stdin_bytes=b"1\r\n\r\n")
    out = _decode(res.stdout + res.stderr)
    assert res.returncode == 1
    assert "端口都无法使用模拟" in out
    assert "未能正常运行" not in out
    assert "If scripts are blocked" not in out


# ── 2. 装 uv 时别被旧的 UV_INSTALL_DIR 带偏 ──────────────────────────────────


def test_2_uv_install_ignores_stale_uv_install_dir_only_in_child(tmp_path):
    """旧 UV_INSTALL_DIR 存在时：假安装脚本先看 UV_INSTALL_DIR，清掉后装到 Workbench\\uv，且不改父进程环境变量。"""
    _copy_starter_files(tmp_path, with_lock=True)
    real_uv = shutil.which("uv")
    assert real_uv, "测试环境需要 uv"
    local_dir = tmp_path / "本地 应用"
    stale_dir = tmp_path / "old-uv-dir"
    env_dump = tmp_path / "parent-uv-install-dir.txt"

    # 假安装脚本按官方 install.ps1 优先级：先认 UV_INSTALL_DIR，再认 UV_UNMANAGED_INSTALL
    fake_installer = (
        "$dest = if ($env:UV_INSTALL_DIR) { $env:UV_INSTALL_DIR } else { $env:UV_UNMANAGED_INSTALL }\n"
        "if (-not $dest) { exit 1 }\n"
        "New-Item -ItemType Directory -Force -Path $dest | Out-Null\n"
        f"Copy-Item -LiteralPath '{real_uv}' -Destination (Join-Path $dest 'uv.exe') -Force\n"
        "Write-Host 'everything''s installed!'\n"
    ).encode("utf-8")

    # launch.py 把父进程传下来的 UV_INSTALL_DIR 写到文件后退出，证明父进程/用户环境未被改写
    (tmp_path / "tools" / "launch.py").write_text(
        "import os, pathlib, sys\n"
        f"pathlib.Path(r'{env_dump}').write_text(os.environ.get('UV_INSTALL_DIR', ''), encoding='utf-8')\n"
        "sys.exit(0)\n",
        encoding="utf-8",
    )

    srv, install_url = _start_local_http(fake_installer)
    try:
        env = _base_env(tmp_path, with_uv=False)
        env["LOCALAPPDATA"] = str(local_dir)
        env["UV_INSTALL_DIR"] = str(stale_dir)
        res = subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
             "-File", str(tmp_path / "tools" / "start.ps1"), "-UvInstallUrl", install_url],
            cwd=tmp_path, env=env, input=b"Y\r\n1\r\n", capture_output=True, timeout=60,
        )
        out = _decode(res.stdout + res.stderr)
        assert res.returncode == 0, out
        assert "uv 没装成" not in out
        assert (local_dir / "Workbench" / "uv" / "uv.exe").is_file()
        assert not (stale_dir / "uv.exe").exists(), "不应装到旧的 UV_INSTALL_DIR"
        assert env_dump.read_text(encoding="utf-8") == str(stale_dir), "只能清子进程的 UV_INSTALL_DIR，不能改父进程环境"
    finally:
        srv.shutdown()
        srv.server_close()


# ── 3. 双击两次别开两份 ───────────────────────────────────────────────────────


def test_3_double_launch_same_folder_reopens_url_pauses_exits_0_and_recovers_after_kill(tmp_path):
    """连着双击两次只起一个服务、两次看到同一网址、第二次停住等看清后退出 0；强关第一份后再开正常。"""
    before_ports = set(_listening_ports_in_range())
    _copy_starter_files(tmp_path, with_lock=True, with_fake_runtime=True)
    browser_log = tmp_path / "opened.log"
    env = _launch_env(tmp_path, browser_log)

    pre = subprocess.run(["uv", "sync", "--no-dev", "--frozen"], cwd=tmp_path,
                         env={**env, "UV_PROJECT_ENVIRONMENT": ".venv-start"}, capture_output=True)
    assert pre.returncode == 0, pre.stderr

    p1 = p2 = p3 = None
    try:
        p1 = subprocess.Popen(
            ["cmd.exe", "/d", "/c", "chcp 65001 >nul && call .\\start.cmd"],
            cwd=tmp_path, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            startupinfo=_hidden_startup(), creationflags=subprocess.CREATE_NEW_CONSOLE,
        )
        p1.stdin.write(b"1\r\n")
        p1.stdin.flush()
        url1 = _wait_for_url(tmp_path / ".workbench-run.json", p1)
        ports_after_1 = set(_listening_ports_in_range()) - before_ports
        assert len(ports_after_1) == 1

        p2 = subprocess.Popen(
            ["cmd.exe", "/d", "/c", "chcp 65001 >nul && call .\\start.cmd"],
            cwd=tmp_path, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            startupinfo=_hidden_startup(), creationflags=subprocess.CREATE_NEW_CONSOLE,
        )
        p2.stdin.write(b"1\r\n")
        p2.stdin.flush()

        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            lines = browser_log.read_text(encoding="utf-8").splitlines() if browser_log.exists() else []
            if len(lines) >= 2:
                break
            time.sleep(0.1)
        lines = browser_log.read_text(encoding="utf-8").splitlines()
        assert lines == [url1, url1], f"两次都应打开同一网址 {url1}，实际 {lines}"

        ports_after_2 = set(_listening_ports_in_range()) - before_ports
        assert ports_after_2 == ports_after_1

        time.sleep(0.6)
        assert p2.poll() is None, "第二次双击窗口应停留到能看清，不能立刻退出"

        p2.stdin.write(b"\r\n")
        p2.stdin.flush()
        out2, err2 = p2.communicate(timeout=15)
        text2 = _decode(out2 + err2)
        assert p2.returncode == 0, text2
        assert "工作台已经开着" in text2 and url1 in text2

        _kill_tree(p1)
        p1 = None
        assert (tmp_path / ".workbench-run.json").exists(), "强关后旧网址文件仍在磁盘，应靠系统锁判断而非文件存在"

        p3 = subprocess.Popen(
            ["cmd.exe", "/d", "/c", "chcp 65001 >nul && call .\\start.cmd"],
            cwd=tmp_path, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            startupinfo=_hidden_startup(), creationflags=subprocess.CREATE_NEW_CONSOLE,
        )
        p3.stdin.write(b"1\r\n")
        p3.stdin.flush()
        url3 = _wait_for_url(tmp_path / ".workbench-run.json", p3)
        assert url3.startswith("http://127.0.0.1:889")
    finally:
        _kill_tree(p3)
        _kill_tree(p2)
        _kill_tree(p1)


def test_3_second_waits_while_first_starting_then_opens_url(tmp_path):
    """第一份还在 prepare 启动中、网址未写好时双击第二次：等它好再打开，且锁在 prepare 之前拿到（第二次绝不进 prepare）。"""
    _copy_starter_files(tmp_path, with_lock=True, with_fake_runtime=True)
    browser_log = tmp_path / "opened.log"
    prepare_log = tmp_path / "prepare.log"
    gate = tmp_path / "gate"
    env1 = _launch_env(tmp_path, browser_log, {"TEST_PREPARE_LOG": str(prepare_log), "TEST_PREPARE_GATE": str(gate)})
    env2 = _launch_env(tmp_path, browser_log, {"TEST_PREPARE_LOG": str(prepare_log)})

    p1 = p2 = None
    try:
        p1 = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(tmp_path / "tools" / "launch.py"), "1"],
            cwd=tmp_path, env=env1, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        end = time.monotonic() + 15
        while not (tmp_path / "gate.entered").exists() and time.monotonic() < end:
            assert p1.poll() is None, _decode(p1.stdout.read() + p1.stderr.read())
            time.sleep(0.05)
        assert (tmp_path / "gate.entered").exists()

        p2 = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(tmp_path / "tools" / "launch.py"), "1"],
            cwd=tmp_path, env=env2, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        time.sleep(0.8)
        assert p2.poll() is None, "第一份还在启动，第二份应等待"
        assert prepare_log.read_text(encoding="utf-8").splitlines() == ["1"], "第二份不应进入 prepare"

        (tmp_path / "gate.go").touch()
        out2, err2 = p2.communicate(timeout=20)
        text2 = _decode(out2 + err2)
        url1 = _wait_for_url(tmp_path / ".workbench-run.json", p1)
        assert p2.returncode == 0, text2
        assert "工作台已经开着" in text2 and url1 in text2
        assert prepare_log.read_text(encoding="utf-8").splitlines() == ["1"]
        assert browser_log.read_text(encoding="utf-8").splitlines() == [url1, url1]
    finally:
        _kill_tree(p2)
        _kill_tree(p1)


def test_3_second_reports_failure_and_does_not_start_another_when_first_fails(tmp_path):
    """第一份启动失败时，正在等待的第二份说清楚结果，不另起一份。"""
    _copy_starter_files(tmp_path, with_lock=True, with_fake_runtime=True)
    browser_log = tmp_path / "opened.log"
    prepare_log = tmp_path / "prepare.log"
    gate = tmp_path / "gate"
    env1 = _launch_env(tmp_path, browser_log, {
        "TEST_PREPARE_LOG": str(prepare_log),
        "TEST_PREPARE_GATE": str(gate),
        "TEST_PREPARE_FAIL": "1",
    })
    env2 = _launch_env(tmp_path, browser_log, {"TEST_PREPARE_LOG": str(prepare_log)})

    p1 = p2 = None
    try:
        p1 = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(tmp_path / "tools" / "launch.py"), "1"],
            cwd=tmp_path, env=env1, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        end = time.monotonic() + 15
        while not (tmp_path / "gate.entered").exists() and time.monotonic() < end:
            time.sleep(0.05)

        p2 = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(tmp_path / "tools" / "launch.py"), "1"],
            cwd=tmp_path, env=env2, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        time.sleep(0.6)
        assert p2.poll() is None

        (tmp_path / "gate.go").touch()
        p1.wait(timeout=15)
        out2, err2 = p2.communicate(timeout=15)
        text2 = _decode(out2 + err2)
        assert p2.returncode != 0, text2
        assert "启动失败" in text2 or "已关闭" in text2
        assert prepare_log.read_text(encoding="utf-8").splitlines() == ["1"], "第一份失败后第二份不能另起一份"
        assert not browser_log.exists()
    finally:
        _kill_tree(p2)
        _kill_tree(p1)


def test_3_second_times_out_at_60s_default_without_starting_another(tmp_path, monkeypatch):
    """默认最多等 60 秒；超时说清楚且不另起一份。"""
    assert getattr(launch, "WAIT_TIMEOUT", None) == 60.0
    _copy_starter_files(tmp_path, with_lock=True, with_fake_runtime=True)
    gate = tmp_path / "gate"
    prepare_log = tmp_path / "prepare.log"
    env1 = _launch_env(tmp_path, tmp_path / "opened.log", {
        "TEST_PREPARE_LOG": str(prepare_log),
        "TEST_PREPARE_GATE": str(gate),
    })
    p1 = None
    try:
        p1 = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(tmp_path / "tools" / "launch.py"), "1"],
            cwd=tmp_path, env=env1, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        end = time.monotonic() + 15
        while not (tmp_path / "gate.entered").exists() and time.monotonic() < end:
            time.sleep(0.05)

        monkeypatch.chdir(tmp_path)
        called_prepare = []
        monkeypatch.setitem(sys.modules, "starter", type("S", (), {"prepare": staticmethod(lambda c: called_prepare.append(c))}))
        with pytest.raises(SystemExit, match="等待超过"):
            launch.main("1", wait_timeout=0.5)
        assert not called_prepare, "超时后不应另起一份"
    finally:
        _kill_tree(p1)


@pytest.mark.parametrize("running,wanted,running_word", [
    ("1", "2", "演示"),
    ("2", "1", "自己的数据"),
])
def test_3_mode_mismatch_refuses_wrong_url_and_explains(tmp_path, running, wanted, running_word):
    """已开着演示选 2（或反过来）：不打开错的那份，说清现在开着哪一种、先关掉那个窗口再选，退出。"""
    _copy_starter_files(tmp_path, with_lock=True, with_fake_runtime=True)
    browser_log = tmp_path / "opened.log"
    env = _launch_env(tmp_path, browser_log)
    pre = subprocess.run(["uv", "sync", "--no-dev", "--frozen"], cwd=tmp_path,
                         env={**env, "UV_PROJECT_ENVIRONMENT": ".venv-start"}, capture_output=True)
    assert pre.returncode == 0, pre.stderr

    p1 = None
    try:
        p1 = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(tmp_path / "tools" / "launch.py"), running],
            cwd=tmp_path, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        url1 = _wait_for_url(tmp_path / ".workbench-run.json", p1)
        assert browser_log.read_text(encoding="utf-8").splitlines() == [url1]

        r2 = _run_cmd(tmp_path, env, stdin_bytes=f"{wanted}\r\n\r\n".encode("ascii"))
        text2 = _decode(r2.stdout + r2.stderr)
        assert r2.returncode != 0
        assert running_word in text2 and "关掉" in text2
        assert "If scripts are blocked" not in text2
        assert "未能正常运行" not in text2
        assert browser_log.read_text(encoding="utf-8").splitlines() == [url1]
    finally:
        _kill_tree(p1)


def test_3_two_different_folders_run_independently(tmp_path):
    """两个不同文件夹各解压一份，可以各开各的，互不拦住。"""
    dir_a = tmp_path / "folder-a"
    dir_b = tmp_path / "folder-b"
    _copy_starter_files(dir_a, with_lock=True, with_fake_runtime=True)
    _copy_starter_files(dir_b, with_lock=True, with_fake_runtime=True)
    env_a = _launch_env(dir_a, dir_a / "opened.log")
    env_b = _launch_env(dir_b, dir_b / "opened.log")

    pa = pb = None
    try:
        pa = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(dir_a / "tools" / "launch.py"), "1"],
            cwd=dir_a, env=env_a, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        url_a = _wait_for_url(dir_a / ".workbench-run.json", pa)
        pb = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(dir_b / "tools" / "launch.py"), "1"],
            cwd=dir_b, env=env_b, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        url_b = _wait_for_url(dir_b / ".workbench-run.json", pb)
        assert url_a != url_b
        assert url_a.startswith("http://127.0.0.1:889") and url_b.startswith("http://127.0.0.1:889")
    finally:
        _kill_tree(pb)
        _kill_tree(pa)


def test_3_lock_and_run_files_are_gitignored():
    """锁文件和网址记录不进 git。"""
    r = subprocess.run(
        ["git", "check-ignore", ".workbench.lock", ".workbench-run.json"],
        cwd=ROOT, capture_output=True, text=True,
    )
    assert r.returncode == 0, r.stderr
    ignored = set(r.stdout.splitlines())
    assert ".workbench.lock" in ignored and ".workbench-run.json" in ignored


# ── 4. 已经装好的再开，别说「第一次需要联网下载」 ────────────────────────────


def test_4_repeat_launch_message_checks_venv_start(tmp_path):
    """没有 .venv-start 时说「第一次需要联网下载」；.venv-start 已在时说「正在启动工作台，请稍等。」。"""
    _copy_starter_files(tmp_path, with_lock=True)
    (tmp_path / "tools" / "launch.py").write_text("import sys; sys.exit(0)\n", encoding="utf-8")
    env = _base_env(tmp_path)

    assert not (tmp_path / ".venv-start").exists()
    r1 = _run_cmd(tmp_path, env, stdin_bytes=b"1\r\n")
    out1 = _decode(r1.stdout + r1.stderr)
    assert r1.returncode == 0, out1
    assert "正在准备工作台，第一次需要联网下载，请稍等几分钟。" in out1
    assert "正在启动工作台，请稍等。" not in out1
    assert (tmp_path / ".venv-start").is_dir()

    r2 = _run_cmd(tmp_path, env, stdin_bytes=b"1\r\n")
    out2 = _decode(r2.stdout + r2.stderr)
    assert r2.returncode == 0, out2
    assert "正在启动工作台，请稍等。" in out2
    assert "第一次需要联网下载" not in out2



