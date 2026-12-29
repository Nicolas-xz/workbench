"""check.py --changed：用到改动的检查一项不能漏；说不清谁在用就退回跑整套；全过也不能和整套的 0 混。"""
import importlib.util
import json
import random
import re
import shutil
import subprocess
import textwrap
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("workbench_tools_check_changed", ROOT / "tools" / "check.py")
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)

FILES = {
    "web/index.html": '<link rel="modulepreload" href="pages/a.js"><link rel="stylesheet" href="all.css"><link rel="stylesheet" href="a.css"><script type="module" src="app.js"></script>',
    "web/app.js": "import './kit.js';\nconst routes = {'/': 'home', '/a': 'a', '/b': 'b', '/c': 'c'};\nimport(`./pages/${routes[x]}.js`);\n",
    "web/kit.js": "", "web/all.css": ".k-btn { color: red }", "web/a.css": ".pg-a .x { color: red } @media (width > 1px) { .pg-a { top: 0 } }",
    "web/pages/home.js": "", "web/pages/a.js": "import '../only_a.js';\nimport '../three.js'; // class pg-a\n",
    "web/pages/b.js": "import '../three.js'; el('pg-b');", "web/pages/c.js": "import '../three.js';",
    "web/only_a.js": "", "web/three.js": "", "web/orphan.js": "",
    "src/workbench/__init__.py": "", "src/workbench/deep.py": "", "src/workbench/api.py": "from . import deep\n",
    "tests/rig.mjs": "import '../tools/browser_helper.mjs';\nexport const PAGES = [\n  '#/a', '#/b',\n];\nexport function open() {\n  return 1;\n}\n",
    "tests/a.test.mjs": "import { open } from './rig.mjs';\nopen('#/a');\n",
    "tests/b.test.mjs": "import { open } from './rig.mjs';\nopen('#/b'); // 不去 a.js\nseen('a[href=\"#/a\"]'); // 路过\n",
    "tests/click.test.mjs": "import { open } from './rig.mjs';\nclick('a[href=\"#/a\"]');\nread('.pg-a');\n",
    "tests/pass.test.mjs": "import { open } from './rig.mjs';\ntest('x', async () => {\n  await open('#/b');\n  await ev(\"location.hash='#/a'\"); // 路过\n  await ev(\"location.hash='#/b'\");\n  read('.pg-b');\n});\n",
    "tests/all.test.mjs": "import { PAGES } from './rig.mjs';\n",
    "tests/joined.test.mjs": "for (const s of ['a', 'c']) open(`#/${s}`);\n",
    "tests/plain.test.mjs": "import '../web/only_a.js';\n",
    "tests/test_api.py": "from workbench.api import app\n", "tests/test_other.py": '"""提到 api.py 和 a.js，没用到。"""\n',
    "tests/test_web.py": "import pytest\n\n\n@pytest.mark.browser\ndef test_x():\n    open('web/pages/b.js')\n",
    "tests/conftest.py": "", "tools/browser_helper.mjs": "", "tools/run_all.py": "TESTS = ['tests/a.test.mjs']\n", "pyproject.toml": "", "docs/x.md": "",
    **dict.fromkeys(check.ALWAYS, ""),
}


def git(root, *args):
    return subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True, text=True, encoding="utf-8").stdout


@pytest.fixture(scope="module")
def template(tmp_path_factory):
    tmp_path = tmp_path_factory.mktemp("template") / "repo"
    for name, text in FILES.items():
        (tmp_path / name).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / name).write_text(text, encoding="utf-8")
    for args in (["init", "-b", "french-rules"], ["config", "user.name", "T"], ["config", "user.email", "t@example.com"],
                 ["config", "core.autocrlf", "false"], ["add", "."], ["commit", "-m", "init"], ["checkout", "-b", "work"]):
        git(tmp_path, *args)
    return tmp_path


@pytest.fixture
def repo(template, tmp_path):
    return Path(shutil.copytree(template, tmp_path / "repo"))


def plan(repo, *names, text="\n"):
    for name in names:
        with open(repo / name, "a", encoding="utf-8") as fh:
            fh.write(text)
    return check.plan_changed(str(repo))


