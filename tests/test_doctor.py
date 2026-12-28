import json
from datetime import date, datetime, timedelta

import pytest

import test_digest_gap as gap

from workbench import doctor
from workbench.config import Config


@pytest.fixture
def cfg(tmp_path):
    """最小的一套知识库：每个被读的文件都有一份，格式照工作台认的写。"""
    v = tmp_path / "V"
    files = {
        "01-每日/日程.json": json.dumps({"updated": datetime.now().isoformat(),
                                        "days": {date.today().isoformat(): {"rows": [["08:00", "09:00", "复习", "study"]]}}}),
        "02-课程/数学/复习进度.md": "- [ ] 第一章\n- [x] 第二章\n",
        "02-课程/课程权重.md": "| 课程 | 代码 | 权重 | 资料在哪 |\n|---|---|---|---|\n| 数学 | M1 | 3 | Moodle |\n",
        "04-AI学习/前线训练地图进度.json": json.dumps({"progress": {"done": {}}}),
        "04-AI学习/学习路线.md": "## 第1周 ｜ 起步 ｜ 2026-12-07\n- wf:v01 看一段视频（20）\n",
        "07-个人档案/法语/法语纠错本.md": "## 2026-12-10\n- **il a allé** → **il est allé**：助动词 #règle/etre\n",
        "07-个人档案/法语/法语规则表.md": "- #règle/etre：Auxiliaire être ｜ 助动词 être ｜ Auxiliary être\n",
        **{f"07-个人档案/AI记忆/{n}": "# 示例\n- 一条\n" for n in ("SOUL.md", "USER.md", "MEMORY.md", "我的规则.md")},
    }
    for rel, text in files.items():
        (v / rel).parent.mkdir(parents=True, exist_ok=True)
        (v / rel).write_text(text, encoding="utf-8")
    for d in ("04-AI学习/AI学习课/第02周", "04-AI学习/编码课", "../out", "../练习场"):
        (v / d).mkdir(parents=True, exist_ok=True)
    return Config(v / "01-每日/日程.json", tmp_path / "m.html", v / "02-课程", tmp_path / "data/w.db", "V",
                  map_progress_json=v / "04-AI学习/前线训练地图进度.json", memory_dir=v / "07-个人档案/AI记忆",
                  vault_dir=v, practice_dir=tmp_path / "练习场")


def test_all_pass(cfg, capsys):
    assert doctor.run(cfg) == 0
    out = capsys.readouterr().out
    assert "✗" not in out
    assert "✓ 日程：1 天，今天 1 行" in out
    assert "✓ 法语纠错本：1 天 1 条" in out


def test_new_course_without_items_is_ok(cfg, capsys):
    # 新开一门课、还没写条目，不算坏
    (cfg.vault_dir / "02-课程/数学/复习进度.md").write_text("# 数学\n", encoding="utf-8")
    assert doctor.run(cfg) == 0


@pytest.mark.parametrize("name, breaks", [
    ("法语规则表", lambda v: (v / "07-个人档案/法语/法语规则表.md").unlink()),
    ("日程", lambda v: (v / "01-每日/日程.json").write_text("{坏了", encoding="utf-8")),
    ("AI 学习课", lambda v: (v / "04-AI学习/AI学习课/第02周/w2d1.md").write_text("没有属性区", encoding="utf-8")),
    ("复习进度", lambda v: (v / "02-课程/数学/复习进度.md").write_text("[ ] 前面少了短横\n", encoding="utf-8")),
])
def test_broken_reports_cross(cfg, capsys, name, breaks):
    breaks(cfg.vault_dir)
    assert doctor.run(cfg) == 1
    lines = capsys.readouterr().out.splitlines()
    assert [l for l in lines if l.startswith("✗")] == [next(l for l in lines if l.startswith(f"✗ {name}："))]


