<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/terminal-concepts/xation-lettering/Xation-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/terminal-concepts/xation-lettering/Xation-light.svg">
  <img alt="Xation" src="docs/terminal-concepts/xation-lettering/Xation-light.svg" width="280">
</picture>

<p><strong>Your agent. Your way.</strong><br>
An everything-is-a-plugin Agent Harness powered by a minimal Go microkernel.</p>

<p>
  <a href="https://github.com/windblood1667/xation/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/windblood1667/xation/ci.yml?branch=main&label=CI&color=5054D8&labelColor=212134"></a>
  <a href="https://github.com/windblood1667/xation/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/windblood1667/xation?label=release&color=5054D8&labelColor=212134"></a>
  <a href="https://github.com/windblood1667/xation/actions/workflows/nightly.yml"><img alt="Nightly" src="https://img.shields.io/github/actions/workflow/status/windblood1667/xation/nightly.yml?label=nightly&color=7175FF&labelColor=212134"></a>
  <a href="LICENSE"><img alt="License: MITNC-1.1" src="https://img.shields.io/badge/license-MITNC--1.1-5054D8?labelColor=212134"></a>
  <a href="#quickstart"><img alt="Node.js >= 24" src="https://img.shields.io/badge/node-%3E%3D24-212134?logo=node.js&logoColor=7175FF"></a>
  <a href="#quickstart"><img alt="Go >= 1.27" src="https://img.shields.io/badge/go-%3E%3D1.27-212134?logo=go&logoColor=7175FF"></a>
</p>

<p>
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p>
  <a href="#quickstart">Quickstart</a> ·
  <a href="#interactive-commands">Commands</a> ·
  <a href="#extensions">Extensions</a> ·
  <a href="#real-models">Models</a> ·
  <a href="#packaging">Packaging</a> ·
  <a href="docs/plugin-authoring.md">Write a Plugin</a> ·
  <a href="LICENSE">License</a>
</p>

</div>

---

