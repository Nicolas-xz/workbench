"""日程文件每天清晨整个重写、只剩今天以后：过去几天的安排由工作台自己留着。数据全是编的。"""
import json
import logging
import multiprocessing
import os
import sqlite3
import stat
import threading
import time
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from workbench import api, dayflow, events, kept, mcp_server, schedule, schedule_edit
from workbench.config import Config

T = date(2030, 3, 12)  # 编的「今天」，整份冻结：跨零点跑也不会错位
REAL_BG = api._bg  # conftest 会换成同步的；要看真后台线程的那条用这个
MON, TUE, WED = ((T + timedelta(days=i)).isoformat() for i in (-1, 0, 1))  # 周一、周二、周三
CLASS, READ, PLAN = ["08:00", "10:00", "编的课", "class"], ["14:00", "14:30", "看书", "must"], ["16:00", "17:00", "写周报", "proj"]
LUNCH, CODE = ["12:00", "12:30", "午饭", "life"], ["09:00", "10:00", "写代码", "proj"]
FULL = {MON: [CLASS, READ, PLAN], TUE: [LUNCH], WED: [CODE, READ]}
AFTER = {d: FULL[d] for d in (TUE, WED)}  # 清晨重写以后


def freeze(monkeypatch, day):
    class Day(date):
        @classmethod
        def today(cls):
            return day

    class Now(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(day.year, day.month, day.day, 11, 0, tzinfo=tz)
    for m in (api, dayflow, mcp_server, schedule, schedule_edit):
        monkeypatch.setattr(m, "date", Day)
    for m in (api, mcp_server):
        monkeypatch.setattr(m, "datetime", Now)


@pytest.fixture
def app(tmp_path, monkeypatch):
    freeze(monkeypatch, T)
    cfg = Config(tmp_path / "日程.json", tmp_path / "m.html", tmp_path, tmp_path / "w.db", "V", map_progress_json=tmp_path / "mp.json")
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    monkeypatch.setattr(mcp_server, "load_config", lambda: cfg)
    c, n = TestClient(api.app), iter(range(1, 999))

    def write(days):  # 别的助理重写；updated 每次不同，大小、时间一样时也认得出是新的
        cfg.schedule_json.write_text(json.dumps({"updated": f"{TUE}T06:00:00.{next(n):06d}", "days": {
            d: {"head": "编的", "note": "", "rows": rows} for d, rows in days.items()}}, ensure_ascii=False), encoding="utf-8")

    def week():
        return {d["date"]: d for d in c.get("/api/week?back=6&more=1").json()["days"]}

    def edit(code=200, **op):
        r = c.post("/api/schedule/edit", json=op)
        assert r.status_code == code, r.text
        return r.json()

    def tick(row, day=MON, code=200, **more):
        r = c.post("/api/log/done", json={"day": day, "start": row[0], "title": row[2], **more})
        assert r.status_code == code, r.text
        return r.json()
    c.today = lambda n: freeze(monkeypatch, T + timedelta(days=n))
    c.kept = tmp_path / "kept_days.db"
    c.write, c.week, c.edit, c.tick, c.cfg = write, week, edit, tick, cfg
    c.rows = lambda d: week()[d]["rows"]
    c.look = lambda: events.snapshot(cfg)  # 后台每 2 秒看一次文件
    c.ticks = lambda: [(r["day"], r["start"], r["title"], r["note"]) for r in c.get("/api/log", params={"start": MON, "end": WED}).json()]
    c.file = lambda: json.loads(cfg.schedule_json.read_text(encoding="utf-8"))["days"]
    write(FULL)
    c.look()
    return c


def test_yesterday_is_the_same_after_the_morning_rewrite(app):
    app.tick(READ, note="两章")
    before = app.week(), app.ticks()
    app.write(AFTER)
    assert (app.week(), app.ticks()) == before  # 网页的「这周完成」「过期未勾」全从这两样算
    app.look()
    assert (app.week(), app.ticks()) == before
    assert app.rows(MON) == FULL[MON] and app.ticks() == [(MON, "14:00", "看书", "两章")]
    assert list(app.file()) == [TUE, WED]  # 不往日程文件里补过去的天


def test_the_file_wins_while_it_still_has_the_day(app):
    app.write({**FULL, MON: [READ]})
    assert app.rows(MON) == [READ]
    app.look()
    app.write(AFTER)
    assert app.rows(MON) == [READ]


def test_deleting_something_ahead_really_deletes_it(app):
    app.write({TUE: [], WED: [READ]})
    assert app.rows(WED) == [READ] and app.rows(TUE) == []
    app.write({TUE: [LUNCH]})
    assert app.rows(WED) == [] and app.week()[WED]["source"] is None
    app.write({WED: [CODE]})
    assert app.rows(TUE) == [] and app.get("/api/today").json()["rows"] == []  # 今天那天整个没了也不顶上


def test_a_day_deleted_ahead_does_not_come_back_once_it_is_past(app):
    app.write({(T + timedelta(days=2)).isoformat(): [CODE]})
    app.look()
    with sqlite3.connect(app.cfg.db_path.with_name("kept_days.db")) as db:
        assert [d for d, in db.execute("SELECT day FROM days WHERE day BETWEEN ? AND ?", (MON, WED))] == [MON]


@pytest.mark.parametrize("bad", ["", "{写到一", "null", "[]", '{"days": []}', '{"updated": "2030-01-01T00:00:00"}', '{"updated": "2030-01-01T00:00:00", "days": {}}',
                                 json.dumps({"updated": "2030-01-01T00:00:00", "days": {MON: {"rows": 3}, TUE: None, WED: {"rows": [[1]]}}})])
def test_a_broken_file_never_replaces_what_is_kept(app, bad):
    app.cfg.schedule_json.write_text(bad, encoding="utf-8")
    app.look()
    with sqlite3.connect(app.cfg.db_path.with_name("kept_days.db")) as db:
        assert {d: json.loads(e)["rows"] for d, e in db.execute("SELECT * FROM days")} == FULL  # 今天和以后的也没被它清掉
    said = app.get("/api/today").json()
    assert said["rows"] == [] and said["error"]  # 照旧说原因，不拿旧的顶
    if '"rows"' not in bad and '{}' not in bad:
        assert "日程.json 读不出来" in said["error"]
    app.write(AFTER)
    app.look()
    assert app.rows(MON) == FULL[MON]


def test_rewritten_while_the_workbench_was_off(app):
    app.write(AFTER)          # 周二清晨重写，工作台没开
    app.write({WED: [CODE]})  # 又重写一次，还是没开
    app.look()                # 这时才开
    assert app.rows(MON) == FULL[MON]


def test_a_day_that_passed_while_the_workbench_was_off(app):
    app.write({WED: [CODE]})
    app.today(1)
    app.look()
    got = app.week()
    assert got[MON]["rows"] == FULL[MON] and got[TUE]["rows"] == FULL[TUE]  # 周一晚上最后看到的那份


def test_tick_untick_and_move_from_a_kept_day(app):
    app.write(AFTER)
    app.look()
    app.tick(PLAN, note="补的")
    assert app.ticks() == [(MON, "16:00", "写周报", "补的")]
    app.tick(PLAN, done=False)
    assert app.ticks() == []
    app.tick(PLAN, note="补的")
    app.edit(op="move", day=MON, start="16:00", title="写周报", to_day=TUE, to_start="18:00", to_end="19:00")
    moved = ["18:00", "19:00", "写周报", "proj"]
    assert app.rows(MON) == [CLASS, READ] and app.rows(TUE) == [LUNCH, moved]
    assert app.file() == {TUE: {"head": "编的", "note": "", "rows": [LUNCH, moved]}, WED: {"head": "编的", "note": "", "rows": FULL[WED]}}
    app.tick(moved, TUE, olds=[{"day": MON, "start": "16:00", "title": "写周报"}], carry=True)
    assert app.ticks() == [(TUE, "18:00", "写周报", "补的")]
    app.edit(op="move", day=MON, start="14:00", title="看书", to_day=WED, to_start="20:00", to_end="20:30")
    app.look()
    app.write(AFTER)
    assert app.rows(MON) == [CLASS]
    app.edit(400, op="move", day=MON, start="08:00", title="编的课", to_day=TUE, to_start="20:00", to_end="21:00")  # 课照旧不能挪


def test_other_edits_on_a_kept_day_leave_the_file_alone(app):
    app.write(AFTER)
    raw = app.cfg.schedule_json.read_bytes()
    app.edit(op="update", day=MON, start="16:00", title="写周报", new_title="写月报")
    app.edit(op="delete", day=MON, start="14:00", title="看书")
    app.edit(op="add", day=MON, start="20:00", end="21:00", title="加的", kind="flex")
    assert app.rows(MON) == [CLASS, ["16:00", "17:00", "写月报", "proj"], ["20:00", "21:00", "加的", "flex"]]
    assert app.cfg.schedule_json.read_bytes() == raw
    app.edit(409, op="delete", day=MON, start="14:00", title="看书")
    app.edit(op="move", day=WED, start="09:00", title="写代码", to_day=MON, to_start="21:00", to_end="22:00")  # 挪错了再挪回去
    assert app.rows(WED) == [READ] and app.rows(MON)[-1] == ["21:00", "22:00", "写代码", "proj"]
    app.write({TUE: [LUNCH], WED: FULL[WED]})
    assert "error" not in mcp_server.edit_schedule("delete", MON, "20:00", "加的")  # 对话框里改也一样
    assert app.rows(MON)[2:] == [["21:00", "22:00", "写代码", "proj"]]
    long_ago = (T - timedelta(days=40)).isoformat()
    app.edit(400, op="delete", day=long_ago, start="14:00", title="看书")  # 没留着的那天照旧不收


def test_a_missing_today_is_not_borrowed_for_editing(app):
    app.write({WED: FULL[WED]})  # 今天整天从文件里没了，留着的那份还没来得及跟着删
    app.edit(400, op="delete", day=TUE, start="12:00", title="午饭")
    app.edit(400, op="move", day=WED, start="09:00", title="写代码", to_day=TUE, to_start="20:00", to_end="21:00")
    assert app.rows(TUE) == [] and app.rows(WED) == FULL[WED]


def test_open_pages_hear_about_a_change_to_a_kept_day(app):
    app.write(AFTER)
    before = app.look()["schedule"]
    assert app.look()["schedule"] == before
    app.edit(op="delete", day=MON, start="14:00", title="看书")
    assert app.look()["schedule"] != before


def test_moving_into_a_kept_day_saves_there_first(app, monkeypatch):
    """电脑断在两步中间：宁可两天都有，不能两天都没有。"""
    app.write(AFTER)
    real, seen = schedule_edit._write_atomic, []

    def spy(*a):
        seen.append(kept.read(kept.path_for(app.cfg), MON)["rows"][-1])
        real(*a)
    monkeypatch.setattr(schedule_edit, "_write_atomic", spy)
    app.edit(op="move", day=WED, start="09:00", title="写代码", to_day=MON, to_start="21:00", to_end="22:00")
    assert seen[0] == ["21:00", "22:00", "写代码", "proj"]  # 第一次写的是日程文件，后一次是备注


def test_a_read_that_hits_the_swap_is_not_remembered(app, monkeypatch):
    """别人正换上新文件的那一瞬间打不开：只算这一次读不了，不能一直当它坏了。"""
    app.write(AFTER)
    real = Path.read_text

    def busy(self, *a, **k):
        if self == app.cfg.schedule_json:
            raise PermissionError("编的：正在换")
        return real(self, *a, **k)
    with monkeypatch.context() as m:
        m.setattr(Path, "read_text", busy)
        app.look()
        assert "日程.json 读不出来" in app.get("/api/today").json()["error"]
    assert app.rows(MON) == FULL[MON] and app.rows(TUE) == [LUNCH]


def test_taking_the_tick_off_after_the_old_day_left_the_file_stays_off(app):
    """单 7 第 3 条防的事：挪走了、勾还没跟上，旧的那天又从文件里没了；这时撤勾，回头不能又搬回来。"""
    old, new = {"day": MON, "start": "16:00", "title": "写周报"}, ["18:00", "19:00", "写周报", "proj"]
    app.tick(PLAN, note="写了两页")
    app.edit(op="move", day=MON, start="16:00", title="写周报", to_day=TUE, to_start="18:00", to_end="19:00")
    app.write({TUE: [LUNCH, new], WED: FULL[WED]})  # 马上重写，后台一次都没来得及看
    app.tick(new, TUE, done=False, olds=[old])
    assert app.ticks() == []
    app.tick(new, TUE, olds=[old], carry=True)
    assert app.ticks() == []


def test_a_kept_day_that_still_has_it_keeps_its_tick(app):
    app.tick(PLAN, note="写了两页")
    app.write({TUE: [LUNCH, PLAN], WED: FULL[WED]})  # 周二另排了一件同名的
    old = {"day": MON, "start": "16:00", "title": "写周报"}
    app.tick(PLAN, TUE)
    app.tick(PLAN, TUE, done=False, olds=[old])
    app.tick(PLAN, TUE, olds=[old], carry=True)
    assert app.tick(PLAN, MON, done=False, carry=True) == {"ok": True, "wait": False}
    assert app.ticks() == [(MON, "16:00", "写周报", "写了两页")]


def test_a_leftover_untick_goes_through_on_a_kept_day(app):
    app.tick(PLAN)
    app.write(AFTER)
    app.edit(op="delete", day=MON, start="16:00", title="写周报")
    assert app.tick(PLAN, done=False, carry=True) == {"ok": True, "wait": False}
    assert app.ticks() == []


@pytest.mark.parametrize("how", ["网页", "对话框", "重排", "撤销重排"])
def test_what_the_workbench_changed_is_kept_right_away(app, how, monkeypatch):
    """改完马上被重写，后台还没轮到看：留着的也是改过的。"""
    if how == "网页":
        app.edit(op="delete", day=MON, start="14:00", title="看书")
        want, day = [CLASS, PLAN], MON
    elif how == "对话框":
        assert "error" not in mcp_server.edit_schedule("delete", MON, "14:00", "看书")
        want, day = [CLASS, PLAN], MON
    else:
        assert "error" not in mcp_server.replan_today(ops=[{"op": "delete", "start": "12:00", "title": "午饭"}])
        want, day = [], TUE
        if how == "撤销重排":
            assert "error" not in mcp_server.undo_replan()
            want = [LUNCH]
    with sqlite3.connect(app.cfg.db_path.with_name("kept_days.db")) as db:
        assert json.loads(db.execute("SELECT entry FROM days WHERE day=?", (day,)).fetchone()[0])["rows"] == want


@pytest.mark.parametrize("to", [TUE, MON])
def test_a_move_that_fails_never_loses_the_row(app, to, monkeypatch):
    app.write(AFTER)
    day, row = (MON, PLAN) if to == TUE else (WED, CODE)

    def no(*a):
        raise OSError("编的：写不了")
    monkeypatch.setattr(schedule_edit, "_write_atomic", no)
    app.edit(503 if to == TUE else 424, op="move", day=day, start=row[0], title=row[2], to_day=to, to_start="21:00", to_end="22:00")
    assert row in app.rows(day)
    if to == TUE:
        assert app.rows(TUE) == [LUNCH]


def test_locked_store_answers_503_and_changes_nothing(app, monkeypatch):
    monkeypatch.setattr(kept, "WAIT", .1)
    app.write(AFTER)
    raw = app.cfg.schedule_json.read_bytes()
    other = sqlite3.connect(app.cfg.db_path.with_name("kept_days.db"), isolation_level=None)
    other.execute("BEGIN IMMEDIATE")
    app.edit(503, op="move", day=MON, start="16:00", title="写周报", to_day=TUE, to_start="21:00", to_end="22:00")
    assert app.cfg.schedule_json.read_bytes() == raw and app.rows(MON) == FULL[MON]  # 别人正写着，读照样能读
    app.write({**AFTER, WED: [READ]})
    app.look()  # 存不进去不报错，下一轮再存
    other.execute("ROLLBACK")
    other.close()
    app.look()
    with sqlite3.connect(app.cfg.db_path.with_name("kept_days.db")) as db:
        assert json.loads(db.execute("SELECT entry FROM days WHERE day=?", (WED,)).fetchone()[0])["rows"] == [READ]


def test_only_the_last_fourteen_days_stay(app):
    ago = lambda n: (T - timedelta(days=n)).isoformat()
    app.write({ago(n): [READ] for n in range(20)})
    app.look()
    with sqlite3.connect(app.cfg.db_path.with_name("kept_days.db")) as db:
        db.execute("INSERT INTO days VALUES(?, '{}')", (ago(30),))
    app.tick(READ, ago(1))
    app.write(AFTER)
    app.look()
    with sqlite3.connect(app.cfg.db_path.with_name("kept_days.db")) as db:
        assert [d for d, in db.execute("SELECT day FROM days WHERE day<? ORDER BY day", (TUE,))] == [ago(n) for n in range(14, 0, -1)]
    assert len(app.ticks()) == 1


def test_reading_writes_nothing_and_an_old_library_just_works(app):
    p = app.cfg.db_path.with_name("kept_days.db")
    raw = p.read_bytes()
    app.write({WED: [READ]})
    app.week()
    app.get("/api/today")
    assert p.read_bytes() == raw
    p.unlink()
    assert app.rows(MON) == [] and not p.exists()  # 旧库旁边还没有这个文件：读不报错、也不建
    app.write(FULL)
    app.look()
    app.write(AFTER)
    assert app.rows(MON) == FULL[MON]


def test_reading_while_the_file_keeps_being_rewritten(app):
    """几个页面同时读、后台同时存、文件来回重写：留着的周一一直是同一份。"""
    stop, seen, bad = threading.Event(), [], []

    def go(job):
        try:
            while not stop.is_set():
                seen.append((job, job()))
        except Exception as e:  # noqa: BLE001
            bad.append(e)
    monday = lambda: app.get("/api/week?back=1").json()["days"][0]["rows"]
    stored = lambda: kept.read(kept.path_for(app.cfg), MON)["rows"]
    jobs = [threading.Thread(target=go, args=(j,)) for j in (monday, monday, stored, app.look, app.look)]
    [t.start() for t in jobs]
    for i in range(20):
        tmp = app.cfg.schedule_json.with_suffix(".new")
        tmp.write_text(json.dumps({"updated": f"{TUE}T07:00:{i:02d}", "days": {d: {"rows": r} for d, r in (FULL if i % 2 else AFTER).items()}}), encoding="utf-8")
        for _ in range(50):  # Windows 上别人正开着读时换不了名，等一下再换
            try:
                tmp.replace(app.cfg.schedule_json)
                break
            except PermissionError:
                stop.wait(.01)
    stop.set()
    [t.join() for t in jobs]
    assert not bad
    assert {json.dumps(r) for j, r in seen if j is stored} == {json.dumps(FULL[MON])}
    assert all(r in (FULL[MON], []) for j, r in seen if j is monday)  # 正好撞上换文件的那一瞬间读不了，会是空的
    assert app.rows(MON) == FULL[MON]  # 换完就好，不会一直空着


# ---- 返工 1 ----
def kept_rows(app, day):
    with sqlite3.connect(app.kept) as db:
        row = db.execute("SELECT entry FROM days WHERE day=?", (day,)).fetchone()
    db.close()
    return json.loads(row[0])["rows"] if row else None


def test_setting_the_clock_back_deletes_nothing(app):
    app.write(AFTER)
    app.look()
    app.today(-1)
    app.look()
    app.write({TUE: [LUNCH]})  # 时钟还错着，文件又重写了一次，周三没了
    app.look()
    assert kept_rows(app, MON) == FULL[MON] and kept_rows(app, WED) == FULL[WED]
    app.today(0)
    app.look()
    assert app.rows(MON) == FULL[MON]
    assert kept_rows(app, WED) is None  # 时钟好了，删掉的以后照旧跟着删


def _cfg(folder):
    folder = Path(folder)
    return Config(folder / "日程.json", folder / "m.html", folder, folder / "w.db", "V", map_progress_json=folder / "mp.json")


def _slow_keep(folder, read, go):  # 另一个进程：读完日程文件，还没拿到留存库的锁
    real = kept.connect

    def late(*a, **k):
        read.set()
        go.wait(30)
        return real(*a, **k)
    kept.connect = late
    schedule.keep(_cfg(folder), T)


def test_an_old_look_never_covers_a_newer_edit(app):
    app.write({**FULL, WED: [CODE]})
    ctx = multiprocessing.get_context("spawn")
    read, go = ctx.Event(), ctx.Event()
    p = ctx.Process(target=_slow_keep, args=(str(app.kept.parent), read, go))
    p.start()
    assert read.wait(60)
    app.write(AFTER)
    app.edit(op="delete", day=MON, start="14:00", title="看书")
    go.set()
    p.join(60)
    assert p.exitcode == 0 and app.rows(MON) == [CLASS, PLAN]


def test_the_page_edit_is_kept_before_it_answers(app, monkeypatch):
    """真的后台线程：回 200 时留存已经跟上，日历那步还没开始也不等它。"""
    go, done, real = threading.Event(), threading.Event(), mcp_server.record_change

    def slow(*a):
        go.wait(10)
        real(*a)
        done.set()
    monkeypatch.setattr(api, "_bg", REAL_BG)
    monkeypatch.setattr(mcp_server, "record_change", slow)
    try:
        app.edit(op="delete", day=MON, start="14:00", title="看书")
        assert not done.is_set()
        app.write(AFTER)
        assert app.rows(MON) == [CLASS, PLAN]
    finally:
        go.set()
        assert done.wait(10)
    assert app.rows(MON) == [CLASS, PLAN]


def _add(folder, who, how, gate, out):
    cfg, ok = _cfg(folder), 0
    more = {"kept_db": kept.path_for(cfg)}
    gate.wait(60)
    for i in range(25):
        op = {"op": "add", "day": TUE, "start": f"{i % 24:02d}:{who}0", "end": "23:59", "title": f"{who}-{i}", "kind": "flex"}
        try:
            if how == "重排":
                dayflow.replan(cfg.schedule_json, day=TUE, ops=[op], undo_path=cfg.db_path.with_name(f"undo{who}.json"), today=T, **more)
            else:
                schedule_edit.edit(cfg.schedule_json, op, T, **more)
            ok += 1
        except (OSError, schedule_edit.Conflict):
            pass
    out.put(ok)


@pytest.mark.parametrize("how", ["网页改", "重排"])
def test_two_processes_editing_the_file_lose_nothing(app, how):
    ctx = multiprocessing.get_context("spawn")
    gate, out = ctx.Barrier(2), ctx.Queue()
    ps = [ctx.Process(target=_add, args=(str(app.kept.parent), i, w, gate, out)) for i, w in enumerate(("网页改", how))]
    [p.start() for p in ps]
    ok = sum(out.get(timeout=90) for _ in ps)
    [p.join(30) for p in ps]
    got = [r[2] for r in app.file()[TUE]["rows"]]
    assert len(got) == len(set(got)) == ok + 1 == 51
    assert (app.kept.parent / "给日程助手的话.md").read_text(encoding="utf-8").count("工作台改动") == 50


@pytest.fixture
def store(app, monkeypatch):
    """store("坏" / "只读" / "锁") 把留存库弄坏，返回一个弄好的函数。"""
    monkeypatch.setattr(kept, "WAIT", .1)
    monkeypatch.setattr(kept, "_told", {}, raising=False)
    undo = []

    def hurt(how):
        raw = app.kept.read_bytes()
        if how == "坏":
            app.kept.write_bytes("编的坏库".encode() * 99)
            fix = lambda: app.kept.write_bytes(raw)
        elif how == "只读":
            os.chmod(app.kept, stat.S_IREAD)
            fix = lambda: os.chmod(app.kept, stat.S_IREAD | stat.S_IWRITE)
        else:
            other = sqlite3.connect(app.kept, isolation_level=None)
            other.execute("BEGIN IMMEDIATE")
            fix = other.close
        undo.append(fix)
        return fix
    yield hurt
    [f() for f in undo]


HURT = pytest.mark.parametrize("how", ["坏", "只读", "锁"])


@HURT
def test_a_hurt_store_never_blocks_the_file_days(app, store, how):
    app.write(AFTER)
    store(how)
    app.edit(op="move", day=WED, start="09:00", title="写代码", to_day=TUE, to_start="21:00", to_end="22:00")
    assert "error" not in mcp_server.replan_today(ops=[{"op": "delete", "start": "12:00", "title": "午饭"}])
    assert "error" not in mcp_server.undo_replan()
    assert app.file()[TUE]["rows"] == [LUNCH, ["21:00", "22:00", "写代码", "proj"]] and app.file()[WED]["rows"] == [READ]


@HURT
def test_a_hurt_store_is_quick_quiet_and_let_go(app, store, how, caplog, monkeypatch):
    monkeypatch.setattr(kept, "WAIT", 5)
    said = lambda: len([r for r in caplog.records if r.name.startswith("workbench.") and r.levelno >= logging.WARNING])
    app.write(AFTER)
    for turn in (1, 2):
        fix = store(how)
        for _ in range(4):
            app.write(AFTER)
            t0 = time.perf_counter()
            app.look()
            assert time.perf_counter() - t0 < 1
            app.week()
        assert said() == turn
        if how != "锁":
            os.chmod(app.kept, stat.S_IREAD | stat.S_IWRITE)
            app.kept.rename(app.kept.with_suffix(".x"))  # 句柄没关的话 Windows 上改不了名
            app.kept.with_suffix(".x").rename(app.kept)
        fix()
        app.look()
        assert app.rows(MON) == FULL[MON] and said() == turn


@pytest.mark.parametrize("how", ["网页", "对话框", "重排", "撤销重排"])
def test_every_way_of_editing_waits_its_turn(app, how):
    """别的进程正拿着锁：谁都先不写，放了再写。"""
    drop = {"op": "delete", "start": "12:00", "title": "午饭"}
    if how == "撤销重排":
        assert "error" not in mcp_server.replan_today(ops=[drop])
    raw, said = app.cfg.schedule_json.read_bytes(), []
    go = {"网页": lambda: app.edit(day=TUE, **drop), "对话框": lambda: mcp_server.edit_schedule(day=TUE, **drop),
          "重排": lambda: mcp_server.replan_today(ops=[drop]), "撤销重排": mcp_server.undo_replan}[how]
    other = sqlite3.connect(app.kept, isolation_level=None)
    other.execute("BEGIN IMMEDIATE")
    t = threading.Thread(target=lambda: said.append(go()))
    t.start()
    time.sleep(.4)
    still = app.cfg.schedule_json.read_bytes()
    other.close()
    t.join(10)
    assert still == raw and "error" not in said[0]
    assert app.rows(TUE) == ([LUNCH] if how == "撤销重排" else [])


def test_waiting_for_the_store_does_not_hold_up_edits(app, store, monkeypatch):
    monkeypatch.setattr(kept, "WAIT", 1.5)
    monkeypatch.setattr(kept, "QUICK", 1.5, raising=False)
    store("锁")
    app.write(AFTER)
    t = threading.Thread(target=app.look)
    t.start()
    time.sleep(.3)
    free = schedule_edit._LOCK.acquire(timeout=.3)
    if free:
        schedule_edit._LOCK.release()
    assert t.is_alive() and free
    t.join()


def test_reading_an_empty_store_builds_nothing(app, caplog):
    app.write(AFTER)
    app.kept.write_bytes(b"")
    assert app.rows(MON) == [] and app.kept.read_bytes() == b"" and not caplog.records


def test_days_past_fourteen_are_not_read(app):
    ago = lambda n: T - timedelta(days=n)
    with sqlite3.connect(app.kept) as db:
        db.executemany("INSERT INTO days VALUES(?,?)", [(ago(n).isoformat(), json.dumps({"rows": [READ]})) for n in (14, 15)])
    db.close()
    app.write(AFTER)
    assert schedule.load_day(app.cfg, ago(14))[0].rows == [tuple(READ)] and schedule.load_day(app.cfg, ago(15))[0] is None
    app.edit(400, op="delete", day=ago(15).isoformat(), start="14:00", title="看书")


def test_bad_lines_are_not_kept_but_the_good_ones_are(app):
    app.write({**FULL, MON: [[None, "10:00", "坏的", "must"], ["11:00"], 3, ["9:00", "10:00", "坏的", "must"], ["12:00", "13:00", None, "must"], READ]})
    app.look()
    assert kept_rows(app, MON) == [READ]
    app.write(AFTER)
    app.edit(op="add", day=MON, start="08:00", end="09:00", title="加的", kind="flex")
    assert app.rows(MON) == [["08:00", "09:00", "加的", "flex"], READ]


NONE, HALF, PAST = "日程文件暂时写不了，稍后再试", "新位置已经写上，旧位置没删掉", "过去那几天暂时改不了"
CUTS = {  # 从哪天、到哪天、断在哪、该怎么说
    "文件到文件，写文件": (WED, TUE, "file", NONE),
    "文件到文件，存留存": (WED, TUE, "commit1", None),  # 日程已经改好，留存下次再跟上：不算失败
    "留着的到文件，写文件": (MON, TUE, "file", NONE),
    "留着的到文件，存留存": (MON, TUE, "commit1", HALF),
    "文件到留着的，存留存": (WED, MON, "commit1", PAST),
    "文件到留着的，再排队": (WED, MON, "relock", HALF),
    "文件到留着的，文件被人改了": (WED, MON, "changed", HALF),
    "文件到留着的，写文件": (WED, MON, "file", HALF),
    "文件到留着的，最后存留存": (WED, MON, "commit2", None),
    "只在留着的那天": (MON, MON, "commit1", PAST),
    "留着的到文件，拿不到锁": (MON, TUE, "lock", PAST),
    "文件到留着的，拿不到锁": (WED, MON, "lock", PAST),
    "只在留着的那天，拿不到锁": (MON, MON, "lock", PAST),
}


@pytest.mark.parametrize("via", ["网页", "对话框"])
@pytest.mark.parametrize("cut", CUTS)
def test_doing_what_the_message_says_leaves_exactly_one(app, monkeypatch, cut, via):
    day, to, where, want = CUTS[cut]
    app.write(AFTER)
    app.look()
    row = {MON: PLAN, WED: CODE}[day]
    real, write, count = sqlite3.connect, schedule_edit._write_atomic, {"commit": 0, "begin": 0}

    class Cut(sqlite3.Connection):
        def commit(self):
            count["commit"] += 1
            if where == f"commit{count['commit']}":
                raise sqlite3.OperationalError("编的：存不进去")
            super().commit()
            if where == "changed" and count["commit"] == 1:
                app.write({**AFTER, TUE: [LUNCH, READ]})

        def execute(self, sql, *a):
            if sql.startswith("BEGIN"):
                count["begin"] += 1
                if where == {1: "lock", 2: "relock"}.get(count["begin"]):
                    raise sqlite3.OperationalError("编的：锁着")
            return super().execute(sql, *a)

    def no(*a):
        raise OSError("编的：写不了")

    def move():
        a = {"op": "move", "day": day, "start": row[0], "title": row[2], "to_day": to, "to_start": "21:00", "to_end": "22:00"}
        if via == "对话框":
            return mcp_server.edit_schedule(**a).get("error")
        r = app.post("/api/schedule/edit", json=a)
        assert r.status_code == (200 if not want else 424 if want == HALF else 503)
        return r.json().get("detail")
    spots = lambda: [(d, r[0]) for d in (MON, TUE, WED) for r in app.rows(d) if r[2] == row[2]]
    with monkeypatch.context() as m:
        m.setattr(schedule, "keep", lambda *a: None)  # 只在改日程这一步里断
        m.setattr(sqlite3, "connect", lambda p, *a, **k: real(p, *a, **k, **({"factory": Cut} if p == app.kept else {})))
        m.setattr(schedule_edit, "_write_atomic", no if where == "file" else write)
        said = move()
    if want is None:
        assert said is None
    elif want == HALF:
        assert HALF in said and "刷新" in said and "多的那条删掉" in said and "稍后再试" not in said
        assert sorted(spots()) == sorted([(day, row[0]), (to, "21:00")])
        app.edit(op="delete", day=day, start=row[0], title=row[2])  # 照着做：删掉多的那条
    else:
        assert want in said and "稍后再试" in said and ("日程文件" in said) == (want == NONE)
        assert spots() == [(day, row[0])]
        want = None
        assert move() is None  # 照着做：再试一次
    assert spots() == [(to, "21:00")]


def categories(app):
    return app.get("/api/week").json()["categories"]


CHANGE = dict(op="update", day=WED, start="14:00", title="看书", cat="sport")


def test_category_rewrite(app):
    app.edit(**CHANGE)
    assert categories(app) == {"看书": "sport"}
    app.write({TUE: [READ, ["15:00", "16:00", "看书", "class"]], WED: [READ]})
    app.look()
    assert categories(app) == {"看书": "sport"}
    assert app.rows(TUE)[1][3] == "class"
    app.edit(400, op="update", day=TUE, start="15:00", title="看书", cat="habit")
    app.write({TUE: [LUNCH]})
    assert categories(app) == {}


def test_category_note(app):
    app.edit(**CHANGE)
    notes = app.cfg.schedule_json.with_name(schedule_edit.NOTES).read_text(encoding="utf-8")
    assert "的「看书」类别从「习惯」改成「健身」。" in notes
    out = app.edit(**{**CHANGE, "new_title": "写 小结", "cat": "ai"})
    assert out["new"][3] == "proj"
    assert "「看书」改成「写 小结」" in out["note"] and "类别从「健身」改成「AI 学习」" in out["note"]


def test_category_rename(app):
    app.edit(op="add", day=TUE, start="11:00", end="12:00", title="晨间   阅读", cat="habit")
    app.edit(op="update", day=TUE, start="11:00", title="晨间 阅读", new_title="午饭")
    app.write({TUE: [LUNCH, ["11:00", "12:00", "晨间  阅读", "must"]]})
    assert categories(app) == {"晨间 阅读": "habit", "午饭": "habit"}
    app.edit(op="update", day=TUE, start="11:00", title="晨间 阅读", cat="sport")
    app.edit(op="update", day=TUE, start="11:00", title="晨间 阅读", new_title="午饭", cat="sport")
    assert categories(app) == {"午饭": "sport"}


@pytest.mark.parametrize("cat", ["class", "other", None, []])
def test_category_invalid(app, cat):
    app.edit(400, **{**CHANGE, "cat": cat})
    app.edit(400, op="add", day=TUE, start="11:00", end="12:00", title="新安排", cat=cat)


@HURT
def test_category_locked(app, store, how):
    p = app.cfg.schedule_json
    before = p.read_bytes()
    store(how)
    app.edit(503, **CHANGE, new_title="练字")
    app.edit(503, op="add", day=TUE, start="11:00", end="12:00", title="编的任务", cat="ai")
    assert p.read_bytes() == before and not p.with_name(schedule_edit.NOTES).exists()
    out = app.edit(op="update", day=WED, start="14:00", title="看书", new_title="练字")
    assert out["note"] == "周三 3-13 14:00 的「看书」改成「练字」。"


def test_category_write_failure(app, monkeypatch):
    app.edit(**CHANGE)
    def fail(*args):
        raise PermissionError
    monkeypatch.setattr(schedule_edit, "_write_atomic", fail)
    app.edit(503, **{**CHANGE, "cat": "ai"})
    assert categories(app) == {"看书": "sport"}
    app.kept.write_bytes(b"bad database")
    assert categories(app) == {} and app.rows(WED) == FULL[WED]


def test_category_commit_failure(app, monkeypatch):
    p, connect = app.cfg.schedule_json, sqlite3.connect
    before = p.read_bytes()

    class Cut(sqlite3.Connection):
        def commit(self):
            raise sqlite3.OperationalError("模拟提交失败")

    with monkeypatch.context() as m:
        m.setattr(sqlite3, "connect", lambda *a, **k: connect(*a, **k, factory=Cut))
        app.edit(503, **CHANGE, new_title="散步")
    assert p.read_bytes() == before and not p.with_name(schedule_edit.NOTES).exists()
    assert categories(app) == {}


def test_category_retained_day(app):
    app.write(AFTER)
    app.edit(**{**CHANGE, "day": MON})
    assert categories(app) == {"看书": "sport"}
    assert MON not in app.file()


def test_category_replan_undo(app):
    app.edit(op="update", day=TUE, start="12:00", title="午饭", cat="perso")
    assert "error" not in mcp_server.replan_today(ops=[{"op": "delete", "start": "12:00", "title": "午饭"}])
    assert categories(app) == {}
    assert "error" not in mcp_server.undo_replan()
    assert categories(app) == {"午饭": "perso"}


@pytest.mark.parametrize("existing", [False, True], ids=["copy", "keep"])
def test_rename_without_cat_respects_target(app, existing):
    app.edit(**CHANGE)
    if existing:
        app.edit(op="update", day=TUE, start="12:00", title="午饭", cat="ai")
    app.edit(op="update", day=WED, start="14:00", title="看书", new_title="午饭")
    assert categories(app) == {"午饭": "ai" if existing else "sport"}
    app.write(FULL)
    assert categories(app)["看书"] == "sport"


@pytest.mark.parametrize("failure", ["readonly", "commit"])
def test_rename_without_cat_kept_failure(app, store, monkeypatch, failure):
    app.edit(**CHANGE)
    p, connect = app.cfg.schedule_json, sqlite3.connect
    before, notes = p.read_bytes(), p.with_name(schedule_edit.NOTES).read_bytes()

    class Cut(sqlite3.Connection):
        def commit(self):
            raise sqlite3.OperationalError("模拟提交失败")

    if failure == "readonly":
        store("只读")
    else:
        monkeypatch.setattr(sqlite3, "connect", lambda path, *a, **k: connect(
            path, *a, **k, **({"factory": Cut} if path == app.kept else {})))
    app.edit(503, **CHANGE, new_title="散步")
    assert p.read_bytes() == before and p.with_name(schedule_edit.NOTES).read_bytes() == notes
    app.edit(op="update", day=WED, start="14:00", title="看书", new_title="散步")
    assert app.file()[WED]["rows"][-1][2] == "散步"
    assert "「看书」改成「散步」" in p.with_name(schedule_edit.NOTES).read_text(encoding="utf-8")
    assert categories(app) == {}
