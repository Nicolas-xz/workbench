"""把新主页和 kit 零件用的字体按字符范围切成小包：网页用到哪包才下哪包。换字体、改了主页文案才要重跑。
用法：py -3 tools/kit_fonts.py <NotoSansSC-VF.ttf> <inter.woff2>（要 fonttools、brotli；字体文件不进仓库）
范围沿用 web/fonts/lxgw-wenkai.css；主页自己写死的字单独一包（0.woff2），第一眼的字一次就到。"""
import re
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

WEB = Path(__file__).resolve().parent.parent / "web"
OUT = WEB / "fonts" / "kit"
UI = ["index.html", "kit.js", "pages/today.js", "home-data.js", "gym-home.js", "quant-home.js", "app.js", "chat.js", "calendar.js", *(p.name for p in sorted(WEB.glob("*-shell.*")))]  # *-shell：本机可选页的入口和小卡
FEATURES = ["kern", "liga", "calt", "ccmp", "locl", "mark", "mkmk", "tnum", "pnum", "palt"]


def cut(job):
    src, out, cps = job
    o = subset.Options(flavor="woff2", layout_features=FEATURES, hinting=False)
    f = subset.load_font(src, o)
    s = subset.Subsetter(o)
    s.populate(unicodes=cps)
    s.subset(f)
    subset.save_font(f, out, o)
    f.close()
    return Path(out).stat().st_size


def ranges(cps):
    runs = []
    for c in sorted(cps):
        if runs and c == runs[-1][1] + 1:
            runs[-1][1] = c
        else:
            runs.append([c, c])
    return ", ".join(f"U+{a:x}" if a == b else f"U+{a:x}-{b:x}" for a, b in runs)


def parse(text):
    out = set()
    for a, b in re.findall(r"U\+([0-9a-f]+)(?:-([0-9a-f]+))?", text):
        out |= set(range(int(a, 16), int(b or a, 16) + 1))
    return out


def light(src, out):  # 字重只留 350–600
    f = TTFont(src)
    instancer.instantiateVariableFont(f, {"wght": (350, 400, 600)} | {a.axisTag: a.defaultValue for a in f["fvar"].axes if a.axisTag != "wght"}, inplace=True)
    f.flavor = None
    f.save(out)
    have = set(f.getBestCmap())
    f.close()
    return have


def main(hei, inter):
    OUT.mkdir(exist_ok=True)
    for p in OUT.glob("*.woff2"):
        p.unlink()
    with tempfile.TemporaryDirectory() as tmp:
        a, b = f"{tmp}/hei.ttf", f"{tmp}/num.ttf"
        have, num = light(hei, a), light(inter, b)
        num = {c for c in num if c < 0x2E80 and chr(c) not in "·–"}
        code = "".join(re.sub(r"(?m)(^|\s)//.*$", "", (WEB / p).read_text(encoding="utf-8")) for p in UI if (WEB / p).exists())
        ui = {ord(c) for c in code + "一二三四五六日年月周号−·–，。：；（）「」¥×、？！…" if ord(c) > 0x7F} & have
        slices = [parse(r) for r in re.findall(r"unicode-range:([^;}]+)", (WEB / "fonts" / "lxgw-wenkai.css").read_text(encoding="utf-8"))]
        gb = {ord(bytes([h, l]).decode("gb2312", "ignore") or " ") for h in range(0xA1, 0xF8) for l in range(0xA1, 0xFF)}
        packs = [s & have - ui - set(range(0x80)) for s in slices]
        packs += [(gb & have) - ui - set().union(*packs) - set(range(0x80))]
        packs = [ui] + [p for p in packs if p]
        jobs = [(a, str(OUT / f"{i}.woff2"), p) for i, p in enumerate(packs)]
        with ProcessPoolExecutor(4) as pool:
            sizes = list(pool.map(cut, jobs))
        sizes.append(cut((b, str(OUT / "num.woff2"), num)))
    face = "@font-face {{font-family: '{}';font-style: normal;font-weight: 350 600;font-display: swap;src: url(/fonts/kit/{}.woff2) format('woff2');unicode-range: {};}}\n"
    css = "/* 新主页和 kit 零件的字体：中文 Noto Sans SC，数字和拉丁字母 Inter（都是 SIL OFL 1.1，许可见 kit/OFL-*.txt）。tools/kit_fonts.py 切的，用到哪包才下哪包；0 是主页自己写死的字 */\n"
    css += face.format("Kit Num", "num", ranges(num)) + "".join(face.format("Kit Hei", i, ranges(p)) for i, p in enumerate(packs))
    (WEB / "fonts" / "kit.css").write_text(css, encoding="utf-8", newline="\n")
    print(f"{len(packs)} 包中文 + 1 包数字，共 {sum(sizes) / 1024:.0f} KB；0 号包 {len(ui)} 字 {sizes[0] / 1024:.0f} KB，最大一包 {max(sizes) / 1024:.0f} KB")


if __name__ == "__main__":
    main(*sys.argv[1:3])
