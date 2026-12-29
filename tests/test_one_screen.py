"""一屏检查（tools/check_one_screen.mjs）的浏览器测试：假页面跑真脚本。"""
import json
import os
import re
import subprocess
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

import pytest

from test_check import REPO_ROOT, _run_one_screen, _serve_dynamic, requires_browser

PAGE = """<!doctype html><title>工作台</title><meta name="viewport" content="width=device-width">
<div id="side"></div><main id="app"></main><script>document.querySelector('#app').innerHTML = '<p>好</p>';%s</script>"""


def _check(page, *extra):
    srv, url, _ = _serve_dynamic(lambda _path, _idx: (200, page.encode(), {}))
    try:
        return _run_one_screen(url, settle_ms=200, extra_args=list(extra))
    finally:
        srv.shutdown()
        srv.server_close()


@pytest.mark.browser
@requires_browser
def test_other_posts_still_fail():
    paths = ["/api/plan", "/api/i18n/missing/x"]
    r = _check(PAGE % "".join(f"fetch('{p}', {{method: 'POST'}}).catch(() => {{}});" for p in paths))
    assert r.returncode == 1, r.stdout + r.stderr
    assert all(f"{p}\n" in r.stdout for p in paths), r.stdout
    assert "拦截非 GET 请求 POST" in r.stdout


@pytest.mark.browser
@requires_browser
def test_home_cards_are_measured_after_they_show():
    """首页各卡数据没到时只有占位（.hm[aria-busy=true]）：占位量不出裁切，要等画完再量。"""
    r = _check(PAGE % """
      document.head.insertAdjacentHTML('beforeend', '<style>.hm[aria-busy] .k-card>*{display:none}.k-card{height:40px;overflow:hidden}</style>');
      app.innerHTML = '<div class="hm" aria-busy="true"><div class="k-card"><p style="height:200px">放不下</p></div></div>';
      setTimeout(() => document.querySelector('.hm').removeAttribute('aria-busy'), 1000);""")
    assert r.returncode == 1, r.stdout + r.stderr
    assert "卡片里被裁掉 div.k-card" in r.stdout, r.stdout


def test_radar_domains_redirect_is_not_followed(monkeypatch):
    """测试服把接口跳转到别处（可能是正式工作台）时不跟过去读。不给浏览器：问完接口就因为找不到浏览器停下。"""
    monkeypatch.setenv("ONE_SCREEN_BROWSER", "")
    other, other_url, other_hits = _serve_dynamic(lambda _path, _idx: (200, b'{"domains": []}', {}))
    asked = []

    def handler(path, _idx):
        asked.append(path)
        return (302, b"", {"Location": other_url + path}) if path.startswith("/api/") else (200, PAGE.encode(), {})

    srv, url, _ = _serve_dynamic(handler)
    try:
        r = _run_one_screen(url, extra_args=["--extra", "#/radar"])
        assert "/api/radar/domains" in asked, r.stdout + r.stderr
        assert other_hits["count"] == 0
    finally:
        for s in (srv, other):
            s.shutdown()
            s.server_close()


def _marks(out, route):
    """每种尺寸这一页是 ✓ 还是 ✗，连同它下面写的原因。"""
    got, cur = {}, None
    for line in out.splitlines():
        if line.startswith(("✓", "✗")):
            mark, _, w, hash_ = line.split()[:4]
            cur = int(w.split("×")[0]) if hash_.split("（")[0] == route else None
            if cur:
                got.setdefault(cur, []).append(mark)
        elif cur and line.startswith("    "):
            got[cur].append(line.strip())
    return got


def test_gym_scroll_width_is_the_same_everywhere():
    """页面从多宽起改成往下滑，样式、脚本、一屏检查、产品说明写的是同一个数。"""
    root = Path(__file__).parents[1]
    said = {p: re.search(pat, (root / p).read_text(encoding="utf-8")).group(1) for p, pat in {
        "web/gym.css": r"往下滑 \*/\s*@media \(max-width: (\d+)px\)", "web/gym-view.js": r"narrow = matchMedia\('\(max-width: (\d+)px\)'\)",
        "tools/check_one_screen.mjs": r"GYM_NARROW_MAX = (\d+)", "PRODUCT.md": r"健身页和训练页在 (\d+) 宽及以下"}.items()}
    assert len(set(said.values())) == 1, said


