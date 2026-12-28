import json
from datetime import date

from workbench import spaced_review
from workbench.config import Config


def test_spaced_review_extracts_interleaves_and_grades(tmp_path):
    ai = tmp_path / "04-AI学习"
    (ai / "AI学习课").mkdir(parents=True)
    rec = ai / "AI学习课" / "学习记录.md"
    rec.write_text(
        "# AI 学习记录\n\n"
        "<!-- lesson:p17 -->\n"
        "### 2026-11-28 · AI 原理 · append\n"
        "- 先猜后看第一次猜错：\n"
        "  - a = [1]; print(a.append(2)) 印出什么？ —— 我选了「[1, 2]」，对的是「None」\n"
        "  - b = [3]; b.append(4) 后 len(b)？ —— 我选了「1」，对的是「2」\n\n"
        "<!-- lesson:p11 -->\n"
        "### 2026-11-30 · AI 原理 · 温度\n"
        "- 第一次答错：\n"
        "  - 温度 0 一定不出错吗？ —— 我选了「对」，对的是「不对」\n",
        encoding="utf-8",
    )
    cfg = Config(tmp_path / "s.json", tmp_path / "m.html", tmp_path / "c", tmp_path / "w.db", "V", map_progress_json=ai / "p.json")
    today = date(2026, 12, 2)
    q = spaced_review.due_queue(cfg, limit=6, today=today)
    assert q["due_total"] == 3 and len(q["cards"]) == 3
    # Interleaving: two p17 cards should not be adjacent when p11 is present
    srcs = [c["source_id"] for c in q["cards"]]
    assert not (srcs[0] == srcs[1] == "p17") and not (srcs[1] == srcs[2] == "p17")

    first = q["cards"][0]["id"]
    g1 = spaced_review.grade(first, True, cfg, today=today)
    assert g1["days"] == 1 and g1["next_due"] == "2026-12-03"
    assert spaced_review.due_queue(cfg, limit=6, today=today)["due_total"] == 2

    # Next day passes again -> advances to D+3
    g2 = spaced_review.grade(first, True, cfg, today=date(2026, 12, 3))
    assert g2["days"] == 3 and g2["next_due"] == "2026-12-06"
    # Fail resets to D+1
    g3 = spaced_review.grade(first, False, cfg, today=date(2026, 12, 6))
    assert g3["days"] == 1 and g3["stage"] == 0 and g3["next_due"] == "2026-12-07"


def test_passed_lesson_without_mistakes_enters_feynman_review(tmp_path):
    ai = tmp_path / "04-AI学习"
    topic = ai / "AI学习课" / "AI原理与编排"
    topic.mkdir(parents=True)
    (topic / "_topic.md").write_text("---\nline: ai\nname: AI原理与编排\n---\n", encoding="utf-8")
    (topic / "p1.md").write_text(
        "---\nid: p1\ntitle: 测试课\nvideo: 7xTGNNLPyMI\nvideo_t: 0\nvideo_title: Deep Dive\nvideo_ch: Karpathy\nvideo_seg: 看前 20 分钟\n---\n"
        "## 讲给十岁的你\n核心内容\n"
        "## 流程图\n```mermaid\nflowchart TD\nA-->B\n```\n"
        "## AI 替你做了什么\n推理\n"
        "## AI 常在哪跑偏\n- 幻觉\n"
        "## 你要做的判断\n- 核查\n"
        "## 过关题\n```json\n"
        '[{"q":"q1","c":["a","b","c"],"a":0,"e":"e1"},{"q":"q2","c":["a","b","c"],"a":0,"e":"e2"},'
        '{"q":"q3","c":["a","b","c"],"a":0,"e":"e3"},{"q":"q4","c":["a","b","c"],"a":0,"e":"e4"}]\n```\n'
        "## 费曼反诘\n```json\n"
        '{"q":"为什么大模型会一本正经胡说？","rubric":["参数有损压缩","缺乏知识边界校准"],"ref":"权重压缩了高频知识但没有精确事实指针。"}\n```\n',
        encoding="utf-8",
    )
    rec = ai / "AI学习课" / "学习记录.md"
    rec.write_text("<!-- lesson:p1 -->\n### 2026-12-01 · AI原理与编排 · 测试课\n- 第一次就全对。\n", encoding="utf-8")
    cfg = Config(tmp_path / "s.json", tmp_path / "m.html", tmp_path / "c", tmp_path / "w.db", "V", map_progress_json=ai / "p.json")
    q = spaced_review.due_queue(cfg, limit=6, today=date(2026, 12, 2))
    assert q["due_total"] == 1
    card = q["cards"][0]
    assert card["kind"] == "feynman" and card["source_id"] == "p1"
    assert "为什么大模型会一本正经胡说" in card["q"]
    assert "参数有损压缩" in card["explain"]


