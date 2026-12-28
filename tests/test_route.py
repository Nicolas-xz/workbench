import json
from contextlib import contextmanager
from datetime import date

import pytest

from workbench import code_course, lessons, route
from workbench.config import Config


def cfg(tmp_path):
    return Config(tmp_path / "s.json", tmp_path / "m.html", tmp_path, tmp_path / "w.db", "V",
                  map_progress_json=tmp_path / "4" / "进度.json")


@pytest.fixture
def world(tmp_path, monkeypatch):
    """编码课 py01 过了（第1级）、py60 没过（第6级）；AI 课 p1 还没写、p2 写好没学"""
    c = cfg(tmp_path)
    code = {"py01": {"status": "passed", "level": "第1级"}, "py60": {"status": "new", "level": "第6级"}}
    ai = {"p2": "上下文窗口"}
    mins = {}
    done = {}
    monkeypatch.setattr(code_course, "list_all", lambda cfg, exps: [{"id": k, "title": "课" + k, **v} for k, v in code.items()])

    def get(lid, cfg=None):
        if lid not in ai:
            raise lessons.NotReady(lid)
        return {"title": ai[lid], "min": mins.get(lid)}
    monkeypatch.setattr(lessons, "get", get)
    monkeypatch.setattr(lessons, "_done", lambda cfg: done)

    def write(text):
        p = route.path(c)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
    write.mins = mins
    return c, code, done, write


def checks(c, d):
    route.checks_path(c).write_text(d if isinstance(d, str) else json.dumps(d), encoding="utf-8")


NOTE = """# 学习路线
说明
## 第1周 ｜ 让模型跑起来 ｜ 2026-11-30
目标：本机和云端各跑通一次
- code:py01 print
- ai:p2
- wf:w1-read 读懂调本地模型那段（90）
## 第2周 ｜ 看懂 Transformer ｜ 2026-12-07
目标：看懂在算什么
- code:py60
- iv:w2-pitch 用法语讲 1 分钟（30）
"""
MON, SAT = date(2026, 11, 30), date(2026, 12, 5)


def test_weeks_parse_title_goal_minutes(world):
    c, _, _, write = world
    write(NOTE)
    out = route.status(c, [], MON)
    w1, w2 = out["weeks"]
    assert (w1["n"], w1["title"], w1["start"], w1["goal"]) == (1, "让模型跑起来", "2026-11-30", "本机和云端各跑通一次")
    assert [s["min"] for s in w1["steps"]] == [25, 90]
    assert w1["min_plan"] == 115 and w1["min_done"] == 0 and w1["by_kind"]["wf"] == [0, 90]
    assert w1["steps"][1]["note"] == "读懂调本地模型那段" and w1["steps"][1]["href"] == ""
    assert (w2["steps"][0]["note"], w2["steps"][0]["min"]) == ("用法语讲 1 分钟", 30)


def test_note_min_overrides_default(world):
    c, _, _, write = world
    write.mins["p2"] = 40
    write(NOTE)
    assert route.status(c, [], MON)["weeks"][0]["steps"][0]["min"] == 40


def test_next_is_first_ready_undone_and_sets_week(world):
    c, _, _, write = world
    write(NOTE)
    out = route.status(c, [], MON)
    assert out["next"]["id"] == "p2" and out["week"] == 1


def test_next_skips_unready_into_next_week(world):
    c, _, _, write = world
    write("## 第1周 ｜ 甲 ｜ 2026-11-30\n- ai:p1\n## 第2周 ｜ 乙 ｜ 2026-12-07\n- ai:p2\n")
    out = route.status(c, [], MON)
    assert out["next"]["id"] == "p2" and out["week"] == 2 and not out["stuck"] and out["missing"] == ["p1"]


def test_wf_done_comes_from_checks(world):
    c, _, _, write = world
    write(NOTE)
    checks(c, {"w1-read": "2026-11-30"})
    assert route.status(c, [], MON)["weeks"][0]["steps"][1]["done"] is True


DEEP = "[" * 200_000  # 嵌套太深，json 抛的是 RecursionError，不是 ValueError


@pytest.mark.parametrize("bad", ["{坏", pytest.param(DEEP, id="deep")])
def test_bad_checks_file_reads_as_empty_but_toggle_keeps_it(world, monkeypatch, bad):
    # 显示时坏文件当空；打勾时不能把它当空再整份覆盖，不然之前的勾全没了
    c, _, _, write = world
    write(NOTE)
    checks(c, bad)
    assert route.status(c, [], MON)["weeks"][0]["steps"][1]["done"] is False
    with pytest.raises(ValueError):
        route.toggle(c, "w1-read", MON)
    from fastapi.testclient import TestClient
    from workbench import api
    monkeypatch.setattr(api, "load_config", lambda: c)
    assert TestClient(api.app, raise_server_exceptions=False).post("/api/route/check/w1-read").status_code == 503
    assert route.checks_path(c).read_text(encoding="utf-8") == bad