def picked(p):
    assert not p.full, p.full
    return {t.removeprefix("tests/") for t in p.tests - set(check.ALWAYS)}


@pytest.mark.parametrize("name, tests", [
    ("web/pages/a.js", {"a.test.mjs", "click.test.mjs", "all.test.mjs", "joined.test.mjs"}),  # 直接去、点过去、别人的表里有、地址拼出来
    ("web/only_a.js", {"a.test.mjs", "click.test.mjs", "all.test.mjs", "joined.test.mjs", "plain.test.mjs"}),  # 隔一层
    ("web/a.css", {"a.test.mjs", "click.test.mjs", "all.test.mjs", "joined.test.mjs"}),  # 每页都载入，但写的全是 a 页的
    ("web/pages/b.js", {"b.test.mjs", "all.test.mjs", "test_web.py", "pass.test.mjs"}),  # pass 路过 a、看的是 b
    ("src/workbench/deep.py", {"test_api.py"}),
    ("tests/rig.mjs", {"a.test.mjs", "b.test.mjs", "click.test.mjs", "all.test.mjs", "pass.test.mjs"}),
    ("tests/b.test.mjs", {"b.test.mjs"}),
])
def test_change_picks_every_test_that_reaches_it_and_no_other(repo, name, tests):
    p = plan(repo, name, text="\n" if not name.endswith(".css") else " ")
    assert picked(p) == tests
    assert set(check.ALWAYS) <= p.tests


GO = """await ev("location.hash='#/a'");\n"""
BACK = """  await ev("location.hash='#/b'");\n"""


PASSING = [  # 写着 @ 的那一行是路过
    """await ev("location.hash='#/a'");@\n""" + BACK + "read('.pg-b');",
    """await click('a[href="#/a"]');@\nawait until("location.hash==='#/a'", '跳走');@""",
    """await ev('history.back()');\nassert.equal(await ev('location.hash'), '#/a');@""",
    "seen('a[href=\"#/a\"]');@", "const list = [{ href: '#/a' }];@",
    "for (const k of ['b']) {\n  open(`#/${k}`);\n  if (k === 'a') read('.pg-b');@\n}",  # 只是接口叫这个名字
]


@pytest.mark.parametrize("body", PASSING)
def test_only_a_marked_line_is_passing_through(repo, body):
    assert "tests/x.test.mjs" not in reach_a(repo, body.replace("@", " // 路过"))
    assert "tests/x.test.mjs" in reach_a(repo, body.replace("@", ""))  # 没标的一律算用到
    assert "tests/x.test.mjs" in reach_a(repo, body.replace("@", " // 路过") + "\nawait open('#/a');")  # 只管那一行
    assert "tests/x.test.mjs" in reach_a(repo, body.replace("@", " // 路过了吗"))
    assert "tests/x.test.mjs" in reach_a(repo, body.replace("@", " // 只看一眼 // 路过"))  # 行尾那段注释得正好是 // 路过


@pytest.mark.parametrize("body", [
    GO + "read('.pg-a');", GO + """await ev("document.querySelector('.pg-a').click()");""",
    GO + """await ev("document.querySelector('main')");""",  # 选择器说不清是谁的
    GO + """await ev("document.body.innerText");""", GO + "await tap('保存');", GO + "await has('保存');",  # 不认得的动作
    GO + "await ev(`document.querySelector('${what}')`);",
    GO + "if (slow) {\n" + BACK + "}\nread('.pg-a');",  # 不一定离开
    GO + "const READY = \"document.querySelector('.pg-a')\";\nawait until(READY);",
    "const go = async () => { " + GO.strip() + " };\nawait go();\nread('.pg-a');",  # 停在那页，叫它的人接着看
    "await ev(`(async () => { for (const to of ['#/b', '#/a']) { location.hash = to; read('.x'); } })()`);",
    """await ev("location.hash='#/a?day=1'");""", "await visit('#/a');", "const PLACES = ['#/a'];",
    "const API = { a: '/api/a' };\nfor (const k of ['a', 'b']) open(`#/${k}`);",  # 又是接口名，又真的当页名用
    GO + BACK + "read('.pg-a');", "await ev(`\n  location.hash = '#/a'\n`); // 路过",  # 标在别的行上不算
])
def test_looking_at_a_page_or_unclear_counts_as_using_it(repo, body):
    assert "tests/x.test.mjs" in reach_a(repo, body)


