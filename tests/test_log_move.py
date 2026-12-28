"""安排挪了，完成记录跟着走：合备注、写新位置、撤旧位置是一步。数据全是编的。"""
import json
import sqlite3
import threading
import time

import pytest
from fastapi.testclient import TestClient

from workbench import api, log
from workbench.config import Config

DAY = "2030-01-02"
OLD, NEW, LAST = ({"day": DAY, "start": s, "title": "写周报"} for s in ("09:00", "10:00", "11:00"))


@pytest.fixture
def app(tmp_path, monkeypatch):
    cfg = Config(tmp_path / "日程.json", tmp_path / "m.html", tmp_path, tmp_path / "w.db", "V", map_progress_json=tmp_path / "mp.json")
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    c = TestClient(api.app)

    def plan(*spots, days=(DAY,)):
        got = {d: {"head": "", "note": "", "rows": [[s["start"], "", s["title"], "flex"] for s in spots if s["day"] == d]} for d in days}
        cfg.schedule_json.write_text(json.dumps({"updated": "2030-01-01T08:00:00", "days": got}, ensure_ascii=False), encoding="utf-8")

    def tick(spot, code=200, **more):
        r = c.post("/api/log/done", json={**spot, **more})
        assert r.status_code == code, r.text
        return r.json()

    def ticks():
        return [(r["day"], r["start"], r["note"]) for r in c.get("/api/log", params={"start": "2029-12-01", "end": "2030-02-01"}).json()]
    c.events = lambda out: monkeypatch.setattr(api.events, "publish", out.append)
    c.plan, c.tick, c.ticks, c.cfg = plan, tick, ticks, cfg
    plan(NEW)
    return c


def test_moves_in_one_step_and_keeps_when_it_was_done(app):
    app.tick(OLD, note="写了两页")
    with log.connect(log.path_for(app.cfg)) as db:
        db.execute("UPDATE log SET at='2030-01-02T09:30:00+08:00', course='编的课', source='claude'")
    app.tick(NEW, olds=[OLD], carry=True)
    assert app.ticks() == [(DAY, "10:00", "写了两页")]
    row = app.get("/api/log", params={"start": DAY, "end": DAY}).json()[0]
    assert (row["at"], row["course"], row["source"]) == ("2030-01-02T09:30:00+08:00", "编的课", "claude")


@pytest.mark.parametrize("there,want", [("补了图", "写了两页；补了图"), (None, "写了两页"), ("写了两页，又补了图", "写了两页，又补了图"), ("两页", "写了两页")])
def test_both_notes_stay_when_the_new_place_is_ticked_too(app, there, want):
    app.tick(OLD, note="写了两页")
    app.tick(NEW, note=there)
    for _ in range(2):  # 没回音再交一次，结果一样
        app.tick(NEW, olds=[OLD, LAST], carry=True)
        assert app.ticks() == [(DAY, "10:00", want)]


def test_carry_never_brings_back_a_tick_the_owner_took_off(app):
    app.tick(NEW, olds=[OLD], carry=True)
    assert app.ticks() == []
    app.tick(OLD, note="写了两页")
    app.tick(NEW, note="补了图")
    app.tick(NEW, done=False, olds=[OLD])  # 主人撤勾，新旧位置一起
    app.tick(NEW, olds=[OLD], carry=True)  # 补勾的请求这时才到
    assert app.ticks() == []


def test_ticking_again_uses_the_new_note_and_clears_the_old_place(app):
    app.tick(OLD, note="写了两页")
    app.tick(NEW, note="改成三页", olds=[OLD])
    assert app.ticks() == [(DAY, "10:00", "改成三页")]
    app.tick(NEW, note="又补了图")  # 别处已经勾过：两句都留
    assert app.ticks() == [(DAY, "10:00", "改成三页；又补了图")]
    app.tick(NEW)
    assert app.ticks() == [(DAY, "10:00", "改成三页；又补了图")]


def test_a_place_that_holds_something_else_now_is_left_alone(app):
    app.plan(OLD, NEW)
    app.tick(OLD, note="写了两页")
    app.tick(NEW, note="另一件")
    app.tick(NEW, done=False, olds=[OLD])
    app.tick(NEW, olds=[OLD], carry=True)
    assert app.ticks() == [(DAY, "09:00", "写了两页")]


def test_a_day_missing_from_the_schedule_is_never_touched(app):
    far = {**OLD, "day": "2029-12-20"}  # 日程里没有这一天，说不准那件还在不在
    app.tick(far, note="写了两页")
    app.tick(NEW, done=False, olds=[far])
    assert app.ticks() == [("2029-12-20", "09:00", "写了两页")]
    app.tick(NEW, olds=[far], carry=True)  # 主人刚撤掉的，不能又搬回来
    assert app.ticks() == [("2029-12-20", "09:00", "写了两页")]


