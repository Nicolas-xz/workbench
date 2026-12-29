"""完成检查：改完代码算不算「做完」，就看这一个脚本的退出码。

Claude 的 Stop 钩子、Codex 裁判、人手动验收都跑它：python tools/check.py
先同时跑不开浏览器的（pytest 分几份、node 测试），跑完再跑开浏览器的（内存够就分几路，SOLO 里的单独跑）、doctor、一屏检查、功能清单检查。

返工时只查改动：python tools/check.py --changed [底子]
  只跑用到改动文件的检查，外加外壳、无障碍、只许中文；改到共用文件或认不出谁在用，退回跑整套并说原因。
正在改代码时只跑某一份里的某几条（名字没对上也显示通过，看输出里有没有那几条的名字）。
前缀忘写了，开浏览器的和没指定文件的 pytest 也会自己排队，见 tools/check_slot.py：
  python tools/check_slot.py quick -- node --test --test-name-pattern "连点" tests/learn_page.test.mjs
  python tools/check_slot.py quick -- uv run python -m pytest tests/test_doctor.py -k "digest"

退出码：
  0  全部通过（允许非必查项 SKIP，例如无 data/config.json 时跳过 doctor）
  1  至少有一项检查失败（✗）
  2  没有失败项，但至少有一项必查项被跳过（SKIP），整体不算通过
  3  --changed 跑了的全过：只查了改动，不能当合并前的整套（退回跑了整套的，按整套的退出码）
  64 参数不对，没查
  75 排队等到上限也没轮到，没查：不算通过，也不算没过（全机同时只跑一份，见 tools/check_slot.py；--wait 秒 定最多等多久）

环境变量：
  WORKBENCH_TEST_URL  一屏检查使用的独立测试服地址，默认 http://127.0.0.1:8791（绝不碰 8790）
"""
import argparse
import ast
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from dataclasses import dataclass
import glob
import http.client
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_TEST_URL = "http://127.0.0.1:8791"
ONE_SCREEN_TIMEOUT = 120
WORKBENCH_MARKERS = ("<title>工作台</title>", 'id="side"', '<main id="app"></main>')

EXIT_OK = 0
EXIT_FAIL = 1
EXIT_REQUIRED_SKIP = 2
EXIT_CHANGED_OK = 3
FEATURE_INVENTORY_SKIP_CODE = 3

# 步骤只在这个文件里定义，tools/check_quick.py 也从这里拿；加步骤时它要么跟着跑、要么写明跳过（test_check_quick.py 会查）
DOCTOR_STEP = ("doctor", ["uv", "run", "python", "-m", "workbench.doctor"])
ONE_SCREEN_NAME = "一屏检查"
INVENTORY_NAME = "功能清单检查"
BROWSER_NAME = "pytest 浏览器测试"

SLOW = ("tests/test_autostart.py", "tests/test_testmode.py")  # 各要半分钟到一分钟
HEAVY = ("tests/test_gym_coach_chat.py", "tests/test_gym_reset_today.py")  # 普通测试里最长的两个（12-28 量的 171、115 秒），各自单独一份，不拖着别的
END_TO_END = "tests/test_evals.py::test_run_reference_end_to_end_in_subprocesses"
ALWAYS = ("tests/shell_all.test.mjs", "tests/a11y_check.test.mjs", "tests/a11y_week_learn.test.mjs", "tests/zh_only.test.mjs")  # --changed 总是跑：外壳、无障碍、只许中文
SHARED_BY = 3  # 这么多页都用到的算共用文件，--changed 退回跑整套
LANES = 3  # 开浏览器的最多几路同时跑；内存不够就少开，见 _room
STEP_TIMEOUT = 1200  # 秒，一项最多跑多久。最长的一项六分多钟，超过这么久就是卡住了
# 靠真实时间或全机状态判断对错的：别的都跑完了再一个一个跑
SOLO = {
    "node browser_guard.test.mjs": "要数全机还剩哪些浏览器进程和系统原子，还限 20 秒内收完，旁边不能有别的浏览器",
    "node quant_first_load.test.mjs": "画面 500 毫秒没动才算画完，旁边抢 CPU 会提前或拖后",
    "node learn_page.test.mjs（连点）": "两下真的隔 350 毫秒，页面只挡半秒内的第二下，旁边抢 CPU 就隔过头",
    "node radar_page.test.mjs": "点开讲解层后固定等 200 毫秒只看一次坏图，坏图换成首字前会闪一下，旁边抢 CPU 就正好看到",
    "node quant_check.test.mjs": "页面框架出来后固定等 120 毫秒就读一次字，不等数据到，旁边抢 CPU 就读到空的",
}
# 太长的分几份同时跑：(几份, 名字里带这个词的另外单独跑)。大约几秒只用来排先后，长的先开
SPLIT = {"node learn_page.test.mjs": (3, "连点"), "node quant_new.test.mjs": (3, ""), "node review_page.test.mjs": (3, ""), "node home_real.test.mjs": (3, "")}
# 单独跑时大约几秒（12-28 量的），只用来排先后：长的先开。没写的按 100 秒算，排在这些后面、短的前面；旧了只是排得没那么好
SECONDS = {"node learn_page.test.mjs": 363, "node quant_new.test.mjs": 367, "node review_page.test.mjs": 335, "node home_real.test.mjs": 326,
           "node home_open.test.mjs": 208, "node home_shell.test.mjs": 197, "node week_live.test.mjs": 119,
           BROWSER_NAME: 150, f"{BROWSER_NAME} tests/test_lesson_page.py": 55}
STARTED = time.strftime("%m%d-%H%M%S")
WORKERS = 4  # 不开浏览器的步骤同时跑几个。2026-12-22 实测：2 个 202 秒，3 个 113，4 个 98，5 个 108 而且 CPU 四成时间占满


@dataclass
class CheckResult:
    name: str
    status: str  # "pass" | "fail" | "skip"
    required: bool = True
    reason: str = ""
    detail: str = ""
    seconds: float | None = None


@dataclass
class WebChangeInfo:
    changed: bool
    reason: str = ""  # 无法判断而按改动处理时的原因
    git_error: str = ""  # git 命令无法启动（如缺失）时的错误


