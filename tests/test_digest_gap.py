"""每日整理：漏了要报出来（口径 A～G 的检查）。这份只写检查，不写实现；句子、编号全是编的。

样例的字段和层次照 2026-12-27 本机真实文件抄（只看了键名、类型、枚举值和固定的英文模板，没抄正文）：
- Antigravity `agy-sessions/<32位>/brain/<会话>/.system_generated/logs/transcript.jsonl`：
  每行 step_index / source / type / status / created_at / content / truncated_fields。派活单是第 0 行 USER_INPUT，
  包在 <USER_REQUEST> 里，后面跟 <ADDITIONAL_METADATA>、<USER_SETTINGS_CHANGE>；正文留前 2045 字，
  中间换成 `<truncated N bytes>`，所以 `=== TASK ===` 不在这份里（全文在同目录 transcript_full.jsonl）。
- Antigravity `conversations/<会话>.db` 的 steps 表：idx, step_type, status, has_subtrajectory, metadata, error_details,
  permissions, task_details, render_info, step_payload, step_format；step_payload 顶层字段 1、4、5、19，正文在 19.2，
  没有 <USER_REQUEST> 包装，是全文；metadata 顶层 1（时间）、3。
- Claude 会话 jsonl（Orca 里开的）：派活单和主人打的字长得一样：entrypoint=orca、promptSource=sdk、rowSource=local、
  turnOrigin=sdk、userType=external，没有 origin，content 是 [{type:text}]。
- Orca 库 `agent-session-domain.db`：journal_items.payload_json = {itemId, observedAt, revision, sequence, turnScope, body}；
  派活单 body.from = {kind:"agent", senders:[{party, name, agent, bot, relation:"coordinator"}],
  orchestration:{message:"task", runId, taskId, dispatchId}}；主人打的 body.typedBy = {by:"host"}。turnScope 里面没抄，写成 null。

━━ 接口约定（作者照这个实现）━━
摘要
- `memory_digest.digest(..., page=1, stats=...)`：page 从 1 起；超过总页数抛 ValueError。
- `stats["receipt"]` 带回回执那个字典（函数调用只带回，不写文件；不管读第几页，数字都是整天的）。
- 命令行加 `--page N`（默认 1）。命令行每次都写回执：`<cfg.db_path 所在目录>/digest_receipts/<YYYY-MM-DD>.json`，
  先写临时文件再改名，目录里不留别的文件；写失败时摘要照打，stderr 里有「回执」两个字。
- 回执字段（只有这 7 个）：
    day              "YYYY-MM-DD"
    owner_total      主人的话共几条（对话框 + Claude Code 会话 + Orca 助理会话 + Antigravity 会话（Orca））
    shortened        {节名: 缩短了几条}，没有就是 {}
    dropped          {节名: 丢了几条}，没有就是 {}
    pages            共几页，至少 1
    replies_omitted  省了几条助理回复
    unreadable       {节名: 读不出来几个文件}，没有就是 {}
  节名用摘要里 `## ` 后面那几个字。数字都是不小于 0 的整数，字典里的数字大于 0。
- 摘要里的话：省回复时写 `省了 N 条助理回复`；有读不出来的文件，那一节里写 `有 N 个……一句也没解析出来，可能格式变了`
  （同一节有别的会话读出来了也要写）；分页时每页（最后一页除外）末尾写 `还有 K 页` 和下一页的 `--page N`。
体检
- `doctor._digest(cfg, now=None)`：now 是本机时间的 datetime（不带时区），不传就用 datetime.now()。
  返回 ✓ 后面那句话，有问题抛 `doctor.Bad`。只读回执和 `<memory_dir>/每日/<日期>.md`，不调 digest。
- `doctor.run(cfg, now=None)`：把 now 传给它；CHECKS 里的名字是「每日整理」。
- 话里要有的字：齐全写 `7 天齐全`（没满 7 天写 `3 天齐全`）；没有回执写 `没有回执`；回执坏了写 `回执坏了`；
  没有每日文件写 `每日/<日期>.md`；补跑命令里有 `memory_digest` 和 `--day <日期>`；日期都写全 `YYYY-MM-DD`。
  有问题的日子按日期从早到晚写，每天先写日期，后面跟那天的节名和数：缩短、丢了写 `N 条`，读不出来写 `N 个`；
  只省回复的写 `<日期> 省了 N 条`（日期和数字之间不夹别的数字）。没问题的日子不提。
"""
import json
import re
import sqlite3
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pytest

from workbench import doctor, memory_digest as md
from workbench.config import Config

DAY = date(2026, 11, 23)
PREFIX = "D--Notes-Vault---"
CHAT, CC, BOT, AGY = "对话框", "Claude Code 会话", "Orca 助理会话", "Antigravity 会话（Orca）"
SECTIONS = {CHAT, CC, BOT, AGY}
RECEIPT_KEYS = {"day", "owner_total", "shortened", "dropped", "pages", "replies_omitted", "unreadable"}


def cfg_for(tmp_path, **kw):
    return Config(tmp_path / "日程.json", tmp_path / "m.html", tmp_path / "c",
                  tmp_path / "data" / "w.db", "V", map_progress_json=tmp_path / "mp.json", **kw)


def ts(h, m=0, d=DAY):
    local = datetime(d.year, d.month, d.day, h, m).astimezone()
    return local.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def sec(h, m=0, d=DAY):
    return int(datetime(d.year, d.month, d.day, h, m).astimezone().timestamp())


def lines_to(p: Path, records) -> Path:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text("\n".join(r if isinstance(r, str) else json.dumps(r, ensure_ascii=False) for r in records) + "\n", encoding="utf-8")
    return p