TALL = PAGE % "app.innerHTML = '<div style=\"height:3000px\">长</div>';"


@pytest.mark.browser
@requires_browser
@pytest.mark.parametrize("route", ["#/gym", "#/gym/train"])
def test_gym_may_scroll_only_at_1000_and_below(route):
    """健身页和训练页：1000 宽及以下整页往下滑不算；再宽照旧要一屏。"""
    got = _marks(_check(TALL, "--extra", route).stdout, route)
    assert {w for w, v in got.items() if "✗" in v} == {1440, 1280, 1366, 1180, 1024}, got
    assert all(any("整页要往下滑" in x for x in got[w]) for w in (1440, 1024)), got
    assert {w for w, v in got.items() if set(v) == {"✓"}} == {900, 860, 390, 375}, got


@pytest.mark.browser
@requires_browser
def test_other_pages_still_one_screen_when_narrow():
    """只放健身页和训练页：别的页窄了照样不许往下滑，地址只是开头像的也不放。"""
    for route in ("#/week", "#/gymx"):
        got = _marks(_check(TALL, "--extra", route).stdout, route)
        assert all("✗" in v and any("整页要往下滑" in x for x in v) for v in got.values()) and len(got) == 9, got


@pytest.mark.browser
@requires_browser
@pytest.mark.parametrize("route", ["#/gym", "#/gym/train"])
def test_gym_narrow_still_checks_clipping(route):
    """放的只是「整页往下滑」这一条：窄屏上卡片裁掉内容照样红。"""
    page = PAGE % """
      document.head.insertAdjacentHTML('beforeend', '<style>.k-card{height:40px;overflow:hidden}</style>');
      app.innerHTML = '<div class="k-card"><p style="height:200px">放不下</p></div><div style="height:3000px">长</div>';"""
    got = _marks(_check(page, "--extra", route).stdout, route)
    for w in (900, 390):
        assert "✗" in got[w] and any("卡片里被裁掉" in x for x in got[w]) and not any("整页要往下滑" in x for x in got[w]), got


_WEB_DIR = REPO_ROOT / "web"
_MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".png": "image/png",
}


def _radar_item(slug, title, score):
    return {
        "id": f"gh:acme/{slug}", "source": "github", "title": f"acme/{slug}",
        "one_liner": title, "desc": f"{title}的简要说明", "url": f"https://github.com/acme/{slug}",
        "author_name": "acme", "handle": None, "lang": "Python", "posted_at": None,
        "score": score, "rank": 1, "rank_prev": 2, "is_new": False, "streak_days": 2,
        "is_read": False, "saved_to_topic": False, "queued_for_deep_dive": False,
        "has_deep_dive": False, "cover_kind": "none", "cover_url": None, "avatar_url": None,
        "spark": [2, 3, 4, 7, 11, 17, 26],
        "metric": {"kind": "stars_week", "value": 120, "total": 1200, "estimated": False},
    }


_RADAR_DOMAINS = json.dumps({
    "date": "2026-12-26",
    "as_of": "2026-12-26T08:10:00+01:00",
    "stale": False,
    "top": {"domain": "ai_product", "id": "gh:acme/lead"},
    "domains": [
        {"id": "ai_product", "name": "AI 产品", "note": None, "items": [_radar_item("lead", "头图示例项目", 98), _radar_item("ai1", "模型工具示例", 88)]},
        {"id": "creator", "name": "自媒体短视频", "note": None, "items": [_radar_item("cr1", "剪辑脚本示例", 86)]},
        {"id": "learning", "name": "学习方法", "note": None, "items": [_radar_item("ln1", "间隔复习示例", 84)]},
        {"id": "pkm", "name": "知识管理", "note": None, "items": [_radar_item("pk1", "双链笔记示例", 82)]},
    ],
}, ensure_ascii=False).encode("utf-8")

