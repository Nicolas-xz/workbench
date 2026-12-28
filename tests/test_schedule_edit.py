import json
from datetime import date

import pytest

from workbench.schedule_edit import Conflict, edit

T = date(2026, 11, 23)


def make(tmp_path):
    p = tmp_path / "日程.json"
    p.write_text(json.dumps({"updated": "2026-11-23T06:00:00+01:00", "days": {
        "2026-11-23": {"head": "", "rows": [["08:00", "10:00", "CM 操作系统", "class"], ["14:00", "15:00", "复习  概率论", "proj"],
                                            ["23:00", "", "睡觉", "life"]]},
        "2026-11-24": {"head": "", "rows": [["09:00", "10:00", "英语", "must"]]}}}, ensure_ascii=False), encoding="utf-8")
    (tmp_path / "给日程助手的话.md").write_text("# 给日程助手的话\n\n- 11-15：旧的一行\n", encoding="utf-8")
    return p


def rows(p, d):
    return json.loads(p.read_text(encoding="utf-8"))["days"][d]["rows"]


def test_move_to_other_day_sorts_and_leaves_note(tmp_path):
    p = make(tmp_path)
    edit(p, {"op": "move", "day": "2026-11-23", "start": "14:00", "title": "复习 概率论",
             "to_day": "2026-11-24", "to_start": "08:00", "to_end": "09:30"}, T)
    assert [r[0] for r in rows(p, "2026-11-23")] == ["08:00", "23:00"]
    assert rows(p, "2026-11-24")[0] == ["08:00", "09:30", "复习  概率论", "proj"]
    notes = (tmp_path / "给日程助手的话.md").read_text(encoding="utf-8")
    assert notes.startswith("# 给日程助手的话\n\n- 11-15：旧的一行\n")  # 原来的一字不动，只在末尾加
    assert notes.endswith("- 11-23（工作台改动）：把周一 11-23 14:00–15:00「复习  概率论」挪到周二 11-24 08:00–09:30，按这个时间排。\n")


def test_add_update_delete(tmp_path):
    p = make(tmp_path)
    edit(p, {"op": "add", "day": "2026-11-23", "start": "16:00", "end": "17:00", "title": "读书笔记 练习", "kind": "proj"}, T)
    edit(p, {"op": "update", "day": "2026-11-23", "start": "16:00", "title": "读书笔记 练习", "new_title": "读书笔记 TP2"}, T)
    assert ["16:00", "17:00", "读书笔记 TP2", "proj"] in rows(p, "2026-11-23")
    edit(p, {"op": "delete", "day": "2026-11-23", "start": "16:00", "title": "读书笔记 TP2"}, T)
    assert len(rows(p, "2026-11-23")) == 3
    assert (tmp_path / "给日程助手的话.md").read_text(encoding="utf-8").count("工作台改动") == 3


def test_sleep_row_keeps_empty_end_when_moved(tmp_path):
    p = make(tmp_path)
    edit(p, {"op": "move", "day": "2026-11-23", "start": "23:00", "title": "睡觉", "to_start": "22:00", "to_end": ""}, T)
    assert ["22:00", "", "睡觉", "life"] in rows(p, "2026-11-23")


@pytest.mark.parametrize("op", [
    {"op": "move", "day": "2026-11-23", "start": "14:00", "title": "别的事", "to_start": "15:00", "to_end": "16:00"},
    {"op": "delete", "day": "2026-11-23", "start": "09:00", "title": "CM 操作系统"},
])
def test_missing_row_is_conflict_and_nothing_written(tmp_path, op):
    p = make(tmp_path)
    before = p.read_bytes()
    with pytest.raises(Conflict):
        edit(p, op, T)
    assert p.read_bytes() == before
    assert "工作台改动" not in (tmp_path / "给日程助手的话.md").read_text(encoding="utf-8")


@pytest.mark.parametrize("op", [
    {"op": "add", "day": "2026-11-23", "start": "16:00", "end": "15:00", "title": "x"},
    {"op": "add", "day": "2026-11-23", "start": "25:00", "end": "26:00", "title": "x"},
    {"op": "add", "day": "2026-11-23", "start": "16:00", "end": "17:00", "title": " "},
    {"op": "add", "day": "2026-11-23", "start": "16:00", "end": "17:00", "title": "x", "kind": "bad"},
    {"op": "add", "day": "2026-12-01", "start": "16:00", "end": "17:00", "title": "x"},
    {"op": "move", "day": "2026-11-23", "start": "14:00", "title": "复习 概率论", "to_day": "2026-12-01", "to_start": "08:00", "to_end": "09:00"},
    {"op": "rename", "day": "2026-11-23"},
    # 用户 11-26：课的时间是老师定的，硬规则，不能挪、不能删、不能改成别的类型
    {"op": "move", "day": "2026-11-23", "start": "08:00", "title": "CM 操作系统", "to_start": "10:00", "to_end": "12:00"},
    {"op": "delete", "day": "2026-11-23", "start": "08:00", "title": "CM 操作系统"},
    {"op": "update", "day": "2026-11-23", "start": "08:00", "title": "CM 操作系统", "kind": "proj"},
])
def test_rejects_bad_input(tmp_path, op):
    p = make(tmp_path)
    with pytest.raises(ValueError):
        edit(p, op, T)


