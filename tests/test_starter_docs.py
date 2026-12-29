import json
import re
from datetime import date
from pathlib import Path

import pytest

from tools.starter import write
from workbench import config, review, route, schedule


@pytest.mark.parametrize("name", ["README.md", "README.zh.md"])
def test_samples(tmp_path, name):
    text = (Path(__file__).parents[1] / name).read_text(encoding="utf-8")
    rows, chapters, steps = re.findall(r"```(?:json|markdown)\n(.*?)```", text, re.S)[:3]
    cfg = config.Config(tmp_path / "日程.json", Path(), tmp_path / "课程", tmp_path / "w.db",
                        "云图", vault_dir=tmp_path)
    write(cfg.schedule_json, rows)
    write(cfg.courses_dir / "云图入门/复习进度.md", chapters)
    write(route.path(cfg), steps)
    assert schedule.load_day(cfg, date(2027, 1, 20))[0].rows[0][2] == "画云图"
    assert review.load_courses(cfg.courses_dir)[0].exam == date(2027, 1, 28)
    assert route.status(cfg, [])["core_total"] == 2
    assert all(key in text for key in json.loads((Path(__file__).parents[1] / "config.example.json").read_text(encoding="utf-8")))