def normalize_test_url(raw: str | None) -> tuple[str | None, str]:
    """规范化并校验测试服地址（唯一真值）：去掉首尾空格、协议/主机转小写；严禁 8790、非本机主机与凭据泄漏。"""
    text = (DEFAULT_TEST_URL if raw is None else raw).strip()
    if not text:
        return None, "测试服地址为空"
    try:
        p = urllib.parse.urlsplit(text)
    except ValueError:
        return None, "测试服地址解析失败"
    # 优先拦账号密码，且绝不在报错里回显原始地址
    if p.username is not None or p.password is not None or "@" in p.netloc:
        return None, "地址含账号密码，已拒绝"
    if any(ch.isspace() for ch in text):
        return None, "测试服地址包含非法空格，已拒绝"
    if not text.isascii():
        return None, "测试服地址包含非 ASCII 字符（如中文），已拒绝"
    scheme = p.scheme.lower()
    if scheme not in ("http", "https"):
        return None, "测试服协议非法（仅允许 http/https）"
    host = (p.hostname or "").lower()
    if host not in ("127.0.0.1", "localhost"):
        return None, f"测试服主机必须是 127.0.0.1 或 localhost，当前为：{host or '(空)'}"
    try:
        port = p.port
    except ValueError:
        return None, "测试服端口非法"
    if port == 8790:
        return None, "禁止连接 8790（运行中真库服务），请使用独立测试服（默认 8791）"
    netloc = f"{host}:{port}" if port is not None else host
    path = p.path.rstrip("/")
    return urllib.parse.urlunsplit((scheme, netloc, path, "", "")), ""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _git(root: str, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", "-C", root, *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )


def _has_upstream_config(root: str, branch: str) -> bool:
    for key in (f"branch.{branch}.remote", f"branch.{branch}.merge"):
        r = _git(root, "config", "--get", key)
        if r.returncode == 0 and r.stdout.strip():
            return True
    return False


def _git_base_ref(root: str) -> tuple[str | None, str, str]:
    """只用一个确定的基线：优先 @{upstream}，没有上游才用 french-rules。
    返回 (base, diff_mode, reason)：
      - diff_mode 为 "triple"（base...HEAD）、"endpoints"（base HEAD）、"worktree_only"（仅看未提交改动）
      - 无法可靠比较时返回 (None, "", reason)，上层一律按「改了 web/」处理。
    """
    head_proc = _git(root, "rev-parse", "--verify", "--quiet", "HEAD")
    if head_proc.returncode != 0 or not head_proc.stdout.strip():
        return None, "", "无法解析 HEAD 提交"
    head_sha = head_proc.stdout.strip()

    branch_proc = _git(root, "symbolic-ref", "--quiet", "--short", "HEAD")
    cur_branch = branch_proc.stdout.strip() if branch_proc.returncode == 0 else None

    if cur_branch is not None and _has_upstream_config(root, cur_branch):
        up = _git(root, "rev-parse", "--verify", "--quiet", "@{upstream}")
        if up.returncode != 0 or not up.stdout.strip():
            return None, "", f"当前分支 {cur_branch} 已配置上游，但 @{{upstream}} 引用解析失败"
        base = "@{upstream}"
        base_sha = up.stdout.strip()
    else:
        # 没配上游：当前就在 french-rules 上时，把它当作本地基线，只看未提交的 web/ 改动
        if cur_branch == "french-rules":
            return "french-rules", "worktree_only", ""
        fr = _git(root, "rev-parse", "--verify", "--quiet", "french-rules")
        if fr.returncode != 0 or not fr.stdout.strip():
            if cur_branch is None:
                return None, "", "当前为 detached HEAD，无上游且找不到基线 french-rules"
            return None, "", f"当前分支 {cur_branch} 无上游且找不到基线 french-rules"
        base = "french-rules"
        base_sha = fr.stdout.strip()

    mb_proc = _git(root, "merge-base", base, "HEAD")
    if mb_proc.returncode != 0 or not mb_proc.stdout.strip():
        return None, "", f"基线 {base} 与 HEAD 无法计算 merge-base"
    mb_sha = mb_proc.stdout.strip()

    if mb_sha == head_sha:
        if cur_branch is None:
            return None, "", f"当前为 detached HEAD，且与基线 {base} 的 merge-base 等于 HEAD"
        if base_sha != head_sha:
            # HEAD 落后于基线：只比较 HEAD 和基线两端在 web/ 下的差异，不无条件判改了 web/
            return base, "endpoints", ""

    return base, "triple", ""


def detect_web_change(root: str = ROOT) -> WebChangeInfo:
    """检查改动是否涉及 web/（未提交改动含 -uall 未跟踪文件 + 相对唯一基线的已提交改动）。
    任何无法判断的情况一律按「改了 web/」处理并给出原因。
    """
    try:
        st = _git(root, "status", "-uall", "--porcelain", "--", "web/")
    except OSError as e:
        return WebChangeInfo(
            changed=True,
            reason=f"无法判断 web/ 改动（git 不可用：{e}），按改动 web/ 处理",
            git_error=f"找不到或无法启动 git：{e}",
        )

    if st.returncode != 0:
        err = (st.stderr or st.stdout).strip().splitlines()[:1]
        detail = err[0] if err else f"exit {st.returncode}"
        return WebChangeInfo(changed=True, reason=f"无法判断 web/ 改动（git status 失败：{detail}），按改动 web/ 处理")
    if st.stdout.strip():
        return WebChangeInfo(changed=True)

    try:
        base, diff_mode, base_reason = _git_base_ref(root)
    except OSError as e:
        return WebChangeInfo(
            changed=True,
            reason=f"无法判断 web/ 改动（git 不可用：{e}），按改动 web/ 处理",
            git_error=f"找不到或无法启动 git：{e}",
        )

    if not base:
        return WebChangeInfo(changed=True, reason=f"无法判断 web/ 改动（{base_reason}），按改动 web/ 处理")

    if diff_mode == "worktree_only":
        return WebChangeInfo(changed=False)

    diff_args = (
        ("diff", "--name-only", base, "HEAD", "--", "web/")
        if diff_mode == "endpoints"
        else ("diff", "--name-only", f"{base}...HEAD", "--", "web/")
    )
    try:
        diff = _git(root, *diff_args)
    except OSError as e:
        return WebChangeInfo(
            changed=True,
            reason=f"无法判断 web/ 改动（git 不可用：{e}），按改动 web/ 处理",
            git_error=f"找不到或无法启动 git：{e}",
        )

    if diff.returncode != 0:
        err = (diff.stderr or diff.stdout).strip().splitlines()[:1]
        detail = err[0] if err else f"exit {diff.returncode}"
        return WebChangeInfo(changed=True, reason=f"无法判断 web/ 改动（git diff 失败：{detail}），按改动 web/ 处理")
    if diff.stdout.strip():
        return WebChangeInfo(changed=True)
    return WebChangeInfo(changed=False)


def web_changed(root: str = ROOT) -> bool:
    return detect_web_change(root).changed


def server_reachable(url: str, timeout: float = 2.0) -> bool:
    """严格探测独立测试服：不跟随重定向、绕过系统代理，仅 HTTP 200 且页面包含工作台特有标记才算开启。"""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())
    probe_url = url.rstrip("/") + "/"
    try:
        with opener.open(probe_url, timeout=timeout) as resp:
            if resp.status != 200:
                return False
            body = resp.read(65536).decode("utf-8", errors="replace")
            return all(marker in body for marker in WORKBENCH_MARKERS)
    except (urllib.error.HTTPError, urllib.error.URLError, http.client.InvalidURL, UnicodeEncodeError, OSError):
        return False


