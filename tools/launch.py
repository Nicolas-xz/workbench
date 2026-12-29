"""Interactive Windows launcher. Keep the port reserved until uvicorn takes it."""
import ctypes
import json
import multiprocessing
import os
import socket
import sys
import time
import webbrowser
from pathlib import Path
from urllib.request import build_opener, ProxyHandler

EXPLAINED_EXIT = 42
ALREADY_RUNNING_EXIT = 43
LOCK_FILE = ".workbench.lock"
RUN_FILE = ".workbench-run.json"
WAIT_TIMEOUT = 60.0
POLL_INTERVAL = 0.2
MODE_NAMES = {"1": "演示数据", "2": "你自己的数据"}
CHOICE_LABELS = {"1": "先看演示", "2": "用我自己的数据"}


def _lock_fd(fd):
    if os.name == "nt":
        import msvcrt

        os.lseek(fd, 0, os.SEEK_SET)
        msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
    else:
        import fcntl

        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)


def _unlock_fd(fd):
    if os.name == "nt":
        import msvcrt

        os.lseek(fd, 0, os.SEEK_SET)
        msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
    else:
        import fcntl

        fcntl.flock(fd, fcntl.LOCK_UN)


def try_acquire_lock(lock_path):
    fd = os.open(lock_path, os.O_CREAT | os.O_RDWR)
    try:
        _lock_fd(fd)
        return fd
    except OSError:
        os.close(fd)
        return None


def release_lock(fd):
    try:
        _unlock_fd(fd)
    except OSError:
        pass
    try:
        os.close(fd)
    except OSError:
        pass


def _pid_alive(pid):
    if not isinstance(pid, int) or pid <= 0:
        return False
    if os.name == "nt":
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        handle = kernel32.OpenProcess(0x1000, False, pid)
        if not handle:
            return ctypes.get_last_error() == 5
        try:
            code = ctypes.c_ulong()
            if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
                return False
            return code.value == 259  # STILL_ACTIVE
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def write_run_state(path, state):
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
    for left in range(10, -1, -1):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if not left:
                try:
                    tmp.unlink()
                except OSError:
                    pass
                raise
            time.sleep(0.02)


def read_run_state(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def clear_run_state(path, pid):
    state = read_run_state(path)
    if state is not None and state.get("pid") != pid:
        return
    try:
        path.unlink()
    except OSError:
        pass


def _mismatch_message(running_choice, wanted_choice):
    running_name = MODE_NAMES.get(running_choice, f"模式 {running_choice}")
    wanted_label = CHOICE_LABELS.get(wanted_choice, f"模式 {wanted_choice}")
    return f"工作台已经开着，当前是「{running_name}」。请先关掉那个工作台窗口，再重新双击选择「{wanted_label}」。"


def _wait_for_existing(lock_path, run_path, choice, wait_timeout=WAIT_TIMEOUT, poll_interval=POLL_INTERVAL):
    deadline = time.monotonic() + wait_timeout
    announced_wait = False
    while True:
        state = read_run_state(run_path)
        live = state is not None and _pid_alive(state.get("pid"))
        if live:
            running_choice = state.get("choice")
            if running_choice in MODE_NAMES and running_choice != choice:
                raise SystemExit(_mismatch_message(running_choice, choice))
            if state.get("status") == "ready" and state.get("url"):
                url = state["url"]
                print(f"工作台已经开着，已为您打开 {url}", flush=True)
                webbrowser.open(url)
                return ALREADY_RUNNING_EXIT if os.environ.get("WORKBENCH_LAUNCH_NOTICE") == "1" else 0
        probe = try_acquire_lock(lock_path)
        if probe is not None:
            release_lock(probe)
            raise SystemExit("另一个工作台窗口启动失败或已关闭。请查看原窗口提示后重新双击。")
        if time.monotonic() >= deadline:
            raise SystemExit(f"等待超过 {int(wait_timeout)} 秒，另一个工作台窗口仍未就绪。请查看原窗口状态后再试。")
        if not announced_wait:
            print("另一个工作台窗口正在启动，请稍等…", flush=True)
            announced_wait = True
        time.sleep(poll_interval)


def reserve(ports=range(8890, 8900)):
    for port in ports:
        sock = socket.socket()
        try:
            sock.bind(("127.0.0.1", port))
            return sock
        except OSError:
            sock.close()
    raise SystemExit("8890–8899 端口都无法使用。请关闭之前打开的工作台窗口再试。")


def serve(sock):
    import uvicorn
    from workbench.api import app

    server = uvicorn.Server(uvicorn.Config(app, log_level="warning"))
    server.run(sockets=[sock])


def ready(url, child):
    opener = build_opener(ProxyHandler({}))
    while child.is_alive():
        try:
            with opener.open(url + "/api/health", timeout=10) as response:
                if json.load(response)["status"] in ("ok", "degraded"):
                    return True
        except (OSError, ValueError, KeyError):
            pass
        time.sleep(0.3)
    return False


def main(choice, wait_timeout=WAIT_TIMEOUT):
    from starter import prepare

    root = Path.cwd()
    lock_path = root / LOCK_FILE
    run_path = root / RUN_FILE
    fd = try_acquire_lock(lock_path)
    if fd is None:
        return _wait_for_existing(lock_path, run_path, choice, wait_timeout=wait_timeout)
    pid = os.getpid()
    started = False
    try:
        write_run_state(run_path, {"pid": pid, "choice": choice, "status": "starting", "url": None})
        prepare(choice)
        with reserve() as sock:
            url = f"http://127.0.0.1:{sock.getsockname()[1]}"
            child = multiprocessing.get_context("spawn").Process(target=serve, args=(sock,), daemon=True)
            child.start()
            if not ready(url, child):
                raise SystemExit("工作台没能启动。请检查配置文件和文件夹权限后重试。")
            started = True
            write_run_state(run_path, {"pid": pid, "choice": choice, "status": "ready", "url": url})
            print(f"工作台服务已启动，关闭本窗口即可停止。浏览器未打开时请访问 {url}", flush=True)
            webbrowser.open(url)
            child.join()
            return child.exitcode
    except BaseException:
        if not started:
            try:
                write_run_state(run_path, {"pid": pid, "choice": choice, "status": "failed", "url": None})
            except OSError:
                pass
        raise
    finally:
        if started:
            clear_run_state(run_path, pid)
        release_lock(fd)


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1]))
    except KeyboardInterrupt:
        pass
    except SystemExit as exc:
        if isinstance(exc.code, str):
            print(exc.code, file=sys.stderr, flush=True)
            sys.exit(EXPLAINED_EXIT)
        raise