def run(tmp_path, **kw):
    """当函数调用：返回（摘要，stats）。"""
    stats: dict = {}
    out = md.digest(cfg_for(tmp_path), DAY, tmp_path / "projects", **{"prefix": PREFIX, "agy": tmp_path / "agy", "stats": stats, **kw})
    return out, stats


def body_of(out: str, name: str) -> str:
    return out.split(f"## {name}\n")[1].split("\n## ")[0].strip()


def say(i: int, n: int, tag: str = "主人") -> str:
    """一句 n 个字、首尾都有记号的话：缩短一个字也认得出。"""
    head, tail = f"【{tag}第{i:03d}句】", f"【{tag}{i:03d}完】"
    return head + "话" * (n - len(head) - len(tail)) + tail


# ---- 四种来源的样例

def dispatch(task: str = "把假仓库的说明文档整理一遍", size: int = 5200) -> str:
    """Orca 派给工人的任务单（真的每条五六千字）。"""
    head = ("You are working inside Orca, a multi-agent IDE. You are a dispatched worker.\n"
            "Your coordinator's Orca session ID is: orca_session_id:00000000-0000-4000-8000-00000000c00d\n"
            "Your task ID is: task_0000000000aa\n"
            "Your Orca session ID is: orca_session_id:00000000-0000-4000-8000-0000000000f1\n\n"
            "The coordinator cannot see this chat. Reach it with the `orca orchestration` commands\n"
            "below: ask, report a blocker, and finish with one worker_done.\n\n"
            "=== CLI COMMANDS ===\n\n"
            "orca orchestration send --type worker_done --task-id task_0000000000aa --dispatch-id ctx_0000000000bb\n\n")
    head += "Use task-update --note for progress. " * ((2100 - len(head)) // 37 + 1)  # 真的截断点（2045 字）落在英文模板里
    text = head + "\n=== TASK ===\n# " + task + "\n"
    return text + "派活单里的假说明。" * ((size - len(text)) // 9 + 1)


def agy_in(text: str, t: str, truncate: bool = False) -> dict:
    if truncate and len(text) > 3000:  # transcript.jsonl 只留前 2045 字和结尾一段
        text = text[:2045] + f"<truncated {len(text.encode()) - 3000} bytes>" + text[-900:]
    c = (f"<USER_REQUEST>\n{text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n本地时间之类的系统附注\n</ADDITIONAL_METADATA>\n"
         "<USER_SETTINGS_CHANGE>\n换了模型\n</USER_SETTINGS_CHANGE>")
    return {"step_index": 0, "source": "USER_EXPLICIT", "type": "USER_INPUT", "status": "DONE", "created_at": t, "content": c,
            **({"truncated_fields": ["content"]} if truncate else {})}


def agy_out(text: str, t: str) -> dict:
    return {"step_index": 1, "source": "MODEL", "type": "PLANNER_RESPONSE", "status": "DONE", "created_at": t, "content": text}


def agy_jsonl(tmp_path, steps, conv="c0nv-1234-abcd") -> Path:
    """steps：（"in" / "out"，时，分，正文）。派活单照真的那样截断。"""
    recs = [s if isinstance(s, str) else agy_in(s[3], ts(s[1], s[2]), truncate=True) if s[0] == "in" else agy_out(s[3], ts(s[1], s[2]))
            for s in steps]
    return lines_to(tmp_path / "agy" / ("w" * 32) / "brain" / conv / ".system_generated" / "logs" / "transcript.jsonl", recs)


def _varint(n: int) -> bytes:
    out = bytearray()
    while True:
        b, n = n & 0x7F, n >> 7
        out.append(b | 0x80 if n else b)
        if not n:
            return bytes(out)


def _pb(field: int, data) -> bytes:
    if isinstance(data, int):
        return _varint(field << 3) + _varint(data)
    return _varint((field << 3) | 2) + _varint(len(data)) + data


def agy_db(tmp_path, steps, conv="c0nv-1234-abcd") -> Path:
    p = tmp_path / "agy" / ("w" * 32) / "conversations" / f"{conv}.db"
    p.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(p)
    db.execute("CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, has_subtrajectory numeric, metadata BLOB, "
               "error_details BLOB, permissions BLOB, task_details BLOB, render_info BLOB, step_payload BLOB, step_format INTEGER)")
    for idx, (kind, h, m, text) in enumerate(steps):
        meta = _pb(1, _pb(1, sec(h, m))) + _pb(3, 1)
        inner = _pb(19, _pb(2, text.encode())) if kind == "in" else _pb(20, _pb(1, text.encode()))
        db.execute("INSERT INTO steps (idx, step_type, status, has_subtrajectory, metadata, step_payload, step_format) VALUES (?,?,3,0,?,?,1)",
                   (idx, 14 if kind == "in" else 15, meta, _pb(1, 14 if kind == "in" else 15) + _pb(4, 3) + _pb(5, b"") + inner))
    db.commit()
    db.close()
    return p


AGY_MAKERS = {"jsonl": agy_jsonl, "db": agy_db}


def orca_user(text: str, t: str) -> dict:
    """Orca 里 Claude 会话的一条 user 记录：派活单和主人打的字字段一样。"""
    return {"parentUuid": None, "isSidechain": False, "promptId": "p-0001", "type": "user",
            "message": {"role": "user", "content": [{"type": "text", "text": text}]},
            "uuid": "00000000-0000-4000-8000-000000000001", "timestamp": t, "permissionMode": "bypassPermissions",
            "promptSource": "sdk", "sentAtMs": 0, "rowSource": "local", "turnOrigin": "sdk", "turnPromptId": "p-0001",
            "turnPosition": {"promptIndex": 0, "turnIndex": 0}, "turnAttributionKey": "k-0001", "userType": "external",
            "entrypoint": "orca", "cwd": "D:\\Notes\\Vault", "sessionId": "00000000-0000-4000-8000-0000000000aa",
            "version": "0.0.0", "gitBranch": "main", "dataFlowOn": True}


def human(text: str, t: str) -> dict:
    return {"type": "user", "timestamp": t, "origin": {"kind": "human"}, "message": {"role": "user", "content": text}}


def reply(text: str, t: str) -> dict:
    return {"type": "assistant", "timestamp": t, "message": {"role": "assistant", "content": [{"type": "text", "text": text}]}}


def cc_session(tmp_path, name, records, folder=PREFIX) -> Path:
    return lines_to(tmp_path / "projects" / folder / f"{name}.jsonl", records)


def chat_rows(tmp_path, texts) -> Path:
    return lines_to(tmp_path / "data" / "chat" / f"{DAY.isoformat()}.jsonl",
                    [{"at": f"{DAY.isoformat()}T09:{i % 60:02d}:00", "user": t, "reply": "好", "actions": []} for i, t in enumerate(texts)])


def fill(tmp_path, section: str, turns: list[tuple[str, str]], name: str = "s") -> None:
    """往某一节塞一个会话：[(主人的话, 助理回复或 ""), ...]，一分钟一句。"""
    at = [(9 + i // 60, i % 60) for i in range(len(turns))]
    if section == CHAT:
        chat_rows(tmp_path, [u for u, _ in turns])
    elif section == AGY:
        agy_jsonl(tmp_path, [x for (h, m), (u, r) in zip(at, turns) for x in [("in", h, m, u)] + ([("out", h, m, r)] if r else [])], conv=f"conv-{name}")
    else:
        recs = [x for (h, m), (u, r) in zip(at, turns) for x in [human(u, ts(h, m))] + ([reply(r, ts(h, m))] if r else [])]
        cc_session(tmp_path, name, recs, folder=PREFIX if section == CC else md.BOTS_PREFIX + "dev")


# ━━ A. 派活单、邮件、续接上下文不算主人的话

@pytest.mark.parametrize("src", ["jsonl", "db"])
def test_a_dispatch_is_not_owner_words(tmp_path, src):
    AGY_MAKERS[src](tmp_path, [("in", 9, 0, dispatch()), ("out", 9, 5, "工人回报：做完了")])
    out, _ = run(tmp_path)
    assert body_of(out, AGY) == "（无）"
    for s in ("a multi-agent IDE", "dispatched worker", "task_0000000000aa", "派活单里的假说明", "工人回报"):
        assert s not in out  # 换个叫法也查：整份摘要哪一节都不该有


@pytest.mark.parametrize("src", ["jsonl", "db"])
def test_a_owner_line_typed_later_in_dispatched_session_is_kept(tmp_path, src):
    AGY_MAKERS[src](tmp_path, [("in", 9, 0, dispatch()), ("out", 9, 5, "工人回报：做完了"),
                               ("in", 9, 30, "把输出改成表格再交"), ("out", 9, 31, "改成表格了")])
    body = body_of(run(tmp_path)[0], AGY)
    assert "- 用户：把输出改成表格再交\n  AI：改成表格了" in body
    assert body.count("- 用户：") == 1 and "a multi-agent IDE" not in body and "工人回报" not in body


@pytest.mark.parametrize("src", ["jsonl", "db"])
def test_a_owner_quoting_the_english_sentence_is_kept(tmp_path, src):
    """现在就是绿的（回归保护）：主人引用、询问这句英文，哪怕是会话第一句，也算主人的话。"""
    AGY_MAKERS[src](tmp_path, [
        ("in", 9, 0, "You are working inside Orca, a multi-agent IDE. You are a dispatched worker. 这句开头是谁加的"),
        ("in", 9, 1, "You are working inside Orca 是什么意思")])
    body = body_of(run(tmp_path)[0], AGY)
    assert "这句开头是谁加的" in body and "You are working inside Orca 是什么意思" in body and body.count("- 用户：") == 2


def test_a_dispatch_in_claude_session_file(tmp_path):
    """现在就是绿的（回归保护）：Claude 会话文件里的派活单不算，主人后来插的那句留下。"""
    cc_session(tmp_path, "worker", [orca_user(dispatch(), ts(9)), reply("工人回报：做完了", ts(9, 5)),
                                   orca_user("顺手把标题也改了", ts(9, 30)), reply("标题改了", ts(9, 31))])
    cc_session(tmp_path, "only", [orca_user(dispatch("另一张假单"), ts(10))])
    body = body_of(run(tmp_path)[0], CC)
    assert "- 用户：顺手把标题也改了\n  AI：标题改了" in body
    assert body.count("- 用户：") == 1 and "a multi-agent IDE" not in body and "一句也没解析出来" not in body


def test_a_dispatch_in_orca_db(tmp_path):
    """现在就是绿的（回归保护）：Orca 库里派活单带 from，主人打的带 typedBy。"""
    bots, orca = tmp_path / "bots", tmp_path / "orca"
    (bots / "dev").mkdir(parents=True)
    (bots / "dev" / "bot.json").write_text(json.dumps({"name": "开发助理"}, ensure_ascii=False), encoding="utf-8")
    (orca / "agy-sessions").mkdir(parents=True)
    sid = "orca_session_id:00000000-0000-4000-8000-0000000000f1"
    sender = {"kind": "agent", "senders": [{"party": {"terminalHandle": None, "orcaSessionId": "orca_session_id:00000000-0000-4000-8000-00000000c00d",
                                                       "address": "coordinator"}, "name": "主控", "agent": "claude", "bot": True, "relation": "coordinator"}],
              "orchestration": {"message": "task", "runId": "run_01", "taskId": "task_0000000000aa", "dispatchId": "ctx_0000000000bb"}}
    items = [("user", 9, 0, dispatch(), {"from": sender}), ("assistant", 9, 5, "工人回报：做完了", {}),
             ("user", 9, 30, "把结论写短一点", {"typedBy": {"by": "host"}}), ("assistant", 9, 31, "写短了", {})]
    db = sqlite3.connect(orca / "agent-session-domain.db")
    db.execute("CREATE TABLE agent_session_records (session_id TEXT PRIMARY KEY, record_json TEXT)")
    db.execute("INSERT INTO agent_session_records VALUES (?,?)", (sid, json.dumps(
        {"schemaVersion": 1, "sessionId": sid, "provider": "claude", "launchDirectory": str(bots / "dev"),
         "providerHandleChain": [{"linkId": "l1", "handle": {"provider": "claude", "sessionId": "f1", "leafUuid": None}}]}, ensure_ascii=False)))
    db.execute("CREATE TABLE journal_items (session_id TEXT, item_id TEXT, sequence INTEGER, sequence_index INTEGER, hidden INTEGER, root INTEGER, "
               "subagent_row INTEGER, kind TEXT, message_role TEXT, payload_json TEXT)")
    for seq, (role, h, m, text, extra) in enumerate(items):
        payload = {"itemId": f"i{seq}", "observedAt": sec(h, m) * 1000, "revision": 1, "sequence": seq, "turnScope": None,
                   "body": {"kind": "message", "role": role, "blocks": [{"type": "text", "text": text}], **extra}}
        db.execute("INSERT INTO journal_items VALUES (?,?,?,0,0,1,0,'message',?,?)", (sid, f"i{seq}", seq, role, json.dumps(payload, ensure_ascii=False)))
    db.commit()
    db.close()
    out, stats = run(tmp_path, agy=orca / "agy-sessions", bots_dir=bots)
    body = body_of(out, BOT)
    assert stats["source"] == "Orca 库"
    assert "- 用户：把结论写短一点\n  AI：写短了" in body and body.count("- 用户：") == 1
    assert "a multi-agent IDE" not in out and "工人回报" not in out


# ━━ B. 主人的话一个字不省

@pytest.mark.parametrize("section", [CHAT, CC, BOT, AGY])
def test_b_sixty_owner_lines_12000_chars_all_kept(tmp_path, section):
    """一个会话 60 条、共 12,000 字：单会话上限（3,500）、分节上限（4,000～10,000）都不许缩短或丢掉。
    长短交替（100 / 300 字）：每句正好 200 字的话，现在的「每条保前 200 字」碰巧一个字不缺，查不出来。"""
    words = [say(i, 100 if i % 2 else 300) for i in range(60)]
    assert sum(map(len, words)) == 12000
    fill(tmp_path, section, [(w, "") for w in words])
    out, stats = run(tmp_path)
    assert [w[:8] for w in words if w not in body_of(out, section)] == []
    assert len(out) <= md.TOTAL
    r = stats["receipt"]
    assert (r["owner_total"], r["shortened"], r["dropped"], r["pages"]) == (60, {}, {}, 1)


def test_b_owner_words_45000_chars_are_paged_nothing_missing_nothing_twice(tmp_path):
    """主人的话本身就超过总上限（30,000）才分页：各页合起来一条不缺、不重复。"""
    words = [say(i, 900) for i in range(50)]
    assert sum(map(len, words)) == 45000
    for k in range(5):
        fill(tmp_path, CC, [(w, "") for w in words[k * 10:(k + 1) * 10]], name=f"s{k}")
    first, stats = run(tmp_path, page=1)
    n = stats["receipt"]["pages"]
    assert n >= 2
    pages = [first] + [run(tmp_path, page=k)[0] for k in range(2, n + 1)]
    assert {w[:8]: sum(p.count(w) for p in pages) for w in words} == {w[:8]: 1 for w in words}
    for k, p in enumerate(pages, 1):
        assert len(p) <= md.TOTAL + 300
        assert p.startswith(f"以下是 {DAY.isoformat()} 的原始记录摘要")
        tail = "\n".join(p.strip().splitlines()[-3:])
        if k < n:
            assert f"还有 {n - k} 页" in tail and f"--page {k + 1}" in tail
        else:
            assert "--page" not in p and "还有" not in tail
    r = stats["receipt"]
    assert (r["owner_total"], r["shortened"], r["dropped"]) == (50, {}, {})
    with pytest.raises(ValueError):
        run(tmp_path, page=n + 1)  # 读过头不许悄悄给一份空的


def test_b_page_gives_whole_day_numbers_on_every_page(tmp_path):
    for k in range(5):
        fill(tmp_path, CC, [(say(k * 10 + i, 900), "") for i in range(10)], name=f"s{k}")
    assert run(tmp_path, page=1)[1]["receipt"] == run(tmp_path, page=2)[1]["receipt"]


# ━━ C. 没到总上限不省助理回复；到了只省回复，省到刚好放下

@pytest.mark.parametrize("section", [CC, BOT, AGY])
def test_c_replies_kept_while_under_total(tmp_path, section):
    """一个会话 20 轮约 7,800 字，超过单会话 3,500；整份才一万字左右，放得下就不省。"""
    turns = [(say(i, 100), say(i, 280, "回复")) for i in range(20)]
    fill(tmp_path, section, turns)
    out, stats = run(tmp_path)
    body = body_of(out, section)
    assert len(out) < md.TOTAL // 2
    assert [u[:8] for u, _ in turns if u not in body] == []
    assert [r[:8] for _, r in turns if r not in body] == []
    assert "省" not in body
    assert stats["receipt"]["replies_omitted"] == 0


def test_c_each_reply_still_at_most_300_chars(tmp_path):
    """现在就是绿的（回归保护）。"""
    fill(tmp_path, CC, [("问一句", "回" * 2000)])
    body = body_of(run(tmp_path)[0], CC)
    assert "回" * md.PER_REPLY + "…" in body and "回" * (md.PER_REPLY + 1) not in body


def test_c_over_total_only_replies_are_omitted_and_just_enough(tmp_path):
    """主人的话 25,000 字 + 回复 14,000 字：不分页，主人的话全在，只省回复，省到刚好放下，写明省了几条。"""
    turns = [(say(i, 500), say(i, 280, "回复")) for i in range(50)]
    for k in range(5):
        fill(tmp_path, CC, turns[k * 10:(k + 1) * 10], name=f"s{k}")
    out, stats = run(tmp_path)
    assert [u[:8] for u, _ in turns if u not in out] == []
    assert len(out) <= md.TOTAL
    gone = sum(r not in out for _, r in turns)
    assert 0 < gone < 50
    assert all(r in out or r[:8] not in out for _, r in turns)  # 回复要么整条在，要么整条省，不留半截
    assert len(out) > md.TOTAL - 1000, "还放得下三条回复就不该再省"
    m = re.search(r"省了 (\d+) 条助理回复", out)
    assert m and int(m[1]) == gone
    r = stats["receipt"]
    assert (r["replies_omitted"], r["pages"], r["shortened"], r["dropped"], r["owner_total"]) == (gone, 1, {}, {}, 50)


# ━━ D. 「没有主人的话」和「读不出来」分开

@pytest.mark.parametrize("src", ["jsonl", "db"])
def test_d_readable_session_without_owner_words_is_not_flagged(tmp_path, src):
    """读得懂、只是没有主人的话：只有派活单的，只有代理邮件的，当天动过但话都是别的日子说的。"""
    make = AGY_MAKERS[src]
    make(tmp_path, [("in", 9, 0, dispatch()), ("out", 9, 5, "工人回报")], conv="conv-dispatch")
    make(tmp_path, [("in", 9, 0, "[Agent mail. From a worker]\n──── From: STRUCTWORKER_abc ────\n[Payload: {}]")], conv="conv-mail")
    make(tmp_path, [("in", 0, 0, "The saved chat history below provides context for this conversation.\n旧上下文")], conv="conv-resume")
    out, stats = run(tmp_path)
    assert body_of(out, AGY) == "（无）"
    assert "一句也没解析出来" not in out and "格式变了" not in out
    assert stats["receipt"]["unreadable"] == {} and stats["receipt"]["owner_total"] == 0


def test_d_session_touched_today_but_spoken_on_other_days_is_not_flagged(tmp_path):
    lines_to(tmp_path / "agy" / ("w" * 32) / "brain" / "conv-old" / ".system_generated" / "logs" / "transcript.jsonl",
             [agy_in("前一天说的话", ts(9, d=DAY - timedelta(days=1))), agy_out("前一天的回复", ts(9, 1, d=DAY - timedelta(days=1)))])
    out, stats = run(tmp_path)
    assert body_of(out, AGY) == "（无）"
    assert stats["receipt"]["unreadable"] == {}


def _bad_cc(tmp_path):
    cc_session(tmp_path, "bad", ["{坏行", '{"type": "user", "content": "格式变了"}'])
    return CC


def _bad_agy_jsonl(tmp_path):
    agy_jsonl(tmp_path, ["{坏行", "[1, 2"], conv="conv-bad")
    return AGY


def _bad_agy_db(tmp_path):
    p = tmp_path / "agy" / ("w" * 32) / "conversations" / "conv-bad.db"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(b"\x00not a sqlite file" * 50)
    return AGY


@pytest.mark.parametrize("breaker", [_bad_cc, _bad_agy_jsonl, _bad_agy_db])
@pytest.mark.parametrize("alone", [True, False], ids=["alone", "next-to-good-session"])
def test_d_really_unreadable_file_is_flagged_with_section_and_count(tmp_path, breaker, alone):
    """真读不出来的要报：哪一节、几个文件。同一节别的会话读出来了也照报，好的那句照收。"""
    section = breaker(tmp_path)
    if not alone:
        fill(tmp_path, section, [("旁边这个会话是好的", "")], name="good")
    out, stats = run(tmp_path)
    body = body_of(out, section)
    assert re.search(r"有 1 个.*一句也没解析出来，可能格式变了", body)
    assert alone or "旁边这个会话是好的" in body
    assert stats["receipt"]["unreadable"] == {section: 1}
    assert all("一句也没解析出来" not in body_of(out, s) for s in (CC, BOT, AGY) if s != section)


# ━━ E. 回执：命令行才写，只有数字、节名

def receipt_file(tmp_path, day=DAY) -> Path:
    return tmp_path / "data" / "digest_receipts" / f"{day.isoformat()}.json"


def cli(tmp_path, monkeypatch, capsys, *extra):
    """跑命令行：返回（stdout, stderr, 退出码）。"""
    monkeypatch.setattr(md, "load_config", lambda: cfg_for(tmp_path))
    code = 0
    try:
        md.main(["--day", DAY.isoformat(), "--projects", str(tmp_path / "projects"), "--agy", str(tmp_path / "agy"),
                 "--bots", str(tmp_path / "bots"), *extra])
    except SystemExit as e:
        code = e.code or 0
    got = capsys.readouterr()
    return got.out, got.err, code


def check_shape(r: dict) -> None:
    assert set(r) == RECEIPT_KEYS and r["day"] == DAY.isoformat()
    assert all(type(r[k]) is int and r[k] >= 0 for k in ("owner_total", "pages", "replies_omitted")) and r["pages"] >= 1
    for k in ("shortened", "dropped", "unreadable"):
        assert isinstance(r[k], dict) and all(s in SECTIONS and type(n) is int and n > 0 for s, n in r[k].items())


def test_e_cli_writes_receipt_with_numbers_only(tmp_path, monkeypatch, capsys):
    chat_rows(tmp_path, ["暗号甲：对话框里说的", "暗号乙：第二句"])
    agy_jsonl(tmp_path, [("in", 9, 0, "暗号丙：在 Antigravity 里说的"), ("out", 9, 1, "暗号丁：回复")], conv="conv-secret-title")
    _bad_agy_jsonl(tmp_path)
    out, _, code = cli(tmp_path, monkeypatch, capsys)
    assert code == 0 and "暗号丙" in out
    raw = receipt_file(tmp_path).read_text(encoding="utf-8")
    r = json.loads(raw)
    check_shape(r)
    assert r == {"day": DAY.isoformat(), "owner_total": 3, "shortened": {}, "dropped": {}, "pages": 1, "replies_omitted": 0,
                 "unreadable": {AGY: 1}}
    flat = json.dumps(r, ensure_ascii=False)
    for s in ("暗号", "conv-", "c0nv", "transcript", tmp_path.name, "/", "\\", ".jsonl", ".db"):
        assert s not in flat  # 没有正文、会话标题、路径
    assert [p.name for p in receipt_file(tmp_path).parent.iterdir()] == [f"{DAY.isoformat()}.json"]  # 临时文件不留


def test_e_function_call_returns_receipt_but_writes_nothing(tmp_path):
    chat_rows(tmp_path, ["函数调用的一句"])
    _, stats = run(tmp_path)
    check_shape(stats["receipt"])
    assert stats["receipt"]["owner_total"] == 1
    assert not receipt_file(tmp_path).parent.exists()


def test_e_receipt_write_failure_still_prints_digest_and_says_so(tmp_path, monkeypatch, capsys):
    chat_rows(tmp_path, ["回执写不了也要看到这句"])
    receipt_file(tmp_path).parent.write_text("这里本该是文件夹", encoding="utf-8")
    out, err, _ = cli(tmp_path, monkeypatch, capsys)
    assert out.startswith(f"以下是 {DAY.isoformat()} 的原始记录摘要") and "回执写不了也要看到这句" in out
    assert "回执" in err
    assert str(tmp_path) not in err and "Traceback" not in err  # 报错里不露目录
    assert receipt_file(tmp_path).parent.read_text(encoding="utf-8") == "这里本该是文件夹"  # 不顺带删别的


# ━━ G. 补跑：重跑更新那天的回执，跑两次和跑一次一样

def test_g_rerun_replaces_stale_receipt_and_is_idempotent(tmp_path, monkeypatch, capsys):
    chat_rows(tmp_path, ["第一句", "第二句"])
    p = receipt_file(tmp_path)
    p.parent.mkdir(parents=True)
    p.write_text('{"day": "2026-11-23", "owner_total": 99, "shor', encoding="utf-8")  # 上次写到一半
    other = receipt_file(tmp_path, DAY - timedelta(days=1))
    other.write_text("别的日子的回执不许动", encoding="utf-8")
    out1, _, _ = cli(tmp_path, monkeypatch, capsys)
    once = p.read_bytes()
    assert json.loads(once)["owner_total"] == 2
    out2, _, _ = cli(tmp_path, monkeypatch, capsys)
    assert p.read_bytes() == once and out1 == out2
    assert other.read_text(encoding="utf-8") == "别的日子的回执不许动"
    assert sorted(x.name for x in p.parent.iterdir()) == sorted([p.name, other.name])


def test_g_cli_page_prints_that_page_and_keeps_whole_day_receipt(tmp_path, monkeypatch, capsys):
    words = [say(i, 900) for i in range(50)]
    for k in range(5):
        fill(tmp_path, BOT, [(w, "") for w in words[k * 10:(k + 1) * 10]], name=f"s{k}")
    out1, _, code1 = cli(tmp_path, monkeypatch, capsys)
    assert code1 == 0
    r1 = receipt_file(tmp_path).read_bytes()
    assert json.loads(r1)["pages"] >= 2 and "--page 2" in out1
    out2, err2, code2 = cli(tmp_path, monkeypatch, capsys, "--page", "2")
    assert code2 == 0, err2
    assert out2 != out1 and receipt_file(tmp_path).read_bytes() == r1
    n = json.loads(r1)["pages"]
    outs = [out1, out2] + [cli(tmp_path, monkeypatch, capsys, "--page", str(k))[0] for k in range(3, n + 1)]
    assert all(sum(o.count(w) for o in outs) == 1 for w in words)
    _, err, code = cli(tmp_path, monkeypatch, capsys, "--page", str(n + 1))
    assert code != 0 and "Traceback" not in err


# ━━ F. doctor「每日整理」

NOW = datetime(2026, 12, 27, 13, 0)  # 下午：昨天（12-26）已经算


def dcfg(tmp_path, memory: bool = True):
    return cfg_for(tmp_path, memory_dir=(tmp_path / "V" / "AI记忆") if memory else None)


def good(d: date, **kw) -> dict:
    return {"day": d.isoformat(), "owner_total": 12, "shortened": {}, "dropped": {}, "pages": 1, "replies_omitted": 0, "unreadable": {}, **kw}


def put(tmp_path, d: date, receipt="good", daily: bool = True, **kw) -> None:
    """某一天：receipt 是 "good"（好回执，kw 改字段）、None（不写）、别的字符串或 bytes（原样写进去）。"""
    if receipt is not None:
        p = receipt_file(tmp_path, d)
        p.parent.mkdir(parents=True, exist_ok=True)
        data = json.dumps(good(d, **kw), ensure_ascii=False) if receipt == "good" else receipt
        p.write_bytes(data if isinstance(data, bytes) else data.encode("utf-8"))
    if daily:
        f = tmp_path / "V" / "AI记忆" / "每日" / f"{d.isoformat()}.md"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text("---\n排了: 3\n---\n# 编的一天\n", encoding="utf-8")


def days_before(end: date, n: int = 7) -> list[date]:
    return [end - timedelta(days=i) for i in range(n - 1, -1, -1)]


WEEK = days_before(date(2026, 12, 26))  # 12-20 ～ 12-26


def lay(tmp_path, days=WEEK, skip=()) -> None:
    for d in days:
        if d not in skip:
            put(tmp_path, d)


def bad(tmp_path, now=NOW, cfg=None) -> str:
    with pytest.raises(doctor.Bad) as e:
        doctor._digest(cfg or dcfg(tmp_path), now=now)
    msg = str(e.value)
    assert str(tmp_path) not in msg and "Traceback" not in msg  # 不露数据目录
    return msg


def only_days(msg: str, *want: date, among=WEEK) -> None:
    """有问题的日子都点到名，没问题的不提。"""
    assert {d for d in among if d.isoformat() in msg} == set(want)


def test_f_seven_days_complete_and_never_runs_digest(tmp_path, monkeypatch):
    lay(tmp_path)
    monkeypatch.setattr(md, "digest", lambda *a, **k: pytest.fail("doctor 不许现算摘要"))
    msg = doctor._digest(dcfg(tmp_path), now=NOW)
    assert "7 天齐全" in msg and "省" not in msg


def test_f_today_is_not_counted(tmp_path):
    lay(tmp_path)  # 今天（12-27）没有回执也没有每日文件
    assert "7 天齐全" in doctor._digest(dcfg(tmp_path), now=NOW)
    assert "7 天齐全" in doctor._digest(dcfg(tmp_path), now=datetime(2026, 12, 27, 23, 59))


def test_f_one_day_missing(tmp_path):
    lay(tmp_path, skip=[date(2026, 12, 23)])
    msg = bad(tmp_path)
    only_days(msg, date(2026, 12, 23))
    assert "没有回执" in msg and "memory_digest" in msg and "--day 2026-12-23" in msg
    assert "齐全" not in msg and "回执坏了" not in msg


def test_f_two_days_missing_are_both_listed(tmp_path):
    lay(tmp_path, skip=[date(2026, 12, 21), date(2026, 12, 25)])
    msg = bad(tmp_path)
    only_days(msg, date(2026, 12, 21), date(2026, 12, 25))
    assert "--day 2026-12-21" in msg and "--day 2026-12-25" in msg


def test_f_owner_words_shortened_or_dropped(tmp_path):
    lay(tmp_path)
    put(tmp_path, date(2026, 12, 21), shortened={BOT: 3})
    put(tmp_path, date(2026, 12, 25), dropped={CC: 2, AGY: 41})
    msg = bad(tmp_path)
    only_days(msg, date(2026, 12, 21), date(2026, 12, 25))
    a, b = msg.split("2026-12-25")[0], msg.split("2026-12-25")[1]  # 哪天哪几节几条，对得上号
    assert BOT in a and re.search(r"(?<!\d)3 条", a) and CC not in a
    assert CC in b and re.search(r"(?<!\d)2 条", b) and AGY in b and "41 条" in b and BOT not in b
    assert "没有回执" not in msg and "回执坏了" not in msg


def test_f_unreadable_files(tmp_path):
    lay(tmp_path)
    put(tmp_path, date(2026, 12, 24), unreadable={AGY: 19})
    msg = bad(tmp_path)
    only_days(msg, date(2026, 12, 24))
    assert AGY in msg and re.search(r"(?<!\d)19 个", msg)


def test_f_only_replies_omitted_still_passes_and_mentions_it(tmp_path):
    lay(tmp_path)
    put(tmp_path, date(2026, 12, 24), replies_omitted=4)
    msg = doctor._digest(dcfg(tmp_path), now=NOW)
    assert "7 天齐全" in msg
    only_days(msg, date(2026, 12, 24))
    assert re.search(r"2026-12-24\D{0,12}4 条", msg)


def test_f_no_memory_dir_is_not_an_error(tmp_path):
    """公开模板的新用户：没配 memory_dir，没有回执，不报错，也不说「齐全」。"""
    msg = doctor._digest(dcfg(tmp_path, memory=False), now=NOW)
    assert "齐全" not in msg and "✗" not in msg


def test_f_configured_but_never_run_is_not_an_error(tmp_path):
    (tmp_path / "V" / "AI记忆").mkdir(parents=True)
    msg = doctor._digest(dcfg(tmp_path), now=NOW)
    assert "齐全" not in msg  # 一张回执都没有，不能写成「齐全」


def test_f_third_day_of_use_counts_from_first_receipt(tmp_path):
    lay(tmp_path, WEEK[-3:])
    assert "3 天齐全" in doctor._digest(dcfg(tmp_path), now=NOW)


def test_f_gap_after_first_receipt_is_reported(tmp_path):
    lay(tmp_path, WEEK[-3:], skip=[date(2026, 12, 25)])
    msg = bad(tmp_path)
    only_days(msg, date(2026, 12, 25))


def test_f_yesterday_not_run_yet_at_8am_is_fine(tmp_path):
    lay(tmp_path, skip=[date(2026, 12, 26)])
    msg = doctor._digest(dcfg(tmp_path), now=datetime(2026, 12, 27, 8, 0))
    assert "2026-12-26" not in msg


def test_f_yesterday_not_run_by_afternoon_is_reported(tmp_path):
    lay(tmp_path, skip=[date(2026, 12, 26)])
    msg = bad(tmp_path, now=datetime(2026, 12, 27, 15, 0))
    only_days(msg, date(2026, 12, 26))
    assert "--day 2026-12-26" in msg


def test_f_older_gap_still_reported_at_8am(tmp_path):
    lay(tmp_path, skip=[date(2026, 12, 25), date(2026, 12, 26)])
    only_days(bad(tmp_path, now=datetime(2026, 12, 27, 8, 0)), date(2026, 12, 25))


def test_f_across_new_year(tmp_path):
    days = days_before(date(2027, 1, 1))  # 12-26 ～ 01-01
    now = datetime(2027, 1, 2, 13, 0)
    lay(tmp_path, days)
    assert "7 天齐全" in doctor._digest(dcfg(tmp_path), now=now)
    receipt_file(tmp_path, date(2026, 12, 31)).unlink()
    receipt_file(tmp_path, date(2027, 1, 1)).unlink()
    msg = bad(tmp_path, now=now)
    only_days(msg, date(2026, 12, 31), date(2027, 1, 1), among=days)
    assert "--day 2026-12-31" in msg and "--day 2027-01-01" in msg


def test_f_receipt_without_daily_note(tmp_path):
    lay(tmp_path)
    (tmp_path / "V" / "AI记忆" / "每日" / "2026-12-22.md").unlink()
    msg = bad(tmp_path)
    only_days(msg, date(2026, 12, 22))
    assert "每日/2026-12-22.md" in msg and "没有回执" not in msg and "回执坏了" not in msg


D23 = date(2026, 12, 23)
BROKEN = {
    "空文件": "",
    "写到一半": '{"day": "2026-12-23", "owner_total": 12, "shor',
    "坏 JSON": "{坏了",
    "不是文字": b"\xff\xfe\x00\x81",
    "顶层是数组": "[]",
    "顶层是 null": "null",
    "少一个字段": json.dumps({k: v for k, v in good(D23).items() if k != "dropped"}),
    "数字是 null": json.dumps(good(D23, owner_total=None)),
    "数字是负的": json.dumps(good(D23, replies_omitted=-1)),
    "数字是字符串": json.dumps(good(D23, pages="1")),
    "字典写成数组": json.dumps(good(D23, shortened=[])),
    "条数不是数字": json.dumps(good(D23, unreadable={AGY: "很多"}, ), ensure_ascii=False),
    "别的日子的回执": json.dumps(good(date(2026, 12, 1))),
}


@pytest.mark.parametrize("raw", BROKEN.values(), ids=BROKEN.keys())
def test_f_broken_receipt_names_the_day(tmp_path, raw):
    lay(tmp_path)
    put(tmp_path, D23, receipt=raw)
    msg = bad(tmp_path)
    only_days(msg, D23)
    assert "回执坏了" in msg and "--day 2026-12-23" in msg and "没有回执" not in msg


def test_f_leftover_temp_file_counts_as_missing(tmp_path):
    lay(tmp_path, skip=[D23])
    (receipt_file(tmp_path, D23).parent / "2026-12-23.json.tmp").write_text('{"day": "2026-12', encoding="utf-8")
    msg = bad(tmp_path)
    only_days(msg, D23)
    assert "没有回执" in msg


def test_f_every_kind_of_problem_listed_in_one_go(tmp_path):
    lay(tmp_path, skip=[date(2026, 12, 21)])  # 不能缺第一天：第一张回执之前的不算
    put(tmp_path, date(2026, 12, 22), receipt="{坏了")
    put(tmp_path, date(2026, 12, 24), dropped={CHAT: 5})
    put(tmp_path, date(2026, 12, 26), replies_omitted=2)  # 只省回复的不算问题
    (tmp_path / "V" / "AI记忆" / "每日" / "2026-12-25.md").unlink()
    msg = bad(tmp_path)
    only_days(msg, date(2026, 12, 21), date(2026, 12, 22), date(2026, 12, 24), date(2026, 12, 25))
    assert "没有回执" in msg and "回执坏了" in msg and CHAT in msg and "每日/2026-12-25.md" in msg


def test_f_run_passes_now_and_a_broken_receipt_does_not_drag_other_checks(tmp_path, capsys):
    cfg = dcfg(tmp_path)
    lay(tmp_path)
    doctor.run(cfg, now=NOW)
    before = capsys.readouterr().out.splitlines()
    assert [l for l in before if "每日整理" in l] == [next(l for l in before if l.startswith("✓ 每日整理：") and "7 天齐全" in l)]
    put(tmp_path, D23, receipt=b"\xff\xfe\x00\x81")
    assert doctor.run(cfg, now=NOW) == 1
    after = capsys.readouterr().out.splitlines()
    mine = [l for l in after if "每日整理" in l]
    assert len(mine) == 1 and mine[0].startswith("✗ 每日整理：") and "2026-12-23" in mine[0] and "Error" not in mine[0]
    assert [l for l in after if "每日整理" not in l] == [l for l in before if "每日整理" not in l]
    assert len(after) == len(before) == len(doctor.CHECKS)
