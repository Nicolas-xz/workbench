"""前沿雷达聚焦领域：radar_active_domains、trending 跨榜、X 名额放宽到 3、历史保留 7 领域、queue domains_only、自定义名。"""
import json
import logging
from datetime import timedelta
from pathlib import Path

import pytest
from test_radar import _gh_item, _x_item
from test_radar_domains import (
    DAY,
    NOW,
    REASON,
    TEXT,
    Search,
    all_accounts,
    client,
    domains,
    feed,
    fetch,
    found,
    ids,
    repo,
    setup,
    xid,
)
from test_radar_x_rsshub import FakeRSSHub, _install, _offline  # noqa: F401

from workbench import config, health, radar


def _entry(item, score=80):
    return {**item, "score": score, "group": None, "estimated": False}


def _seed_board(db, board, day, items):
    radar.save_board_snapshot(db, board, day, items, started_at=f"{day}T08:00:00+01:00")


# ---- 1. 配置与 active_domains ----

def test_radar_active_domains_registered_in_config_and_health(caplog):
    raw = json.loads((Path(__file__).resolve().parents[1] / "config.example.json").read_text(encoding="utf-8"))
    assert "radar_active_domains" in raw and raw["radar_active_domains"] is None
    assert [i for i in health.check_config(raw=raw) if i["kind"] == "unknown"] == []

    raw["radar_active_domains"] = ["workbench", "ui_design", "creator", "trending"]
    config._warned.clear()
    with caplog.at_level(logging.WARNING, logger="workbench.config"):
        cfg = config.from_raw(dict(raw))
    assert "不认识的键" not in caplog.text
    assert cfg.radar_active_domains == ["workbench", "ui_design", "creator", "trending"]


def test_active_domains_default_custom_names_and_invalid_ids_sanitized(tmp_path):
    setup(tmp_path)
    assert radar.active_domains(tmp_path) == radar.DOMAINS
    assert radar.active_domains([]) == radar.DOMAINS

    secret = "C:/secret/private_handle_123"
    setup(
        tmp_path,
        radar_active_domains=["workbench", secret, "ui_design", "creator", "trending", "workbench"],
        radar_domains={
            "workbench": {"github": ["topic:agent"], "name": "AI 工程与智能体"},
            "ui_design": {"github": ["topic:ui"], "name": "UI 与前端"},
            "creator": {"github": ["topic:video"], "name": "自媒体与剪辑"},
            "trending": {"from_boards": True},
        },
    )
    assert radar.active_domains(tmp_path) == (
        ("workbench", "AI 工程与智能体"),
        ("ui_design", "UI 与前端"),
        ("creator", "自媒体与剪辑"),
        ("trending", "全网热门风向"),
    )
    sources = radar.load_domain_sources(tmp_path)
    assert list(sources) == ["workbench", "ui_design", "creator", "trending"]
    assert sources["trending"]["from_boards"] is True
    assert radar.has_sources(sources["trending"]) is True
    assert sources["workbench"]["name"] == "AI 工程与智能体"
    # 非法 id 必须记脱敏说明，不能把原始值漏出去
    assert sources["workbench"]["problem"] and "radar_active_domains" in sources["workbench"]["problem"]
    assert secret not in sources["workbench"]["problem"]


def test_active_domains_non_list_does_not_500(tmp_path, monkeypatch):
    setup(tmp_path, radar_active_domains="workbench")
    c = client(tmp_path, monkeypatch)
    r = c.get("/api/radar/domains")
    assert r.status_code == 200
    body = r.json()
    assert [d["id"] for d in body["domains"]] == [d for d, _ in radar.DOMAINS]
    assert "radar_active_domains" in (body["domains"][0]["note"] or "")


# ---- 2. 4 领域聚焦：接口、健康检查与只抓活跃领域 ----

