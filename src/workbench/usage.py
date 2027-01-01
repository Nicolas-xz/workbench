"""本机 AI 配额与按日 Token 用量只读聚合模块（/api/usage/local）。

设计原则：
- 仅直接读取本地 JSON / JSONL 文件，绝不调用子进程，绝不写入任何文件。
- 未配置 usage_sources 时直接返回 {"enabled": False}，保证公开版零报错、零隐私泄漏。
- 返回值、warnings 与日志中绝不出现本地路径、账号 ID、邮箱或原始英文异常。
"""
import copy
import json
import os
import re
import stat
import threading
import time
from datetime import date, datetime, time as dt_time, timedelta, timezone
from functools import partial
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DEFAULT_DAYS = 14
MIN_DAYS = 7
MAX_DAYS = 30
CACHE_TTL = 60.0
STALE_AFTER_SEC = 3600
MAX_CACHE_ENTRIES = 32

TOKEN_PROVIDERS = ["claude", "codex"]
NOTE = "Gemini 与 Antigravity 仅显示配额百分比，暂无精确 Token 日志"
QUOTA_ORDER = (
    ("claude", "Claude"),
    ("codex", "Codex"),
    ("gemini", "Gemini"),
    ("agy_claude", "AGY Claude"),
)
SOURCE_KEYS = (
    "orca_readings_file",
    "orca_claude_usage_file",
    "orca_codex_usage_file",
    "claude_projects_dir",
    "codex_sessions_dir",
)
_DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

_CACHE_LOCK = threading.Lock()
_CACHE: dict[tuple, tuple[float, dict]] = {}


def clear_cache() -> None:
    with _CACHE_LOCK:
        _CACHE.clear()


def _monotonic() -> float:
    return time.monotonic()


def _now(tz: ZoneInfo) -> datetime:
    return datetime.now(tz)


def _reject_json_constant(token: str):
    raise ValueError(f"unsupported json constant: {token}")


def _strict_json_loads(text: str):
    return json.loads(text, parse_constant=_reject_json_constant)


def _add_warning(warnings: list[str], msg: str) -> None:
    if msg not in warnings:
        warnings.append(msg)


def _extract_sources(cfg) -> tuple[str | None, str | None, str | None, str | None, str | None] | None:
    raw = getattr(cfg, "usage_sources", None)
    if not isinstance(raw, dict):
        return None
    vals: list[str | None] = []
    for key in SOURCE_KEYS:
        v = raw.get(key)
        if isinstance(v, Path):
            s = str(v).strip()
        elif isinstance(v, str):
            s = v.strip()
        else:
            s = ""
        vals.append(s or None)
    if not any(vals):
        return None
    return (vals[0], vals[1], vals[2], vals[3], vals[4])


def _parse_day_str(val) -> date | None:
    if not isinstance(val, str) or not _DAY_RE.fullmatch(val):
        return None
    try:
        return date.fromisoformat(val)
    except ValueError:
        return None


def _latest_iso(dts: list[datetime | None]) -> str | None:
    valid = [dt for dt in dts if dt is not None]
    if not valid:
        return None
    return max(valid, key=lambda dt: dt.timestamp()).isoformat()


def _resolve_tz(tz_name: str | None, warnings: list[str]) -> tuple[ZoneInfo, str]:
    name = tz_name.strip() if isinstance(tz_name, str) and tz_name.strip() else "Europe/Paris"
    try:
        return ZoneInfo(name), name
    except (ZoneInfoNotFoundError, ValueError, KeyError):
        _add_warning(warnings, "配置中的时区无效，已回退为默认时区")
        return ZoneInfo("Europe/Paris"), "Europe/Paris"


def _clamp_days(days: int) -> int:
    if isinstance(days, bool) or not isinstance(days, int):
        return DEFAULT_DAYS
    return max(MIN_DAYS, min(MAX_DAYS, days))


_MAX_NUMBER = 10**18


def _out_of_range(val) -> bool:
    return isinstance(val, (int, float)) and not -_MAX_NUMBER <= val <= _MAX_NUMBER


