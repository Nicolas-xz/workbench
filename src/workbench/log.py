"""完成记录和不会的问题。网页上点「完成」、知识库里的 Claude 会话通过 MCP 记一笔，都写进 data/log.db。
单独一个库文件：变动只推 "log"，不会让健身页跟着刷新。"""
import sqlite3
from datetime import date, datetime
from pathlib import Path

SCHEMA = """CREATE TABLE IF NOT EXISTS log(
 id INTEGER PRIMARY KEY, at TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
 start TEXT, course TEXT, note TEXT, source TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0)"""
# 同一件事：哪天、标题、几点开始（没写时间的，存空和存 '' 都算）
SAME = "kind='done' AND day=? AND title=? AND IFNULL(start,'')=?"
KINDS = ("done", "question", "change")  # change：日程被改了一次（title 是那句说明，note 是用户说的原因）


def path_for(cfg) -> Path:
    return Path(cfg.db_path).with_name("log.db")


def connect(path: Path) -> sqlite3.Connection:
    db = sqlite3.connect(path, timeout=5)  # 网页和 MCP 两个进程都会写：撞上锁就等一会儿
    db.row_factory = sqlite3.Row
    db.execute(SCHEMA)
    return db


def norm(s: str) -> str:
    return " ".join(s.split())  # 网页那边用同一条规则比对标题


def _key(day: date, title: str, start: str | None) -> tuple:
    return day.isoformat(), norm(title), start or ""


def add(db, kind: str, title: str, day: date, *, start: str | None = None, course: str | None = None,
        note: str | None = None, source: str = "web") -> int:
    """记一笔，返回 id。同一天同一件事（开始时间 + 标题）重复点完成只算一次。"""
    title = norm(title or "")
    if kind not in KINDS or not title:
        raise ValueError("kind 只能是 done / question / change，标题不能为空")
    with db:
        db.execute("BEGIN IMMEDIATE")  # 查和插在同一把写锁里：手机上连点两下「完成」不会两个都查到「没有」
        if kind == "done":
            row = db.execute(f"SELECT id FROM log WHERE {SAME}", _key(day, title, start)).fetchone()
            if row:
                return row[0]
        cur = db.execute("INSERT INTO log(at, day, kind, title, start, course, note, source) VALUES(?,?,?,?,?,?,?,?)",
                         (datetime.now().astimezone().isoformat(timespec="seconds"), day.isoformat(), kind, title,
                          start, course, note, source))
    return cur.lastrowid


def blend(notes) -> str | None:
    """几句备注合成一句：一样的、已经包在里面的不重复。"""
    out = ""
    for n in ((n or "").strip() for n in notes):
        if n not in out:
            out = n if out in n else f"{out}；{n}"
    return out or None


def put_done(db, day: date, title: str, start: str | None, note: str | None, olds=(), carry: bool = False) -> None:
    """打勾，olds 是这件事以前待过的位置 (哪天, 标题, 几点)：合备注、写新位置、撤旧位置在一个写事务里，要么全成要么不动。
    carry=True 是挪了安排以后勾跟过去：旧位置上都没有勾（主人撤了，或者已经跟过去了）就什么都不做，备注用旧的那几句。
    新位置已经有勾就把备注并进去，不丢哪一句。"""
    if not norm(title or ""):
        raise ValueError("标题不能为空")
    key = _key(day, title, start)
    with db:
        db.execute("BEGIN IMMEDIATE")
        find = lambda k: db.execute(f"SELECT id, note FROM log WHERE {SAME}", k).fetchone()
        there = find(key)
        rows = [r for k in dict.fromkeys(_key(*o) for o in olds) if k != key and (r := find(k))]
        if carry and not rows:
            return
        had = there and there["note"]
        text = blend([*(r["note"] for r in rows), had] if carry else [had, note])
        stay = there or (rows and rows[0])  # 留下的那条改位置，不重写：什么时候做完的、谁记的都还在
        if stay:
            db.executemany("DELETE FROM log WHERE id=?", [(r["id"],) for r in rows if r["id"] != stay["id"]])
            db.execute("UPDATE log SET day=?, title=?, start=?, note=? WHERE id=?", (*key[:2], start, text, stay["id"]))
        else:
            db.execute("INSERT INTO log(at, day, kind, title, start, note, source) VALUES(?,?,'done',?,?,?,'web')",
                       (datetime.now().astimezone().isoformat(timespec="seconds"), *key[:2], start, text))


def undo_done(db, day: date, title: str, start: str | None = None, olds=()) -> int:
    """撤勾；这件事以前待过的位置 olds 上的一起撤。"""
    with db:
        return sum(db.execute(f"DELETE FROM log WHERE {SAME}", k).rowcount
                   for k in {_key(*o) for o in ((day, title, start), *olds)})


def has_done(db, places) -> bool:
    """这几个位置 (哪天, 标题, 几点) 上还有没有勾。"""
    return any(db.execute(f"SELECT 1 FROM log WHERE {SAME}", _key(*o)).fetchone() for o in places)


def between(db, start: date, end: date) -> list[dict]:
    """完成记录和问题（不含 change）。"""
    rows = db.execute("SELECT * FROM log WHERE kind!='change' AND day BETWEEN ? AND ? ORDER BY day, at",
                      (start.isoformat(), end.isoformat()))
    return [dict(r) for r in rows]


def changes(db, start: date, end: date) -> list[dict]:
    rows = db.execute("SELECT * FROM log WHERE kind='change' AND day BETWEEN ? AND ? ORDER BY day, at",
                      (start.isoformat(), end.isoformat()))
    return [dict(r) for r in rows]


def open_questions(db, course: str | None = None) -> list[dict]:
    rows = db.execute("SELECT * FROM log WHERE kind='question' AND resolved=0 AND (? IS NULL OR course=?) ORDER BY at DESC",
                      (course, course))
    return [dict(r) for r in rows]


def course_of(db, qid: int) -> str | None:
    row = db.execute("SELECT course FROM log WHERE id=? AND kind='question'", (qid,)).fetchone()
    return row[0] if row else None


def resolve(db, qid: int) -> bool:
    with db:
        return db.execute("UPDATE log SET resolved=1 WHERE id=? AND kind='question'", (qid,)).rowcount == 1