def test_toggle_flips_and_rejects_unknown(world):
    c, _, _, write = world
    write(NOTE)
    assert route.toggle(c, "w2-pitch", MON) is True and route.toggle(c, "w2-pitch", MON) is False
    for bad in ("py01", "nope"):
        with pytest.raises(KeyError):
            route.toggle(c, bad, MON)


def test_steps_before_first_week_are_stray(world):
    c, _, _, write = world
    write("- code:py01\n## 第1周 ｜ 甲 ｜ 2026-11-30\n- ai:p2\n")
    out = route.status(c, [], MON)
    assert out["stray"] == ["py01"] and [s["id"] for s in out["steps"]] == ["p2"]


def test_week_header_accepts_ascii_bar(world):
    c, _, _, write = world
    write("## 第1周 | 甲 | 2026-11-30\n- ai:p2\n")
    assert route.status(c, [], MON)["weeks"][0]["title"] == "甲"


def test_today_weekday_fills_budget(world):
    c, _, _, write = world
    write("## 第1周 ｜ 甲 ｜ 2026-11-30\n- ai:p2\n- wf:a 甲（30）\n- wf:b 乙（30）\n- wf:c 丙（30）\n")
    out = route.status(c, [], MON)  # 工作日预算 60：25 + 30 = 55 < 60，再加 30 达标后停（不超 3 步）
    assert out["budget"] == 60 and [s["id"] for s in out["today"]] == ["p2", "a", "b"]


def test_today_weekend_budget_and_runs_out(world):
    c, _, done, write = world
    write("## 第1周 ｜ 甲 ｜ 2026-11-30\n- ai:p2\n- wf:a 甲（30）\n")
    out = route.status(c, [], SAT)
    assert out["budget"] == 90 and [s["id"] for s in out["today"]] == ["p2", "a"]
    done["p2"] = True
    checks(c, {"a": "2026-12-05"})
    out = route.status(c, [], SAT)
    assert out["today"] == [] and out["next"] is None


def test_video_step_extracts_youtube_timestamp_url(world):
    c, _, _, write = world
    write("## 第3周 ｜ RAG ｜ 2026-12-14\n- wf:v03 看《RAG》youtu.be/psLc-46GqY0 片段 23:28–29:25（30）\n")
    out = route.status(c, [], MON)
    assert out["weeks"][0]["steps"][0]["video_url"] == "https://youtu.be/psLc-46GqY0?t=1408"


def test_video_step_title_drops_link_and_keeps_clip_apart(world):
    c, _, _, write = world
    write("## 第5周 ｜ 评测 ｜ 2026-12-14\n- wf:v05 看《Eval》youtu.be/8fNP4N46RRo 片段 28:00–54:06：当评委的三种偏差（35）\n"
          "- wf:v06 看《LoRA》youtu.be/DhRoTONcyZE 全片：为什么两个小矩阵就够（15）\n- wf:v07 看《RAG》youtu.be/psLc-46GqY0 片段 1:00–2:00 切块\n"
          "- wf:v08 看《RAG》youtu.be/psLc-46GqY0 片段 3:00–4:10 切块 + 48:42–1:02:34 混合检索（30）\n- wf:v09 看《RAG》youtu.be/psLc-46GqY0 片段 1:00–2:00（30）\n")
    s = route.status(c, [], MON)["weeks"][0]["steps"]
    assert [(x["title"], x["clip"]) for x in s] == [("看《Eval》：当评委的三种偏差", "片段 28:00–54:06"),
                                                    ("看《LoRA》：为什么两个小矩阵就够", "全片"), ("看《RAG》：切块", "片段 1:00–2:00"),
                                                    ("看《RAG》：切块、混合检索", "片段 3:00–4:10 + 48:42–1:02:34"), ("看《RAG》", "片段 1:00–2:00")]
    assert not any("youtu" in x["title"] for x in s)