def _finite_number(val) -> float | None:
    if isinstance(val, bool) or not isinstance(val, (int, float)):
        return None
    try:
        return None if _out_of_range(val) else float(val)
    except OverflowError:
        return None


def _opt_nonneg_int(val) -> int | None:
    if _finite_number(val) is None or val < 0:
        return None
    try:
        return int(val)
    except OverflowError:
        return None


def _nonneg_int(val) -> int:
    v = _opt_nonneg_int(val)
    return v if v is not None else 0


def _parse_timestamp(raw, tz: ZoneInfo) -> datetime | None:
    if isinstance(raw, str):
        s = raw.strip()
        if not s:
            return None
        try:
            dt = datetime.fromisoformat(s)
        except ValueError:
            return None
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        try:
            return dt.astimezone(tz)
        except (OverflowError, OSError, ValueError):
            return None
    num = _finite_number(raw)
    if num is None or num <= 0:
        return None
    sec = num / 1000.0 if num >= 1e12 else num
    try:
        return datetime.fromtimestamp(sec, tz=timezone.utc).astimezone(tz)
    except (OverflowError, OSError, ValueError):
        return None


def _iso_from_sec(sec: float | None, tz: ZoneInfo) -> str | None:
    if sec is None or sec <= 0:
        return None
    try:
        return datetime.fromtimestamp(sec, tz=tz).isoformat()
    except (OverflowError, OSError, ValueError):
        return None


def _classify_series_key(key: str) -> tuple[str, str] | None:
    parts = key.split("|")
    if len(parts) < 4 or parts[0].strip().lower() != "local":
        return None
    provider = parts[1].strip().lower()
    window = parts[-1].strip().lower()
    if window == "gemini-5h" and provider in ("antigravity", "agy", "gemini"):
        return ("gemini", "five_hour")
    if window == "gemini-weekly" and provider in ("antigravity", "agy", "gemini"):
        return ("gemini", "weekly")
    if window == "3p-5h" and provider in ("antigravity", "agy", "agy_claude", "claude"):
        return ("agy_claude", "five_hour")
    if window == "3p-weekly" and provider in ("antigravity", "agy", "agy_claude", "claude"):
        return ("agy_claude", "weekly")
    if provider == "claude":
        if window == "session":
            return ("claude", "five_hour")
        if window == "weekly":
            return ("claude", "weekly")
    if provider == "codex":
        if window == "session":
            return ("codex", "five_hour")
        if window == "weekly":
            return ("codex", "weekly")
    return None


def _read_quotas(orca_path_str: str | None, now_local: datetime, tz: ZoneInfo,
                 warnings: list[str]) -> list[dict]:
    best: dict[tuple[str, str], tuple[float, float, float | None]] = {}
    if orca_path_str:
        path = Path(orca_path_str).expanduser()
        text = None
        try:
            text = path.read_text(encoding="utf-8-sig")
        except FileNotFoundError:
            _add_warning(warnings, "未找到配额读数文件，暂不显示实时配额")
        except (OSError, UnicodeDecodeError):
            _add_warning(warnings, "配额读数文件无法读取，暂不显示实时配额")

        if text is not None:
            try:
                data = _strict_json_loads(text)
            except ValueError:
                data = None
            series = data.get("series") if isinstance(data, dict) else None
            if not isinstance(series, dict):
                _add_warning(warnings, "配额读数文件格式异常，暂不显示实时配额")
            else:
                for key, entry in series.items():
                    if not isinstance(key, str) or not isinstance(entry, dict):
                        continue
                    target = _classify_series_key(key)
                    if target is None:
                        continue
                    points = entry.get("points")
                    if not isinstance(points, list):
                        continue
                    for pt in points:
                        if not isinstance(pt, (list, tuple)) or len(pt) < 2:
                            continue
                        if any(_out_of_range(v) for v in pt[:3]):
                            _add_warning(warnings, "部分配额读数超出范围，已跳过")
                            continue
                        rec_sec = _finite_number(pt[0])
                        used_raw = _finite_number(pt[1])
                        if rec_sec is None or used_raw is None or rec_sec <= 0:
                            continue
                        reset_raw = pt[2] if len(pt) >= 3 else None
                        reset_sec = _finite_number(reset_raw) if reset_raw is not None else None
                        if reset_sec is not None and reset_sec <= 0:
                            reset_sec = None
                        prev = best.get(target)
                        if prev is None or rec_sec >= prev[0]:
                            best[target] = (rec_sec, used_raw, reset_sec)

    now_ts = now_local.timestamp()
    out = []
    for qid, label in QUOTA_ORDER:
        item = {"id": qid, "label": label, "five_hour": None, "weekly": None}
        for slot in ("five_hour", "weekly"):
            rec = best.get((qid, slot))
            if rec is None:
                continue
            rec_sec, used_raw, reset_sec = rec
            recorded_at = _iso_from_sec(rec_sec, tz)
            if recorded_at is None:
                continue
            used_pct = max(0, min(100, int(round(used_raw))))
            stale = bool(
                (reset_sec is not None and reset_sec <= now_ts)
                or (now_ts - rec_sec > STALE_AFTER_SEC)
            )
            item[slot] = {
                "used_pct": used_pct,
                "remaining_pct": 100 - used_pct,
                "reset_at": _iso_from_sec(reset_sec, tz),
                "recorded_at": recorded_at,
                "stale": stale,
            }
        out.append(item)
    return out


