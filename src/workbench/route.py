"""学习路线（用户 11-28）：一周一块，几周看笔记里写了几个周头，写在库里 04-AI学习/学习路线.md。
周头「## 第N周 ｜ 标题 ｜ YYYY-MM-DD」（竖线中英文都认），第一步之前可写「目标：…」和「短名：…」（主页站名）；别的都是给人看的话。标题以「选学」开头的周不算进 core_done / core_total。
每周只认四种步：「- code:<课号>」编码课（12-27 起不要了：写着也跳过，不算进度；整周只有它的那周不列）、「- ai:<课号>」AI 课、「- wf:<id> 说明（分钟）」工作流实战、「- iv:<id> 说明（分钟）」面试题。
默认分钟：ai 25、wf/iv 30；课笔记里写了 min 就用它。今天的清单：最多 3 步，时间够了就停（周一到周五 60 分钟，周六日 90）；
当天第一次打开就定下来（route-today.json），做完一步不再补，隔天重挑。只有 open_day 会存，status 只读。
完成：AI 课看训练进度，wf/iv 手动打勾（存在 route-checks.json）。课还没写好的步算「待补」，跳过、不当下一步。
wf 是项目步（用户 11-29：Wayfinder 先停，项目以本机工作台为主）：id 以 pj 开头的对应练习场里「<id>-名字」那个实验，
链到 #/project?id=<id>，实验检查绿了就算做完；实验还没出算待补。别的 wf 照旧手动打勾。
第一个周头之前的步进 stray，不算数。"""
import json
import os
import re
import threading
from datetime import date
from pathlib import Path

from workbench.config import learning_dir

from workbench import code_course, lessons
from workbench.schedule_edit import _write_atomic

FILE = "学习路线.md"
WEEK = re.compile(r"^## 第(\d+)周\s*[｜|]\s*(.+?)\s*[｜|]\s*(\d{4}-\d{2}-\d{2})\s*$")
GOAL = re.compile(r"^目标[：:]\s*(.+)$")
SHORT = re.compile(r"^短名[：:]\s*(.+)$")
STEP = re.compile(r"^- (code|ai|wf|iv):([A-Za-z0-9-]+)\s*(.*)$")  # 课号只认字母数字和横线，后面紧跟中文标点也不会粘上
MINS = re.compile(r"[（(](\d+)[）)]\s*$")
YT_LINK = re.compile(r"(?:https?://)?youtu\.be/([A-Za-z0-9_-]{11})")
TS_START = re.compile(r"(\d{1,2}):(\d{2})(?::(\d{2}))?\s*[–—-]")
DEFAULT_MIN = {"code": 60, "ai": 25, "wf": 30, "iv": 30}
BUDGET_WEEKDAY, BUDGET_WEEKEND, MAX_TODAY_STEPS = 60, 90, 3
_LOCK = threading.Lock()  # shortcut: 只防同一个进程里的请求同时存，工作台要是开多个进程再换文件锁


def _video_url(note: str) -> str:
    """从 wf:vNN 说明里提取 YouTube 片段直达链接（含起始秒数），让学习页一键直达。"""
    m = YT_LINK.search(note or "")
    if not m:
        return ""
    vid = m.group(1)
    t = TS_START.search(note)
    if not t:
        return f"https://youtu.be/{vid}"
    a, b, c = int(t.group(1)), int(t.group(2)), int(t.group(3)) if t.group(3) is not None else None
    sec = a * 3600 + b * 60 + c if c is not None else a * 60 + b
    return f"https://youtu.be/{vid}?t={sec}" if sec > 0 else f"https://youtu.be/{vid}"


def _video_title(note: str) -> tuple[str, str]:
    """路线里写的是「看《片名》链接 片段 A–B：要点」：标题只留片名和要点，链接和片段另放（片段给学习页做成小标签）"""
    m = re.search(r"\s*" + YT_LINK.pattern + r"\s*([^：]*)：\s*", note)
    if m:
        return note[:m.start()] + "：" + note[m.end():], m.group(2).strip()
    # 没冒号：「片段 A–B 要点 + C–D 要点」，每段时间后面直接跟要点
    m = re.search(r"\s*" + YT_LINK.pattern + r"\s*", note)
    head, tail = (note[:m.start()], note[m.end():]) if m else (note, "")
    rng = r"\d{1,2}:\d{2}(?::\d{2})?\s*[–—-]\s*\d{1,2}:\d{2}(?::\d{2})?"
    clips = re.findall(rng, tail)
    if not clips:
        return (head + " " + tail).strip(), ""
    points = [p.strip(" +") for p in re.split(rng, re.sub(r"^片段\s*", "", tail))]
    points = "、".join(p for p in points if p)
    return head + ("：" + points if points else ""), "片段 " + " + ".join(clips)


