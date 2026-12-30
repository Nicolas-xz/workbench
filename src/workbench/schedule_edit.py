"""在工作台里改日程：挪时间、改文字、加一件、删一件。
立刻改 日程.json（页面马上看到），同时在同目录的「给日程助手的话.md」末尾记一行，
第二天清晨的排程照着改两周日程表.html，再导出时就不会把用户的改动冲掉。"""
import errno
import json
import os
import re
import sqlite3
import tempfile
import threading
import time
from contextlib import contextmanager
from datetime import date
from pathlib import Path

from workbench import kept
from workbench.kept import HM, title_key as _norm

NOTES = "给日程助手的话.md"
KINDS = {"class", "must", "proj", "flex", "life"}
CATEGORIES = {"ai": "AI 学习", "sport": "健身", "habit": "习惯", "perso": "私事", "meal": "吃饭"}
CATEGORY_KIND = {"ai": "proj", "sport": "must", "habit": "must", "perso": "flex", "meal": "life"}
WD = "一二三四五六日"
_LOCK = threading.Lock()  # 同一进程里 edit / dayflow 共用这一把锁，避免读改写互相覆盖


class Conflict(Exception):
    pass


class Half(Exception):
    """新位置写上了、旧位置没删掉：再来一次会多一条。"""


class KeptBusy(OSError):
    """只有留着的那几天写不了，一个字都没写。"""


@contextmanager
def _schedule_lock(p: Path):
    """锁住固定的旁文件。日程本身会换名，锁文件也不能删，否则另一个进程可能锁到另一份。"""
    lock_path = p.with_name(p.name + ".lock")
    with lock_path.open("a+b") as lock:
        lock.seek(0)
        deadline = time.monotonic() + kept.WAIT
        while True:
            try:
                if os.name == "nt":
                    import msvcrt
                    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError as e:
                if e.errno not in (errno.EACCES, errno.EAGAIN) or time.monotonic() >= deadline:
                    raise
                time.sleep(0.02)
        yield  # 关闭文件描述符时释放锁


@contextmanager
def queue(schedule_json: Path, kept_db: Path | None):
    """从读之前排到写完。日程文件独立排队，留存库拿不到锁时仍可改日程文件。"""
    with _LOCK, _schedule_lock(schedule_json):
        try:
            db = kept.connect(kept_db) if kept_db else None
        except (sqlite3.Error, OSError):
            db = None
        try:
            yield db
        finally:
            if db:
                db.close()


def _guess(row: list) -> str:
    """首次指定类别时，按周计划 category 的顺序还原备注里的旧类别。"""
    title, kind = row[2].strip(), row[3]
    if re.match(r"早餐|午餐|晚餐|早饭|午饭|晚饭|Petit-déj|Déjeuner|Dîner", title, re.I) or kind == "life":
        return "meal"
    if re.search(r"打电话|appel", title, re.I):
        return "perso"
    if re.search(r"^健身|力量训练|肩背训练|游泳|骑行|晨跑|\b(sport|gym|jambes|pect|dos)\b", title, re.I | re.ASCII):
        return "sport"
    if kind == "flex":
        return "perso"
    if kind == "proj" or re.search(r"^(学习路线|编码课|学习地图)|parcours\s*ia|\b(py\d|pj\d|python)\b", title, re.I | re.ASCII):
        return "ai"
    return "habit"


def _hm(s: str, empty_ok: bool = False) -> str:
    if empty_ok and not s:
        return ""
    if not isinstance(s, str) or not HM.fullmatch(s):
        raise ValueError(f"时间要写成 HH:MM：{s!r}")
    return s


def _label(day: str) -> str:
    d = date.fromisoformat(day)
    return f"周{WD[d.weekday()]} {d.month}-{d.day}"