def test_unreadable_schedule_changes_nothing(app):
    app.tick(OLD, note="写了两页")
    app.tick(NEW)
    app.cfg.schedule_json.write_text("{坏的", encoding="utf-8")
    app.tick(NEW, code=503, done=False, olds=[OLD])
    app.tick(NEW, code=503, olds=[OLD], carry=True)
    assert len(app.ticks()) == 2
    app.tick(NEW, done=False)  # 没挪过的照常撤，不看日程
    assert app.ticks() == [(DAY, "09:00", "写了两页")]


FAR = {**OLD, "day": "2029-12-20"}


def test_a_leftover_untick_leaves_a_day_missing_from_the_schedule(app):
    """安排删了、勾还没撤，页面接着撤：主位置也过同一道查。"""
    app.plan()
    app.tick(FAR, note="写了两页")
    app.tick(NEW)
    said = []
    app.events(said)
    assert app.tick(FAR, done=False, carry=True, olds=[NEW]) == {"ok": True, "wait": True}
    assert app.ticks() == [("2029-12-20", "09:00", "写了两页")]  # 查得到那天的照撤，查不到的留着
    assert app.tick(FAR, done=False, carry=True, olds=[NEW])["wait"]
    assert said == ["log"]  # 第二遍什么都没撤，就不叫页面重读：不然它一直转
    app.plan(days=(DAY, FAR["day"]))
    assert app.tick(FAR, done=False, carry=True, olds=[NEW]) == {"ok": True, "wait": False}
    assert app.ticks() == []


def test_a_leftover_untick_leaves_what_is_back_on_the_schedule(app):
    app.tick(NEW, note="写了两页")
    assert app.tick(NEW, done=False, carry=True) == {"ok": True, "wait": False}
    assert app.ticks() == [(DAY, "10:00", "写了两页")]


@pytest.mark.parametrize("text", ["{broken", None])
def test_a_leftover_untick_waits_for_a_readable_schedule(app, text):
    app.tick(OLD, note="写了两页")
    app.cfg.schedule_json.write_text(text, encoding="utf-8") if text else app.cfg.schedule_json.unlink()
    app.tick(OLD, code=503, done=False, carry=True)
    assert app.ticks() == [(DAY, "09:00", "写了两页")]


@pytest.mark.parametrize("how", ["排着", "没有那天", "写坏了"])
def test_the_owner_can_always_untick(app, how):
    spot = FAR if how == "没有那天" else NEW
    app.tick(spot, note="写了两页")
    if how == "写坏了":
        app.cfg.schedule_json.write_text("{broken", encoding="utf-8")
    app.tick(spot, done=False)
    assert app.ticks() == []


def test_untimed_tick_recorded_elsewhere_moves_too(app):
    with log.connect(log.path_for(app.cfg)) as db:
        log.add(db, "done", "写周报", log.date.fromisoformat(DAY), note="写了两页", source="claude")  # 没写时间，存的是空
    app.tick(NEW, olds=[{**OLD, "start": ""}], carry=True)
    assert app.ticks() == [(DAY, "10:00", "写了两页")]


def test_failing_halfway_changes_nothing(app):
    app.tick(OLD, note="写了两页")
    app.tick(NEW, note="补了图")
    db = log.connect(log.path_for(app.cfg))
    db.execute("CREATE TRIGGER no BEFORE DELETE ON log BEGIN SELECT RAISE(ABORT, '编的：写到一半断了'); END")
    db.commit()
    with pytest.raises(sqlite3.Error):
        app.tick(NEW, olds=[OLD], carry=True)
    assert app.ticks() == [(DAY, "09:00", "写了两页"), (DAY, "10:00", "补了图")]


def test_carry_and_undo_at_the_same_moment(app):
    for _ in range(15):
        app.tick(OLD, note="写了两页")
        app.tick(NEW, note="补了图")
        gate = threading.Barrier(3)

        def go(**more):
            gate.wait()
            app.tick(NEW, olds=[OLD], **more)
        jobs = [threading.Thread(target=go, kwargs=k) for k in ({"carry": True}, {"carry": True}, {"done": False})]
        [t.start() for t in jobs]
        [t.join() for t in jobs]
        assert app.ticks() == []


def test_two_ticks_at_the_same_moment_leave_one_record(app, monkeypatch):
    whole = log.blend
    monkeypatch.setattr(log, "blend", lambda notes: (time.sleep(.3), whole(notes))[1])  # 查完、还没写的时候停一下
    jobs = [threading.Thread(target=app.tick, args=(NEW,), kwargs={"note": n}) for n in ("写了两页", "补了图")]
    [t.start() for t in jobs]
    [t.join() for t in jobs]
    [(_, _, note)] = app.ticks()
    assert sorted(note.split("；")) == sorted(["写了两页", "补了图"])