def _red_items(lines: list[str]) -> list[str]:
    """红了哪几条、各自的断言：node 的 TAP（not ok 和它下面的 error）、pytest 的 FAILED/ERROR 和 E 开头那几行。pytest 红一条就停，还有几条没跑也写上。"""
    out: list[str] = []
    for i, line in enumerate(lines):
        if not re.match(r"\s*not ok \d+", line) or re.search(r"# (TODO|SKIP)\b", line):
            continue
        pad = len(line) - len(line.lstrip())
        body = []
        for x in lines[i + 1:]:
            if x.strip() == "..." or re.match(r"\s*(not )?ok \d+", x):
                break
            body.append(x[pad:])
        if out and any("subtestsFailed" in x for x in body):
            continue  # 里面坏的那条已经列了
        out.append(line.strip())
        out += [x for x in body if x.startswith("  location:")]
        at = next((k for k, x in enumerate(body) if x.startswith("  error:")), None)
        if at is not None:
            more = next((k for k, x in enumerate(body[at + 1:], at + 1) if x.strip() and not x.startswith("   ")), len(body))
            out += [x for x in body[at:more] if x.strip()]
    red = [x for x in lines if re.match(r"(FAILED|ERROR) \S", x)]
    if red:
        out += [*red, *(x for x in lines if re.match(r"E  ", x))]
    if any("stopping after" in x for x in lines):
        head = next((x for x in lines if re.match(r"collected \d+ item", x)), "")
        picked = re.search(r"(\d+) selected", head) or re.search(r"collected (\d+)", head)
        ran = sum(int(n) for n in re.findall(r"(\d+) (?:passed|failed|skipped|errors?|xfailed|xpassed)\b", lines[-1]))
        out.append(f"红了就停，还有 {max(0, int(picked[1]) - ran)} 条没跑" if picked else "红了就停，后面的没跑，数不出还有几条")
    return out


def _failure_tail(output: str, limit: int = 30, min_tail_with_cross: int = 20) -> str:
    lines = output.strip().splitlines()
    if red := _red_items(lines):
        return "\n".join([*red, "……（末尾几行）……", *lines[-10:]])
    if len(lines) <= limit:
        return "\n".join(lines)

    bad_indices: list[int] = []
    in_bad = False
    for idx, line in enumerate(lines):
        if line.startswith("✗"):
            in_bad = True
            bad_indices.append(idx)
        elif in_bad and (line.startswith(" ") or line.startswith("\t")):
            bad_indices.append(idx)
        else:
            in_bad = False

    # 不含 ✗ 的普通日志（如 pytest / node）恢复保留末 30 行
    if not bad_indices:
        return "\n".join(lines[-limit:])

    # 含 ✗ 的日志：保留开头的 ✗ 段，同时尾部至少留 20 行诊断
    tail_n = min(len(lines), min_tail_with_cross)
    tail_start = len(lines) - tail_n
    head_idxs = [i for i in bad_indices if i < tail_start][:limit]
    if not head_idxs:
        return "\n".join(lines[-max(limit, tail_n):])
    head_lines = [lines[i] for i in head_idxs]
    tail_lines = lines[tail_start:]
    return "\n".join([*head_lines, "……（中间省略）……", *tail_lines])


def _kill_process_tree(pid: int) -> None:
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/T", "/F", "/PID", str(pid)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
    else:
        try:
            os.kill(pid, 9)
        except OSError:
            pass


def _hide_secrets(output: str, env: dict[str, str]) -> str:
    """测试红了，pytest 会把环境变量也列出来，里面的密钥不能打印、不能存盘。截掉半截的按变量名认，别处出现的按值认。"""
    for name, value in env.items():
        if re.search(r"KEY|TOKEN|SECRET|PASS|CRED", name, re.I):
            output = re.sub(rf"""({re.escape(name)}['"]?\s*[:=]\s*['"]?)[^'",\s}}]+""", r"\1***", output)
            if len(value) >= 6:
                output = output.replace(value, "***")
    return output


def _save_output(cmd: list[str], output: str) -> str:
    """完整输出存成文件，返回路径：打印出来的只是挑过的。放系统临时目录，留 7 天。"""
    base = os.path.join(tempfile.gettempdir(), "workbench-check")
    folder = os.path.join(base, f"{STARTED}-{os.getpid()}")
    if not os.path.isdir(folder):
        os.makedirs(folder, exist_ok=True)
        for old in os.scandir(base):
            if time.time() - old.stat().st_mtime > 7 * 86400:
                shutil.rmtree(old.path, ignore_errors=True)
    name = re.sub(r"[^\w.-]+", "_", " ".join(os.path.basename(a) for a in cmd[1:]))[-80:]
    fd, path = tempfile.mkstemp(prefix=f"{name}-", suffix=".txt", dir=folder)
    with open(fd, "w", encoding="utf-8") as fh:
        fh.write(f"{' '.join(cmd)}\n\n{output}")
    return path


def _run_cmd(
    cmd: list[str],
    root: str,
    env: dict[str, str],
    timeout: float | None = None,
) -> tuple[int, str]:
    try:
        proc = subprocess.Popen(
            cmd,
            cwd=root,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
        )
    except FileNotFoundError as e:
        return 1, f"找不到命令 {cmd[0]}：{e}"
    except OSError as e:
        return 1, f"无法启动命令 {cmd[0]}：{e}"
    late, rc = "", None
    try:
        stdout, stderr = proc.communicate(timeout=timeout)
        rc = proc.returncode
    except subprocess.TimeoutExpired:
        late = f"命令执行超时（超过 {timeout} 秒）\n"
        _kill_process_tree(proc.pid)
        try:
            stdout, stderr = proc.communicate(timeout=5)
        except Exception:
            stdout = stderr = ""
    output = _hide_secrets((stdout or "") + (stderr or ""), os.environ if env is None else env)
    try:
        where = f"完整输出：{_save_output(cmd, output)}"
    except OSError as e:  # 存不下来不影响查得对不对，但要说
        where = f"完整输出没存下来：{e}"
    return 1 if late else rc, f"{late}{_failure_tail(output)}\n{where}"


def format_result(r: CheckResult) -> str:
    took = "" if r.seconds is None else f"（{r.seconds:.1f} 秒）"
    if r.status == "pass":
        return f"✓ {r.name}{took}"
    if r.status == "skip":
        return f"SKIP {r.name}：{r.reason}"
    if r.detail:
        return f"✗ {r.name}{took}\n{r.detail}"
    return f"✗ {r.name}{took}"


def evaluate(results: list[CheckResult]) -> tuple[int, str]:
    failed = [r.name for r in results if r.status == "fail"]
    req_skipped = [r.name for r in results if r.status == "skip" and r.required]
    opt_skipped = [r.name for r in results if r.status == "skip" and not r.required]

    if failed:
        parts = [f"失败：{'、'.join(failed)}"]
        if req_skipped:
            parts.append(f"必查项被跳过：{'、'.join(req_skipped)}")
        return EXIT_FAIL, f"结论：未通过（{'；'.join(parts)}）"

    if req_skipped:
        return EXIT_REQUIRED_SKIP, f"结论：未通过（必查项被跳过：{'、'.join(req_skipped)}）"

    if opt_skipped:
        return EXIT_OK, f"结论：通过（跳过非必查项：{'、'.join(opt_skipped)}）"

    return EXIT_OK, "结论：通过"


def has_local_config(root: str) -> bool:
    return os.path.exists(os.path.join(root, "data", "config.json"))


def build_base_steps(root: str = ROOT) -> list[tuple[str, list[str]]]:
    return [
        ("pytest", ["uv", "run", "python", "-m", "pytest", "-x", "-p", "no:cacheprovider"]),
        *[
            (f"node {os.path.basename(f)}", ["node", "--test", f])
            for f in sorted(glob.glob(os.path.join(root, "tests", "*.test.mjs")))
        ],
    ]


