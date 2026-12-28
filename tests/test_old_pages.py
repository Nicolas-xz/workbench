"""用临时库的真实回包验旧页。浏览器钟和教练测试的周一对齐。"""
import json
import subprocess
from pathlib import Path

import pytest
from gym_fake_claude import answer, session
from test_check import requires_browser
from test_gym_coach_chat import SHOULDER, T, ai, nxt, say, start, touches, web  # noqa: F401
from test_lessons import note
from workbench import lessons, route
from workbench.gym import coach


@pytest.mark.browser
@requires_browser
def test_old_pages(web, ai, monkeypatch):  # noqa: F811
    c, cfg, db = web
    monkeypatch.setattr(lessons, "load_config", lambda: cfg)

    def gym():
        return {url: c.get(url).json() for url in ("/api/gym/next", "/api/gym/volume", "/api/gym/coach")}

    def change(mode, minutes=None):
        ai(answer(today=session(nxt(c), lambda it: None, mode=mode, cardio_min=minutes)))
        assert say(c, mode)["card"]["mode"] == mode
        return gym()

    cases = {"planned": gym()}
    # 后面那天和今天都改过 → 只退今天 → 整份退回
    d3 = nxt(c, "d3")
    ai(answer(later=[{"kind": "d3", **session(d3, lambda it: None if it["id"] == d3["pairs"][0]["a"]["id"] else it)}]))
    assert say(c, "明天少一个")["card"]["later"]
    p = nxt(c)
    ai(answer(today=session(p, lambda it: None if it["id"] == p["pairs"][0]["a"]["id"] else it)))
    say(c, "今天也少一个")
    cases["bothEdited"] = gym()
    c.post("/api/gym/coach/reset", json={"day": T.isoformat(), "kind": "d2"}).raise_for_status()
    cases["laterOnly"] = gym()
    assert cases["laterOnly"]["/api/gym/coach"]["edited"] and not (cases["laterOnly"]["/api/gym/next"].get("coach") or {}).get("changes")
    c.post("/api/gym/coach/reset", json={}).raise_for_status()
    cases["allBack"] = gym()
    assert not cases["allBack"]["/api/gym/coach"]["edited"]
    cases["cardio"] = change("cardio", 25)
    c.post("/api/gym/coach/reset", json={}).raise_for_status()
    cases["rest"] = change("rest")
    with monkeypatch.context() as m:
        m.setattr(coach, "_key", lambda: None)
        cases["noKey"] = gym()
    c.post("/api/gym/coach/reset", json={"day": T.isoformat(), "kind": "d2"}).raise_for_status()
    cases["reset"] = gym()
    say(c, "手指发麻")
    cases["acuteBefore"] = gym()
    c.post("/api/gym/coach/heal", json={"region": "acute"}).raise_for_status()
    eid = nxt(c)["pairs"][0]["a"]["id"]
    for undo in (False, True):
        c.post("/api/gym/unavailable", json={"exercise_id": eid, "undo": undo}).raise_for_status()
        cases["back" if undo else "away"] = gym()
    a = touches(nxt(c), SHOULDER)[0]
    start(db, a, 2)
    cases["open"] = gym()
    ai(answer(pain=["shoulder"]))
    say(c, "肩疼")
    cases["pain"] = gym()
    cases["stopped"] = change("rest")
    say(c, "胸闷")
    cases["acute"] = gym()
    c.post("/api/gym/finish", json={"day": T.isoformat()}).raise_for_status()
    cases["done"] = gym()
    # 今天练完了，下一次是明天：教练改成休息；再加急性伤
    c.post("/api/gym/coach/heal", json={"region": "acute"}).raise_for_status()
    cases["laterRest"] = change("rest")
    assert cases["laterRest"]["/api/gym/next"]["day"] > T.isoformat()
    say(c, "胸闷")
    cases["laterAcute"] = gym()
    c.post("/api/gym/coach/reset", json={}).raise_for_status()
    cfg.schedule_json.write_text('{"days":{}}', encoding="utf-8")
    cases["free"] = gym()

    def read():
        return c.get("/api/route").raise_for_status().json()

    path = route.path(cfg)
    head = "## 第1周 ｜ 入门 ｜ 2026-11-23\n- code:py01\n"
    path.write_text(head, encoding="utf-8")
    cases["only"] = read()
    path.write_text(head + "## 第2周 ｜ 练习 ｜ 2026-11-30\n- wf:a 读题（30）\n- iv:b 复述（30）\n- wf:c 练习（30）\n", encoding="utf-8")
    cases["first"] = read()
    for sid, key in zip("abc", ["part", "full", "end"]):
        route.toggle(cfg, sid, T)
        cases[key] = read()
    assert cases["full"]["today_done"] and cases["full"]["next"]["id"] == "c"
    route.toggle(cfg, "b", T)
    path.write_text(path.read_text(encoding="utf-8").replace("- wf:a", "- wf:d 插入（15）\n- wf:a"), encoding="utf-8")
    cases["insert"] = read()
    due = "/api/learn/due?limit=6"
    cases["empty"] = c.get(due).json()
    root = lessons.notes_dir(cfg)
    topic = root / "专题"
    topic.mkdir(parents=True)
    (topic / "_topic.md").write_text("---\nline: ai\nname: 测试\n---\n", encoding="utf-8")
    (topic / "p1.md").write_text(note("p1") + '\n## 费曼反诘\n```json\n{"q":"讲讲","ref":"参考","rubric":["甲","乙"]}\n```\n', encoding="utf-8")
    (root / lessons.RECORD).write_text("<!-- lesson:p1 -->\n### 2026-11-27 · 测试 · 入门\n", encoding="utf-8")
    cases["due"] = c.get(due).json()
    cases["catalog"] = c.get("/api/lessons/catalog").raise_for_status().json()
    assert cases["due"]["cards"][0]["kind"] == "feynman"
    cases["grade"] = c.post(due.split("?")[0] + "/grade", json={"id": cases["due"]["cards"][0]["id"], "ok": True}).json()
    # 同一张同一天记第二次：后端回第一次的结果
    cases["again"] = c.post(due.split("?")[0] + "/grade", json={"id": cases["due"]["cards"][0]["id"], "ok": False}).json()
    with (root / lessons.RECORD).open("a", encoding="utf-8") as f:
        for i in range(8):
            f.write(f"<!-- lesson:x{i} -->\n### 2026-11-27 · 测试 · 入门\n- 第一次答错：\n  - 问题{i} —— 我选了「甲」，对的是「乙」\n")
    cases["many"] = c.get(due).json()
    # 今天没记过的另一张，真的答一次「卡壳」
    other = next(x["id"] for x in cases["many"]["cards"] if x["id"] != cases["due"]["cards"][0]["id"])
    cases["stuck"] = c.post(due.split("?")[0] + "/grade", json={"id": other, "ok": False}).json()
    assert cases["stuck"]["streak"] == 0 and cases["again"]["streak"] > 0
    page = Path(__file__).with_name("old_pages.mjs")
    p = subprocess.run(["node", str(page)], input=json.dumps(cases), encoding="utf-8", capture_output=True, timeout=120)
    print(p.stdout)
    assert p.returncode == 0, p.stderr
