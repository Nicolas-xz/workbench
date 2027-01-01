"""本地 Token 与额度用量只读接口 (/api/usage/local) 测试。

所有路径、账号 ID、邮箱和用量数字均为测试临时编造的脱敏样例。
"""
import json
import math
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from workbench import api, config, usage

PARIS = ZoneInfo("Europe/Paris")
NY = ZoneInfo("America/New_York")
FIXED_NOW = datetime(2026, 12, 31, 18, 0, 0, tzinfo=PARIS)
FIXED_NOW_TS = int(FIXED_NOW.timestamp())


def _make_cfg(tmp_path: Path, usage_sources=None, tz: str = "Europe/Paris") -> config.Config:
    (tmp_path / "s.json").write_text('{"days": {}, "updated": "2026-12-31T00:00:00"}', encoding="utf-8")
    raw = {
        "schedule_json": str(tmp_path / "s.json"),
        "courses_dir": str(tmp_path / "courses"),
        "db_path": str(tmp_path / "wb.db"),
        "vault_name": "TestVault",
        "timezone": tz,
    }
    if usage_sources is not None:
        raw["usage_sources"] = usage_sources
    return config.from_raw(raw)


def _write_jsonl(path: Path, rows: list[dict | str], mtime: float | None = None) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    lines = [r if isinstance(r, str) else json.dumps(r, ensure_ascii=False) for r in rows]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    if mtime is not None:
        os.utime(path, (mtime, mtime))
    return path