def test_four_active_domains_api_health_and_fetch_only_active(tmp_path, monkeypatch):
    setup(
        tmp_path,
        radar_active_domains=["workbench", "ui_design", "creator", "trending"],
        radar_domains={
            "workbench": {"github": ["topic:wb"], "name": "AI 工程与智能体"},
            "ui_design": {"github": ["topic:ui"], "name": "UI 与前端"},
            "creator": {"github": ["topic:cr"], "name": "自媒体与剪辑"},
            "trending": {"from_boards": True},
            "quant": {"github": ["topic:quant_inactive"]},
        },
        accounts=all_accounts(量化=["inactive_quant_acct"]),
    )
    fake = FakeRSSHub(feeds={"inactive_quant_acct": feed("inactive_quant_acct", (1, 9000, 1, TEXT))})
    _install(monkeypatch, fake)

    db = radar.connect(tmp_path / "radar.db")
    _seed_board(db, "github_daily", DAY, [_gh_item("hot/non-ai", total=8000, value=1500, ai_related=False)])
    db.close()

    search = Search(
        wb=found(repo("wb/a", 50000)),
        ui=found(repo("ui/a", 50000)),
        cr=found(repo("cr/a", 50000)),
        quant_inactive=found(repo("q/should_not_run", 50000)),
    )
    assert fetch(tmp_path, search) == 0
    # 未激活领域 quant 的 GitHub 查询和 X 账号都不应被请求
    assert not any("quant_inactive" in q for q in search.queries)
    assert not any("inactive_quant_acct" in u for u in fake.urls)

    c = client(tmp_path, monkeypatch)
    by_id, body = domains(c)
    assert [(d["id"], d["name"]) for d in body["domains"]] == [
        ("workbench", "AI 工程与智能体"),
        ("ui_design", "UI 与前端"),
        ("creator", "自媒体与剪辑"),
        ("trending", "全网热门风向"),
    ]
    assert ids(by_id["trending"]) == ["gh:hot/non-ai"]

    dom_health = c.get("/api/health").json()["radar"]["domains"]
    assert dom_health == {"status": "ok", "detail": "4 个领域均在 36 小时内更新"}


# ---- 3. trending 跨榜抓取、破圈非 AI、去重与保底 ----

def test_trending_pulls_all_three_boards_including_non_ai_and_dedups(tmp_path, monkeypatch):
    setup(
        tmp_path,
        radar_active_domains=["workbench", "trending"],
        radar_domains={
            "workbench": {"github": ["topic:wb"]},
            "trending": {"from_boards": True},
        },
    )
    db = radar.connect(tmp_path / "radar.db")
    yesterday = (NOW - timedelta(days=1)).date().isoformat()
    # 昨天已在其他领域上过页的条目：今天 trending 必须排除
    radar.save_domain_day(
        db, "ai_product", yesterday,
        [_entry(_gh_item("old/shown", total=60000, value=5000, ai_related=False))],
        started_at=f"{yesterday}T08:00:00+01:00",
    )
    # 三个总榜：含非 AI 热门、含与 workbench 重合的 wb/overlap、含昨日已推荐的 old/shown、含 github_daily/weekly 重复项
    _seed_board(db, "github_daily", DAY, [
        _gh_item("breakout/non-ai-daily", total=12000, value=1800, ai_related=False),
        _gh_item("wb/overlap", total=50000, value=4000, ai_related=True),
        _gh_item("old/shown", total=60000, value=5000, ai_related=False),
        _gh_item("dup/both", total=20000, value=400, ai_related=False),
    ])
    _seed_board(db, "github_weekly", DAY, [
        _gh_item("breakout/non-ai-weekly", total=30000, value=6000, ai_related=False),
        _gh_item("dup/both", total=20000, value=3500, ai_related=False),
    ])
    _seed_board(db, "x_hot", DAY, [
        _x_item("101", "一条全网爆火的非 AI 破圈讨论长帖内容", likes=8000,
                posted_at=(NOW - timedelta(hours=2)).isoformat(), ai_related=False),
    ])
    db.close()

    search = Search(wb=found(repo("wb/overlap", 50000), repo("wb/only", 45000)))
    assert fetch(tmp_path, search) == 0

    c = client(tmp_path, monkeypatch)
    by_id, _ = domains(c)
    # workbench 保留自己的 wb/overlap，不被 trending 抢走
    assert "gh:wb/overlap" in ids(by_id["workbench"])

    tr_cands = ids(domains(c, "/api/radar/domains/candidates")[0]["trending"])
    assert "gh:breakout/non-ai-daily" in tr_cands
    assert "gh:breakout/non-ai-weekly" in tr_cands
    assert "gh:dup/both" in tr_cands
    assert "x:101" in tr_cands
    assert "gh:wb/overlap" not in tr_cands
    assert "gh:old/shown" not in tr_cands

    # 可以对 trending 正常提交 picks（不是 404）
    r = c.post(
        "/api/radar/domains/trending/picks",
        json={"picks": [{"id": "gh:breakout/non-ai-weekly", "pick_reason": REASON},
                        {"id": "x:101", "pick_reason": REASON}]},
    )
    assert r.status_code == 200
    assert ids(domains(c)[0]["trending"]) == ["gh:breakout/non-ai-weekly", "x:101"]


