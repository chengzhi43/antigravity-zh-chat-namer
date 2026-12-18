#!/usr/bin/env node
"use strict";

const fs = require("fs");
const nc = require("./namer_common");

function parseValue(raw) {
  const low = raw.toLowerCase();
  if (low === "true") return true;
  if (low === "false") return false;
  if (low === "null") return null;
  if (/^-?\d+$/.test(raw)) return parseInt(raw, 10);
  if (/^-?\d+\.\d+$/.test(raw)) return parseFloat(raw);
  return raw;
}

function setNested(cfg, keyPath, val) {
  const parts = keyPath.split(".").filter(Boolean);
  if (!parts.length) return;
  let cur = cfg;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (!cur[part] || typeof cur[part] !== "object" || Array.isArray(cur[part])) {
      cur[part] = {};
    }
    cur = cur[part];
  }
  cur[parts[parts.length - 1]] = val;
}

function parseCliArgs(argv) {
  const args = argv.slice(2);
  if (!args.length || args[0] === "-h" || args[0] === "--help") {
    return { cmd: "help", flags: {} };
  }
  const cmd = args[0];
  const flags = { set: [] };
  for (let i = 1; i < args.length; i++) {
    const tok = args[i];
    if (tok === "--set" && i + 1 < args.length) {
      flags.set.push(args[++i]);
    } else if (tok.startsWith("--set=")) {
      flags.set.push(tok.slice(6));
    } else if (tok === "--conversation-id" && i + 1 < args.length) {
      flags.conversationId = args[++i];
    } else if (tok.startsWith("--conversation-id=")) {
      flags.conversationId = tok.slice(18);
    } else if (tok === "--title" && i + 1 < args.length) {
      flags.title = args[++i];
    } else if (tok.startsWith("--title=")) {
      flags.title = tok.slice(8);
    } else if (tok === "--lines" && i + 1 < args.length) {
      flags.lines = parseInt(args[++i], 10) || 40;
    } else if (tok.startsWith("--lines=")) {
      flags.lines = parseInt(tok.slice(8), 10) || 40;
    } else if (tok === "--raw") {
      flags.raw = true;
    } else if (tok === "--dry-run") {
      flags.dryRun = true;
    } else if (tok === "--force") {
      flags.force = true;
    } else if (tok === "--include-archived") {
      flags.includeArchived = true;
    } else if (tok === "--no-archived") {
      flags.includeArchived = false;
    }
  }
  if (flags.includeArchived === undefined) flags.includeArchived = true;
  if (flags.lines === undefined) flags.lines = 40;
  return { cmd, flags };
}

function printHelp() {
  console.log(
    [
      "Usage: node cli_ctl.js <command> [options]",
      "",
      "Commands:",
      "  status                               Show plugin status and configuration summary",
      "  config [--set key=value ...]         Show or update config.json",
      "  logs [--lines N]                     Tail namer.log",
      "  list [--no-archived]                 List conversations with local time prefix",
      "  rename [--conversation-id ID] --title TEXT [--raw] [--dry-run]",
      "  ensure [--conversation-id ID] --title TEXT [--force]",
      "  rename-all [--no-archived] [--force] [--dry-run]",
    ].join("\n")
  );
}

async function cmdStatus() {
  const cfg = nc.loadConfig();
  let lsOk = false;
  let convCount = 0;
  try {
    const convs = await nc.listConversations(20, false, 2500);
    lsOk = true;
    convCount = convs.length;
  } catch (_) {}

  let stateCount = 0;
  if (fs.existsSync(nc.STATE_DIR)) {
    stateCount = fs.readdirSync(nc.STATE_DIR).filter((f) => f.endsWith(".json")).length;
  }

  console.log(
    JSON.stringify(
      {
        enabled: Boolean(cfg.enabled),
        supportDir: nc.SUPPORT_DIR,
        configPath: nc.CONFIG_PATH,
        logPath: nc.LOG_PATH,
        trackedConversations: stateCount,
        languageServerConnected: lsOk,
        sampleRecentConversations: convCount,
        timeFormat: cfg.timeFormat,
        translateProvider: cfg.translateProvider,
        llmProvider: (cfg.llm && cfg.llm.provider) || "none",
      },
      null,
      2
    )
  );
  return 0;
}