@pytest.mark.parametrize("body", [
    """const label=' // 路过'; await r.open([1440,900],{hash:'#/a',settle:false});""",
    "await r.ev(`\n  location.hash='#/a'; // 路过\n`);",
    "const s = \"it's // x\"; await open('#/a');", "const all = 'web/*'; await open('#/a'); skip('*/');",
    "await ev(`${list.map(x => `\n  location.hash='#/a'; // 路过\n`)}`);",  # 反引号里又套反引号
    "const tick = /[`]/;\nawait ev(`\n  location.hash='#/a'; // 路过\n`);\nconst tock = /[`]/;",  # 正则里的反引号不是引号
    "if (ok) /`/.test(b);\nawait ev(`\n  location.hash='#/a'; // 路过\n`);",  # 右括号后面也可能是正则
    "open('#/b'); /* 12345678901234 */ // 路过\nlet a = 1;  open('#/a');",  # 同一行两段注释，别切到下一行去
    "if (ok) /`/.test(b);\nawait ev(`\n  location.hash='#/a'; // 路过\n`);\nif (ok) /`/.test(b);",  # 两个认错的正好配上
    "function f() {\n  return /[ //]/; open('#/a');\n}", "const x = a\n  / b + '/' + ' // '; open('#/a');",  # 是正则，是除号
    "if (ok) /[ /*]/.test(s);\nopen('#/a');\n/* end */", "const x = n++ / 2 + '/' + ' // '; open('#/a');",
    "const s = '😀😀😀😀'; // 😀\nopen('#/a'); // 去",  # 表情符号在 Node 那边占两位
])
def test_marks_and_slashes_inside_a_string_hide_nothing(repo, body):
    assert "tests/x.test.mjs" in reach_a(repo, body)


@pytest.mark.parametrize("newline", ["\n", "\r\n"])
def test_marks_line_up_after_emoji_and_windows_newlines(newline):
    text = newline.join(["const s = '😀😀'; /* 😀 */", "open('#/a'); /* 😀 */ // 路过", "open('#/b'); // 去 b", "open('#/c'); // 路过"])
    assert check._code_only("x.mjs", text).split(newline) == ["const s = '😀😀';  ", "", "open('#/b');  ", ""]
    assert check._code_only("x.mjs", "open('#/b'); /* a */ // 路过") == ""  # 文件尾没有换行
    assert check._code_only("x.mjs", "for (const a in/**/b);") == "for (const a in b);"


GO_A = "const go = () => open('#/a');"


@pytest.mark.parametrize("rig", [  # 架子里 go 才去 a 页；注释插在哪，go 都得还认得出来
    f"/* x */ export {GO_A}", f"/* x */export {GO_A}", f"/* x */ /* y */ export {GO_A}", f"/* x *//* y */\t/* z */export {GO_A}",
    f"/* x\n y */ export {GO_A}", f"/* x\n y */ /* z */ export {GO_A}", f"  /* x */ export {GO_A}", f"  /* x\n y */ export {GO_A}",
    f"export {GO_A} // x", f"export {GO_A} /* x\n y */", f"/* x */ /* y */ // z\nexport {GO_A}",
    "export async function /* x */ go() {\n  /* x\n y */ open('#/a');\n}", f"export const o = {{\n  n: 1,\n}}; /* x */ export {GO_A}",
])
def test_a_comment_anywhere_in_a_rig_hides_no_test(repo, rig):
    (repo / "tests/h.mjs").write_text(f"export const other = 1;\n{rig}\nexport const last = 1;\n", encoding="utf-8")
    for line in ("import { go } from './h.mjs';", "import /* x */ { go } /* y */ from './h.mjs';", "/* x */ import { go } from './h.mjs';"):
        (repo / "tests/x.test.mjs").write_text(line + "\ngo();\n", encoding="utf-8")
        git(repo, "add", "tests")
        assert "tests/x.test.mjs" in check.Uses(str(repo)).of("web/pages/a.js")[0], line