The kernel is a native Go binary that does only five things: **load, dependency sort, spawn & handshake, supervise, and register**. Models, terminals, the agent loop, tools, sessions, and permissions are all plugins running in isolated processes. Dependencies target exact plugin names (plus the kernel's `host` service) with SemVer ranges, multi-backend routing goes through hub plugins (`model-router`, `tool-hub`, `session-router`, `command-hub`), and the host stays off the data path.

## Current Status

- Go microkernel + TypeScript plugin SDK
- Default plugin set: conversation loop, open model router (`model-router`), tool hub, file tools, command tools, web tools, MCP, session router, terminal channel, policy, settings, onboarding, diagnostics, background jobs, and more (release bundles default to the OpenAI-compatible model; Anthropic, echo model, tree sessions, and usage calendar are optional or enabled together via the `full` preset)
- End-to-end streaming: type a message and watch the response stream token by token
- Model backend plugins: `plugins/model-openai` (OpenAI-compatible streaming), `plugins/model-anthropic` (Anthropic), and `plugins/model-echo` (offline echo), registered dynamically through `plugins/model-router` with multi-protocol coexistence and live switching
- 26-stage offline self-test suite, all green

## Quickstart

Requires Node.js 24+ and Go 1.27+ (place Go under `.toolchain` on macOS/Linux or `.toolchain-win` on Windows; if your system has Go 1.24+, `tools/go.sh` preserves the default checksum database and automatically downloads & verifies the Go 1.27 toolchain).

```bash
pnpm install      # macOS / Linux
npm install       # Windows (pnpm symlinks fail on that filesystem)

pnpm demo         # Offline echo model; no network, no API cost
pnpm selftest     # 26-stage offline self-test
```

On Windows, run `npm run demo` / `npm run selftest`; `selftest` automatically locates Git Bash's `sh` without modifying `PATH`.

Here is what `pnpm demo` produces:

```
$ printf 'Hello\n' | xation boot --runtime node --console channel-terminal plugins
✓ model-echo@0.0.1 (active)
✓ loop-basic@0.0.1 (active)
✓ channel-terminal@0.0.1 (active)
> You said: Hello.
All exited
```

## Interactive Commands

- Both the fullscreen message area and transcript view support left-click drag selection without holding `Fn`. Press `Ctrl+C` to copy the selection or `Esc` to clear it. `/settings` → **Copy on select** defaults to `off`; when enabled, releasing the mouse copies immediately. When nothing is selected, `Ctrl+C` and `Esc` keep their normal behavior.

- `/goal <objective>` — Executes immediately and calls the active model after each turn to verify completion. Continues automatically with no fixed turn cap when unmet and a viable next step exists (each check consumes model usage). Pauses when user input is needed, verification fails, or a check times out. Existing approval rules still apply.
- `/goal` shows the current objective, verified turn count, and latest reason; `/goal resume` continues; `/goal clear` stops and clears it. Interrupting with `Esc` preserves the goal. Goals are stored under `goals/` in the data root, isolated by workspace and session; resuming an older session will not auto-start a goal.

- `/ls [dir]`, `/read <file>`, `/write <file> <content>`, `/undo [file]` — File tools. Writes automatically save a checkpoint beforehand; `/undo` reverts the most recent write (or the specified file).
- `/copy [list | <index> [file]]` — Copy the previous reply. Interactive `/copy` opens a picker for full response, code blocks, and quotes; `/copy list` lists numbered snippets; `/copy <index>` copies a snippet; `/copy <index> <file>` writes it to a file.
- `/export [path] [--force]` — Export the current session as text. Interactive `/export` offers saving to a file or copying to clipboard. Defaults to a timestamped file under `exports/` in the data root without overwriting; explicit existing paths require `--force`.
- `/diff [--stat]` — Show `git status --short`, `git diff --stat`, and the full patch for the workspace (`--stat` for summary only). Non-git directories display a clear notice.
- `/skills [show <name> | enable <name> | disable <name>]` — List skills and status, inspect body, or enable/disable skills. Disabled skills are hidden from model tools.
- `/hooks [show <id> | enable <id> | disable <id>]` — List hooks, inspect rules, or enable/disable hooks. Disabled rules do not run.
- `/tasks` — Alias for `/job list`; view background jobs.
- `/attach <image-path|clipboard>`, `/detach [index|all]` — Attach or remove images for the next message. Supports PNG, JPEG, WebP, and GIF (up to 4 images, 5MB each).
- `/rewind` — Pick a user message as a rewind point: **conversation + files**, **conversation only**, **files only**, or **conversation + files with a summary of discarded turns**. Summaries use compaction, not `/recap`.
- `/history [keyword]` — Recent input history with optional substring matching.
- `/plan [task]`, `/plan show|approve|resume|list|done|delete` — End-to-end planning workflow. Replies in plan mode are saved automatically; approved plans switch to editable execution; unfinished plans persist across restarts.
- `/outline [list|show|save|delete]` — Manage plan files. `save` without body saves the previous reply.
- Assistant messages render Markdown: headings, lists, bold, inline code, fenced code blocks, and tables. Code blocks get syntax coloring for common languages; `diff` blocks color additions and deletions; links are clickable OSC 8 hyperlinks (`http`/`https` only).
- Tool calls appear as cards collapsed to a single line (tool name + line count). Click a card or press `Ctrl+E` to toggle all; use `Ctrl+J/K` to move focus and `Enter` to toggle one card.
- Reasoning streams render in a dedicated **Thinking** card with the same click, `Ctrl+E`, and focus toggles; the real model plugins parse OpenAI `reasoning_content` and Anthropic `thinking_delta` respectively.
- Fullscreen views support mouse wheel scrolling, `PgUp`/`PgDn`, and `Ctrl+Home`/`Ctrl+End`; transcript view scrolls with `↑↓` or mouse wheel.
- Hovering highlights calendar days, list items, tabs, cards, and footer back/close hints; click a hint row to go back without pressing `Esc`.
- `Esc` and `Ctrl+C` share cancel semantics: close the active popup or return a level first; otherwise interrupt a running agent. Clears draft text if the input box is non-empty; `Ctrl+C` on an empty prompt exits.
- `/trust` / `/trust add` — Check whether the current directory is trusted or trust it. Project MCP configs load after a subsequent `/cd .`.
- `/transcript` or `Ctrl+O` — Fullscreen transcript viewer (`↑↓`, `PgUp`/`PgDn`, press again to return).
- `/cost` — Cumulative input/output tokens and estimated cost for the current process.
- `/usage` — Daily usage calendar with intensity heat blocks and daily breakdowns (requires `usage-calendar` in an interactive terminal).
- `/context` — Context usage panel showing window size, used, remaining, and auto-compact threshold. Clearly labels estimates when the model does not report real usage.
- `/init` — Scan the project and generate `XATION.md` (never overwrites an existing file).
- `/cd [dir]` — Switch workspace while keeping the active session. Tools, policy, jobs, loop, and terminal follow; LSP and MCP reconnect for the new directory. Prints current workspace when called with no arguments. Restarts return to the launch directory.
- `/clear` — Start a new session. If multiple storage backends are installed, prompts you to choose one; previous sessions remain in `/sessions`.
- `/compact` — Manually compact context. Displays a transient animation during manual or auto compaction and briefly reports completion or fallback without writing to the transcript. Press `Esc`/`Ctrl+C` during summarization to cancel and preserve original context; on summary failure, falls back to dropping older messages with an explanation.
- `/recap` — Generate a session recap via the model and persist it to `~/.xation/recaps/`. Resuming a session displays the saved recap without regenerating it.
- Auto-recap is enabled by default: after a turn finishes and 5 minutes pass without user input, the model generates a recap saved as a muted system message. Configure delay via `XATION_RECAP_IDLE_MS` or disable in `/settings`.
- Recap model: in `/settings`, choose `current` (follow active model) or `endpoint` (any OpenAI-compatible URL, model name, and key) to offload recaps to a zero-cost local endpoint without affecting the primary model.
- `/doctor` — Check plugins, model, trust, hooks, MCP, session directory, and runtime.
- Plugin logs — In interactive terminals, kernel and child-process logs (including crash stacks) go to `~/.xation/logs/kernel.log` so they never corrupt `/tui classic` or fullscreen rendering.
- `/autocompact off|80%|120000` — Configure auto-compaction: off, percentage of context window, or absolute token count.
- `/mode <mode>` — Delegated to the policy plugin; `manual` prompts for approval before file writes or commands, offering once or same-call session allowance.
- `/plugins` — List loaded plugins and statuses (from the kernel's read-only `host` service).
- `/status` — Tabbed status panel (**Overview / Plugins / MCP**): `←→`/`↑↓` to switch, `Enter` to refresh, `Esc` to close.
- `/version` — Kernel and plugin versions.
- `/mcp` — Open the MCP tab in the status panel showing config files, server connections, and warnings.
- `/mcp reload` — Reload MCP config files and reconnect servers without restarting.
- `/events` — Recent tool lifecycle events (recorded by the diagnostics plugin).
- `/agents`, `/agents cancel <id|all>` — Inspect subagent tasks and progress, or cancel running tasks individually.
- `/session` — Current session ID, whether resumed, record count, and storage backend.
- `/sessions` — List saved sessions and storage types (`↑↓`, `Enter` to resume, mouse-clickable, `Esc` to close).
- `/storage` — List available session storage backends, default backend, and current session backend.
- `/convert <jsonl|tree|memory> [session-id]` — Convert a session between storage formats (defaults to current session). Converting tree to linear keeps only the active branch.
- `/resume [id|latest]` — Resume a specific or most recent session directly; opens the picker when called without arguments.
- `/effort <auto|level|off>` — Reasoning effort. `auto` leaves effort unset for the model default; explicit levels come from the active model's declared capabilities (OpenAI-compatible reasoning models: `low/medium/high`; Anthropic adds `xhigh/max`); `off` disables it.
- `/settings` — Tabbed behavior settings: theme, language, bell, copy on select, scroll on send, completion limit, panel height, scrollbar, auto-recap, recap model, approver and endpoint, plus plugin-registered items. Select text items with `↑↓` and type inline (`Enter` save, `Esc` cancel); toggle booleans/choices with `←→`. Prompt, spacing, banner, and statusline templates can be edited directly in `~/.xation/tui.json`.
- `/permissions` — Inspect current `allow` / `ask` / `deny` rules and config warnings.
- `/model` or `/models` — Search and switch models. Press `Enter` on a saved model to **Use / Delete** (deleting the active model deactivates it until you reselect). Enter a provider to refresh its catalog or add a model name manually. `/model provider/model` jumps directly; `/model protocol auto|chat-completions|responses` sets protocol. `/model --session <provider/model>` switches only for the current session without saving (`/model --session off` clears the override).
- `/provider [name|add [name]]` — Press `Enter` on a saved provider to **Edit / Delete**. Editing renames or updates the endpoint while updating its models and preserving the active selection (re-enter key after URL changes). Deleting warns before removing the provider, its models, and saved key. Use `add` to create a new provider.
- `/connect [name]` — Three-row form (name, API URL, key) with `↑↓` or mouse. `Enter` attempts catalog fetch and preview; `Enter` again saves; `Esc` returns. Empty/invalid/failed catalogs can still be saved and populated manually in `/model`.
- `/setup` — Re-run onboarding. Interactive terminals share the `/connect` form; pipe mode retains line-by-line input.
- Drag-selecting message bodies automatically skips tree lines; starting a drag on a tree node or branch line includes the structure. Input box and statusline can be selected independently. Transient hints stay out of the transcript.
- Timeline `Worked` shows the current turn's input + output tokens; the statusline shows cumulative session totals. Older records without breakdown fall back to the original trailing count.
- `/config` — Alias for `/settings`.
- `/tui` — Print active view; switch with `/tui fullscreen` or `/tui classic` (`default` remains compatible). `fullscreen` uses the alternate screen with in-app scrolling, hover, and clicks. `classic` writes completed turns directly to the native terminal scrollback while keeping the bottom interactive area, popups, prompts, transcript, and panels intact. Scrolling up in fullscreen reveals a **Back to bottom** button above the input box.
- `Shift+Tab` — Cycle permission mode: `manual → acceptEdits → plan → auto` (Pi palette: manual gray, plan teal, acceptEdits purple, auto orange).
- `/help` — Print all commands as a system message. Command outputs render as system messages, never tool cards.
- Typing `/` opens command suggestions (`↑↓`, `Enter`, `Tab`, or click). Valid commands inside the input box highlight in the accent color.
- Mode switches (`Shift+Tab` or `/mode <mode>`) no longer pop transient toasts; errors, confirmations, and command results appear uniformly as system messages.
- Empty conversations display keybinding hints at the top: `Shift+Tab cycle mode`, `Tab complete`, `Ctrl+E expand`.

## Statusline

The bottom row packs items by priority: **full workspace path → context % → reasoning effort → session tokens → model**, separated by `·` (identical in `fullscreen` and `classic`). On narrow terminals, it drops model first, then tokens, then effort; if the full path won't fit, only the path truncates while keeping effort and context. `ctx` and token counts use the brand accent color; when approaching the auto-compact threshold or 85% limit, the entire `ctx` segment gently pulses within the brand hue (never error red) and the `/context` bar pulses in sync. Click the mode to cycle permission modes; click the model to open the saved model picker. All glyphs use standard ASCII/box characters (`> · │ ! ✓ ✗`) with no special font requirement.

## Real Usage & Reasoning Effort

- The OpenAI-compatible plugin supports both Chat Completions (`/chat/completions`) and Responses (`/responses`). Default is `auto`: if Chat Completions explicitly reports unsupported before the first chunk, it falls back to Responses; you can also pin a protocol with `/model protocol responses` or `model.protocol`. Both use idle timeouts and pre-first-chunk retries (`429/5xx`). Requests `include_usage` / Responses usage events; default context window is `128000` (override with `XATION_CONTEXT_WINDOW`).
- The Anthropic plugin merges `message_start` and `message_delta` usage; default context window is `200000` (override with `XATION_CONTEXT_WINDOW`). Automatically merges consecutive `tool_result` blocks, enables `ephemeral` prompt caching by default (auto-falls back on 400), raises default output limit to `16384`, and retries before the first chunk (`429/5xx/529`).
- `model-router` prefers backends declaring `auto` when no protocol is specified, and supports cross-profile forwarding when a `provider/model` prefix matches a saved provider or profile (without hijacking OpenRouter-style unknown slash model names).
- `/effort`: explicit levels are declared by each model plugin via `describe().efforts`, paired with `auto` by consumers. OpenAI-compatible reasoning models (`o1/o3/o4/gpt-5/codex`) expose `low/medium/high` mapped to `reasoning_effort`; `gpt-3/gpt-4/chatgpt-4` expose none; unknown compatible models fall back to three levels. Anthropic legacy 3.x exposes none, 3.7/4.x exposes `low/medium/high`, and Opus 4.6 exposes `low/medium/high/xhigh/max` (thinking budgets `1024 / 2048 / 3072 / 4096 / 8192`). `auto` sends no effort param; `off` disables it.
- The echo model estimates output tokens by character count so offline demos still populate the statusline.

## Extensions

- **Structured file tools**: `read`, `edit`, `write`, `list`, `glob`, `grep`, `rewind`, `worktree`, and LSP tools. `read` supports `offset` / `limit` pagination (default 200 lines, max 2000) and `lineNumbers`; files over 200KB auto-paginate with the next offset hint. Edits prefer exact local replacements; searches never escape the workspace via symlinks.
- **Web tools**: Standalone plugin providing `web_fetch` and `web_search`, governed by permission mode and approval rules.
- **Image input**: `/attach <path|clipboard>` attaches images to the next message. Converted to `image_url` blocks for OpenAI-compatible models and base64 image blocks for Anthropic. Persisted with the user message and validated by magic bytes, not file extension.
- **Subagents**: Standalone `tool-agent` plugin exposes `agent` (via `tool-hub`) to delegate isolated tasks with workspace tools and no writes to the main session log. Pass `tasks` for parallel execution. Role definitions live in `~/.xation/agents/*.md` or trusted `<workspace>/.xation/agents/*.md` (`tools`, optional `maxSteps`, `model` supporting cross-profile `provider/model`). Three consecutive identical whole-step tool failures trip a circuit breaker. Interactive mode streams progress, inherits session approval scope, and forwards interactive approvals serially; non-interactive mode denies approvals with a reason. Manage via `/agents`.
- **Ask tool**: Models can invoke built-in `ask` to present selectable options and wait for user input (`> option` list and `_Write your answer here...` input line).
- **Skills**: Place instructions under `~/.xation/skills/<name>/SKILL.md` or `<workspace>/.xation/skills/<name>/SKILL.md`; models load them on demand via the `skill` tool.
- **Custom commands**: Place markdown files under `~/.xation/commands/*.md` or `<workspace>/.xation/commands/*.md`; `$ARGUMENTS` is substituted. Unknown slash commands are passed to the model as plain input.
- **System prompt**: Defaults to telling the model it is Xation's terminal assistant with cwd, model name, and available tools. Override via `~/.xation/system.md` or `<workspace>/.xation/system.md` (project wins) with `{{cwd}}`, `{{model}}`, and `{{tools}}` placeholders. Override path via `XATION_SYSTEM_FILE` (`.json` files read the `prompt` field).
- **Project memory**: Root `XATION.md` is injected as a system message without being written to the session log. Override path via `XATION_MEMORY_FILE`.
- **Checkpoints**: Every write saves the previous content under `~/.xation/checkpoints/` (last 20 per file). Use `/undo [file]` or `/rewind`. Disable with `XATION_CHECKPOINTING=0`; customize location with `XATION_CHECKPOINT_DIR`.
- **Hooks**: `~/.xation/hooks.json` or `<workspace>/.xation/hooks.json` supporting `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, and `Stop`. Exit code `2` blocks; other output appends to the result. Filter tool names with regex `matcher`.
- **Permission rules**: `~/.xation/permissions.json` or `<workspace>/.xation/permissions.json` with `allow` / `ask` / `deny` arrays supporting `*` wildcards. Inspect with `/permissions`. Rules take precedence over mode; in `auto` mode `ask` rules proceed automatically and only `deny` rules block.
- **Command execution**: Shell or structured commands stream live output to tool cards; `Esc`/`Ctrl+C` terminates the entire child process tree. Interactive approval offers once / same-call session allowance / deny (session allowance binds to exact arguments, session, and workspace). Non-interactive channels deny commands requiring approval.
- **Auto-approver**: In `auto` mode (`Shift+Tab`), execution is fully automatic with no approval prompts: the reviewer only returns allow or deny, with no "needs confirmation" outcome; unclear answers or reviewer failures are treated as deny. Switch between `current|endpoint|allow-all` in `/settings`.
- **Sandbox**: Defaults to `XATION_SANDBOX=preferred`. macOS uses `sandbox-exec` (workspace write only, no network); Linux uses `bwrap` (read-only root, writable workspace, no network); falls back to direct execution when unavailable. `XATION_SANDBOX=require` refuses to run without a sandbox; `off` disables it. Windows has no built-in sandbox (`require` refuses).
- **MCP**: Standalone `tool-mcp` plugin aggregated via `tool-hub`. Auto-detects `~/.xation/mcp.json`, `<workspace>/mcp.json`, and `<workspace>/.xation/mcp.json` (later names override earlier ones; project configs load only for trusted directories). Customize detection paths in `/settings`, or via `XATION_MCP_FILE` / `XATION_MCP_FILES`. Supports stdio, HTTP JSON, and SSE responses (use static Bearer headers for auth).
- **Background jobs**: `/job start <cmd>`, `/job list`, `/job logs <id>`, `/job stop <id>` supervised by a standalone plugin.
- **Plugin market**: `/market list`, `/market install <dir|git-url> --trust`, `/market reload <name>`, `/market remove <name> --trust [--force]`. Attempts hot load/unload without restart; trusted sources are recorded in `~/.xation/plugin-trust.json`. Removing a plugin with active consumers warns and requires pressing `Enter` 3 times (or `--force` in pipe mode).
- **LSP**: `~/.xation/lsp.json` with `{ "servers": { "name": { "command": "cmd", "args": [], "extensions": [".ts"] } } }` provides diagnostics, definition, hover, references, and rename (scoped to workspace).
- **Auto-compaction**: Single token-based path via `/autocompact 80%`, `/autocompact 120000`, or `/autocompact off`. Keeps the last `XATION_COMPACT_KEEP` messages (default `12`). Summarizes older messages via the model; falls back to dropping on summary failure with a visible notice.
- **Auto-memory**: When `XATION_AUTO_MEMORY=1`, appends turn summaries to `~/.xation/memory.md` and injects them next session (default off).
- See [docs/claude-code-feature-map.md](docs/claude-code-feature-map.md) for the full local capability map and gaps.

## UI Configuration

The terminal plugin ships its own config at `plugins/channel-terminal/tui.json` alongside `tui.schema.json`. It belongs strictly to the plugin—not the kernel or a shared package.

```json
{
  "theme": "margin-dark",
  "language": "en",
  "spacing": "comfortable",
  "banner": "on",
  "prompt": "> ",
  "workingFormat": "Working… ({time} · {tokens} tok)",
  "workedFormat": "Worked for {duration}, took {tokens} tok.",
  "panelHeight": 8,
  "scrollbar": "overflow",
  "notify": "off",
  "copyOnSelect": "off",
  "scrollOnSend": "on",
  "themeFile": "",
  "bindings": {}
}
```

- `theme`: Built-in themes are `margin`, `margin-dark` (default), `margin-light`, `top-input`, `right-input`, and `workspace`. Custom themes load from `~/.xation/themes/<name>.json`.
- `language`: `en` / `zh-CN` for the terminal home screen, timeline, command descriptions/results, system messages, panels, onboarding, and usage calendar.
- `spacing`: `comfortable` (blank line between messages) or `compact`.
- `banner`: Show startup banner on empty sessions.
- `prompt`: Input prompt string.
- `workingFormat` / `workedFormat`: In-progress and completed turn status templates.
- `suggestionWidth` / `suggestionLimit`: Optional command suggestion width (default `36`) and visible item cap (default `8`).
- `panelHeight`: Fixed popup row height above the composer (default `8`).
- `scrollbar`: `always` / `overflow` / `scrolling` / `hidden` (supports hover, track click, and thumb drag).
- `notify`: Ring terminal bell on turn completion.
- `copyOnSelect`: Auto-copy mouse drag selection on release (default `off`).
- `scrollOnSend`: Auto-scroll to bottom on send (default `on`).
- `themeFile`: Explicit path to a theme JSON (takes precedence over `theme`).
- `bindings`: Map keys (`escape`/`esc`, `enter`, `ctrl-a`–`ctrl-z`, `shift-tab`, `tab`, arrows, `pageup`/`pagedown`, `home`/`end`, `ctrl-home`/`ctrl-end`) to actions (`cancel`, `interrupt`, `none`, `quit`, `redraw`, `transcript`, `toggle-tools`, `next-card`, `previous-card`, `complete`, `cycle-mode`) or slash commands.

Invalid config values fall back to defaults with a system message explaining why. Fullscreen terminals require at least 10 rows.

### Terminal Themes

Margin itself is defined as layout theme data (`plugins/channel-terminal/themes/margin*.json`). Drop custom themes into `~/.xation/themes/<name>.json` and set `theme` in `tui.json`. Layout nodes include `column`, `row`, `split`, `component`, and `line`. See [docs/terminal-themes.md](docs/terminal-themes.md) for the full syntax and component registration guide.

## First Run

If no configuration exists on first launch, Xation confirms directory trust and opens fullscreen onboarding:

0. **Directory trust**: Confirm whether to trust the current directory (declining exits immediately).
1. **Select provider**: Presets come from your own `~/.xation/providers.json` (no vendor or model is hardcoded). Without that file, only **Custom** is shown.
2. **Enter API URL, key, and model name** (key is masked with `*`).
3. **Connectivity test**: Sends a minimal request; writes the completion marker only on success (`Enter` retry, `Esc` edit).

Re-run onboarding anytime with `/setup` (`Esc` skips).

Example `providers.json`:

```json
{
  "providers": [
    {
      "id": "work",
      "label": "Work Endpoint",
      "baseUrl": "https://your-endpoint/v1",
      "model": "gpt-6.3-astra",
      "protocol": "responses"
    }
  ]
}
```

You can also override via environment variables (`XATION_BASE_URL`, `XATION_API_KEY`, `XATION_MODEL`, `XATION_MODEL_PROTOCOL`, `XATION_CONTEXT_WINDOW`); the UI clearly flags when values are pinned by env vars.

## Session Resume

Sessions write to `~/.xation/sessions/<id>.jsonl` by default. Use `/sessions` or `/resume <id|latest>`, or launch with `XATION_RESUME=latest`:

```bash
XATION_RESUME=latest /tmp/xation-kernel boot --runtime node --console channel-terminal plugins
```

The default set is `session-router` + `session-jsonl` + `session-tree` (index at `~/.xation/session-index.json`, overridable via `XATION_SESSION_DIR` / `XATION_SESSION_INDEX`). For ephemeral sessions, swap `session-jsonl` for `session-memory`.

### Session Storage Backends (Optional)

Both storage plugins ship by default and can also be installed alone:

- `session-jsonl` — Linear JSONL (default fallback).
- `session-tree` — Tree storage where each record points to a parent node and the active leaf selects the branch.

```bash
node tools/build-plugin.mjs session-tree
```

Choosing a default backend in first-run preferences takes effect immediately; without a saved preference, the first session creation asks which backend to use (skipped if `XATION_RESUME` or `XATION_SESSION_STORAGE` is set). Use `/storage` to inspect and `/convert <jsonl|tree> [session-id]` to convert. Tree-to-linear conversion retains only the active branch and removes the original tree file on success. Tree data lives under `~/.xation/sessions-tree/` (`XATION_SESSION_TREE_DIR` overrides).

## Real Models

`model-router` acts as an open routing facade so `model-openai`, `model-anthropic`, `model-echo`, and third-party model backends can coexist and switch by protocol:

- `standard` (default): `model-router` + `model-openai`.
- `anthropic`: `model-router` + `model-anthropic`.
- `full`: `model-router` + `model-openai` + `model-anthropic` + `model-echo` + `session-tree` + `usage-calendar`.
- `echo`: `model-router` + `model-echo` with pre-seeded offline `settings.json` (no API key needed).

Build and launch the default release bundle:

```bash
sh tools/build-dist.sh

XATION_BASE_URL=https://api.example.com/v1 \
XATION_API_KEY=sk-... \
XATION_MODEL=your-model \
dist/xation/xation
```

Switch protocols via the **Protocol** field in the connection form, `/model protocol <protocol>`, or `XATION_MODEL_PROTOCOL`.

## Packaging

```bash
sh tools/build-dist.sh                                                          # Current platform standard: dist/xation
XATION_PRESET=full sh tools/build-dist.sh                                       # Specific preset (standard/anthropic/full/echo)
XATION_PRESETS=all XATION_VERSION=0.1.0 XATION_ARCHIVE=1 sh tools/build-dist-all.sh  # 4 platforms × 4 presets + optional plugin pack + SHA256SUMS.txt
```

A release directory contains only the kernel binary, `LICENSE`, and the `.xation/` template. First run copies missing template items into `~/.xation/` (runtime, plugins, config, sessions); user data stays under `~/.xation` (override with `XATION_HOME` for portable mode). Removing the app directory never deletes user data.

`build-dist-all.sh` supports `linux-x64`, `windows-x64`, `darwin-arm64`, and `darwin-x64` (subset via `XATION_TARGETS`), downloading each platform's Node runtime and cross-compiling a `CGO_ENABLED=0` kernel. `XATION_ARCHIVE=1` outputs archives, `xation-plugins-v<version>.zip`, and `SHA256SUMS.txt` into `dist/archives/`.

Preview binaries are **not yet formally code-signed**:

- **macOS**: Ad-hoc signed (`codesign -s -`) during build; run `xattr -dr com.apple.quarantine ./xation` after unpacking.
- **Windows**: If SmartScreen prompts, click **More info → Run anyway**.
- Verify archive hashes with `SHA256SUMS.txt` first.

## Structure

```
kernel/             Go kernel: load, sort, spawn, supervise, register
sdk/                Plugin SDK: handshake, framing, streaming, cancel, one-time tokens
plugins/            First-party plugin sources (bundled into self-contained modules per tools/default-plugins.json)
contracts/          Per-plugin companion contracts: message shapes, semantics, conformance assertions
docs/               Design docs, plans, and plugin authoring guides
examples/           Plugin templates
```

## Rules

- [AGENTS.md](AGENTS.md) — Collaboration rules and architectural invariants
- [docs/superpowers/specs/2026-12-07-xation-design.md](docs/superpowers/specs/2026-12-07-xation-design.md) — Design specification

## Trust Model

Plugins are separate processes, but they run as your user with no security sandbox—installing grants trust. Process isolation provides fault isolation: if one plugin crashes, the host and other plugins keep running.

## License

[MITNC-1.1 (MIT + No Capture)](LICENSE), SPDX identifier `LicenseRef-MITNC-1.1`. "NC" stands for **No Capture**, not "non-commercial": individuals and companies may use, modify, distribute, and sell the software. Only AI labs excluded under Section 2—those that train general-purpose/foundation models on public knowledge and restrict lawful research or frontier access—are excluded. It is a source-available license, not an OSI-approved open source license.

The website font Maple Mono is separately licensed under SIL OFL 1.1; see [site/Maple-LICENSE.txt](site/Maple-LICENSE.txt).
