# Workbench

**English** | [中文说明](README.zh.md)

## Open in three steps on Windows

1. On the repository page, click the green **Code** button and choose **Download ZIP**.
2. Right-click the ZIP in Downloads, select **Extract All**, then open the extracted folder containing start.cmd. Extract to a short path such as `D:\workbench`: setup fails if the full path gets too long.
3. Double-click **start.cmd** (Windows Command Script if extensions are hidden). If uv is not installed on your computer, it asks whether to install uv from its official site—type **Y** and press Enter to accept, or **N** to cancel. Stay online for a few minutes while uv prepares Python and the runtime. Enter **1** for the demo.

The browser opens a Chinese dashboard marked **这是演示数据**. Try checking off a task or exploring the weekly planner, exams, workouts, learning route, French exercises and radar. Each day gets a separate folder in `.demo/`. Reopening on the same day keeps edits. The demo blocks external services.

**Stop and switch** by closing the launcher window (closing the browser alone leaves the service running). Close the old tab, double-click again, type **2** (shown in the menu as **用我自己的数据**, “use my own data”) and press Enter. At the next prompt, press Enter to create **我的工作台** in Documents or enter a full path to a new folder. The schedule starts empty. Use **周计划 → 新建安排** to add an item. Edit the included sample course and learning route as needed. An existing `data/config.json` is reused unchanged without creating files in the vault. Back up both the extracted folder’s `data/` and your chosen vault before upgrading.

