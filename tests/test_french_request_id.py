"""同一次提交只记一次：打分和接话带请求号。数的是临时库里的行数。"""
import sqlite3
import threading
from contextlib import closing
from datetime import date

from fastapi.testclient import TestClient

from test_french_daily import cfg as daily_cfg, ex
from workbench import api, french_coach, french_daily as fd, french_life as fl, once

RID, RID2 = "req-0000-1111", "req-0000-2222"
T = date.today()
YESTERDAY_EX = [ex(1, "2026-11-29")]


def setup(tmp_path, monkeypatch):
    c = daily_cfg(tmp_path, YESTERDAY_EX)
    monkeypatch.setattr(api, "load_config", lambda: c)
    fd.today(c, T)
    return c, TestClient(api.app)


def count(c, table):
    with closing(sqlite3.connect(c.db_path.with_name("french.db"))) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name = ?", (table,)).fetchone():
            return 0
        return db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]


def rows(c):
    return count(c, "reviews"), count(c, "life_log"), sum(fl.french._words(c).values())


def grade(t, rid=None, g="good", id="x:e1"):
    return t.post("/api/french/grade", json={"id": id, "grade": g} | ({"request_id": rid} if rid else {}))


def react(t, rid=None):
    return t.post("/api/french/reaction/done", json={"id": "gym-r1", "said": "un deux trois"} | ({"request_id": rid} if rid else {}))


def test_same_id_twice_records_once_and_replays_the_first_answer(tmp_path, monkeypatch):
    c, t = setup(tmp_path, monkeypatch)
    a, b = grade(t, RID), grade(t, RID)
    assert a.status_code == b.status_code == 200 and a.content == b.content
    assert rows(c) == (1, 0, 0)
    a, b = react(t, RID), react(t, RID)  # 两个接口的号各算各的
    assert a.status_code == b.status_code == 200 and a.content == b.content
    assert rows(c) == (1, 1, 3)


def test_same_id_at_the_same_time_records_once(tmp_path, monkeypatch):
    c, _ = setup(tmp_path, monkeypatch)
    real = fd._sources
    for submit, want in ((lambda: fd.grade(c, "x:e1", "good", T, RID), (1, 0, 0)),
                         (lambda: fl.record_reaction(c, T, "gym-r1", "un deux trois", RID), (1, 1, 3))):
        gate, got, errors = threading.Barrier(2), [], []

        def run():
            try:
                gate.wait(5)
                got.append(submit())
            except Exception as e:  # noqa: BLE001
                errors.append(e)

        # 读笔记时停一下：两个请求一定同时走在里面
        monkeypatch.setattr(fd, "_sources", lambda cfg: (threading.Event().wait(0.2), real(cfg))[1])
        xs = [threading.Thread(target=run) for _ in range(2)]
        [x.start() for x in xs]
        [x.join(20) for x in xs]
        assert not errors and len(got) == 2 and got[0] == got[1]
        assert rows(c) == want


def test_different_ids_record_again(tmp_path, monkeypatch):
    c, t = setup(tmp_path, monkeypatch)
    assert grade(t, RID, "again").status_code == 200
    assert grade(t, RID2, "again").status_code == 200  # 同一张同一天再来一次：照记
    assert react(t, RID).status_code == react(t, RID2).status_code == 200
    assert rows(c) == (2, 2, 6)


def test_without_id_is_unchanged(tmp_path, monkeypatch):
    c, t = setup(tmp_path, monkeypatch)
    a, b = grade(t), grade(t)
    assert list(a.json()) == ["id", "due"] and a.content == b.content
    a, b = react(t), react(t)
    assert a.json() == {"ok": True, "id": "gym-r1", "words": 3}
    assert rows(c) == (2, 2, 6) and count(c, "requests") == 0


def test_bad_id_is_422_and_records_nothing(tmp_path, monkeypatch):
    c, t = setup(tmp_path, monkeypatch)
    for bad in ("1234567", "x" * 65, "", 12345678, ["abcdefgh"]):
        assert grade(t, rid=bad or None).status_code == 422 if bad else True
        for path, body in (("grade", {"id": "x:e1", "grade": "good"}), ("reaction/done", {"id": "gym-r1"})):
            assert t.post(f"/api/french/{path}", json=body | {"request_id": bad}).status_code == 422, (path, bad)
    assert rows(c) == (0, 0, 0)
    assert grade(t, "x" * 8).status_code == grade(t, "x" * 64).status_code == 200


def test_old_database_gets_the_table_and_keeps_its_rows(tmp_path, monkeypatch):
    c = daily_cfg(tmp_path, YESTERDAY_EX)
    monkeypatch.setattr(api, "load_config", lambda: c)
    # 改动前的库：照旧版的建表语句手写，里面有旧记录，没有 requests 表
    with closing(sqlite3.connect(c.db_path.with_name("french.db"))) as db, db:
        db.execute("CREATE TABLE cards(id TEXT PRIMARY KEY, kind TEXT NOT NULL, added TEXT NOT NULL, level INTEGER NOT NULL, due TEXT NOT NULL, last TEXT)")
        db.execute("CREATE TABLE reviews(id TEXT NOT NULL, day TEXT NOT NULL, grade TEXT NOT NULL, was_new INTEGER NOT NULL)")
        db.execute("CREATE TABLE life_log(id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, words INTEGER NOT NULL)")
        db.execute("INSERT INTO cards VALUES('x:e1','x','2026-11-01',2,'2026-11-08','2026-11-05')")
        db.execute("INSERT INTO reviews VALUES('x:e1','2026-11-05','good',0)")
        db.execute("INSERT INTO life_log(day, kind, ref, words) VALUES('2026-11-05','reaction','gym-r1',4)")

    def old():
        with closing(sqlite3.connect(c.db_path.with_name("french.db"))) as db:
            return (db.execute("SELECT * FROM reviews WHERE day = '2026-11-05'").fetchall(),
                    db.execute("SELECT * FROM life_log WHERE day = '2026-11-05'").fetchall())

    before = old()
    t = TestClient(api.app)
    assert grade(t, RID).status_code == grade(t, RID).status_code == 200
    assert react(t, RID).status_code == react(t, RID).status_code == 200
    assert old() == before and count(c, "reviews") == 2 and count(c, "life_log") == 2 and count(c, "requests") == 2


def test_failed_first_write_leaves_nothing_and_the_same_id_records_later(tmp_path, monkeypatch):
    c, t = setup(tmp_path, monkeypatch)

    def boom(*a, **k):
        raise sqlite3.OperationalError("disk I/O error")

    # 打分：卡和自评已经写进事务了，记号那一步坏掉
    real_json = once.json
    monkeypatch.setattr(once, "json", type("J", (), {"loads": real_json.loads, "dumps": boom}))
    assert grade(t, RID).status_code == 503 and rows(c) == (0, 0, 0)
    monkeypatch.setattr(once, "json", real_json)
    assert grade(t, RID).status_code == 200 and rows(c) == (1, 0, 0)
    # 接话：最后记词数那一步坏掉
    real_words = french_coach._record
    monkeypatch.setattr(french_coach, "_record", boom)
    assert react(t, RID).status_code == 503 and rows(c) == (1, 0, 0)
    monkeypatch.setattr(french_coach, "_record", real_words)
    assert react(t, RID).status_code == 200 and rows(c) == (1, 1, 3)
