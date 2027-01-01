"""SQLite 连接归调用方关闭。初始化失败时立即关闭，不让 Windows 留着文件锁。"""
import sqlite3
from contextlib import contextmanager
from pathlib import Path


def connect(path, *, timeout=5, rows=False, schema="", setup=None) -> sqlite3.Connection:
    db = sqlite3.connect(path, timeout=timeout)
    try:
        if rows:
            db.row_factory = sqlite3.Row
        if schema:
            db.executescript(schema)
        if setup:
            setup(db)
        return db
    except BaseException:
        db.close()
        raise


def read_only(path: Path, *, timeout=5) -> sqlite3.Connection:
    return sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=timeout)


@contextmanager
def immediate(db):
    """检查和写入在同一把写锁内进行。外层仍负责关闭连接。"""
    with db:
        db.execute("BEGIN IMMEDIATE")
        yield db
