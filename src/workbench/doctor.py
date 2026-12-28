"""体检：工作台从知识库读的每个文件在不在、用工作台自己的读法能不能读出东西。只读，不改任何文件。

  uv run python -m workbench.doctor     每项一行 ✓ / ✗，有 ✗ 退出码 1
"""
import json
import re
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

from workbench import code_course, french, lessons, map_sync, memory, practice, review, route, schedule
from workbench.config import Config, load_config


class Bad(Exception):
    pass


def _need(p) -> Path:
    if not p:
        raise Bad("config 里没配")
    if not Path(p).exists():
        raise Bad(f"找不到 {p}")
    return Path(p)


def _bad_list(what: str, xs: list[str]) -> None:
    if xs:
        raise Bad(f"{what} {len(xs)} 个：" + "；".join(xs[:5]) + ("……" if len(xs) > 5 else ""))


def _vault(cfg):
    return str(_need(cfg.vault_dir))


def _schedule(cfg):
    _need(cfg.schedule_json)
    data, problem = schedule.schedule_data(cfg)
    if problem:
        raise Bad(problem)
    day, _ = schedule.load_day(cfg, date.today())
    return f"{len(data['days'])} 天，今天 {len(day.rows) if day else 0} 行"


def _courses(cfg):
    files = list(_need(cfg.courses_dir).glob(f"*/{review.FILENAME}"))
    cs = review.load_courses(cfg.courses_dir)
    if not files:
        raise Bad(f"没有一门课有 {review.FILENAME}")
    # load_courses 读不了的那门会悄悄跳过，页面上只是少一门课
    _bad_list("读不出来的课", sorted({p.parent.name for p in files} - {c.name for c in cs}))
    # 新开的课还没写条目是正常的；写了勾选框却一条都认不出才是格式坏了
    by_name = {p.parent.name: p for p in files}
    _bad_list("写了勾选框却一条 - [ ] 也认不出的课", [
        c.name for c in cs
        if not c.items and re.search(r"\[[ xX]\]", by_name[c.name].read_text(encoding="utf-8-sig", errors="replace"))
    ])
    return f"{len(cs)} 门课，{sum(len(c.items) for c in cs)} 项"


def _weights(cfg):
    _need(Path(cfg.courses_dir) / review.WEIGHTS)
    ws = review.load_weights(cfg.courses_dir)
    if not ws:
        raise Bad("表格一行也认不出（| 课程 | 代码 | 权重 | 资料在哪 |）")
    return f"{len(ws)} 门"


def _map(cfg):
    _need(cfg.map_progress_json)
    d = map_sync.read(cfg.map_progress_json)
    if d is None:
        raise Bad("JSON 读不出来，或顶层不是对象")
    return f"过关 {len(d['progress']['done'])} 课"


def _route(cfg):
    _need(route.path(cfg))
    s = route.status(cfg, practice.exps(cfg))
    if s.get("error"):
        raise Bad(s["error"])
    try:
        route._checks(cfg, strict=True)
    except (OSError, ValueError) as e:
        raise Bad(f"打勾记录 data/{route.checks_path(cfg).name} {'读不了' if isinstance(e, OSError) else '坏了'}：修好前，以前打的勾看不到")
    _bad_list("重复写的课", s["dup"])
    _bad_list("写在周头前面的课", s["stray"])
    p = route.today_path(cfg)
    try:
        route.saved_today(cfg)
    except ValueError:
        raise Bad(f"今天的清单 {p.name} 坏了：打开学习页会改名留底、重新存一份")
    bad = p.with_name(p.name + ".bad")
    return f"{len(s['weeks'])} 周 {s['total']} 步，还没备的课 {len(s['missing'])} 个" + (f"（今天的清单坏过，留底在 {bad.name}）" if bad.exists() else "")


def _ai_lessons(cfg):
    files = [p for p in sorted(_need(lessons.notes_dir(cfg)).glob("*/*.md")) if not p.name.startswith("_")]
    bad = []
    for p in files:
        try:
            lessons.get(p.stem, cfg)
        except Exception as e:
            bad.append(f"{p.parent.name}/{p.stem}（{e}）")
    _bad_list("打不开的课", bad)
    return f"{len(lessons.catalog(cfg))} 组 {len(files)} 课"


def _code(cfg):
    _need(code_course.root(cfg))
    files, bad = code_course._files(cfg), []
    for p in files:
        try:
            code_course.get(p.stem, cfg, [])
        except Exception as e:
            bad.append(f"{p.parent.name}/{p.stem}（{e}）")
    lv = code_course.levels(cfg, [])
    bad += [f"{l['id']}/_级.md（没有 title）" for l in lv if not l["title"]]
    _bad_list("读不出来的", bad)
    return f"{len(lv)} 级 {len(files)} 课"


def _french_note(cfg):
    _need(Path(cfg.vault_dir) / french.NOTE)
    days = french._read(cfg)
    if not days:
        raise Bad("一条也认不出（- **错句** → **改法**：原因 #règle/xxx，写在 ## YYYY-MM-DD 下面）")
    return f"{len(days)} 天 {sum(map(len, days.values()))} 条"