def _collect_jsonl_files(dir_str: str, mtime_cutoff: float, provider_label: str,
                         warnings: list[str]) -> list[Path]:
    root = Path(dir_str).expanduser()
    try:
        exists = root.exists()
        is_dir = root.is_dir() if exists else False
    except OSError:
        _add_warning(warnings, f"{provider_label} 本地日志目录无法读取，暂缺 {provider_label} 用量")
        return []
    if not exists:
        _add_warning(warnings, f"未找到 {provider_label} 本地日志目录，暂缺 {provider_label} 用量")
        return []
    if not is_dir:
        _add_warning(warnings, f"{provider_label} 本地日志目录无法读取，暂缺 {provider_label} 用量")
        return []

    has_logs = False
    root_failed = False
    had_err = False
    found: list[tuple[float, str, Path]] = []

    def _on_walk_err(err: OSError) -> None:
        nonlocal root_failed, had_err
        had_err = True
        if getattr(err, "filename", None) == str(root):
            root_failed = True

    for dirpath, _dirnames, filenames in os.walk(root, onerror=_on_walk_err):
        for name in filenames:
            if not name.lower().endswith(".jsonl"):
                continue
            fp = Path(dirpath) / name
            try:
                st = fp.stat()
            except OSError:
                had_err = True
                continue
            if not stat.S_ISREG(st.st_mode):
                continue
            has_logs = True
            if st.st_mtime < mtime_cutoff:
                continue
            found.append((st.st_mtime, str(fp), fp))

    if root_failed and not found:
        _add_warning(warnings, f"{provider_label} 本地日志目录无法读取，暂缺 {provider_label} 用量")
    elif had_err:
        _add_warning(warnings, f"部分 {provider_label} 本地日志文件无法读取，统计可能不完整")

    if not has_logs and not had_err:
        _add_warning(warnings, f"{provider_label} 本地日志目录暂无记录")

    found.sort(key=lambda item: (item[0], item[1]))
    return [item[2] for item in found]


def _load_orca_usage_json(path_str: str, provider_label: str, tz: ZoneInfo,
                          warnings: list[str]) -> tuple[list | None, datetime | None]:
    path = Path(path_str).expanduser()
    try:
        text = path.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        _add_warning(warnings, f"未找到 {provider_label} 预聚合用量文件，暂缺 {provider_label} 用量")
        return None, None
    except (OSError, UnicodeDecodeError):
        _add_warning(warnings, f"{provider_label} 预聚合用量文件无法读取，暂缺 {provider_label} 用量")
        return None, None

    try:
        data = _strict_json_loads(text)
    except ValueError:
        data = None

    agg = data.get("dailyAggregates") if isinstance(data, dict) else None
    if not isinstance(agg, list):
        _add_warning(warnings, f"{provider_label} 预聚合用量文件格式异常，暂缺 {provider_label} 用量")
        return None, None

    scan_dt = None
    scan_state = data.get("scanState")
    if isinstance(scan_state, dict):
        scan_dt = _parse_timestamp(scan_state.get("lastScanCompletedAt"), tz)
    return agg, scan_dt