def split_pytest(root: str) -> tuple[list[str], list[str], list[tuple[str, list[str]]]]:
    """(慢测试文件, 普通测试文件, 普通测试分成的几份：名字和 pytest 参数)，check_quick.py 也用。
    前面的点名跑，第 3 份跑「其余全部」：以后加的测试不会两边都漏。"""
    slow = [f for f in SLOW if os.path.exists(os.path.join(root, f))]
    normal = sorted({f.replace("\\", "/") for f in glob.glob("tests/**/test_*.py", root_dir=root, recursive=True)} - {*slow})
    heavy = [f for f in HEAVY if f in normal]
    light = [f for f in normal if f not in heavy]
    one, two = light[::3], light[1::3]
    parts = [(f"pytest {f}", [f]) for f in heavy]
    parts += [(f"pytest（第 {i} 份）", args) for i, args in enumerate([one, two], 1) if args]  # 空的不能跑：不带文件名就是全部
    parts.append(("pytest（第 3 份）", [f"--ignore={f}" for f in [*one, *two, *heavy, *slow]]))
    return slow, normal, [(name, ["-m", "not browser", "--deselect", END_TO_END, *args]) for name, args in parts]


def opens_browser(test_file: str) -> bool:
    """它自己，或它一层层引到的 .mjs（tests/、tools/ 里的；网页脚本都是 .js，不追）用到浏览器就算。
    写成字符串的相对路径都当引到：认多了只是慢一点，认漏了会几个浏览器同时开。"""
    seen, todo = set(), [os.path.normpath(test_file)]
    while todo:
        path = todo.pop()
        if path in seen or not os.path.exists(path):
            continue
        seen.add(path)
        with open(path, encoding="utf-8-sig") as fh:
            text = fh.read()
        if re.search(r"browser_helper|findBrowser|msedge|chrome\.exe", text):
            return True
        todo += [os.path.normpath(os.path.join(os.path.dirname(path), p)) for p in re.findall(r"""['"`](\.{1,2}/[^'"`\n]+\.mjs)['"`]""", text)]
    return False


def split_steps(root: str) -> tuple[list[tuple[str, list[str]]], list[tuple[str, list[str]]]]:
    """(可以同时跑的, 开浏览器、要一个一个跑的)。合起来就是 build_base_steps 的全部，一条不多一条不少。"""
    steps = dict(build_base_steps(root))
    pytest_cmd = steps.pop("pytest")
    slow, normal, parts = split_pytest(root)
    together = [(name, cmd) for name, cmd in steps.items() if not opens_browser(cmd[-1])]
    together += [(name, [*pytest_cmd, *args]) for name, args in parts]
    together += [(f, [*pytest_cmd, "-m", "not browser", f]) for f in slow]
    if END_TO_END.split("::")[0] in normal:
        together.append((f"端到端测试 {END_TO_END}", [*pytest_cmd, END_TO_END]))
    web = [f for f in [*slow, *normal] if _has_browser_mark(root, f)]
    # 每个文件一份；第一份跑「其余全部」，写法特别、没认出来的也在里面
    alone = [(BROWSER_NAME, [*pytest_cmd, "-m", "browser", *(f"--ignore={f}" for f in web[1:])])]
    alone += [(f"{BROWSER_NAME} {f}", [*pytest_cmd, "-m", "browser", f]) for f in web[1:]]
    alone += [(name, cmd) for name, cmd in steps.items() if opens_browser(cmd[-1])]
    return together, split_long(alone)


def split_long(steps: list[tuple[str, list[str]]]) -> list[tuple[str, list[str]]]:
    """SPLIT 里的按条目名字的长度除以份数的余数分：每条正好落在一份里，不用列名字，以后加的也漏不掉。"""
    out = []
    for name, cmd in steps:
        n, word = SPLIT.get(name, (0, ""))
        if not n:
            out.append((name, cmd))
            continue
        top = "^(?!<root>$)"  # node 连最顶上那层的名字也拿来比，比中了就全跑
        skip = f"(?![^]*{word})" if word else ""
        parts = [(f"{name}（第 {i} 份）", f"{top}{skip}[^]{{{i}}}(?:[^]{{{n}}})*$") for i in range(1, n + 1)]
        parts += [(f"{name}（{word}）", f"{top}[^]*{word}")] if word else []
        out += [(part, [*cmd[:-1], "--test-name-pattern", pattern, cmd[-1]]) for part, pattern in parts]
    return out


def _git_lines(root: str, *args: str) -> list[str]:
    r = _git(root, "-c", "core.quotePath=false", *args)
    r.check_returncode()  # git 用不了就直接报错退出，不能当成「没有改动」
    return r.stdout.splitlines()


def changed_files(root: str, base: str | None = None) -> tuple[set[str], str]:
    """没提交的改动，加上相对基线已提交的（不给 base 就和完整检查用同一个）。第二个值是看不全的原因。改名的两头都算。"""
    names = ("diff", "--name-only", "--no-renames")
    changed = {*_git_lines(root, *names, "HEAD"), *_git_lines(root, "ls-files", "-o", "--exclude-standard")}
    reason = ""
    if base is None:
        base, _, reason = _git_base_ref(root)
    if base:  # 三个点：基线那边别人新加的提交不算这次的改动
        changed |= {*_git_lines(root, *names, f"{base}...HEAD")}
    return changed, reason


def py_imports(text: str) -> set[str] | None:
    """import 了哪些名字；读不懂是 None，不是「什么都没 import」。"""
    try:
        nodes = list(ast.walk(ast.parse(text)))
    except SyntaxError:
        return None
    names = [a.name for n in nodes if isinstance(n, (ast.Import, ast.ImportFrom)) for a in n.names]
    names += [n.module or "" for n in nodes if isinstance(n, ast.ImportFrom)]
    return {part for name in names for part in name.split(".")}


# 用 Node 自带的解析器找注释。先当模块读，读不了再当普通脚本读；还读不了就回 null。第三个数：是不是夹在两条顶层语句中间
JS_COMMENTS = """
const { parse } = require('internal/deps/acorn/acorn/dist/acorn');
const read = (text, sourceType) => {
  const found = [];
  const { body } = parse(text, { sourceType, ecmaVersion: 'latest', allowHashBang: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true,
    onComment: (block, body, start, end) => found.push([start, end]) });
  return found.map(([start, end]) => [start, end, body.some(n => n.start < start && end < n.end) ? 0 : 1]);
};
const tryRead = text => { for (const type of ['module', 'script']) try { return read(text, type); } catch {} return null; };
process.stdout.write(JSON.stringify(JSON.parse(require('fs').readFileSync(0, 'utf8')).map(tryRead)));
"""


JS_NEWLINE = "\n\r\u2028\u2029"


def _wide(text: str) -> str:
    """一个字符占一位换成 UTF-16 的数法（表情符号占两位），和 Node 回的位置对得上。"""
    return "".join(map(chr, memoryview(text.encode("utf-16-le", "surrogatepass")).cast("H"))) if text and max(text) > "\uffff" else text


def js_comments(texts: list[str]) -> list[list[tuple[int, ...]] | None]:
    """每份 js 的注释在哪（按 _wide 的位置）。一个 Node 读完全部。读不了、回的对不上的那份是 None：不删注释、不认标记，只会多跑。"""
    try:
        r = subprocess.run(["node", "--expose-internals", "-e", JS_COMMENTS], input=json.dumps(texts).encode(), capture_output=True, timeout=60)
        found = json.loads(r.stdout) if r.returncode == 0 else None
    except (OSError, ValueError, subprocess.SubprocessError):
        found = None
    if not isinstance(found, list) or len(found) != len(texts):
        return [None] * len(texts)
    return [_checked(_wide(t), spans) for t, spans in zip(texts, found)]