def test_code_ability_counts_whole_course_like_code_page(world, monkeypatch):
    """11-30：学习页、主页、#/code 三处同一份——整门编码课（不只路线里排到的课），级数照 #/code 的路线图（含还没出课的级）"""
    c, code, _, write = world
    code["py40"] = {"status": "passed", "level": "第4级"}  # 不在路线里，也要算
    monkeypatch.setattr(code_course, "levels", lambda cfg, exps: [
        {"n": 1, "n_passed": 1, "lessons": [code["py01"]]}, {"n": 4, "n_passed": 1, "lessons": [code["py40"]]},
        {"n": 6, "n_passed": 0, "lessons": [code["py60"]]}, {"n": 7, "n_passed": 0, "lessons": []}])
    write(NOTE)
    out = route.status(c, [{"done": True}, {"done": False}], MON)
    assert out["code"] == {"passed": 2, "total": 3, "labs": 1,
                           "levels": [{"n": 1, "passed": 1, "total": 1}, {"n": 4, "passed": 1, "total": 1},
                                      {"n": 6, "passed": 0, "total": 1}, {"n": 7, "passed": 0, "total": 0}]}
    assert out["feedback"]["passed"] == out["code"]["passed"]


def test_duplicate_id_counts_once(world):
    c, _, _, write = world
    write("## 第1周 ｜ 甲 ｜ 2026-11-30\n- ai:p2\n- ai:p2\n")
    out = route.status(c, [], MON)
    assert out["dup"] == ["p2"] and out["total"] == 1


def test_missing_file_has_full_empty_shape(world):
    out = route.status(world[0], [], MON)
    assert out["error"] and out["weeks"] == [] and out["today"] == [] and out["budget"] == 120
    assert out["code"] == {"passed": 0, "total": 0, "labs": 0, "levels": []} and out["next"] is None


def test_stray_id_still_counts_inside_week(world):
    c, _, _, write = world
    write("- ai:p2\n## 第1周 ｜ 甲 ｜ 2026-11-30\n- ai:p2\n")
    out = route.status(c, [], MON)
    assert out["stray"] == ["p2"] and out["dup"] == [] and [s["id"] for s in out["steps"]] == ["p2"]


def test_check_api_toggles_and_404(world, monkeypatch):
    from fastapi.testclient import TestClient
    from workbench import api
    c, _, _, write = world
    write(NOTE)
    monkeypatch.setattr(api, "load_config", lambda: c)
    t = TestClient(api.app)
    assert t.post("/api/route/check/w1-read").json() == {"id": "w1-read", "done": True}
    assert t.post("/api/route/check/w1-read").json() == {"id": "w1-read", "done": False}
    r = t.post("/api/route/check/py01")
    assert r.status_code == 404 and "路线里没有" in r.json()["detail"]


def test_no_week_header_is_error(world):
    c, _, _, write = world
    write("- code:py01\n- ai:p2\n")
    out = route.status(c, [], MON)
    assert "周头" in out["error"] and out["weeks"] == [] and out["next"] is None


# ---- 首页路线卡的反馈（用户 11-28 选了 B 版）----
def test_feedback_counts_steps_done_before_first_week(world):
    c, _, done, write = world
    write(NOTE)
    done["p2"] = True
    fb = route.status(c, [], date(2026, 11, 28))["feedback"]
    assert fb["ahead"] == 1          # p2 在第 1 周开始前就过了；编码课 py01 也过了，不算
    assert route.status(c, [], MON)["feedback"]["ahead"] == 0


def test_feedback_hard_lists_lessons_with_two_or_more_first_guess_wrongs(world, monkeypatch):
    c, _, _, write = world
    write(NOTE)
    monkeypatch.setattr(code_course, "_state", lambda cfg: {
        "py01": {"quiz": True, "wrong": [{"q": 1}, {"q": 2}]}, "py60": {"quiz": True, "wrong": [{"q": 1}]}})
    assert route.status(c, [], MON)["feedback"]["hard"] == [{"id": "py01", "title": "课py01", "wrong": 2}]


def test_feedback_peeked_counts_passed_lessons_with_a_looked_answer(world):
    c, _, _, write = world
    write(NOTE)
    fb = route.status(c, [{"lesson": "py01", "peeked": True}, {"lesson": "py60", "peeked": True}], MON)["feedback"]
    assert (fb["passed"], fb["peeked"]) == (1, 1)   # py60 没过关，不算