def _tokens(row: dict, provider: str, *, orca: bool) -> tuple:
    inp = _nonneg_int(row.get("inputTokens" if orca else "input_tokens"))
    out = _nonneg_int(row.get("outputTokens" if orca else "output_tokens"))
    if provider == "Claude":
        read = _nonneg_int(row.get("cacheReadTokens" if orca else "cache_read_input_tokens"))
        write = _nonneg_int(row.get("cacheWriteTokens" if orca else "cache_creation_input_tokens"))
        inp += read + write
        return inp, out, read, write, inp + out, 0
    # Codex 的输入已含缓存，推理也已计入输出。
    read = min(inp, _nonneg_int(row.get("cachedInputTokens" if orca else "cached_input_tokens")))
    write = _nonneg_int(row.get("cacheWriteTokens" if orca else "cache_write_input_tokens"))
    reasoning = _nonneg_int(row.get("reasoningOutputTokens" if orca else "reasoning_output_tokens"))
    total = _nonneg_int(row.get("totalTokens" if orca else "total_tokens"))
    return inp, out, read, write, max(total, inp + out), reasoning


def _add_tokens(totals, day, tokens):
    inp, out, read, write, total, reasoning = tokens
    if day not in totals:
        totals[day] = dict(input_tokens=0, output_tokens=0, cache_read_tokens=0,
                           cache_write_tokens=0, total_tokens=0, reasoning_output_tokens=0)
    bucket = totals[day]
    bucket["input_tokens"] += inp
    bucket["output_tokens"] += out
    bucket["cache_read_tokens"] += read
    bucket["cache_write_tokens"] += write
    bucket["total_tokens"] += total
    bucket["reasoning_output_tokens"] += reasoning


def _read_orca_usage(provider, path_str, tz, warnings):
    rows, scan_dt = _load_orca_usage_json(path_str, provider, tz, warnings)
    totals = {}
    for row in rows or ():
        day = _parse_day_str(row.get("day")) if isinstance(row, dict) else None
        if day is None or any(_out_of_range(v) for v in row.values()):
            _add_warning(warnings, f"部分 {provider} 预聚合用量记录格式异常，已跳过")
            continue
        _add_tokens(totals, day, _tokens(row, provider, orca=True))
    return totals, scan_dt


def _scan(provider, marker, kind, container, ids, directory, mtime_cutoff, tz, warnings):
    if not directory:
        return {}
    files = _collect_jsonl_files(directory, mtime_cutoff, provider, warnings)
    dedup = {}
    read_err = bad_line = False
    for file_idx, fp in enumerate(files):
        try:
            with fp.open("r", encoding="utf-8-sig", errors="replace") as fh:
                for line_no, raw_line in enumerate(fh, 1):
                    line = raw_line.strip()
                    if not line:
                        continue
                    if not (line.startswith("{") and line.endswith("}")):
                        bad_line = True
                        continue
                    if marker not in line:
                        continue
                    try:
                        obj = _strict_json_loads(line)
                    except ValueError:
                        bad_line = True
                        continue
                    if not isinstance(obj, dict) or obj.get("type") != kind:
                        continue
                    payload = obj.get(container)
                    usage = payload.get("usage") if isinstance(payload, dict) else None
                    if not isinstance(usage, dict):
                        continue
                    dt = _parse_timestamp(obj.get("timestamp"), tz)
                    if dt is None or any(_out_of_range(v) for v in usage.values()):
                        bad_line = True
                        continue
                    key = ("anon", file_idx, line_no)
                    for field in ids:
                        value = payload.get(field)
                        if isinstance(value, str) and value:
                            key = (field, value)
                            break
                    stamp = dt.timestamp()
                    if key not in dedup or stamp >= dedup[key][0]:  # 同时刻取最后读到的那条
                        dedup[key] = stamp, dt.date(), _tokens(usage, provider, orca=False)
        except OSError:
            read_err = True

    if read_err:
        _add_warning(warnings, f"部分 {provider} 本地日志文件无法读取，统计可能不完整")
    if bad_line:
        _add_warning(warnings, f"部分 {provider} 本地日志存在损坏或截断行，已跳过")
    totals = {}
    for _, day, tokens in dedup.values():
        _add_tokens(totals, day, tokens)
    return totals


