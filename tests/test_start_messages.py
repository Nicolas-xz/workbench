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
import asyncio, http.server, os, pathlib, time

class Config:
    def __init__(self, app, log_level="warning"):
        self.app = app

class Server:
    def __init__(self, config):
        self.config = config
    def run(self, sockets):
        pid_file = os.environ.get("TEST_CHILD_PID_FILE")
        if pid_file:
            pathlib.Path(pid_file).write_text(str(os.getpid()), encoding="utf-8")
        delay = float(os.environ.get("TEST_UVICORN_DELAY_BEFORE_LISTEN", "0"))
        if delay > 0:
            time.sleep(delay)
        app = self.config.app
        class _Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                status = 200
                headers = []
                chunks = []
                async def receive():
                    return {"type": "http.request", "body": b"", "more_body": False}
                async def send(msg):
                    nonlocal status, headers
                    if msg["type"] == "http.response.start":
                        status = msg["status"]
                        headers = msg.get("headers", [])
                    elif msg["type"] == "http.response.body":
                        chunks.append(msg.get("body", b""))
                scope = {"type": "http", "method": "GET", "path": self.path.split("?", 1)[0], "headers": []}
                asyncio.run(app(scope, receive, send))
                body = b"".join(chunks)
                self.send_response(status)
                for k, v in headers:
                    self.send_header(k.decode("latin-1"), v.decode("latin-1"))
                self.end_headers()
                self.wfile.write(body)
            def log_message(self, *args):
                pass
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

FAKE_API = """
import json
async def app(scope, receive, send):
    if scope.get("type") == "http" and scope.get("path") == "/api/health":
        body = json.dumps({"status": "ok"}).encode("utf-8")
        await send({"type": "http.response.start", "status": 200, "headers": [
            (b"content-type", b"application/json"),
            (b"content-length", str(len(body)).encode("ascii")),
        ]})
        await send({"type": "http.response.body", "body": body})
        return
    await send({"type": "http.response.start", "status": 404, "headers": [(b"content-length", b"0")]})
    await send({"type": "http.response.body", "body": b""})
"""

