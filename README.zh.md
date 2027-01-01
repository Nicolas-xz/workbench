# 个人工作台（中文说明）

[English](README.md) | **中文说明**

## 三步打开

1. 在 GitHub 仓库首页点绿色 **Code** 按钮，选 **Download ZIP**。
2. 在 Windows 下载文件夹里右键 ZIP，点 **全部解压**。打开解压后的文件夹，再打开里面那层能看到 start.cmd 的文件夹。解压到浅一点的文件夹，路径太长会装不上。
3. 双击 **start.cmd**（隐藏扩展名时找类型为「Windows 命令脚本」的 start）。如果电脑上没有 uv，会询问是否从官方安装 uv，输入 **Y** 回车同意，**N** 取消。uv 会准备 Python 和运行文件，联网等几分钟即可。输入 **1** 回车看演示。

浏览器会打开中文工作台。顶栏写着「这是演示数据」，可以试着勾掉今天的安排、查看课程考试日，或打开健身、学习、法语和前沿。演示按日期存在 `.demo/`，同一天重开保留修改，次日另建一份。演示不连接外部服务。

**关闭和换库**　关闭启动窗口即可停止服务。只关网页不会停。先关掉旧网页和启动窗口，再双击，在菜单里输入 **2**（用我自己的数据）回车。接着问资料放哪，直接回车会在「文档」中新建「我的工作台」，也可输入新文件夹的完整路径。日程从空白开始，在周计划点「新建安排」就能保存。附一门示例课和一份学习路线，可修改。已有 `data/config.json` 时直接沿用，不会问路径或重建文件。保留解压目录里的 `data/` 和资料文件夹，换版本前两处都要备份。

### 打不开时

