# Workbench

**English** | [中文说明](README.zh.md)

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

## Quick start

Requires Python 3.12+ and [uv](https://docs.astral.sh/uv/).

```bash
uv sync
mkdir -p data
cp config.example.json data/config.json   # edit paths to point to your own files
uv run python -m workbench                # http://127.0.0.1:8790
```

To use a different port (for example `8792`), set `WORKBENCH_PORT`:

```bash
WORKBENCH_PORT=8792 uv run python -m workbench
# PowerShell: $env:WORKBENCH_PORT=8792; uv run python -m workbench
```

Run tests:

```bash
uv run pytest
```

> **Note:** On a brand-new install with placeholder paths from `config.example.json`, the web server starts and serves the UI cleanly, showing empty/missing-file states for data sources you have not pointed at your own vault yet.

## Configuration

Everything personal lives in `data/` (gitignored). Copy `config.example.json` to `data/config.json` and fill in the keys you need; optional keys can be omitted or left empty.

### Core keys (`data/config.json`)

| Key | Purpose |
|---|---|
| `schedule_json` | Path to your schedule JSON file (e.g. inside your Obsidian vault). |
| `courses_dir` | Directory containing per-course revision checklists (`复习进度.md`). |
| `db_path` | SQLite database path (default: `data/workbench.db`). |
| `vault_name` | Obsidian vault name used in `obsidian://` links. |
| `vault_dir` | Root directory of your Obsidian vault (read-only note search, daily radar note, workout/question copies). |
| `memory_dir` | Folder for long-term memory Markdown files (optional). |
| `practice_dir` | Folder for hands-on practice files (optional). |
| `gcal_dir` | Folder containing Google Calendar `credentials.json` / `token.json` (optional). |
| `timezone` | IANA timezone (default: `Europe/Paris`). |
| `session_minutes` | Default study block length in minutes (default: `90`). |
| `day_words` | Extra keywords marking schedule titles as `fixed`, `free`, or `meal` (merged with built-in defaults). |
| `skills_dir` | Vault subfolder where the generated skills list (`技能清单.md`) is written. |
| `map_html`, `map_storage_key`, `map_progress_json` | Legacy map path and progress JSON (can be left empty/omitted). |
| `about_me` | One-sentence learner profile passed to the French coach and tutor. |
| `bus_url` | Opendatasoft `.../exports/json` timetable endpoint for live bus times (empty disables it). |
| `commute_hint` | Your usual stop and line for chat bus lookups. |
| `french_scenes` | Custom daily speaking scenes as `[French, translation]` pairs. |
| `coach_monthly_usd` | Optional monthly spending cap (USD) for the gym AI coach (`null` = no limit). |

### AI Radar keys (`data/config.json`)

| Key | Purpose |
|---|---|
| `radar_x_source` | `"rsshub"` (default, free/no login via local RSSHub) or `"api"` (paid X API v2). |
| `radar_rsshub_dir` | Absolute path to your local RSSHub checkout (required when `radar_x_source` is `"rsshub"`). |
| `radar_x_handles` | List of X handles to follow for the X hot list. |
| `radar_x_filter_handles` | Subset of handles whose posts are filtered by AI keywords. |
| `radar_x_max_per_handle` | X API mode: max posts per handle per run (default: `5`). |
| `radar_x_max_reads_per_run` | X API mode: hard cap on total reads per run (default: `100`). |
| `radar_domains` | Map of domain id to GitHub search queries (see `config.example.json`). |
| `radar_x_accounts_file` | Path to a separate JSON file mapping the 8 fixed Chinese domain labels to X handles. |
| `radar_fetch_at` | Local scheduled fetch time (`"HH:MM"`) used only for display on the Radar page. |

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
