"""Create first-run files only from the interactive launcher."""
import json
import os
import shutil
import sqlite3
import time as clock
from contextlib import chdir, closing
from datetime import date, datetime, time, timedelta
from pathlib import Path
from uuid import uuid4

from workbench import config, freereps, french_daily, log, radar, route, schedule
from workbench.gym import body, plan, rules, store
from workbench.schedule_edit import _write_atomic

COURSES = {
    "云图入门": ["辨认云层", "画一张云图", "预测降雨"],
    "纸桥设计": ["折叠结构", "桥面承重", "记录形变"],
    "声音地图": ["采样与标注", "标出声源", "制作导览"],
}
FEED = {
    "learning": ("听写卡片", "把错过的词放进明天的听写清单"),
    "pkm": ("便签拼图", "用共同的关键词串起零散笔记"),
    "creator": ("镜头速记", "在分镜旁标出每个镜头需要的道具"),
    "ui_design": ("配色练习", "试试看哪些颜色放在一起更容易读"),
    "workbench": ("计划沙盘", "移动任务前先看看哪些时间会冲突"),
}


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8") as file:
        file.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2))


def library(vault, today, demo, training=None):
    monday = today - timedelta(days=today.weekday())
    days = {}
    if demo:
        training = training or training_days(today, False)
        for i in range(7):
            day = monday + timedelta(days=i)
            training_day = training.get(day)
            days[str(day)] = {"rows": [
                ["09:00", "10:00", list(COURSES)[i % 3], "class"],
                ["10:30", "11:30", "整理观测笔记", "proj"],
                ["14:00", "15:30", "制作纸桥模型", "proj"],
                ["17:00", "18:00", f"健身：第 {training_day} 天" if training_day else "公园散步", "must"],
                ["20:00", "20:30", "法语：问路练习", "flex"],
            ]}
    write(vault / "日程.json", {"updated": datetime.combine(today, datetime.min.time()).astimezone().isoformat(),
                              "days": days})
    names = list(COURSES) if demo else list(COURSES)[:1]
    write(vault / "课程" / "课程权重.md", "| 课程 | 代码 | 权重 | 资料在哪 |\n|---|---|---|---|\n"
          + "".join(f"| {name} | C{i+1} | {3-i} | 课程/{name} |\n" for i, name in enumerate(names)))
    for i, name in enumerate(names):
        chapters = COURSES[name]
        exam = today + timedelta(days=7 + i * 4)
        head = f"---\n考试: {exam}\n---\n" if demo else ""
        checks = [f"- [{'x' if demo and j <= i // 2 else ' '}] {c}" for j, c in enumerate(chapters)]
        write(vault / "课程" / name / "复习进度.md", head + "\n".join(checks) + "\n")
    write(vault / "04-AI学习" / "学习路线.md", f"""## 第1周 ｜ 让回答更具体 ｜ {monday}
目标：用同一道题比较两种提问方式
- wf:ask 写下一个想解决的问题（10）
- wf:context 补上背景和限制条件（20）
- iv:compare 比较两次回答的差别（15）
## 第2周 ｜ 验证回答 ｜ {monday + timedelta(days=7)}
- wf:check 找出需要核实的数字（15）
- iv:source 用自己的话解释依据（20）
""")
    return dict(vault_dir=str(vault), vault_name=vault.name, schedule_json=str(vault / "日程.json"),
                courses_dir=str(vault / "课程"), db_path="data/workbench.db")


# 训练表和当天记录共用日期、轮次。以今天为锚点，每七天排三节。
EXPRESSIONS = [
    ("请问，去公园怎么走？", "Excusez-moi, comment aller au parc ?"),
    ("过桥后往左转。", "Tournez à gauche après le pont."),
    ("步行需要多久？", "Combien de temps faut-il à pied ?"),
    ("我们在喷泉旁见吧。", "On se retrouve près de la fontaine."),
    ("我想借一把伞。", "Je voudrais emprunter un parapluie."),
    ("谢谢你带路。", "Merci de me montrer le chemin."),
]


