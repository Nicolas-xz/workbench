import gc
import json
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest

from workbench import io_util


def test_replace_failure_preserves_document_and_removes_temp(tmp_path, monkeypatch):
    path = tmp_path / "note.md"
    io_util.atomic_write_text(path, "一\r\n", bom=True)
    before = path.read_bytes()
    assert before == "一\r\n".encode("utf-8-sig")

    def fail(src, dest):
        raise PermissionError("locked")

    monkeypatch.setattr(io_util.os, "replace", fail)
    with pytest.raises(PermissionError):
        io_util.atomic_write_text(path, "二")
    assert path.read_bytes() == before
    assert list(tmp_path.iterdir()) == [path]


def test_simultaneous_writes_leave_complete_json_and_backup(tmp_path):
    path = tmp_path / "state.json"
    values = [{"n": i, "text": str(i) * 65536} for i in range(8)]
    io_util.write_json(path, values[0])
    with ThreadPoolExecutor(max_workers=4) as executor:
        list(executor.map(lambda value: io_util.write_json(path, value), values))
    last = io_util.read_json(path)
    assert last in values
    io_util.write_json(path, {}, backup=True)
    assert json.loads((tmp_path / "state.json.bak").read_bytes()) == last
    assert io_util.read_json(path) == {}
    assert not list(tmp_path.glob("*.tmp"))


def test_eight_thread_concurrent_writes_with_backup(tmp_path):
    path = tmp_path / "stress.json"
    initial = {"n": -1, "text": "init"}
    values = [{"n": i, "text": str(i) * 8192} for i in range(64)]
    io_util.write_json(path, initial)
    with ThreadPoolExecutor(max_workers=8) as executor:
        list(executor.map(lambda value: io_util.write_json(path, value, backup=True), values))
    valid = [initial, *values]
    assert io_util.read_json(path) in values
    assert json.loads((tmp_path / "stress.json.bak").read_bytes()) in valid
    assert not list(tmp_path.glob("*.tmp"))
    gc.collect()
    key = os.path.normcase(os.path.abspath(str(path)))
    assert key not in io_util._PATH_LOCKS


def test_transient_replace_permission_error_retries_and_succeeds(tmp_path, monkeypatch):
    path = tmp_path / "busy.txt"
    real_replace = io_util.os.replace
    calls = 0

    def flaky_replace(src, dest):
        nonlocal calls
        calls += 1
        if calls < 3:
            raise PermissionError("external lock")
        return real_replace(src, dest)

    monkeypatch.setattr(io_util.os, "replace", flaky_replace)
    io_util.atomic_write_text(path, "ok", replace_retries=3)
    assert calls == 3
    assert path.read_text(encoding="utf-8") == "ok"
    assert not list(tmp_path.glob("*.tmp"))


def test_same_path_replace_is_serialized_across_threads(tmp_path, monkeypatch):
    path = tmp_path / "serial.json"
    io_util.atomic_write_text(path, "init")
    real_replace = io_util.os.replace
    guard = threading.Lock()
    active = 0
    max_active = 0

    def tracked_replace(src, dest):
        nonlocal active, max_active
        if os.path.normcase(os.path.abspath(str(dest))) == os.path.normcase(os.path.abspath(str(path))):
            with guard:
                active += 1
                max_active = max(max_active, active)
            try:
                time.sleep(0.005)
                return real_replace(src, dest)
            finally:
                with guard:
                    active -= 1
        return real_replace(src, dest)

    monkeypatch.setattr(io_util.os, "replace", tracked_replace)
    with ThreadPoolExecutor(max_workers=8) as executor:
        list(executor.map(lambda i: io_util.atomic_write_text(path, str(i), backup=True, replace_retries=0), range(16)))
    assert max_active == 1
    assert not list(tmp_path.glob("*.tmp"))
