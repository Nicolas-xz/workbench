"""周编号。judgment.py 靠它判断这周提过建议没有。"""
from datetime import date


def week_id(d: date) -> str:
    y, w, _ = d.isocalendar()
    return f"{y}-W{w:02d}"