def _french_rules(cfg):
    _need(Path(cfg.vault_dir) / french.RULES)
    rules = french.rule_names(cfg)
    if not rules:
        raise Bad("一条也认不出（- #règle/<slug>：法语名 ｜ 中文名 ｜ English）")
    return f"{len(rules)} 条规则"


def _memory(cfg):
    d = _need(cfg.memory_dir)
    for name in memory.FILES.values():
        _need(d / name)
    text, _ = memory.context(cfg), memory.recent(cfg)
    return f"{len(memory.FILES)} 份，开场读 {len(text)} 字，{len(memory.unseen(cfg))} 条改动待看"


def _receipt(path: Path, day: date) -> dict:
    from workbench.memory_digest import SECTIONS

    r = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(r, dict) or r.get("day") != day.isoformat():
        raise ValueError
    for field in ("owner_total", "pages", "replies_omitted"):
        if type(r.get(field)) is not int or r[field] < (1 if field == "pages" else 0):
            raise ValueError
    for field in ("shortened", "dropped", "unreadable"):
        if not isinstance(r.get(field), dict) or any(
            key not in SECTIONS or type(n) is not int or n <= 0 for key, n in r[field].items()
        ):
            raise ValueError
    if "undated_sessions" in r and (type(r["undated_sessions"]) is not int or r["undated_sessions"] < 0):
        raise ValueError
    return r


def _digest(cfg, now: datetime | None = None) -> str:
    """本机中午起昨天到期，此前查前天起往前七天。只查回执和笔记是否存在。"""
    if not cfg.memory_dir:
        return "未配置记忆目录，跳过"
    now = now or datetime.now()
    end = now.date() - timedelta(days=1 if now.hour >= 12 else 2)
    folder = Path(cfg.db_path).parent / "digest_receipts"
    first = None
    try:
        for path in folder.iterdir():
            if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}\.json", path.name):
                try:
                    d = date.fromisoformat(path.stem)
                except ValueError:
                    continue
                if first is None or d < first:
                    first = d
    except FileNotFoundError:
        pass
    except OSError:
        raise Bad("回执目录读不了，请检查数据目录") from None
    if first is None or first > end:
        return "还没有到期的回执，跳过"

    failures, notes = [], []
    count = min((end - first).days + 1, 7)
    for offset in reversed(range(count)):
        day = end - timedelta(days=offset)
        problems = []
        try:
            r = _receipt(folder / f"{day}.json", day)
        except FileNotFoundError:
            problems.append("没有回执")
        except OSError:
            problems.append("回执读不了")
        except (ValueError, RecursionError):
            problems.append("回执坏了")
        else:
            from workbench.memory_digest import BOT
            undated = r.get("undated_sessions", 0)
            for field, reason, unit in (("shortened", "缩短", "条"), ("dropped", "丢了", "条")):
                problems.extend(f"{k} {reason} {n} {unit}" for k, n in r[field].items())
            real_unreadable = False
            for k, n in r["unreadable"].items():
                if k == BOT and undated:
                    problems.append(f"{k} 有 {undated} 个会话整段认不出时间，当天又没读到主人的话，分不清是旧会话还是格式变了")
                    n -= 1
                if n > 0:
                    problems.append(f"{k} 读不出来 {n} 个")
                    real_unreadable = True
            if r["replies_omitted"]:
                notes.append(f"{day} 省了 {r['replies_omitted']} 条助理回复")
            if real_unreadable:
                problems.append("先补跑；补跑后还读不出来，就是原文坏了，请检查该节的源文件")
        rerun = bool(problems)
        if not (Path(cfg.memory_dir) / "每日" / f"{day}.md").is_file():
            problems.append(f"请根据摘要补写 每日/{day}.md")
        if problems:
            command = f"。补跑 uv run python -m workbench.memory_digest --day {day}" if rerun else ""
            failures.append(f"{day} " + "，".join(problems) + command)
    if failures:
        raise Bad("；".join(failures))
    return "；".join([f"{count} 天齐全", *notes])


CHECKS = [
    ("知识库", _vault),
    ("日程", _schedule),
    ("复习进度", _courses),
    ("课程权重", _weights),
    ("训练地图进度", _map),
    ("学习路线", _route),
    ("AI 学习课", _ai_lessons),
    ("编码课", _code),
    ("法语纠错本", _french_note),
    ("法语规则表", _french_rules),
    ("AI 记忆", _memory),
    ("每日整理", _digest),
]


def run(cfg: Config, now: datetime | None = None) -> int:
    ok = True
    for name, fn in CHECKS:
        try:
            message = fn(cfg, now=now) if fn is _digest else fn(cfg)
            print(f"✓ {name}：{message}")
        except Exception as e:
            ok = False
            print(f"✗ {name}：{e if isinstance(e, Bad) else f'{type(e).__name__}: {e}'}")
    return 0 if ok else 1


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(run(load_config()))
