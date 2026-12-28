"""只退今天、周历每天练不练和几分钟、「店里没有」的撤销。数据全是编的，教练是假的。"""
import itertools
import json
import random
import threading
from datetime import date, timedelta
from types import SimpleNamespace as Row

import pytest
import time_machine
from gym_fake_claude import answer, session
from test_gym_coach_chat import SHOULDER, T, ai, edit_d3, ids, nxt, say, tap, touches, web  # noqa: F401 -- web、ai 是 fixture

from workbench.gym import coach, plan, store
from workbench.gym.store import SetLog

TODAY, TOMORROW = T.isoformat(), (T + timedelta(days=1)).isoformat()


def reset(c, **body):
    r = c.post("/api/gym/coach/reset", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def only(c, kind):
    return reset(c, day=TODAY, kind=kind)


def edited(c):
    return c.get("/api/gym/coach").json()["edited"]


def notes(c):
    return [m["text"] for m in c.get("/api/gym/coach").json()["messages"] if m["who"] == "note"]


def without(eid):
    return lambda it: None if it["id"] == eid else it


def here(p):
    """今天这一节和周历上今天那格。后面几格不比：留给后面的改动本来就该还在那里。"""
    return {k: v for k, v in p.items() if k != "week"} | {"cell": p["week"]["days"][0]}


def put(db, p, change=lambda it: None, *, day=None, said=T, until=None, **kw):
    """直接存一份改动。day：写明日期的；said：哪天说的；until：没写日期的休息和有氧管到哪天。"""
    with time_machine.travel(said, tick=False), db:
        store.add_coach_edit(db, day, p["kind"], coach._edit(db, said, session(p, change, **kw), p, day == T, until))


# ---- 只退今天 ----
def test_rest_today_goes_back_and_later_days_stay(web, ai):
    c, cfg, db = web
    gone, _ = edit_d3(c, cfg, db, ai)
    want = nxt(c)
    ai(answer(today=session(want, lambda it: None, mode="rest")))
    say(c, "不想练")
    rested = nxt(c)
    assert rested["pairs"] == [] and rested != want
    r = only(c, "d2")
    assert r["ok"] and r["n"] == 1 and nxt(c, "d2") == want == nxt(c)
    assert gone not in ids(nxt(c, "d3")) and edited(c)
    assert reset(c, undo=r["undo"])["n"] == 1 and nxt(c) == rested


@pytest.mark.parametrize("mode", ["rest", "train"])
def test_undated_change_that_lands_on_today_goes_back(web, mode):
    """前几天说「下次 d2 …」存的，没写日期，今天正好轮到。"""
    c, _, db = web
    before = nxt(c)
    a = ids(before)[0]
    put(db, before, without(a) if mode == "train" else lambda it: None, said=T - timedelta(days=2), mode=mode,
        until=TODAY if mode == "rest" else None)
    assert a not in ids(nxt(c))
    assert only(c, "d2")["n"] == 1 and nxt(c) == before and not edited(c)
    with time_machine.travel(T + timedelta(days=1), tick=False):  # 今天没练，下一次 d2 也不再出来
        assert a in ids(nxt(c, "d2"))


def test_older_changes_do_not_come_back(web):
    c, _, db = web
    before = nxt(c)
    a, b, d = ids(before)[:3]
    put(db, before, without(a), said=T - timedelta(days=2))
    put(db, before, without(b), said=T - timedelta(days=1))
    put(db, before, without(d), day=T)
    put(db, before, day=T, mode="rest")
    top = nxt(c)
    r = only(c, "d2")
    assert r["n"] == 4 and nxt(c) == before and not edited(c)
    assert only(c, "d2")["n"] == 0 and notes(c) == [coach.RESET_TODAY]  # 再点一次：没有可退的，不多一条提示
    assert reset(c, undo=r["undo"])["n"] == 4 and nxt(c) == top and notes(c) == []


@pytest.mark.parametrize("mode", ["rest", "train"])
def test_picked_day_goes_back_but_its_own_day_keeps_the_change(web, mode):
    """今天本来是 d2，主人临时选了 d3；没写日期的 d3 改动指的是明天那次。"""
    c, cfg, db = web
    plain = nxt(c, "d3")
    a = ids(plain)[0]
    put(db, plain, without(a) if mode == "train" else lambda it: None, mode=mode, said=T - timedelta(days=1),
        until=TOMORROW if mode == "rest" else None)
    default, picked = nxt(c), nxt(c, "d3")
    assert default["week"]["days"][1]["coached"] and a not in ids(picked)
    r = only(c, "d3")
    assert r["n"] == 1 and here(nxt(c, "d3")) == here(plain)
    assert nxt(c) == {**default, "days": nxt(c)["days"]} and edited(c)  # 明天那格一个字没变
    assert a not in ids(plan.next_session(cfg, db, T, "d3", preview=True))  # 教练看后面几天，那份改动还在
    store.finish_one(db, store.log_session(db, T, "d2", False, [SetLog("lat_pulldown", 1, 40, 10, False)]))
    with time_machine.travel(T + timedelta(days=1), tick=False):
        assert nxt(c)["kind"] == "d3" and a not in ids(nxt(c))
    store.finish(db, T, False)
    assert reset(c, undo=r["undo"])["n"] == 1


def test_picked_day_with_its_own_change_on_top(web):
    """选了 d3 又当场改了它：写明今天的退掉，下面指着明天的那份今天不冒出来、明天还在。"""
    c, _, db = web
    plain, default = nxt(c, "d3"), nxt(c)
    a, b = ids(plain)[:2]
    put(db, plain, without(a), said=T - timedelta(days=1))
    default = nxt(c)
    put(db, plain, without(b), day=T)
    top = nxt(c)
    assert top["kind"] == "d3" and b not in ids(top)
    r = only(c, "d3")
    assert r["n"] == 2 and here(nxt(c, "d3")) == here(plain)
    assert nxt(c)["week"] == default["week"] and default["week"]["days"][1]["coached"]
    reset(c, undo=r["undo"])
    assert nxt(c) == top


def test_said_today_about_the_next_time_is_kept(web):
    """今天说的、没写日期的，指的都是以后那次：今天轮到的也是同一天，也只在今天停用。"""
    c, _, db = web
    before = nxt(c)
    a = ids(before)[0]
    put(db, before, without(a))
    assert a not in ids(nxt(c))
    only(c, "d2")
    assert here(nxt(c)) == here(before) and edited(c)
    with time_machine.travel(T + timedelta(days=1), tick=False):
        assert a not in ids(nxt(c, "d2"))


def test_kept_change_survives_training_the_original_plan_today(web):
    """退完今天，照原计划把这天练完：留给下次的那份没用过，下次还在。"""
    c, _, db = web
    plain = nxt(c, "d3")
    a, b = ids(plain)[:2]
    put(db, plain, without(a), said=T - timedelta(days=1))
    only(c, "d3")
    store.finish_one(db, store.log_session(db, T, "d3", False, [SetLog(b, 1, 40, 10, False)]))
    assert edited(c)
    with time_machine.travel(T + timedelta(days=5), tick=False):
        assert a not in ids(nxt(c, "d3"))
        store.finish_one(db, store.log_session(db, T + timedelta(days=5), "d3", False, [SetLog(b, 1, 40, 10, False)]))
        assert not edited(c)  # 用过一次就完了
    with time_machine.travel(T + timedelta(days=6), tick=False):
        assert a in ids(nxt(c, "d3"))


def test_picked_day_already_started(web):
    c, _, db = web
    plain = nxt(c, "d3")
    a, b = ids(plain)[:2]
    put(db, plain, without(a), said=T - timedelta(days=1))
    store.log_session(db, T, "d3", False, [SetLog(b, 1, 40, 10, False)])
    assert nxt(c)["open"]["n"] == 1 and a not in ids(nxt(c))
    assert only(c, "d3")["n"] == 1 and a in ids(nxt(c)) and nxt(c)["open"]["n"] == 1
    c.post("/api/gym/log", json={"day": TODAY, "kind": "d3", "sets": [], "cleared": [b]})  # 放弃这次
    assert nxt(c)["kind"] == "d2" and nxt(c)["week"]["days"][1]["coached"]


def test_open_session_goes_back_and_keeps_its_sets(web):
    c, _, db = web
    before = nxt(c)
    a, b = ids(before)[:2]
    sid = store.log_session(db, T, "d2", False, [SetLog(a, i, 40, 10, False) for i in (1, 2)])
    want = nxt(c)
    put(db, before, without(b))  # 开练以后说的「下次」，不是正在练的这节
    assert here(nxt(c)) == here(want)
    put(db, before, day=T, mode="rest")
    assert ids(nxt(c)) == [a] and nxt(c)["week"]["days"][0]["state"] == "stopped"
    assert only(c, "d2")["n"] == 1 and here(nxt(c)) == here(want) and len(store.session_sets(db, sid)) == 2
    store.finish(db, T)
    assert b not in ids(nxt(c, "d2"))  # 下次那份还在


@pytest.mark.parametrize("today_first", [True, False])
@pytest.mark.parametrize("order", list(itertools.permutations(range(3))))
@pytest.mark.parametrize("picked", ["d2", "d3"])
def test_mixed_resets_undo_in_any_order(web, picked, today_first, order):
    """只退今天、整体退、再改再退交替着做：每次撤销只放回自己那一批，提示也只少自己那一条。"""
    c, _, db = web
    p2, p3 = nxt(c, "d2"), nxt(c, "d3")
    put(db, p2, without(ids(p2)[0]), day=T)
    put(db, p3, without(ids(p3)[0]), said=T - timedelta(days=1))

    def live():
        rows = db.execute("SELECT id, undone, json_extract(body, '$.skip') FROM coach_edits ORDER BY id").fetchall()
        return [(i, u == 0, u == 0 and s is None) for i, u, s in rows]
    at_first, done = live(), []
    both = [(lambda: only(c, picked), coach.RESET_TODAY), (lambda: reset(c), coach.RESET)]
    for act, text in both if today_first else both[::-1]:
        done.append((act(), text))
    put(db, nxt(c, "d2"), day=T, mode="rest")  # 退完又改了一次
    done.append((only(c, "d2"), coach.RESET_TODAY))
    done = [(r, text) for r, text in done if r["n"]]
    assert notes(c) == [text for _, text in done]
    left = list(done)
    for i in order:
        if i < len(done):
            assert reset(c, undo=done[i][0]["undo"])["n"] == done[i][0]["n"]
            left.remove(done[i])
            assert notes(c) == [text for _, text in left]
    assert live() == at_first + [(3, True, True)] and nxt(c)["pairs"] == []


def test_same_text_notes_lose_the_right_one(web):
    c, _, db = web
    p = nxt(c)
    a, b = ids(p)[:2]
    got = []
    for x, hour in ((a, 9), (b, 10)):
        with time_machine.travel(f"{TODAY}T{hour:02}:00:00", tick=False):
            put(db, p, without(x), day=T)
            got.append(reset(c)["undo"])
    reset(c, undo=got[0])
    msgs = [m for m in c.get("/api/gym/coach").json()["messages"] if m["who"] == "note"]
    assert [(m["text"], m["card"]) for m in msgs] == [(coach.RESET, None)]
    assert db.execute("SELECT json_extract(card, '$.undo') FROM coach_msgs WHERE who = 'note'").fetchall() == [(got[1],)]
    assert a not in ids(nxt(c)) and b in ids(nxt(c))


def test_acute_and_sore_places_still_stop(web, ai):
    c, _, db = web
    before = nxt(c)
    put(db, before, without(ids(before)[0]), day=T)
    say(c, "头晕")
    r = only(c, "d2")
    p = nxt(c, "d2")
    assert r["n"] == 1 and r["paused"] == ["急性伤"]
    assert p["pairs"] == [] and p["coach"]["acute"] and p["coach"]["mode"] == "rest" and p["week"]["days"][0]["state"] == "stopped"
    c.post("/api/gym/coach/heal", json={"region": "acute"})
    assert nxt(c) == before
    tap(c, "shoulder")
    want = nxt(c)
    put(db, before, without(ids(want)[0]), day=T)
    assert only(c, "d2")["paused"] == ["肩"] and nxt(c) == want


def test_nothing_of_today_to_take_back(web, ai):
    """今天正在练的是别的一天：一条不动，不留提示。"""
    c, cfg, db = web
    edit_d3(c, cfg, db, ai)
    store.log_session(db, T, "d2", False, [SetLog("lat_pulldown", 1, 40, 10, False)])
    was = nxt(c)
    assert only(c, "d3")["n"] == 0 and nxt(c) == was and notes(c) == []


def test_extra_today_goes_back_alone(web, ai):
    """今天练完了，加练选的是明天那天，教练改过它：退今天这次，明天照样用改过的；能撤销。"""
    c, cfg, db = web
    edit_d3(c, cfg, db, ai)
    done(db, T, "d2", "lat_pulldown")
    ahead, was = nxt(c), nxt(c, "d3")
    assert was["day"] == TODAY and was["coach"]["edited"] and ahead["day"] == TOMORROW and ahead["coach"]["edited"]
    r = only(c, "d3")
    assert r["n"] == 1 and not nxt(c, "d3").get("coach", {}).get("edited") and nxt(c) == ahead
    assert reset(c, undo=r["undo"])["n"] == 1 and nxt(c, "d3") == was


@pytest.mark.parametrize("body,code", [
    ({"day": TODAY}, 400), ({"kind": "d2"}, 400), ({"day": TODAY, "kind": "d2", "undo": 1}, 400), ({"day": TOMORROW, "kind": "d2"}, 400),
    ({"day": (T - timedelta(days=1)).isoformat(), "kind": "d2"}, 400), ({"day": TODAY, "kind": "d6"}, 422), ({"day": "x", "kind": "d2"}, 422),
    # 写了字段、值是空的，也算写了：不能当成整体退
    ({"day": None}, 400), ({"kind": None}, 400), ({"day": None, "kind": None}, 400), ({"day": TODAY, "kind": None}, 400),
    ({"day": None, "undo": 1}, 400), ({"day": TODAY, "kind": "d2", "undo": 0}, 400)])
def test_bad_reset_changes_nothing(web, body, code):
    c, _, db = web
    put(db, nxt(c), day=T, mode="rest")
    was = nxt(c)
    assert c.post("/api/gym/coach/reset", json=body).status_code == code and nxt(c) == was and notes(c) == []


@pytest.mark.parametrize("body", [{}, {"undo": 0}])
def test_whole_reset_still_takes_an_empty_body(web, body):
    c, _, db = web
    put(db, nxt(c), day=T, mode="rest")
    put(db, nxt(c, "d3"), without(ids(nxt(c, "d3"))[0]), said=T - timedelta(days=1))
    assert reset(c, **body)["n"] == 2 and not edited(c)


# ---- 几个操作交错着做 ----
def later(c, db, kind):
    """昨天说的「下次 kind 去掉第一个动作」。返回（去掉的, 留着的一个）。"""
    p = nxt(c, kind)
    a, b = ids(p)[:2]
    put(db, p, without(a), said=T - timedelta(days=1))
    return a, b


def done(db, day, kind, eid, finish=True):
    store.save_session(db, day, kind, False, [SetLog(eid, 1, 20, 8, False)], finish)


@pytest.mark.parametrize("undo", [(), (0,), (1,), (0, 1), (1, 0)])
@pytest.mark.parametrize("late", [False, True])
def test_put_aside_two_days_running(web, late, undo):
    """连着两天临时选 d4、都退回原计划：每天各记各的，真轮到 d4 那天改动还在。late：头一天练的第二天才补存进来。"""
    c, _, db = web
    a, b = later(c, db, "d4")
    got = [only(c, "d4")]
    if not late:
        done(db, T, "d4", b)
    with time_machine.travel(T + timedelta(days=1), tick=False):
        assert a not in ids(nxt(c, "d4"))
        got.append(reset(c, day=TOMORROW, kind="d4"))
        assert a in ids(nxt(c, "d4"))
        if late:
            done(db, T, "d4", b)
        for i in undo:
            assert reset(c, undo=got[i]["undo"])["n"] == 1
        assert (a in ids(nxt(c, "d4"))) == (1 not in undo)  # 只有撤销今天那次，今天才变
        assert db.execute("SELECT COUNT(*) FROM coach_msgs WHERE who = 'note'").fetchone() == (2 - len(undo),)
    with time_machine.travel(T + timedelta(days=2), tick=False):
        assert a not in ids(nxt(c, "d4"))
        done(db, T + timedelta(days=2), "d4", b)
    with time_machine.travel(T + timedelta(days=3), tick=False):
        assert a in ids(nxt(c, "d4")) and not edited(c)  # 用过一次就完了


@pytest.mark.parametrize("finished", [True, False])
def test_undo_after_sets_are_logged(web, finished):
    """退了今天、记了组再撤销：已经照原计划练完的，改动留给下次；还没练完的，接着按改动练，练完就用掉了。"""
    c, _, db = web
    a, b = later(c, db, "d3")
    r = only(c, "d3")
    done(db, T, "d3", b, finished)
    assert reset(c, undo=r["undo"])["n"] == 1
    if not finished:
        assert a not in ids(nxt(c))
        store.finish(db, T)
    with time_machine.travel(T + timedelta(days=5), tick=False):
        assert (a not in ids(nxt(c, "d3"))) == finished


def test_undo_numbers_are_never_given_out_twice(web, ai):
    c, cfg, db = web
    a, _ = later(c, db, "d3")
    seen = [only(c, "d3")["undo"]]
    reset(c, undo=seen[0])
    seen.append(reset(c)["undo"])
    assert reset(c, undo=seen[0])["n"] == 0 and a in ids(nxt(c, "d3")) and notes(c) == [coach.RESET]  # 旧请求又发了一遍
    reset(c, undo=seen[1])
    tap(c, "shoulder")
    put(db, nxt(c), lambda it: it, day=T)
    seen.append(reset(c, day=TODAY, kind="d4")["undo"])  # 没有可退的
    c.post("/api/gym/coach/heal", json={"region": "shoulder"})
    want = nxt(c)
    assert reset(c, undo=seen[2])["n"] == 0 and nxt(c) == want and "coach" not in want
    seen += [reset(c)["undo"], reset(c)["undo"]]
    assert len(set(seen)) == len(seen) and 0 not in seen


def test_whole_reset_does_not_mix_with_another_device(web, monkeypatch):
    """整体退刚拿到编号，另一台设备正好点了只退今天：后来的等着，各拿各的编号，各撤各的。"""
    c, _, db = web
    a, _ = later(c, db, "d3")
    put(db, nxt(c), day=T, mode="rest")
    real, other = store.next_undo, []
    phone = threading.Thread(target=lambda: other.append(only(c, "d2")))

    def slow(conn):
        no = real(conn)
        if conn is db:
            phone.start()
            phone.join(0.5)
        return no
    monkeypatch.setattr(store, "next_undo", slow)
    mine = coach.reset(db, T)
    phone.join()
    assert mine["undo"] != other[0]["undo"] and mine["n"] + other[0]["n"] == 2
    assert reset(c, undo=mine["undo"])["n"] == mine["n"]
    assert len(notes(c)) == (1 if other[0]["n"] else 0) and a not in ids(nxt(c, "d3"))


@pytest.mark.parametrize("act", ["all", "today", "later", "undo", "heal"])
def test_every_button_takes_the_write_lock_first(web, act):
    c, cfg, db = web
    later(c, db, "d3")
    r, sql = only(c, "d3"), []
    db.set_trace_callback(sql.append)
    {"all": lambda: coach.reset(db, T), "today": lambda: coach.reset_today(cfg, db, T, "d2"), "later": lambda: coach.reset_later(cfg, db, T, T, "d2"),
     "undo": lambda: coach.reset(db, T, r["undo"]), "heal": lambda: coach.healed(db, T, "shoulder")}[act]()
    assert sql[0] == "BEGIN IMMEDIATE" and sql.count("COMMIT") == 1


@pytest.mark.parametrize("ways", [("today",), ("all",), ("aside",), ("today", "all"), ("all", "today")])
@pytest.mark.parametrize("undo_first", [False, True])
def test_undo_after_healing_does_not_bring_the_limits_back(web, ways, undo_first):
    """疼的时候存的改动少排了动作。退掉、按「好了」、再撤销，什么次序都不许把它带回来。"""
    c, _, db = web
    plain = nxt(c)
    tap(c, "shoulder")
    got = []
    for way in ways:
        put(db, nxt(c), lambda it: it, day=None if way == "aside" else T)
        got.append(reset(c) if way == "all" else only(c, "d2"))
        assert got[-1]["n"] == 1 and not touches(nxt(c), SHOULDER)
    if undo_first:
        reset(c, undo=got[0]["undo"])
    c.post("/api/gym/coach/heal", json={"region": "shoulder"})
    for r in got[::-1]:
        assert reset(c, undo=r["undo"])["n"] == 0
    assert ids(nxt(c)) == ids(plain) and not edited(c)


def test_healing_keeps_changes_that_had_nothing_to_do_with_the_pain(web):
    c, _, db = web
    put(db, nxt(c), day=T, mode="rest")
    r = only(c, "d2")
    tap(c, "shoulder")
    c.post("/api/gym/coach/heal", json={"region": "shoulder"})
    assert reset(c, undo=r["undo"])["n"] == 1 and nxt(c)["pairs"] == []


def test_another_day_is_open(web):
    """正在练 d3，旧页面或别的设备还拿 d2 来退：看到的不是 d2，一条不动。"""
    c, _, db = web
    a, _ = later(c, db, "d2")
    done(db, T, "d3", ids(nxt(c, "d3"))[0], finish=False)
    assert nxt(c, "d2")["kind"] == "d3"
    assert only(c, "d2")["n"] == 0 and notes(c) == []
    store.finish(db, T)
    with time_machine.travel(T + timedelta(days=1), tick=False):
        assert a not in ids(nxt(c, "d2"))


def test_broken_rows_do_not_get_in_the_way(web):
    c, cfg, db = web
    a, _ = later(c, db, "d3")
    with db:
        db.execute("INSERT INTO coach_edits(body, kind, undone) VALUES('bad', 'd5', 9)")
    for i, press in enumerate((lambda: only(c, "d3"), lambda: reset(c)), 1):
        r = press()
        with db:  # 坏的在后面：找提示是从新往旧找的
            db.execute("INSERT INTO coach_msgs(at, who, text, card) VALUES(?, 'note', ?, 'bad')", (TODAY, coach.RESET_TODAY))
        assert r["n"] == 1 and coach._talk(db, T)
        assert reset(c, undo=r["undo"])["n"] == 1 and a not in ids(nxt(c, "d3")) and notes(c) == [coach.RESET_TODAY] * i
    c.post("/api/gym/coach/heal", json={"region": "shoulder"})
    assert db.execute("SELECT undone FROM coach_edits WHERE body = 'bad'").fetchone() == (9,)


@pytest.mark.parametrize("seed", range(40))
def test_any_order(web, seed):
    """随意排着点：说一句、只退今天、整体退、撤销（也撤已经撤过的）、哪里疼、好了、练完、补存、过一天。
    另记一本账：撤销 = 那次没发生过；每一步都拿账去对计划、返回的条数、编号和提示。"""
    _, cfg, db = web
    rnd, now, edits, ops, aside = random.Random(seed), T, [], [], []

    def gone(e):
        return e.void or any(e in o.gone for o in ops if o.on)

    def live(e, on, ahead=False):
        if gone(e) or e.day:
            return not gone(e) and e.day == on
        return not e.used and on <= (e.until or date.max) and (ahead or not any(e in o.aside and o.day == on for o in ops if o.on))

    def shown(kind, ahead=False):
        p = plan.next_session(cfg, db, now, kind, preview=ahead)
        return p, date.fromisoformat(p["day"])

    def pressed(r, text, out, put_aside=()):
        assert r["n"] == len(out) + len(put_aside) and r["undo"] not in [o.no for o in ops]
        ops.append(Row(no=r["undo"], text=text, day=now, gone=out, aside=list(put_aside), on=r["n"] > 0))

    def trained(day, kind, still):
        store.save_session(db, day, kind, False, [SetLog("lat_pulldown", 1, 20, 8, False)], True)
        for e in edits:  # 照原计划练的那天，停用的那份不算用过
            e.used |= e.kind == kind and not e.day and e.said <= day and e not in still

    for step in range(14):
        act = rnd.choice(["say", "say", "only", "only", "only", "later", "later", "all", "undo", "undo", "undo", "hurt", "heal", "train", "late", "next"])
        kind = rnd.choice(["d2", "d3", "d4"])
        with time_machine.travel(now, tick=False):
            p, on = shown(kind)
            hushed = [e for o in ops if o.on and o.day == now for e in o.aside]
            if act == "say":
                day, until = rnd.choice([(now if on == now else None, None), (None, None), (None, now), (None, now + timedelta(days=1))])
                why = f"改动{len(edits)}"
                put(db, p, lambda it: it, day=day, said=now, until=until and until.isoformat(), why=why, mode="rest" if until or not p["pairs"] else "train")
                body = json.loads(db.execute("SELECT body FROM coach_edits ORDER BY id DESC").fetchone()[0])
                edits.append(Row(why=why, kind=kind, day=day, until=until, said=now, held="shoulder" in body["held"], void=False, used=False))
            elif act == "only":
                hit = [e for e in edits if e.kind == kind and live(e, now)] if on == now else []
                other = [e.kind for e in edits if e.day == now and e.kind != kind and not gone(e)]
                own = plan.next_session(cfg, db, now, preview=True)
                due = other[-1] if other else own["kind"] if own["day"] == now.isoformat() else None
                out = [e for e in hit if e.day or e.until == now or not e.until and kind == due and e.said < now]
                pressed(coach.reset_today(cfg, db, now, kind), coach.RESET_TODAY, out, [e for e in hit if e not in out])
            elif act == "later":
                top = [e for e in edits if e.kind == kind and live(e, on)][-1:]
                pressed(coach.reset_later(cfg, db, now, on, kind), coach.RESET_LATER, [e for e in edits if not gone(e) and (not e.day or e.day > now) and e not in top])
            elif act == "all":
                pressed(coach.reset(db, now), coach.RESET, [e for e in edits if not gone(e)])
            elif act == "undo" and ops:
                o = rnd.choice(ops)
                back = [e for e in o.gone + o.aside if not e.void] if o.on else []
                assert coach.reset(db, now, o.no)["n"] == len(back)
                o.on = o.on and not back  # 全都因为「好了」作废的：没有可放回的，提示也留着
            elif act == "hurt":
                coach.hurts(db, now, "shoulder")
            elif act == "heal":
                coach.healed(db, now, "shoulder")
                for e in edits:
                    e.void |= e.held
            elif act == "train" and on == now:
                trained(now, kind, hushed)
            elif act == "late" and now > T and not db.execute("SELECT 1 FROM sessions WHERE day = ? AND kind = ?",
                                                              ((now - timedelta(days=1)).isoformat(), kind)).fetchone():
                trained(now - timedelta(days=1), kind, aside)
            elif act == "next":
                aside, now = hushed, now + timedelta(days=1)
        with time_machine.travel(now, tick=False):
            for k in ("d2", "d3", "d4"):
                for ahead in (False, True):
                    p, on = shown(k, ahead)
                    want = [e.why for e in edits if e.kind == k and live(e, on, ahead)]
                    got, seen = store.coach_edit(db, now, on, k, None, ahead), p.get("coach", {})
                    assert (got and got["why"]) == (want[-1] if want else None), (step, act, kind, k, ahead)
                    if seen.get("edited") or not store.coach_pains(db, now):  # 正疼着：挑中的那份可能整份排不了，计划退回原样
                        assert (seen["why"] if seen.get("edited") else None) == (want[-1] if want else None), (step, act, kind, k, ahead)
            assert [t for t, in db.execute("SELECT text FROM coach_msgs WHERE who = 'note' ORDER BY id")] == [o.text for o in ops if o.on]


# ---- 只退后面几天 ----
def keep(c, kind, day=TODAY):
    return reset(c, day=day, kind=kind, later=True)


@pytest.mark.parametrize("mode,mins", [("rest", None), ("cardio", 20)])
def test_only_later_days_go_back_and_todays_rest_stays(web, mode, mins):
    c, _, db = web
    want, plain = nxt(c)["week"]["days"], nxt(c, "d3")
    gone = ids(plain)[0]
    put(db, plain, without(gone))  # 后面 d3 少一个动作
    put(db, nxt(c, "d4"), mode="rest", until=(T + timedelta(days=2)).isoformat())
    put(db, nxt(c), day=T, mode=mode, cardio_min=mins)
    was = nxt(c)
    r = keep(c, "d2")
    now = nxt(c)
    same = lambda p: {k: v for k, v in here(p).items() if k != "days"}  # days 是「换一天练」的选项，后面几天退了跟着变
    assert r["n"] == 2 and same(now) == same(was) and now["coach"]["mode"] == mode
    assert now["week"]["days"][1:] == want[1:] and gone in ids(nxt(c, "d3")) and notes(c) == [coach.RESET_LATER]
    assert reset(c, undo=r["undo"])["n"] == 2 and nxt(c) == was and notes(c) == []


def test_only_later_days_when_the_rest_is_tomorrow(web):
    """今天练完了，教练让歇的是明天：明天那份留着，再后面的退。"""
    c, _, db = web
    done(db, T, "d2", "lat_pulldown")
    put(db, nxt(c, "d3"), mode="rest", until=TOMORROW)
    put(db, nxt(c, "d4"), without(ids(nxt(c, "d4"))[0]))
    assert keep(c, "d3", TOMORROW)["n"] == 1
    days = nxt(c)["week"]["days"]
    assert days[1]["mode"] == "rest" and not any(d.get("coached") for d in days[2:])


def test_only_later_days_leaves_the_past_alone(web):
    """只有昨天那份旧改动、今天休息：后面没有可退的，昨天那份不动，也不说「回到原计划」。"""
    c, _, db = web
    ago = T - timedelta(days=1)
    put(db, nxt(c, "d3"), day=ago, said=ago)
    put(db, nxt(c), day=T, mode="rest")
    rows = lambda: [tuple(r) for r in db.execute("SELECT * FROM coach_edits ORDER BY id")]
    was = rows()
    assert keep(c, "d2")["n"] == 0 and rows() == was and notes(c) == []


def test_only_later_days_does_nothing_when_the_page_is_stale(web):
    c, _, db = web
    put(db, nxt(c, "d3"), without(ids(nxt(c, "d3"))[0]))
    put(db, nxt(c), day=T, mode="rest")
    was = nxt(c)
    assert keep(c, "d2", TOMORROW)["n"] == 0 and nxt(c) == was and notes(c) == []
    assert c.post("/api/gym/coach/reset", json={"later": True}).status_code == 400 and nxt(c) == was


def test_coach_hears_that_only_later_days_went_back(web, ai):
    c, _, db = web
    put(db, nxt(c, "d3"), without(ids(nxt(c, "d3"))[0]))
    put(db, nxt(c), day=T, mode="rest")
    keep(c, "d2")
    f = ai(answer())
    say(c, "好的")
    assert "只留着 d2 的改动，别的都撤了" in f.bodies[0] and "前面的改动都撤了" not in f.bodies[0]


def test_coach_hears_that_only_today_went_back(web, ai):
    c, _, db = web
    put(db, nxt(c), day=T, mode="rest")
    only(c, "d2")
    f = ai(answer())
    say(c, "好的")
    assert "只撤了今天（2026-11-30 周一）d2 的改动" in f.bodies[0] and "前面的改动都撤了" not in f.bodies[0]
    note = coach._talk(db, T + timedelta(days=1))[0][1]
    assert "只撤了 2026-11-30 周一 d2 的改动" in note  # 隔天看：不能再叫「今天的改动」


# ---- 周历：每天练不练、几分钟 ----
def cells(p):
    return [(d.get("mode"), d.get("minutes")) for d in p["week"]["days"]]


def test_week_tells_rest_from_cardio(web):
    c, cfg, db = web
    put(db, nxt(c, "d3"), mode="cardio", cardio_min=25, until=TOMORROW)
    put(db, nxt(c, "d4"), mode="rest", until=(T + timedelta(days=2)).isoformat())
    p = nxt(c)
    assert cells(p)[:3] == [("train", p["minutes"]), ("cardio", 25), ("rest", 0)] and p["minutes"] > 0
    assert [d["state"] for d in p["week"]["days"][1:3]] == ["planned", "planned"]
    for i, d in enumerate(p["week"]["days"][1:], 1):  # 前面几天都没练，点进那天看到的
        with time_machine.travel(T + timedelta(days=i), tick=False):
            q = nxt(c, d["kind"])
            assert (d["mode"], d["minutes"]) == (q.get("coach", {}).get("mode", "train"), q["minutes"]), d


def test_week_when_everything_is_stopped(web, ai):
    c, _, _ = web
    say(c, "头晕")
    assert cells(nxt(c)) == [("rest", 0)] * 7


@pytest.mark.parametrize("mode,mins", [("rest", None), ("cardio", 20)])
def test_week_minutes_after_stopping_halfway(web, mode, mins):
    """练了两组才改成休息：休息就是 0，有氧就是那几分钟，做过的组不算进去。"""
    c, _, db = web
    p = nxt(c)
    store.log_session(db, T, "d2", False, [SetLog(ids(p)[0], i, 40, 10, False) for i in (1, 2)])
    put(db, p, day=T, mode=mode, cardio_min=mins)
    assert cells(nxt(c))[0] == (mode, mins or 0)


def test_week_done_and_unscheduled_days_have_neither(web, monkeypatch):
    c, _, db = web
    monkeypatch.setattr(plan, "gym_days", lambda *_: [(T, "健身"), (T + timedelta(days=2), "健身")])
    store.finish_one(db, store.log_session(db, T, "d2", False, [SetLog("lat_pulldown", 1, 40, 10, False)]))
    days = nxt(c)["week"]["days"]
    assert [d["state"] for d in days[:3]] == ["done", "rest", "planned"]
    assert ["mode" in d or "minutes" in d for d in days] == [False, False, True, False, False, False, False]


# ---- 「店里没有」能撤销 ----
def test_unavailable_can_be_undone(web):
    c, _, db = web
    before = nxt(c)
    a, b = ids(before)[:2]
    mark = lambda x, **kw: c.post("/api/gym/unavailable", json={"exercise_id": x, **kw})  # noqa: E731
    mark(a)
    mark(b)
    assert a not in ids(nxt(c))
    for _ in range(2):  # 第二次已经不在单子上，照样成功
        r = mark(a, undo=True)
        assert (r.status_code, r.json()) == (200, {"ok": True}) and store.unavailable(db) == {b}
    mark(b, undo=True)
    assert nxt(c) == before
    assert mark("nope", undo=True).status_code == 400
