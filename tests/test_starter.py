import json
import os
import subprocess
import sys
import time as clock
from contextlib import closing
from datetime import date, datetime, time, timedelta
from pathlib import Path
from threading import Event
from unittest.mock import Mock

import pytest
import time_machine
from fastapi.testclient import TestClient

from tools import starter
from workbench import config, french, french_daily, french_life, log, progress, radar, review, route, schedule, testmode
from workbench.gym import body, plan, rules, store

KICK = french_life._kick  # conftest 会把它换成不起后台，这里要测真的


@pytest.mark.parametrize("today", [date(2027, 1, 3), date(2028, 2, 29), date.today()])
def test_demo(tmp_path, today):
    root = tmp_path / "演示 空间"
    starter.demo(root, today)
    cfg = config.load_config(root / "data/config.json")
    cfg.db_path = root / cfg.db_path
    assert len(schedule.schedule_data(cfg)[0]["days"]) == 7
    assert schedule.gym_days(cfg, today)[0][0] == today
    courses = review.load_courses(cfg.courses_dir)
    assert len(review.load_weights(cfg.courses_dir)) == 3
    assert len(courses) == 3 and all(c.exam > today for c in courses)
    assert route.status(cfg, [], today)["core_total"] == 5
    assert french._exprs(cfg)[0]["zh"]
    with closing(store.connect(cfg.db_path)) as db:
        assert plan.volume(db, today)["chest"] >= 9
        assert len(store.sessions_between(db, today-timedelta(days=7), today)) == 3
    with closing(radar.connect(radar.path_for(cfg))) as db:
        feed = radar.get_domains(db, radar.load_domain_sources(root / "data"))
        assert sum(len(d["items"]) for d in feed["domains"]) == 5
    cfg.schedule_json.write_bytes(b"edited")
    starter.demo(root, today)
    assert cfg.schedule_json.read_bytes() == b"edited"


