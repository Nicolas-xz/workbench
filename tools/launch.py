"""Interactive Windows launcher. Keep the port reserved until uvicorn takes it."""
import json
import multiprocessing
import multiprocessing.connection
import os
import secrets
import socket
import sys
import threading
import time
import webbrowser
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, build_opener

EXPLAINED_EXIT = 42
ALREADY_RUNNING_EXIT = 43
LOCK_FILE = ".workbench.lock"
RUN_FILE = ".workbench-run.json"
INSTANCE_PATH = "/__workbench_launch__"
WAIT_TIMEOUT = 60.0
POLL_INTERVAL = 0.2
PROBE_TIMEOUT = 1.0
HEALTH_TIMEOUT = 2.0
MODE_NAMES = {"1": "演示数据", "2": "你自己的数据"}
CHOICE_LABELS = {"1": "先看演示", "2": "用我自己的数据"}


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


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


def clear_run_state(path, token):
    state = read_run_state(path)
    if state is not None and state.get("token") != token:
        return
    try:
        path.unlink()
    except OSError:
        pass


def _is_local_url(url):
    if not isinstance(url, str):
        return False
    parsed = urlsplit(url)
    return (
        parsed.scheme == "http"
        and parsed.hostname == "127.0.0.1"
        and parsed.port is not None
        and parsed.username is None
        and parsed.password is None
        and parsed.path in ("", "/")
        and not parsed.query
        and not parsed.fragment
    )


def probe_instance(url, expected_token, timeout=PROBE_TIMEOUT, opener=None):
    if not _is_local_url(url) or not isinstance(expected_token, str) or not expected_token:
        return False
    client = opener or build_opener(ProxyHandler({}), _NoRedirect())
    try:
        with client.open(url.rstrip("/") + INSTANCE_PATH, timeout=timeout) as response:
            if getattr(response, "status", 200) != 200:
                return False
            data = json.load(response)
            return isinstance(data, dict) and data.get("token") == expected_token
    except (OSError, ValueError, KeyError, TypeError):
        return False


def _mismatch_message(running_choice, wanted_choice):
    running_name = MODE_NAMES.get(running_choice, f"模式 {running_choice}")
    wanted_label = CHOICE_LABELS.get(wanted_choice, f"模式 {wanted_choice}")
    return f"工作台已经开着，当前是「{running_name}」。请先关掉那个工作台窗口，再重新双击选择「{wanted_label}」。"


def _acquire_or_wait(lock_path, run_path, choice, wait_timeout=WAIT_TIMEOUT, poll_interval=POLL_INTERVAL):
    fd = try_acquire_lock(lock_path)
    if fd is not None:
        return fd, None
    deadline = time.monotonic() + wait_timeout
    announced_wait = False
    while True:
        fd = try_acquire_lock(lock_path)
        if fd is not None:
            print("前一个窗口没有启动成功或已关闭，由这个窗口启动。", flush=True)
            return fd, None
        state = read_run_state(run_path)
        if state is not None and state.get("status") == "ready" and probe_instance(state.get("url"), state.get("token")):
            running_choice = state.get("choice")
            if running_choice in MODE_NAMES and running_choice != choice:
                raise SystemExit(_mismatch_message(running_choice, choice))
            url = state["url"]
            print(f"工作台已经开着，已为您打开 {url}", flush=True)
            webbrowser.open(url)
            return None, (ALREADY_RUNNING_EXIT if os.environ.get("WORKBENCH_LAUNCH_NOTICE") == "1" else 0)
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


def _wrap_app(app, token):
    body = json.dumps({"token": token}).encode("utf-8")
    headers = [
        (b"content-type", b"application/json"),
        (b"content-length", str(len(body)).encode("ascii")),
        (b"cache-control", b"no-store"),
    ]

    async def wrapped(scope, receive, send):
        if scope.get("type") == "http" and scope.get("path") == INSTANCE_PATH:
            await send({"type": "http.response.start", "status": 200, "headers": headers})
            await send({"type": "http.response.body", "body": body})
            return
        await app(scope, receive, send)

    return wrapped


def _watch_parent():
    parent = multiprocessing.parent_process()
    if parent is None:
        return

    def _exit_with_parent():
        multiprocessing.connection.wait([parent.sentinel])
        os._exit(0)

    threading.Thread(target=_exit_with_parent, daemon=True).start()


def serve(sock, token):
    _watch_parent()
    import uvicorn
    from workbench.api import app

    server = uvicorn.Server(uvicorn.Config(_wrap_app(app, token), log_level="warning"))
    server.run(sockets=[sock])


def ready(url, child, token):
    opener = build_opener(ProxyHandler({}), _NoRedirect())
    while child.is_alive():
        if probe_instance(url, token, timeout=PROBE_TIMEOUT, opener=opener):
            try:
                with opener.open(url.rstrip("/") + "/api/health", timeout=HEALTH_TIMEOUT) as response:
                    data = json.load(response)
                    if isinstance(data, dict) and data.get("status") in ("ok", "degraded"):
                        return True
            except (OSError, ValueError, KeyError, TypeError):
                pass
        time.sleep(0.2)
    return False


def main(choice, wait_timeout=WAIT_TIMEOUT):
    from starter import prepare

    root = Path.cwd()
    lock_path = root / LOCK_FILE
    run_path = root / RUN_FILE
    fd, existing_code = _acquire_or_wait(lock_path, run_path, choice, wait_timeout=wait_timeout)
    if fd is None:
        return existing_code
    pid = os.getpid()
    token = secrets.token_hex(16)
    started = False
    child = None
    try:
        write_run_state(run_path, {"pid": pid, "token": token, "choice": choice, "status": "starting", "url": None})
        prepare(choice)
        with reserve() as sock:
            url = f"http://127.0.0.1:{sock.getsockname()[1]}"
            child = multiprocessing.get_context("spawn").Process(target=serve, args=(sock, token), daemon=True)
            child.start()
            if not ready(url, child, token):
                raise SystemExit("工作台没能启动。请检查配置文件和文件夹权限后重试。")
            started = True
            write_run_state(run_path, {"pid": pid, "token": token, "choice": choice, "status": "ready", "url": url})
            print(f"工作台服务已启动，关闭本窗口即可停止。浏览器未打开时请访问 {url}", flush=True)
            webbrowser.open(url)
            child.join()
            return child.exitcode
    except BaseException:
        if not started:
            try:
                write_run_state(run_path, {"pid": pid, "token": token, "choice": choice, "status": "failed", "url": None})
            except OSError:
                pass
        raise
    finally:
        if child is not None and child.is_alive():
            child.terminate()
            child.join(timeout=5)
        if started:
            clear_run_state(run_path, token)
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
