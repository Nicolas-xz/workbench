import re
from datetime import date
from pathlib import Path

from fastapi.testclient import TestClient

from workbench import api, doctor, weekly

ROOT = Path(__file__).parent.parent


def test_week_id():
    assert weekly.week_id(date(2026, 11, 23)) == "2026-W48"  # 周一
    assert weekly.week_id(date(2027, 1, 1)) == "2026-W53"


def test_weekly_news_is_gone():
    """「本周大事」2026-12-26 拿掉了：接口、体检那项、代码里的地址都不能再有。"""
    t = TestClient(api.app)
    assert not [p for p in t.get("/openapi.json").json()["paths"] if p.startswith("/api/weekly")]
    assert t.get("/api/weekly").status_code == t.get("/api/weekly/refresh").status_code == 404
    assert t.post("/api/weekly/refresh").status_code in (404, 405)  # 没有这个接口时落到静态文件那边，它对 POST 一律回 405
    assert "每周 AI 动态" not in dict(doctor.CHECKS)
    left = [str(p) for d in ("src", "web") for p in (ROOT / d).rglob("*") if p.suffix in (".py", ".js", ".html", ".css") and "api/weekly" in p.read_text(encoding="utf-8")]
    assert left == []


def test_week_page_has_no_nutrition_badge():
    # 本周页当天简报不放营养标签，从标题认数会认错
    src = (ROOT / "web" / "pages" / "week.js").read_text(encoding="utf-8")
    assert re.findall(r"kcal|g prot|L eau", src) == []