@pytest.mark.parametrize("rig", [  # 跨行注释两头同一行都有字：不猜算一行还是两行，只引 other 的测试也当用到 a 页
    "export const n = 1 /* x\n y */ open('#/a')", "export const n = 1 /* x\n y */ if (ok) open('#/a')", "export const n = 1 /* x\n y */ import { go } from './h2.mjs'",
    "export const n = 1, /* x\n y */ go = () => open('#/a');", f"let n = 1; /* x\u2028 y */ export {GO_A}", f"let n = 1; /* x\u2029 y */ export {GO_A}",
    "export async function /* x\n y */ go() {\n  open('#/a');\n}", "export /* x\n y */ function go() {\n  open('#/a');\n}", "export const go /* x\n y */ = () => open('#/a');",
    f"export const o = {{\n  n: 1,\n}}; /* x\n y */ export {GO_A}", f"let n = 1; /* x\n y */ export {GO_A}", f"/* x */ /* x\n y */ export {GO_A}",
    f"export {GO_A} /* x\n y */ // z",
])
def test_a_multiline_comment_between_code_counts_the_whole_file(repo, rig):
    (repo / "tests/h2.mjs").write_text(f"export {GO_A}\n", encoding="utf-8")
    (repo / "tests/x.test.mjs").write_text("import { other } from './h.mjs';\nother();\n", encoding="utf-8")
    text = f"{rig}\nexport const other = () => {'go()' if 'h2' in rig else 1};\n"
    (repo / "tests/h.mjs").write_text(text, encoding="utf-8")
    git(repo, "add", "tests")
    assert "tests/x.test.mjs" in check.Uses(str(repo)).of("web/pages/a.js")[0]
    assert check.js_comments([text]) == [None]


@pytest.mark.parametrize("comment", ["/* x\n y */", "/* x\n y */ /* z */", "// x\n"])
@pytest.mark.parametrize("name, old, new", [
    ("tests/x.test.mjs", "'#/' + s", "'#/' @ + s"), ("web/app.js", "'/a': 'a'", "'/a' @ : 'a'"), ("web/app.js", "'/a': 'a'", "'/a': @ 'a'")])
def test_a_comment_left_in_a_file_splits_no_address(repo, monkeypatch, comment, name, old, new):
    (repo / "tests/x.test.mjs").write_text("for (const s of ['a']) open('#/' + s);\nopen('#/a');\n"[:None if name == "web/app.js" else 39], encoding="utf-8")
    text = (repo / name).read_text(encoding="utf-8")
    assert old in text
    (repo / name).write_text(text.replace(old, new.replace("@", comment)), encoding="utf-8")
    git(repo, "add", "tests")
    for _ in range(2):
        assert "tests/x.test.mjs" in check.Uses(str(repo)).of("web/pages/a.js")[0]
        monkeypatch.setattr(check, "js_comments", lambda texts: [None] * len(texts))  # 第二遍：没有 Node
    if name == "web/app.js":
        assert "没限定" in check.Uses(str(repo)).of("web/a.css")[1]  # 哪一页归哪一栏写在 app.js 里


@pytest.mark.parametrize("text, spans", [
    ("// c1\nopen('#/a');\n", [[0, 18]]), ("/* a */ open('#/a'); /* b */", [[0, 28]]), ("#! x\nopen('#/a');\n", [[0, 17]]), ("/*/ open('#/a')", [[0, 3]])])
def test_a_span_that_swallows_code_is_refused(text, spans):
    assert check._checked(text, spans) is None


