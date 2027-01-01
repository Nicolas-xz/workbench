from datetime import date

import pytest

from workbench import backup, config, radar


def test_retired_source_in_config(tmp_path):
    with pytest.raises(ValueError, match="已退役付费 X 官方 API，请改用本机 rsshub"):
        config.Config(tmp_path, tmp_path, tmp_path, tmp_path, "V", radar_x_source="api")


def test_env_file_skipped_by_daily_backup(tmp_path):
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    (data_dir / "config.json").write_text("{}", encoding="utf-8")
    (data_dir / "extra.env").write_text("FAKE-BEARER", encoding="utf-8")
    target = backup.run(data_dir, dest=tmp_path / "bk", today=date(2026, 12, 21))
    assert (target / "config.json").exists()  # 备份确实跑了
    assert not (target / "extra.env").exists()
    for f in target.rglob("*"):
        if f.is_file():
            assert b"FAKE-BEARER" not in f.read_bytes(), f


def test_x_hot_never_fetched_error_is_none_like_github(tmp_path):
    db = radar.connect(tmp_path / "radar.db")
    boards = {b: radar.get_board(db, b) for b in radar.BOARDS}
    db.close()
    for b, data in boards.items():
        assert data["error"] is None, b  # 合同：error 只写最近一次抓取失败的原因
        assert data["as_of"] is None and data["items"] == []
