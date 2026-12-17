# VictorCode

**VictorCode** is an open-source, pure-Node.js ESM AI coding agent built as a clean, zero-native-dependency rebuild inspired by [OpenCode](https://github.com/anomalyco/opencode) (MIT License) — specifically engineered to run natively on **32-bit Android Termux (`armv7l` / `armeabi-v7a`)** as well as 64-bit ARM64, Linux, macOS, and Windows.

## Why upstream OpenCode doesn't run on 32-bit Termux — and how VictorCode fixes it

Our Craft Anything analysis of OpenCode v2.5.1 identified these 32-bit ARMv7 blockers:
- **Bun runtime (`bun@1.4.4`)**: no official 32-bit ARM/Android build.
- **`@lydell/node-pty`**: ships native binaries only for `x64`/`arm64` on Darwin, Linux, and Windows.
- **`@opentui/core`**: requires native Zig/Rust terminal libs not published for 32-bit Android.
- **`cli-rs`**: depends on `opentui` native libs and 30+ compiled tree-sitter C grammars.

**VictorCode removes all of them:**
- **0 npm dependencies**, **0 native `.node` addons**, **0 Bun**, **0 Rust build needed on your phone**.
- Runs directly on `pkg install nodejs` (Node.js 18+).
- Built-in pure-JS `glob` and `grep` (auto-accelerates with `ripgrep` if installed).
- Works identically on 32-bit ARMv7 phones, ARM64 phones, and desktop machines.

## Preview

### Full-Screen TUI (OpenCode v2.5.1 parity — Desktop & Termux Mobile)
![VictorCode full-screen TUI with OpenCode v2.5.1 parity](./docs/tui-session.png)

| Termux Home (`48×30`) | Termux Session (`48×30`) | Mobile Info Sheet (`^Xb`) | Command Palette (`^P`) |
| --- | --- | --- | --- |
| ![VictorCode Mobile TUI Home](./docs/tui-mobile-home.png) | ![VictorCode Mobile TUI Session](./docs/tui-mobile-session.png) | ![VictorCode Mobile Info Sheet](./docs/tui-mobile-sidebar.png) | ![VictorCode Mobile Palette](./docs/tui-mobile-palette.png) |

### Browser / Web UI (OpenCode v2.5.1 OC-2 parity — Dark, Light & Mobile)
| Home (`1440px` Dark) | Session + Diffs + Todos (`1440px` Dark) | Light Mode (`1440px`) | Phone (`390px`) |
| --- | --- | --- | --- |
| ![VictorCode Web UI Home](./docs/web-ui-home.png) | ![VictorCode Web UI Session](./docs/web-ui-session.png) | ![VictorCode Web UI Light](./docs/web-ui-light.png) | ![VictorCode Web UI Mobile](./docs/web-ui-mobile.png) |

## Features

- **Interactive Full-Screen TUI** (`victorcode` / `vc`): exact OpenCode-style alternate-buffer (`\x1b[?1049h`) zero-flicker terminal UI written in pure Node.js ESM (0 native addons, mouse-wheel scroll, **desktop + Termux phone portrait responsive**):
  - **Mobile Termux layout (`< 64` cols & keyboard-open `< 22` rows)**: edge-to-edge flat elevated dialogs (`dialog-v2` style), soft-wrapped syntax-highlighted code blocks (zero horizontal clipping), stacked card fallback for wide Markdown tables, compact `MINI_LOGO` when soft keyboard shrinks rows, always-visible `^P menu` / `tab agent` hints, scroll-back indicator bar, and **`^Xb` Session Info / Sidebar Sheet** (`Context`, `MCP`, `Todos`, `Modified Files +N -M`).
  - **Home screen**: vertically centered block-shadow logo (`tint(bg, fg, 0.25)`), `maxWidth: 75` prompt box with `┃` agent-colored left border & `╹` cap, cycling placeholders, metadata row (`Build · big-pickle opencode free`), footer (`shift+tab agents` | `ctrl+p commands`), bottom status bar (`⊙ X MCP /mcps` | `v1.0.0`).
  - **Session screen**: `┃` bordered user messages, collapsible `Thought` italic Markdown reasoning, **exact OpenCode `InlineTool`/`BlockTool` views** (`→ Read`, `# Wrote` w/ line-numbered syntax highlighting, `← Edit` colored LCS diff w/ `+N -M` & line numbers, `$ shell`, `✱ Glob`, `✱ Grep`, `# Todos [✓]/[•]/[-]/[ ]`, `% WebFetch`, `◈ Web Search`), **real terminal Markdown** (headings, inline code pills, grid tables `┌─┬─┐`, fenced syntax-highlighted code blocks), clean `Agent · model · duration · tok/s` footer, toggleable **42-column right sidebar** (`Context`, `MCP ●`, `Todo`, `Modified Files +N -M`, dismissible `⬖ Getting started`, `dir:branch`).
  - **18 interactive modals & popups**: Command Palette (`ctrl+p`), Which-Key (`ctrl+x`), Sessions (`<leader>l` / `ctrl+o`), Models (`<leader>m`), Free Models, Agents (`<leader>a`), Live-preview Themes picker (`<leader>t` across **36** themes), Status/MCP (`<leader>s`), Connect/Auth, Rename (`ctrl+r`), Find (`<leader>f`), Timeline (`<leader>g`), Diff, Skills, Stats, Help, Permission prompt with colored diff (`y`/`a`/`n`), Question prompt!
  - **Inline fallback** (`victorcode mini` or non-TTY pipes): matches OpenCode `mini` scrollback mode.
- **36 Themes** (`data/themes.json`, `src/themes.js`): `victorcode` default + **all 35 OpenCode palettes** (including v2.5.1 `opencode`, `opencode-classic`, `opencode-v1`, `lucent-orng`, `tokyonight`, `catppuccin`, `dracula`, `gruvbox`, `nord`, `one-dark`, `rosepine`, `solarized`, `monokai`, `github`, `matrix`, `vesper`, `zenburn`, etc.) with **50 semantic dark/light tokens** (`background*`, `border*`, `diff*`, `markdown*`, `syntax*`).
- **Full CLI parity**: `victorcode`, `mini`, `run`, `serve`, `pair`, `api`, `models`, `auth` (`list`/`login`/`logout`/`export`/`import`), `login`, `mcp`, `session` (`list`/`show`/`delete`/`fork`/`rename`/`pin`/`archive`/`export`/`import`/`search`), `agent`, `theme`, `config`, `debug` (`agents`/`config`/`paths`), `service`, `stats`, `acp`, `doctor`, `reload`, `upgrade`, `uninstall --dry-run`, `version`.
- **Responsive Web UI + REST/SSE API** (`victorcode serve`): self-contained **zero-CDN, zero-dep** Browser UI matching OpenCode v2.5.1 OC-2 design (`packages/ui/src/styles/`): flat monochrome neutral surfaces, recessed left session rail (search, pin/unpin, rename, delete), geometric logo mark & splash, floating `12px` `dock-surface` composer + attached status tray, collapsible `Thought` & tool accordions (`→ Read`, `← Edit +N -M` line-numbered colored LCS diff, `# Wrote`, `$ shell`, `✱ Glob`/`Grep`, `# Todos`), real Markdown tables + syntax-highlighted code blocks w/ Copy button, toggleable right Inspector (`Overview`/`Changes`/`Todos`), `Ctrl+K` command palette (`dialog-v2`), Dark/Light toggle across all **36 themes × 50 tokens**, and slide-over drawers verified at `1440px`, `768px`, and `390px`.
- **Free & Multi-Provider Model Support (75+ free models bundled)**:
  - **OpenCode Free catalog** (`models.opencode.ai` live refresh + bundled snapshot of `big-pickle`, `deepseek-v4.1-flash-free`, `muse-spark-1.3-contributor-free`, `glm-5.3-flash-free`, `qwen4-max-free`, `minimax-m3.1-flash-free`, etc.) using the public signed-out key (`public`) when within OpenCode's gateway limits, or your own `OPENCODE_API_KEY`.
  - **ZenMux Free** (`z-ai/glm-4.7-flash-free`, `z-ai/glm-4.6v-flash-free`).
  - **OpenRouter `:free` models**, **Google Gemini free tier**, **Groq**, **Cerebras**, **DeepSeek**, **Anthropic**, **OpenAI**, **xAI**, **Mistral**, **Ollama**, **llama.cpp**, **LM Studio**, and any custom OpenAI-compatible/Anthropic-compatible endpoint.
  - **Honest rate-limit handling**: if OpenCode's gateway returns HTTP `429 FreeUsageLimitError` (for example on a shared IP), VictorCode shows a clear message and never spoofs headers to bypass limits—switch to your own `OPENCODE_API_KEY`, OpenRouter `:free`, Gemini, Groq, or local Ollama/llama.cpp.
  - **Offline demo backend** (`mock/victorcode-demo`) for testing tool loops and UI without network/keys.
- **Multi-Protocol Streaming Engine**: pure `fetch` + SSE parsers for **OpenAI Chat Completions**, **OpenAI Responses API**, **Anthropic Messages API**, and **Google Gemini API**.
- **7 Built-in Agents**: `build` (default), `plan` (read-only except `~/.victorcode/plan/`), `general`, `explore` (read-only search subagent), plus hidden `title`, `summary`, `compaction`, and custom `.victorcode/agents/*.md`.
- **16 Built-in Tools**: `read`, `write`, `edit`, `patch`, `glob`, `grep`, `shell`, `cd`, `webfetch`, `websearch`, `todo`, `question`, `skill`, `subagent`, `file_diff`, `session_search` + undo snapshots!
- **Real MCP Client**: JSON-RPC 2.0 over both **stdio** and **HTTP/Streamable** transports (`victorcode mcp add/list/test`).
- **Permissions Engine**: OpenCode-style `allow`/`ask`/`deny` glob rules, `.env` read protection (allows `.env.example`), interactive `y`/`always`/`n` prompts.
- **ACP Server** (`victorcode acp`): JSON-RPC stdio server for editor integration.
- **33 Themes**: `victorcode` default palette + all 32 classic palettes extracted from OpenCode (`tokyonight`, `catppuccin`, `dracula`, `gruvbox`, `nord`, `one-dark`, `rosepine`, `solarized`, `monokai`, `github`, `matrix`, `vesper`, `zenburn`, etc.).

## Install on 32-bit Android Termux

```bash
pkg update && pkg install -y git nodejs
# Clone or extract victorcode, then:
cd victorcode
chmod +x install-termux.sh
./install-termux.sh
```

Or run directly without installing:

```bash
node ./bin/victorcode.js doctor
node ./bin/victorcode.js models --free
node ./bin/victorcode.js
```

## Quick Commands

```bash
# Interactive TUI
victorcode

# Headless single-shot run
victorcode run "Inspect this repo and explain how it works" --model opencode/big-pickle

# Test tool loop offline (no API key needed)
victorcode run "list files in this project" --model mock/victorcode-demo

# Start mobile-friendly Web UI (open http://127.0.0.1:4096 in your phone browser)
victorcode serve --port 4096

# Refresh live free-model catalog from models.opencode.ai
victorcode models --free --refresh

# Save a free-tier API key (stored with mode 0600)
victorcode auth login openrouter
victorcode auth login google
victorcode auth login groq
victorcode auth login opencode

# Add an MCP server
victorcode mcp add myserver node ./my-mcp-server.js
victorcode mcp test
```

## Hermes Agent Capabilities (Zero-Dep, 32-bit Termux Safe)

Ported from [NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent) (MIT) with **zero npm dependencies** and **zero native addons**:

- **Curated Persistent Memory (`MEMORY.md` + `USER.md`)**: `memory` tool & `victorcode memory list|add|remove|path` — §-delimited character-capped stores (2200 / 1375 chars), drift `.bak` guard, strict threat scanning, injected as a **frozen session-start snapshot** so prompt caching stays intact.
- **Self-Improving Skills & Security Scanner**: `skill_manage` tool & `victorcode skills list|scan|graph|create` — create/edit/patch/delete `SKILL.md` files, usage tracking, learning graph linking skills and memory, and `skills-guard-v18` static scanning with trust tiers.
- **Threat Guard, Secret Redaction & Repetition-Loop Guard**: Chunked prompt-injection / exfil scanning (with negated-`forget` masking), credential/token/DB-URL/header redaction on tool outputs & trajectories, and streaming runaway repetition interruption inside `agent-loop.js`.
- **Built-in Cron Scheduler**: `cronjob_manage` tool & `victorcode cron list|add|pause|resume|remove|run|logs` — supports intervals (`30m`, `every 2h`), natural phrases (`daily at 9am`, `weekdays at 08:30`), 5-field cron expressions, and one-shot ISO timestamps (no `croniter` dep); auto-runs inside `victorcode serve`.
- **Redacted Trajectory Export**: `victorcode trajectory export [sessionId] [--out file] [--sharegpt]` and `GET /api/trajectory/:id` — exports OpenAI or ShareGPT JSONL with embedded `<tool_call>` secret redaction.
- **Pure-Fetch Messaging Gateway & Parallel Worktree Subagents**: `victorcode gateway status|start|notify` (Telegram Bot API long-polling with `TELEGRAM_ALLOWED_CHATS`, `ntfy.sh`, Discord & Slack webhooks, HMAC-verified safe-tools-only `POST /api/webhook`), plus upgraded `subagent` tool supporting parallel `tasks[]` and optional `isolate_worktree: true`.
- **TUI Slash Commands**: `/memory`, `/cron`, `/trajectory`, `/security`, `/gateway`, `/browser` (55 commands total in the scrollable 10-row `/` popup and `ctrl+p` palette).

## Built-in Tools (`41` total — OpenCode v2.5.1 + Hermes Agent 32-bit Termux Parity)

- **Core coding & files**: `read` (files & dirs), `write`, `edit`, `patch`, `glob`, `grep`, `shell`, `cd`, `file_diff`, `worktree`
- **Web & search**: `webfetch`, `websearch`, `session_search`, `tool_search`
- **Browser CDP (zero-dep RFC 6455 WebSocket, 32-bit safe)**: `browser_exec`, `browser_cdp`, `browser_dialog`, `browser_vault` — works with local Termux Chromium (`pkg install tur-repo && pkg install chromium`) OR Android Chrome over ADB (`adb forward tcp:9222 localabstract:chrome_devtools_remote` + `BROWSER_CDP_URL=http://127.0.0.1:9222`)
- **Planning & memory**: `todo`, `kanban`, `artifact`, `memory`, `skill`, `skill_manage`, `question`
- **Execution & orchestration**: `subagent` (parallel `tasks[]` + `isolate_worktree`), `process_manage`, `execute_code` (sandboxed JS / optional Python), `cronjob_manage`, `cross_session`, `wait`, `classify`
- **System, MCP & integrations**: `mcp_resource`, `set_theme`, `env_secret` (names only, never values), `notify`, `trajectory_export`, `text_to_speech` (`termux-tts-speak` / `espeak-ng` / OpenAI), `machine` (OpenSSH `ssh`/`scp`), `vision_analyze`, `image_generate`

## Configuration

Layered JSON/JSONC config (global `~/.config/victorcode/victorcode.json` — automatically falls back to `~/.victorcode/victorcode.json` if `~/.config` isn't a directory — plus project `./victorcode.json` or `./opencode.json` compatibility).

## License & Attribution

MIT License. Built as a clean 32-bit Termux-compatible rebuild inspired by [OpenCode](https://github.com/anomalyco/opencode) (MIT License) and [Hermes Agent](https://github.com/NousResearch/hermes-agent) (MIT License, Nous Research). Free model metadata and theme palettes are adapted from OpenCode's public MIT-licensed catalog/assets.