| Problem | What to do |
|---|---|
| Missing files or window disappears | Extract the whole ZIP before launching. |
| Company policy blocks scripts | Ask your administrator to allow the script or use a computer that permits PowerShell. |
| Download or setup failed | Check connectivity, free space and write permissions, then retry; an incomplete environment is rebuilt automatically on the next launch. |
| uv installation failed | Follow the [official instructions](https://docs.astral.sh/uv/getting-started/installation/) and reopen the launcher. |
| All ports busy | Close your previous launcher windows and retry. The launcher tries 8890–8899 and leaves existing processes alone. |
| Already running notice | One instance runs per folder: choosing the same mode reopens the existing URL; if the previous window is still preparing or starting, the new window waits and takes over if the first fails or closes; to switch between demo and your own data, close the previous launcher window first. |

If the browser stays closed, copy the local URL printed in the launcher.

A local-first personal dashboard template: daily schedule, weekly planner, course revision, gym tracking, AI learning, French practice, and a daily AI radar—with an optional AI assistant and MCP server.

Clone it, point it at your own files, and make it yours. One person per install; all data stays on your machine (SQLite and an Obsidian vault) and is never part of this repository.

*All screenshots below use invented demo data (a fictional student). The UI itself is in Chinese.*

| Home | Week Planner |
|---|---|
| ![Home page](docs/demo/home.png) | ![Week planner page](docs/demo/week.png) |

| Gym | Learning |
|---|---|
| ![Gym page](docs/demo/gym.png) | ![AI learning page](docs/demo/learn.png) |

## What it does

- **Home (`#/`)**: current task with countdown, today's checklist, activity rings, next gym session, weekly training chart, learning progress, and top AI radar items on one screen.
- **Week Planner (`#/week`)**: calendar view with drag-and-drop scheduling, completion toggles, category totals, and overdue tasks.
- **Courses / Revision (`#/review`)**: chapter-by-chapter revision progress per course, exam countdowns, open questions, and notes read from your vault.
- **Gym & Training (`#/gym`, `#/gym/train`)**: rule-based training plan with loads and progression computed deterministically (not by an LLM), muscle-group heatmap, weekly overview, weight / activity / sleep / water tracking, and an optional AI coach.
- **Learning (`#/learn`)**: multi-week AI learning route, knowledge sphere, lesson viewer, and spaced-repetition review cards. *(The old standalone Python coding course has been removed; `#/code` redirects to `#/learn`.)*
- **French (`#/french`)**: spoken-French fault log with spaced review, daily scene packs, reaction drills, scenarios, speaking islands, and optional AI speaking feedback.
- **AI Radar (`#/radar`)**: daily GitHub Trending (daily/weekly), X following feed (defaults to local RSSHub, optional X API v2), and 7 domain recommendations fetched offline by CLI (`tools/radar_fetch.py`), plus daily Markdown note export (`tools/radar_note.py`).
- **Daily Memory Digest & Weekly Proposals**: `python -m workbench.memory_digest` summarizes the previous day's logs and chat history into a compact digest (no LLM call). Weekly habit proposals (`judgment.py`) use structured output and keep only items whose cited dates actually exist in the log history; nothing is saved without approval.
- **Chat Assistant**: tool-calling assistant that can check and update your schedule, revision list, gym log, and done records, or search your vault notes (read-only). Defaults to a local Ollama model; can switch to Claude via `ANTHROPIC_API_KEY`.
- **MCP Server**: `workbench.mcp_server` (stdio) exposes 25 tools so other MCP clients share the same schedule, revision, gym, French, learning, and log data.
- **Live Updates & Backups**: Server-Sent Events push changes straight to open pages. Running the server also backs up `data/` once a day to `~/备份/workbench` (skipping `.env` and logs, keeping 14 days).

## What works without an API key

| Feature | Without API key | Needs |
|---|---|---|
| Home, Week Planner, Courses, Gym logging, Learning route, Spaced review | Full | Nothing |
| French drills, packs, fault log & review | Full | Nothing |
| AI Radar browsing & GitHub fetch | Full | `gh` CLI for GitHub metadata/domain search |
| AI Radar X feed | Works with local RSSHub | RSSHub + Node (or `X_BEARER_TOKEN` for paid X API v2) |
| Daily memory digest (`memory_digest`) | Full | Nothing (no LLM call) |
| MCP server | Full | Nothing |
| Chat assistant | Needs local Ollama | `OLLAMA_BASE_URL` / `WORKBENCH_CHAT_MODEL`, or `WORKBENCH_CHAT_BACKEND=anthropic` + `ANTHROPIC_API_KEY` |
| Gym AI coach, French speaking feedback, weekly habit proposals | Disabled / returns notice | `ANTHROPIC_API_KEY` |
| Google Calendar sync, live bus times, Bark reminders | Disabled / skipped | `gcal_dir` credentials, `bus_url`, or `BARK_KEY` |

## Manual launch and development

With uv, your configuration and files ready, run `uv sync --no-dev` and `uv run --no-dev python -m workbench`. The manual server defaults to port 8790. Set WORKBENCH_PORT to change it. Running `uv run pytest` also downloads development dependencies.

## Configuration

The launcher writes data/config.json. For manual setup, use config.example.json as a reference and replace placeholder paths. The first four keys are required. Omit unused optional keys.

### Core keys (`data/config.json`)

| Key | Purpose |
|---|---|
| `schedule_json` | Path to your schedule JSON file (e.g. inside your Obsidian vault). |
| `courses_dir` | Directory containing per-course revision checklists (`复习进度.md`). |
| `db_path` | SQLite database path (default: `data/workbench.db`). |
| `vault_name` | Obsidian vault name used in `obsidian://` links. |
| manage_schedule | Set to true to allow new dates in an existing schedule. Defaults to false. Missing files are never recreated by the server. |
| `vault_dir` | Root directory of your Obsidian vault (read-only note search, daily radar note, workout/question copies). |
| `memory_dir` | Folder for long-term memory Markdown files (optional). |
| `practice_dir` | Folder for hands-on practice files (optional). |
| `gcal_dir` | Folder containing Google Calendar `credentials.json` / `token.json` (optional). |
| `timezone` | IANA timezone (launcher uses the computer setting, manual default: `Europe/Paris`). |
| `session_minutes` | Default study block length in minutes (default: `90`). |
| `day_words` | Extra keywords marking schedule titles as `fixed`, `free`, or `meal` (merged with built-in defaults). |
| `skills_dir` | Vault subfolder where the generated skills list (`技能清单.md`) is written. |
| `map_html`, `map_storage_key`, `map_progress_json` | Legacy map path, storage key and progress JSON. Saving AI lesson passes requires the progress path. |
| `about_me` | One-sentence learner profile passed to the French coach and tutor. |
| `bus_url` | Opendatasoft `.../exports/json` timetable endpoint for live bus times (empty disables it). |
| `commute_hint` | Your usual stop and line for chat bus lookups. |
| `french_scenes` | Custom daily speaking scenes as `[French, translation]` pairs. |
| `coach_monthly_usd` | Optional monthly spending cap (USD) for the gym AI coach (`null` = no limit). |

### Three minimal UTF-8 files

Adjust dates as needed. Check your drive and paths before replacing missing files.

**日程.json** at schedule_json. Each row gives start, end, title and category. Use an empty object for days to start blank.

```json
{"updated":"2027-01-20T08:00:00+00:00","days":{"2027-01-20":{"rows":[["09:00","09:30","画云图","flex"]]}}}
```

**云图入门/复习进度.md** under courses_dir, one folder per course.

```markdown
---
考试: 2027-01-28
---
- [x] 辨认云层
- [ ] 画一张云图
```

**04-AI学习/学习路线.md** under vault_dir, or beside map_progress_json when specified. Use unique step IDs.

```markdown
## 第1周 ｜ 观察天气 ｜ 2027-01-18
- wf:cloud 写下观察结果（15）
- iv:rain 解释为什么会下雨（20）
```

### AI Radar keys (`data/config.json`)

| Key | Purpose |
|---|---|
| `radar_x_source` | `"rsshub"` (default, free/no login via local RSSHub) or `"api"` (paid X API v2). |
| `radar_rsshub_dir` | Absolute path to your local RSSHub checkout (required when `radar_x_source` is `"rsshub"`). |
| `radar_x_handles` | List of X handles to follow for the X hot list. |
| `radar_x_filter_handles` | Subset of handles whose posts are filtered by AI keywords. |
| `radar_x_max_per_handle` | X API mode: max posts per handle per run (default: `5`). |
| `radar_x_max_reads_per_run` | X API mode: hard cap on total reads per run (default: `100`). |
| `radar_domains` | Map of domain id to GitHub search queries, optional `from_boards` (e.g. `trending`), and optional display `name` (see `config.example.json`). |
| `radar_active_domains` | Optional list of active domain ids in display order (defaults to the 7 built-in domains when `null` or empty; may include `trending`). |
| `radar_x_accounts_file` | Path to a separate JSON file mapping the 8 fixed Chinese domain labels to X handles. |
| `radar_fetch_at` | Local scheduled fetch time (`"HH:MM"`) used only for display on the Radar page. |
| `usage_sources` | Optional local paths for read-only quota/token usage stats (`orca_readings_file`, fast-path pre-aggregated `orca_claude_usage_file` / `orca_codex_usage_file`, fallback raw JSONL dirs `claude_projects_dir` / `codex_sessions_dir`); disabled when `null` or empty. |

Common Radar CLI commands (never called inside Web request handlers):

```bash
uv run python tools/radar_fetch.py --board all            # fetch all boards into data/radar.db
uv run python tools/radar_fetch.py --board github_daily   # GitHub daily trending only
uv run python tools/radar_fetch.py --board github_weekly  # GitHub weekly trending only
uv run python tools/radar_fetch.py --board x_hot          # X following list only
uv run python tools/radar_fetch.py --board domains        # 7 domain recommendations only
uv run python tools/radar_fetch.py --refetch-covers       # retry low-quality GitHub covers once
uv run python tools/radar_note.py                         # export today's radar note to vault
```

Full RSSHub / X API v2 setup, scoring rules, and note export details are documented in [README.zh.md](README.zh.md#前沿雷达).

### Environment variables / `data/.env`

Secrets are read from the process environment first, then `data/.env` (gitignored), then the Windows user registry. Never put secrets in `data/config.json`.

| Variable | Purpose |
|---|---|
| `WORKBENCH_PORT` | HTTP port (default: `8790`; test mode defaults to `8791` and refuses `8790`). |
| `WORKBENCH_CHAT_BACKEND` | Defaults to local Ollama; set to `anthropic` to route chat through Claude. |
| `OLLAMA_BASE_URL` | Ollama server URL (default: `http://127.0.0.1:11434`). |
| `WORKBENCH_CHAT_MODEL` | Ollama model name for chat (optional override). |
| `ANTHROPIC_API_KEY` | Needed for Claude chat, gym AI coach, French speaking feedback, and weekly habit proposals. |
| `X_BEARER_TOKEN` | Needed only when `radar_x_source` is `"api"` (also accepted in `data/x_api.env`). |
| `BARK_KEY` | Optional push-reminder key for Bark; empty disables reminders. |
| `WORKBENCH_TEST_DIR` | Enables isolated test mode when pointing at a directory containing `.workbench-test`. |

## Where data lives

- `data/config.json`: local configuration.
- `data/.env` (and optional `data/x_api.env`): secrets (skipped by daily backup).
- `data/workbench.db`: main SQLite database (logs, gym, French, learning state).
- `data/radar.db` & `data/radar_media/`: AI Radar snapshots and cached images.
- `data/chat/`: chat transcripts (JSONL).
- `data/digest_receipts/`: receipts written by daily memory digests.
- Your Obsidian vault (configured via `vault_dir`, `schedule_json`, `courses_dir`): source of truth for schedules, course checklists, and exported Markdown notes.
- `~/备份/workbench/`: automatic daily backups (keeps last 14 days).

## Architecture notes

- **Stack**: Python 3.12+, FastAPI, SQLite, vanilla HTML/CSS/ES modules (no frontend build step), `pytest`, `node --test`.
- **Prompt-injection guard**: once any vault note is read in a chat turn, writing to long-term memory is blocked for that turn. Private archive folders are excluded from note search.
- **Test mode**: setting `WORKBENCH_TEST_DIR` to a folder containing `.workbench-test` blocks external network access and writes outside the test folder. See [README.zh.md](README.zh.md#测试模式).
- **Optional local-only pages**: add `src/workbench/local_extra.py` (see `src/workbench/extras.py`) and register frontend routes in `web/extra.js` without modifying shared files.

## Checks & hooks

Running the full check suite also requires Node.js and Microsoft Edge or Google Chrome (used by headless browser tests via `tools/browser_helper.mjs`).

- Fast check (syntax, `node --test`, non-browser `pytest`): `python tools/check_quick.py`
- Full check (adds browser, one-screen, and feature-inventory checks): `python tools/check.py`
- One-screen layout check (desktop and phone): `node tools/check_one_screen.mjs`
- Security & accessibility review: `powershell -File tools/review.ps1 -Url http://127.0.0.1:<port>`
- Exit code `75` from `check.py` / `check_quick.py` / `check_slot.py` means no queue slot became available, so nothing was checked.
- Optional pre-push personal-data scan: list identifying strings in `data/publish-blocklist.txt` (one per line) and run `git config core.hooksPath tools/hooks`. `tools/scan_private.sh` blocks pushes that contain any match (printing file and line only).

## License

MIT