_scan_claude = partial(_scan, "Claude", '"usage"', "assistant", "message", ("id",))
_scan_codex = partial(_scan, "Codex", '"token_usage_record"', "token_usage_record", "payload", ("response_id", "turn_id"))


def _cache_hit_pct(cache_read: int, input_tokens: int) -> float | None:
    """按输入 token 算百分比，未发生输入时不显示命中率。"""
    if input_tokens <= 0:
        return None
    clamped = min(cache_read, input_tokens)
    return round(clamped * 100.0 / input_tokens, 1)


def _format_provider(bucket: dict[str, int] | None, *, include_reasoning: bool) -> dict:
    b = bucket or {}
    inp = b.get("input_tokens", 0)
    out_tok = b.get("output_tokens", 0)
    c_read = b.get("cache_read_tokens", 0)
    c_write = b.get("cache_write_tokens", 0)
    total = b.get("total_tokens", 0)
    res = {
        "total_tokens": total,
        "input_tokens": inp,
        "output_tokens": out_tok,
        "cache_read_tokens": c_read,
        "cache_write_tokens": c_write,
        "cache_hit_pct": _cache_hit_pct(c_read, inp),
    }
    if include_reasoning:
        res["reasoning_output_tokens"] = b.get("reasoning_output_tokens", 0)
    return res


def _combined(claude_b: dict | None, codex_b: dict | None) -> dict:
    cl = _format_provider(claude_b, include_reasoning=False)
    cx = _format_provider(codex_b, include_reasoning=True)
    total = cl["total_tokens"] + cx["total_tokens"]
    inp = cl["input_tokens"] + cx["input_tokens"]
    out_tok = cl["output_tokens"] + cx["output_tokens"]
    c_read = cl["cache_read_tokens"] + cx["cache_read_tokens"]
    c_write = cl["cache_write_tokens"] + cx["cache_write_tokens"]
    return {
        "total_tokens": total,
        "input_tokens": inp,
        "output_tokens": out_tok,
        "cache_read_tokens": c_read,
        "cache_write_tokens": c_write,
        "cache_hit_pct": _cache_hit_pct(c_read, inp),
        "by_provider": {"claude": cl, "codex": cx},
    }


def _sum_range(daily: list[dict], days: int, start_day: date, end_day: date) -> dict:
    cl_sum = {"total_tokens": 0, "input_tokens": 0, "output_tokens": 0,
              "cache_read_tokens": 0, "cache_write_tokens": 0}
    cx_sum = {"total_tokens": 0, "input_tokens": 0, "output_tokens": 0,
              "cache_read_tokens": 0, "cache_write_tokens": 0, "reasoning_output_tokens": 0}
    for row in daily:
        cl = row["by_provider"]["claude"]
        cx = row["by_provider"]["codex"]
        for k in cl_sum:
            cl_sum[k] += cl[k]
        for k in cx_sum:
            cx_sum[k] += cx[k]
    return {"days": days, "start_day": start_day.isoformat(), "end_day": end_day.isoformat(),
            **_combined(cl_sum, cx_sum)}


def _sum_overall(
    claude_by_day: dict[date, dict[str, int]],
    codex_by_day: dict[date, dict[str, int]],
) -> dict:
    cl_sum = {"total_tokens": 0, "input_tokens": 0, "output_tokens": 0,
              "cache_read_tokens": 0, "cache_write_tokens": 0}
    cx_sum = {"total_tokens": 0, "input_tokens": 0, "output_tokens": 0,
              "cache_read_tokens": 0, "cache_write_tokens": 0, "reasoning_output_tokens": 0}
    active_days = 0
    since_day: str | None = None
    for d in sorted(set(claude_by_day) | set(codex_by_day)):
        cb = claude_by_day.get(d)
        xb = codex_by_day.get(d)
        day_total = 0
        if cb:
            for k in cl_sum:
                cl_sum[k] += cb.get(k, 0)
            day_total += cb.get("total_tokens", 0)
        if xb:
            for k in cx_sum:
                cx_sum[k] += xb.get(k, 0)
            day_total += xb.get("total_tokens", 0)
        if day_total > 0:
            active_days += 1
            if since_day is None:
                since_day = d.isoformat()
    return {"since_day": since_day, "active_days": active_days, **_combined(cl_sum, cx_sum)}