def _line_start(text: str, at: int) -> int:
    return max(text.rfind(n, 0, at) for n in JS_NEWLINE) + 1


def _checked(text: str, spans) -> list[tuple[int, ...]] | None:
    """回的每一段都得真是一整段注释：// 和开头的 #! 正好到行尾，/* 到它自己的 */，从前往后不重叠。自己跨了行、两头同一行又都有字的也不认：删了算一行还是两行，说不准。"""
    newline, blank = re.compile(f"[{JS_NEWLINE}]"), re.compile(rf"[^\S{JS_NEWLINE}]*([{JS_NEWLINE}]|\Z)")
    try:
        last = 0
        for start, end, *_ in spans:
            c = text[start:end]
            if c.startswith("/*"):
                whole = len(c) >= 4 and c.find("*/", 2) == len(c) - 2 and (
                    blank.match(text, end) or not newline.search(c) or not text[_line_start(text, start):start].strip())
            else:
                whole = c.startswith(("//", "#!")[:1 + (start == 0)]) and not newline.search(c) and text[end:end + 1] in ("", *JS_NEWLINE)
            if not (last <= start < end <= len(text) and whole):
                return None
            last = end
        return [tuple(span) for span in spans]
    except (TypeError, ValueError):
        return None


def _js_code(text: str, spans: list[tuple[int, ...]] | None) -> str:
    """去掉注释，剩下的和没写过注释一样：该在行首的还在行首（_routed 按行首分块），该缩进的还缩进。行尾那段注释正好是 // 路过 的，整行去掉。
    先按原文算好要删哪几段、并起来，再切一次。"""
    if not spans:
        return text
    text, cuts = _wide(text), []
    for start, end, *between in spans:
        if text[start:end].rstrip() == "// 路过":
            start = _line_start(text, start)
        while cuts and cuts[-1][1] > start:
            start = min(start, cuts.pop()[0])
        cuts.append((start, end, any(between)))
    out, line, gap, at = [], "", "", 0  # line：剩下的代码里，这一行已经有的字
    for start, end, between in cuts:
        line = (line + gap + text[at:start]).rpartition("\n")[2]
        gap = "\n" if between and line[:1].isspace() else " " if line.strip() else ""  # 有缩进、后面是新的一条顶层语句：另起一行。前面有代码：留个空格，in/**/x 不会连成一个词
        out += text[at:start], gap
        at = re.compile(r"[ \t]*").match(text, end).end() if between else end
    return "".join([*out, text[at:]]).encode("utf-16-le", "surrogatepass").decode("utf-16-le", "surrogatepass")


def _code_only(f: str, text: str) -> str:
    """去掉注释和文档串：里面提到的文件名不算用到。测试里标了 // 路过 的整行也去掉。Python 只留字符串，import 另外认。"""
    if f.endswith((".js", ".mjs")):
        return _js_code(text, js_comments([text])[0])
    if not f.endswith(".py"):
        return re.sub(r"/\*.*?\*/|(?<!\S)//.*", "", text, flags=re.S if f.endswith(".css") else 0)
    try:
        nodes = list(ast.walk(ast.parse(text)))
    except SyntaxError:
        return text
    docs = {id(n.value) for n in nodes if isinstance(n, ast.Expr)}
    return "\n".join(n.value for n in nodes if isinstance(n, ast.Constant) and isinstance(n.value, str) and id(n) not in docs)


def _has_browser_mark(root: str, f: str) -> bool:
    with open(os.path.join(root, f), encoding="utf-8-sig") as fh:
        return bool(re.search(r"^(?:@|pytestmark\s*=.*)pytest\.mark\.browser\b", fh.read(), re.M))