| 现象 | 下一步 |
|---|---|
| 提示文件不全、双击闪退 | 先全部解压，别在 ZIP 里运行。 |
| 公司电脑禁止脚本 | 请管理员允许该脚本，或换能运行 PowerShell 的电脑。 |
| 下载断开、准备失败 | 检查网络、磁盘空间和文件夹写入权限，再双击；上次没装完的环境会自动重新准备。 |
| uv 没装成 | 按 [uv 官方安装说明](https://docs.astral.sh/uv/getting-started/installation/) 安装，重新打开启动窗口。 |
| 端口全被占用 | 关闭自己之前开的工作台窗口再试。脚本会依次尝试 8890–8899，不会关闭其他程序。 |
| 提示工作台已经开着 | 同一个文件夹只开一份：选同一种会自动打开已有网址；前一个窗口还在准备或启动时会稍等，前一个关掉或没启动成功时由当前窗口接手；要切换演示和自己的数据，先关掉原启动窗口再双击。 |

浏览器没弹出时，把窗口里显示的本机网址复制到浏览器。

本地优先的个人工作台模板：把日程、周计划、课程复习、健身、AI 学习、法语练习和前沿雷达收到一屏里，可选接上 AI 助手和 MCP 服务。一份安装只服务一个人，个人数据全部留在本机 `data/` 和 Obsidian 知识库里，不进仓库。

## 功能概览

- **主页（`#/`）**：现在这件事与倒计时、今天安排、活动圆环、下一次健身、每周训练图、学习进度和前沿头条。
- **周计划（`#/week`）**：日 / 周日历视图、拖动改时间、完成勾选、类别汇总和过期未勾。
- **课程复习（`#/review`）**：按课看章节进度、考试倒计时、问题清单和知识库笔记。
- **健身与训练（`#/gym`、`#/gym/train`）**：重量和组数由确定规则计算（不靠大模型拍脑袋），配人体热度图、本周 7 天、体重 / 活动 / 睡眠 / 喝水小卡和可选 AI 教练。
- **学习（`#/learn`）**：多周 AI 学习路线、知识球、课程讲解和间隔重复回测。*（原独立编码课已拿掉，旧链接 `#/code` 自动跳回 `#/learn`。）*
- **法语（`#/french`）**：口语纠错本（间隔复习）、日常场景包、接话练习、情景对话、表达岛和可选 AI 点评。
- **前沿雷达（`#/radar`）**：GitHub Trending（今日 / 本周）、X 关注名单热帖和 7 个领域推荐（命令行离线抓取，不在 Web 请求里联网），并可导出每日知识库笔记。
- **每日整理（`memory_digest`）**：把前一天的日志和对话压成一份摘要（不调模型），供后续定时任务复盘；每周建议（`judgment.py`）只保留历史里真有记录的日期，须人工确认才保存。
- **对话框与 MCP**：对话框默认走本机 Ollama（`WORKBENCH_CHAT_BACKEND=anthropic` 时改用 Claude），带只读笔记检索和防注入护栏（读过笔记的那一轮禁止写记忆）；`workbench.mcp_server` 通过 stdio 暴露 25 个工具。
- **实时刷新与每日备份**：SSE 实时推到页面；服务开着时每天备份 `data/` 到 `~/备份/workbench`（不备 `.env` 和日志，保留 14 天）。

## 没有 API key 时哪些能用

- **完全不用 API key**：主页、周计划、课程复习、健身计划与记录、学习路线与回测、法语练习与纠错本、前沿雷达浏览与 GitHub 抓取、每日整理（`memory_digest`）、MCP 服务。
- **需要本机 Ollama（或 `WORKBENCH_CHAT_BACKEND=anthropic` + `ANTHROPIC_API_KEY`）**：对话框。
- **需要 `ANTHROPIC_API_KEY`**：健身 AI 教练、法语「今日一说」AI 点评、每周习惯建议。
- **可选外部配置**：X 官方 API（`X_BEARER_TOKEN`）、Google 日历（`gcal_dir`）、实时公交（`bus_url`）、Bark 提醒（`BARK_KEY`）。

## 配置与文件样例

双击版已写好 `data/config.json`。手动配置可参考 `config.example.json`，把占位路径改成真实路径。下表前四个键必填，其余不用就省略。路径建议用正斜杠。

| 键 | 用途 |
|---|---|
| schedule_json | 已存在的日程 JSON 文件 |
| courses_dir | 课程文件夹，每门课一个子目录 |
| db_path | 主数据库，通常为 data/workbench.db |
| vault_name | Obsidian 链接使用的库名 |
| manage_schedule | true 允许工作台给日程补日期，默认 false。缺文件时均不新建 |
| vault_dir | 资料库根目录，供笔记、法语、学习和记录使用 |
| memory_dir、practice_dir、gcal_dir | 记忆、练习场、Google 日历凭据目录 |
| timezone、session_minutes | IANA 时区和学习时长（分钟），手写配置默认 Europe/Paris、90，双击新建时读取电脑时区 |
| day_words、skills_dir | 日程分类关键词、技能清单子目录 |
| map_html、map_storage_key、map_progress_json | 旧地图、存储键和过关进度文件，保存 AI 课过关进度需要最后一项 |
| about_me、french_scenes | 学习者介绍、法语场景与中文翻译 |
| bus_url、commute_hint | 到站数据网址和常用线路 |
| coach_monthly_usd | 健身教练月预算（美元），null 不限 |
| radar_domains、radar_active_domains、radar_x_accounts_file、radar_fetch_at | 领域来源与自定义名、聚焦领域列表、账号文件、仅供显示的定时抓取时间（不会创建任务） |
| radar_x_source、radar_rsshub_dir、radar_x_handles、radar_x_filter_handles | X 来源、RSSHub 目录、关注和过滤名单 |
| radar_x_max_per_handle、radar_x_max_reads_per_run | 每个账号、每次运行的读取上限 |
| usage_sources | 可选，本机额度与 Token 统计来源（`orca_readings_file`，优先预聚合快路径 `orca_claude_usage_file`、`orca_codex_usage_file`，原始日志回退目录 `claude_projects_dir`、`codex_sessions_dir`），默认 `null` 关闭 |

### 三种文件的最小样例

保存为 UTF-8，日期改成自己要用的日期。文件丢失先检查数据盘和配置，别用样例覆盖原件。

**日程.json** 放在 schedule_json 指向的位置。每行依次是开始、结束、标题、类别。空日程用空对象作为 days。

```json
{"updated":"2027-01-20T08:00:00+00:00","days":{"2027-01-20":{"rows":[["09:00","09:30","画云图","flex"]]}}}
```

**云图入门/复习进度.md** 放在 courses_dir 下的课程子目录中。

```markdown
---
考试: 2027-01-28
---
- [x] 辨认云层
- [ ] 画一张云图
```

**04-AI学习/学习路线.md** 放在 vault_dir 下。若指定了 map_progress_json，就放在该文件旁边。步骤编号不要重复。

```markdown
## 第1周 ｜ 观察天气 ｜ 2027-01-18
- wf:cloud 写下观察结果（15）
- iv:rain 解释为什么会下雨（20）
```

### 手动启动与开发

准备好配置和文件后，运行 `uv sync --no-dev`、`uv run --no-dev python -m workbench`（默认 8790，环境变量 WORKBENCH_PORT 可改）。开发测试用 `uv run pytest`，会下载开发包。

密钥优先读环境变量，其次读 data/.env，最后读 Windows 用户注册表。不要写进配置文件。

| 环境变量 | 用途 |
|---|---|
| WORKBENCH_PORT、WORKBENCH_TEST_DIR | 手动启动端口、隔离测试目录 |
| WORKBENCH_CHAT_BACKEND、OLLAMA_BASE_URL、WORKBENCH_CHAT_MODEL | 对话后端、Ollama 地址、模型名 |
| ANTHROPIC_API_KEY、X_BEARER_TOKEN、BARK_KEY | AI、X 官方接口和 Bark 提醒的可选密钥 |

data/ 还保存数据库、雷达缓存 radar_media/、聊天记录 chat/ 和整理回执 digest_receipts/。

## 每日整理

```bash
uv run python -m workbench.memory_digest --day 2026-12-28 --projects <项目目录>
```

只整理本地日志、完成记录和聊天记录，不调大模型；回执写在 `data/digest_receipts/`。

## 前沿雷达

每天用抓取脚本更新 GitHub Trending（今日 / 本周）榜单并写入 `data/radar.db`（不在 Web 请求链路里联网，只通过命令行或定时任务运行；依赖本机 `gh` CLI 补抓总星数与 topics）：

```bash
uv run python tools/radar_fetch.py --board all                # 抓取全部榜单，写入 data/radar.db
uv run python tools/radar_fetch.py --board github_daily       # 只抓 GitHub 今日榜
uv run python tools/radar_fetch.py --board github_weekly      # 只抓 GitHub 本周榜
uv run python tools/radar_fetch.py --board all --data-dir tmp # 指定数据目录（验收用）
uv run python tools/radar_fetch.py --board x_hot              # 只抓 X 关注名单热帖
uv run python tools/radar_fetch.py --refetch-covers           # 不抓榜，把不像样的旧封面补取一次
```

**封面怎么挑**（三个榜和 7 个领域都一样）：GitHub 条目先看 README 前 6 张图，第一张宽高比 1.3–3、宽至少 600 的当封面；没有就用第一张宽过 300 的；再没有才是社交预览图、头像。量尺寸只读每张图的前 64KB，选中才整张下。超过 3MB 的动图只读前 1MB，切出第一帧存成静态图。

**补取旧封面**：`--refetch-covers` 只处理存成头像、方图、细长条的 GitHub 封面，每条试一次，没有更好的就留着旧图。先备份 `data/radar.db` 和 `data/radar_media/`。

- 每条最多 16 个请求（跳转另算）；开始前会打印条数和上限，结束打印实际发了几个。总共最多跑 180 秒。
- 随时可以中断。断网、限流、到点没试完的条目不算试过，再跑一次会接着试（退出码 1 表示还有没试完的）；试完的不会再试。
- 每天的抓榜不会自动补取旧封面。换下来的旧图文件留在 `data/radar_media/`，不自动删。

### X 榜（默认：本机 RSSHub，免费、不登录）

X 榜默认经本机的 [RSSHub](https://docs.rsshub.app/) 读关注名单里每个账号的公开时间线，不用 X 账号、不配任何凭证、不花钱。只读，不发帖、不点赞、不关注。

1. **装 RSSHub**：照 [RSSHub 官方部署文档](https://docs.rsshub.app/deploy/) 从源码装好并构建（`pnpm i`、`pnpm build`，产物是 `dist/index.mjs`）。Node 版本以 RSSHub 的 `package.json` 里 `engines.node` 为准。可以把免安装版 Node 解压到 `<RSSHub 目录>/.local/node/`，脚本会优先用它，找不到再用 PATH 里的 `node`。不用常驻，也不用自己启动。
2. **配置**（`data/config.json`）：

   ```json
   "radar_x_source": "rsshub",
   "radar_rsshub_dir": "<RSSHub 源码目录的绝对路径>",
   "radar_x_handles": ["karpathy", "sama", "AnthropicAI", "OpenAI", "ylecun"]
   ```

   - `radar_x_source`：`"rsshub"`（默认）或 `"api"`（官方 API）。
   - `radar_rsshub_dir`：RSSHub 源码目录。
   - `radar_x_filter_handles`（可选，两条路线都认）：关注名单里不专讲 AI 的账号；只有列在这里的账号，帖子才再过一遍 AI 关键词表。账号名不分大小写，`@` 可写可不写。
3. **每次抓取怎么跑**：先看 `127.0.0.1:1200` 上有没有 RSSHub 在响应（`/healthz`）；没有就临时起一个（只听本机，环境变量只传白名单，不传任何 API key），等就绪（最多 90 秒），抓完关掉整棵进程树。输出写在 `data/rsshub.log`。
4. **怎么排**：RSSHub 不登录时每个账号只给最新 5 条原创，只留 48 小时内发的帖子，按「点赞 ÷ 该账号本次中位数」取前 20；卡片上显示的仍是点赞数。
5. **它会断**：x.com 未登录页面改版时需在 RSSHub 目录 `git pull` 并重新 `pnpm i`、`pnpm build`，或切到下面的官方 API。
6. **报错**：写进 `fetch_runs.error`，退出码 1，旧数据保留，GitHub 两个榜照常更新。

### 备选：X 官方 API（按量付费，默认关）

把 `data/config.json` 里的 `radar_x_source` 改成 `"api"` 即可。调 [X API v2](https://docs.x.com/x-api/getting-started/pricing) 的两个只读接口：`GET /2/users/by` 和 `GET /2/users/:id/tweets`。

1. 在 [console.x.com](https://console.x.com) 建 App 并复制 **Bearer Token**。
2. 放在环境变量 `X_BEARER_TOKEN` 或 `data/x_api.env`（一行 `X_BEARER_TOKEN=你的token`，UTF-8；每日备份不复制 `.env`）。
3. 在控制台买 credits 并设 **Spending limit**。默认 5 条/号、每天 1 次、总上限 100 条/次：

   ```json
   "radar_x_source": "api",
   "radar_x_handles": ["karpathy", "sama", "AnthropicAI", "OpenAI", "ylecun"],
   "radar_x_max_per_handle": 5,
   "radar_x_max_reads_per_run": 100
   ```

   用户名对应的 id 缓存在 `data/x_users.json`。单价与花费上限以控制台为准。

### 按领域推荐（默认 7 个领域，支持聚焦配置）

三个榜之外，另按领域推荐（每个领域 GitHub 最多 3 条、X 最多 3 条）：默认 7 个领域为 `ai_product`、`creator`、`learning`、`pkm`、`workbench`、`ui_design`、`quant`，另内置 `trending`（「全网热门风向」，配 `from_boards: true` 从三个总榜破圈汇总并排除其他活跃领域重复项）。

```bash
uv run python tools/radar_fetch.py --board domains
```

```json
"radar_active_domains": ["workbench", "ui_design", "creator", "trending"],
"radar_domains": {
  "workbench": {"github": ["topic:self-hosted stars:>1000"], "name": "AI 工程与智能体"},
  "trending": {"from_boards": true}
},
"radar_x_accounts_file": "C:/path/to/x-accounts.json"
```

- `radar_active_domains`（可选）：只启用并按顺序展示指定的领域；留空或 `null` 时保持原有 7 个领域。可在 `radar_domains.<id>.name` 覆盖展示名；翻看历史日期仍保留旧领域数据。
- `radar_x_accounts_file` 的 8 个固定键：`AI产品`、`自媒体`、`学习方法`、`知识管理`、`工作台`、`设计`、`量化`、`法语`（法语归到学习方法，带 `group: "法语"`）。
- `radar_fetch_at`（可选）：本地定时抓取钟点 `"HH:MM"`，仅用于界面显示。
- 打分（0–100，低于 40 不进候选）：GitHub 按近 7 天涨星（75）+ 总星数（25）对数加权；X 按点赞（45）+ 相对平时倍数（30）+ 新鲜度（25）。未挑之前按规则放够格条目（≥55 分，X 另要 ≥50 赞）。
- 主要接口：`GET /api/radar/domains`（支持 `?day=YYYY-MM-DD`）、`GET /api/radar/days`、`GET /api/radar/domains/candidates`、`POST /api/radar/domains/<领域>/picks`、`GET /api/radar/queue`（支持 `?domains_only=true` 仅返回手动排队与活跃领域已挑中条目）。

### 每天一份进知识库

```bash
uv run python tools/radar_note.py                     # 今天上过页的
uv run python tools/radar_note.py --day 2026-12-20    # 补某一天
```

写到 `<vault_dir>/04-AI学习/每日雷达/YYYY-MM-DD｜雷达｜前沿雷达.md`。重跑只替换 `radar:start` / `radar:end` 标记之间的内容，手改过标记内文字会拒绝覆盖并退出 1。

### 定时任务写中文（接口合同 v1.2）

- `GET /api/radar/queue`：返回 `items`（待做深拆解）与 `needs_one_liner`（待写中文一句话）。
- `POST /api/radar/items/<id>/analysis`：`{"one_liner": "…", "tags": [...], "deep_dive": {...}}`。`one_liner` 1–40 字，`tags` 0–3 个且须在词表内；不带 `deep_dive` 时只更新一句话和标签；带 `deep_dive` 时要求 `basics`、`how`、`example`、`value` 四段正文非空（`tldr` 以「只看到标题和简介」开头时除外）。

## 只在本机的页面（可选）

不改动共用文件即可挂入私人页面：后端放 `src/workbench/local_extra.py`（见 `src/workbench/extras.py`），前端登记在 `web/extra.js`。

## 测试模式

设置环境变量 `WORKBENCH_TEST_DIR` 指向含 `.workbench-test` 标记文件的目录即可启用：

```powershell
$t = 'C:\Temp\wb-test'
New-Item -ItemType Directory -Force $t | Out-Null
New-Item -ItemType File -Force "$t\.workbench-test" | Out-Null
if (Test-Path "$t\data") { Remove-Item -Recurse -Force "$t\data" }
Copy-Item -Recurse data "$t\data"
$env:WORKBENCH_TEST_DIR = $t
.venv\Scripts\python.exe -B -m workbench   # 默认 http://127.0.0.1:8791，禁止 8790
Remove-Item Env:WORKBENCH_TEST_DIR -ErrorAction Ignore
```

- 顶栏常驻「测试模式」，`/api/health` 返回 `test_mode: true`。
- 不推提醒、不备份、不写知识库、不连外网、不启动外部进程，不改测试目录以外的文件。拦截统一在 `src/workbench/testmode.py`。
- 用完删掉拷贝出来的测试 `data/`。

## 版本查看、回退与备份恢复

`/api/health` 的 `version` 字段含 `running`（正在跑的提交）、`disk`（磁盘提交）和 `stale`（后端代码或依赖变化、需重启）。

### 回退代码（Windows PowerShell）

```powershell
git status --short
git log --oneline --merges -5
git revert --no-edit -m 1 <合并提交>      # 普通提交去掉 -m 1
uv sync --check                           # 输出 outdated 时先停服务再装依赖
# 关闭原启动窗口，再双击 start.cmd
```

### 恢复本地数据

先关闭服务和使用数据库的其他程序，再从备份恢复。每日备份位于 ~/备份/workbench/<日期>（不含密钥文件、日志和图片）。资料库单独备份。

## 检查

跑整套检查（`python tools/check.py`）除了 Python 依赖，还要装 Node.js 和 Microsoft Edge 或 Google Chrome（浏览器测试通过 `tools/browser_helper.mjs` 调用）。快速检查用 `python tools/check_quick.py`。

## 许可

MIT