function cmdConfig(flags) {
  const cfg = nc.loadConfig();
  if (flags.set && flags.set.length) {
    for (const item of flags.set) {
      const idx = item.indexOf("=");
      if (idx === -1) {
        console.error(`Invalid --set argument (expected key=value): ${item}`);
        return 2;
      }
      const k = item.slice(0, idx).trim();
      const v = item.slice(idx + 1).trim();
      setNested(cfg, k, parseValue(v));
    }
    nc.saveConfig(cfg);
  }
  const redacted = JSON.parse(JSON.stringify(cfg));
  if (redacted.llm && redacted.llm.apiKey) {
    redacted.llm.apiKey = "***";
  }
  console.log(JSON.stringify(redacted, null, 2));
  return 0;
}

function cmdLogs(flags) {
  if (!fs.existsSync(nc.LOG_PATH)) {
    console.log("(no logs yet)");
    return 0;
  }
  const lines = fs.readFileSync(nc.LOG_PATH, "utf8").split(/\r?\n/);
  const trimmed = lines[lines.length - 1] === "" ? lines.slice(0, -1) : lines;
  const slice = trimmed.slice(-Math.max(1, flags.lines || 40));
  if (slice.length) console.log(slice.join("\n"));
  return 0;
}

async function cmdList(flags) {
  const cfg = nc.loadConfig();
  const convs = await nc.listConversations(100, flags.includeArchived, 5000);
  const items = [];
  for (const c of convs) {
    if (nc.isSubagentConversation(c)) continue;
    const annotations = c.annotations && typeof c.annotations === "object" ? c.annotations : {};
    const meta = c.metadata && typeof c.metadata === "object" ? c.metadata : {};
    const cstate = c.state && typeof c.state === "object" ? c.state : {};
    const createTime = String(meta.createTime || "");
    items.push({
      id: c.id,
      createTime,
      timePrefix: nc.formatTimePrefix(createTime, cfg.timeFormat || "[%Y%m%d-%H%M]"),
      title: annotations.title || "",
      summary: cstate.summary || "",
      archived: Boolean(annotations.archived),
    });
  }
  console.log(JSON.stringify(items, null, 2));
  return 0;
}

async function cmdRename(flags) {
  const cfg = nc.loadConfig();
  const convId = String(flags.conversationId || process.env.ANTIGRAVITY_CONVERSATION_ID || "").trim();
  if (!convId) {
    console.error("Error: missing conversationId (pass --conversation-id or run inside conversation)");
    return 1;
  }

  const conv = await nc.getConversation(convId, 4000);
  const annotations = conv.annotations && typeof conv.annotations === "object" ? conv.annotations : {};
  const meta = conv.metadata && typeof conv.metadata === "object" ? conv.metadata : {};
  const cstate = conv.state && typeof conv.state === "object" ? conv.state : {};

  const currentTitle = String(annotations.title || "").trim();
  const createTime = String(meta.createTime || "").trim();

  let finalTitle = "";
  if (flags.title) {
    finalTitle = flags.raw
      ? String(flags.title).trim()
      : nc.buildFormattedTitle(cfg, createTime, nc.stripTimestampPrefix(flags.title));
  } else {
    const summaryText = String(cstate.summary || "").trim();
    const zhBody = await nc.generateChineseBody(cfg, currentTitle, summaryText, summaryText);
    finalTitle = nc.buildFormattedTitle(cfg, createTime, zhBody);
  }

  if (flags.dryRun) {
    console.log(JSON.stringify({ id: convId, oldTitle: currentTitle, newTitle: finalTitle }, null, 2));
    return 0;
  }

  await nc.updateConversationTitle(convId, finalTitle, 4000);
  nc.saveConvState(convId, { status: "done", title: finalTitle, source: "cli_rename", ts: Date.now() / 1000 });
  nc.logMsg(`CLI renamed ${convId}: ${JSON.stringify(currentTitle)} -> ${JSON.stringify(finalTitle)}`);
  console.log(JSON.stringify({ id: convId, oldTitle: currentTitle, newTitle: finalTitle }, null, 2));
  return 0;
}

