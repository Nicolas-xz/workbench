import os
import shutil
import subprocess
import sys
from io import BytesIO
from pathlib import Path
from unittest.mock import Mock, call, patch

import pytest

from tools import launch


def test_ports():
    with launch.reserve() as first:
        host, port = first.getsockname()
        assert host == "127.0.0.1"  # 只给本机开，局域网连不上
        with pytest.raises(SystemExit, match="端口"):
            launch.reserve([port])
        with launch.reserve() as second:
            assert port < second.getsockname()[1] <= 8899


def test_health_before_browser():
    child = Mock()
    child.is_alive.side_effect = [True, True, True, True, False]
    with patch.object(launch, "build_opener") as factory:
        probe = factory.return_value.open
        probe.side_effect = [
            OSError(),
            BytesIO(b'{"token":"wrong"}'),
            BytesIO(b'{"token":"tok-1"}'),
            BytesIO(b"{}"),
            BytesIO(b'{"token":"tok-1"}'),
            BytesIO(b'{"status":"ok"}'),
        ]
        assert launch.ready("http://127.0.0.1:8890", child, "tok-1")
        urls = [c.args[0] for c in probe.call_args_list]
        assert any(u.endswith(launch.INSTANCE_PATH) for u in urls)
        assert urls[-1].endswith("/api/health")
        assert all(c.kwargs.get("timeout", 99) <= 3.0 for c in probe.call_args_list)
        assert not launch.ready("http://127.0.0.1:8890", child, "tok-1")


def test_wrap_app_answers_token_and_delegates():
    import asyncio
    import json

    seen = []

    async def inner(scope, receive, send):
        seen.append((scope["type"], scope.get("path")))
        if scope["type"] == "http":
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b'{"status":"ok"}'})

    wrapped = launch._wrap_app(inner, "secret-token-42")

    async def call_http(path):
        msgs = []
        async def recv():
            return {"type": "http.request", "body": b"", "more_body": False}
        async def send(m):
            msgs.append(m)
        await wrapped({"type": "http", "method": "GET", "path": path, "headers": []}, recv, send)
        return msgs

    inst_msgs = asyncio.run(call_http(launch.INSTANCE_PATH))
    assert inst_msgs[0]["status"] == 200
    assert json.loads(inst_msgs[1]["body"].decode("utf-8")) == {"token": "secret-token-42"}
    assert seen == []

    health_msgs = asyncio.run(call_http("/api/health"))
    assert health_msgs[1]["body"] == b'{"status":"ok"}'
    assert seen == [("http", "/api/health")]

    asyncio.run(wrapped({"type": "lifespan"}, None, None))
    assert seen == [("http", "/api/health"), ("lifespan", None)]


@pytest.mark.parametrize("up", [False, True])
def test_main_opens_browser_once_after_ready(tmp_path, monkeypatch, up):
    assert not hasattr(launch, "_pid_alive")
    monkeypatch.chdir(tmp_path)
    calls = Mock()
    calls.ready.return_value = up
    child = calls.context.return_value.Process.return_value
    child.exitcode = 0
    child.is_alive.return_value = False
    monkeypatch.setitem(sys.modules, "starter", Mock(prepare=calls.prepare))
    monkeypatch.setattr(launch.multiprocessing, "get_context", calls.context)
    monkeypatch.setattr(launch, "ready", calls.ready)
    monkeypatch.setattr(launch.webbrowser, "open", calls.open)
    if up:
        assert launch.main("1") == 0
    else:
        with pytest.raises(SystemExit, match="没能启动"):
            launch.main("1")
    calls.prepare.assert_called_once_with("1")
    sock, token = calls.context.return_value.Process.call_args.kwargs["args"]
    url, waited, ready_token = calls.ready.call_args.args
    assert isinstance(token, str) and len(token) >= 16 and ready_token == token
    assert waited is child and url.startswith("http://127.0.0.1:889") and sock.fileno() == -1
    assert calls.open.call_args_list == ([call(url)] if up else [])
    steps = [c[0] for c in calls.mock_calls if c[0] in ("prepare", "ready", "open")]
    assert steps == ["prepare", "ready", "open"][:2 + up]


def test_windows_files():
    root = Path(__file__).parents[1]
    cmd = (root / "start.cmd").read_bytes()
    assert b"-encodedcommand" not in cmd.lower()
    assert cmd.isascii() and b"\n" not in cmd.replace(b"\r\n", b"")
    script = (root / "tools/start.ps1").read_bytes()
    assert script.startswith(b"\xef\xbb\xbf") and b"sync --no-dev" in script


@pytest.mark.skipif(os.name != "nt", reason="cmd.exe")
@pytest.mark.parametrize("page", [936, 850])
@pytest.mark.parametrize("missing", [True, False])
def test_failure_messages(tmp_path, page, missing):
    root = Path(__file__).parents[1]
    shutil.copy(root / "start.cmd", tmp_path)
    if not missing:
        (tmp_path / "tools").mkdir()
        (tmp_path / "tools/start.ps1").write_text("exit 1", encoding="utf-8-sig")
    startup = subprocess.STARTUPINFO()
    startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    startup.wShowWindow = subprocess.SW_HIDE
    result = subprocess.run(["cmd.exe", "/d", "/c", f"chcp {page} && chcp && call .\\start.cmd"],
                            cwd=tmp_path, input=b"\r\n", capture_output=True, timeout=30,
                            startupinfo=startup, creationflags=subprocess.CREATE_NEW_CONSOLE)
    assert result.returncode == 1 and str(page).encode() in result.stdout, result
    assert (b"Extract the entire ZIP" if missing else b"ask your administrator") in result.stdout