def path(cfg) -> Path | None:
    root = learning_dir(cfg)
    return root / FILE if root else None


def checks_path(cfg) -> Path:
    return Path(cfg.db_path).with_name("route-checks.json")


def _json(p: Path):
    """坏了一律抛 ValueError：嵌套太深时 json 抛的是 RecursionError，不转就成了 500"""
    try:
        return json.loads(p.read_text(encoding="utf-8-sig"))
    except RecursionError:
        raise ValueError(f"{p.name} 嵌套太深") from None


def _checks(cfg, strict: bool = False) -> dict:
    """strict（打勾前读）：还没有文件才当空；读不了抛 OSError、坏了抛 ValueError，不能当空再整份覆盖。"""
    try:
        d = _json(checks_path(cfg))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        if strict:
            raise
        return {}
    if not isinstance(d, dict):
        if strict:
            raise ValueError("route-checks.json 不是一个对象")
        return {}
    return d


def today_path(cfg) -> Path:
    return Path(cfg.db_path).with_name("route-today.json")


def saved_today(cfg) -> dict | None:
    """存着的那天的清单 {day, ids}；还没有是 None。读不了抛 OSError，坏了抛 ValueError。"""
    try:
        d = _json(today_path(cfg))
    except FileNotFoundError:
        return None
    if not (isinstance(d, dict) and isinstance(d.get("day"), str) and isinstance(d.get("ids"), list) and all(isinstance(i, str) for i in d["ids"])):
        raise ValueError("route-today.json 不是 {day, ids}")
    return d


def _valid(day: str) -> bool:
    try:
        date.fromisoformat(day)
    except ValueError:
        return False
    return True


def _scan(text: str) -> tuple[list[dict], list[str], list[str]]:
    weeks, stray, dup, seen = [], [], [], set()
    for ln in text.splitlines():
        ln = ln.strip()
        if (m := WEEK.match(ln)) and _valid(m[3]):  # 周头日期写错（2-30）就不当周头，别让整页 500（12-01 审计）
            weeks.append({"n": int(m[1]), "title": m[2], "start": m[3], "goal": "", "short": "",
                          "optional": m[2].startswith("选学"), "steps": []})
        elif weeks and not weeks[-1]["steps"] and not weeks[-1]["goal"] and (m := GOAL.match(ln)):
            weeks[-1]["goal"] = m[1].strip()
        elif weeks and not weeks[-1]["steps"] and not weeks[-1]["short"] and (m := SHORT.match(ln)):
            weeks[-1]["short"] = m[1].strip()
        elif m := STEP.match(ln):
            kind, lid, rest = m.groups()
            if not weeks:
                stray.append(lid)  # 不进 seen，周里再写同一课照样算
                continue
            if lid in seen:
                dup.append(lid)
                continue
            seen.add(lid)
            mm = MINS.search(rest) if kind in ("wf", "iv") else None
            note = rest[:mm.start()].strip() if mm else rest.strip() if kind in ("wf", "iv") else ""
            weeks[-1]["steps"].append({"kind": kind, "id": lid, "week": weeks[-1]["n"], "note": note,
                                       "min": int(mm[1]) if mm else None})
    return weeks, stray, dup


def toggle(cfg, sid: str, day: date, done: bool | None = None) -> bool:
    """wf/iv 步打勾或取消；给了 done 就设成那个值（已经是就不写文件），不给就切换。返回之后是不是打了勾。不是路线里的 wf/iv 步抛 KeyError。"""
    if done is not None and not isinstance(done, bool):
        raise TypeError("done 必须是布尔值")
    with _LOCK:
        if path(cfg) is None:
            raise KeyError(sid)
        try:
            weeks = _scan(path(cfg).read_text(encoding="utf-8-sig"))[0]
        except FileNotFoundError:
            weeks = []
        if not any(s["id"] == sid and s["kind"] in ("wf", "iv") for w in weeks for s in w["steps"]):
            raise KeyError(sid)
        d = _checks(cfg, strict=True)
        was = sid in d
        on = (not was) if done is None else done
        if on != was:
            d.pop(sid, None)
            if on:
                d[sid] = day.isoformat()
            _write_atomic(checks_path(cfg), json.dumps(d, ensure_ascii=False, indent=1), False)
        return on