FAKE_SITECUSTOMIZE = """
import os, pathlib, subprocess, sys, webbrowser
_log = os.environ.get("TEST_BROWSER_LOG")
_browser_pid_file = os.environ.get("TEST_BROWSER_PID_FILE")
if _log:
    def _record(url, *args, **kwargs):
        with open(_log, "a", encoding="utf-8") as fh:
            fh.write(url + "\\n")
        if _browser_pid_file:
            p = subprocess.Popen(
                [sys._base_executable, "-c", "import time; time.sleep(60)"],
                creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0),
            )
            pathlib.Path(_browser_pid_file).write_text(str(p.pid), encoding="utf-8")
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
        (tools_dir / "workbench" / "api.py").write_text(FAKE_API, encoding="utf-8")
        (tools_dir / "sitecustomize.py").write_text(FAKE_SITECUSTOMIZE, encoding="utf-8")


def _listening_ports_in_range() -> list[int]:
    busy = []
    for port in range(8890, 8900):
        with socket.socket() as s:
            s.settimeout(0.15)
            if s.connect_ex(("127.0.0.1", port)) == 0:
                busy.append(port)
    return busy


def _wait_for_state(run_file: Path, proc: subprocess.Popen, *, exclude_token: str | None = None, timeout: float = 20.0) -> dict:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        assert proc.poll() is None, f"进程提前退出({proc.returncode}): {_decode(proc.stdout.read() + proc.stderr.read())}"
        if run_file.exists():
            try:
                data = json.loads(run_file.read_text(encoding="utf-8"))
                if (
                    data.get("status") == "ready"
                    and data.get("url")
                    and data.get("token")
                    and (exclude_token is None or data.get("token") != exclude_token)
                ):
                    return data
            except (OSError, ValueError):
                pass
        time.sleep(0.1)
    raise AssertionError(f"等待 {run_file} 写入新就绪状态超时")


def _wait_for_url(run_file: Path, proc: subprocess.Popen, timeout: float = 20.0) -> str:
    return _wait_for_state(run_file, proc, timeout=timeout)["url"]


def _terminate_single_pid(pid: int) -> None:
    import ctypes
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    handle = kernel32.OpenProcess(0x0001 | 0x100000, False, pid)
    assert handle, f"OpenProcess({pid}) 失败: {ctypes.get_last_error()}"
    try:
        ok = kernel32.TerminateProcess(handle, 1)
        assert ok, f"TerminateProcess({pid}) 失败: {ctypes.get_last_error()}"
        kernel32.WaitForSingleObject(handle, 5000)
    finally:
        kernel32.CloseHandle(handle)


def _win_pid_running(pid: int) -> bool:
    import ctypes
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    handle = kernel32.OpenProcess(0x1000, False, pid)
    if not handle:
        return False
    try:
        code = ctypes.c_ulong()
        if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
            return False
        return code.value == 259
    finally:
        kernel32.CloseHandle(handle)


def _http_get_json(url: str, timeout: float = 2.0) -> dict:
    from urllib.request import ProxyHandler, build_opener
    opener = build_opener(ProxyHandler({}))
    with opener.open(url, timeout=timeout) as resp:
        return json.load(resp)


def _launch_env(dest: Path, browser_log: Path, extra: dict[str, str] | None = None) -> dict[str, str]:
    env = _base_env(dest)
    env["PYTHONPATH"] = str(dest / "tools")
    env["TEST_BROWSER_LOG"] = str(browser_log)
    if extra:
        env.update(extra)
    return env


def _run_cmd(cwd: Path, env: dict[str, str], stdin_bytes: bytes = b"\r\n", page: int = 65001, timeout: int = 30):
    proc = subprocess.Popen(
        ["cmd.exe", "/d", "/c", f"chcp {page} >nul && call .\\start.cmd"],
        cwd=cwd,
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        startupinfo=_hidden_startup(),
        creationflags=subprocess.CREATE_NEW_CONSOLE,
    )
    try:
        out, err = proc.communicate(input=stdin_bytes, timeout=timeout)
    except subprocess.TimeoutExpired:
        _kill_tree(proc)
        raise
    return subprocess.CompletedProcess(proc.args, proc.returncode, out, err)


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


def _patch_ps1_uv_url(ps1_path: Path, test_url: str) -> None:
    text = ps1_path.read_text(encoding="utf-8-sig")
    needle = "irm ''https://astral.sh/uv/install.ps1''"
    assert needle in text, "start.ps1 应固定使用官网地址且命令正文固定不拼路径"
    ps1_path.write_text(text.replace(needle, f"irm ''{test_url}''", 1), encoding="utf-8-sig")


def test_1_uv_install_offline_and_script_failure_use_explained_code(tmp_path):
    """断网和假安装脚本失败时，start.ps1 报「uv 没装成」并用专门退出码（非 1），start.cmd 不说被管理员拦。"""
    _copy_starter_files(tmp_path, with_lock=True)
    srv, fail_url = _start_local_http(b"exit 1\n", status=200)
    try:
        _patch_ps1_uv_url(tmp_path / "tools" / "start.ps1", fail_url)
        env = _base_env(tmp_path, with_uv=False)
        r_fail = subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
             "-File", str(tmp_path / "tools" / "start.ps1")],
            cwd=tmp_path, env=env, input=b"Y\r\n", capture_output=True, timeout=30,
        )
        out_fail = _decode(r_fail.stdout + r_fail.stderr)
        assert r_fail.returncode not in (0, 1), f"应使用专门退出码而非 1，实际 {r_fail.returncode}: {out_fail}"
        assert "uv 没装成" in out_fail

        srv.shutdown()
        srv.server_close()
        r_net = subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
             "-File", str(tmp_path / "tools" / "start.ps1")],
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


def test_1_empty_localappdata_explains_clearly_in_chinese(tmp_path):
    """LOCALAPPDATA 为空且未装 uv 时单独用中文说清原因和下一步，不直接甩英文参数报错。"""
    _copy_starter_files(tmp_path, with_lock=True)
    env = _base_env(tmp_path, with_uv=False)
    env["LOCALAPPDATA"] = ""
    res = _run_cmd(tmp_path, env)
    out = _decode(res.stdout + res.stderr)
    assert res.returncode == 1
    assert "LOCALAPPDATA" in out
    assert "安装 uv" in out or "环境变量" in out
    assert "Cannot bind argument" not in out
    assert "If scripts are blocked" not in out
    assert "ask your administrator" not in out


def test_1_unexpected_ps1_exception_explains_in_chinese_without_blocked_msg(tmp_path):
    """start.ps1 遇到没料到的异常时：先用中文说发生了什么、下一步怎么办，英文原文放最后一行，start.cmd 不说脚本被拦。"""
    _copy_starter_files(tmp_path, with_lock=True)
    ps1 = tmp_path / "tools" / "start.ps1"
    orig = ps1.read_text(encoding="utf-8-sig")
    needle = "Set-Location -LiteralPath $root"
    assert needle in orig
    ps1.write_text(orig.replace(needle, needle + "\n    throw 'SimulatedEnglishBoom: disk glitch'", 1), encoding="utf-8-sig")

    res = _run_cmd(tmp_path, _base_env(tmp_path))
    out = _decode(res.stdout + res.stderr)
    assert res.returncode == 1
    assert "If scripts are blocked" not in out
    assert "ask your administrator" not in out
    lines = [ln.strip() for ln in out.splitlines() if ln.strip() and "Press any key" not in ln and "请按任意键" not in ln]
    assert len(lines) >= 2, out
    assert ("出错" in lines[0] or "错误" in lines[0]) and ("重新双击" in lines[0] or "重试" in lines[0])
    assert "SimulatedEnglishBoom" not in lines[0]
    assert lines[-1] == "SimulatedEnglishBoom: disk glitch"


def test_d_readmes_match_startup_and_recovery_behavior():
    """README.zh.md 和 README.md 第 9 行及排错表与当前启动、接手、自动重建行为一致。"""
    zh_lines = (ROOT / "README.zh.md").read_text(encoding="utf-8").splitlines()
    en_lines = (ROOT / "README.md").read_text(encoding="utf-8").splitlines()
    assert "如果电脑上没有 uv，会询问" in zh_lines[8]
    assert "第一次会询问" not in zh_lines[8]
    assert "If uv is not installed" in en_lines[8]
    zh_text = "\n".join(zh_lines)
    en_text = "\n".join(en_lines)
    assert "自动重新准备" in zh_text and "接手" in zh_text
    assert "rebuilt automatically" in en_text and "takes over" in en_text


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


@pytest.mark.parametrize("leaf", [
    "中文路径",
    "with space",
    "it's-straight",
    "本 地\u2019测试",
])
def test_2_uv_install_ignores_stale_uv_install_dir_only_in_child(tmp_path, leaf):
    """安装目录经子进程环境变量传，支持直单引号、弯单引号、空格、中文路径；清掉旧 UV_INSTALL_DIR 且不改父进程环境。"""
    _copy_starter_files(tmp_path, with_lock=True)
    real_uv = shutil.which("uv")
    assert real_uv, "测试环境需要 uv"
    local_dir = tmp_path / leaf
    stale_dir = tmp_path / "old-uv-dir"
    env_dump = tmp_path / "parent-uv-install-dir.txt"

    # 假安装脚本按官方 install.ps1 优先级：先认 UV_INSTALL_DIR，再认 UV_UNMANAGED_INSTALL
    fake_installer = (
        "$dest = if ($env:UV_INSTALL_DIR) { $env:UV_INSTALL_DIR } else { $env:UV_UNMANAGED_INSTALL }\n"
        "if (-not $dest) { exit 1 }\n"
        "[System.IO.Directory]::CreateDirectory($dest) | Out-Null\n"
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
        _patch_ps1_uv_url(tmp_path / "tools" / "start.ps1", install_url)
        env = _base_env(tmp_path, with_uv=False)
        env["LOCALAPPDATA"] = str(local_dir)
        env["UV_INSTALL_DIR"] = str(stale_dir)
        res = subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
             "-File", str(tmp_path / "tools" / "start.ps1")],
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


def test_2_formal_entry_rejects_uv_install_url_param(tmp_path):
    """正式入口去掉 -UvInstallUrl 参数，只认官网地址，传入该参数应被拒绝且不访问传入地址。"""
    src = (ROOT / "tools" / "start.ps1").read_text(encoding="utf-8-sig")
    assert "UvInstallUrl" not in src
    _copy_starter_files(tmp_path, with_lock=True)
    hits = []

    class _H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            hits.append(self.path)
            self.send_response(200)
            self.end_headers()
        def log_message(self, *args):
            pass

    srv = None
    for port in range(8899, 8889, -1):
        try:
            srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), _H)
            break
        except OSError:
            continue
    assert srv is not None
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        bad_url = f"http://127.0.0.1:{srv.server_address[1]}/evil.ps1"
        res = subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
             "-File", str(tmp_path / "tools" / "start.ps1"), "-UvInstallUrl", bad_url],
            cwd=tmp_path, env=_base_env(tmp_path, with_uv=False), input=b"Y\r\n", capture_output=True, timeout=20,
        )
        assert res.returncode != 0
        assert hits == []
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
        state1 = _wait_for_state(tmp_path / ".workbench-run.json", p1)
        url1, token1, pid1 = state1["url"], state1["token"], state1["pid"]
        assert _http_get_json(url1 + launch.INSTANCE_PATH)["token"] == token1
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
        state3 = _wait_for_state(tmp_path / ".workbench-run.json", p3, exclude_token=token1)
        url3, token3, pid3 = state3["url"], state3["token"], state3["pid"]
        assert url3.startswith("http://127.0.0.1:889")
        assert token3 != token1 and pid3 != pid1
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            lines = browser_log.read_text(encoding="utf-8").splitlines()
            if len(lines) >= 3:
                break
            time.sleep(0.1)
        assert browser_log.read_text(encoding="utf-8").splitlines() == [url1, url1, url3]
        assert _http_get_json(url3 + "/api/health")["status"] == "ok"
        assert _http_get_json(url3 + launch.INSTANCE_PATH)["token"] == token3
        ports_after_3 = set(_listening_ports_in_range()) - before_ports
        assert len(ports_after_3) == 1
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


def test_3_second_takes_over_when_first_fails_and_third_waits_for_second(tmp_path):
    """第一份启动失败或关闭时，正在等的第二份直接拿到锁不放、说清楚并接手启动；第三份等第二份打开。"""
    before_ports = set(_listening_ports_in_range())
    _copy_starter_files(tmp_path, with_lock=True, with_fake_runtime=True)
    browser_log = tmp_path / "opened.log"
    prepare_log = tmp_path / "prepare.log"
    gate1 = tmp_path / "gate1"
    gate2 = tmp_path / "gate2"
    env1 = _launch_env(tmp_path, browser_log, {
        "TEST_PREPARE_LOG": str(prepare_log),
        "TEST_PREPARE_GATE": str(gate1),
        "TEST_PREPARE_FAIL": "1",
    })
    env2 = _launch_env(tmp_path, browser_log, {
        "TEST_PREPARE_LOG": str(prepare_log),
        "TEST_PREPARE_GATE": str(gate2),
    })
    env3 = _launch_env(tmp_path, browser_log, {"TEST_PREPARE_LOG": str(prepare_log)})

    p1 = p2 = p3 = None
    try:
        p1 = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(tmp_path / "tools" / "launch.py"), "1"],
            cwd=tmp_path, env=env1, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        end = time.monotonic() + 15
        while not (tmp_path / "gate1.entered").exists() and time.monotonic() < end:
            time.sleep(0.05)

        p2 = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(tmp_path / "tools" / "launch.py"), "1"],
            cwd=tmp_path, env=env2, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        time.sleep(0.6)
        assert p2.poll() is None

        (tmp_path / "gate1.go").touch()
        p1.wait(timeout=15)

        end = time.monotonic() + 15
        while not (tmp_path / "gate2.entered").exists() and time.monotonic() < end:
            assert p2.poll() is None, _decode(p2.stdout.read() + p2.stderr.read())
            time.sleep(0.05)
        assert (tmp_path / "gate2.entered").exists(), "第一份失败后第二份应直接拿锁接手启动"

        p3 = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(tmp_path / "tools" / "launch.py"), "1"],
            cwd=tmp_path, env=env3, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        time.sleep(0.6)
        assert p3.poll() is None, "第二份接手启动中，第三份应等待，不能挤掉或报错退出"

        (tmp_path / "gate2.go").touch()
        out3, err3 = p3.communicate(timeout=20)
        text3 = _decode(out3 + err3)
        assert p3.returncode == 0, text3
        state2 = _wait_for_state(tmp_path / ".workbench-run.json", p2)
        url2 = state2["url"]
        assert "工作台已经开着" in text3 and url2 in text3
        assert browser_log.read_text(encoding="utf-8").splitlines() == [url2, url2]
        assert len(set(_listening_ports_in_range()) - before_ports) == 1
        assert prepare_log.read_text(encoding="utf-8").splitlines() == ["1", "1"]

        _kill_tree(p2)
        out2, err2 = p2.communicate(timeout=10)
        text2 = _decode(out2 + err2)
        assert "前一个窗口没有启动成功或已关闭，由这个窗口启动" in text2
        p2 = None
    finally:
        _kill_tree(p3)
        _kill_tree(p2)
        _kill_tree(p1)


@pytest.mark.parametrize("stale_choice", ["1", "2"])
def test_3_stale_ready_state_ignored_while_first_holds_lock_before_writing(tmp_path, stale_choice):
    """拿锁到写 starting 之间留有旧 ready（同模式或异模式、且 PID 指向活进程、甚至端口上有无关服务）：第二份核对标识失败就继续等，不误打开旧网址也不误报模式冲突。"""
    _copy_starter_files(tmp_path, with_lock=True, with_fake_runtime=True)
    browser_log = tmp_path / "opened.log"
    decoy_srv, decoy_url = _start_local_http(b'{"status":"ok","token":"wrong-token"}')
    decoy_base = decoy_url.rsplit("/", 1)[0]
    (tmp_path / ".workbench-run.json").write_text(
        json.dumps({"pid": os.getpid(), "token": "stale-token", "choice": stale_choice, "status": "ready", "url": decoy_base}),
        encoding="utf-8",
    )
    pause_gate = tmp_path / "lock_gate"
    wrapper = tmp_path / "run_p1.py"
    wrapper.write_text(
        "import pathlib, sys, time\n"
        "if __name__ == '__main__':\n"
        "    sys.path.insert(0, str(pathlib.Path('tools').resolve()))\n"
        "    import launch\n"
        "    orig = launch.write_run_state\n"
        "    gate = pathlib.Path(sys.argv[2])\n"
        "    paused = [False]\n"
        "    def hooked(path, state):\n"
        "        if not paused[0]:\n"
        "            paused[0] = True\n"
        "            gate.with_suffix('.entered').write_text('1', encoding='utf-8')\n"
        "            end = time.monotonic() + 20\n"
        "            while not gate.with_suffix('.go').exists() and time.monotonic() < end:\n"
        "                time.sleep(0.05)\n"
        "        return orig(path, state)\n"
        "    launch.write_run_state = hooked\n"
        "    sys.exit(launch.main(sys.argv[1]))\n",
        encoding="utf-8",
    )
    env = _launch_env(tmp_path, browser_log)
    p1 = p2 = None
    try:
        p1 = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(wrapper), "1", str(pause_gate)],
            cwd=tmp_path, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        end = time.monotonic() + 15
        while not pause_gate.with_suffix(".entered").exists() and time.monotonic() < end:
            assert p1.poll() is None, _decode(p1.stdout.read() + p1.stderr.read())
            time.sleep(0.05)

        p2 = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(tmp_path / "tools" / "launch.py"), "1"],
            cwd=tmp_path, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        time.sleep(0.8)
        assert p2.poll() is None, "旧 ready 标识对不上时必须继续等，不能误开旧网址或误报模式冲突"
        assert not browser_log.exists(), "不能打开旧网址"

        pause_gate.with_suffix(".go").touch()
        out2, err2 = p2.communicate(timeout=20)
        text2 = _decode(out2 + err2)
        assert p2.returncode == 0, text2
        state1 = _wait_for_state(tmp_path / ".workbench-run.json", p1, exclude_token="stale-token")
        url1 = state1["url"]
        assert url1 != decoy_base
        assert "工作台已经开着" in text2 and url1 in text2
        assert browser_log.read_text(encoding="utf-8").splitlines() == [url1, url1]
    finally:
        _kill_tree(p2)
        _kill_tree(p1)
        decoy_srv.shutdown()
        decoy_srv.server_close()


def test_3_terminate_parent_only_stops_child_and_keeps_browser_alive(tmp_path):
    """只对 launch.py 用 TerminateProcess：服务几秒内退出、端口放掉、浏览器不被关，重开后只有一份服务；子进程还没监听时杀父进程也成立。"""
    before_ports = set(_listening_ports_in_range())
    _copy_starter_files(tmp_path, with_lock=True, with_fake_runtime=True)
    browser_log = tmp_path / "opened.log"
    browser_pid_file = tmp_path / "browser.pid"
    child_pid_file = tmp_path / "child.pid"
    env = _launch_env(tmp_path, browser_log, {
        "TEST_BROWSER_PID_FILE": str(browser_pid_file),
        "TEST_CHILD_PID_FILE": str(child_pid_file),
    })

    p1 = p2 = p_early = None
    browser_pid = child_pid1 = early_child_pid = None
    try:
        p1 = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(tmp_path / "tools" / "launch.py"), "1"],
            cwd=tmp_path, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        state1 = _wait_for_state(tmp_path / ".workbench-run.json", p1)
        url1, token1, parent_pid1 = state1["url"], state1["token"], state1["pid"]
        port1 = int(url1.rsplit(":", 1)[1])
        end = time.monotonic() + 10
        while not browser_pid_file.exists() and time.monotonic() < end:
            time.sleep(0.05)
        browser_pid = int(browser_pid_file.read_text(encoding="utf-8"))
        child_pid1 = int(child_pid_file.read_text(encoding="utf-8"))
        assert _win_pid_running(browser_pid) and _win_pid_running(child_pid1)

        # 只杀父进程 launch.py（不杀进程树）
        _terminate_single_pid(parent_pid1)
        p1.wait(timeout=5)
        p1 = None

        # 服务子进程应在几秒内自己退出且端口放掉
        end = time.monotonic() + 8
        while time.monotonic() < end:
            if not _win_pid_running(child_pid1) and port1 not in _listening_ports_in_range():
                break
            time.sleep(0.1)
        assert not _win_pid_running(child_pid1), "父进程被单杀后，服务子进程未退出"
        assert port1 not in _listening_ports_in_range(), "父进程被单杀后，服务端口未释放"
        assert _win_pid_running(browser_pid), "父进程退出时不许把浏览器跟着关掉"

        # 重开后只有一份服务
        env2 = _launch_env(tmp_path, browser_log)
        p2 = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(tmp_path / "tools" / "launch.py"), "1"],
            cwd=tmp_path, env=env2, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        state2 = _wait_for_state(tmp_path / ".workbench-run.json", p2, exclude_token=token1)
        assert _http_get_json(state2["url"] + launch.INSTANCE_PATH)["token"] == state2["token"]
        assert len(set(_listening_ports_in_range()) - before_ports) == 1
        _kill_tree(p2)
        p2 = None

        # 子进程刚起、还没开始监听时杀父进程也要成立
        early_child_pid_file = tmp_path / "early-child.pid"
        env_early = _launch_env(tmp_path, browser_log, {
            "TEST_CHILD_PID_FILE": str(early_child_pid_file),
            "TEST_UVICORN_DELAY_BEFORE_LISTEN": "3.0",
        })
        p_early = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(tmp_path / "tools" / "launch.py"), "1"],
            cwd=tmp_path, env=env_early, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        end = time.monotonic() + 15
        while not early_child_pid_file.exists() and time.monotonic() < end:
            assert p_early.poll() is None, _decode(p_early.stdout.read() + p_early.stderr.read())
            time.sleep(0.05)
        early_child_pid = int(early_child_pid_file.read_text(encoding="utf-8"))
        _terminate_single_pid(p_early.pid)
        p_early.wait(timeout=5)
        p_early = None

        end = time.monotonic() + 6
        while time.monotonic() < end and _win_pid_running(early_child_pid):
            time.sleep(0.1)
        assert not _win_pid_running(early_child_pid), "子进程监听前父进程被单杀，子进程仍滞留"
        assert set(_listening_ports_in_range()) == before_ports
    finally:
        for pid in (browser_pid, child_pid1, early_child_pid):
            if pid and _win_pid_running(pid):
                _terminate_single_pid(pid)
        _kill_tree(p_early)
        _kill_tree(p2)
        _kill_tree(p1)


def test_3_probe_bypasses_proxy_and_times_out_quickly(monkeypatch):
    """核对标识不走系统代理，且遇到只连不回的端口会短超时返回 False。"""
    srv, url = _start_local_http(b'{"token":"tok-abc"}')
    base = url.rsplit("/", 1)[0]
    monkeypatch.setenv("HTTP_PROXY", "http://127.0.0.1:9")
    monkeypatch.setenv("http_proxy", "http://127.0.0.1:9")
    silent = socket.socket()
    try:
        assert launch.probe_instance(base, "tok-abc") is True
        assert launch.probe_instance(base, "wrong") is False

        silent.bind(("127.0.0.1", 0))
        silent.listen(1)
        silent_port = silent.getsockname()[1]
        t0 = time.monotonic()
        assert launch.probe_instance(f"http://127.0.0.1:{silent_port}", "tok-abc") is False
        elapsed = time.monotonic() - t0
        assert elapsed < 3.5, f"核对标识超时过长：{elapsed:.2f}s"
    finally:
        silent.close()
        srv.shutdown()
        srv.server_close()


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


# ── B. 装到一半能自己好、准备阶段串行化 ───────────────────────────────────────


@pytest.mark.parametrize("shape", ["tag_only", "empty_scripts", "python_without_marker"])
def test_b_recovers_three_partial_venv_shapes(tmp_path, shape):
    """三种残缺 .venv-start（只剩 .gitignore+CACHEDIR.TAG、只剩空 Scripts、有 python.exe 但无完成标记）都能自动重建并提示。"""
    _copy_starter_files(tmp_path, with_lock=True)
    (tmp_path / "tools" / "launch.py").write_text("import sys; sys.exit(0)\n", encoding="utf-8")
    env = _base_env(tmp_path)
    venv = tmp_path / ".venv-start"
    if shape == "tag_only":
        venv.mkdir()
        (venv / ".gitignore").write_text("*\n", encoding="utf-8")
        (venv / "CACHEDIR.TAG").write_text("Signature: 8a477f597d28d172789f06886806bc55\n", encoding="utf-8")
    elif shape == "empty_scripts":
        (venv / "Scripts").mkdir(parents=True)
    elif shape == "python_without_marker":
        r_pre = subprocess.run(["uv", "venv", ".venv-start"], cwd=tmp_path, env=env, capture_output=True, text=True)
        assert r_pre.returncode == 0, r_pre.stderr
        assert (venv / "Scripts" / "python.exe").is_file()
        (venv / "stale-leftover.txt").write_text("partial", encoding="utf-8")
        assert not (venv / ".workbench-ready").exists()

    r1 = _run_cmd(tmp_path, env, stdin_bytes=b"1\r\n", timeout=60)
    out1 = _decode(r1.stdout + r1.stderr)
    assert r1.returncode == 0, out1
    assert "上次没有装完，正在重新准备，可能需要联网，请稍等几分钟" in out1
    assert (venv / ".workbench-ready").is_file()
    assert (venv / "Scripts" / "python.exe").is_file()

    moved = list(tmp_path.glob(".venv-start-old-*"))
    if shape == "python_without_marker":
        assert not moved, f"uv venv --clear 能清掉时不应改名留旧目录：{moved}"
        assert not (venv / "stale-leftover.txt").exists()
    else:
        assert len(moved) == 1, f"uv venv --clear 清不掉时应改名保留：{moved}"
        if shape == "tag_only":
            assert (moved[0] / "CACHEDIR.TAG").is_file()
        else:
            assert (moved[0] / "Scripts").is_dir()

    r2 = _run_cmd(tmp_path, env, stdin_bytes=b"1\r\n", timeout=60)
    out2 = _decode(r2.stdout + r2.stderr)
    assert r2.returncode == 0, out2
    assert "正在启动工作台，请稍等。" in out2
    assert "上次没有装完" not in out2


def test_b_failed_sync_does_not_write_ready_marker(tmp_path):
    """uv sync 失败时绝不写完成标记。"""
    _copy_starter_files(tmp_path, with_lock=False)
    (tmp_path / "pyproject.toml").write_text(
        '[project]\nname = "broken"\nversion = "0.1.0"\ndependencies = ["nonexistent-pkg-xyz-99999"]\n',
        encoding="utf-8",
    )
    (tmp_path / "uv.lock").write_text("version = 1\n", encoding="utf-8")
    r = _run_cmd(tmp_path, _base_env(tmp_path), timeout=60)
    assert r.returncode == 1
    assert not (tmp_path / ".venv-start" / ".workbench-ready").exists()


@pytest.mark.parametrize("link_name,expected_msg", [
    (".venv-start", ".venv-start 是链接"),
    (".workbench-prepare.lock", ".workbench-prepare.lock 是链接"),
])
def test_b_link_venv_is_refused_and_target_untouched(tmp_path, link_name, expected_msg):
    """如果 .venv-start 或 .workbench-prepare.lock 是目录链接（junction），拒绝改动且目标文件夹内容不动。"""
    import _winapi

    work = tmp_path / "app"
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "keep.txt").write_text("do not touch", encoding="utf-8")
    _copy_starter_files(work, with_lock=True)
    _winapi.CreateJunction(str(outside), str(work / link_name))

    r = _run_cmd(work, _base_env(work), stdin_bytes=b"1\r\n\r\n", timeout=30)
    out = _decode(r.stdout + r.stderr)
    assert r.returncode == 1
    assert expected_msg in out
    assert "If scripts are blocked" not in out
    assert sorted(p.name for p in outside.iterdir()) == ["keep.txt"]
    assert (outside / "keep.txt").read_text(encoding="utf-8") == "do not touch"
    assert (work / link_name).is_junction()


def test_b_concurrent_prepare_waits_and_recovers_after_holder_killed(tmp_path):
    """第二个窗口在第一个窗口准备期间只等待并提示；前一个完成则直接复用，前一个被强杀则自动接手重建。"""
    # 1) 前一个窗口正在准备并最终完成
    dir_ok = tmp_path / "ok"
    _copy_starter_files(dir_ok, with_lock=True)
    (dir_ok / "tools" / "launch.py").write_text("import sys; sys.exit(0)\n", encoding="utf-8")
    env_ok = _base_env(dir_ok)
    lock_file = dir_ok / ".workbench-prepare.lock"
    (dir_ok / ".venv-start").mkdir()
    (dir_ok / ".venv-start" / ".gitignore").write_text("*\n", encoding="utf-8")
    (dir_ok / ".venv-start" / "CACHEDIR.TAG").write_text("Signature: 8a477f597d28d172789f06886806bc55\n", encoding="utf-8")

    holder_script = (
        "$fs = [System.IO.File]::Open($args[0], [System.IO.FileMode]::OpenOrCreate, "
        "[System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)\n"
        "Set-Content -LiteralPath $args[1] -Value 'locked'\n"
        "while (!(Test-Path -LiteralPath $args[2])) { Start-Sleep -Milliseconds 50 }\n"
        "$fs.Dispose()\n"
    )
    holder_ps = dir_ok / "hold.ps1"
    holder_ps.write_text(holder_script, encoding="utf-8-sig")
    p_hold = p_wait = None
    try:
        p_hold = subprocess.Popen(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(holder_ps),
             str(lock_file), str(dir_ok / "locked.flag"), str(dir_ok / "release.flag")],
            cwd=dir_ok, env=env_ok, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        end = time.monotonic() + 15
        while not (dir_ok / "locked.flag").exists() and time.monotonic() < end:
            time.sleep(0.05)
        assert (dir_ok / "locked.flag").exists()

        p_wait = subprocess.Popen(
            ["cmd.exe", "/d", "/c", "chcp 65001 >nul && call .\\start.cmd"],
            cwd=dir_ok, env=env_ok, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            startupinfo=_hidden_startup(), creationflags=subprocess.CREATE_NEW_CONSOLE,
        )
        p_wait.stdin.write(b"1\r\n")
        p_wait.stdin.flush()
        time.sleep(1.2)
        assert p_wait.poll() is None, "前一个窗口持准备锁期间，第二个窗口必须等待"
        assert not list(dir_ok.glob(".venv-start-old-*")), "等待期间绝不能动正在建的 .venv-start"
        assert (dir_ok / ".venv-start" / "CACHEDIR.TAG").is_file()

        # 模拟前一个窗口完成准备：建好环境、写完成标记、放锁
        shutil.rmtree(dir_ok / ".venv-start")
        r_sync = subprocess.run(["uv", "sync", "--no-dev", "--frozen"], cwd=dir_ok,
                                env={**env_ok, "UV_PROJECT_ENVIRONMENT": ".venv-start"}, capture_output=True, text=True)
        assert r_sync.returncode == 0, r_sync.stderr
        (dir_ok / ".venv-start" / ".workbench-ready").write_text("ok\n", encoding="utf-8")
        (dir_ok / "release.flag").touch()
        p_hold.wait(timeout=10)
        p_hold = None

        out_w, err_w = p_wait.communicate(timeout=40)
        text_w = _decode(out_w + err_w)
        assert p_wait.returncode == 0, text_w
        assert "另一个窗口正在准备，请稍等" in text_w
        assert "上次没有装完" not in text_w
        assert not list(dir_ok.glob(".venv-start-old-*"))
        p_wait = None
    finally:
        _kill_tree(p_wait)
        _kill_tree(p_hold)

    # 2) 前一个窗口在准备中途被 TerminateProcess 强杀，锁自动释放，第二个窗口接手重建
    dir_kill = tmp_path / "killed"
    _copy_starter_files(dir_kill, with_lock=True)
    (dir_kill / "tools" / "launch.py").write_text("import sys; sys.exit(0)\n", encoding="utf-8")
    env_kill = _base_env(dir_kill)
    (dir_kill / ".venv-start").mkdir()
    (dir_kill / ".venv-start" / ".gitignore").write_text("*\n", encoding="utf-8")
    (dir_kill / ".venv-start" / "CACHEDIR.TAG").write_text("Signature: 8a477f597d28d172789f06886806bc55\n", encoding="utf-8")
    holder_ps2 = dir_kill / "hold.ps1"
    holder_ps2.write_text(holder_script, encoding="utf-8-sig")
    p_hold2 = p_wait2 = None
    try:
        p_hold2 = subprocess.Popen(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(holder_ps2),
             str(dir_kill / ".workbench-prepare.lock"), str(dir_kill / "locked.flag"), str(dir_kill / "never.flag")],
            cwd=dir_kill, env=env_kill, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        end = time.monotonic() + 15
        while not (dir_kill / "locked.flag").exists() and time.monotonic() < end:
            time.sleep(0.05)
        p_wait2 = subprocess.Popen(
            ["cmd.exe", "/d", "/c", "chcp 65001 >nul && call .\\start.cmd"],
            cwd=dir_kill, env=env_kill, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            startupinfo=_hidden_startup(), creationflags=subprocess.CREATE_NEW_CONSOLE,
        )
        p_wait2.stdin.write(b"1\r\n")
        p_wait2.stdin.flush()
        time.sleep(1.2)
        assert p_wait2.poll() is None

        _terminate_single_pid(p_hold2.pid)
        p_hold2.wait(timeout=5)
        p_hold2 = None

        out_w2, err_w2 = p_wait2.communicate(timeout=45)
        text_w2 = _decode(out_w2 + err_w2)
        assert p_wait2.returncode == 0, text_w2
        assert "另一个窗口正在准备，请稍等" in text_w2
        assert "上次没有装完，正在重新准备" in text_w2
        assert (dir_kill / ".venv-start" / ".workbench-ready").is_file()
        p_wait2 = None
    finally:
        _kill_tree(p_wait2)
        _kill_tree(p_hold2)


def test_b_does_not_clear_venv_currently_in_use(tmp_path):
    """别的窗口正在用 .venv-start 运行服务时，就算完成标记丢失也绝不清掉或改名 .venv-start。"""
    _copy_starter_files(tmp_path, with_lock=True, with_fake_runtime=True)
    browser_log = tmp_path / "opened.log"
    env = _launch_env(tmp_path, browser_log)
    p1 = None
    try:
        p1 = subprocess.Popen(
            ["cmd.exe", "/d", "/c", "chcp 65001 >nul && call .\\start.cmd"],
            cwd=tmp_path, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            startupinfo=_hidden_startup(), creationflags=subprocess.CREATE_NEW_CONSOLE,
        )
        p1.stdin.write(b"1\r\n")
        p1.stdin.flush()
        state1 = _wait_for_state(tmp_path / ".workbench-run.json", p1, timeout=45)
        marker = tmp_path / ".venv-start" / ".workbench-ready"
        assert marker.is_file()
        marker.unlink()

        r2 = _run_cmd(tmp_path, env, stdin_bytes=b"\r\n", timeout=30)
        out2 = _decode(r2.stdout + r2.stderr)
        assert r2.returncode == 1
        assert "正在使用" in out2 or "正在运行" in out2
        assert "If scripts are blocked" not in out2
        assert not list(tmp_path.glob(".venv-start-old-*")), "正在使用的环境绝不能改名"
        assert (tmp_path / ".venv-start" / "Scripts" / "python.exe").is_file()
        assert _http_get_json(state1["url"] + "/api/health")["status"] == "ok"
    finally:
        _kill_tree(p1)


def test_b_post_prepare_check_failure_does_not_loop_forever(tmp_path):
    """uv sync 成功后若核对仍不通过，应说清原因直接退出，不无限重装。"""
    _copy_starter_files(tmp_path, with_lock=True)
    ps1 = tmp_path / "tools" / "start.ps1"
    orig = ps1.read_text(encoding="utf-8-sig")
    patched = orig.replace("return ($LASTEXITCODE -eq 0)", "return $false", 1)
    assert patched != orig
    ps1.write_text(patched, encoding="utf-8-sig")

    t0 = time.monotonic()
    r = _run_cmd(tmp_path, _base_env(tmp_path), stdin_bytes=b"\r\n", timeout=20)
    elapsed = time.monotonic() - t0
    out = _decode(r.stdout + r.stderr)
    assert r.returncode == 1
    assert elapsed < 15, f"准备后核对失败不应无限重装，耗时 {elapsed:.1f}s"
    assert "未通过校验" in out
    assert "If scripts are blocked" not in out


def test_b_prepare_lock_is_gitignored():
    """准备阶段锁文件不进 git。"""
    r = subprocess.run(
        ["git", "check-ignore", ".workbench-prepare.lock"],
        cwd=ROOT, capture_output=True, text=True,
    )
    assert r.returncode == 0, r.stderr
    assert ".workbench-prepare.lock" in r.stdout.splitlines()



