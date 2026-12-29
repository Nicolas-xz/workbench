"""Interactive Windows launcher. Keep the port reserved until uvicorn takes it."""
import json
import multiprocessing
import socket
import sys
import time
import webbrowser
from urllib.request import build_opener, ProxyHandler

EXPLAINED_EXIT = 42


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


def main(choice):
    from starter import prepare

    prepare(choice)
    with reserve() as sock:
        url = f"http://127.0.0.1:{sock.getsockname()[1]}"
        child = multiprocessing.get_context("spawn").Process(target=serve, args=(sock,), daemon=True)
        child.start()
        if not ready(url, child):
            raise SystemExit("工作台没能启动。请检查配置文件和文件夹权限后重试。")
        print(f"工作台服务已启动，关闭本窗口即可停止。浏览器未打开时请访问 {url}", flush=True)
        webbrowser.open(url)
        child.join()
        return child.exitcode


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