def test_project_step_links_to_its_lab_and_is_done_when_green(world):
    # 用户 11-29：项目步点得开。wf:pjNN-k 对应练习场里 pjNN-k-名字 那个实验；没出实验算待补，检查绿了算做完
    c, _, _, write = world
    write("## 第1周 ｜ 甲 ｜ 2026-11-30\n- wf:pj01-1 读懂老师那段（60）\n- wf:pj01-2 本机模型出口（120）\n- wf:w1-talk 录一段演示（30）\n")
    lab = {"id": "pj01-1-读懂AI老师怎么调Claude", "lesson": "pj01", "done": None, "redo": False}
    s1, s2, s3 = route.status(c, [lab], MON)["weeks"][0]["steps"]
    assert (s1["ready"], s1["done"], s1["href"], s1["title"], s1["min"]) == (True, False, "#/project?id=pj01-1", "读懂老师那段", 60)
    assert s2["ready"] is False and s3["ready"] is True and s3["href"] == ""
    assert route.status(c, [{**lab, "done": "2026-11-30"}], MON)["weeks"][0]["steps"][0]["done"] is True
    assert route.status(c, [{**lab, "done": "2026-11-30", "redo": True}], MON)["weeks"][0]["steps"][0]["done"] is False


# ---- 12-22：一周一站的短名、选学周、只算必学的进度 ----
@pytest.mark.parametrize("head", ["目标：会跑\n短名：起步", "短名: 起步\n\n目标: 会跑"])
def test_short_name_and_goal_in_any_order(world, head):
    c, _, _, write = world
    write(f"## 第1周 ｜ 甲 ｜ 2026-11-30\n{head}\n- ai:p1\n短名：太晚了\n## 第2周 ｜ 乙 ｜ 2026-12-07\n- ai:p2\n")
    a, b = route.status(c, [], MON)["weeks"]
    assert (a["short"], a["goal"]) == ("起步", "会跑")
    assert (b["short"], b["goal"]) == ("", "")  # 没写就是空；第一步后面的不认


def test_optional_weeks_stay_out_of_core_progress(world):
    c, _, _, write = world
    write("## 第1周 ｜ 甲 ｜ 2026-11-30\n- wf:x3 看（30）\n- iv:x4 说（30）\n## 第2周 ｜ 选学：乙 ｜ 2026-12-07\n- wf:x1 看（30）\n- ai:p2\n"
          "## 第3周 ｜ 不是选学 ｜ 2026-12-14\n- iv:x2 说（30）\n")
    checks(c, {"x1": "2026-12-08", "x3": "2026-12-01"})
    out = route.status(c, [], MON)
    assert [w["optional"] for w in out["weeks"]] == [False, True, False]
    assert (out["core_done"], out["core_total"]) == (1, 3)
    assert (out["done"], out["total"]) == (2, 5)  # 原来的两个数含义不变


def test_core_progress_is_there_even_without_a_route(world):
    c, _, _, write = world
    out = route.status(c, [], MON)
    assert (out["core_done"], out["core_total"]) == (0, 0)
    write("没有周头\n")
    assert route.status(c, [], MON)["core_total"] == 0


# ---- 12-27：不要编码课了，当天清单固定 ----
def ids(steps):
    return [s["id"] for s in steps]


def saved(c):
    return json.loads(route.today_path(c).read_text(encoding="utf-8"))


DAYS = """## 第1周 ｜ 甲 ｜ 2026-11-30
- code:py60
- ai:p2
- wf:a 甲（15）
- code:py01
- iv:b 乙（15）
- wf:c 丙（15）
- wf:d 丁（15）
"""


def test_code_steps_are_left_out_of_every_count(world):
    c, _, _, write = world
    write(NOTE)
    out = route.status(c, [], MON)
    w1, w2 = out["weeks"]
    assert ids(w1["steps"]) == ["p2", "w1-read"] and ids(w2["steps"]) == ["w2-pitch"] and ids(out["steps"]) == ["p2", "w1-read", "w2-pitch"]
    assert (w1["done"], w1["total"], w1["min_done"], w1["min_plan"]) == (0, 2, 0, 115)
    assert (out["done"], out["total"], out["core_done"], out["core_total"]) == (0, 3, 0, 3)
    assert w1["by_kind"]["code"] == [0, 0]  # 旧字段留着，页面还在读
    assert out["code"]["passed"] == 1 and out["feedback"]["passed"] == 1


def test_next_today_and_week_skip_code_steps(world):
    c, _, _, write = world
    write("## 第1周 ｜ 甲 ｜ 2026-11-30\n- code:py60\n## 第2周 ｜ 乙 ｜ 2026-12-07\n- code:py01\n- ai:p2\n- code:py60\n- wf:a 甲（30）\n")
    out = route.status(c, [], MON)
    assert (out["next"]["id"], out["week"], ids(out["today"])) == ("p2", 2, ["p2", "a"])