# 每份脚本里能放注释的位置（词的两头）；反引号里的字不算，紧挨着不许换行的词也不算
PLACES = """
const { parse } = require('internal/deps/acorn/acorn/dist/acorn');
const places = text => {
  const tokens = [], inside = new Set();
  parse(text, { sourceType: 'module', ecmaVersion: 'latest', allowHashBang: true, onToken: t => tokens.push([t.type.label, t.start, t.end, text.slice(t.start, t.end)]) });
  for (const [label, start, end] of tokens) if (label === 'template') inside.add(start).add(end);
  const tight = new Set(['return', 'throw', 'break', 'continue', 'yield', 'async']), out = new Set();
  tokens.forEach(([, start, end], i) => {
    if (!tight.has(tokens[i - 1]?.[3]) && !['=>', '++', '--'].includes(tokens[i][3])) out.add(start);
    if (!tight.has(tokens[i][3]) && !['=>', '++', '--'].includes(tokens[i + 1]?.[3])) out.add(end);
  });
  return [...out].filter(p => !inside.has(p)).sort((a, b) => a - b);
};
process.stdout.write(JSON.stringify(JSON.parse(require('fs').readFileSync(0, 'utf8')).map(places)));
"""


def test_in_this_repo_a_comment_put_anywhere_never_drops_a_test(uses):
    """抽样：每份 tests/*.mjs 能放的位置一次插满；架子另插一遍跨行的，再单插几处，多在导出的名字前后。挑出来的只许多、不许少；跨行注释两头都有字的，整份不认。"""
    names = sorted(f for f in uses.text if re.fullmatch(r"tests/[^/]+\.mjs", f))
    texts = [check._wide(uses.text[f]) for f in names]
    r = subprocess.run(["node", "--expose-internals", "-e", PLACES], input=json.dumps([uses.text[f] for f in names]).encode(), capture_output=True, check=True)
    wants: dict[str, set[str]] = {}  # 架子 → 真有人这样引它
    for f in names:
        for line, rig in re.findall(r"^(import .*from '\./([\w-]+\.mjs)';)", uses._code(f), re.M):
            wants.setdefault(f"tests/{rig}", set()).add(line)
            uses.code[line] = line  # 不然每看一次都要启一个 Node
    jobs, rng = [], random.Random(1)
    for f, text, places in zip(names, texts, json.loads(r.stdout)):
        plans, middle = [("/* x */", places, [])], set()
        if f in wants:  # 测试自己整份都算，只有架子挑着认
            middle = {p for p in places if text[text.rfind("\n", 0, p) + 1:p].strip() and text[p:text.find("\n", p) % (len(text) + 1)].strip()}
            heads = [p for p in places if re.match(r"export [^=(]*=?$", text[text.rfind("\n", 0, p) + 1:p + 1])]
            near = rng.sample(heads, min(3, len(heads)))
            plans = [("/* x */", places, near), ("/* x\n y */", [p for p in places if p not in middle], [*near, *rng.sample(places, 1)])]
        for comment, full, alone in plans:
            for some in (full, *([p] for p in alone)):
                new, at = [], 0
                for p in some:
                    new += text[at:p], " " * (text[p - 1:p] == "/") + comment  # 除号后面直接跟 /* 会变成 //*
                    at = p
                jobs.append((f, "".join([*new, text[at:]]).encode("utf-16-le", "surrogatepass").decode("utf-16-le"), "\n" in comment and not middle.isdisjoint(some)))
    key, less, wrong = "tests/_x.test.mjs", [], []

    def found(f):
        out = [uses._edges(f), uses._routed(f)]
        for uses.text[key] in sorted(wants.get(f, ())):
            out.append(uses._routed(key))
        return out

    before = {f: found(f) for f in names}
    for (f, text, split), spans in zip(jobs, check.js_comments([t for _, t, _ in jobs])):
        old, uses.text[f] = uses.text[f], text
        uses.code[text] = check._js_code(text, spans)
        if spans is None:
            uses.unread.add(text)
        if split != (spans is None):
            wrong.append(f)
        less += [(f, a - b) for a, b in zip(before[f], found(f)) if a - b]
        uses.text[f] = old
    uses.text.pop(key, None)
    assert not less and not wrong


MARKED = "await ev(\"location.hash='#/a'\"); // 路过\n"