class Uses:
    """谁用到谁，全从源码里推：import、写出来的文件名、测试里去的地址（#/learn → pages/learn.js）。认多了只是多跑，认漏了会假绿，拿不准就多认。
    测试里只是路过某一页的那一行，行尾写 // 路过，这一行就不算用到。只管这一行；字符串、反引号里面的不认；解析器读不了的文件整份不认，多跑。
    没去过那一页的（编的数据里的链接、只查链接在不在、断言里拿来比的网址、接口名）：看代码就能标。
    真去了那一页的（改 hash、打开带那一页的地址）：在临时副本里把那一页弄坏三次，画空白、同步抛错、异步抛错，整份测试三次都全绿才准标，有一次红就不标。
    光看代码会漏：等页面画出东西、全程收集页面报错，都离那一行很远。一份测试有一处不能标，指向同一页的别的标记就都没用，一起删。标错会漏跑，只有合并前的整套兜得住。
    shortcut: 靠点按钮走到、源码里没写地址的页认不出来；真漏过再改成跑的时候记下要过哪些文件。"""
    CODE = (".py", ".mjs", ".js", ".css", ".html")
    FILE = r"[\w./\\-]*[\w-]\.[a-z]\w*"

    def __init__(self, root: str, changed: set[str] = frozenset()):
        self.files = {*_git_lines(root, "ls-files", "-co", "--exclude-standard"), *changed}  # 删掉的也留着：谁还写着它
        self.text = {}
        for f in self.files:
            if f.endswith(self.CODE) and not f.startswith("docs/") and os.path.exists(os.path.join(root, f)):
                with open(os.path.join(root, f), encoding="utf-8-sig", errors="replace") as fh:
                    self.text[f] = fh.read()
        js = [t for f, t in self.text.items() if f.endswith((".js", ".mjs"))]
        spans = dict(zip(js, js_comments(js)))  # 一个 Node 一次读完
        self.code = {t: _js_code(t, found) for t, found in spans.items()}  # 原文 → 去掉注释的
        self.unread = {t for t, found in spans.items() if found is None}  # 注释还留在里面，不能拿它挑着认
        self.by_name: dict[str, list[str]] = {}
        for f in self.files:
            self.by_name.setdefault(os.path.basename(f), []).append(f)
            if f.endswith(".py"):  # import 只写名字；包是 __init__.py
                stem = os.path.basename(os.path.dirname(f)) if f.endswith("__init__.py") else os.path.basename(f)[:-3]
                self.by_name.setdefault(f"import {stem}", []).append(f)
        is_test = re.compile(r"^tests/(.*/)?(test_[^/]*\.py|[^/]*\.test\.mjs)$").match
        self.edges = {f: self._edges(f) for f in self.text}
        for f, to in self.edges.items():  # 工具里写着测试文件名是要去跑它，不是用到它；产品代码不会用到测试
            if not f.startswith("tests/"):
                to -= {x for x in to if x.startswith("tests/") and (f.startswith(("src/", "web/")) or is_test(x))}
        self.pages = {f: self.reach([f]) for f in self.text if re.fullmatch(r"web/pages/[^/]+\.js", f)}
        self.shell = self.reach(f for f in self.text if re.fullmatch(r"web/[^/]+\.html", f))
        gap = r"(?:\s|/\*(?:(?!\*/)[\s\S])*\*/|//.*\n)*"  # 读不了的那份，注释还夹在中间
        self.routes = {r: f"web/pages/{page}.js" for f in self.text if re.fullmatch(r"web/[^/]+\.js", f)
                       for r, page in re.findall(rf"""['"](/[\w/]*)['"]{gap}\]?{gap}[:=]{gap}['"](\w+)['"]""", self._code(f)) if f"web/pages/{page}.js" in self.pages}
        self.tests = {f: self.reach([f, *self._routed(f)]) for f in self.text if is_test(f)}
        # 把整个仓库扫一遍的检查、用到了读不懂的 .py 的测试：什么改了都要跑，但不算「认出谁在用」
        unread = {f for f, t in self.text.items() if f.endswith(".py") and py_imports(t) is None}
        self.scans = {t for t, r in self.tests.items() if r & unread or re.search(r"ls-files.*cwd=ROOT\b|\(ROOT / \w+\)\.r?glob", self.text[t])}

    def _code(self, f: str) -> str:
        t = self.text[f]
        return self.code[t] if t in self.code else _code_only(f, t)

    def _find(self, f: str, name: str) -> set[str]:
        name = name.replace("\\", "/")
        if name.startswith("."):
            near = os.path.normpath(os.path.join(os.path.dirname(f), name)).replace("\\", "/")
            if near in self.files:
                return {near}
        if name.startswith("-"):  # endsWith('-shell.html')
            return {x for x in self.files if x.endswith(name)}
        tail = re.sub(r"^[./]+", "", name)
        return {x for x in self.by_name.get(os.path.basename(tail), ()) if f"/{x}".endswith("/" + tail)}

    def _edges(self, f: str) -> set[str]:
        text = self._code(f)
        if f.startswith("web/"):  # 只认引号和 url() 里的，注释里提到的不算；modulepreload 只下载不执行
            names = re.findall(rf"""['"`(]({self.FILE})(?=['"`)?#])""", re.sub(r'<link rel="modulepreload"[^>]*>', "", text))
        else:
            names = re.findall(self.FILE, text)
        out = {x for n in names for x in self._find(f, n)}
        if f.endswith(".py"):
            words = (py_imports(self.text[f]) or set()) | {w for m in re.findall(r"\bworkbench(?:\.\w+)+", text) for w in m.split(".")}
            out |= {x for w in words for x in self.by_name.get(f"import {w}", ())}
        return out - {f}

    def reach(self, start) -> set[str]:
        seen, todo = set(), list(start)
        while todo:
            f = todo.pop()
            if f not in seen:
                seen.add(f)
                todo += self.edges.get(f, ())
        return seen

    def _routed(self, test: str) -> set[str]:
        """这份测试去过的页。架子只看它引进来的那几样，不然架子里列着全部页的一张表，会让每份测试都算用到每一页。"""
        parts, seen, todo = [self._code(test) if test.endswith(".mjs") else ""], set(), []  # .py 自己不开页，里面的地址只是字符串

        def follow(f, text):
            if self.text[f] in self.unread:
                todo.extend((x, None) for path in re.findall(r"""['"](\.[^'"]+\.mjs)['"]""", text) for x in self._find(f, path))
            for names, path in re.findall(r"""import\s*\{([^}]*)\}\s*from\s*['"](\.[^'"]+)['"]""", text):
                todo.extend((x, {n.split(" as ")[0].strip() for n in names.split(",")}) for x in self._find(f, path))
            for path in re.findall(r"""(?:import\s*\(?|\*\s*(?:as\s+\w+\s+)?from)\s*['"](\.[^'"]+\.mjs)['"]""", text):
                todo.extend((x, None) for x in self._find(f, path))
            for path in re.findall(r"[\w-]+\.mjs", text) if f.endswith(".py") else ():
                todo.extend((x, None) for x in self._find(f, path))

        follow(test, self._code(test))
        while todo:
            f, names = todo.pop()
            key = f, frozenset(names or ())
            if not f.startswith("tests/") or f not in self.text or key in seen:
                continue
            seen.add(key)
            if self.text[f] in self.unread:
                names = None
            blocks = re.split(r"^(?=[^\s})\]`])", self._code(f), flags=re.M)
            # 顶格的每一行都找：`}; export const go = …` 的 go 不在块的第一行
            named = [({w for line in re.findall(r"^\S.*", b, re.M) for w in re.findall(r"\b([\w$]+)\s*=(?![=>])", line) + re.findall(r"\b(?:function|class)\b\s*\*?\s*([\w$]+)", line)}
                      if re.match(r"(?:export )?(?:const|let|var|async|function|class)\b", b) else None, b) for b in blocks]
            use, size = set(names or ()), -1
            while names is not None and len(use) != size:  # 引进来的又用到本文件里的哪几样
                size = len(use)
                use |= {w for n, b in named if n is None or n & use for w in re.findall(r"(?<![\w$.])[\w$]+(?![\w$:])", b if not b.startswith("import") else "")}
            text = "\n".join(b for n, b in named if names is None or n is None or n & use)
            parts.append(text)
            follow(f, text)
        text = "\n".join(parts)
        found = {r.rstrip("/") or "/" for r in re.findall(r"#(/[\w/]*)", text)}
        if re.search(r"#/(\$\{|['\"`]\s*(\+|/[*/]))", text):  # 地址是拼出来的（读不了的那份，加号前面可能还夹着注释）：写了名字的页都算
            found |= {r for r in self.routes if re.search(rf"""['"`]/?{re.escape(r[1:])}['"`?]""", text)}
        return {self.routes[r] for f in found for r in [next((r for r in (f, os.path.dirname(f)) if r in self.routes), None)] if r}

    def css_pages(self, f: str) -> set[str] | None:
        """每页都载入的样式表其实只管哪几页：每条选择器都有某一页独有的类名，或限定在 body[data-m=页] 里，才说得清；有一条说不清就是 None。"""
        app, secs = self.text.get("web/app.js", ""), {}
        for names, sec in re.findall(r"((?:name === '\w+'(?: \|\| )?)+) \? '(\w+)'", self.code.get(app, "")):
            secs.setdefault(sec, set()).update(f"web/pages/{n}.js" for n in re.findall(r"'(\w+)'", names))
        words = {x: {*re.findall(r"[\w-]+", t)} for x, t in self.text.items() if re.fullmatch(r"web/.*\.(js|html)", x)}
        css, out = re.sub(r"/\*.*?\*/", "", self.text.get(f, ""), flags=re.S), set()
        for sel in re.findall(r"(?:^|[{};])\s*([^{};@]+)\{", css):
            if re.match(r"\s*(from|to|[\d.]+%)", sel):
                continue
            for one in re.split(r",(?![^()]*\))", sel):
                m, bare = re.search(r"body\[data-m=['\"]?(\w+)", one), re.sub(r":not\([^)]*\)", "", one)
                own = [w[0] for c in re.findall(r"\.([\w-]+)", bare) if len(w := [x for x, ws in words.items() if c in ws]) == 1 and w[0] in self.pages]
                if own:
                    out.add(own[0])
                elif m and ({f"web/pages/{m[1]}.js"} | secs.get(m[1], set())) & self.pages.keys():
                    out |= ({f"web/pages/{m[1]}.js"} | secs.get(m[1], set())) & self.pages.keys()
                else:
                    return None
        return None if app in self.unread else out or None

    def of(self, f: str) -> tuple[set[str], str]:
        """(用到 f 的测试, 要退回跑整套的原因)。"""
        also, scoped = {f}, False
        if re.fullmatch(r"(tests/)?conftest\.py|[^/]+\.(toml|lock|json|ps1)|\.python-version", f):
            return set(), f"{f} 管着整个仓库"
        if f.startswith("web/"):
            if f.endswith(".css") and f in self.shell:
                pages = self.css_pages(f)
                if pages is None:
                    return set(), f"{f} 每一页都载入，里面有没限定在某一页的样式"
                also, scoped = pages, True  # 外壳都载入它，跟着外壳走就成了人人都用；直接写了它名字的测试另外算
            else:
                pages = {p for p, r in self.pages.items() if f in r}
                if f in self.shell:
                    return set(), f"{f} 是外壳载入的，每一页都用到"
            if len(pages) >= SHARED_BY:
                return set(), f"{f} 被 {len(pages)} 个页面用到"
        stem = os.path.basename(f)[:-3] if f.endswith(".py") else None
        hit = {t for t, r in self.tests.items() if r & also or scoped and any(f in self.edges.get(x, ()) for x in r if x.startswith("tests/")) or stem and os.path.basename(t).startswith(f"test_{stem}")}
        if f.endswith(self.CODE) and f not in self.text and not f.startswith("docs/"):  # 地址、import 都跟着它没了，剩下还写着它名字的认不全
            return hit, f"{f} 删掉了，说不清谁用过它"
        return hit, "" if hit - self.scans else f"认不出谁用到 {f}"