def test_week_with_only_code_is_not_a_week(world):
    c, _, _, write = world
    write("## 第1周 ｜ 甲 ｜ 2026-11-30\n- code:py60\n## 第2周 ｜ 乙 ｜ 2026-12-07\n- ai:p2\n## 第3周 ｜ 还没排 ｜ 2026-12-14\n")
    out = route.status(c, [], MON)
    assert [w["n"] for w in out["weeks"]] == [2, 3]  # 本来就没排步的周照旧在
    assert route.status(c, [], date(2026, 11, 29))["feedback"]["ahead"] == 0


def test_unwritten_code_lessons_do_not_make_the_route_stuck(world):
    c, _, done, write = world
    write("## 第1周 ｜ 甲 ｜ 2026-11-30\n- ai:p2\n- code:py99\n")
    done["p2"] = True
    out = route.status(c, [], MON)
    assert out["next"] is None and out["missing"] == [] and not out["stuck"] and out["done"] == out["total"] == 1


def test_route_with_nothing_but_code_says_so(world):
    c, _, _, write = world
    write("## 第1周 ｜ 甲 ｜ 2026-11-30\n- code:py60\n")
    out = route.status(c, [], MON)
    assert "编码课" in out["error"] and out["weeks"] == [] and out["today"] == [] and out["today_done"] is False


def test_today_stays_put_until_the_day_is_over(world):
    c, _, done, write = world
    write(DAYS)
    assert ids(route.open_day(c, [], MON)["today"]) == ["p2", "a", "b"]
    assert saved(c) == {"day": "2026-11-30", "ids": ["p2", "a", "b"]}
    done["p2"] = True
    out = route.open_day(c, [], MON)
    assert [(s["id"], s["done"]) for s in out["today"]] == [("p2", True), ("a", False), ("b", False)]
    assert out["next"]["id"] == "a" and out["today_done"] is False
    checks(c, {"a": "2026-11-30", "b": "2026-11-30"})
    out = route.open_day(c, [], MON)
    assert ids(out["today"]) == ["p2", "a", "b"] and out["today_done"] is True and out["next"]["id"] == "c"
    checks(c, {"a": "2026-11-30"})  # 取消打勾：还在清单里，今天又没做完
    out = route.open_day(c, [], MON)
    assert ids(out["today"]) == ["p2", "a", "b"] and out["today_done"] is False and out["next"]["id"] == "b"
    tue = route.open_day(c, [], date(2026, 12, 1))
    assert ids(tue["today"]) == ["b", "c", "d"] and saved(c)["day"] == "2026-12-01"


def test_last_day_of_the_route_can_be_finished_too(world):
    c, _, done, write = world
    write("## 第1周 ｜ 甲 ｜ 2026-11-30\n- ai:p2\n")
    route.open_day(c, [], MON)
    done["p2"] = True
    out = route.open_day(c, [], MON)
    assert out["next"] is None and out["today_done"] is True and ids(out["today"]) == ["p2"]
    out = route.open_day(c, [], date(2026, 12, 1))
    assert out["today"] == [] and out["today_done"] is False and saved(c)["day"] == "2026-11-30"  # 空清单不存


def test_step_added_in_front_today_does_not_pull_next_out_of_the_list(world):
    c, _, _, write = world
    write(DAYS)
    route.open_day(c, [], MON)
    write(DAYS.replace("- code:py60\n", "- wf:new 新加的（15）\n"))
    out = route.open_day(c, [], MON)
    assert ids(out["today"]) == ["p2", "a", "b"] and out["next"]["id"] == "p2"


def test_note_edits_show_up_in_todays_list(world):
    c, _, _, write = world
    write(DAYS)
    route.open_day(c, [], MON)
    write(DAYS.replace("wf:a 甲（15）", "wf:a 改过的（20）"))
    assert [(s["title"], s["min"]) for s in route.open_day(c, [], MON)["today"]][1] == ("改过的", 20)


def test_swapped_step_is_replaced_once_and_saved(world):
    c, _, _, write = world
    write(DAYS)
    route.open_day(c, [], MON)
    write(DAYS.replace("- wf:a 甲（15）\n", "- wf:x 换的（15）\n"))
    assert ids(route.open_day(c, [], MON)["today"]) == ["p2", "x", "b"]
    checks(c, {"x": "2026-11-30"})
    out = route.open_day(c, [], MON)  # 换进来的也固定：做完不再补
    assert ids(out["today"]) == ["p2", "x", "b"] and saved(c)["ids"] == ["p2", "b", "x"]  # 页面照路线排，文件里新补的在后面


def test_deleting_a_finished_step_adds_no_new_work(world):
    c, _, done, write = world
    write(DAYS)
    route.open_day(c, [], MON)
    done["p2"] = True
    checks(c, {"a": "2026-11-30", "b": "2026-11-30"})
    write(DAYS.replace("- wf:a 甲（15）\n", ""))
    out = route.open_day(c, [], MON)
    assert ids(out["today"]) == ["p2", "b"] and out["today_done"] is True