@pytest.mark.parametrize("trouble", ["没有 Node", "没有解析器", "超时", "少回一份", "位置不对", "回的不是数"])
def test_without_comment_positions_nothing_is_hidden(repo, monkeypatch, trouble):
    assert "tests/x.test.mjs" not in reach_a(repo, MARKED)
    run = subprocess.run

    def broken(cmd, **kw):
        if cmd[0] != "node":
            return run(cmd, **kw)
        if trouble == "超时":
            raise subprocess.TimeoutExpired(cmd, 60)
        return run([str(repo / "no-node") if trouble == "没有 Node" else "node", *cmd[2:]], **kw)  # 少了 --expose-internals 就取不到解析器

    bad = {"少回一份": "[[]]", "位置不对": "Array(n).fill([[1, 9]])", "回的不是数": "Array(n).fill([['a', 'b']])"}.get(trouble)
    if bad:
        monkeypatch.setattr(check, "JS_COMMENTS", f"const n = JSON.parse(require('fs').readFileSync(0, 'utf8')).length; console.log(JSON.stringify({bad}))")
    else:
        monkeypatch.setattr(check.subprocess, "run", broken)
    assert "tests/x.test.mjs" in reach_a(repo, MARKED)
    (repo / "tests/h.mjs").write_text(f"let n = 1; /* x */ export {GO_A}\n", encoding="utf-8")
    (repo / "tests/y.test.mjs").write_text("import /* x */ { go } from './h.mjs';\ngo();\n", encoding="utf-8")
    assert "tests/y.test.mjs" in reach_a(repo, "")  # 注释还留在里面，认不出引了哪几样：架子整份都算


def test_a_file_that_cannot_be_parsed_keeps_everything_and_only_that_file(repo):
    hits = reach_a(repo, MARKED + "const = ;\n")
    assert "tests/x.test.mjs" in hits and "tests/pass.test.mjs" not in hits


def test_every_script_in_this_repo_can_be_parsed(uses):
    names = [f for f in uses.text if f.endswith((".js", ".mjs"))]
    assert names and [f for f, spans in zip(names, check.js_comments([uses.text[f] for f in names])) if spans is None] == []


GO_WEEK, GO_LEARN, TEXT = """await ev("location.hash='#/week'");""", """await ev("location.hash='#/learn'")""", "assert.match(await ev('document.body.innerText'), /本周/);"


@pytest.mark.parametrize("page, body", [
    # 公共类名：每一页都可能有，不是「看别的页收没收」
    *((page, f"""await ev("location.hash='#/{page}'");\nassert.ok(await ev("document.querySelector('{css}')"));""")
      for page, css in [("week", ".k-btn"), ("week", ".k-card-h"), ("review", ".k-card"), ("radar", ".k-card-b"), ("review", ".modal")]),
    ("week", f"const cond = false;\n{GO_WEEK}\ncond && {GO_LEARN};\n{TEXT}"),
    ("week", f"const cond = false;\n{GO_WEEK}\ncond ? {GO_LEARN} : null;\n{TEXT}"),
    ("week", f"const cond = true;\n{GO_WEEK}\nif (cond) {{ await sleep(1); }} else {GO_LEARN};\n{TEXT}"),
    ("week", f"const goWeek = async () => {{ {GO_WEEK} }};\n{GO_LEARN};\nawait goWeek();\n{TEXT}"),
    ("week", f"""let link = 'a[href="#/week"]';\nawait click(link);\n{TEXT}"""),
    ("week", f"""const links = [\n  'a[href="#/week"]',\n];\nawait click(links[0]);\n{TEXT}"""),
    ("week", "const API = { week: '/api/week' };\nconst p = getPage();\nif (p === 'week') await open(`#/${p}`);"),
    ("week", f"""{GO_WEEK}\nassert.ok(await ev("document.querySelector('.k-toast.open')"));"""),
])
def test_in_this_repo_reading_a_page_counts_however_it_is_written(uses, page, body):
    uses.text["tests/_x.test.mjs"] = "test('x', async () => {\n" + textwrap.indent(body, "  ") + "\n});\n"
    assert f"web/pages/{page}.js" in uses._routed("tests/_x.test.mjs")


@pytest.fixture(scope="module")
def uses():
    return check.Uses(str(ROOT))