@dataclass
class Plan:
    base: str
    changed: list[str]
    tests: set[str]
    full: list[str]  # 要跑整套的原因，空的就是只查改动


def plan_changed(root: str, base: str | None = None) -> Plan:
    changed, reason = changed_files(root, base)
    uses = Uses(root, changed)
    found = [uses.of(f) for f in sorted(changed)]
    full = [why for _, why in found if why] + ([f"认不出全部改动：{reason}"] if reason else [])
    tests = {t for hit, _ in found for t in hit} | uses.scans | {t for t in ALWAYS if t in uses.tests}
    return Plan(base or _git_base_ref(root)[0] or "", sorted(changed), {t for t in tests if t in uses.text}, full)


def changed_steps(root: str, tests: set[str]) -> tuple[list[tuple[str, list[str]]], list[tuple[str, list[str]]], list[str]]:
    """(可以同时跑的, 一个一个跑的, 跳过的)。有浏览器测试的 pytest 文件整份放后面跑，里面不开浏览器的也在。"""
    steps = dict(build_base_steps(root))
    pytest_cmd = steps.pop("pytest")
    nodes = [(name, cmd, "tests/" + os.path.basename(cmd[-1]) in tests) for name, cmd in steps.items()]
    slow, normal, _ = split_pytest(root)
    web = [f for f in normal if f in tests and _has_browser_mark(root, f)]
    plain = [f for f in normal if f in tests and f not in web]
    together = [(name, cmd) for name, cmd, use in nodes if use and not opens_browser(cmd[-1])]
    together += [(f"pytest（第 {i} 份）", [*pytest_cmd, *part]) for i, part in enumerate((plain[::3], plain[1::3], plain[2::3]), 1) if part]
    together += [(f, [*pytest_cmd, f]) for f in slow if f in tests]
    alone = [(f"pytest {f}", [*pytest_cmd, f]) for f in web]
    alone += [(name, cmd) for name, cmd, use in nodes if use and opens_browser(cmd[-1])]
    return together, split_long(alone), [name for name, _, use in nodes if not use] + [f for f in [*slow, *normal] if f not in tests]


def _call_runner(runner, cmd: list[str], root: str, env: dict[str, str], timeout: float | None = None) -> tuple[int, str]:
    if timeout is None:
        return runner(cmd, root, env)
    try:
        return runner(cmd, root, env, timeout=timeout)
    except TypeError:
        return runner(cmd, root, env)


def _room(mine: list[float]) -> bool:
    """再开一路浏览器够不够内存：和排队同一个门槛，也一样先扣掉刚开跑、还没吃满的那些。mine 是这边每一路开跑了多少秒。"""
    if os.path.dirname(os.path.abspath(__file__)) not in sys.path:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import check_slot

    try:
        fresh = [check_slot.PEAK[k] for (k, _), info in check_slot._running().items() if check_slot._just_started(info)]
        fresh += [check_slot.PEAK["full"]] * sum(s < check_slot.RAMP for s in mine)
        left = [have - sum(f[i] for f in fresh) for i, have in enumerate(check_slot.memory_gb())]
    except Exception:  # 读不到就当不够，退回一路
        return False
    return all(have >= need for have, need in zip(left, check_slot.MEMORY))


def run_lanes(steps, run, room=_room) -> list[CheckResult]:
    """开浏览器的几路同时跑，SOLO 里的最后一个一个跑。没有别的在跑时总能开，所以内存再紧也有一路。结果按原来的次序，每项都有。"""
    done: dict[str, CheckResult] = {}

    def safe(name, cmd):
        try:
            return run(name, cmd)
        except Exception as e:  # 一路自己出错也是没过，不能让这一项凭空没了
            return CheckResult(name, "fail", detail=f"没跑成：{type(e).__name__}: {e}")

    todo = sorted((s for s in steps if s[0] not in SOLO), key=lambda s: -SECONDS.get(whole := s[0].split("（第")[0], 100) / SPLIT.get(whole, (1,))[0])
    with ThreadPoolExecutor(LANES) as pool:
        running: dict = {}
        while todo or running:
            while todo and len(running) < LANES and (not running or room([time.monotonic() - t for _, t in running.values()])):
                name, cmd = todo.pop(0)
                running[pool.submit(safe, name, cmd)] = name, time.monotonic()
            for job in wait(running, timeout=5, return_when=FIRST_COMPLETED).done:
                done[running.pop(job)[0]] = job.result()
    for name, cmd in steps:
        if name in SOLO:
            done[name] = safe(name, cmd)
    return [done[name] for name, _ in steps]


