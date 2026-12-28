"""记疼带「点了多久」：那一处在点了以后已经标过好了，就不再记成疼，并说一声。"""
import sqlite3
import time
from contextlib import closing
from datetime import date

import pytest
from fastapi.testclient import TestClient

from test_gym_body import make_cfg
from workbench import api
from workbench.gym import store

PAIN, HEAL = "/api/gym/coach/pain", "/api/gym/coach/heal"


@pytest.fixture
def site(tmp_path, monkeypatch):
    v = tmp_path / "库"
    (v / ".obsidian").mkdir(parents=True)
    cfg = make_cfg(tmp_path, vault=v)
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    return TestClient(api.app), cfg.db_path


def sore(path):
    with closing(store.connect(path)) as db:
        return [p["region"] for p in store.coach_pains(db, date.today())]


def test_healed_after_the_tap_is_not_put_back(site):
    c, path = site
    assert c.post(PAIN, json={"region": "knee", "ago": 0}).json() == {"ok": True, "healed": False}
    c.post(HEAL, json={"region": "knee"})
    # 一分钟前点的那下现在才送到
    assert c.post(PAIN, json={"region": "knee", "ago": 60_000}).json() == {"ok": True, "healed": True}
    assert sore(path) == []
    assert c.post(PAIN, json={"region": "shoulder", "ago": 60_000}).json()["healed"] is False  # 别处不受影响
    assert sore(path) == ["shoulder"]


def test_healed_counts_even_when_the_tap_never_arrived(site):
    c, path = site
    c.post(HEAL, json={"region": "knee"})  # 这一处库里没有疼着的
    assert c.post(PAIN, json={"region": "knee", "ago": 60_000}).json()["healed"] is True
    assert sore(path) == []


def test_new_pain_after_healed_is_recorded(site):
    c, path = site
    c.post(HEAL, json={"region": "knee"})
    time.sleep(.05)
    assert c.post(PAIN, json={"region": "knee", "ago": 0}).json()["healed"] is False
    assert sore(path) == ["knee"]


def test_without_ago_or_with_a_wrong_clock_it_is_recorded(site):
    c, path = site
    c.post(HEAL, json={"region": "knee"})
    assert c.post(PAIN, json={"region": "knee"}).json()["healed"] is False  # 老页面
    c.post(HEAL, json={"region": "knee"})
    time.sleep(.05)
    assert c.post(PAIN, json={"region": "knee", "ago": -5_000}).json()["healed"] is False  # 手机往回调过钟：当刚点的
    assert sore(path) == ["knee"]
    assert c.post(PAIN, json={"region": "knee", "ago": "昨天"}).status_code == 422


def test_old_database_gets_the_table_and_keeps_its_rows(site):
    c, path = site
    c.post(PAIN, json={"region": "knee"})
    with closing(sqlite3.connect(path)) as db:
        db.execute("DROP TABLE IF EXISTS coach_healed")
        db.commit()
    c.post(HEAL, json={"region": "knee"})
    assert c.post(PAIN, json={"region": "knee", "ago": 60_000}).json()["healed"] is True
    with closing(sqlite3.connect(path)) as db:
        assert db.execute("SELECT region, healed FROM coach_pain").fetchall() == [("knee", date.today().isoformat())]