def training_days(today, finished):
    monday = today - timedelta(days=today.weekday())
    days = [monday + timedelta(days=i) for i in range(-56, 7)]
    dates = [d for d in days if (d - today).days % 7 in (0, 2, 4)]
    if finished:
        dates.remove(today - timedelta(days=7))  # 上周两次，本日练完后最近八天共三次
    anchor = dates.index(today)
    return {d: (i - anchor + 2) % 5 + 1 for i, d in enumerate(dates)}


def workout(db, day, n):
    """第 n 天计划里的全部动作，接着上次往上练：次数先从中间做到上限，再加一档重量。"""
    known = rules.load_exercises()
    deload = plan.is_deload(db, day)
    sets = []
    for item in (it for group in rules.load_split()["days"][n - 1]["groups"] for it in group):
        move = known[item["id"]]
        low, high = item.get("reps") or (8, 15)  # 「力竭」没有次数区间
        middle = (low + high) // 2
        last = store.history(db, move.id, limit=1, before=day)
        if move.equipment == "bodyweight":
            weight, reps = 0, min(last[0][0].reps + 1, high) if last else low
        elif not last:
            weight, reps = move.step_kg * (10 if move.kind == "compound" else 5), middle
        elif last[0][0].reps < high:
            weight, reps = last[0][0].weight, high
        else:
            weight, reps = last[0][0].weight + move.step_kg, middle
        if deload and last:
            weight, reps = last[0][0].weight, middle
        count = (item["sets"] + 1) // 2 if deload else item["sets"]
        sets += [store.SetLog(move.id, i + 1, weight, reps, False) for i in range(count)]
    return deload, sets


def training_history(db, today, training, finished):
    """八周：练满六周后，规则自己排出一周减量，再正常练一周。"""
    for day, n in training.items():
        if day < today or (day == today and finished):
            store.log_session(db, day, f"d{n}", *workout(db, day, n))
            store.finish(db, day)


