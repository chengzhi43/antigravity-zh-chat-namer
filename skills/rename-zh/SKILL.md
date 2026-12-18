---
name: rename-zh
description: >-
  Manage, configure, and run Chinese + timestamped conversation naming for
  Antigravity (`zh-chat-namer` plugin). Use when the user asks to rename the
  current conversation in Chinese with a time prefix, batch-normalize historical
  conversation titles, inspect naming logs/status, or change timestamp format
  and translation settings.
---

# 中文对话自动命名 (`rename-zh`)

管理 `zh-chat-namer` 插件的自动命名规则，或对当前对话与历史对话执行「时间编号 + 中文标题」重命名。

## 脚本定位

- 当前技能目录相对路径：`../../scripts/cli_ctl.js`
- 全局安装默认路径：
  - macOS / Linux：`~/.gemini/config/plugins/zh-chat-namer/scripts/cli_ctl.js`
  - Windows：`%USERPROFILE%\.gemini\config\plugins\zh-chat-namer\scripts\cli_ctl.js`

以下示例统一使用 `<cli_ctl>` 代指上述脚本路径（执行时请解析为实际存在路径）。

## 常用操作

1. **查看状态、配置与日志**：
   ```bash
   node <cli_ctl> status
   node <cli_ctl> config
   node <cli_ctl> logs --lines 50
   ```

2. **修改配置（例如调整时间格式、标题长度或配置大模型 API）**：
   ```bash
   node <cli_ctl> config --set timeFormat="[%Y%m%d-%H%M]"
   node <cli_ctl> config --set maxTitleLength=24
   node <cli_ctl> config --set llm.provider=gemini --set llm.apiKey=YOUR_KEY
   ```

3. **精准重命名当前对话（推荐用于手动润色）**：
   - 根据当前对话实际内容总结一个 6～18 字的简洁中文标题（不要包含时间前缀）。
   - 执行以下命令（未传 `--conversation-id` 时会自动读取 `$ANTIGRAVITY_CONVERSATION_ID` 并拼接本地创建时间编号）：
     ```bash
     node <cli_ctl> rename --title "总结出的中文标题"
     ```

4. **批量整理历史对话**：
   - **AI 精准命名（推荐）**：先运行 `node <cli_ctl> list` 查看各对话的 `id`、`timePrefix`、`title` 与 `summary`，再逐条运行 `node <cli_ctl> rename --conversation-id <id> --title "<精准中文标题>"` 更新。
   - **一键自动批量处理**：
     ```bash
     node <cli_ctl> rename-all --dry-run
     node <cli_ctl> rename-all
     ```
