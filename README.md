# Antigravity（反重力）中文对话自动命名 (`antigravity-zh-chat-namer`)

简体中文 | [English](./README.en.md)

一个面向 **Google Antigravity（反重力）**（支持 App / CLI / IDE，跨 macOS / Linux / Windows）的插件：自动将新建对话命名为 **`[20261218-1328] 中文标题`** 格式，并内置 `/rename-zh` 技能支持手动润色与批量整理历史对话。

## 解决什么问题？

Google Antigravity 目前没有“自动标题语言”或“时间前缀模板”的内置设置——即使使用中文提问，系统后台摘要也很容易在数秒后自动生成英文标题。

`antigravity-zh-chat-namer` 基于 Antigravity 官方插件、`SessionStart` 生命周期钩子与 `ConversationService` 接口实现：

- **自动时间编号**：按对话创建时的本地时间自动生成 `[YYYYMMDD-HHMM]` 前缀（支持自定义格式），侧边栏天然按时间排序。
- **自动精准中文标题**：通过 `SessionStart` 钩子在每次新建主对话的首轮注入一次性命名指令，由当前智能体根据首句请求概括 6～18 字简洁中文标题并调用 `cli_ctl.js ensure` 写入，避免后台默认生成英文标题。
- **幂等且防覆盖**：自动跳过子代理会话与已有 `[时间编号]` 的中文对话，并在本地记录已完成状态；后续手动改名不会被覆盖，第 2 轮及以后对话也不会重复触发。
- **全平台零外部依赖**：全部使用标准 Node.js（推荐 `node >= 18`）内置模块编写，无第三方 npm 依赖，支持 macOS / Linux / Windows。
- **技能与批量整理**：内置 `/rename-zh` 技能与命令行工具，支持查看状态日志、修改配置、手动润色及历史对话一键批量规范化。

## 安装方法

### 方式一：通过 Antigravity CLI 一键安装（推荐）

```bash
agy plugin install https://github.com/chengzhi43/antigravity-zh-chat-namer
```

或先克隆到本地后安装：

```bash
git clone https://github.com/chengzhi43/antigravity-zh-chat-namer.git
agy plugin install ./antigravity-zh-chat-namer
```

### 方式二：在 Antigravity 客户端 UI 中安装

1. 克隆或下载本仓库到本地目录。
2. 在 Antigravity 中打开 **Customizations / Plugins**（或在 CLI 中运行 `/plugin` → **Discover**）。
3. 选择 **Install from local directory**，指向本仓库目录即可。

## 权限免确认提示（可选）

本插件首轮通过 `run_command` 调用本地 `ConversationService` 写入对话标题。在 **Auto** / **Turbo** 权限模式下可自动静默运行；如果在 **Request Review** 模式下弹出确认提示，只需点击一次 **Always Allow**，或在 **Settings > Permissions > Allow** 中加入：

- **macOS / Linux**：
  ```text
  command(node ~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js)
  ```
- **Windows**：
  ```text
  command(node %USERPROFILE%\.gemini\config\plugins\zh-chat-namer\scripts\cli_ctl.js)
  ```

## 配置与数据目录

运行时配置（`config.json`）、状态标记（`state/`）与日志（`namer.log`）保存在各系统的本地应用数据目录（可通过环境变量 `ANTIGRAVITY_ZH_NAMER_DATA_DIR` 覆盖）：

- **macOS**：`~/Library/Application Support/antigravity-zh-chat-namer/`
- **Linux**：`~/.local/share/antigravity-zh-chat-namer/`
- **Windows**：`%LOCALAPPDATA%\antigravity-zh-chat-namer\`

| 配置键 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 是否启用自动命名 |
| `timeFormat` | `"[%Y%m%d-%H%M]"` | 时间编号格式（支持 `%Y` `%m` `%d` `%H` `%M` `%S`） |
| `titleSeparator` | `" "` | 时间编号与中文标题之间的分隔符 |
| `maxTitleLength` | `24` | 中文标题主体最大长度 |
| `translateProvider` | `"auto"` | 批量整理脚本使用的翻译/提取策略（`auto` \| `google-gtx` \| `extract` \| `llm`） |
| `skipSubagents` | `true` | 是否跳过子代理对话 |
| `respectExistingTimestamp` | `true` | 已有时间编号且为中文标题时跳过不覆盖 |
| `llm` | `{"provider": "none"}` | 可选接入 `gemini` 或 `openai` 兼容接口，供命令行批量归纳使用 |

## 常用命令与技能

在对话中直接输入 `/rename-zh`，或通过终端运行：

```bash
# 查看运行状态与语言服务器连通性
node ~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js status

# 查看或修改配置
node ~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js config
node ~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js config --set timeFormat="[%m%d-%H%M]"

# 预览并批量整理所有历史对话
node ~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js rename-all --dry-run
node ~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js rename-all

# 查看最近日志
node ~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js logs --lines 50
```

## 开源协议

[MIT](./LICENSE)
