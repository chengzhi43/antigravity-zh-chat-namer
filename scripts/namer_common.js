#!/usr/bin/env node
"use strict";

const fs = require("fs");
const http = require("http");
const https = require("https");
const os = require("os");
const path = require("path");
const { URL } = require("url");

function resolveSupportDir() {
  const override = (process.env.ANTIGRAVITY_ZH_NAMER_DATA_DIR || "").trim();
  if (override) return path.resolve(override);

  const home = os.homedir();
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "antigravity-zh-chat-namer");
  }
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    return path.join(localAppData, "antigravity-zh-chat-namer");
  }
  const xdgData = process.env.XDG_DATA_HOME || path.join(home, ".local", "share");
  return path.join(xdgData, "antigravity-zh-chat-namer");
}

const SUPPORT_DIR = resolveSupportDir();
const CONFIG_PATH = path.join(SUPPORT_DIR, "config.json");
const STATE_DIR = path.join(SUPPORT_DIR, "state");
const LOCK_DIR = path.join(SUPPORT_DIR, "locks");
const LOG_PATH = path.join(SUPPORT_DIR, "namer.log");

const DEFAULT_CONFIG = {
  enabled: true,
  timeFormat: "[%Y%m%d-%H%M]",
  titleSeparator: " ",
  maxTitleLength: 24,
  translateProvider: "auto", // auto | google-gtx | extract | llm
  skipSubagents: true,
  respectExistingTimestamp: true,
  llm: {
    provider: "none", // none | auto | gemini | openai
    model: "",
    baseUrl: "",
    apiKeyEnv: "GEMINI_API_KEY",
    apiKey: "",
  },
};

const TIMESTAMP_PREFIX_RE =
  /^\[(?:\d{8}[-_]\d{4}|\d{4}[-_]\d{4}|\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?|\d{8}-\d{2,3})\]\s*/;
const CJK_CHAR_RE = /[\u4e00-\u9fff]/g;
const ASCII_WORD_RE = /[A-Za-z]{2,}/g;
const CHINESE_FILLER_PREFIX_RE =
  /^(?:你好[，,！!。\s]*|请问[，,\s]*|请先|请帮我|麻烦帮我|麻烦你|能否帮我|能不能帮我|可以帮我|我想让你|我想要|我现在需要你|我现在想要|我需要你|帮我|请你|现在|就是|那个|关于)+/;

function setPrivatePermissions(filePath, mode) {
  if (process.platform === "win32") return;
  try {
    fs.chmodSync(filePath, mode);
  } catch (_) {}
}