async function cmdEnsure(flags) {
  const cfg = nc.loadConfig();
  if (!cfg.enabled) {
    console.log(JSON.stringify({ status: "disabled" }));
    return 0;
  }

  const convId = String(flags.conversationId || process.env.ANTIGRAVITY_CONVERSATION_ID || "").trim();
  if (!convId) {
    console.error("Error: missing conversationId");
    return 1;
  }

  return nc.withConversationLock(convId, async () => {
    const state = nc.loadConvState(convId);
    if (!flags.force && state.status === "done") {
      console.log(JSON.stringify({ id: convId, status: "skipped_state", title: state.title || "" }));
      return 0;
    }

    const conv = await nc.getConversation(convId, 4000);
    if (cfg.skipSubagents && nc.isSubagentConversation(conv)) {
      nc.saveConvState(convId, { status: "skipped_subagent", ts: Date.now() / 1000 });
      console.log(JSON.stringify({ id: convId, status: "skipped_subagent" }));
      return 0;
    }

    const annotations = conv.annotations && typeof conv.annotations === "object" ? conv.annotations : {};
    const meta = conv.metadata && typeof conv.metadata === "object" ? conv.metadata : {};
    const cstate = conv.state && typeof conv.state === "object" ? conv.state : {};

    const currentTitle = String(annotations.title || "").trim();
    if (!flags.force && cfg.respectExistingTimestamp && nc.hasTimestampPrefix(currentTitle) && nc.isChineseTitle(currentTitle)) {
      nc.saveConvState(convId, { status: "done", title: currentTitle, source: "existing", ts: Date.now() / 1000 });
      console.log(JSON.stringify({ id: convId, status: "skipped_existing", title: currentTitle }));
      return 0;
    }

    const createTime = String(meta.createTime || "").trim();
    const summaryText = String(cstate.summary || "").trim();
    const maxLen = Number(cfg.maxTitleLength || 24);

    const cand = nc.stripTimestampPrefix(flags.title || "");
    const zhBody =
      cand && nc.isChineseTitle(cand)
        ? nc.cleanZhTitle(cand, maxLen)
        : await nc.generateChineseBody(cfg, cand || currentTitle, summaryText, summaryText);

    const finalTitle = nc.buildFormattedTitle(cfg, createTime, zhBody);
    await nc.updateConversationTitle(convId, finalTitle, 4000);
    nc.saveConvState(convId, { status: "done", title: finalTitle, source: "ensure", ts: Date.now() / 1000 });
    nc.logMsg(`Ensured title ${convId}: ${JSON.stringify(currentTitle)} -> ${JSON.stringify(finalTitle)}`);
    console.log(JSON.stringify({ id: convId, status: "renamed", oldTitle: currentTitle, title: finalTitle }));
    return 0;
  });
}

async function cmdRenameAll(flags) {
  const cfg = nc.loadConfig();
  const convs = await nc.listConversations(100, flags.includeArchived, 5000);
  const results = [];

  for (const c of convs) {
    if (nc.isSubagentConversation(c)) continue;
    const convId = String(c.id || "");
    const annotations = c.annotations && typeof c.annotations === "object" ? c.annotations : {};
    const meta = c.metadata && typeof c.metadata === "object" ? c.metadata : {};
    const cstate = c.state && typeof c.state === "object" ? c.state : {};

    const currentTitle = String(annotations.title || "").trim();
    if (!flags.force && nc.hasTimestampPrefix(currentTitle) && nc.isChineseTitle(currentTitle)) {
      results.push({ id: convId, status: "skipped", title: currentTitle });
      continue;
    }

    const createTime = String(meta.createTime || "");
    const summaryText = String(cstate.summary || "").trim();
    const zhBody = await nc.generateChineseBody(cfg, currentTitle, summaryText, summaryText);
    const finalTitle = nc.buildFormattedTitle(cfg, createTime, zhBody);

    if (!flags.dryRun && finalTitle !== currentTitle) {
      await nc.updateConversationTitle(convId, finalTitle, 4000);
      nc.saveConvState(convId, { status: "done", title: finalTitle, source: "cli_batch", ts: Date.now() / 1000 });
      nc.logMsg(`Batch renamed ${convId}: ${JSON.stringify(currentTitle)} -> ${JSON.stringify(finalTitle)}`);
    }

    results.push({
      id: convId,
      status: flags.dryRun ? "would_rename" : "renamed",
      oldTitle: currentTitle,
      newTitle: finalTitle,
    });
  }

  console.log(JSON.stringify(results, null, 2));
  return 0;
}

async function main() {
  const { cmd, flags } = parseCliArgs(process.argv);
  if (cmd === "help") {
    printHelp();
    return 0;
  }
  if (cmd === "status") return cmdStatus();
  if (cmd === "config") return cmdConfig(flags);
  if (cmd === "logs") return cmdLogs(flags);
  if (cmd === "list") return cmdList(flags);
  if (cmd === "rename") return cmdRename(flags);
  if (cmd === "ensure") return cmdEnsure(flags);
  if (cmd === "rename-all") return cmdRenameAll(flags);

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  return 2;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err && err.stack ? err.stack : String(err));
    process.exit(1);
  });
