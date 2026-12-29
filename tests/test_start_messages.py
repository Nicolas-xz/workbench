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

ROOT = Path(__file__).parents[1]
pytestmark = pytest.mark.skipif(os.name != "nt", reason="start.cmd / start.ps1 只在 Windows 上跑")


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


def _copy_starter_files(dest: Path, *, with_lock: bool = True):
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