def test_trending_guarantees_github_and_x_slots_and_caps_candidates_at_15(tmp_path, monkeypatch):
    setup(
        tmp_path,
        radar_active_domains=["trending"],
        radar_domains={"trending": {"from_boards": True}},
    )
    db = radar.connect(tmp_path / "radar.db")
    _seed_board(db, "github_weekly", DAY, [
        _gh_item(f"ghorg/r{i}", total=200000 - i * 1000, value=15000 - i * 100, ai_related=False)
        for i in range(18)
    ])
    _seed_board(db, "x_hot", DAY, [
        _x_item(str(200 + i), f"第 {i} 条热度不错的 X 帖子内容足够长", likes=600 - i * 20,
                handle=f"@user{i}", posted_at=(NOW - timedelta(hours=3)).isoformat(), ai_related=False)
        for i in range(6)
    ])
    db.close()

    assert fetch(tmp_path) == 0
    c = client(tmp_path, monkeypatch)
    cands = domains(c, "/api/radar/domains/candidates")[0]["trending"]["items"]
    assert len(cands) == radar.DOMAIN_CANDIDATES == 15
    assert sum(it["source"] == "x" for it in cands) >= radar.SOURCE_PLACES
    assert sum(it["source"] == "github" for it in cands) >= radar.SOURCE_PLACES


def test_trending_with_empty_boards_fails_cleanly(tmp_path, monkeypatch):
    setup(
        tmp_path,
        radar_active_domains=["trending"],
        radar_domains={"trending": {"from_boards": True}},
    )
    assert fetch(tmp_path) == 1
    c = client(tmp_path, monkeypatch)
    tr = domains(c)[0]["trending"]
    assert tr["items"] == [] and "抓取失败" in (tr["note"] or "")


# ---- 4. X 名额放宽到 3 条 ----

def test_x_quota_allows_three_and_rejects_four(tmp_path, monkeypatch):
    setup(
        tmp_path,
        radar_active_domains=["workbench"],
        radar_domains={"workbench": {"github": ["topic:wb"]}},
        accounts=all_accounts(工作台=["a1", "a2", "a3", "a4"]),
    )
    _install(monkeypatch, FakeRSSHub(feeds={f"a{n}": feed(f"a{n}", (n, 9000 - n, 2, TEXT)) for n in (1, 2, 3, 4)}))
    assert fetch(tmp_path, Search(wb=found(repo("wb/r0", 80000)))) == 0
    c = client(tmp_path, monkeypatch)

    # 规则自动展示也允许 3 条 X
    wb = domains(c)[0]["workbench"]
    assert [it["id"] for it in wb["items"] if it["source"] == "x"] == [xid(1), xid(2), xid(3)]

    # 挑 3 条 X 允许（200）
    ok = c.post(
        "/api/radar/domains/workbench/picks",
        json={"picks": [{"id": xid(n), "pick_reason": REASON} for n in (1, 2, 3)]},
    )
    assert ok.status_code == 200, ok.text
    assert [(it["id"], it["rank"]) for it in domains(c)[0]["workbench"]["items"]] == [
        (xid(1), 1), (xid(2), 2), (xid(3), 3),
    ]

    # 挑 4 条 X 仍 422
    bad = c.post(
        "/api/radar/domains/workbench/picks",
        json={"picks": [{"id": xid(n), "pick_reason": REASON} for n in (1, 2, 3, 4)]},
    )
    assert bad.status_code == 422 and "X 最多 3 条，这次给了 4 条" in bad.json()["detail"]