def test_todays_list_file_is_reported_but_not_touched(cfg, capsys):
    p = cfg.db_path.parent / "route-today.json"
    p.parent.mkdir(exist_ok=True)
    assert doctor.run(cfg) == 0 and not p.exists()  # 体检只读，不替当天定清单
    p.write_text("{坏", encoding="utf-8")
    capsys.readouterr()
    assert doctor.run(cfg) == 1
    assert "✗ 学习路线：今天的清单 route-today.json 坏了" in capsys.readouterr().out
    assert p.read_text(encoding="utf-8") == "{坏"
    p.rename(p.with_name("route-today.json.bad"))
    assert doctor.run(cfg) == 0 and "route-today.json.bad" in capsys.readouterr().out  # 已经重新存好的，只提一句


@pytest.mark.parametrize("how, says", [("bad", "坏了"), ("busy", "读不了")])
def test_lost_ticks_are_reported_but_not_touched(cfg, capsys, monkeypatch, how, says):
    p = cfg.db_path.parent / "route-checks.json"
    p.parent.mkdir(exist_ok=True)
    text = "{坏" if how == "bad" else "{}"
    p.write_text(text, encoding="utf-8")
    real = type(p).read_text

    def read(self, *a, **k):
        if how == "busy" and self.name == p.name:
            raise PermissionError(f"占着：{self}")
        return real(self, *a, **k)
    with monkeypatch.context() as m:
        m.setattr(type(p), "read_text", read)
        assert doctor.run(cfg) == 1
    out = capsys.readouterr().out
    assert f"✗ 学习路线：打勾记录 data/route-checks.json {says}：修好前，以前打的勾看不到" in out and str(p) not in out
    assert p.read_text(encoding="utf-8") == text


def test_digest_noon_window_and_forward_compatible_receipt(tmp_path):
    gap.put(tmp_path, gap.WEEK[0] - timedelta(days=2))
    gap.lay(tmp_path, gap.WEEK[:-1])
    before = datetime(2026, 12, 27, 11, 59)
    noon = datetime(2026, 12, 27, 12)
    assert "2026-12-19" in gap.bad(tmp_path, before)
    assert "2026-12-26" in gap.bad(tmp_path, noon)
    gap.put(tmp_path, gap.WEEK[-1], extra={"future": True})
    assert "7 天齐全" in doctor._digest(gap.dcfg(tmp_path), now=noon)


def test_digest_note_only_and_persistent_damage_have_distinct_instructions(tmp_path):
    gap.put(tmp_path, gap.D23, daily=False)
    now = datetime(2026, 12, 24, 12)
    msg = gap.bad(tmp_path, now)
    assert "请根据摘要补写 每日/2026-12-23.md" in msg and "补跑" not in msg
    gap.put(tmp_path, gap.D23, receipt=None)
    assert "1 天齐全" in doctor._digest(gap.dcfg(tmp_path), now=now)
    gap.put(tmp_path, gap.D23, unreadable={gap.CC: 1})
    msg = gap.bad(tmp_path, now)
    assert "--day 2026-12-23" in msg and "先补跑" in msg and "补跑后还读不出来" in msg and "原文坏了" in msg and "源文件" in msg


def test_digest_undated_sessions_wording_and_old_receipt_compat(tmp_path):
    now = datetime(2026, 12, 24, 12)
    gap.put(tmp_path, gap.D23, unreadable={gap.BOT: 1}, undated_sessions=2)
    msg = gap.bad(tmp_path, now)
    assert "有 2 个会话整段认不出时间，当天又没读到主人的话，分不清是旧会话还是格式变了" in msg
    assert "源文件" not in msg and "原文坏了" not in msg and "原文损坏" not in msg and "--day 2026-12-23" in msg

    gap.put(tmp_path, gap.D23, unreadable={gap.BOT: 2}, undated_sessions=1)
    msg = gap.bad(tmp_path, now)
    assert "有 1 个会话整段认不出时间" in msg and "读不出来 1 个" in msg and "源文件" in msg

    # 旧回执没有 undated_sessions 字段仍按原格式读
    gap.put(tmp_path, gap.D23, unreadable={gap.BOT: 1})
    msg = gap.bad(tmp_path, now)
    assert "读不出来 1 个" in msg and "先补跑" in msg and "源文件" in msg

    gap.put(tmp_path, gap.D23, undated_sessions=-1)
    assert "回执坏了" in gap.bad(tmp_path, now)