def body_history(db, now):
    today = now.date()
    start = today - timedelta(days=29)
    body.set_goal(db, dict(height_cm=175, age=30, sex="male", start_day=start, start_kg=80,
                           target_lo=74, target_hi=76, end_day=start + timedelta(days=100), bottle_ml=500))
    samples = []
    for i in range(30):
        day = start + timedelta(days=i)
        hour = now.hour if day == today else 23
        steps = min(8000 + 500 * (i % 5), max(1, hour - 6) * 600)
        water = min(4 + i % 2, max(1, (hour - 3) // 3))
        body.log_weight(db, day, round(80 - i / 20, 1))
        for _ in range(water):
            body.add_water(db, day, 500)
        at = datetime.combine(day, time(hour)).astimezone().isoformat()
        wake = datetime.combine(day, time(min(6, hour)))
        bedtime = wake - timedelta(minutes=420 + (i % 3) * 30)
        samples.extend([
            (f"steps-{day}", "steps", at, at, steps),
            (f"activity-{day}", "active_kcal", at, at, steps // 20),
            (f"sleep-{day}", "sleep_min", bedtime.astimezone().isoformat(), wake.astimezone().isoformat(), 0),
        ])
    with db:
        db.executemany(freereps.UPSERT, samples)
        body.recompute_daily(db, {start + timedelta(days=i) for i in range(30)})


def learning_history(cfg, today):
    cards = [dict(id=f"demo-{i}", date=str(today - timedelta(days=i)), time="09:00", zh=zh, fr=fr)
             for i, (zh, fr) in enumerate(EXPRESSIONS, 1)]
    write(cfg.db_path.with_name("french-expressions.jsonl"),
          "".join(json.dumps(card, ensure_ascii=False) + "\n" for card in cards))
    yesterday = today - timedelta(days=1)
    for card in french_daily.today(cfg, yesterday)["cards"]:
        french_daily.grade(cfg, card["id"], "good", yesterday)
    for step in ("ask", "context"):
        route.toggle(cfg, step, today - timedelta(days=1), done=True)


def schedule_history(cfg, now):
    today = now.date()
    days = schedule.schedule_data(cfg)[0]["days"]
    elapsed = [(date.fromisoformat(day), row) for day, entry in days.items() for row in entry["rows"]
               if day < str(today) or (day == str(today) and row[1] <= now.strftime("%H:%M"))]
    # 固定留一件可补勾的事。周一早晨可能还没有到点的安排。
    missed = next((r for r in elapsed if r[1][3] in ("flex", "proj")), None)
    with closing(log.connect(log.path_for(cfg))) as db:
        for day, row in elapsed:
            if (day, row) != missed:
                log.add(db, "done", row[2], day, start=row[0])
        log.add(db, "question", "怎样从云层的边缘判断它在上升还是消散？", today, course="云图入门")

    pending = [row for row in days[str(today)]["rows"] if row[1] > now.strftime("%H:%M")]
    if missed is None:
        pending = [r for r in pending if r[2] != "整理观测笔记"]
    write(cfg.db_path.with_name("demo-pending.json"), pending)


def advance_demo(root, now):
    """同一天再开，只补首次生成后刚到点且原样保留的安排，不重勾手工撤销的记录。"""
    data = root / "data"
    path = data / "demo-pending.json"
    today = now.date()
    try:
        pending = json.loads(path.read_text(encoding="utf-8"))
        schedule_file = root / "演示库" / "日程.json"
        rows = json.loads(schedule_file.read_text(encoding="utf-8-sig"))["days"][str(today)]["rows"]
    except (OSError, ValueError, KeyError, TypeError):
        return
    if not isinstance(pending, list) or not isinstance(rows, list) or not all(
            isinstance(r, list) and len(r) == 4 and all(isinstance(s, str) for s in r) for r in pending):
        return
    due = [r for r in pending if r[1] <= now.strftime("%H:%M")]
    if not due:
        return
    with closing(log.connect(data / "log.db")) as db:
        for row in due:
            if row not in rows:
                continue
            if row[2].startswith("健身："):
                with closing(store.connect(data / "workbench.db")) as gym:
                    if store.sessions_on(gym, today):
                        continue
                    n = rules.pick_day(row[2], None)["n"]
                    store.save_session(gym, today, f"d{n}", *workout(gym, today, n), finish=True)
            log.add(db, "done", row[2], today, start=row[0])
    _write_atomic(path, json.dumps([r for r in pending if r not in due], ensure_ascii=False), False)


def linked(path):
    return path.is_symlink() or path.is_junction()


def rename(old, new):
    """杀毒软件扫新文件时会占住目录一小会儿，多试几次。"""
    for left in range(20, -1, -1):
        try:
            old.rename(new)
            return
        except PermissionError:
            if not left:
                raise SystemExit(f"演示文件夹 {old} 正被别的程序占用。请关掉打开它的窗口再试。") from None
            clock.sleep(0.25)


def demo(root, today, at=None):
    """在 .demo 里另起目录建，建完才改名成当天的目录。只动 .demo 里直接放着的、不是链接的东西。"""
    home = root.parent.absolute()
    root = home / root.name
    lock = home / "演示.lock"
    for path in (home, lock, root, root / "data", root / "演示库"):
        if linked(path):
            raise SystemExit(f"{path} 是链接，演示不会写进链接指向的地方。请把它移走再试。")
    home.mkdir(parents=True, exist_ok=True)
    now = datetime.combine(today, at or datetime.now().time()).astimezone()
    # 借 SQLite 的文件锁排队：窗口被关掉，系统会自动放开。拿到锁时还在的半成品都没人在建了。
    with closing(sqlite3.connect(lock, timeout=120, isolation_level=None)) as queue:
        try:
            queue.execute("BEGIN EXCLUSIVE")
        except sqlite3.OperationalError:
            raise SystemExit("另一个窗口还在准备演示。请等它打开，或者关掉它再试。") from None
        for left in home.glob(".building-*"):
            if left.is_dir() and not linked(left) and left.resolve().parent == home.resolve():
                shutil.rmtree(left, ignore_errors=True)
        if (root / ".workbench-test").is_file() and (root / "data/config.json").is_file():
            with chdir(root):  # 训练计划按当前目录找，和演示服务读同一份
                advance_demo(root, now)
            return
        if root.exists():
            aside = home / f"旧-{root.name}-{uuid4().hex[:8]}"
            rename(root, aside)
            print(f"上次的演示没有建完，已改名为 {aside.name}，现在重新建一份。")
        build = home / f".building-{uuid4().hex[:8]}"
        build_demo(build, root, today, now)
        rename(build, root)


def build_demo(root, final, today, now):
    data = root / "data"
    root.mkdir()
    finished = now.hour >= 18
    training = training_days(today, finished)
    cfg = library(root / "演示库", today, True, training)
    cfg["manage_schedule"] = True
    cfg["radar_domains"] = {key: {"github": ["topic:demo"]} for key in FEED}
    write(data / "config.json", {k: v.replace(str(root), str(final)) if isinstance(v, str) else v for k, v in cfg.items()})
    local = config.from_raw(cfg.copy())
    local.db_path = root / local.db_path
    schedule_history(local, now)
    learning_history(local, today)
    with chdir(root), closing(body.connect(local.db_path)) as db:
        training_history(db, today, training, finished)
        body_history(db, now)
    with closing(radar.connect(data / "radar.db")) as db:
        for i, (key, (name, text)) in enumerate(FEED.items()):
            item = dict(id=f"gh:demo/{key}", source="github", title=name, desc=text,
                        url=f"https://example.invalid/{key}", ai_related=True, score=90-i,
                        metric_value=340-i*30, metric_total=950-i*50, estimated=False)
            radar.save_domain_day(db, key, str(today), [item], started_at=now.isoformat())
            radar.save_picks(db, key, {"picks": [{"id": item["id"], "pick_reason": f"试用「{name}」，给今天的任务换一种做法。"}]}, now=now)
            radar.save_analysis(db, item["id"], {"one_liner": text, "tags": []}, now=now)
    (root / ".workbench-test").touch(exist_ok=False)


def computer_zone():
    """Windows ICU maps Windows time zone IDs to IANA names, including DST."""
    import ctypes

    key = os.environ.get("WORKBENCH_ZONE")
    if key:
        try:
            result = ctypes.create_unicode_buffer(128)
            status = ctypes.c_int()
            convert = ctypes.CDLL("icu").ucal_getTimeZoneIDForWindowsID
            if convert(key, -1, None, result, len(result), ctypes.byref(status)) and status.value <= 0:
                return result.value
        except (AttributeError, OSError):
            pass
    # Older Windows without ICU. No calendar is configured on first run.
    print("未能识别时区名称，先用电脑当前时差。同步日历前请在配置中填写所在城市的时区。")
    return datetime.now().astimezone().strftime("UTC%z")


def personal():
    path = Path("data/config.json")
    if path.exists():
        return
    default = Path(os.environ.get("WORKBENCH_DOCUMENTS") or Path.home() / "Documents") / "我的工作台"
    while True:
        answer = input(f"新建资料文件夹，回车用 {default}，或输入新的完整路径：").strip().strip('"').strip()
        if len(answer) > 1 and answer[0] == answer[-1] == "'":  # 只剥成对的，路径里可以有撇号
            answer = answer[1:-1].strip()
        vault = Path(answer or default).expanduser().resolve()
        if vault.is_relative_to(Path(".demo").resolve()):
            print("这里是演示区，请换到其他位置。")
            continue
        try:
            vault.mkdir(parents=True)
            break
        except FileExistsError:
            print("这个位置已存在，请换个新文件夹名，原文件不会改动。")
        except OSError:
            print("无法新建文件夹，请换一个能写入的位置。")
    cfg = library(vault, date.today(), False)
    cfg.update(timezone=computer_zone(), manage_schedule=True,
               map_progress_json=str(vault / "04-AI学习" / "进度.json"))
    write(path, cfg)
    print(f"资料已建在 {vault}，设置保存在 {path}。")


def prepare(choice):
    if choice == "1":
        today = date.today()
        root = Path.cwd() / ".demo" / str(today)
        demo(root, today)
        os.environ["WORKBENCH_TEST_DIR"] = str(root)
        os.environ["WORKBENCH_DEMO"] = "1"
    else:
        personal()