# ---- 5. 历史日期保留旧 7 领域 ----

def test_past_day_keeps_old_seven_domains_when_four_domains_active(tmp_path, monkeypatch):
    old_day = "2026-12-28"
    setup(
        tmp_path,
        radar_active_domains=["workbench", "ui_design", "creator", "trending"],
        radar_domains={
            "workbench": {"github": ["topic:wb"], "name": "AI 工程与智能体"},
            "ui_design": {"github": ["topic:ui"], "name": "UI 与前端"},
            "creator": {"github": ["topic:cr"], "name": "自媒体与剪辑"},
            "trending": {"from_boards": True},
        },
    )
    db = radar.connect(tmp_path / "radar.db")
    for idx, (dom, _) in enumerate(radar.DOMAINS):
        radar.save_domain_day(
            db, dom, old_day,
            [_entry(_gh_item(f"old/{dom}", total=50000 - idx * 100, value=3000))],
            started_at=f"{old_day}T08:00:00+01:00",
        )
    db.close()

    c = client(tmp_path, monkeypatch)
    # 翻看历史日期：必须完整返回那一天有 shown_rank 的全部 7 个旧领域，按 ALL_DOMAINS 顺序
    past = c.get(f"/api/radar/domains?day={old_day}")
    assert past.status_code == 200
    past_body = past.json()
    assert [d["id"] for d in past_body["domains"]] == [d for d, _ in radar.DOMAINS]
    assert all(len(d["items"]) == 1 for d in past_body["domains"])
    assert any(d["id"] == "quant" and d["items"][0]["id"] == "gh:old/quant" for d in past_body["domains"])
    assert any(d["id"] == "ai_product" and d["items"][0]["id"] == "gh:old/ai_product" for d in past_body["domains"])

    # 没有记录的历史日期：按当前活跃 4 领域返回空列表
    empty = c.get("/api/radar/domains?day=2025-01-01")
    assert empty.status_code == 200
    assert [d["id"] for d in empty.json()["domains"]] == ["workbench", "ui_design", "creator", "trending"]
    assert not any(d["items"] for d in empty.json()["domains"])


# ---- 6. GET /api/radar/queue?domains_only=true ----

def test_queue_domains_only_excludes_boards_and_inactive_domains(tmp_path, monkeypatch):
    setup(
        tmp_path,
        radar_active_domains=["workbench", "trending"],
        radar_domains={
            "workbench": {"github": ["topic:wb"]},
            "trending": {"from_boards": True},
        },
    )
    db = radar.connect(tmp_path / "radar.db")
    # 总榜条目（AI 相关）：1 条手动排队，1 条未排队
    _seed_board(db, "github_daily", DAY, [
        _gh_item("board/manual", total=10000, value=500, ai_related=True),
        _gh_item("board/unpicked", total=20000, value=900, ai_related=True),
    ])
    radar.update_state(db, "gh:board/manual", {"queued_for_deep_dive": True})

    # 活跃领域 workbench：已挑中 wb/picked，未挑中 wb/candidate
    radar.save_domain_day(
        db, "workbench", DAY,
        [_entry(_gh_item("wb/picked", total=50000, value=4000)),
         _entry(_gh_item("wb/candidate", total=40000, value=3000))],
        started_at=f"{DAY}T08:00:00+01:00",
    )
    radar.save_picks(db, "workbench", {"picks": [{"id": "gh:wb/picked", "pick_reason": REASON}]})

    # 非活跃领域 quant：即使曾经挑过，也不应进当前活跃队列
    radar.save_domain_day(
        db, "quant", DAY,
        [_entry(_gh_item("q/inactive", total=50000, value=4000))],
        started_at=f"{DAY}T08:00:00+01:00",
    )
    radar.save_picks(db, "quant", {"picks": [{"id": "gh:q/inactive", "pick_reason": REASON}]})
    db.close()

    c = client(tmp_path, monkeypatch)
    full = c.get("/api/radar/queue").json()
    assert [it["id"] for it in full["items"]] == ["gh:board/manual", "gh:wb/picked", "gh:board/unpicked"]

    only = c.get("/api/radar/queue?domains_only=true").json()
    assert [it["id"] for it in only["items"]] == ["gh:board/manual", "gh:wb/picked"]
    assert [it["id"] for it in only["needs_one_liner"]] == ["gh:wb/picked"]


