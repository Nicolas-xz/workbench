"""config.env 读取工作台私有 data/.env 的测试。"""
from datetime import date
from threading import Event

import pytest
from fastapi.testclient import TestClient

from tools import starter
from workbench import api, config, french_life

KICK = french_life._kick  # conftest 会把它换成不起后台，这里要测真的
KEY = "WORKBENCH_TEST_SECRET=made-up\n"


def test_env_reads_workbench_dotenv_without_global_env(tmp_path, monkeypatch):
    p = tmp_path / ".env"
    p.write_text("# comment\nWORKBENCH_TEST_SECRET = 'abc123'\n", encoding="utf-8")
    monkeypatch.delenv("WORKBENCH_TEST_SECRET", raising=False)
    monkeypatch.setattr(config, "ENV_FILE", p)
    assert config.env("WORKBENCH_TEST_SECRET") == "abc123"
    assert config.env("WORKBENCH_MISSING_SECRET") is None

    monkeypatch.setenv("WORKBENCH_TEST_SECRET", "override")
    assert config.env("WORKBENCH_TEST_SECRET") == "override"


def test_demo_skips_user_credentials(monkeypatch):
    from workbench import config
    monkeypatch.setenv("WORKBENCH_DEMO", "1")
    monkeypatch.setenv("WORKBENCH_TEST_DIR", "sandbox")
    monkeypatch.setenv("EXAMPLE_SETTING", "local")
    assert config.env("EXAMPLE_SETTING") is None
    monkeypatch.delenv("WORKBENCH_TEST_DIR")
    assert config.env("EXAMPLE_SETTING") == "local"


@pytest.mark.parametrize("raw,expected", [
    (("# 密钥配置\n" + KEY).encode("gbk"), "made-up"),
    ((KEY + "# 密钥配置\n").encode("gbk"), "made-up"),
    (("# 密钥配置\n" + KEY).encode("utf-8"), "made-up"),
    (KEY.encode("utf-8-sig"), "made-up"),
    (bytes(range(128, 256)) * 4, None),
    (KEY.encode("utf-16"), None),
], ids=["gbk-before", "gbk-after", "utf8", "bom", "garbage", "utf16"])
def test_dotenv_survives_other_encodings(tmp_path, raw, expected):
    p = tmp_path / ".env"
    p.write_bytes(raw)
    assert config._dotenv("WORKBENCH_TEST_SECRET", p) == expected


def test_dotenv_unreadable_is_none(tmp_path):
    assert config._dotenv("WORKBENCH_TEST_SECRET", tmp_path) is None  # 是个文件夹，读不了
    assert config._dotenv("WORKBENCH_TEST_SECRET", tmp_path / "missing") is None


def test_french_packs_with_gbk_dotenv(tmp_path, monkeypatch):
    """页面请求里就要读密钥：注释不是 UTF-8 也不许 500，而且认得出有密钥、照常起后台。"""
    cfg = config.from_raw(starter.library(tmp_path, date.today(), False))
    cfg.db_path.parent.mkdir(parents=True, exist_ok=True)
    (tmp_path / "gbk.env").write_bytes("# 密钥配置\nANTHROPIC_API_KEY=made-up\n".encode("gbk"))
    for name in ("ANTHROPIC_API_KEY", "WORKBENCH_DEMO", "WORKBENCH_TEST_DIR"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(config, "ENV_FILE", tmp_path / "gbk.env")
    monkeypatch.setattr(api, "load_config", lambda: cfg)
    started = Event()
    monkeypatch.setattr(french_life, "generate_daily", lambda *_: started.set())  # 不真的连 AI
    monkeypatch.setattr(french_life, "_gen_tried", {})
    monkeypatch.setattr(french_life, "_kick", KICK)
    r = TestClient(api.app, raise_server_exceptions=False).get("/api/french/packs")
    assert r.status_code == 200
    assert r.json()["generating"] is True and started.wait(10)