def test_lesson_note_unreadable_for_a_moment_keeps_its_place(world, monkeypatch):
    c, _, _, write = world
    write(DAYS)
    route.open_day(c, [], MON)
    real = lessons.get

    def locked(lid, cfg=None):
        raise OSError("占着")
    monkeypatch.setattr(lessons, "get", locked)
    assert ids(route.open_day(c, [], MON)["today"]) == ["a", "b"]
    monkeypatch.setattr(lessons, "get", real)
    assert ids(route.open_day(c, [], MON)["today"]) == ["p2", "a", "b"]


def test_hidden_step_still_counts_as_not_done(world, monkeypatch):
    """清单里的 p2 暂时读不到，别的都做完了：页面和 MCP 都不能说今天学完了"""
    from workbench import mcp_server
    c, _, done, write = world
    monkeypatch.setattr(mcp_server, "load_config", lambda: c)
    write(DAYS)
    assert ids(route.open_day(c, [])["today"]) == ["p2", "a", "b"]  # MCP 只认真的今天，这里不钉日期
    real = lessons.get

    def locked(lid, cfg=None):
        raise OSError("占着")
    monkeypatch.setattr(lessons, "get", locked)
    checks(c, {"a": "2026-11-30", "b": "2026-11-30"})
    for out in (route.open_day(c, []), route.status(c, []), mcp_server.learning_route()):
        assert [(s["id"], s["done"]) for s in out["today"]] == [("a", True), ("b", True)] and out["today_done"] is False
    monkeypatch.setattr(lessons, "get", real)
    for out in (route.open_day(c, []), mcp_server.learning_route()):
        assert [(s["id"], s["done"]) for s in out["today"]] == [("p2", False), ("a", True), ("b", True)] and out["today_done"] is False
    done["p2"] = True
    assert route.open_day(c, [])["today_done"] is True and mcp_server.learning_route()["today_done"] is True


@pytest.mark.parametrize("bad", ["", "{坏", "[]", '{"day": 3, "ids": []}', '{"day": "2026-11-30"}', '{"day": "2026-11-30", "ids": [1]}',
                                 '{"day": "2026-11-30", "ids": "p2"}', b"\xff\xfe\x00", pytest.param(DEEP, id="deep")])
def test_broken_today_file_is_set_aside_and_the_day_is_fixed_again(world, bad):
    c, _, done, write = world
    write(DAYS)
    p = route.today_path(c)
    raw = bad if isinstance(bad, bytes) else bad.encode()
    old = p.with_name(p.name + ".bad")
    old.write_bytes(b"older")
    p.write_bytes(raw)
    assert ids(route.status(c, [], MON)["today"]) == ["p2", "a", "b"] and p.read_bytes() == raw  # 只读的不碰它
    assert ids(route.open_day(c, [], MON)["today"]) == ["p2", "a", "b"]
    assert old.read_bytes() == raw and saved(c)["ids"] == ["p2", "a", "b"]  # 只留最近一份
    done["p2"] = True
    assert ids(route.open_day(c, [], MON)["today"]) == ["p2", "a", "b"]


@pytest.mark.parametrize("what", ["read", "rename"])
def test_today_file_in_use_is_left_alone(world, monkeypatch, what):
    c, _, _, write = world
    write(DAYS)
    p = route.today_path(c)
    p.write_text("{坏", encoding="utf-8")

    def busy(*a, **k):
        raise PermissionError("占着")
    if what == "read":
        real = type(p).read_text
        monkeypatch.setattr(type(p), "read_text", lambda self, *a, **k: busy() if self.name == p.name else real(self, *a, **k))
    else:
        monkeypatch.setattr(route.os, "replace", busy)
    assert ids(route.open_day(c, [], MON)["today"]) == ["p2", "a", "b"]
    assert p.read_bytes() == "{坏".encode() and not p.with_name(p.name + ".bad").exists()


@contextmanager
def ticks_lost(c, monkeypatch, how):
    """打勾记录写坏了，或者正被占着；出来时恢复原样。"""
    p = route.checks_path(c)
    good, real = p.read_bytes(), type(p).read_text

    def read(self, *a, **k):
        if self.name == p.name:
            raise PermissionError("占着")
        return real(self, *a, **k)
    with monkeypatch.context() as m:
        if how == "bad":
            p.write_text("{坏", encoding="utf-8")
        else:
            m.setattr(type(p), "read_text", read)
        yield
    p.write_bytes(good)


