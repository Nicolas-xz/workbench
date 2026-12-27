"""前沿雷达 radar_fetch_at 配置校验与 next_at 计算（含跨夏令时）。"""
import json
from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from workbench import api, config, extras, health, radar

PARIS = ZoneInfo("Europe/Paris")
SHANGHAI = ZoneInfo("Asia/Shanghai")


def _make_cfg(tmp_path, **extra):
    (tmp_path / "courses").mkdir(exist_ok=True)
    sched = tmp_path / "s.json"
    sched.write_text('{"days": {}, "updated": "2026-12-20T00:00:00"}', encoding="utf-8")
    raw = {
        "schedule_json": str(sched),
        "courses_dir": str(tmp_path / "courses"),
        "db_path": str(tmp_path / "wb.db"),
        "vault_name": "TestVault",
        "timezone": "Europe/Paris",
        **extra,
    }
    p = tmp_path / "config.json"
    p.write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
    return p


def _client(tmp_path, monkeypatch, **extra):
    p = _make_cfg(tmp_path, **extra)
    cfg = config.load_config(p)
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    monkeypatch.setattr(health, "CONFIG", p)
    monkeypatch.setattr(extras, "local", None)
    return TestClient(api.app), p


def test_parse_fetch_at_valid_and_invalid():
    assert radar.parse_fetch_at("08:30") == (8, 30)
    assert radar.parse_fetch_at("00:00") == (0, 0)
    assert radar.parse_fetch_at("23:59") == (23, 59)
    for bad in (None, "", "8:30", "24:00", "25:00", "08:60", "08:30:00", " 08:30", "08:30 ", "soon", 830, True, ["08:30"], {}):
        assert radar.parse_fetch_at(bad) is None, repr(bad)


def test_next_fetch_at_unset_and_invalid_return_none():
    now = datetime(2027, 1, 10, 7, 0, tzinfo=PARIS)
    for val in (None, "", "8:30", "24:00", "bad", 123, False):
        assert radar.next_fetch_at(val, now=now, tz=PARIS) is None


def test_next_fetch_at_before_at_and_after_today_clock():
    # 还没到今天 08:30 → 今天 08:30
    assert radar.next_fetch_at("08:30", now=datetime(2027, 1, 10, 8, 29, 59, tzinfo=PARIS), tz=PARIS) == "2027-01-10T08:30:00+01:00"
    # 正好到了 08:30:00 → 明天 08:30
    assert radar.next_fetch_at("08:30", now=datetime(2027, 1, 10, 8, 30, 0, tzinfo=PARIS), tz=PARIS) == "2027-01-11T08:30:00+01:00"
    # 已过今天 08:30 → 明天 08:30
    assert radar.next_fetch_at("08:30", now=datetime(2027, 1, 10, 9, 15, tzinfo=PARIS), tz=PARIS) == "2027-01-11T08:30:00+01:00"
    # 跨年
    assert radar.next_fetch_at("08:30", now=datetime(2026, 12, 31, 22, 0, tzinfo=PARIS), tz=PARIS) == "2027-01-01T08:30:00+01:00"
    # 东八区
    assert radar.next_fetch_at("08:30", now=datetime(2027, 1, 10, 9, 0, tzinfo=SHANGHAI), tz="Asia/Shanghai") == "2027-01-11T08:30:00+08:00"


