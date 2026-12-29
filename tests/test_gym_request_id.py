"""喝水带请求号：同一个号只记一次，再来原样答回去。数的是临时库里的行数。"""
import sqlite3
import threading
from contextlib import closing
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from test_gym_body import GOAL, make_cfg
from workbench import api, once
from workbench.gym import body

RID, RID2 = "req-0000-1111", "req-0000-2222"
T = date.today()
ADD, UNDO = "/api/body/water", "/api/body/water/undo"


@pytest.fixture
def site(tmp_path, monkeypatch):
    v = tmp_path / "库"
    (v / ".obsidian").mkdir(parents=True)
    cfg = make_cfg(tmp_path, vault=v)
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    with closing(api._body_db()) as db:
        body.set_goal(db, GOAL)
        path = db.execute("PRAGMA database_list").fetchone()[2]
    return TestClient(api.app), path


def rows(path):
    with closing(sqlite3.connect(path)) as db:
        return [d for d, in db.execute("SELECT day FROM body_water ORDER BY id")]


def marks(path):
    with closing(sqlite3.connect(path)) as db:
        return db.execute("SELECT COUNT(*) FROM requests").fetchone()[0]


def test_same_id_twice_records_once_and_replays_the_first_answer(site):
    c, path = site
    a = c.post(ADD, json={"request_id": RID})
    assert c.post(ADD).json()["ml"] == 1200  # 另一台设备又记了一瓶
    b = c.post(ADD, json={"request_id": RID})
    assert a.status_code == b.status_code == 200 and a.content == b.content and len(rows(path)) == 2
    a, b = c.post(UNDO, json={"request_id": RID}), c.post(UNDO, json={"request_id": RID})  # 记和撤的号各算各的
    assert a.status_code == b.status_code == 200 and a.content == b.content and len(rows(path)) == 1
    assert c.post(ADD, json={"request_id": RID2}).json()["ml"] == 1200


def test_same_id_at_the_same_time_records_once(site, monkeypatch):
    _, path = site
    real = body.water_ml
    # 写完、记号之前停一下：两个请求一定同时走在里面
    monkeypatch.setattr(body, "water_ml", lambda db, day: (threading.Event().wait(0.2), real(db, day))[1])
    for send, before in ((lambda db: body.add_water(db, T, 600, RID), 0), (lambda db: body.undo_water(db, T, RID), 2)):
        with closing(body.connect(path)) as db:
            while len(rows(path)) < before:  # 撤之前有两瓶，多撤一瓶看得出来
                body.add_water(db, T, 600)
        gate, got, errors = threading.Barrier(2), [], []

        def run():
            try:
                with closing(body.connect(path)) as db:
                    gate.wait(5)
                    got.append(send(db))
            except Exception as e:  # noqa: BLE001
                errors.append(e)

        xs = [threading.Thread(target=run) for _ in range(2)]
        [x.start() for x in xs]
        [x.join(20) for x in xs]
        assert not errors and len(got) == 2 and got[0] == got[1]
        assert len(rows(path)) == 1


def test_failed_first_write_leaves_nothing_and_the_same_id_records_later(site, monkeypatch):
    c, path = site
    c = TestClient(api.app, raise_server_exceptions=False)

    def boom(*a, **k):
        raise sqlite3.OperationalError("disk I/O error")

    real = once.json
    monkeypatch.setattr(once, "json", type("J", (), {"loads": real.loads, "dumps": boom}))  # 水已经写进事务，记号那一步坏掉
    assert c.post(ADD, json={"request_id": RID}).status_code >= 500 and rows(path) == []
    monkeypatch.setattr(once, "json", real)
    assert c.post(ADD, json={"request_id": RID}).json()["ml"] == 600 and len(rows(path)) == 1
    monkeypatch.setattr(once, "json", type("J", (), {"loads": real.loads, "dumps": boom}))
    assert c.post(UNDO, json={"request_id": RID}).status_code >= 500 and len(rows(path)) == 1
    monkeypatch.setattr(once, "json", real)
    assert c.post(UNDO, json={"request_id": RID}).json()["ml"] == 0 and rows(path) == []


def test_retry_after_midnight_goes_to_the_day_it_was_tapped(site, monkeypatch):
    monkeypatch.setattr(api, "date", type("D", (date,), {"today": classmethod(lambda cls: T)}))  # 跑着过了零点，接口认的今天也还是 T
    c, path = site
    was = str(T - timedelta(days=1))
    assert c.post(ADD, json={"request_id": RID, "day": was}).json()["ml"] == 600
    assert c.post(ADD, json={"request_id": RID2, "day": str(T + timedelta(days=1))}).status_code == 200  # 手机的钟快一点：算今天的
    assert rows(path) == [was, str(T)]
    assert c.post(UNDO, json={"request_id": RID, "day": was}).json()["ml"] == 0 and rows(path) == [str(T)]


def test_without_id_is_unchanged_and_bad_id_is_422(site):
    c, path = site
    assert c.post(ADD).json() == {"ok": True, "ml": 600} and c.post(ADD, json={}).json() == {"ok": True, "ml": 1200}
    assert c.post(UNDO).json() == {"ok": True, "ml": 600} and marks(path) == 0
    for bad in ("1234567", "x" * 65, "", 12345678, ["abcdefgh"]):
        assert c.post(ADD, json={"request_id": bad}).status_code == c.post(UNDO, json={"request_id": bad}).status_code == 422, bad
    assert len(rows(path)) == 1


def test_old_database_gets_the_table_and_keeps_its_rows(site):
    c, path = site
    assert c.post(ADD).status_code == 200
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("DROP TABLE requests")  # 改动前的库没有这张表
    assert c.post(ADD, json={"request_id": RID}).json()["ml"] == c.post(ADD, json={"request_id": RID}).json()["ml"] == 1200
    assert len(rows(path)) == 2 and marks(path) == 1
