"""一屏检查（tools/check_one_screen.mjs）的浏览器测试：假页面跑真脚本。"""
import re
from pathlib import Path

import pytest

from test_check import _run_one_screen, _serve_dynamic, requires_browser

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