def _empty(error: str) -> dict:
    return {"error": error, "weeks": [], "steps": [], "stray": [], "done": 0, "total": 0, "core_done": 0, "core_total": 0, "next": None, "week": None,
            "stuck": False, "missing": [], "dup": [], "today": [], "today_done": False, "budget": 120,
            "code": {"passed": 0, "total": 0, "labs": 0, "levels": []},
            "feedback": {"ahead": 0, "hard": [], "passed": 0, "peeked": 0}}


def _feedback(weeks: list[dict], flat: list[dict], code: dict, exps: list[dict], cfg, today: date) -> dict:
    """首页路线卡底下的「反馈」（用户 11-28）：只用真记录，不说落后。
    ahead：第 1 周还没开始就做完的步数；hard：先猜后看第一次猜错 ≥2 题的课（最多 4 个）；
    passed / peeked：过关的编码课里，有几课看过答案。"""
    first = min(date.fromisoformat(w["start"]) for w in weeks)
    st = code_course._state(cfg)
    hard = sorted(({"id": k, "title": code[k]["title"], "wrong": len(v.get("wrong") or [])}
                   for k, v in st.items() if k in code and isinstance(v, dict) and len(v.get("wrong") or []) >= 2),
                  key=lambda x: -x["wrong"])[:4]
    passed = {k for k, l in code.items() if l.get("status") == "passed"}
    return {"ahead": sum(s["done"] for s in flat) if today < first else 0, "hard": hard, "passed": len(passed),
            "peeked": len({e.get("lesson") for e in exps if e.get("peeked") and e.get("lesson") in passed})}


def _pick(flat: list[dict], ids: list[str], ticked, budget: int) -> tuple[list[dict], list[str]]:
    """今天的清单：返回（要显示的步，要存的课号）。ids 是今天存过的，没存过是空的。
    存过的照旧，做完也不补；没做完就从路线里删掉、换掉的，拿掉几步最多补几步。
    还在路线里、只是课的笔记暂时读不到的先不显示，位置留着；一步都显示不了就临时另挑，不存。"""
    live = {s["id"] for s in flat}
    if not any(i in live for i in ids):
        ids = []
    plan = [s for s in flat if s["id"] in ids and (s["ready"] or s["done"])]
    gone = [i for i in ids if i not in live and not ticked(i)]
    room, used, new = len(gone) or (0 if plan else MAX_TODAY_STEPS), sum(s["min"] for s in plan), []
    for s in flat:
        if len(new) >= room or ((plan or new) and used >= budget):
            break
        if s["ready"] and not s["done"] and s["id"] not in ids:
            new.append(s)
            used += s["min"]
    keep = ids if ids and not gone else [i for i in ids if i not in gone] + [s["id"] for s in new]
    return [s for s in flat if s in plan or s in new], keep


def status(cfg, exps: list[dict], today: date | None = None) -> dict:
    """只读：今天的清单存过就用存的，没存过现算，不存。exps：practice.list_all 的结果，编码课列课时要用。"""
    today = today or date.today()
    try:
        d = saved_today(cfg)
    except (OSError, ValueError):
        d = None
    return _build(cfg, exps, today, d)[0]


def open_day(cfg, exps: list[dict], today: date | None = None) -> dict:
    """和 status 一样，另外把今天的清单定下来。存不了、文件正被占着都照样显示；坏的改名留底（只留最近一份）再重新存。打勾记录读不出来时只显示、不存。"""
    with _LOCK:
        today, p, d = today or date.today(), today_path(cfg), None
        try:
            d = saved_today(cfg)
        except OSError:
            return _build(cfg, exps, today, None)[0]
        except ValueError:
            try:
                os.replace(p, p.with_name(p.name + ".bad"))
            except OSError:
                return _build(cfg, exps, today, None)[0]
        out, ids = _build(cfg, exps, today, d)
        if ids and d != (new := {"day": today.isoformat(), "ids": ids}):
            try:
                _write_atomic(p, json.dumps(new, ensure_ascii=False), False)
            except OSError:
                pass  # 下次打开再存
        return out