function ensureDirs() {
  for (const dir of [SUPPORT_DIR, STATE_DIR, LOCK_DIR]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

function safeId(raw) {
  const cleaned = String(raw || "").replace(/[^A-Za-z0-9._-]/g, "_");
  return cleaned.slice(0, 96) || "unknown";
}

function deepMerge(base, override) {
  const out = JSON.parse(JSON.stringify(base));
  if (!override || typeof override !== "object" || Array.isArray(override)) {
    return out;
  }
  for (const [k, v] of Object.entries(override)) {
    if (v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k])) {
      out[k] = deepMerge(out[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function atomicWriteJson(targetPath, data) {
  ensureDirs();
  const tmpPath = `${targetPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  setPrivatePermissions(tmpPath, 0o600);
  fs.renameSync(tmpPath, targetPath);
}

function loadConfig() {
  ensureDirs();
  if (!fs.existsSync(CONFIG_PATH)) {
    saveConfig(DEFAULT_CONFIG);
    return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  }
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      return deepMerge(DEFAULT_CONFIG, raw);
    }
  } catch (_) {}
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
}

function saveConfig(cfg) {
  atomicWriteJson(CONFIG_PATH, cfg);
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function formatLocalTimestamp(dateObj, formatStr) {
  const d = dateObj instanceof Date && !Number.isNaN(dateObj.getTime()) ? dateObj : new Date();
  const fmt = formatStr || "[%Y%m%d-%H%M]";
  return fmt
    .replace(/%Y/g, String(d.getFullYear()))
    .replace(/%m/g, pad2(d.getMonth() + 1))
    .replace(/%d/g, pad2(d.getDate()))
    .replace(/%H/g, pad2(d.getHours()))
    .replace(/%M/g, pad2(d.getMinutes()))
    .replace(/%S/g, pad2(d.getSeconds()));
}

function logMsg(message) {
  try {
    ensureDirs();
    if (fs.existsSync(LOG_PATH) && fs.statSync(LOG_PATH).size > 512 * 1024) {
      const lines = fs.readFileSync(LOG_PATH, "utf8").split(/\r?\n/);
      const tail = lines.slice(-400).join("\n");
      const tmp = `${LOG_PATH}.tmp.${process.pid}`;
      fs.writeFileSync(tmp, tail, "utf8");
      fs.renameSync(tmp, LOG_PATH);
    }
    const ts = formatLocalTimestamp(new Date(), "%Y-%m-%d %H:%M:%S");
    fs.appendFileSync(LOG_PATH, `[${ts}] ${message}\n`, "utf8");
  } catch (_) {}
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withConversationLock(convId, fn) {
  ensureDirs();
  const lockPath = path.join(LOCK_DIR, `${safeId(convId)}.lock`);
  const deadline = Date.now() + 8000;
  let fd = null;

  while (true) {
    try {
      fd = fs.openSync(lockPath, "wx", 0o600);
      break;
    } catch (err) {
      if (err && err.code !== "EEXIST") {
        throw err;
      }
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > 30000) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch (_) {}
      if (Date.now() >= deadline) {
        break;
      }
      await sleepMs(40);
    }
  }

  try {
    return await fn();
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (_) {}
      try {
        fs.unlinkSync(lockPath);
      } catch (_) {}
    }
  }
}

function statePath(convId) {
  return path.join(STATE_DIR, `${safeId(convId)}.json`);
}

function loadConvState(convId) {
  const p = statePath(convId);
  if (!fs.existsSync(p)) return {};
  try {
    const data = JSON.parse(fs.readFileSync(p, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch (_) {
    return {};
  }
}

function saveConvState(convId, data) {
  atomicWriteJson(statePath(convId), data);
}

function requestJson(urlStr, method = "GET", headers = {}, bodyObj = null, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const transport = parsed.protocol === "https:" ? https : http;
    const payload = bodyObj !== null ? Buffer.from(JSON.stringify(bodyObj), "utf8") : null;

    const reqHeaders = { ...headers };
    if (payload) {
      reqHeaders["Content-Length"] = String(payload.length);
    }

    const req = transport.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: reqHeaders,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`HTTP ${res.statusCode}: ${text.slice(0, 200)}`));
            return;
          }
          try {
            resolve(text.trim() ? JSON.parse(text) : {});
          } catch (err) {
            reject(err);
          }
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function callConversationService(method, body, timeoutMs = 4000) {
  const addr = (process.env.ANTIGRAVITY_LS_ADDRESS || "").trim();
  const token = (process.env.ANTIGRAVITY_CSRF_TOKEN || "").trim();
  if (!addr || !token) {
    throw new Error("Missing ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN");
  }
  return requestJson(
    `http://${addr}/product.v1.ConversationService/${method}`,
    "POST",
    {
      "Content-Type": "application/json",
      "Connect-Protocol-Version": "1",
      "x-antigravity-csrf-token": token,
    },
    body,
    timeoutMs
  );
}

async function getConversation(convId, timeoutMs = 3000) {
  return callConversationService("GetConversation", { conversationId: convId }, timeoutMs);
}

async function updateConversationTitle(convId, newTitle, timeoutMs = 4000) {
  return callConversationService(
    "UpdateConversation",
    { conversationId: convId, annotations: { title: newTitle } },
    timeoutMs
  );
}

async function listConversations(pageSize = 100, includeArchived = true, timeoutMs = 5000) {
  const results = [];
  let pageToken = "";
  while (true) {
    const reqBody = {
      pageSize: Math.min(Math.max(pageSize, 1), 100),
      includeArchived: Boolean(includeArchived),
    };
    if (pageToken) reqBody.pageToken = pageToken;
    const resp = await callConversationService("ListConversations", reqBody, timeoutMs);
    if (Array.isArray(resp.conversations)) {
      for (const item of resp.conversations) {
        if (item && typeof item === "object") results.push(item);
      }
    }
    const nextToken = String(resp.nextPageToken || "").trim();
    if (!nextToken) break;
    pageToken = nextToken;
  }
  return results;
}

function parseRfc3339Local(tsStr) {
  const raw = String(tsStr || "").trim();
  if (raw) {
    // Normalize >3 fractional digits so Date.parse handles sub-millisecond RFC3339 reliably
    const normalized = raw.replace(/\.(\d{3})\d+(Z|[+-]\d{2}:\d{2})$/, ".$1$2");
    const d = new Date(normalized);
    if (!Number.isNaN(d.getTime())) {
      return d;
    }
  }
  return new Date();
}

function formatTimePrefix(createTimeStr, timeFormat) {
  const dt = parseRfc3339Local(createTimeStr);
  return formatLocalTimestamp(dt, timeFormat || "[%Y%m%d-%H%M]");
}

function hasTimestampPrefix(title) {
  return TIMESTAMP_PREFIX_RE.test(String(title || "").trim());
}

function stripTimestampPrefix(title) {
  return String(title || "").trim().replace(TIMESTAMP_PREFIX_RE, "").trim();
}

function isSubagentConversation(conv, payload = null) {
  if (payload) {
    const cid = String(payload.conversationId || "").trim();
    const rcid = String(payload.rootConversationId || cid).trim();
    if (cid && rcid && cid !== rcid) return true;
  }
  const meta = conv && typeof conv.metadata === "object" && conv.metadata ? conv.metadata : {};
  if (String(meta.parentConversationId || "").trim()) return true;
  const convId = String((conv && conv.id) || "").trim();
  const rootId = String(meta.rootConversationId || "").trim();
  if (convId && rootId && convId !== rootId) return true;
  return false;
}

function countCjk(text) {
  const m = String(text || "").match(CJK_CHAR_RE);
  return m ? m.length : 0;
}

function isChineseTitle(text) {
  const cleaned = stripTimestampPrefix(text);
  if (!cleaned) return false;
  const cjkCount = countCjk(cleaned);
  if (cjkCount < 2) return false;
  const asciiWords = cleaned.match(ASCII_WORD_RE) || [];
  if (asciiWords.length >= 4 && cjkCount < asciiWords.length * 1.5) {
    return false;
  }
  return true;
}

function cleanZhTitle(text, maxLen = 24) {
  let s = String(text || "").trim();
  s = s.replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, "");
  s = s.replace(/\s+/g, " ").trim();
  s = s.replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "$1");
  s = s.replace(/[。，、.,;；:：!！?？]+$/g, "");
  if (maxLen > 0 && s.length > maxLen) {
    let cut = s.slice(0, maxLen);
    if (/[A-Za-z0-9_-]/.test(s[maxLen] || "") && /[A-Za-z0-9_-]$/.test(cut)) {
      const spaceIdx = cut.lastIndexOf(" ");
      if (spaceIdx >= Math.floor(maxLen / 2)) {
        cut = cut.slice(0, spaceIdx);
      }
    }
    s = cut.replace(/[。，、.,;；:：!！?？\-_ ]+$/g, "");
  }
  return s.trim();
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function preprocessEnglishTitle(title, referenceText) {
  let s = String(title || "")
    .trim()
    .replace(/\bNewChat\b/g, "New Chat")
    .replace(/\bAnti-Gravity\b/gi, "Antigravity")
    .replace(/\bYt-Dlp\b/gi, "yt-dlp");

  const placeholders = {};
  if (referenceText) {
    const tokens = s.match(/\b[A-Za-z][A-Za-z0-9._-]{2,}\b/g) || [];
    const skipWords = new Set(["And", "For", "With", "From", "Into", "The", "This", "That", "New", "Chat"]);
    let idx = 0;
    for (const tok of tokens) {
      if (skipWords.has(tok)) continue;
      const looksLikeTerm =
        tok.includes(".") ||
        tok.includes("-") ||
        /[A-Z]/.test(tok.slice(1)) ||
        tok === tok.toUpperCase() ||
        ["yt-dlp", "ffmpeg", "blender", "remotion", "hyperframe", "obsidian"].includes(tok.toLowerCase());
      const refRe = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(tok)}(?![A-Za-z0-9])`, "i");
      if (looksLikeTerm && refRe.test(referenceText) && !Object.values(placeholders).includes(tok)) {
        const ph = `ZXQTERM${idx}QXZ`;
        placeholders[ph] = tok;
        s = s.replace(new RegExp(`\\b${escapeRegExp(tok)}\\b`), ph);
        idx += 1;
      }
    }
  }
  return { prepared: s, placeholders };
}

async function translateGoogleGtx(text, referenceText = "") {
  const { prepared, placeholders } = preprocessEnglishTitle(text, referenceText);
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=" +
    encodeURIComponent(prepared);
  try {
    const data = await requestJson(url, "GET", { "User-Agent": "Mozilla/5.0" }, null, 4500);
    if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
    let zh = data[0].map((seg) => (Array.isArray(seg) && seg[0] ? String(seg[0]) : "")).join("");
    for (const [ph, orig] of Object.entries(placeholders)) {
      zh = zh.replace(new RegExp(escapeRegExp(ph), "gi"), orig);
    }
    zh = zh.replace(/NewChat/g, "新对话").replace(/新聊天/g, "新对话");
    zh = zh.replace(/([\u4e00-\u9fff])([A-Za-z0-9])/g, "$1 $2");
    zh = zh.replace(/([A-Za-z0-9])([\u4e00-\u9fff])/g, "$1 $2");
    zh = zh.replace(/\s+/g, " ").trim();
    if (countCjk(zh) >= 1) return zh;
  } catch (err) {
    logMsg(`google-gtx translate failed: ${err.message}`);
  }
  return null;
}

async function callLlmTitle(cfg, rawTitle, userText) {
  const llmCfg = cfg && typeof cfg.llm === "object" && cfg.llm ? cfg.llm : {};
  let provider = String(llmCfg.provider || "none").trim().toLowerCase();
  const envName = String(llmCfg.apiKeyEnv || "GEMINI_API_KEY").trim();
  let apiKey = String(llmCfg.apiKey || "").trim();
  if (!apiKey && envName) {
    apiKey = String(process.env[envName] || "").trim();
  }

  if (provider === "none") return null;
  if (provider === "auto") {
    if (String(process.env.GEMINI_API_KEY || "").trim() || (apiKey && !String(llmCfg.baseUrl || "").toLowerCase().includes("openai"))) {
      provider = "gemini";
    } else if (apiKey) {
      provider = "openai";
    } else {
      return null;
    }
  }
  if (!apiKey) return null;

  const snippet = String(userText || "").trim().replace(/\s+/g, " ").slice(0, 500);
  const prompt =
    "请为下面这次对话生成一个简短、自然的中文标题（6到18个汉字左右，不要加时间编号、引号、句号或前缀说明；" +
    "如有必要的英文工具名如 Blender、CLI、API 可保留）。\n" +
    `系统初始标题：${rawTitle || "（无）"}\n` +
    `用户首句内容：${snippet || "（无）"}`;

  try {
    if (provider === "gemini") {
      const model = String(llmCfg.model || "gemini-2.5-flash").trim();
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const data = await requestJson(
        url,
        "POST",
        { "Content-Type": "application/json" },
        {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 64 },
        },
        6000
      );
      const cands = Array.isArray(data.candidates) ? data.candidates : [];
      const parts = (((cands[0] || {}).content || {}).parts) || [];
      const text = parts.map((p) => String((p && p.text) || "")).join("").trim();
      if (text && countCjk(text) >= 2) {
        return text.split(/\r?\n/)[0].trim();
      }
    } else if (provider === "openai") {
      const baseUrl = String(llmCfg.baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
      const model = String(llmCfg.model || "gpt-4o-mini").trim();
      const data = await requestJson(
        `${baseUrl}/chat/completions`,
        "POST",
        {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        {
          model,
          messages: [{ role: "user", content: prompt }],
          temperature: 0.2,
          max_tokens: 64,
        },
        6000
      );
      const choices = Array.isArray(data.choices) ? data.choices : [];
      const text = String((((choices[0] || {}).message || {}).content) || "").trim();
      if (text && countCjk(text) >= 2) {
        return text.split(/\r?\n/)[0].trim();
      }
    }
  } catch (err) {
    logMsg(`llm title generation failed: ${err.message}`);
  }
  return null;
}

function extractChineseTitleFromText(text, maxLen = 24) {
  let s = String(text || "").trim();
  if (!s) return "";
  s = s.replace(/<USER_REQUEST>\s*/g, "");
  s = s.replace(/\s*<\/USER_REQUEST>[\s\S]*/g, "");
  s = s.replace(/```[\s\S]*?```/g, " ");
  s = s.replace(/https?:\/\/\S+/g, " ");
  s = s.replace(/\s+/g, " ").trim();

  const parts = s.split(/[。！？!?\n]+/);
  let best = "";
  for (const part of parts) {
    let p = part.replace(/^[ ，,、；;：:"']+|[ ，,、；;：:"']+$/g, "");
    p = p.replace(CHINESE_FILLER_PREFIX_RE, "").replace(/^[ ，,、；;：:"']+|[ ，,、；;：:"']+$/g, "");
    if (countCjk(p) >= 2) {
      best = p;
      break;
    }
  }
  if (!best) {
    best = s.replace(CHINESE_FILLER_PREFIX_RE, "").replace(/^[ ，,、；;：:"']+|[ ，,、；;：:"']+$/g, "");
  }
  return cleanZhTitle(best, maxLen);
}

async function generateChineseBody(cfg, rawTitle, userText, summaryText = "") {
  const maxLen = Number(cfg.maxTitleLength || 24);
  const provider = String(cfg.translateProvider || "auto").trim().toLowerCase();
  const cleanRaw = stripTimestampPrefix(rawTitle);
  const refText = [userText, summaryText].filter(Boolean).join("\n");

  if (provider === "auto" || provider === "llm") {
    const llmTitle = await callLlmTitle(cfg, cleanRaw, refText);
    if (llmTitle) return cleanZhTitle(llmTitle, maxLen);
  }

  if (cleanRaw && isChineseTitle(cleanRaw)) {
    return cleanZhTitle(cleanRaw, maxLen);
  }

  if (cleanRaw && (provider === "auto" || provider === "google-gtx")) {
    const zhTrans = await translateGoogleGtx(cleanRaw, refText);
    if (zhTrans && isChineseTitle(zhTrans)) {
      return cleanZhTitle(zhTrans, maxLen);
    }
  }

  for (const candidate of [userText, summaryText]) {
    const extracted = extractChineseTitleFromText(candidate, maxLen);
    if (extracted && countCjk(extracted) >= 2) {
      return extracted;
    }
  }

  if (cleanRaw) return cleanZhTitle(cleanRaw, maxLen);
  return "新对话";
}

function buildFormattedTitle(cfg, createTime, zhBody) {
  const prefix = formatTimePrefix(createTime, String(cfg.timeFormat || "[%Y%m%d-%H%M]"));
  const sep = cfg.titleSeparator !== undefined && cfg.titleSeparator !== null ? String(cfg.titleSeparator) : " ";
  const body = String(zhBody || "").trim() || "新对话";
  return `${prefix}${sep}${body}`;
}

module.exports = {
  SUPPORT_DIR,
  CONFIG_PATH,
  STATE_DIR,
  LOCK_DIR,
  LOG_PATH,
  DEFAULT_CONFIG,
  ensureDirs,
  loadConfig,
  saveConfig,
  logMsg,
  withConversationLock,
  loadConvState,
  saveConvState,
  getConversation,
  updateConversationTitle,
  listConversations,
  formatTimePrefix,
  hasTimestampPrefix,
  stripTimestampPrefix,
  isSubagentConversation,
  isChineseTitle,
  cleanZhTitle,
  generateChineseBody,
  buildFormattedTitle,
};