_RADAR_DAYS = json.dumps({
    "today": "2026-12-26",
    "latest": "2026-12-26",
    "days": [{"day": "2026-12-26", "total": 5, "unread": 5}],
}).encode("utf-8")


def _run_radar_check(mode, *, render_wait_ms=None, settle_ms=None, timeout=120):
    stop = threading.Event()

    def handler(raw_path, _idx):
        p = urlsplit(raw_path).path
        if p == "/api/events":
            return 200, b"retry: 60000\n\n", {"Content-Type": "text/event-stream"}
        if p == "/api/version":
            return 200, b'{"web":"test"}', {"Content-Type": "application/json"}
        if p == "/api/radar/days":
            return 200, _RADAR_DAYS, {"Content-Type": "application/json"}
        if p == "/api/radar/domains":
            if mode == "slow":
                stop.wait(1.5)
                return 200, _RADAR_DOMAINS, {"Content-Type": "application/json"}
            if mode == "hang":
                stop.wait(30)
                return 503, b"{}", {"Content-Type": "application/json"}
            if mode == "500":
                return 500, b'{"detail":"\xe5\x89\x8d\xe6\xb2\xbf\xe6\x8e\xa5\xe5\x8f\xa3\xe6\x8a\xa5\xe9\x94\x99"}', {"Content-Type": "application/json"}
            return 200, _RADAR_DOMAINS, {"Content-Type": "application/json"}
        if p.startswith("/api/"):
            return 404, b"{}", {"Content-Type": "application/json"}
        rel = "index.html" if p == "/" else p.lstrip("/")
        target = (_WEB_DIR / rel).resolve()
        if not str(target).startswith(str(_WEB_DIR.resolve())) or not target.is_file():
            return 404, b"not found", {"Content-Type": "text/plain; charset=utf-8"}
        return 200, target.read_bytes(), {"Content-Type": _MIME.get(target.suffix, "application/octet-stream")}

    srv, url, _ = _serve_dynamic(handler)
    env = {**os.environ, "ONE_SCREEN_FONT_ORIGINS": ""}
    if render_wait_ms is not None:
        env["ONE_SCREEN_RENDER_WAIT_MS"] = str(render_wait_ms)
    if settle_ms is not None:
        env["ONE_SCREEN_SETTLE_MS"] = str(settle_ms)
    try:
        return subprocess.run(
            ["node", str(REPO_ROOT / "tools" / "check_one_screen.mjs"), url, "--only", "radar"],
            capture_output=True, text=True, encoding="utf-8", errors="replace", env=env, timeout=timeout,
        )
    finally:
        stop.set()
        srv.shutdown()
        srv.server_close()


@pytest.mark.browser
@requires_browser
def test_radar_slow_api_waits_for_ready():
    """前沿接口晚 1.5 秒时，一屏检查等读取占位换掉再量，照样通过。"""
    r = _run_radar_check("slow")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "✓ 大屏 1912×914  #/radar" in r.stdout, r.stdout


@pytest.mark.browser
@requires_browser
def test_radar_hanging_api_still_fails():
    """前沿接口一直不回时，到 RENDER_WAIT_MS 照样判不过。"""
    r = _run_radar_check("hang", render_wait_ms=800, settle_ms=100)
    assert r.returncode == 1, r.stdout + r.stderr
    assert "等待应用渲染超时" in r.stdout, r.stdout


@pytest.mark.browser
@requires_browser
def test_radar_500_still_fails():
    """前沿接口回 500 时，显示读取失败并照样判不过（不白等到超时）。"""
    r = _run_radar_check("500")
    assert r.returncode == 1, r.stdout + r.stderr
    assert "前沿页显示读取失败" in r.stdout, r.stdout
    assert "等待应用渲染超时" not in r.stdout, r.stdout