def run_checks(
    root: str = ROOT,
    *,
    test_url: str | None = None,
    runner=_run_cmd,
    has_config=None,
    is_web_changed=None,
    is_server_up=server_reachable,
    one_screen_timeout: float = ONE_SCREEN_TIMEOUT,
    steps=None,
    room=_room,
    tell=lambda r: None,
) -> tuple[list[CheckResult], int, str, list[str]]:
    """steps 是 --changed 挑出来的（可以同时跑的, 一个一个跑的）；不给就是整套。tell 在挑出来的每一项跑完时当场叫一次。"""
    env = {**os.environ, "PYTHONUTF8": "1"}
    config_exists = (
        has_config()
        if has_config is not None
        else has_local_config(root)
    )

    results: list[CheckResult] = []
    notes: list[str] = []

    def timed(name: str, cmd: list[str], env: dict[str, str] = env, timeout: float = STEP_TIMEOUT) -> tuple[int, CheckResult]:
        start = time.monotonic()
        rc, tail = _call_runner(runner, cmd, root, env, timeout=timeout)
        return rc, CheckResult(name, "pass" if rc == 0 else "fail", detail=tail, seconds=time.monotonic() - start)

    def told(*step) -> CheckResult:
        tell(r := timed(*step)[1])
        return r

    together, alone = steps or split_steps(root)
    with ThreadPoolExecutor(WORKERS) as pool:
        results += pool.map(lambda step: told(*step), together)
    results += run_lanes(alone, told, room)  # 上面的全跑完才开浏览器

    # doctor 检查本机真实知识库，依赖不进 git 的 data/config.json；
    # 无配置时（如 Orca worktree / CI / 公开仓库新克隆）按非必查项跳过，有配置时运行且失败算 ✗。
    if config_exists:
        results.append(timed(*DOCTOR_STEP)[1])
    else:
        results.append(CheckResult(DOCTOR_STEP[0], "skip", required=False, reason="没有 data/config.json"))

    if is_web_changed is None:
        web_info = detect_web_change(root)
    else:
        raw_changed = is_web_changed(root)
        web_info = raw_changed if isinstance(raw_changed, WebChangeInfo) else WebChangeInfo(changed=bool(raw_changed))

    if web_info.git_error:
        results.append(CheckResult("git（web/ 改动检测）", "fail", required=True, detail=web_info.git_error))
    if web_info.reason:
        notes.append(f"说明：{web_info.reason}")

    # 只在需要跑前端页面检查时才校验测试服地址
    if web_info.changed:
        raw_url = test_url if test_url is not None else os.environ.get("WORKBENCH_TEST_URL")
        normalized_url, url_error = normalize_test_url(raw_url)
        if url_error:
            results.append(CheckResult(ONE_SCREEN_NAME, "fail", required=True, detail=url_error))
            results.append(CheckResult(INVENTORY_NAME, "fail", required=True, detail=url_error))
        else:
            assert normalized_url is not None
            try:
                server_ok = is_server_up(normalized_url)
            except (http.client.InvalidURL, UnicodeEncodeError, ValueError) as e:
                err_detail = f"测试服地址异常：{type(e).__name__}: {e}"
                results.append(CheckResult(ONE_SCREEN_NAME, "fail", required=True, detail=err_detail))
                results.append(CheckResult(INVENTORY_NAME, "fail", required=True, detail=err_detail))
            else:
                if server_ok:
                    # ONE_SCREEN_FONT_ORIGINS 仅供测试使用，check.py 不透传，运行时只用默认 Google Fonts 白名单
                    browser_env = {k: v for k, v in env.items() if k.upper() != "ONE_SCREEN_FONT_ORIGINS"}
                    cmd = ["node", os.path.join(root, "tools", "check_one_screen.mjs"), normalized_url]
                    results.append(timed(ONE_SCREEN_NAME, cmd, browser_env, one_screen_timeout)[1])

                    inv_cmd = ["node", os.path.join(root, "tools", "feature_inventory.mjs"), normalized_url]
                    rc, inv = timed(INVENTORY_NAME, inv_cmd, browser_env, one_screen_timeout)
                    if rc == FEATURE_INVENTORY_SKIP_CODE:
                        inv.status, inv.reason = "skip", "有可选页没配置，没验证"
                    results.append(inv)
                else:
                    results.append(CheckResult(ONE_SCREEN_NAME, "skip", required=steps is None, reason="测试服没开"))
                    results.append(CheckResult(INVENTORY_NAME, "skip", required=steps is None, reason="测试服没开"))

    code, summary = evaluate(results)
    return results, code, summary, notes


def die_together() -> None:
    """这个进程一没（按停、被杀、崩了），它开的子进程和浏览器全跟着没：放进同一个作业，作业的句柄随进程关掉。"""
    signal.signal(signal.SIGINT, signal.SIG_DFL)  # 按停就停，不等各路跑完
    if os.name != "nt":
        return
    import ctypes

    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.restype = ctypes.c_void_p
    info = ctypes.create_string_buffer(144)  # JOBOBJECT_EXTENDED_LIMIT_INFORMATION，只填第 16 字节起的 LimitFlags
    info[16:20] = (0x2000).to_bytes(4, "little")  # KILL_ON_JOB_CLOSE
    job = ctypes.c_void_p(k.CreateJobObjectW(None, None))
    if not (job and k.SetInformationJobObject(job, 9, info, len(info)) and k.AssignProcessToJobObject(job, ctypes.c_void_p(-1))):
        print(f"没能把子进程绑在一起，中途停掉可能留下浏览器：{ctypes.WinError(ctypes.get_last_error())}", flush=True)


def slowest(results: list[CheckResult], took: float) -> str:
    top = sorted((r for r in results if r.seconds is not None), key=lambda r: -r.seconds)[:5]
    return f"总用时 {took / 60:.1f} 分钟，最慢的 {len(top)} 项：" + "、".join(f"{r.name} {r.seconds:.0f} 秒" for r in top)


def main(plan: Plan | None = None, root: str = ROOT, **kw) -> int:
    # 本机默认 GBK：不设的话被管道接走时打印 ✓ 就崩，子进程的中文也会乱码
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    start, only = time.monotonic(), plan is not None and not plan.full
    shown: list[CheckResult] = []

    def show(r: CheckResult) -> None:
        shown.append(r)
        print(format_result(r) + "\n", end="", flush=True)  # 几路同时打，一次写完才不会串行

    if plan:
        print(f"和 {plan.base or '？'} 比，改动 {len(plan.changed)} 个文件：{'、'.join(plan.changed) or '无'}")
    if only:
        together, alone, skipped = changed_steps(root, plan.tests)
        kw |= {"steps": (together, alone), "tell": show}  # 跑完一项打一行，不然看着像卡住
        print(f"跑：{'、'.join(name if 'pytest（' not in name else name + ' ' + ' '.join(f for f in cmd if f.startswith('tests/')) for name, cmd in together + alone)}")
        print(f"跳过（没用到改动的文件）：{'、'.join(skipped)}", flush=True)
    elif plan:
        print(f"退回跑整套：{'；'.join(plan.full)}", flush=True)
    results, code, summary, notes = run_checks(root, **kw)
    for note in notes:
        print(note)
    for r in results:
        if not any(r is s for s in shown):
            print(format_result(r))
    print(f"每一项的完整输出：{os.path.join(tempfile.gettempdir(), 'workbench-check', f'{STARTED}-{os.getpid()}')}")
    print(slowest(results, time.monotonic() - start))
    print(summary)
    if only:
        print("只查了改动，不能当合并前的整套")
        return EXIT_CHANGED_OK if code == EXIT_OK else code
    return code


if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import check_slot
    if hasattr(sys.stdout, "reconfigure"):  # 排队那几句在 main() 之前打印
        sys.stdout.reconfigure(encoding="utf-8")
    parser = check_slot.Parser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    # 收工钩子读这个文件里有没有带引号的 --wait 来认会不会排队，别挪进 check_slot.py
    parser.add_argument("--wait", type=check_slot.seconds, default=check_slot.WAIT["full"], metavar="秒", help="最多排队多久，默认 %(default)s；0 是不等")
    parser.add_argument("--changed", nargs="?", const="", metavar="底子", help="只查改动：和哪个提交比，不写就用整套检查的基线")
    args = parser.parse_args()
    die_together()
    if args.changed is None:
        check_slot.enter("full", ROOT, args.wait)
        sys.exit(main())
    # 只查改动的排快速那队，不用等别人的整套；要退回跑整套的排整套那队。排队时代码可能又变了，轮到了再认一遍
    plan, nested = plan_changed(ROOT, args.changed or None), check_slot.MARK in os.environ
    held = None
    for kind in ["full"] if plan.full else ["quick", "full"]:
        if kind == "full" and not plan.full:
            break
        if not nested:
            os.environ.pop(check_slot.MARK, None)
        if held is not None:
            os.close(held)  # 改排整套：先把快速的名额让出来
        held = check_slot.enter(kind, ROOT, args.wait)
        plan = plan_changed(ROOT, args.changed or None)
    sys.exit(main(plan))