FOCUS = ["workbench", "ui_design", "creator", "trending"]


def _focus(tmp_path, dates):
    setup(tmp_path, radar_active_domains=FOCUS, radar_domains={
        "workbench": {"github": ["topic:wb"]}, "ui_design": {"github": ["topic:ui"]},
        "creator": {"github": ["topic:cr"]}, "trending": {"from_boards": True},
    })
    db = radar.connect(tmp_path / "radar.db")
    for day, domains_on_day in dates.items():
        for domain in domains_on_day:
            radar.save_domain_day(db, domain, day, [_entry(_gh_item(f"old/{domain}-{day}", total=50000, value=3000))],
                                  started_at=f"{day}T08:00:00+01:00")
    db.close()


def test_focus_repair_repeat_pick(tmp_path, monkeypatch):
    _focus(tmp_path, {})
    db = radar.connect(tmp_path / "radar.db")
    _seed_board(db, "github_daily", DAY, [_gh_item("hot/repeat", total=12000, value=1800, ai_related=False)])
    db.close()
    assert fetch(tmp_path) == 0
    c = client(tmp_path, monkeypatch)
    key = "gh:hot/repeat"
    r = c.post("/api/radar/domains/trending/picks", json={"picks": [{"id": key, "pick_reason": REASON}]})
    assert r.status_code == 200, r.text
    assert fetch(tmp_path, Search(wb=found(repo("hot/repeat", 12000), repo("wb/other", 11000)))) == 0
    assert key not in ids(domains(c, "/api/radar/domains/candidates")[0]["workbench"])
    shown, _ = domains(c)
    assert ids(shown["workbench"]) == ["gh:wb/other"]
    assert ids(shown["trending"]) == [key]
    assert shown["trending"]["items"][0]["pick_reason"] == REASON
    db = radar.connect(tmp_path / "radar.db")
    rows = db.execute("SELECT item_id FROM domain_entries WHERE shown_rank IS NOT NULL").fetchall()
    db.close()
    assert len(rows) == len({r[0] for r in rows}) == sum(len(ids(d)) for d in shown.values())
    assert c.get("/api/radar/days").json()["days"][0]["total"] == len(rows)


def test_focus_repair_calendar(tmp_path, monkeypatch):
    _focus(tmp_path, {"2026-12-31": radar.DOMAIN_NAMES})
    c = client(tmp_path, monkeypatch)
    assert sum(len(ids(d)) for d in domains(c)[0].values()) == 3
    assert len(domains(c, "/api/radar/domains?day=2026-12-31")[0]) == 7
    days = c.get("/api/radar/days").json()
    assert days["days"][0] == {"day": "2026-12-31", "total": 7, "unread": 7}
    assert days["latest"] == "2026-12-31"
    db = radar.connect(tmp_path / "radar.db")
    assert radar.get_days(db)["days"] == days["days"]
    assert days["default_total"] == 3
    db.close()


def test_focus_repair_sparse(tmp_path, monkeypatch):
    _focus(tmp_path, {"2026-12-28": ["workbench", "creator"], "2026-12-29": ["quant"], "2026-12-30": ["pkm"]})
    c = client(tmp_path, monkeypatch)
    assert [r["day"] for r in c.get("/api/radar/days").json()["days"]] == ["2026-12-30", "2026-12-29", "2026-12-28"]
    empty, _ = domains(c, "/api/radar/domains?day=2026-12-27")
    assert list(empty) == FOCUS and not any(ids(d) for d in empty.values())
    past, _ = domains(c, "/api/radar/domains?day=2026-12-28")
    assert list(past) == ["creator", "workbench"]
    db = radar.connect(tmp_path / "radar.db")
    assert radar.get_days(db)["latest"] == "2026-12-28"
    db.close()
