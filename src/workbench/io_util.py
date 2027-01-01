"""本机文件读写。调用方负责创建父目录和锁住读改写操作。"""
import json
import os
import shutil
import tempfile
import threading
import time
import weakref
from contextlib import contextmanager
from pathlib import Path

# Windows 上跨进程（如杀毒/同步软件）短暂占用目标时，替换可能报拒绝访问；递增短退避（10ms→80ms，总计 0.36s）。
_RETRIES = 8 if os.name == "nt" else 0
_RETRY_BASE = 0.01


class _PathLock:
    __slots__ = ("_lock", "__weakref__")

    def __init__(self):
        self._lock = threading.RLock()

    def __enter__(self):
        self._lock.acquire()
        return self

    def __exit__(self, exc_type, exc, tb):
        self._lock.release()


_LOCKS_GUARD = threading.Lock()
_PATH_LOCKS: weakref.WeakValueDictionary[str, _PathLock] = weakref.WeakValueDictionary()


def _path_lock(path: Path) -> _PathLock:
    key = os.path.normcase(os.path.abspath(str(path)))
    with _LOCKS_GUARD:
        lock = _PATH_LOCKS.get(key)
        if lock is None:
            lock = _PathLock()
            _PATH_LOCKS[key] = lock
        return lock


def _replace_with_retry(src: str, dest: Path, retries: int) -> None:
    for attempt in range(retries + 1):
        try:
            os.replace(src, dest)
            return
        except PermissionError:
            if attempt == retries:
                raise
            time.sleep(_RETRY_BASE * (attempt + 1))


def _backup_existing(path: Path, replace_retries: int) -> None:
    if not path.exists():
        return
    bak = path.with_name(path.name + ".bak")
    with atomic_file(bak, replace_retries=replace_retries) as copy, path.open("rb") as old:
        shutil.copyfileobj(old, copy)


@contextmanager
def atomic_file(path: Path, *, backup=False, sync=False, replace_retries=_RETRIES):
    """同目录内写完再替换。每次独占一个临时文件，替换与备份按目标路径加锁串行。"""
    path = Path(path)
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as stream:
            yield stream
            if sync:
                stream.flush()
                os.fsync(stream.fileno())
        with _path_lock(path):
            if backup:
                _backup_existing(path, replace_retries)
            _replace_with_retry(tmp, path, replace_retries)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def atomic_write_text(path: Path, text: str, backup=False, *, bom=False, sync=False, replace_retries=_RETRIES):
    with atomic_file(path, backup=backup, sync=sync, replace_retries=replace_retries) as stream:
        stream.write(text.encode("utf-8-sig" if bom else "utf-8"))


def read_json(path: Path, *, encoding="utf-8-sig", errors="strict"):
    return json.loads(path.read_text(encoding=encoding, errors=errors))


def write_json(path: Path, data, indent=1, *, backup=False, sync=False, end=""):
    text = json.dumps(data, ensure_ascii=False, indent=indent) + end
    atomic_write_text(path, text.replace("\n", os.linesep), backup, sync=sync)


def frontmatter(text: str):
    """单行属性按原顺序返回，保留重名项。开头的 --- 没闭合时正文为 None。"""
    if not text.startswith("---"):
        return [], text
    head, sep, body = text[3:].partition("---")
    pairs = [line.split(":", 1) for line in head.splitlines() if ":" in line]
    return [(key.strip(), value.strip()) for key, value in pairs], body if sep else None