def test_python_file_with_a_bom_keeps_its_imports(repo, uses):
    test = repo / "tests/test_api.py"
    test.write_text(test.read_text(encoding="utf-8"), encoding="utf-8-sig")
    git(repo, "commit", "-am", "bom")
    git(repo, "branch", "-f", "french-rules")
    assert picked(plan(repo, "src/workbench/deep.py")) == {"test_api.py"}
    assert "tests/test_old_pages.py" in uses.of("src/workbench/api.py")[0]


def test_python_file_that_cannot_be_parsed_makes_its_tests_always_run(repo):
    for name, text in {"tests/test_bad.py": "def (:\n", "tests/helper.py": "def (:\n", "tests/test_far.py": "import helper\n"}.items():
        (repo / name).write_text(text, encoding="utf-8")
    git(repo, "add", ".")
    git(repo, "commit", "-m", "bad")
    git(repo, "branch", "-f", "french-rules")
    assert picked(plan(repo, "src/workbench/deep.py")) == {"test_api.py", "test_bad.py", "test_far.py"}
    assert "认不出谁用到 docs/x.md" in plan(repo, "docs/x.md").full  # 读不懂的不算「认出谁在用」


@pytest.mark.parametrize("name", ["web/pages/b.js", "web/pages/a.js", "web/only_a.js", "src/workbench/deep.py", "tests/rig.mjs", "tests/a.test.mjs"])
def test_deleting_source_falls_back_to_the_full_check(repo, name):
    (repo / name).unlink()
    full = check.plan_changed(str(repo)).full
    assert len(full) == 1 and name in full[0]


def reach_a(repo, body):
    (repo / "tests/x.test.mjs").write_text("test('x', async () => {\n" + textwrap.indent(body, "  ") + "\n});\n", encoding="utf-8")
    git(repo, "add", "tests")
    hit, why = check.Uses(str(repo)).of("web/pages/a.js")
    assert not why
    return hit


@pytest.mark.parametrize("name, why", [
    ("web/three.js", "被 3 个页面用到"), ("web/kit.js", "外壳载入"), ("web/all.css", "没限定在某一页"), ("web/orphan.js", "认不出"),
    ("docs/x.md", "认不出"), ("pyproject.toml", "管着整个仓库"), ("tests/conftest.py", "管着整个仓库"), ("web/index.html", "外壳载入")])
def test_shared_or_unclear_change_falls_back_to_the_full_check(repo, name, why):
    full = plan(repo, name, "web/pages/b.js").full
    assert len(full) == 1 and name in full[0] and why in full[0]


def test_one_unscoped_rule_makes_a_page_stylesheet_shared(repo):
    assert "没限定" in plan(repo, "web/a.css", text=".pg-a .y, .k-btn { top: 0 }").full[0]


def test_committed_untracked_deleted_and_renamed_changes_all_count(repo):
    git(repo, "mv", "web/only_a.js", "web/renamed.js")
    (repo / "web/pages/b.js").unlink()
    git(repo, "commit", "-am", "x")
    (repo / "tests/new.test.mjs").write_text("", encoding="utf-8")
    p = check.plan_changed(str(repo))
    assert p.changed == ["tests/new.test.mjs", "web/only_a.js", "web/pages/b.js", "web/renamed.js"]
    assert {"tests/new.test.mjs", "tests/plain.test.mjs", "tests/test_web.py"} <= p.tests
    assert [f for f in p.full if "renamed.js" in f]  # 新名字还没人用
    assert check.plan_changed(str(repo), "work").changed == ["tests/new.test.mjs"]


def test_unknown_base_falls_back(repo):
    git(repo, "branch", "-D", "french-rules")
    assert "认不出全部改动" in plan(repo, "web/pages/a.js").full[-1]
    with pytest.raises(subprocess.CalledProcessError):
        check.plan_changed(str(repo), "没有这个提交")


def run(repo, capsys, p, bad="\0"):
    ran = []

    def runner(cmd, root, env, timeout=None):
        ran.append(" ".join(cmd).replace("\\", "/"))
        return (1, "AssertionError: 坏在这") if bad in ran[-1] else (0, "")

    code = check.main(p, str(repo), runner=runner, has_config=lambda: False, is_web_changed=lambda _r: False)
    return code, ran, capsys.readouterr().out