@pytest.mark.parametrize("how", ["bad", "busy"])
def test_list_made_without_ticks_is_shown_but_not_kept(world, monkeypatch, how):
    # 当天第一次打开时勾读不到，早做完的 a、b 看着没做；存下来就一整天都是错的
    c, _, _, write = world
    write(DAYS)
    checks(c, {"a": "2026-11-28", "b": "2026-11-29"})
    with ticks_lost(c, monkeypatch, how):
        assert ids(route.open_day(c, [], MON)["today"]) == ["p2", "a", "b"]
        assert not route.today_path(c).exists()
    assert ids(route.open_day(c, [], MON)["today"]) == ["p2", "c", "d"]
    assert saved(c)["ids"] == ["p2", "c", "d"]


@pytest.mark.parametrize("how", ["bad", "busy"])
def test_saved_list_is_not_rewritten_while_ticks_are_lost(world, monkeypatch, how):
    # a 今天做完后从路线里删掉：勾读不到时看着像没做就删了，会去补一步
    c, _, _, write = world
    write(DAYS)
    route.open_day(c, [], MON)
    checks(c, {"a": "2026-11-30"})
    write(DAYS.replace("- wf:a 甲（15）\n", ""))
    before = route.today_path(c).read_bytes()
    with ticks_lost(c, monkeypatch, how):
        assert ids(route.open_day(c, [], MON)["today"]) == ["p2", "b", "c"]
        assert route.today_path(c).read_bytes() == before
    assert ids(route.open_day(c, [], MON)["today"]) == ["p2", "b"]
    assert route.today_path(c).read_bytes() == before


def test_today_file_that_cannot_be_written_still_shows_a_list(world, monkeypatch):
    c, _, _, write = world
    write(DAYS)

    def full(*a):
        raise OSError("盘满了")
    monkeypatch.setattr(route, "_write_atomic", full)
    assert ids(route.open_day(c, [], MON)["today"]) == ["p2", "a", "b"]
    assert not route.today_path(c).exists()


def test_status_reads_the_saved_list_but_never_writes(world):
    c, _, done, write = world
    write(DAYS)
    assert ids(route.status(c, [], MON)["today"]) == ["p2", "a", "b"]
    assert not route.today_path(c).exists()
    route.open_day(c, [], MON)
    before = route.today_path(c).read_bytes()
    done["p2"] = True
    assert ids(route.status(c, [], MON)["today"]) == ["p2", "a", "b"]
    assert ids(route.status(c, [], date(2026, 12, 1))["today"]) == ["a", "b", "c"]
    assert route.today_path(c).read_bytes() == before


def test_requests_at_the_same_time_save_one_list(world, monkeypatch):
    """第一个请求算完还没存，做完一步，第二个请求又来：两个拿到的得是同一份"""
    import threading
    c, _, done, write = world
    write(DAYS)
    real, writes, inside, go = route._write_atomic, [], threading.Event(), threading.Event()

    def slow(p, text, bom):
        writes.append(text)
        inside.set()
        go.wait(5)
        real(p, text, bom)
    monkeypatch.setattr(route, "_write_atomic", slow)
    got = {}
    t1 = threading.Thread(target=lambda: got.update(a=ids(route.open_day(c, [], MON)["today"])))
    t2 = threading.Thread(target=lambda: got.update(b=ids(route.open_day(c, [], MON)["today"])))
    t1.start()
    assert inside.wait(5)
    done["p2"] = True
    t2.start()
    t2.join(0.3)
    go.set()
    t1.join(5)
    t2.join(5)
    assert got == {"a": ["p2", "a", "b"], "b": ["p2", "a", "b"]} and len(writes) == 1


def test_route_api_saves_the_list_and_repairs_a_broken_file(world, monkeypatch):
    from fastapi.testclient import TestClient
    from workbench import api
    c, _, _, write = world
    write(DAYS)
    monkeypatch.setattr(api, "load_config", lambda: c)
    t = TestClient(api.app)
    first = ids(t.get("/api/route").json()["today"])
    assert saved(c)["ids"] == first
    t.post("/api/route/check/a")
    r = t.get("/api/route").json()
    assert ids(r["today"]) == first and [s["done"] for s in r["today"]] == [False, True, False]
    route.today_path(c).write_text("{坏", encoding="utf-8")
    r = t.get("/api/route")
    assert r.status_code == 200 and saved(c)["ids"] == ids(r.json()["today"]) != []