def _build(cfg, exps: list[dict], today: date, saved: dict | None) -> tuple[dict, list[str]]:
    """返回（给页面的整份，今天要存的课号；没有要存的是空的）"""
    if path(cfg) is None:
        return _empty("先在配置中填写 vault_dir，再在库里写 04-AI学习/学习路线.md"), []
    try:
        weeks, stray, dup = _scan(path(cfg).read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        where = "在地图进度文件旁写 " if cfg.manage_schedule is True and cfg.map_progress_json else "在库里写 04-AI学习/"
        return _empty(f"还没有学习路线：{where}{FILE}"), []
    if not weeks:
        return _empty("学习路线里没有认得的周头（## 第N周 ｜ 标题 ｜ YYYY-MM-DD）"), []
    had = [bool(w["steps"]) for w in weeks]
    for w in weeks:
        w["steps"] = [s for s in w["steps"] if s["kind"] != "code"]
    weeks = [w for w, h in zip(weeks, had) if w["steps"] or not h]
    if not weeks:
        return _empty("学习路线里只有编码课，没有别的步"), []
    code = {l["id"]: l for l in code_course.list_all(cfg, exps)}
    done_ai, sure = lessons._done(cfg), True
    try:
        checked = _checks(cfg, strict=True)
    except (OSError, ValueError):
        checked, sure = {}, False  # 当没打过勾算的，别定成今天的清单
    for w in weeks:
        for s in w["steps"]:
            k, lid = s["kind"], s["id"]
            s.update(tag="", href="")
            if k == "ai":
                try:
                    l = lessons.get(lid, cfg)
                    s.update(ready=True, title=l["title"], min=l.get("min") or DEFAULT_MIN[k])
                except (lessons.NotReady, lessons.BadNote, OSError):
                    s.update(ready=False, title=lid, min=DEFAULT_MIN[k])
                s.update(done=bool(done_ai.get(lid)), href=f"#/lesson?id={lid}")
            elif k == "wf" and lid.startswith("pj"):
                lab = next((e for e in exps if e["id"].startswith(lid + "-")), None)
                s.update(ready=lab is not None, title=s["note"] or lid, min=s["min"] or DEFAULT_MIN[k],
                         done=lid in checked or bool(lab and lab.get("done") and not lab.get("redo")), href=f"#/project?id={lid}")
            else:
                vurl = _video_url(s["note"]) if k == "wf" else ""
                s.update(ready=True, title=s["note"] or lid, done=lid in checked, min=s["min"] or DEFAULT_MIN[k])
                if vurl:
                    s["video_url"] = vurl
                    s["title"], s["clip"] = _video_title(s["note"])
        steps = w["steps"]
        w["done"], w["total"] = sum(s["done"] for s in steps), len(steps)
        w["min_plan"], w["min_done"] = sum(s["min"] for s in steps), sum(s["min"] for s in steps if s["done"])
        w["by_kind"] = {k: [sum(s["min"] for s in steps if s["kind"] == k and s["done"]), sum(s["min"] for s in steps if s["kind"] == k)]
                        for k in DEFAULT_MIN}
    flat = [s for w in weeks for s in w["steps"]]
    budget = BUDGET_WEEKEND if today.weekday() >= 5 else BUDGET_WEEKDAY
    plan, ids = _pick(flat, saved["ids"] if saved and saved["day"] == today.isoformat() else [],
                      lambda i: done_ai.get(i) or i in checked or any(e["id"].startswith(i + "-") and e.get("done") and not e.get("redo") for e in exps), budget)
    # 先走完今天的清单：当天在前面插进来的新课，不把「下一步」带到清单外面
    nxt, done = next((s for s in plan + flat if s["ready"] and not s["done"]), None), sum(s["done"] for s in flat)
    # 编码能力（11-30 审查）：和 #/code 路线图同一份——整门编码课的全部课、全部级，不只路线里排到的那些
    levels = [{"n": v["n"], "passed": v["n_passed"], "total": len(v["lessons"])} for v in code_course.levels(cfg, exps)]
    core = [w for w in weeks if not w["optional"]]
    return {"weeks": weeks, "steps": flat, "stray": stray, "done": done, "total": len(flat), "next": nxt,
            "core_done": sum(w["done"] for w in core), "core_total": sum(w["total"] for w in core),
            "week": nxt["week"] if nxt else None,
            "stuck": nxt is None and done < len(flat),  # 没走完，但剩下的课都还没写
            "missing": [s["id"] for s in flat if not s["ready"]], "dup": dup, "today": plan,
            # 清单里暂时读不到、没显示出来的步也得做完才算
            "today_done": bool(plan) and all(s["done"] for s in flat if s["id"] in ids or s in plan), "budget": budget,
            "code": {"passed": sum(l["status"] == "passed" for l in code.values()), "total": len(code),
                     "labs": sum(bool(e.get("done")) for e in exps), "levels": levels},
            "feedback": _feedback(weeks, flat, code, exps, cfg, today)}, ids if sure else []