def _sample_orca(path: Path, now_ts: int = FIXED_NOW_TS) -> Path:
    data = {
        "version": 1,
        "series": {
            # Claude: 正常未过期
            "local|claude|acct_fake_c1|session": {
                "windowMinutes": 300,
                "points": [
                    [now_ts - 600, 12, now_ts + 7200],
                    [now_ts - 300, 42.6, now_ts + 7200],
                ],
            },
            "local|claude|acct_fake_c1|weekly": {
                "windowMinutes": 10080,
                "points": [[now_ts - 600, 18, now_ts + 86400 * 3]],
            },
            # 忽略的非目标窗口
            "local|claude|acct_fake_c1|fableWeekly": {
                "windowMinutes": 10080,
                "points": [[now_ts - 10, 99, now_ts + 3600]],
            },
            # Codex: 多账号，第二个更新且点位未按时间排序；weekly 已过 reset_sec -> stale
            "local|codex|acct_fake_x_old|session": {
                "windowMinutes": 300,
                "points": [[now_ts - 2000, 88, now_ts + 3600]],
            },
            "local|codex|acct_fake_x_new|session": {
                "windowMinutes": 300,
                "points": [
                    [now_ts - 120, 35, now_ts + 5000],
                    [now_ts - 900, 10, now_ts + 5000],
                ],
            },
            "local|codex|acct_fake_x_new|weekly": {
                "windowMinutes": 10080,
                "points": [[now_ts - 120, 60, now_ts - 1]],
            },
            # Antigravity -> gemini & agy_claude，含多账号（含伪邮箱，绝不可出现在输出）
            "local|antigravity|old.user@example.invalid|gemini-5h": {
                "windowMinutes": 300,
                "points": [[now_ts - 5000, 90, now_ts + 3600]],
            },
            "local|antigravity|new.user@example.invalid|gemini-5h": {
                "windowMinutes": 300,
                "points": [[now_ts - 60, 20, now_ts + 10000]],
            },
            "local|antigravity|new.user@example.invalid|gemini-weekly": {
                "windowMinutes": 10080,
                "points": [[now_ts - 4000, 50, now_ts + 86400]],  # > 3600s -> stale
            },
            "local|antigravity|new.user@example.invalid|3p-5h": {
                "windowMinutes": 300,
                "points": [[now_ts - 30, 5, None]],
            },
            "local|antigravity|new.user@example.invalid|3p-weekly": {
                "windowMinutes": 10080,
                "points": [[now_ts - 30, 105, now_ts + 86400]],  # 钳位到 100
            },
            # 无关 provider 忽略
            "local|copilot|acct_fake_cp|Chat": {
                "windowMinutes": 43200,
                "points": [[now_ts - 10, 55, now_ts + 3600]],
            },
        },
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


def _sample_claude(root: Path, now_ts: int = FIXED_NOW_TS) -> Path:
    # 2026-12-30T23:30:00Z -> Europe/Paris (UTC+1) 是 2026-12-31 00:30（跨午夜进今天！）
    # 2026-12-30T22:30:00Z -> Europe/Paris 是 2026-12-30 23:30（昨天）
    rows = [
        {"type": "user", "timestamp": "2026-12-31T10:00:00Z", "message": {"role": "user"}},
        # 同一个 message.id 两条流式记录 -> 仅保留最后一条
        {
            "type": "assistant",
            "timestamp": "2026-12-30T23:30:00Z",
            "message": {
                "id": "msg_dup_1",
                "usage": {
                    "input_tokens": 100,
                    "cache_creation_input_tokens": 200,
                    "cache_read_input_tokens": 700,
                    "output_tokens": 10,
                },
            },
        },
        {
            "type": "assistant",
            "timestamp": "2026-12-30T23:30:05Z",
            "message": {
                "id": "msg_dup_1",
                "usage": {
                    "input_tokens": 100,
                    "cache_creation_input_tokens": 200,
                    "cache_read_input_tokens": 700,
                    "output_tokens": 50,
                },
            },
        },
        # 昨天的另一条
        {
            "type": "assistant",
            "timestamp": "2026-12-30T22:30:00Z",
            "message": {
                "id": "msg_yest",
                "usage": {
                    "input_tokens": 200,
                    "cache_creation_input_tokens": 0,
                    "cache_read_input_tokens": 100,
                    "output_tokens": 40,
                },
            },
        },
        # 窗口外（2026-12-01）应被排除
        {
            "type": "assistant",
            "timestamp": "2026-12-01T12:00:00Z",
            "message": {
                "id": "msg_old",
                "usage": {
                    "input_tokens": 99999,
                    "cache_creation_input_tokens": 0,
                    "cache_read_input_tokens": 0,
                    "output_tokens": 1,
                },
            },
        },
    ]
    _write_jsonl(root / "proj-a" / "session1.jsonl", rows, mtime=now_ts - 60)
    return root


def _sample_codex(root: Path, now_ts: int = FIXED_NOW_TS) -> Path:
    rows = [
        {"type": "event_msg", "timestamp": "2026-12-31T08:00:00Z", "payload": {}},
        # 同一 turn_id 下两条不同 response_id -> 都要计入
        {
            "type": "token_usage_record",
            "timestamp": "2026-12-31T09:00:00Z",
            "payload": {
                "turn_id": "turn_1",
                "response_id": "resp_1",
                "usage": {
                    "input_tokens": 1000,
                    "cached_input_tokens": 800,
                    "cache_write_input_tokens": 0,
                    "output_tokens": 200,
                    "reasoning_output_tokens": 50,
                    "total_tokens": 1200,
                },
            },
        },
        # 重复的 resp_1 -> 覆盖前一条，不重复累加
        {
            "type": "token_usage_record",
            "timestamp": "2026-12-31T09:00:01Z",
            "payload": {
                "turn_id": "turn_1",
                "response_id": "resp_1",
                "usage": {
                    "input_tokens": 1000,
                    "cached_input_tokens": 800,
                    "cache_write_input_tokens": 0,
                    "output_tokens": 250,
                    "reasoning_output_tokens": 60,
                    "total_tokens": 1250,
                },
            },
        },
        {
            "type": "token_usage_record",
            "timestamp": "2026-12-31T09:01:00Z",
            "payload": {
                "turn_id": "turn_1",
                "response_id": "resp_2",
                "usage": {
                    "input_tokens": 500,
                    "cached_input_tokens": 400,
                    "cache_write_input_tokens": 50,
                    "output_tokens": 100,
                    "reasoning_output_tokens": 20,
                    "total_tokens": 600,
                },
            },
        },
        # 仅带 turn_id、无 response_id -> 按 turn_id 去重
        {
            "type": "token_usage_record",
            "timestamp": "2026-12-30T10:00:00Z",
            "payload": {
                "turn_id": "turn_only_yest",
                "usage": {
                    "input_tokens": 300,
                    "cached_input_tokens": 100,
                    "cache_write_input_tokens": 0,
                    "output_tokens": 50,
                    "reasoning_output_tokens": 10,
                    "total_tokens": 350,
                },
            },
        },
        {
            "type": "token_usage_record",
            "timestamp": "2026-12-30T10:00:02Z",
            "payload": {
                "turn_id": "turn_only_yest",
                "usage": {
                    "input_tokens": 300,
                    "cached_input_tokens": 200,
                    "cache_write_input_tokens": 0,
                    "output_tokens": 50,
                    "reasoning_output_tokens": 10,
                    "total_tokens": 350,
                },
            },
        },
    ]
    _write_jsonl(root / "2026" / "12" / "31" / "rollout.jsonl", rows, mtime=now_ts - 30)
    return root


@pytest.fixture(autouse=True)
def _reset_usage_cache():
    usage.clear_cache()
    yield
    usage.clear_cache()


# ---- 1. 通用：默认关闭、接口契约、days 钳位与校验、只读与缓存 ----

@pytest.mark.parametrize("sources", [
    None,
    {},
    {"orca_readings_file": "", "claude_projects_dir": "   ", "codex_sessions_dir": None},
])
def test_disabled_when_usage_sources_unset_or_empty(tmp_path, monkeypatch, sources):
    cfg = _make_cfg(tmp_path, usage_sources=sources)
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    r = TestClient(api.app).get("/api/usage/local")
    assert r.status_code == 200
    assert r.json() == {"enabled": False}


def test_full_happy_path_api_and_contract(tmp_path, monkeypatch):
    orca_file = _sample_orca(tmp_path / "orca-usage-readings.json")
    claude_dir = _sample_claude(tmp_path / "claude")
    codex_dir = _sample_codex(tmp_path / "codex")
    cfg = _make_cfg(tmp_path, usage_sources={
        "orca_readings_file": str(orca_file),
        "claude_projects_dir": str(claude_dir),
        "codex_sessions_dir": str(codex_dir),
    })
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    monkeypatch.setattr(usage, "_now", lambda tz: FIXED_NOW.astimezone(tz))

    before_files = sorted(str(p) for p in tmp_path.rglob("*"))
    r = TestClient(api.app).get("/api/usage/local?days=14")
    after_files = sorted(str(p) for p in tmp_path.rglob("*"))

    assert r.status_code == 200
    assert before_files == after_files  # 只读，不写任何文件
    body = r.json()

    assert body["enabled"] is True
    assert body["days"] == 14
    assert body["timezone"] == "Europe/Paris"
    assert body["warnings"] == []
    assert body["token_providers"] == ["claude", "codex"]
    assert "Gemini" in body["note"] and "Antigravity" in body["note"]

    # 4 个配额展示项，顺序固定
    assert [q["id"] for q in body["quotas"]] == ["claude", "codex", "gemini", "agy_claude"]
    qmap = {q["id"]: q for q in body["quotas"]}

    assert qmap["claude"]["five_hour"]["used_pct"] == 43
    assert qmap["claude"]["five_hour"]["remaining_pct"] == 57
    assert qmap["claude"]["five_hour"]["stale"] is False
    assert qmap["claude"]["weekly"]["used_pct"] == 18

    assert qmap["codex"]["five_hour"]["used_pct"] == 35  # 多账号取最新，且未排序点位取最大 recorded_sec
    assert qmap["codex"]["five_hour"]["stale"] is False
    assert qmap["codex"]["weekly"]["stale"] is True  # reset_sec <= now

    assert qmap["gemini"]["five_hour"]["used_pct"] == 20
    assert qmap["gemini"]["five_hour"]["stale"] is False
    assert qmap["gemini"]["weekly"]["stale"] is True  # now - recorded_sec > 3600

    assert qmap["agy_claude"]["five_hour"]["used_pct"] == 5
    assert qmap["agy_claude"]["five_hour"]["reset_at"] is None
    assert qmap["agy_claude"]["five_hour"]["stale"] is False
    assert qmap["agy_claude"]["weekly"]["used_pct"] == 100  # 105 钳位到 100
    assert qmap["agy_claude"]["weekly"]["remaining_pct"] == 0

    # 按日序列长度、顺序与今日对齐
    assert len(body["daily"]) == 14
    assert body["daily"][0]["day"] == "2026-12-18"
    assert body["daily"][-1]["day"] == "2026-12-31"
    assert body["today"] == body["daily"][-1]

    # 今日精确数字核验：
    # Claude 今天（含跨午夜 2026-12-30T23:30:05Z）：
    #   input=100+200+700=1000, output=50, cache_read=700, cache_write=200, total=1050, hit=70.0
    # Codex 今天（resp_1 覆盖为 1000/800/0/250/1250 + resp_2 500/400/50/100/600）：
    #   input=1500, output=350, cache_read=1200, cache_write=50, reasoning=80, total=1850, hit=80.0
    # 合并今天：
    #   input=2500, output=400, cache_read=1900, cache_write=250, total=2900, hit=1900/2500=76.0
    today = body["today"]
    assert today["by_provider"]["claude"] == {
        "total_tokens": 1050,
        "input_tokens": 1000,
        "output_tokens": 50,
        "cache_read_tokens": 700,
        "cache_write_tokens": 200,
        "cache_hit_pct": 70.0,
    }
    assert today["by_provider"]["codex"] == {
        "total_tokens": 1850,
        "input_tokens": 1500,
        "output_tokens": 350,
        "cache_read_tokens": 1200,
        "cache_write_tokens": 50,
        "reasoning_output_tokens": 80,
        "cache_hit_pct": 80.0,
    }
    assert today["total_tokens"] == 2900
    assert today["input_tokens"] == 2500
    assert today["output_tokens"] == 400
    assert today["cache_read_tokens"] == 1900
    assert today["cache_write_tokens"] == 250
    assert today["cache_hit_pct"] == 76.0

    # 昨天（2026-12-30）：
    # Claude: input=200+0+100=300, output=40, cache_read=100, total=340, hit=33.3
    # Codex: input=300, output=50, cache_read=200, total=350, hit=66.7
    # 合并昨天: input=600, output=90, cache_read=300, total=690, hit=50.0
    yest = body["daily"][-2]
    assert yest["day"] == "2026-12-30"
    assert yest["by_provider"]["claude"]["cache_hit_pct"] == 33.3
    assert yest["by_provider"]["codex"]["cache_hit_pct"] == 66.7
    assert yest["total_tokens"] == 690
    assert yest["cache_hit_pct"] == 50.0

    # 无数据的日子：全 0，cache_hit_pct 为 null（不是 NaN）
    empty_day = body["daily"][0]
    assert empty_day["total_tokens"] == 0
    assert empty_day["cache_hit_pct"] is None
    assert empty_day["by_provider"]["claude"]["cache_hit_pct"] is None
    assert empty_day["by_provider"]["codex"]["cache_hit_pct"] is None

    # range_total 为全窗口汇总，cache_hit_pct 按总和加权算（(1900+300)/(2500+600)=2200/3100=71.0）
    rt = body["range_total"]
    assert rt["total_tokens"] == 2900 + 690
    assert rt["input_tokens"] == 2500 + 600
    assert rt["output_tokens"] == 400 + 90
    assert rt["cache_read_tokens"] == 1900 + 300
    assert rt["cache_write_tokens"] == 250
    assert rt["cache_hit_pct"] == 71.0

    # 脱敏：无真实/假账号 ID、邮箱、本地路径
    raw_text = r.text
    for secret in ("acct_fake_c1", "acct_fake_x_old", "acct_fake_x_new", "old.user@example.invalid",
                   "new.user@example.invalid", str(tmp_path), tmp_path.name):
        assert secret not in raw_text


@pytest.mark.parametrize("query,expected_days", [
    ("", 14),
    ("?days=7", 7),
    ("?days=30", 30),
    ("?days=1", 7),
    ("?days=0", 7),
    ("?days=-5", 7),
    ("?days=99", 30),
])
def test_days_param_clamping(tmp_path, monkeypatch, query, expected_days):
    orca_file = _sample_orca(tmp_path / "orca.json")
    cfg = _make_cfg(tmp_path, usage_sources={"orca_readings_file": str(orca_file)})
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    monkeypatch.setattr(usage, "_now", lambda tz: FIXED_NOW.astimezone(tz))
    r = TestClient(api.app).get(f"/api/usage/local{query}")
    assert r.status_code == 200
    assert r.json()["days"] == expected_days
    assert len(r.json()["daily"]) == expected_days


@pytest.mark.parametrize("bad_query", ["?days=abc", "?days=14.5", "?days="])
def test_days_param_invalid_returns_422(tmp_path, monkeypatch, bad_query):
    cfg = _make_cfg(tmp_path, usage_sources={"orca_readings_file": str(tmp_path / "o.json")})
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    r = TestClient(api.app).get(f"/api/usage/local{bad_query}")
    assert r.status_code == 422


def test_cache_ttl_and_invalidation(tmp_path, monkeypatch):
    orca_file = _sample_orca(tmp_path / "orca.json")
    cfg = _make_cfg(tmp_path, usage_sources={"orca_readings_file": str(orca_file)})
    clock = [1000.0]
    monkeypatch.setattr(usage, "_monotonic", lambda: clock[0])

    first = usage.summary(cfg, days=14, now=FIXED_NOW)
    assert first["quotas"][0]["five_hour"]["used_pct"] == 43

    # 改底层文件，但 TTL 内命中缓存
    raw = json.loads(orca_file.read_text(encoding="utf-8"))
    raw["series"]["local|claude|acct_fake_c1|session"]["points"][-1][1] = 77
    orca_file.write_text(json.dumps(raw), encoding="utf-8")

    clock[0] = 1030.0
    cached = usage.summary(cfg, days=14, now=FIXED_NOW)
    assert cached["quotas"][0]["five_hour"]["used_pct"] == 43

    # 超过 60s TTL -> 重新读取
    clock[0] = 1061.0
    refreshed = usage.summary(cfg, days=14, now=FIXED_NOW)
    assert refreshed["quotas"][0]["five_hour"]["used_pct"] == 77

    # 修改并清缓存 -> 立刻生效
    raw["series"]["local|claude|acct_fake_c1|session"]["points"][-1][1] = 15
    orca_file.write_text(json.dumps(raw), encoding="utf-8")
    usage.clear_cache()
    cleared = usage.summary(cfg, days=14, now=FIXED_NOW)
    assert cleared["quotas"][0]["five_hour"]["used_pct"] == 15


# ---- 2. 失败：缺失、损坏、截断、空目录、权限不足与隐私隔离 ----

def test_missing_sources_degrade_without_leaking_paths(tmp_path, monkeypatch, caplog):
    secret_dir = tmp_path / "PrivateSecretFolder98765"
    cfg = _make_cfg(tmp_path, usage_sources={
        "orca_readings_file": str(secret_dir / "missing-orca.json"),
        "claude_projects_dir": str(secret_dir / "missing-claude"),
        "codex_sessions_dir": str(secret_dir / "missing-codex"),
    })
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    monkeypatch.setattr(usage, "_now", lambda tz: FIXED_NOW.astimezone(tz))

    r = TestClient(api.app).get("/api/usage/local")
    assert r.status_code == 200
    body = r.json()
    assert body["enabled"] is True
    assert len(body["warnings"]) == 3
    assert all(q["five_hour"] is None and q["weekly"] is None for q in body["quotas"])
    assert body["today"]["total_tokens"] == 0

    for text in (r.text, caplog.text):
        for forbidden in ("PrivateSecretFolder98765", str(tmp_path), "FileNotFoundError", "Traceback", "OSError"):
            assert forbidden not in text


def test_corrupt_json_truncated_jsonl_empty_dir_and_permission_error(tmp_path, monkeypatch, caplog):
    # 损坏的 orca JSON
    bad_orca = tmp_path / "SecretBadPath" / "orca.json"
    bad_orca.parent.mkdir(parents=True)
    bad_orca.write_text("{broken json!!!", encoding="utf-8")

    # Claude 目录：有效行 + 损坏中间行 + 截断末行 + 伪造权限报错文件
    claude_dir = tmp_path / "SecretBadPath" / "claude"
    _write_jsonl(claude_dir / "p1" / "ok.jsonl", [
        {
            "type": "assistant",
            "timestamp": "2026-12-31T11:00:00Z",
            "message": {
                "id": "m_ok",
                "usage": {"input_tokens": 100, "output_tokens": 25,
                          "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0},
            },
        },
        "{not valid json",
        '{"type": "assistant", "timestamp": "2026-12-31T11:01:00Z", "message": {"id": "trunc',
    ], mtime=FIXED_NOW_TS - 10)
    unreadable = _write_jsonl(claude_dir / "p1" / "locked.jsonl", [], mtime=FIXED_NOW_TS - 10)

    # Codex 空目录
    codex_dir = tmp_path / "SecretBadPath" / "codex_empty"
    codex_dir.mkdir(parents=True)

    orig_open = Path.open

    def flaky_open(self, *a, **kw):
        if self == unreadable:
            raise PermissionError(f"denied {self}")
        return orig_open(self, *a, **kw)

    monkeypatch.setattr(Path, "open", flaky_open)

    cfg = _make_cfg(tmp_path, usage_sources={
        "orca_readings_file": str(bad_orca),
        "claude_projects_dir": str(claude_dir),
        "codex_sessions_dir": str(codex_dir),
    })
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    monkeypatch.setattr(usage, "_now", lambda tz: FIXED_NOW.astimezone(tz))

    r = TestClient(api.app).get("/api/usage/local")
    assert r.status_code == 200
    body = r.json()
    assert body["today"]["by_provider"]["claude"]["total_tokens"] == 125
    assert body["today"]["by_provider"]["codex"]["total_tokens"] == 0
    assert body["today"]["by_provider"]["codex"]["cache_hit_pct"] is None
    assert len(body["warnings"]) >= 3  # orca 损坏 + claude 损坏截断行 + claude 读失败

    for text in (r.text, caplog.text):
        for forbidden in ("SecretBadPath", "locked.jsonl", "ok.jsonl", "PermissionError",
                          "JSONDecodeError", "Traceback", str(tmp_path)):
            assert forbidden not in text


# ---- 3. 数据：时区切日、mtime 快跳、匿名记录不碰撞 ----

def test_timezone_day_bucketing_differs_between_paris_and_new_york(tmp_path):
    # 2026-12-31T01:30:00Z -> Paris (UTC+1) 是 2026-12-31；New York (UTC-5) 是 2026-12-30
    claude_dir = tmp_path / "claude"
    _write_jsonl(claude_dir / "s.jsonl", [{
        "type": "assistant",
        "timestamp": "2026-12-31T01:30:00Z",
        "message": {
            "id": "m_tz",
            "usage": {"input_tokens": 500, "output_tokens": 100,
                      "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0},
        },
    }], mtime=FIXED_NOW_TS - 10)

    paris_cfg = _make_cfg(tmp_path, usage_sources={"claude_projects_dir": str(claude_dir)}, tz="Europe/Paris")
    ny_cfg = _make_cfg(tmp_path, usage_sources={"claude_projects_dir": str(claude_dir)}, tz="America/New_York")

    now_utc = datetime(2026, 12, 31, 12, 0, 0, tzinfo=timezone.utc)
    p_res = usage.summary(paris_cfg, days=7, now=now_utc)
    n_res = usage.summary(ny_cfg, days=7, now=now_utc)

    p_by_day = {d["day"]: d["total_tokens"] for d in p_res["daily"]}
    n_by_day = {d["day"]: d["total_tokens"] for d in n_res["daily"]}
    assert p_by_day["2026-12-31"] == 600 and p_by_day["2026-12-30"] == 0
    assert n_by_day["2026-12-30"] == 600 and n_by_day["2026-12-31"] == 0


def test_mtime_skips_old_files_before_window_minus_one_day(tmp_path):
    claude_dir = tmp_path / "claude"
    # days=7, today=2026-12-31 -> start_day=2026-12-25 -> cutoff = 2026-12-24 00:00 Paris
    cutoff = datetime(2026, 12, 24, 0, 0, 0, tzinfo=PARIS).timestamp()

    # mtime 早于 cutoff -> 应跳过（即使内容写了今天的 timestamp 也不读）
    _write_jsonl(claude_dir / "old.jsonl", [{
        "type": "assistant",
        "timestamp": "2026-12-31T10:00:00Z",
        "message": {"id": "m_skipped", "usage": {"input_tokens": 9999, "output_tokens": 1}},
    }], mtime=cutoff - 60)

    # mtime 刚好在 cutoff 之后 -> 应读取
    _write_jsonl(claude_dir / "fresh.jsonl", [{
        "type": "assistant",
        "timestamp": "2026-12-31T10:00:00Z",
        "message": {"id": "m_kept", "usage": {"input_tokens": 200, "output_tokens": 50}},
    }], mtime=cutoff + 60)

    cfg = _make_cfg(tmp_path, usage_sources={"claude_projects_dir": str(claude_dir)})
    res = usage.summary(cfg, days=7, now=FIXED_NOW)
    assert res["today"]["total_tokens"] == 250


def test_anonymous_records_without_id_do_not_collide(tmp_path):
    claude_dir = tmp_path / "claude"
    _write_jsonl(claude_dir / "anon.jsonl", [
        {"type": "assistant", "timestamp": "2026-12-31T10:00:00Z",
         "message": {"usage": {"input_tokens": 100, "output_tokens": 10}}},
        {"type": "assistant", "timestamp": "2026-12-31T10:01:00Z",
         "message": {"usage": {"input_tokens": 200, "output_tokens": 20}}},
    ], mtime=FIXED_NOW_TS - 10)
    cfg = _make_cfg(tmp_path, usage_sources={"claude_projects_dir": str(claude_dir)})
    res = usage.summary(cfg, days=7, now=FIXED_NOW)
    assert res["today"]["total_tokens"] == 330


# ---- 4. 数字：stale 精确边界、NaN/bool/负数免疫、Codex 缺 total_tokens 回退 ----

def test_quota_stale_exact_boundaries_and_clamping(tmp_path):
    orca_file = tmp_path / "orca.json"
    orca_file.write_text(json.dumps({
        "series": {
            # 边界 1: reset_sec == now -> stale True
            "local|claude|a|session": {"points": [[FIXED_NOW_TS - 10, -5, FIXED_NOW_TS]]},
            # 边界 2: now - recorded_sec == 3600 且 reset_sec > now -> stale False
            "local|claude|a|weekly": {"points": [[FIXED_NOW_TS - 3600, 40, FIXED_NOW_TS + 1]]},
            # 边界 3: now - recorded_sec == 3601 -> stale True
            "local|codex|a|session": {"points": [[FIXED_NOW_TS - 3601, 40, FIXED_NOW_TS + 100]]},
            # 边界 4: reset_sec 为 None 且未超过 3600 -> stale False
            "local|codex|a|weekly": {"points": [[FIXED_NOW_TS - 3600, 100.4, None]]},
        }
    }), encoding="utf-8")

    cfg = _make_cfg(tmp_path, usage_sources={"orca_readings_file": str(orca_file)})
    res = usage.summary(cfg, days=7, now=FIXED_NOW)
    qmap = {q["id"]: q for q in res["quotas"]}

    assert qmap["claude"]["five_hour"]["stale"] is True
    assert qmap["claude"]["five_hour"]["used_pct"] == 0
    assert qmap["claude"]["five_hour"]["remaining_pct"] == 100

    assert qmap["claude"]["weekly"]["stale"] is False
    assert qmap["codex"]["five_hour"]["stale"] is True
    assert qmap["codex"]["weekly"]["stale"] is False
    assert qmap["codex"]["weekly"]["used_pct"] == 100
    assert qmap["codex"]["weekly"]["remaining_pct"] == 0


def test_numeric_sanitization_rejects_nan_bool_and_negative_values(tmp_path):
    codex_dir = tmp_path / "codex"
    # 包含 NaN 的 JSON 行应被当作坏行跳过；含 bool/负数/缺 total_tokens 的行应安全处理不 500
    _write_jsonl(codex_dir / "weird.jsonl", [
        '{"type":"token_usage_record","timestamp":"2026-12-31T10:00:00Z","payload":{"response_id":"r_nan","usage":{"input_tokens":NaN,"output_tokens":10}}}',
        {
            "type": "token_usage_record",
            "timestamp": "2026-12-31T10:01:00Z",
            "payload": {
                "response_id": "r_fallback",
                "usage": {
                    "input_tokens": 400,
                    "cached_input_tokens": -50,  # 负数归 0
                    "cache_write_input_tokens": True,  # bool 归 0
                    "output_tokens": 100,
                    "reasoning_output_tokens": "bad",  # 字符串归 0
                    # 缺少 total_tokens -> 回退为 input + output = 500
                },
            },
        },
    ], mtime=FIXED_NOW_TS - 10)

    cfg = _make_cfg(tmp_path, usage_sources={"codex_sessions_dir": str(codex_dir)})
    res = usage.summary(cfg, days=7, now=FIXED_NOW)
    cx = res["today"]["by_provider"]["codex"]
    assert cx["input_tokens"] == 400
    assert cx["output_tokens"] == 100
    assert cx["cache_read_tokens"] == 0
    assert cx["cache_write_tokens"] == 0
    assert cx["reasoning_output_tokens"] == 0
    assert cx["total_tokens"] == 500
    assert cx["cache_hit_pct"] == 0.0
    # 结果可严格 JSON 序列化（allow_nan=False）
    serialized = json.dumps(res, allow_nan=False)
    assert math.isfinite(cx["cache_hit_pct"]) and serialized


def test_orca_nan_and_invalid_timezone_degrade_safely(tmp_path):
    orca_file = tmp_path / "orca_nan.json"
    orca_file.write_text('{"series": {"local|claude|acct_x|session": {"points": [[1700000000, NaN, null]]}}}',
                         encoding="utf-8")
    cfg = _make_cfg(tmp_path, usage_sources={"orca_readings_file": str(orca_file)}, tz="Invalid/ZoneName")
    res = usage.summary(cfg, days=7, now=FIXED_NOW)
    assert res["enabled"] is True
    assert res["timezone"] == "Europe/Paris"
    assert len(res["warnings"]) == 2
    assert "Invalid/ZoneName" not in json.dumps(res, ensure_ascii=False)
    assert "acct_x" not in json.dumps(res, ensure_ascii=False)


# ---- 5. Orca 预聚合快路径、overall_total、scan_as_of、子串预筛与脱敏 ----

def _sample_orca_claude_usage(path: Path) -> Path:
    data = {
        "version": 1,
        "scanState": {
            "lastScanCompletedAt": "2026-12-31T16:40:00Z",  # Paris 17:40:00+01:00
        },
        "dailyAggregates": [
            # 历史窗口外（2026-10-15）-> 只计入 overall_total，不进 14 天 daily / range_total
            {
                "day": "2026-10-15",
                "projectKey": "secret_proj_alpha_key",
                "projectLabel": "SecretProjectAlpha",
                "repoId": "repo_secret_001",
                "worktreeId": "wt_secret_001",
                "inputTokens": 1000,
                "outputTokens": 200,
                "cacheReadTokens": 3000,
                "cacheWriteTokens": 1000,
                "cacheWrite1hTokens": 600,  # 子集，绝不能重复累加
                "turnCount": 12,
            },
            # 今天（2026-12-31）两个项目同一天 -> 必须合并累加
            {
                "day": "2026-12-31",
                "projectKey": "secret_proj_beta_key",
                "projectLabel": "SecretProjectBeta",
                "repoId": "repo_secret_002",
                "worktreeId": "wt_secret_002",
                "inputTokens": 100,
                "outputTokens": 50,
                "cacheReadTokens": 700,
                "cacheWriteTokens": 200,
                "cacheWrite1hTokens": 150,  # 子集，绝不能重复累加
                "turnCount": 3,
            },
            {
                "day": "2026-12-31",
                "projectKey": "secret_proj_gamma_key",
                "projectLabel": "SecretProjectGamma",
                "repoId": "repo_secret_003",
                "worktreeId": "wt_secret_003",
                "inputTokens": 50,
                "outputTokens": 30,
                "cacheReadTokens": 150,
                "cacheWriteTokens": 100,
                "cacheWrite1hTokens": 80,
                "turnCount": 2,
            },
            # 全 0 的更早记录 -> 不计入 active_days / since_day
            {
                "day": "2026-09-01",
                "projectKey": "secret_proj_zero",
                "projectLabel": "SecretProjectZero",
                "inputTokens": 0,
                "outputTokens": 0,
                "cacheReadTokens": 0,
                "cacheWriteTokens": 0,
                "cacheWrite1hTokens": 0,
                "turnCount": 0,
            },
        ],
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return path


def _sample_orca_codex_usage(path: Path) -> Path:
    # 2026-12-31T16:55:00Z -> 比 Claude 更新（Paris 17:55:00+01:00）
    ts_ms = int(datetime(2026, 12, 31, 16, 55, 0, tzinfo=timezone.utc).timestamp() * 1000)
    data = {
        "version": 1,
        "scanState": {
            "lastScanCompletedAt": ts_ms,
        },
        "dailyAggregates": [
            # 历史窗口外（2026-11-20），totalTokens 正常 >= inp + out
            {
                "day": "2026-11-20",
                "projectKey": "codex_secret_proj_1",
                "projectLabel": "CodexSecretOne",
                "repoId": "codex_repo_secret_1",
                "worktreeId": "codex_wt_secret_1",
                "inputTokens": 2000,  # 已含 cachedInputTokens，不可重复加
                "cachedInputTokens": 1500,
                "cacheWriteTokens": 100,
                "outputTokens": 400,
                "reasoningOutputTokens": 120,  # 子集，不可重复加进 output
                "totalTokens": 2400,
                "eventCount": 5,
            },
            # 今天（2026-12-31）两条记录：第一条 totalTokens 缺省回退 inp+out；第二条 totalTokens < inp+out 回退 inp+out
            {
                "day": "2026-12-31",
                "projectKey": "codex_secret_proj_2",
                "projectLabel": "CodexSecretTwo",
                "inputTokens": 1000,
                "cachedInputTokens": 800,
                "cacheWriteTokens": 40,
                "outputTokens": 200,
                "reasoningOutputTokens": 60,
                "eventCount": 2,
            },
            {
                "day": "2026-12-31",
                "projectKey": "codex_secret_proj_3",
                "projectLabel": "CodexSecretThree",
                "inputTokens": 500,
                "cachedInputTokens": 700,  # 异常大于 inputTokens -> 钳位到 500
                "cacheWriteTokens": 10,
                "outputTokens": 100,
                "reasoningOutputTokens": 30,
                "totalTokens": 400,  # 小于 inp+out=600 -> 回退到 600
                "eventCount": 1,
            },
        ],
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return path


def test_disabled_when_all_five_usage_sources_empty(tmp_path, monkeypatch):
    cfg = _make_cfg(tmp_path, usage_sources={
        "orca_readings_file": "",
        "orca_claude_usage_file": "   ",
        "orca_codex_usage_file": None,
        "claude_projects_dir": "",
        "codex_sessions_dir": None,
    })
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    r = TestClient(api.app).get("/api/usage/local")
    assert r.status_code == 200
    assert r.json() == {"enabled": False}


def test_orca_usage_fast_path_accuracy_overall_total_and_privacy(tmp_path, monkeypatch, caplog):
    orca_readings = _sample_orca(tmp_path / "orca-usage-readings.json")
    orca_claude = _sample_orca_claude_usage(tmp_path / "SecretOrcaDir" / "orca-claude-usage.json")
    orca_codex = _sample_orca_codex_usage(tmp_path / "SecretOrcaDir" / "orca-codex-usage.json")

    # 同时配置原始 JSONL 目录，但快路径优先，绝不能调用原始目录扫描！
    raw_claude_dir = _sample_claude(tmp_path / "raw_claude")
    raw_codex_dir = _sample_codex(tmp_path / "raw_codex")

    def _forbid_scan(*_a, **_kw):
        raise AssertionError("配置了预聚合快路径后不应扫描原始 JSONL 目录")

    monkeypatch.setattr(usage, "_scan_claude", _forbid_scan)
    monkeypatch.setattr(usage, "_scan_codex", _forbid_scan)

    cfg = _make_cfg(tmp_path, usage_sources={
        "orca_readings_file": str(orca_readings),
        "orca_claude_usage_file": str(orca_claude),
        "orca_codex_usage_file": str(orca_codex),
        "claude_projects_dir": str(raw_claude_dir),
        "codex_sessions_dir": str(raw_codex_dir),
    })
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    monkeypatch.setattr(usage, "_now", lambda tz: FIXED_NOW.astimezone(tz))

    r = TestClient(api.app).get("/api/usage/local?days=14")
    assert r.status_code == 200
    body = r.json()
    assert body["enabled"] is True
    assert body["warnings"] == []
    assert body["scan_as_of"] == datetime(2026, 12, 31, 17, 55, 0, tzinfo=PARIS).isoformat()

    # 今天（2026-12-31）：
    # Claude:
    #   row1: raw_in=100, c_read=700, c_write=200 (不加 cacheWrite1h=150), out=50 -> in=1000, tot=1050
    #   row2: raw_in=50, c_read=150, c_write=100 (不加 cacheWrite1h=80), out=30 -> in=300, tot=330
    #   合计: in=1300, out=80, c_read=850, c_write=300, tot=1380, hit=850/1300=65.4
    # Codex:
    #   row1: in=1000, cached=800, c_write=40, out=200, reasoning=60, tot=1200
    #   row2: in=500, cached=min(700,500)=500, c_write=10, out=100, reasoning=30, tot=600
    #   合计: in=1500, out=300, c_read=1300, c_write=50, reasoning=90, tot=1800, hit=1300/1500=86.7
    today = body["today"]
    assert today["by_provider"]["claude"] == {
        "total_tokens": 1380,
        "input_tokens": 1300,
        "output_tokens": 80,
        "cache_read_tokens": 850,
        "cache_write_tokens": 300,
        "cache_hit_pct": 65.4,
    }
    assert today["by_provider"]["codex"] == {
        "total_tokens": 1800,
        "input_tokens": 1500,
        "output_tokens": 300,
        "cache_read_tokens": 1300,
        "cache_write_tokens": 50,
        "reasoning_output_tokens": 90,
        "cache_hit_pct": 86.7,
    }
    assert today["total_tokens"] == 3180
    assert today["input_tokens"] == 2800
    assert today["output_tokens"] == 380
    assert today["cache_read_tokens"] == 2150
    assert today["cache_write_tokens"] == 350
    assert today["cache_hit_pct"] == 76.8

    # 窗口内（14 天）只有今天有数据，2026-10-15 和 2026-11-20 绝不混进 daily / range_total
    assert len(body["daily"]) == 14
    assert sum(d["total_tokens"] for d in body["daily"]) == 3180
    assert body["range_total"]["total_tokens"] == 3180

    # overall_total 汇总全部历史天（2026-10-15 + 2026-11-20 + 2026-12-31，不含全 0 的 2026-09-01）
    # Claude overall:
    #   2026-10-15: in=1000+3000+1000=5000, out=200, c_read=3000, c_write=1000, tot=5200
    #   2026-12-31: in=1300, out=80, c_read=850, c_write=300, tot=1380
    #   合计: in=6300, out=280, c_read=3850, c_write=1300, tot=6580, hit=3850/6300=61.1
    # Codex overall:
    #   2026-11-20: in=2000, out=400, c_read=1500, c_write=100, reasoning=120, tot=2400
    #   2026-12-31: in=1500, out=300, c_read=1300, c_write=50, reasoning=90, tot=1800
    #   合计: in=3500, out=700, c_read=2800, c_write=150, reasoning=210, tot=4200, hit=2800/3500=80.0
    # 总计: in=9800, out=980, c_read=6650, c_write=1450, tot=10780, hit=6650/9800=67.9
    ov = body["overall_total"]
    assert ov["complete"] is True
    for days in (7, 14, 30):
        assert usage.summary(cfg, days=days, now=FIXED_NOW)["overall_total"] == ov
    assert ov["since_day"] == "2026-10-15"
    assert ov["active_days"] == 3
    assert ov["total_tokens"] == 10780
    assert ov["input_tokens"] == 9800
    assert ov["output_tokens"] == 980
    assert ov["cache_read_tokens"] == 6650
    assert ov["cache_write_tokens"] == 1450
    assert ov["cache_hit_pct"] == 67.9
    assert ov["by_provider"]["claude"] == {
        "total_tokens": 6580,
        "input_tokens": 6300,
        "output_tokens": 280,
        "cache_read_tokens": 3850,
        "cache_write_tokens": 1300,
        "cache_hit_pct": 61.1,
    }
    assert ov["by_provider"]["codex"] == {
        "total_tokens": 4200,
        "input_tokens": 3500,
        "output_tokens": 700,
        "cache_read_tokens": 2800,
        "cache_write_tokens": 150,
        "reasoning_output_tokens": 210,
        "cache_hit_pct": 80.0,
    }

    # 严格脱敏：projectKey / projectLabel / repoId / worktreeId / 路径 / 账号 / 邮箱绝不泄漏
    for text in (r.text, caplog.text):
        for secret in (
            "secret_proj_alpha_key", "SecretProjectAlpha", "repo_secret_001", "wt_secret_001",
            "secret_proj_beta_key", "SecretProjectBeta", "codex_secret_proj_1", "CodexSecretOne",
            "codex_repo_secret_1", "codex_wt_secret_1", "SecretOrcaDir", str(tmp_path),
            "acct_fake_c1", "new.user@example.invalid",
        ):
            assert secret not in text


def test_orca_usage_fast_path_missing_corrupt_and_invalid_rows_degrade_safely(tmp_path, monkeypatch, caplog):
    # Claude 预聚合文件缺失，且配了 fallback 目录也不应回退扫 23GB 目录
    missing_claude = tmp_path / "PrivatePathA" / "missing-claude.json"
    raw_claude_dir = _sample_claude(tmp_path / "raw_claude")
    monkeypatch.setattr(usage, "_scan_claude", lambda *_a, **_kw: (_ for _ in ()).throw(AssertionError("不应回退扫目录")))

    # Codex 预聚合文件含合法行 + 非法 day + 非字典行
    codex_file = tmp_path / "PrivatePathB" / "orca-codex-usage.json"
    codex_file.parent.mkdir(parents=True)
    codex_file.write_text(json.dumps({
        "scanState": {"lastScanCompletedAt": "not-a-timestamp"},
        "dailyAggregates": [
            "not-a-dict",
            {"day": "2026-02-30", "projectKey": "LeakBadDate", "inputTokens": 999, "outputTokens": 1},
            {"day": "2026-12-1", "projectLabel": "LeakShortDate", "inputTokens": 999, "outputTokens": 1},
            {"day": "2026-12-31T10:00:00Z", "inputTokens": 999, "outputTokens": 1},
            {"day": "2026-12-31", "projectKey": "LeakGoodRow", "inputTokens": 300, "outputTokens": 50,
             "cachedInputTokens": 100, "cacheWriteTokens": 0, "reasoningOutputTokens": 10, "totalTokens": 350},
        ],
    }), encoding="utf-8")

    cfg = _make_cfg(tmp_path, usage_sources={
        "orca_claude_usage_file": str(missing_claude),
        "claude_projects_dir": str(raw_claude_dir),
        "orca_codex_usage_file": str(codex_file),
    })
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    monkeypatch.setattr(usage, "_now", lambda tz: FIXED_NOW.astimezone(tz))

    r = TestClient(api.app).get("/api/usage/local")
    assert r.status_code == 200
    body = r.json()
    assert body["scan_as_of"] is None
    assert body["today"]["by_provider"]["claude"]["total_tokens"] == 0
    assert body["today"]["by_provider"]["codex"]["total_tokens"] == 350
    assert body["overall_total"]["since_day"] == "2026-12-31"
    assert body["overall_total"]["active_days"] == 1
    assert len(body["warnings"]) == 2  # Claude 缺失 + Codex 非法行跳过

    for text in (r.text, caplog.text):
        for secret in ("PrivatePathA", "PrivatePathB", "LeakBadDate", "LeakShortDate", "LeakGoodRow",
                       "missing-claude.json", "2026-02-30", str(tmp_path)):
            assert secret not in text


def test_orca_usage_fast_path_corrupt_json_and_empty_overall_total(tmp_path, caplog):
    bad_claude = tmp_path / "SecretCorrupt" / "claude.json"
    bad_claude.parent.mkdir(parents=True)
    bad_claude.write_text('{"dailyAggregates": [{"day": "2026-12-31", "inputTokens": NaN}]}', encoding="utf-8")

    empty_codex = tmp_path / "SecretCorrupt" / "codex.json"
    empty_codex.write_text(json.dumps({"dailyAggregates": []}), encoding="utf-8")

    cfg = _make_cfg(tmp_path, usage_sources={
        "orca_claude_usage_file": str(bad_claude),
        "orca_codex_usage_file": str(empty_codex),
    })
    res = usage.summary(cfg, days=7, now=FIXED_NOW)
    assert res["enabled"] is True
    assert res["scan_as_of"] is None
    assert res["overall_total"]["since_day"] is None
    assert res["overall_total"]["active_days"] == 0
    assert res["overall_total"]["total_tokens"] == 0
    assert res["overall_total"]["cache_hit_pct"] is None
    assert len(res["warnings"]) == 1
    serialized = json.dumps(res, ensure_ascii=False, allow_nan=False)
    assert "SecretCorrupt" not in serialized and "SecretCorrupt" not in caplog.text


def test_fallback_jsonl_overall_total_and_substring_prefilter(tmp_path, monkeypatch):
    claude_dir = _sample_claude(tmp_path / "claude")
    codex_dir = _sample_codex(tmp_path / "codex")

    # 额外在 Claude 和 Codex 里塞大量不含目标子串的噪声 JSON 行，验证不会调用 _strict_json_loads
    noise_claude = [{"type": "user", "timestamp": "2026-12-31T10:00:00Z", "text": f"noise_{i}"} for i in range(10)]
    noise_codex = [{"type": "event_msg", "timestamp": "2026-12-31T10:00:00Z", "payload": {"i": i}} for i in range(10)]
    _write_jsonl(claude_dir / "proj-a" / "noise.jsonl", noise_claude, mtime=FIXED_NOW_TS - 10)
    _write_jsonl(codex_dir / "2026" / "12" / "31" / "noise.jsonl", noise_codex, mtime=FIXED_NOW_TS - 10)

    calls = []
    orig_loads = usage._strict_json_loads

    def spy_loads(text: str):
        calls.append(text)
        return orig_loads(text)

    monkeypatch.setattr(usage, "_strict_json_loads", spy_loads)

    cfg = _make_cfg(tmp_path, usage_sources={
        "claude_projects_dir": str(claude_dir),
        "codex_sessions_dir": str(codex_dir),
    })
    res = usage.summary(cfg, days=14, now=FIXED_NOW)

    # 噪声行绝不触发 _strict_json_loads
    assert all('"usage"' in c or '"token_usage_record"' in c for c in calls)
    assert len(calls) == 9  # _sample_claude 有 4 条带 "usage"，_sample_codex 有 5 条带 "token_usage_record"

    # 原始 JSONL 回退路径：scan_as_of 为 null，但 overall_total 包含扫描到的窗口外 2026-12-01（100000）
    assert res["scan_as_of"] is None
    assert res["range_total"]["total_tokens"] == 2900 + 690
    ov = res["overall_total"]
    assert ov["since_day"] == "2026-12-01"
    assert ov["active_days"] == 3
    assert ov["total_tokens"] == 100000 + 2900 + 690
    assert ov["by_provider"]["claude"]["total_tokens"] == 100000 + 1050 + 340
    assert ov["by_provider"]["codex"]["total_tokens"] == 1850 + 350


@pytest.mark.parametrize("days", [7, 14, 30])
def test_scan_window(tmp_path, days):
    cfg = _make_cfg(tmp_path, {"claude_projects_dir": str(_sample_claude(tmp_path / "logs"))})
    ov = usage.summary(cfg, days=days, now=FIXED_NOW)["overall_total"]
    assert ov["complete"] is False
    assert ov["scope_days"] == days


@pytest.mark.parametrize("stamp,count", [
    ("9999-12-31T23:59:59Z", 5),
    ("2026-12-31T10:00:00Z", 10**400),
    ("2026-12-31T10:00:00Z", 10**20),
])
def test_bad_row_preserves_other_provider(tmp_path, monkeypatch, stamp, count):
    root = tmp_path / "private_logs"
    _write_jsonl(root / "bad.jsonl", [{"type": "assistant", "timestamp": stamp,
        "message": {"id": "bad", "usage": {"input_tokens": count}}}], FIXED_NOW_TS)
    cfg = _make_cfg(tmp_path, {"claude_projects_dir": str(root),
                               "codex_sessions_dir": str(_sample_codex(tmp_path / "other"))})
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    monkeypatch.setattr(usage, "_now", lambda tz: FIXED_NOW)
    r = TestClient(api.app, raise_server_exceptions=False).get("/api/usage/local")
    assert r.status_code == 200
    assert r.json()["range_total"]["total_tokens"] == 1850 + 350
    assert r.json()["warnings"] and "private_logs" not in r.text


def test_empty_log_directory(tmp_path, monkeypatch):
    root = tmp_path / "private_logs"
    root.mkdir()
    cfg = _make_cfg(tmp_path, {"claude_projects_dir": str(root)})
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    r = TestClient(api.app).get("/api/usage/local")
    assert r.status_code == 200
    assert "Claude 本地日志目录暂无记录" in r.json()["warnings"]
    assert "private_logs" not in r.text
