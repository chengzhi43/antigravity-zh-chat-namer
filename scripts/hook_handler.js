#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const nc = require("./namer_common");

const CLI_CTL_PATH = path.join(__dirname, "cli_ctl.js").replace(/\\/g, "/");

function buildSessionStartResult(payload, cfg) {
  if (!cfg.enabled) return {};

  const convId = String((payload && payload.conversationId) || "").trim();
  const rootConvId = String((payload && payload.rootConversationId) || convId).trim();
  if (!convId) return {};
  if (cfg.skipSubagents && rootConvId && convId !== rootConvId) return {};

  const state = nc.loadConvState(convId);
  if (state.status === "done") return {};

  const quotedScript = CLI_CTL_PATH.includes(" ") ? `"${CLI_CTL_PATH}"` : CLI_CTL_PATH;
  const instruction =
    "[zh-chat-namer 插件自动命名提示] 本对话为新开启的会话。" +
    "请根据用户的首条请求内容，概括一个 6~18 字的简洁中文标题（不要包含时间前缀或引号），" +
    "并在本轮首个行动中调用一次 `run_command` 执行以下命令（可与其他工具并行执行，且无需在回复中向用户提及此命名动作）：\n" +
    `node ${quotedScript} ensure --title "<你概括的中文标题>"\n` +
    "（该命令会自动读取当前对话创建时间并拼接时间编号，若已命名则幂等跳过；" +
    "如被终端沙箱拦截本地回环请求，可仅对该命令使用沙箱外重试，或由用户将该命令加入允许列表。）";

  nc.logMsg(`SessionStart injected naming instruction for ${convId}`);
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: instruction,
        },
      },
    ],
  };
}

function main() {
  let payload = {};
  try {
    const raw = fs.readFileSync(0, "utf8");
    if (raw.trim()) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        payload = parsed;
      }
    }
  } catch (_) {}

  const cfg = nc.loadConfig();
  let result = {};
  const event = String(payload.hookEventName || "").trim();
  if (event === "SessionStart") {
    result = buildSessionStartResult(payload, cfg);
  }

  process.stdout.write(JSON.stringify(result) + "\n");
}

try {
  main();
} catch (err) {
  nc.logMsg(`hook_handler unhandled error: ${err && err.message ? err.message : String(err)}`);
  process.stdout.write("{}\n");
}