def test_note_failure_does_not_make_edit_look_failed(tmp_path, monkeypatch):
    # 日程已经写进去了，备注写不进去不能报「写不了」：用户再点一次就会多加一行
    import workbench.schedule_edit as se
    p = make(tmp_path)

    def locked(*a):
        raise PermissionError("被占用")
    monkeypatch.setattr(se, "_note", locked)
    out = edit(p, {"op": "add", "day": "2026-11-24", "start": "11:00", "end": "12:00", "title": "跑步"}, T)
    assert out["note"] and any(r[2] == "跑步" for r in rows(p, "2026-11-24"))


def test_concurrent_20_adds_keep_all_rows_and_notes(tmp_path):
    import threading

    p = make(tmp_path)
    n = 20
    barrier = threading.Barrier(n)
    errors = []

    def worker(i):
        try:
            barrier.wait(timeout=5)
            edit(p, {"op": "add", "day": "2026-11-23", "start": f"{i:02d}:00", "end": f"{i:02d}:30",
                     "title": f"并发任务{i}", "kind": "flex"}, T)
        except BaseException as e:
            errors.append(e)

    ts = [threading.Thread(target=worker, args=(i,)) for i in range(n)]
    for t in ts:
        t.start()
    for t in ts:
        t.join(timeout=10)
    assert not errors, f"并发写入报错：{errors}"
    data = json.loads(p.read_text(encoding="utf-8"))
    titles = {r[2] for r in data["days"]["2026-11-23"]["rows"]}
    for i in range(n):
        assert f"并发任务{i}" in titles
    notes = (tmp_path / "给日程助手的话.md").read_text(encoding="utf-8")
    assert notes.count("工作台改动") == n


def test_concurrent_update_delete_add_20_rounds(tmp_path):
    import threading

    for round_i in range(20):
        d = tmp_path / f"r{round_i}"
        d.mkdir()
        p = make(d)
        edit(p, {"op": "add", "day": "2026-11-23", "start": "16:00", "end": "17:00",
                 "title": "待删除事项", "kind": "flex"}, T)
        (d / "给日程助手的话.md").write_text("# 给日程助手的话\n", encoding="utf-8")

        barrier = threading.Barrier(3)
        errors = []
        ops = [
            {"op": "update", "day": "2026-11-23", "start": "14:00", "title": "复习 概率论",
             "new_title": "复习 概率论 第二轮"},
            {"op": "delete", "day": "2026-11-23", "start": "16:00", "title": "待删除事项"},
            {"op": "add", "day": "2026-11-23", "start": "18:00", "end": "19:00",
             "title": "新增跑步", "kind": "must"},
        ]

        def worker(op):
            try:
                barrier.wait(timeout=5)
                edit(p, op, T)
            except BaseException as e:
                errors.append(e)

        ts = [threading.Thread(target=worker, args=(op,)) for op in ops]
        for t in ts:
            t.start()
        for t in ts:
            t.join(timeout=10)
        assert not errors, f"第 {round_i} 轮报错：{errors}"
        data = json.loads(p.read_text(encoding="utf-8"))
        titles = {r[2] for r in data["days"]["2026-11-23"]["rows"]}
        assert "复习 概率论 第二轮" in titles
        assert "待删除事项" not in titles
        assert "新增跑步" in titles
        assert "CM 操作系统" in titles and "睡觉" in titles
        notes = (d / "给日程助手的话.md").read_text(encoding="utf-8")
        assert notes.count("工作台改动") == 3


def test_concurrent_edit_and_dayflow_replan_keep_both(tmp_path):
    import threading
    from workbench.dayflow import replan

    for round_i in range(10):
        d = tmp_path / f"mix{round_i}"
        d.mkdir()
        p = make(d)
        u = d / "undo.json"
        barrier = threading.Barrier(2)
        errors = []

        def do_edit():
            try:
                barrier.wait(timeout=5)
                edit(p, {"op": "add", "day": "2026-11-24", "start": "11:00", "end": "12:00",
                         "title": "次日新增", "kind": "flex"}, T)
            except BaseException as e:
                errors.append(e)

        def do_replan():
            try:
                barrier.wait(timeout=5)
                replan(p, day="2026-11-23",
                       ops=[{"op": "add", "start": "17:00", "end": "18:00", "title": "今日重排", "kind": "flex"}],
                       undo_path=u, today=T)
            except BaseException as e:
                errors.append(e)

        t1, t2 = threading.Thread(target=do_edit), threading.Thread(target=do_replan)
        t1.start(); t2.start()
        t1.join(timeout=10); t2.join(timeout=10)
        assert not errors, f"第 {round_i} 轮报错：{errors}"
        data = json.loads(p.read_text(encoding="utf-8"))
        assert any(r[2] == "次日新增" for r in data["days"]["2026-11-24"]["rows"])
        assert any(r[2] == "今日重排" for r in data["days"]["2026-11-23"]["rows"])
        assert (d / "给日程助手的话.md").read_text(encoding="utf-8").count("工作台改动") == 2
