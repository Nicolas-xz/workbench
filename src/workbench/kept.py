"""见过的安排留一份：日程.json 每天清晨整个重写、只剩今天以后，过去几天的行从这里读。
单独一个 data/kept_days.db：旧库旁边没有就自己建，退回旧版本也不碍事。entry 原样存日程.json 里那一天的内容。
只有两处写：schedule.keep（文件变了就存）和 schedule_edit.edit（改留着的那天）；读的时候不写。"""
import json
import logging
import re
import sqlite3
from contextlib import closing
from datetime import date, timedelta
from pathlib import Path

DAYS = 14    # 过去的只留这么多天
WAIT = 5     # 主人在改日程：撞上别的进程在写，最多等几秒
QUICK = .2   # 后台每 2 秒看一次的那趟，等不到就下次
DAY = re.compile(r"\d{4}-\d\d-\d\d")
HM = re.compile(r"([01]\d|2[0-3]):[0-5]\d")
PUT = "INSERT INTO days VALUES(?,?) ON CONFLICT(day) DO UPDATE SET entry=excluded.entry WHERE entry!=excluded.entry"
log = logging.getLogger(__name__)
_told: dict[str, str] = {}  # 写过日志的原因 → 哪件事碰上的；那件事又成了就划掉，再坏再写


def path_for(cfg) -> Path:
    return Path(cfg.db_path).with_name("kept_days.db")


def first(today: date) -> str:
    """最早还留着的那天。"""
    return (today - timedelta(days=DAYS)).isoformat()


def connect(path: Path, wait: float | None = None) -> sqlite3.Connection:
    """打开并拿住留存库的写锁，关掉或提交才放；没提交等于没改。"""
    db = sqlite3.connect(path, timeout=WAIT if wait is None else wait)
    try:
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS days(day TEXT PRIMARY KEY, entry TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS categories(title TEXT PRIMARY KEY, cat TEXT NOT NULL)")
    except BaseException:  # 不关的话 Windows 上这个坏库删不掉、换不了
        db.close()
        raise
    return db


def title_key(title: str) -> str:
    return " ".join((title or "").split())


def category(db, title: str) -> str | None:
    row = db.execute("SELECT cat FROM categories WHERE title=?", (title_key(title),)).fetchone()
    return row[0] if row else None


def categories(path: Path, days: list[dict]) -> dict[str, str]:
    """只查这次显示的标题。旧库还没建表、库暂时打不开时，页面仍按原规则判断。"""
    titles = {title_key(r[2]) for d in days for r in d["rows"] if r[3] != "class" and isinstance(r[2], str)}
    try:
        if titles and path.exists():
            with closing(sqlite3.connect(path.absolute().as_uri() + "?mode=ro", uri=True, timeout=QUICK)) as db:
                return {t: c for t in titles if (c := category(db, t))}
    except (sqlite3.Error, OSError, ValueError):
        pass
    return {}


def set_category(db, title: str, cat: str) -> None:
    db.execute("INSERT OR REPLACE INTO categories VALUES(?, ?)", (title_key(title), cat))


def take(db, day: str) -> dict | None:
    row = db.execute("SELECT entry FROM days WHERE day=?", (day,)).fetchone()
    return json.loads(row[0]) if row else None


def _clean(entry) -> dict | None:
    """去掉读不懂的行；一行都读不懂的那天不算数，真的没安排的算。"""
    if not isinstance(entry, dict) or not isinstance(entry.get("rows"), list):
        return None
    rows = [r for r in entry["rows"] if isinstance(r, list) and len(r) > 3 and isinstance(r[0], str) and HM.fullmatch(r[0]) and isinstance(r[2], str)]
    return {**entry, "rows": rows} if rows or not entry["rows"] else None


def put(db, days: dict) -> None:
    db.executemany(PUT, [(d, json.dumps(e, ensure_ascii=False)) for d, x in days.items() if (e := _clean(x))])


def complain(job: str, text: str, e: Exception) -> None:
    if str(e) not in _told:
        _told[str(e)] = job
        log.warning(text, e)


def fine(job: str) -> None:
    for why, j in list(_told.items()):
        if j == job:
            _told.pop(why, None)


def read(path: Path, day: str) -> dict | None:
    if not path.exists():
        return None
    try:
        with closing(sqlite3.connect(path, timeout=1)) as db:
            entry = take(db, day)
    except (sqlite3.Error, OSError, ValueError) as e:
        if "no such table" not in str(e):  # 刚建好、还没存过东西的库：就是没有
            complain(day, "留着的安排读不了：%s", e)
        return None
    fine(day)
    return entry


def save(path: Path, days: dict, listed, today: date, fresh=lambda: True, wait: float | None = None) -> bool:
    """days 是文件里的几天，listed 是文件里写了的所有天。文件里没有的：过去的留着，今天和以后的就是删了，一起删；listed 是 None 就一天都不删。
    拿到锁以后 fresh() 说文件已经又变了，就一行不写、回 False。"""
    old, now = first(today), today.isoformat()
    with closing(connect(path, wait)) as db, db:
        if not fresh():
            return False
        put(db, {d: e for d, e in days.items() if DAY.fullmatch(d) and d >= old})
        if listed is not None:
            gone = [(d,) for d, in db.execute("SELECT day FROM days WHERE day<? OR day>=?", (old, now)) if d < old or d not in listed]
            db.executemany("DELETE FROM days WHERE day=?", gone)
    return True