def test_all_green_has_its_own_code_and_says_it_is_not_the_full_check(repo, capsys):
    p = plan(repo, "web/pages/b.js", "src/workbench/deep.py")
    code, ran, out = run(repo, capsys, p)
    assert code == check.EXIT_CHANGED_OK and code not in (check.EXIT_OK, check.EXIT_FAIL, check.EXIT_REQUIRED_SKIP)
    assert out.rstrip().endswith("只查了改动，不能当合并前的整套")
    for t in p.tests:
        assert sum(t in cmd for cmd in ran) == 1, t
    line = next(x for x in out.splitlines() if x.startswith("跳过"))
    assert "a.test.mjs" in line and "test_other.py" in line
    assert "b.test.mjs" not in line and "test_web.py" not in line
    assert "最慢的" in out


@pytest.mark.parametrize("bad", ["tests/b.test.mjs", "tests/test_web.py", "tests/test_api.py", "tests/shell_all.test.mjs"])
def test_any_red_one_makes_the_changed_check_red(repo, capsys, bad):
    code, _, out = run(repo, capsys, plan(repo, "web/pages/b.js", "src/workbench/deep.py"), bad)
    assert code == check.EXIT_FAIL and "坏在这" in out


def test_changed_check_prints_each_result_once_as_soon_as_it_is_done(repo, capsys):
    p, seen = plan(repo, "web/pages/b.js"), []

    def runner(cmd, root, env, timeout=None):
        seen.append(capsys.readouterr().out)
        return 0, ""

    check.main(p, str(repo), runner=runner, has_config=lambda: False, is_web_changed=lambda _r: False, room=lambda _: False)
    early, out = "".join(seen), "".join(seen) + capsys.readouterr().out
    assert "✓ " in early
    assert len(marks := [x for x in out.splitlines() if x.startswith("✓ ")]) == len({m.split("（")[0] for m in marks}) == len(seen)


def test_fallback_runs_the_full_check_with_its_codes_and_says_why(repo, capsys):
    p = plan(repo, "web/kit.js")
    code, ran, out = run(repo, capsys, p)
    assert code == check.EXIT_OK and "退回跑整套：web/kit.js" in out and "只查了改动" not in out
    together, alone = check.split_steps(str(repo))
    assert len(ran) == len(together + alone)
    assert run(repo, capsys, p, "tests/b.test.mjs")[0] == check.EXIT_FAIL


def test_in_this_repo_learn_page_and_a_module_are_linked_and_kit_is_shared(uses):
    hit, why = uses.of("web/pages/learn.js")
    assert not why and {"tests/learn_page.test.mjs", "tests/home_open.test.mjs"} <= hit
    assert len(hit) < len(uses.tests) / 4  # 又被哪个枢纽把全部测试连起来了，就等于没挑
    hit, why = uses.of("src/workbench/memory_digest.py")
    assert not why and "tests/test_digest_gap.py" in hit  # 名字对不上，只能靠 import 认出来
    assert "每一页都用到" in uses.of("web/kit.js")[1]
    week = uses.of("web/pages/week.js")[0]
    assert {"tests/week_live.test.mjs", "tests/week_look.test.mjs", "tests/home_open.test.mjs", "tests/shell_all.test.mjs"} <= week
    assert {f"tests/{x}.test.mjs" for x in ("review_page", "french_rework1", "radar_page")} <= week  # 周计划画坏了它们会红
    assert not {f"tests/{x}.test.mjs" for x in ("gym_page", "quant_new", "home_real")} & week  # 那几行都标了路过
    for page in uses.pages:  # 每一页改了都有测试认领，或者说清为什么退回跑整套
        hit, why = uses.of(page)
        assert why or hit - uses.scans, page


def test_in_this_repo_home_page_change_picks_the_tests_that_open_it(uses):
    hit = uses.of("web/pages/today.js")[0]
    assert {f"tests/{x}.test.mjs" for x in ("home_shell", "quant_button", "home_open", "home_real", "shell_all")} & uses.tests.keys() <= hit  # 公开版没有前两份
    assert not {"tests/french_page.test.mjs", "tests/side_date.test.mjs"} & hit  # 只是编的数据里有个没人点的课程链接