def test_next_fetch_at_dst_spring_forward_and_fall_back():
    # Europe/Paris 2027-03-28 02:00 → 03:00（+01:00 → +02:00）
    assert radar.next_fetch_at("08:30", now=datetime(2027, 3, 27, 9, 0, tzinfo=PARIS), tz=PARIS) == "2027-03-28T08:30:00+02:00"
    assert radar.next_fetch_at("08:30", now=datetime(2027, 3, 28, 1, 30, tzinfo=PARIS), tz=PARIS) == "2027-03-28T08:30:00+02:00"
    # 落在春季跳过的 02:00–03:00 空档：换算为真实存在的时刻（+02:00）
    gap = radar.next_fetch_at("02:30", now=datetime(2027, 3, 28, 1, 30, tzinfo=PARIS), tz=PARIS)
    assert gap == "2027-03-28T03:30:00+02:00"

    # Europe/Paris 2027-10-31 03:00 → 02:00（+02:00 → +01:00）
    assert radar.next_fetch_at("08:30", now=datetime(2027, 10, 30, 9, 0, tzinfo=PARIS), tz=PARIS) == "2027-10-31T08:30:00+01:00"
    assert radar.next_fetch_at("08:30", now=datetime(2027, 10, 31, 1, 30, tzinfo=PARIS), tz=PARIS) == "2027-10-31T08:30:00+01:00"
    # 落在秋季重复的 02:00–03:00：第一遍 02:15 还没到 02:30(+02)；第二遍 02:15(+01) 已过第一遍 02:30，推到明天
    assert radar.next_fetch_at("02:30", now=datetime(2027, 10, 31, 2, 15, tzinfo=PARIS, fold=0), tz=PARIS) == "2027-10-31T02:30:00+02:00"
    assert radar.next_fetch_at("02:30", now=datetime(2027, 10, 31, 2, 15, tzinfo=PARIS, fold=1), tz=PARIS) == "2027-11-01T02:30:00+01:00"


def test_domains_endpoint_next_at_behavior(tmp_path, monkeypatch):
    # 1. 没配 radar_fetch_at → 不给 next_at
    c, _ = _client(tmp_path, monkeypatch)
    r = c.get("/api/radar/domains")
    assert r.status_code == 200 and "next_at" not in r.json()

    # 2. 配对了 radar_fetch_at → 不带 day 给 next_at，带 day 不给 next_at
    c, _ = _client(tmp_path, monkeypatch, radar_fetch_at="08:30")
    r_now = c.get("/api/radar/domains")
    assert r_now.status_code == 200
    nxt = r_now.json().get("next_at")
    assert isinstance(nxt, str) and "T08:30:00" in nxt
    parsed = datetime.fromisoformat(nxt)
    assert parsed.tzinfo is not None and parsed > datetime.now().astimezone()

    r_day = c.get("/api/radar/domains?day=2026-12-20")
    assert r_day.status_code == 200 and "next_at" not in r_day.json()

    # 3. 格式写错 → 接口不 500，当没配，不给 next_at
    c, _ = _client(tmp_path, monkeypatch, radar_fetch_at="8:30")
    r_bad = c.get("/api/radar/domains")
    assert r_bad.status_code == 200 and "next_at" not in r_bad.json()


def test_config_and_health_check_for_radar_fetch_at(tmp_path):
    assert "radar_fetch_at" in health.CONFIG_KEYS
    # 没配 / null / 配对：不报 bad
    for extra in ({}, {"radar_fetch_at": None}, {"radar_fetch_at": "08:30"}):
        items = health.check_config(_make_cfg(tmp_path, **extra))
        assert [i for i in items if i["kind"] == "bad" and "radar_fetch_at" in i["msg"]] == []
        assert [i for i in items if i["kind"] == "unknown"] == []

    # 写错：check_config 报 warn + bad，说清格式；不进 _domains_health
    for bad in ("8:30", "25:00", "", 830, True):
        p = _make_cfg(tmp_path, radar_fetch_at=bad)
        items = [i for i in health.check_config(p) if i["kind"] == "bad" and "radar_fetch_at" in i["msg"]]
        assert len(items) == 1 and items[0]["level"] == "warn" and "08:30" in items[0]["msg"], (bad, items)
        dom_h = radar.health_status(tmp_path / "radar.db")["domains"]
        assert "radar_fetch_at" not in dom_h["detail"]


def test_bad_timezone_returns_none_and_candidates_omits_next_at(tmp_path, monkeypatch):
    # 丁 7：坏时区不 500，返回 None；/api/radar/domains/candidates 不返回 next_at
    assert radar.next_fetch_at("08:30", tz="No/Such_Timezone") is None

    c_bad, _ = _client(tmp_path, monkeypatch, radar_fetch_at="08:30", timezone="No/Such_Timezone")
    r_bad = c_bad.get("/api/radar/domains")
    assert r_bad.status_code == 200 and "next_at" not in r_bad.json()

    c_ok, _ = _client(tmp_path, monkeypatch, radar_fetch_at="08:30")
    r_cand = c_ok.get("/api/radar/domains/candidates")
    assert r_cand.status_code == 200 and "next_at" not in r_cand.json()