def test_personal(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("WORKBENCH_DOCUMENTS", str(tmp_path))
    monkeypatch.setenv("WORKBENCH_ZONE", "China Standard Time")
    answers = iter([".demo", str(tmp_path), ""])
    monkeypatch.setattr("builtins.input", lambda _: next(answers))
    starter.personal()
    path = tmp_path / "data/config.json"
    cfg = config.load_config(path)
    assert cfg.manage_schedule is True and cfg.vault_dir == tmp_path / "我的工作台"
    if starter.os.name == "nt":
        assert cfg.timezone == "Asia/Shanghai"
    assert schedule.schedule_data(cfg)[0]["days"] == {}
    assert len(review.load_courses(cfg.courses_dir)) == 1
    assert route.status(cfg, [])["core_total"] == 5
    path.write_bytes(b"edited")
    starter.personal()
    assert path.read_bytes() == b"edited"


@pytest.mark.parametrize("typed", ["{}", "  {}  ", "'{}'", " '{}' ", "' {} '", '"{}"', ' " {} " '])
def test_personal_path_quotes_and_spaces(tmp_path, monkeypatch, typed):
    monkeypatch.chdir(tmp_path)
    vault = tmp_path / "l'été 的 资料'"  # 路径里本来就有的撇号要留着
    answers = iter([typed.format(vault)])  # 只答一次，不认就在这里报错，不会一直重问
    monkeypatch.setattr("builtins.input", lambda _: next(answers))
    starter.personal()
    assert config.load_config(tmp_path / "data/config.json").vault_dir == vault
    assert sorted(p.name for p in tmp_path.iterdir()) == ["data", vault.name]


@pytest.mark.parametrize("flag", [None, False, "true", 1, True])
def test_new_day(tmp_path, monkeypatch, flag):
    from workbench import api
    monkeypatch.chdir(tmp_path)
    raw = starter.library(tmp_path, date.today(), False)
    if flag is not None:
        raw["manage_schedule"] = flag
    cfg = config.from_raw(raw)
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    monkeypatch.setattr(api, "_bg", lambda fn: None)
    op = dict(op="add", day=str(date.today()), title="看云", start="09:00", end="10:00")
    source = schedule.week_view(cfg, date.today())["days"][0]["source"]
    assert source == ("managed" if flag is True else None)
    if flag is True:
        assert api.api_schedule_edit(op)["rows"][0][2] == "看云"
        assert schedule.schedule_data(cfg)[0]["days"][op["day"]]["rows"][0][2] == "看云"
        with pytest.raises(api.HTTPException) as bad:
            api.api_schedule_edit(dict(op, day="20270101"))
        assert bad.value.status_code == 400
        later = str(date.today() + timedelta(days=1))
        assert api.api_schedule_edit(dict(op, op="move", to_day=later, to_start="11:00",
                                          to_end="12:00"))["rows"][0][2] == "看云"
    else:
        with pytest.raises(api.HTTPException) as error:
            api.api_schedule_edit(op)
        assert error.value.status_code == 400 and "日程里没有" in error.value.detail
    cfg.schedule_json.unlink()
    assert schedule.week_view(cfg, date.today())["days"][0]["source"] is None
    with pytest.raises(api.HTTPException) as missing:
        api.api_schedule_edit(op)
    assert missing.value.status_code == 503 and not cfg.schedule_json.exists()


@pytest.mark.parametrize("day", [date(2026, 12, 28), date(2026, 12, 31), date(2027, 1, 1), date(2027, 1, 3)])
@pytest.mark.parametrize("hour", [7, 12, 23])
def test_month_of_activity(tmp_path, day, hour):
    root = tmp_path / "demo"
    starter.demo(root, day, time(hour))
    cfg = config.load_config(root / "data/config.json")
    cfg.db_path = root / cfg.db_path
    monday = day - timedelta(days=day.weekday())
    with closing(body.connect(cfg.db_path)) as db:
        summary = body.summary(db, cfg, day)
        assert summary["goal"]["start_day"] == str(day - timedelta(days=29))
        assert len(summary["weights"]) == 30
        assert summary["weights"][0]["kg"] > summary["weights"][-1]["kg"]
        assert all(r["value"] is not None for r in summary["rings"].values())
        for i in range(30):
            d = day - timedelta(days=i)
            assert body.water_ml(db, d) > 0
            values = body.seven_days(db, d)[-1]
            assert values["steps"] > 0 and values["active_kcal"] > 0 and values["sleep_min"] >= 400
        assert summary["week"][-1]["steps"] == {7: 600, 12: 3600, 23: 10000}[hour]
        assert summary["rings"]["water"]["value"] == {7: 500, 12: 1500, 23: 2500}[hour]
        assert summary["rings"]["training"]["value"] == int(hour >= 18)
        weeks = progress.gym_weeks(db, day, weeks=7)
        assert all(2 <= w["n"] <= 3 for w in weeks[:-1])
        history = store.done_between(db, monday - timedelta(weeks=8), day, day)
        assert len(store.sessions_between(db, day - timedelta(days=7), day)) == 3
        assert all(int(b[1][1]) == int(a[1][1]) % 5 + 1 for a, b in zip(history, history[1:]))
        loads = {}
        for d, kind, deload in history:
            assert deload == plan.is_deload(db, d)
            sid, = store.done_on(db, d, day)
            sets = store.session_sets(db, sid[0])
            items = {it["id"]: it for g in rules.load_split()["days"][int(kind[1]) - 1]["groups"] for it in g}
            assert {x.exercise_id for x in sets} == set(items)
            for name, it in items.items():
                did = [x for x in sets if x.exercise_id == name]
                assert len(did) == (it["sets"] + 1) // 2 if deload else len(did) == it["sets"]
                assert all(it["reps"][0] <= x.reps <= it["reps"][1] for x in did if it.get("reps"))
                if deload:
                    assert did[0].weight == loads[name][-1][0]
                else:
                    loads.setdefault(name, []).append((did[0].weight, did[0].reps))
        assert {monday - timedelta(weeks=2)} == {d - timedelta(days=d.weekday()) for d, _, deload in history if deload}
        known = rules.load_exercises()
        assert len(loads) == len({it["id"] for x in rules.load_split()["days"] for g in x["groups"] for it in g})
        for name, seen in loads.items():
            assert all(b > a for a, b in zip(seen, seen[1:])), (name, seen)
            assert known[name].equipment == "bodyweight" or seen[-1][0] > seen[0][0] > 0
        planned = {str(d): "d" + str(rules.pick_day(title, None)["n"])
                   for d, title in schedule.gym_days(cfg, monday)}
        assert len(set(planned.values())) == len(planned) == 3 and planned[str(day)] == "d3"
        week = plan.next_session(cfg, db, day)["week"]["days"]
        assert {x["day"]: x["kind"] for x in week if x["kind"]} == planned
        assert week[day.weekday()]["state"] == ("done" if hour >= 18 else "planned")

    with closing(log.connect(log.path_for(cfg))) as db:
        assert log.open_questions(db, "云图入门")[0]["title"]
        done = {(x["day"], x["start"], x["title"]) for x in log.between(db, monday, day) if x["kind"] == "done"}
    days = schedule.week_view(cfg, monday)["days"]
    past = [(d["date"], start, title) for d in days for start, end, title, _ in d["rows"]
            if d["date"] < str(day) or d["date"] == str(day) and end <= f"{hour:02}:00"]
    assert done <= set(past) and len(done) == max(0, len(past) - 1)
    assert not any("健身" in title for _, _, title in set(past) - done)
    assert route.status(cfg, [], day)["core_done"] == 2
    expressions = french._exprs(cfg)
    assert len(expressions) == 6
    assert sorted((day - date.fromisoformat(c["date"])).days for c in expressions) == list(range(1, 7))
    cards = french_daily.today(cfg, day)["cards"]
    assert len(cards) == 6 and sum(not c["new"] for c in cards) == 5


DAYS = [date(2027, 1, 4) + timedelta(days=i) for i in range(7)] + [date(2026, 12, 31), date(2027, 1, 1)]


@pytest.mark.parametrize("day", DAYS)
@pytest.mark.parametrize("hour", [7, 21])
def test_gym_page_looks_trained(tmp_path, monkeypatch, day, hour):
    from workbench import api
    root = tmp_path / "demo"
    starter.demo(root, day, time(hour))
    monkeypatch.chdir(root)
    with time_machine.travel(datetime.combine(day, time(hour)).astimezone(), tick=False):
        web = TestClient(api.app, base_url="http://127.0.0.1")
        def get(path):
            reply = web.get(path)
            assert reply.status_code == 200, reply.text
            return reply.json()
        cards = [get("/api/gym/next"), *(get(f"/api/gym/next?kind=d{n}") for n in range(1, 6))]
        volume = get("/api/gym/volume")
    if hour == 7:
        assert cards[0]["day"] == str(day) and cards[0]["kind"] == "d3"
    assert all(card["pairs"] for card in cards[1:])
    for card in cards:
        assert card["deload"] is False
        for move in [pair[k] for pair in card["pairs"] for k in "ab" if pair[k]]:
            assert move["weight"] is not None and move["last"], move
            assert "第一次" not in move["reason"] and "减量" not in move["reason"]
    assert set(volume) == set(rules.MUSCLES) and all(volume.values()), volume


def test_demo_ignores_personal_plan(tmp_path, monkeypatch):
    """演示服务读的是演示目录，仓库里的个人计划不能混进来。"""
    starter.write(tmp_path / "data/gym-split.json", {"days": []})
    monkeypatch.chdir(tmp_path)
    day = date(2027, 1, 4)
    starter.demo(tmp_path / ".demo/x", day, time(7))
    starter.demo(tmp_path / ".demo/x", day, time(21))
    with closing(store.connect(tmp_path / ".demo/x/data/workbench.db")) as db:
        assert len({s.exercise_id for s in store.session_sets(db, store.done_on(db, day, day)[0][0])}) == 5


def test_later_reopen_only_marks_untouched_elapsed_rows(tmp_path):
    day = date(2027, 1, 4)
    root = tmp_path / "demo"
    starter.demo(root, day, time(7))
    cfg = config.load_config(root / "data/config.json")
    cfg.db_path = root / cfg.db_path
    pending = root / "data/demo-pending.json"
    original = pending.read_bytes()
    pending.write_bytes(b"[1]")
    starter.demo(root, day, time(12))
    assert pending.read_bytes() == b"[1]"
    pending.write_bytes(original)
    starter.demo(root, day, time(12))
    with closing(log.connect(log.path_for(cfg))) as db:
        assert [x["start"] for x in log.between(db, day, day) if x["kind"] == "done"] == ["09:00"]
        log.undo_done(db, day, "云图入门", "09:00")
    data = json.loads(cfg.schedule_json.read_text(encoding="utf-8"))
    data["days"][str(day)]["rows"][2][2] = "自己改过的标题"
    cfg.schedule_json.write_text(json.dumps(data), encoding="utf-8")
    starter.demo(root, day, time(23))
    starter.demo(root, day, time(23))
    with closing(log.connect(log.path_for(cfg))) as db:
        assert sorted(x["start"] for x in log.between(db, day, day) if x["kind"] == "done") == ["17:00", "20:00"]
    with closing(store.connect(cfg.db_path)) as db:
        (sid, kind), = store.done_on(db, day, day)
        assert kind == "d3"
        items = [it for g in rules.load_split()["days"][2]["groups"] for it in g]
        assert len(store.session_sets(db, sid)) == sum(it["sets"] for it in items)


def test_reopen_keeps_user_workout(tmp_path):
    day = date(2027, 1, 3)
    root = tmp_path / "demo"
    starter.demo(root, day, time(7))
    with closing(store.connect(root / "data/workbench.db")) as db:
        store.log_session(db, day, "d2", False, [store.SetLog("db_curl", 1, 10, 10, False)])
        starter.demo(root, day, time(23))
        assert not store.done_on(db, day, day)
        assert [kind for _, kind in store.sessions_on(db, day)] == ["d2"]


DAY = date(2027, 1, 4)


def usable(root):
    """能进演示：标记、配置、三样历史都在，配置指向当天目录，没有剩下的半成品。"""
    cfg = config.load_config(root / "data/config.json")
    assert (root / ".workbench-test").is_file() and cfg.vault_dir == root / "演示库" and cfg.schedule_json.is_file()
    with closing(store.connect(root / "data/workbench.db")) as db:
        days = [d for d, _, _ in store.done_between(db, DAY - timedelta(days=60), DAY, DAY)]
        assert len(days) == len(set(days)) == 24
        assert body.summary(db, cfg, DAY)["weights"]
    assert not list(root.parent.glob(".building-*"))
    assert not [p for p in root.rglob("*") if p.is_file() and b".building-" in p.read_bytes()]


@pytest.mark.parametrize("left", ["empty", "half", "no config"])
def test_unfinished_day_is_moved_aside(tmp_path, left):
    root = tmp_path / ".demo" / str(DAY)
    (root / "data").mkdir(parents=True)
    if left == "empty":
        (root / "data").rmdir()
    if left == "half":
        (root / "data/config.json").write_text("{}", encoding="utf-8")
    if left == "no config":
        (root / ".workbench-test").touch()
    before = sorted(p.name for p in root.rglob("*"))
    starter.demo(root, DAY, time(7))
    usable(root)
    old, = root.parent.glob("旧-*")
    assert sorted(p.name for p in old.rglob("*")) == before


def test_demo_recovers_after_error(tmp_path, monkeypatch):
    root = tmp_path / ".demo" / str(DAY)
    with monkeypatch.context() as broken:
        broken.setattr(starter, "body_history", lambda *_: 1 / 0)
        with pytest.raises(ZeroDivisionError):
            starter.demo(root, DAY, time(7))
    assert not root.exists()
    starter.demo(root, DAY, time(7))
    usable(root)


WINDOW = """
import sys, time, datetime, pathlib
sys.path[:0] = ["src", "."]
from tools import starter
root, name, pause = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3] == "pause"
build = starter.body_history
def slow(*args):
    pathlib.Path(name + ".building").touch()
    while pause and not pathlib.Path(name + ".go").exists():
        time.sleep(.05)
    build(*args)
starter.body_history = slow
pathlib.Path(name + ".started").touch()
starter.demo(root, datetime.date(2027, 1, 4), datetime.time(7))
"""


def window(root, name, pause=""):
    return subprocess.Popen([sys.executable, "-c", WINDOW, str(root), str(name), pause], stderr=subprocess.PIPE,
                            cwd=Path(__file__).parents[1])


def wait_for(path, child):
    end = clock.monotonic() + 30
    while not path.exists():
        assert child.poll() is None and clock.monotonic() < end, child.stderr.read() if child.poll() is not None else path
        clock.sleep(.05)


@pytest.mark.parametrize("killed", [False, True])
def test_two_windows(tmp_path, killed):
    """第一个窗口停在半路：第二个等它，不动它的半成品；它被关掉，第二个接手重建。"""
    root = tmp_path / ".demo" / str(DAY)
    with window(root, tmp_path / "a", "pause") as first:
        try:
            wait_for(tmp_path / "a.building", first)
            half = [p for p in root.parent.glob(".building-*") if p.is_dir()]
            assert len(half) == 1 and not root.exists()
            files = sorted(half[0].rglob("*"))
            with window(root, tmp_path / "b") as second:
                try:
                    wait_for(tmp_path / "b.started", second)
                    clock.sleep(1)
                    assert second.poll() is None and not (tmp_path / "b.building").exists()
                    assert sorted(half[0].rglob("*")) == files
                    if killed:
                        first.kill()
                    else:
                        (tmp_path / "a.go").touch()
                    assert second.wait(30) == 0, second.stderr.read()
                    assert killed or first.wait(30) == 0, first.stderr.read()
                finally:
                    second.kill()
        finally:
            first.kill()
    assert (tmp_path / "b.building").exists() is killed
    usable(root)


def link_dir(link, target):
    if os.name == "nt":
        import _winapi
        _winapi.CreateJunction(str(target), str(link))
    else:
        link.symlink_to(target, target_is_directory=True)


@pytest.mark.parametrize("name", [".demo", str(DAY), ".building-old"])
def test_links_are_left_alone(tmp_path, name):
    outside = tmp_path / "外面"
    outside.mkdir()
    (outside / "自己的文件.txt").write_text("别动", encoding="utf-8")
    home = tmp_path / ".demo"
    if name != ".demo":
        home.mkdir()
    link = home if name == ".demo" else home / name
    link_dir(link, outside)
    if name == ".building-old":
        starter.demo(home / str(DAY), DAY, time(7))
        assert (home / str(DAY) / ".workbench-test").is_file()
    else:
        with pytest.raises(SystemExit, match="链接"):
            starter.demo(home / str(DAY), DAY, time(7))
    assert link.exists() and [p.name for p in outside.iterdir()] == ["自己的文件.txt"]


@pytest.mark.parametrize("key,where,starts", [
    ("", "", False), ("process", "", True), ("dotenv", "", True), ("registry", "", True),
    ("process", "test", False), ("process", "demo", False), ("registry", "demo", False),
])
def test_french_says_generating_only_when_it_can(tmp_path, monkeypatch, key, where, starts):
    """「正在生成今日新句」只在真起了后台时亮；key 放在哪都认，和 generate_daily 同一条路。"""
    root = tmp_path / "demo"
    starter.demo(root, DAY, time(7))
    monkeypatch.chdir(root)
    for name in ("ANTHROPIC_API_KEY", "WORKBENCH_DEMO", "WORKBENCH_TEST_DIR"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(config, "ENV_FILE", root / "data/.env")
    if os.name == "nt":
        import winreg
        monkeypatch.setattr(winreg, "OpenKey", lambda *_: closing(Mock()))
        monkeypatch.setattr(winreg, "QueryValueEx", Mock(
            return_value=("made-up", 1)) if key == "registry" else Mock(side_effect=FileNotFoundError))
    elif key == "registry":
        pytest.skip("只有 Windows 有注册表")
    if key == "process":
        monkeypatch.setenv("ANTHROPIC_API_KEY", "made-up")
    if key == "dotenv":
        (root / "data/.env").write_text("ANTHROPIC_API_KEY=made-up\n", encoding="utf-8")
    if where == "test":
        monkeypatch.setattr(testmode, "_root", str(root))
    if where == "demo":
        monkeypatch.setenv("WORKBENCH_DEMO", "1")
        monkeypatch.setenv("WORKBENCH_TEST_DIR", str(root))
    monkeypatch.setattr(french_life, "_kick", KICK)
    monkeypatch.setattr(french_life, "_gen_tried", {})
    client = Mock()
    client.return_value.beta.messages.create.return_value.content = []
    monkeypatch.setattr(french_life.chat.anthropic, "Anthropic", client)
    done = Event()
    generate = french_life.generate_daily
    def background(*args):
        done.wait(10)
        generate(*args)
        done.finished.set()
    done.finished = Event()
    monkeypatch.setattr(french_life, "generate_daily", background)
    cfg = config.load_config(root / "data/config.json")
    first, again = (french_life.overview(cfg, DAY) for _ in range(2))
    done.set()
    assert first["generating"] is again["generating"] is starts
    assert first["reactions"] and first["scenarios"]  # 没有 AI 也有内置的题
    if starts:
        assert done.finished.wait(10)
        client.assert_called_once_with(api_key="made-up")
    else:
        assert not french_life._gen_tried and not client.called
