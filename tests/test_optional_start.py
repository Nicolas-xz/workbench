import json
from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from tools import starter
from workbench import api, config, events, health, route

EXAMPLE = json.loads((Path(__file__).parents[1] / "config.example.json").read_text(encoding="utf-8"))
OPTIONAL = set(EXAMPLE) - health.CONFIG_REQUIRED
ENDPOINTS = ("today", "week", "review", "review/weights", "gym/next", "body", "route",
             "lessons/catalog", "learn/due", "french/today", "french/packs", "radar/domains", "radar/days")


@pytest.mark.parametrize("omit", [*sorted(OPTIONAL), "all"])
def test_optional(tmp_path, monkeypatch, omit):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(api.extras, "local", None)
    monkeypatch.setattr(api.testmode, "on", lambda: True)
    raw = EXAMPLE | starter.library(tmp_path, date.today(), False)
    for key in ("map_progress_json", "gcal_dir", "practice_dir", "memory_dir", "radar_x_accounts_file"):
        raw[key] = str(tmp_path / "04-AI学习" / key)
    for key in OPTIONAL if omit == "all" else [omit]:
        raw.pop(key)
    starter.write(tmp_path / "data/config.json", raw)
    cfg = config.load_config()
    events.snapshot(cfg)
    with TestClient(api.app) as client:
        for endpoint in ENDPOINTS:
            response = client.get("/api/" + endpoint)
            assert response.status_code == 200, endpoint
        assert client.get("/api/body").json()["health_synced"] is False
        (tmp_path / "data/freereps.log").touch()
        assert client.get("/api/body").json()["health_synced"] is True
        assert client.get("/api/radar/domains").json().get("next_at") is None
        if omit == "all":
            assert route.path(cfg) is None
            assert client.get("/api/route").json()["weeks"] == []
            assert client.get("/api/map/progress").status_code == 404
        else:
            assert client.get("/api/route").json()["core_total"] == 5


def test_empty_state(tmp_path, monkeypatch):
    cfg = config.from_raw(starter.library(tmp_path, date.today(), False))
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    assert "定时任务" in api.api_today()["error"]
    cfg.manage_schedule = True
    assert "新建安排" in api.api_today()["error"]
    cfg.schedule_json.unlink()
    assert "数据盘" in api.api_today()["error"]
    cfg.manage_schedule = False
    assert api.api_today()["error"] == "今天还没排，早上的定时任务跑完就有"


@pytest.mark.parametrize("flag", [None, False, 1, "true", True])
def test_original_copy_and_api_flags(tmp_path, monkeypatch, flag):
    monkeypatch.chdir(tmp_path)
    raw = starter.library(tmp_path, date.today(), False)
    raw["map_progress_json"] = str(tmp_path / "custom/progress.json")
    if flag is not None:
        raw["manage_schedule"] = flag
    starter.write(tmp_path / "data/config.json", raw)
    cfg = config.load_config()
    managed = flag is True
    for response in [api.api_today(), api.api_body(), api.api_radar_domains()]:
        assert response.get("manage_schedule") is (True if managed else None)
    old = "今天还没排，早上的定时任务跑完就有"
    assert api.api_today()["error"] == ("今天还没排，去周计划点「新建安排」" if managed else old)
    cfg.schedule_json.unlink()
    assert api.api_today()["error"] == ("日程文件未读到，请检查数据盘和配置路径" if managed else old)
    where = "在地图进度文件旁写 " if managed else "在库里写 04-AI学习/"
    assert route.status(cfg, [])["error"] == f"还没有学习路线：{where}学习路线.md"
    raw.pop("map_progress_json")
    why = "不保存地图过关进度" if managed else "训练地图进度、AI 学习课和编码课用不了"
    assert f"没配 map_progress_json：{why}" in [item["msg"] for item in health.check_config(raw=raw)]


def test_new_library_first_lesson(tmp_path, monkeypatch):
    from test_lessons import note

    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(api.extras, "local", None)
    monkeypatch.setattr(api.testmode, "on", lambda: True)
    monkeypatch.setenv("WORKBENCH_DOCUMENTS", str(tmp_path))
    monkeypatch.setattr("builtins.input", lambda _: "")
    starter.personal()
    cfg = config.load_config()
    progress = cfg.vault_dir / "04-AI学习" / "进度.json"
    assert cfg.map_progress_json == progress and not progress.exists()
    raw = json.loads(Path("data/config.json").read_text(encoding="utf-8"))
    warning = "config.json 的 map_progress_json 指向的路径不存在"
    assert warning not in [x["msg"] for x in health.check_config(raw=raw)]
    for change in ({"manage_schedule": False}, {"map_progress_json": str(tmp_path / "missing/progress.json")}):
        assert warning in [x["msg"] for x in health.check_config(raw=raw | change)]
    with TestClient(api.app) as client:
        for endpoint in ENDPOINTS:
            assert client.get("/api/" + endpoint).status_code == 200, endpoint
        assert not progress.exists()
        lesson = progress.parent / "AI学习课/第02周/w2d1.md"
        starter.write(lesson, note().replace("week: 2", "week: 2\ntitle: 读懂报错"))
        assert client.get("/api/lesson/w2d1").json()["done"] is False
        response = client.post("/api/lesson/w2d1/pass", json={"wrong": []})
        assert response.json() == {"id": "w2d1", "recorded": True}
        assert json.loads(progress.read_text(encoding="utf-8"))["progress"]["done"]["w2d1"] is True
        assert client.get("/api/lesson/w2d1").json()["done"] is True