def test_code_cards_and_peeked_labs_are_dropped_before_the_limit(tmp_path):
    """12-27 不要编码课了：先去掉再截断，不然 20 张名额会被占满；存过的进度不动"""
    ai = tmp_path / "04-AI学习"
    (ai / "AI学习课").mkdir(parents=True)
    miss = lambda k: f"  - 题{k}？ —— 我选了「甲」，对的是「乙」\n"
    (ai / "AI学习课" / "学习记录.md").write_text(
        "".join(f"<!-- code:py{i} -->\n### 2026-11-28 · 编码课 · 编的\n- 先猜后看第一次猜错：\n{miss(i)}\n" for i in range(30))
        + f"<!-- lesson:p11 -->\n### 2026-11-28 · 原理 · 编的\n- 第一次答错：\n{miss('原理')}", encoding="utf-8")
    lab = tmp_path / "练习场" / "py02-3"
    lab.mkdir(parents=True)
    (lab / "任务.md").write_text("# 编的实验\n课：py02\n难度：3\n1. 写出来\n", encoding="utf-8")
    (tmp_path / "practice-peek.json").write_text('{"py02-3": "2026-11-28"}', encoding="utf-8")
    cfg = Config(tmp_path / "s.json", tmp_path / "m.html", tmp_path / "c", tmp_path / "w.db", "V", map_progress_json=ai / "p.json", practice_dir=tmp_path / "练习场")
    old = {spaced_review._cid("code", "py1", "题1？"): {"stage": 4, "streak": 5, "due": "2027-01-20"}}
    spaced_review.state_path(cfg).write_text(json.dumps(old), encoding="utf-8")
    for limit in (1, 20):
        q = spaced_review.due_queue(cfg, limit=limit, today=date(2026, 12, 2))
        assert [c["source_id"] for c in q["cards"]] == ["p11"]
        assert (q["due_total"], q["total"], q["mastered"]) == (1, 1, 0)
    spaced_review.grade(q["cards"][0]["id"], True, cfg, today=date(2026, 12, 2))
    assert json.loads(spaced_review.state_path(cfg).read_text(encoding="utf-8")).items() >= old.items()
    assert (tmp_path / "practice-peek.json").read_text(encoding="utf-8") == '{"py02-3": "2026-11-28"}'


def test_grade_same_day_is_idempotent_and_keeps_first_result(tmp_path):
    cfg = Config(tmp_path / "s.json", tmp_path / "m.html", tmp_path / "c", tmp_path / "w.db", "V")
    d1, d2 = date(2026, 12, 2), date(2026, 12, 3)

    c1 = "sr_lesson_p1_aaaa1111"
    g1 = spaced_review.grade(c1, True, cfg, today=d1)
    assert g1 == {"ok": True, "id": c1, "stage": 0, "streak": 1, "days": 1, "next_due": "2026-12-03"}
    raw1 = spaced_review.state_path(cfg).read_bytes()
    # 同一天记第二次、第三次：文件逐字节不变，返回完全相同
    assert spaced_review.grade(c1, True, cfg, today=d1) == g1
    assert spaced_review.grade(c1, True, cfg, today=d1) == g1
    assert spaced_review.state_path(cfg).read_bytes() == raw1

    # 第二天再记照常升级
    g2 = spaced_review.grade(c1, True, cfg, today=d2)
    assert g2 == {"ok": True, "id": c1, "stage": 1, "streak": 2, "days": 3, "next_due": "2026-12-06"}
    raw2 = spaced_review.state_path(cfg).read_bytes()
    assert spaced_review.grade(c1, False, cfg, today=d2) == g2
    assert spaced_review.state_path(cfg).read_bytes() == raw2

    # 第一次错、第二次对：仍是错的那次
    c2 = "sr_lesson_p2_bbbb2222"
    gf = spaced_review.grade(c2, False, cfg, today=d1)
    assert gf == {"ok": True, "id": c2, "stage": 0, "streak": 0, "days": 1, "next_due": "2026-12-03"}
    raw_f = spaced_review.state_path(cfg).read_bytes()
    assert spaced_review.grade(c2, True, cfg, today=d1) == gf
    assert spaced_review.state_path(cfg).read_bytes() == raw_f


def test_grade_missing_or_bad_last_does_not_error(tmp_path):
    cfg = Config(tmp_path / "s.json", tmp_path / "m.html", tmp_path / "c", tmp_path / "w.db", "V")
    today = date(2026, 12, 2)
    cases = {
        "sr_lesson_m_00000001": {"stage": 0, "streak": 1, "due": "2026-12-03"},
        "sr_lesson_m_00000002": {"stage": 0, "streak": 1, "due": "2026-12-03", "last": None},
        "sr_lesson_m_00000003": {"stage": 0, "streak": 1, "due": "2026-12-03", "last": "not-a-date"},
        "sr_lesson_m_00000004": {"stage": 0, "streak": 1, "due": "2026-12-03", "last": 20261202},
    }
    spaced_review.state_path(cfg).write_text(json.dumps(cases), encoding="utf-8")
    for cid in cases:
        res = spaced_review.grade(cid, True, cfg, today=today)
        assert res["stage"] == 1 and res["days"] == 3 and res["next_due"] == "2026-12-05"


def test_grade_concurrent_10_cards_all_persisted(tmp_path):
    import threading

    for r in range(5):
        cfg = Config(tmp_path / f"s{r}.json", tmp_path / f"m{r}.html", tmp_path / f"c{r}",
                     tmp_path / f"w{r}.db", "V")
        today = date(2026, 12, 2)
        cids = [f"sr_lesson_p{i}_0000000{i}" for i in range(10)]
        barrier = threading.Barrier(len(cids))
        errors = []

        def worker(cid):
            try:
                barrier.wait(timeout=5)
                spaced_review.grade(cid, True, cfg, today=today)
            except BaseException as e:
                errors.append(e)

        ts = [threading.Thread(target=worker, args=(cid,)) for cid in cids]
        for t in ts:
            t.start()
        for t in ts:
            t.join(timeout=10)
        assert not errors, f"第 {r} 轮报错：{errors}"
        st = json.loads(spaced_review.state_path(cfg).read_text(encoding="utf-8"))
        assert set(cids).issubset(st.keys()), f"第 {r} 轮丢失卡片：{set(cids) - set(st.keys())}"
