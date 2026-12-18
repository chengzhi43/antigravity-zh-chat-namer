# Antigravity Chinese Conversation Auto-Namer (`antigravity-zh-chat-namer`)

English | [简体中文](./README.zh-CN.md)

A cross-platform plugin for **Google Antigravity** (App, CLI, and IDE across macOS, Linux, and Windows) that automatically names every new conversation in **`[YYYYMMDD-HHMM] Chinese Title`** format (for example, `[20261218-1328] 新建对话中文命名与时间编号插件`) and bundles a `/rename-zh` skill for manual refinement and batch normalization of existing conversations.

## Why This Plugin?

Google Antigravity does not currently provide a built-in setting for auto-generated title language or timestamp prefixes—even when chatting in Chinese, its background summarizer frequently generates English titles a few seconds after a thread starts.

`antigravity-zh-chat-namer` solves this cleanly using Antigravity's official plugin, `SessionStart` lifecycle hook, and `ConversationService` API:

- **Automatic Timestamp Prefix**: Prepends the conversation's local creation time (`[YYYYMMDD-HHMM]` by default, customizable via `strftime`-style tokens) so the sidebar naturally stays chronologically ordered.
- **Accurate Chinese Titles**: Injects a one-time `SessionStart` instruction on Turn 1 of each new top-level conversation so the active agent summarizes your first prompt into a concise 6–18 character Chinese title and writes it via `cli_ctl.js ensure` before or over the default English title.
- **Idempotent & Safe**: Skips subagents and already timestamped Chinese conversations, tracks completed state locally, and never overwrites titles you later rename manually or re-triggers on Turn 2+.
- **Zero External Dependencies**: Written purely in standard Node.js (`node >= 18` recommended) with built-in `http`/`https`, `fs`, and `os` modules—works across macOS, Linux, and Windows.
- **Manual & Batch Management (`/rename-zh`)**: Includes the `/rename-zh` skill and CLI utility to inspect status/logs, customize formatting, or batch-rename historical conversations.

## Installation

### Option 1: Install via Antigravity CLI (Recommended)

```bash
agy plugin install https://github.com/chengzhi43/antigravity-zh-chat-namer
```

Or clone locally and install:

```bash
git clone https://github.com/chengzhi43/antigravity-zh-chat-namer.git
agy plugin install ./antigravity-zh-chat-namer
```

### Option 2: Install via Antigravity App / CLI UI

1. Clone or download this repository.
2. In Antigravity, open **Customizations / Plugins** (or run `/plugin` in the CLI and switch to **Discover**).
3. Choose **Install from local directory** and select the cloned folder.

## Permission Allowlist (Optional)

On Turn 1 of a new conversation, the agent calls `cli_ctl.js` via `run_command` to update the conversation title through the local `ConversationService`. Under **Auto** or **Turbo** permission presets, this runs automatically. If you use **Request Review**, click **Always Allow** once or add the following rule under **Settings > Permissions > Allow**:

- **macOS / Linux**:
  ```text
  command(node ~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js)
  ```
- **Windows**:
  ```text
  command(node %USERPROFILE%\.gemini\config\plugins\zh-chat-namer\scripts\cli_ctl.js)
  ```

## Configuration & Data Directory

Runtime settings (`config.json`), completion markers (`state/`), and logs (`namer.log`) are stored in your OS local app-data directory (override with `ANTIGRAVITY_ZH_NAMER_DATA_DIR`):

- **macOS**: `~/Library/Application Support/antigravity-zh-chat-namer/`
- **Linux**: `~/.local/share/antigravity-zh-chat-namer/`
- **Windows**: `%LOCALAPPDATA%\antigravity-zh-chat-namer\`

| Key | Default | Description |
| --- | --- | --- |
| `enabled` | `true` | Enable or disable automatic naming |
| `timeFormat` | `"[%Y%m%d-%H%M]"` | Timestamp prefix pattern (`%Y`, `%m`, `%d`, `%H`, `%M`, `%S`) |
| `titleSeparator` | `" "` | Separator between timestamp prefix and Chinese title |
| `maxTitleLength` | `24` | Maximum length of the Chinese title body |
| `translateProvider` | `"auto"` | Translation/extraction strategy for CLI batch runs (`auto` \| `google-gtx` \| `extract` \| `llm`) |
| `skipSubagents` | `true` | Skip child/subagent conversations |
| `respectExistingTimestamp` | `true` | Skip conversations that already have a timestamped Chinese title |
| `llm` | `{"provider": "none"}` | Optional `gemini` or `openai`-compatible config for CLI batch summarization |

## CLI & Skill Usage

Invoke `/rename-zh` inside any Antigravity conversation, or run commands directly in your terminal:

```bash
# Check plugin status and Language Server connectivity
node ~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js status

# View or update configuration
node ~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js config
node ~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js config --set timeFormat="[%m%d-%H%M]"

# Preview and batch-normalize all historical conversations
node ~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js rename-all --dry-run
node ~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js rename-all

# Inspect recent logs
node ~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js logs --lines 50
```

## License

[MIT](./LICENSE)