def summary(cfg, days: int = DEFAULT_DAYS, now: datetime | None = None) -> dict:
    sources = _extract_sources(cfg)
    if sources is None:
        return {"enabled": False}

    clamped_days = _clamp_days(days)
    warnings: list[str] = []
    tz, tz_name = _resolve_tz(getattr(cfg, "timezone", None), warnings)

    if now is None:
        now_local = _now(tz)
        now_key = None
    else:
        now_local = now.replace(tzinfo=tz) if now.tzinfo is None else now.astimezone(tz)
        now_key = int(now_local.timestamp())

    end_day = now_local.date()
    start_day = end_day - timedelta(days=clamped_days - 1)
    cache_key = (sources, tz_name, clamped_days, end_day.isoformat(), now_key)
    mono = _monotonic()

    with _CACHE_LOCK:
        hit = _CACHE.get(cache_key)
        if hit is not None and (mono - hit[0]) < CACHE_TTL:
            return copy.deepcopy(hit[1])

    mtime_cutoff = (datetime.combine(start_day, dt_time.min, tzinfo=tz) - timedelta(days=1)).timestamp()
    orca_file, orca_claude_file, orca_codex_file, claude_dir, codex_dir = sources

    quotas = _read_quotas(orca_file, now_local, tz, warnings)
    scan_dts: list[datetime | None] = []
    if orca_claude_file:
        claude_by_day, cl_scan_dt = _read_orca_usage("Claude", orca_claude_file, tz, warnings)
        scan_dts.append(cl_scan_dt)
    else:
        claude_by_day = _scan_claude(claude_dir, mtime_cutoff, tz, warnings)

    if orca_codex_file:
        codex_by_day, cx_scan_dt = _read_orca_usage("Codex", orca_codex_file, tz, warnings)
        scan_dts.append(cx_scan_dt)
    else:
        codex_by_day = _scan_codex(codex_dir, mtime_cutoff, tz, warnings)

    daily = [
        {"day": day.isoformat(), **_combined(claude_by_day.get(day), codex_by_day.get(day))}
        for day in (start_day + timedelta(days=i) for i in range(clamped_days))
    ]
    range_total = _sum_range(daily, clamped_days, start_day, end_day)
    # 展示窗口只限制 daily 和 range_total。历史合计覆盖实际读到的全部日期。
    overall_total = _sum_overall(claude_by_day, codex_by_day)
    # 原始日志按文件修改时间剪枝，扫描到的记录可能横跨多个窗口。
    overall_total["complete"] = not ((claude_dir and not orca_claude_file)
                                     or (codex_dir and not orca_codex_file))
    if not overall_total["complete"]:
        overall_total["scope_days"] = clamped_days

    result = {
        "enabled": True,
        "days": clamped_days,
        "timezone": tz_name,
        "generated_at": now_local.isoformat(),
        "scan_as_of": _latest_iso(scan_dts),
        "quotas": quotas,
        "today": copy.deepcopy(daily[-1]),
        "daily": daily,
        "range_total": range_total,
        "overall_total": overall_total,
        "token_providers": list(TOKEN_PROVIDERS),
        "note": NOTE,
        "warnings": warnings,
    }

    with _CACHE_LOCK:
        if len(_CACHE) >= MAX_CACHE_ENTRIES:
            expired = [k for k, (ts, _) in _CACHE.items() if (mono - ts) >= CACHE_TTL]
            for k in expired:
                _CACHE.pop(k, None)
            if len(_CACHE) >= MAX_CACHE_ENTRIES:
                _CACHE.clear()
        _CACHE[cache_key] = (mono, copy.deepcopy(result))

    return result
