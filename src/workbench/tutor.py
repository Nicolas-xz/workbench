"""练习场的 AI 老师（用户 11-27）：实验检查红了，前端带上「第几次」来问；老师看任务、答案、学生代码和检查输出，
按次数一层层引导，不贴完整答案。用工作台对话框同一个 key 和模型。没 key / 调用失败 → {"ok": False}，前端只显示测试报错。"""
from datetime import date, datetime

import anthropic

from workbench import chat, practice
from workbench.config import tutor_path

SYSTEM = """你是带十五岁学生学 Python 的老师。学生刚写完一个小实验，检查没过，你要带他自己改对。

规矩：
- 说中文，口语化，像在旁边坐着讲。关键名词第一次出现时在括号里写法语，例如「返回值（valeur de retour）」。
- 先用一两句说电脑照他现在的代码实际做了什么、得到了什么，再说这和题目要的哪里不一样。
- 按「第几次没过」给帮助：
  第 1 次：只问一个引导问题，让他自己发现问题在哪，不指出是哪一行。
  第 2 次：指到具体哪一行，说这一行哪里不对，对应讲解里的哪一块。
  第 3 次起：可以给那一行的半截写法（留空让他补），但仍然只给这一行。
- 任何时候都不贴完整答案，也不把整个函数写出来。参考答案只是给你看的。
- 如果报错是语法错（SyntaxError、IndentationError），先教他怎么看这条报错。
- 最多 8 行，纯文字，代码只用行内的 `反引号`。"""


def _prompt(task: dict, files: dict, res: dict, rnd: int) -> str:
    parts = ["【实验的任务】", task["title"], *(f"{i}. {s}" for i, s in enumerate(task["steps"], 1))]
    if task["answer"]:
        parts += ["【参考答案（只给你看，不许贴出来）】", *task["answer"]]
    for name, code in files.items():
        parts += [f"【学生现在的 {name}】", code]
    parts += ["【检查的输出】", res["out"][-3000:], f"【这是第 {rnd} 次没过】"]
    return "\n".join(parts)


def ask(root, pid: str, rnd: int, cfg, client=None) -> dict:
    d = practice._dir(root, pid)
    res = practice.check(root, pid)  # 服务端自己重跑，不信前端给的输出
    if res["ok"]:
        return {"ok": False}
    task = practice._task(d)
    files = {n: (d / n).read_text(encoding="utf-8", errors="replace")[:6000] for n in practice._editable(d)}
    try:
        if client is None:
            key = chat._key()
            if not key:
                return {"ok": False}
            client = anthropic.Anthropic(api_key=key)
        msg = client.beta.messages.create(
            model=chat.MODEL, max_tokens=2000, system=SYSTEM,
            output_config={"effort": "low"},
            betas=["server-side-fallback-2026-07-01"], fallbacks="default",
            messages=[{"role": "user", "content": _prompt(task, files, res, rnd)}],
        )
    except anthropic.APIError:
        return {"ok": False}
    text = "".join(b.text for b in msg.content if b.type == "text").strip()
    if msg.stop_reason == "refusal" or not text:
        return {"ok": False}
    log_tutor(cfg, task, pid, rnd, res.get("why", ""), text)  # 抄进 Obsidian，写不进也照样回
    return {"ok": True, "reply": text}


def log_tutor(cfg, task: dict, pid: str, rnd: int, why: str, reply: str) -> str | None:
    """AI 老师每回一次，追加到 编码课/AI老师对话/YYYY-MM-DD｜AI老师对话.md（用户 11-28）。只记检查说了什么、老师说了什么，
    不抄学生代码。追加写，用户同时在 Obsidian 里看也不会被覆盖。不抛。"""
    try:
        day = date.today().isoformat()
        p = tutor_path(cfg, day)
        p.parent.mkdir(parents=True, exist_ok=True)
        head = "" if p.exists() else (f"---\ntags:\n  - 编码课\ndate: {day}\n---\n# {day}｜AI老师对话\n\n"
                                      "练习场实验检查没过时 AI 老师说的话，工作台自动追加，只用来看。\n")
        first = next((ln for ln in (why or "").splitlines() if ln.strip()), "")
        block = [f"\n### {datetime.now():%H:%M} · {task.get('lesson') or ''} · {task.get('title') or pid}（第 {rnd} 次没过）",
                 f"- 检查说：{first[:300]}", "- 老师说：", *("  > " + ln for ln in reply.splitlines())]
        with open(p, "a", encoding="utf-8") as f:
            f.write(head + "\n".join(block) + "\n")
    except OSError as e:
        return str(e)
    return None
