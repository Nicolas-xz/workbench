from datetime import date
from types import SimpleNamespace as NS

from workbench import memory_digest, practice, tutor
from workbench.config import Config


def cfg(tmp_path):
    return Config(tmp_path / "s.json", tmp_path / "m.html", tmp_path, tmp_path / "w.db", "V",
                  map_progress_json=tmp_path / "4" / "进度.json")



TASK = """# 实验：打印 x
课: py02
难度: 1

1. 让程序打印 4

## 答案
1. x = 4
"""


def lab(tmp_path, code="x = 3\n"):
    d = tmp_path / "场" / "py02-1-x"
    d.mkdir(parents=True)
    (d / "任务.md").write_text(TASK, encoding="utf-8")
    (d / "x.py").write_text(code, encoding="utf-8")
    (d / "test_check.py").write_text("import x\ndef test_x():\n    assert x.x == 4, '要打印 4'\n", encoding="utf-8")
    return tmp_path / "场"


class Fake:
    def __init__(self, text="你觉得 x 里现在装着几？", stop="end_turn"):
        self.sent, self.text, self.stop = None, text, stop
        self.beta = NS(messages=NS(create=self.create))

    def create(self, **kw):
        self.sent = kw
        return NS(content=[NS(type="text", text=self.text)], stop_reason=self.stop)


def test_prompt_has_task_code_output_round(tmp_path):
    f = Fake()
    out = tutor.ask(lab(tmp_path), "py02-1-x", 2, cfg(tmp_path), client=f)
    assert out == {"ok": True, "reply": "你觉得 x 里现在装着几？"}
    [note] = (tmp_path / "4" / "编码课" / "AI老师对话").glob("*｜AI老师对话.md")
    assert out["reply"] in note.read_text(encoding="utf-8")
    assert out["reply"] in memory_digest._tutor(cfg(tmp_path), date.fromisoformat(note.name[:10]))
    msg = f.sent["messages"][0]["content"]
    for s in ("让程序打印 4", "x = 4", "x = 3", "要打印 4", "第 2 次没过"):
        assert s in msg
    assert "不贴完整答案" in f.sent["system"] and f.sent["max_tokens"] <= 2000


def test_green_does_not_call(tmp_path):
    f = Fake()
    assert tutor.ask(lab(tmp_path, "x = 4\n"), "py02-1-x", 1, cfg(tmp_path), client=f) == {"ok": False}
    assert f.sent is None


def test_no_key_or_refusal(tmp_path, monkeypatch):
    root = lab(tmp_path)
    monkeypatch.setattr(tutor.chat, "_key", lambda: None)
    assert tutor.ask(root, "py02-1-x", 1, cfg(tmp_path)) == {"ok": False}
    assert tutor.ask(root, "py02-1-x", 1, cfg(tmp_path), client=Fake(stop="refusal")) == {"ok": False}


def test_api(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from workbench import api
    root = lab(tmp_path)
    monkeypatch.setattr(practice, "PRACTICE_DEFAULT", root)
    monkeypatch.setattr(api, "load_config", lambda: cfg(tmp_path))
    monkeypatch.setattr(tutor.chat, "_key", lambda: None)
    t = TestClient(api.app)
    assert t.post("/api/practice/py02-1-x/tutor", json={"round": 1}).json() == {"ok": False}
    assert t.post("/api/practice/nope/tutor", json={"round": 1}).status_code == 404


def test_log_tutor_appends_check_and_reply(tmp_path):
    c = cfg(tmp_path)
    task = {"lesson": "py02", "title": "打印 x"}
    assert tutor.log_tutor(c, task, "py02-1-x", 1, "AssertionError: 要打印 4\n更多", "你觉得 x 里装着几？\n再看一眼。") is None
    tutor.log_tutor(c, task, "py02-1-x", 2, "", "第二次")
    [p] = (tmp_path / "4" / "编码课" / "AI老师对话").glob("*｜AI老师对话.md")
    text = p.read_text(encoding="utf-8")
    assert text.startswith("---\ntags:\n  - 编码课") and text.count("# ") >= 1 and text.count("### ") == 2
    assert "py02 · 打印 x（第 1 次没过）" in text and "- 检查说：AssertionError: 要打印 4\n" in text
    assert "  > 你觉得 x 里装着几？\n  > 再看一眼。" in text and "（第 2 次没过）" in text