def _write_atomic(p: Path, text: str, bom: bool, *, replace_retries: int = 0) -> None:
    fd, tmp = tempfile.mkstemp(dir=p.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write((b"\xef\xbb\xbf" if bom else b"") + text.encode("utf-8"))
            f.flush()
            os.fsync(f.fileno())  # 先落盘再换名：不然拔盘断电时可能换上一个空文件
        for attempt in range(replace_retries + 1):
            try:
                os.replace(tmp, p)
                break
            except PermissionError:
                if attempt == replace_retries:
                    raise
                time.sleep(0.05)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def _note(schedule_json: Path, line: str, today: date) -> None:
    p = schedule_json.parent / NOTES
    raw = p.read_bytes() if p.exists() else b""
    nl = "\r\n" if b"\r\n" in raw else "\n"
    text = raw.decode("utf-8-sig")
    if text and not text.endswith(("\n", "\r")):
        text += nl
    text += f"- {today.month}-{today.day}（工作台改动）：{line}{nl}"
    _write_atomic(p, text, raw.startswith(b"\xef\xbb\xbf"))


def apply(days: dict, op: dict, *, previous: str | None = None) -> tuple[str, str, list | None, list | None]:
    """在内存里改 days（日程.json 的 "days"），不碰文件。
    返回（留给排程的那句话，改完落在哪天，改前那一行，改后那一行）；add 没有改前，delete 没有改后，没变化时那句话是空的。"""
    kind = op.get("op")
    cat = op.get("cat")
    if "cat" in op and (kind not in ("add", "update") or not isinstance(cat, str) or cat not in CATEGORIES
                        or op.get("kind") == "class"):
        raise ValueError("类别不对")
    day = op.get("day")
    if day not in days:
        raise ValueError(f"日程里没有 {day} 这一天")

    def find(d: str) -> int:
        rows = days[d]["rows"]
        for i, r in enumerate(rows):
            if r[0] == op.get("start") and _norm(r[2]) == _norm(op.get("title")):
                return i
        raise Conflict("日程刚被改过，请刷新后再试")

    def fixed(r: list) -> None:  # 用户 11-26 硬规则：课的时间跟老师的课表一模一样，不能挪、不能删
        if r[3] == "class":
            raise ValueError("课的时间是老师定的，不能挪也不能删")

    if kind == "add":
        title = _norm(op.get("title"))
        if not title:
            raise ValueError("要写做什么")
        k = op.get("kind") or "flex"
        if k not in KINDS:
            raise ValueError("类型不对")
        if cat:
            k = CATEGORY_KIND[cat]
        s, e = _hm(op.get("start")), _hm(op.get("end"))
        if e <= s:
            raise ValueError("结束要晚于开始")
        new = [s, e, title, k]
        days[day]["rows"].append(new)
        extra = f"，类别是「{CATEGORIES[cat]}」" if cat else ""
        line = f"在{_label(day)} {s}–{e} 加了「{title}」{extra}。"
        out_day, old = day, None
    elif kind == "delete":
        fixed(days[day]["rows"][find(day)])
        old = days[day]["rows"].pop(find(day))
        line = f"删掉了{_label(day)} {old[0]} 的「{old[2]}」。"
        out_day, new = day, None
    elif kind == "move":
        i = find(day)
        r = days[day]["rows"][i]
        fixed(r)
        to = op.get("to_day") or day
        if to not in days:
            raise ValueError(f"日程里没有 {to} 这一天")
        s, e = _hm(op.get("to_start")), _hm(op.get("to_end"), empty_ok=not r[1])
        if e and e <= s:
            raise ValueError("结束要晚于开始")
        old, new = days[day]["rows"].pop(i), [s, e, r[2], r[3]]
        days[to]["rows"].append(new)
        line = f"把{_label(day)} {r[0]}–{r[1] or '?'}「{r[2]}」挪到{_label(to)} {s}–{e or '?'}，按这个时间排。"
        out_day = to
    elif kind == "update":
        i = find(day)
        r = days[day]["rows"][i]
        title = _norm(op.get("new_title") or r[2])
        k = op.get("kind") or r[3]
        if k not in KINDS:
            raise ValueError("类型不对")
        if cat or k != r[3]:
            fixed(r)
        before = (previous or _guess(r)) if cat else None
        if cat and (cat != before or not op.get("kind")):
            k = CATEGORY_KIND[cat]
        renamed = title != _norm(r[2])
        if not renamed and k == r[3] and (not cat or cat == previous):
            return "", day, r, r
        if cat and not renamed:
            title = r[2]
        old, new = r, [r[0], r[1], title, k]
        days[day]["rows"][i] = new
        line = f"{_label(day)} {r[0]} 的「{r[2]}」"
        if renamed or not cat:
            line += f"改成「{title}」"
        if cat and cat != before:
            line += ("，" if renamed else "") + f"类别从「{CATEGORIES[before]}」改成「{CATEGORIES[cat]}」"
        elif cat and not renamed:
            line += f"类别定为「{CATEGORIES[cat]}」"
        line += "。"
        out_day = day
    else:
        raise ValueError("op 只能是 move / update / add / delete")

    for d in {day, out_day}:
        days[d]["rows"].sort(key=lambda x: x[0])
    return line, out_day, old, new


def edit(schedule_json: Path, op: dict, today: date | None = None, kept_db: Path | None = None,
         *, manage_schedule: bool = False) -> dict:
    """op = {"op": "move"|"update"|"add"|"delete", "day", ...}。
    move/update/delete 用 day + start + title 找到原来那一行（标题比较时压掉多余空白），找不到抛 Conflict。
    kept_db：文件里已经没有的过去某天，改留着的那份（kept.py），不写回日程文件；没给就只认文件。
    返回改完后的那一天 {"rows", "note", "old", "new"}（没变化时只有 rows）。"""
    today = today or date.today()
    p = Path(schedule_json)
    with queue(p, kept_db) as db:
        raw = p.read_bytes()
        data = json.loads(raw.decode("utf-8-sig"))
        days, lent = data["days"], {}
        past = {d for d in (op.get("day"), op.get("to_day")) if isinstance(d, str) and d not in days and kept.first(today) <= d < today.isoformat()}
        busy = "过去那几天暂时改不了，这次什么都没动，稍后再试"
        if past and kept_db:
            if not db:
                raise KeptBusy(busy)
            try:
                lent = {d: e for d in past if (e := kept.take(db, d))}
            except sqlite3.Error as e:
                raise KeptBusy(busy) from e
            days.update(lent)
        if manage_schedule is True and op.get("op") in ("add", "move"):
            target = op.get("day" if op["op"] == "add" else "to_day")
            if target is not None and target not in days:
                if not isinstance(target, str) or date.fromisoformat(target).isoformat() != target:
                    raise ValueError("日期要写成 YYYY-MM-DD")
                days[target] = {"rows": []}
        category_busy = "类别暂时存不了，这次什么都没动，稍后再试"
        previous = None
        if db and op.get("op") == "update" and "cat" in op:
            try:
                previous = kept.category(db, op.get("title"))
            except sqlite3.Error as e:
                raise KeptBusy(category_busy) from e
        line, out_day, old, new = apply(days, op, previous=previous)
        cat = op.get("cat")
        if cat:
            busy = category_busy
            if not db:
                raise KeptBusy(busy)
        rows = days[out_day]["rows"]
        if not line:
            return {"rows": rows}

        def same() -> None:
            if p.read_bytes() != raw:  # 读完以后文件又被改了（比如清晨的导出）：不硬写
                raise Conflict("日程刚被改过，请刷新后再试")
        same()
        here = {d: days[d] for d in (op["day"], out_day) if d not in lent}  # 要写回文件的那几天
        done = half = False  # 新位置写上了没有；是不是还差删旧位置
        try:
            if cat:
                kept.set_category(db, new[2], cat)
                kept.put(db, here)
                same()
            if lent:
                kept.put(db, {d: days.pop(d) for d in lent})
            if out_day in lent and not cat:  # 挪进留着的那天：先存好再从文件里拿走，断在中间宁可多一行，不能丢
                db.commit()
                done, half = True, bool(here)
                db.execute("BEGIN IMMEDIATE")  # 提交就放了锁：重新排队，再核一遍
                same()
            if here:
                text = json.dumps(data, ensure_ascii=False, indent=1)
                bom = raw.startswith(b"\xef\xbb\xbf")
                _write_atomic(p, text, bom)
                done, half = not cat, out_day not in lent and bool(lent)
            if cat:
                # 文件换名失败会随连接关闭回滚。提交失败则在日程锁内恢复原文件。
                try:
                    db.commit()
                except sqlite3.Error:
                    if here:
                        if p.read_bytes().decode("utf-8-sig") != text:
                            raise Conflict("日程刚被改过，请刷新后再试")
                        _write_atomic(p, raw.decode("utf-8-sig"), bom)
                    raise
                done = True
            try:
                _note(p, line, today)
            except (OSError, ValueError):  # 日程已经写好了：备注写不进去不能报「写不了」，不然用户再点一次就多一行
                pass
            if db and not cat:
                kept.put(db, here)  # 留着的那份当场跟上：回话之前就存好，文件马上被重写也不怕
                # 没指定类别的改名已经写成。只在新名没有选择时顺带复制，失败也不撤回改名。
                if (op["op"] == "update" and old[3] != "class" and new[3] != "class"
                        and _norm(old[2]) != _norm(new[2]) and not kept.category(db, new[2])):
                    inherited = kept.category(db, old[2])
                    if inherited:
                        kept.set_category(db, new[2], inherited)
                db.commit()
        except (sqlite3.Error, OSError, Conflict) as e:
            if half:
                raise Half("新位置已经写上，旧位置没删掉，现在两边各有一条。请刷新看看，把多的那条删掉，别再挪一次。") from e
            if not done:
                raise (KeptBusy(busy) if isinstance(e, sqlite3.Error) else e) from None
        return {"rows": rows, "note": line, "old": old, "new": new}