def test_nothing_left_of_todays_list_picks_a_new_one(world):
    c, _, _, write = world
    write(DAYS)
    route.open_day(c, [], MON)
    write("## 第1周 ｜ 甲 ｜ 2026-11-30\n- wf:e 戊（15）\n- wf:f 己（15）\n")
    assert ids(route.open_day(c, [], MON)["today"]) == ["e", "f"] and saved(c)["ids"] == ["e", "f"]


def test_all_manual_day_with_a_video_next_still_has_its_link(world):
    """12-27 查过：清单全是手动步、下一步是视频步，片子的链接也在"""
    c, _, _, write = world
    write("## 第1周 ｜ 甲 ｜ 2026-11-30\n- wf:v1 看《编的》youtu.be/abcdefghijk 片段 1:00–2:00：要点（15）\n- iv:b 乙（15）\n- wf:c 丙（15）\n")
    out = route.open_day(c, [], MON)
    url = "https://youtu.be/abcdefghijk?t=60"
    assert {s["kind"] for s in out["today"]} == {"wf", "iv"} and out["next"]["video_url"] == out["today"][0]["video_url"] == url
    checks(c, {"v1": "2026-11-30"})
    assert route.open_day(c, [], MON)["today"][0]["video_url"] == url


def test_check_api_explicit_done_idempotent_and_validation(world, monkeypatch):
    from fastapi.testclient import TestClient
    from workbench import api

    c, _, _, write = world
    write(NOTE)
    monkeypatch.setattr(api, "load_config", lambda: c)
    t = TestClient(api.app)

    # done:false 对没打的不报错，也不写文件
    r0 = t.post("/api/route/check/w1-read", json={"done": False})
    assert r0.status_code == 200 and r0.json() == {"id": "w1-read", "done": False}
    assert not route.checks_path(c).exists()

    # done:true 连发两次仍是打上，第二次不重写文件
    r1 = t.post("/api/route/check/w1-read", json={"done": True})
    assert r1.status_code == 200 and r1.json() == {"id": "w1-read", "done": True}
    raw1 = route.checks_path(c).read_bytes()
    writes = []
    real_write = route._write_atomic
    monkeypatch.setattr(route, "_write_atomic", lambda *a, **k: (writes.append(a), real_write(*a, **k)))
    r2 = t.post("/api/route/check/w1-read", json={"done": True})
    assert r2.status_code == 200 and r2.json() == {"id": "w1-read", "done": True}
    assert writes == [] and route.checks_path(c).read_bytes() == raw1

    # done:false 去掉勾
    r3 = t.post("/api/route/check/w1-read", json={"done": False})
    assert r3.status_code == 200 and r3.json() == {"id": "w1-read", "done": False}

    # 不带值连发两次回到原样
    assert t.post("/api/route/check/w1-read").json() == {"id": "w1-read", "done": True}
    assert t.post("/api/route/check/w1-read").json() == {"id": "w1-read", "done": False}

    # 坏值 422 且文件没变
    before = route.checks_path(c).read_bytes()
    for bad in ("true", "false", "yes", 1, 0, [], {}):
        rb = t.post("/api/route/check/w1-read", json={"done": bad})
        assert rb.status_code == 422, f"bad={bad!r} 应返回 422，实际 {rb.status_code}"
    assert route.checks_path(c).read_bytes() == before

    # 404 和 503 不变
    assert t.post("/api/route/check/py01", json={"done": True}).status_code == 404
    checks(c, "{坏")
    assert t.post("/api/route/check/w1-read", json={"done": True}).status_code == 503
    assert route.checks_path(c).read_text(encoding="utf-8") == "{坏"


def test_toggle_concurrent_different_steps_all_saved(world):
    import threading

    c, _, _, write = world
    sids = [f"s{i}" for i in range(10)]
    write("## 第1周 ｜ 甲 ｜ 2026-11-30\n" + "\n".join(f"- wf:{s} 步{s}（15）" for s in sids) + "\n")
    for r in range(5):
        route.checks_path(c).unlink(missing_ok=True)
        barrier = threading.Barrier(len(sids))
        errors = []

        def worker(sid):
            try:
                barrier.wait(timeout=5)
                route.toggle(c, sid, MON, done=True)
            except BaseException as e:
                errors.append(e)

        ts = [threading.Thread(target=worker, args=(sid,)) for sid in sids]
        for t in ts:
            t.start()
        for t in ts:
            t.join(timeout=10)
        assert not errors, f"第 {r} 轮报错：{errors}"
        saved_d = json.loads(route.checks_path(c).read_text(encoding="utf-8"))
        assert set(sids).issubset(saved_d.keys()), f"第 {r} 轮丢失：{set(sids) - set(saved_d.keys())}"
