#!/usr/bin/env node
/**
 * Claude Code hook handler for claudecode-buddy VS Code extension.
 *
 * Handles these Claude Code hook events (received as JSON on stdin):
 *   - Stop                → Claude finished responding, waiting for user input
 *   - PermissionRequest   → Claude is asking to use a tool, needs approval
 *   - Notification        → Claude Code sent a user notification
 *   - PostToolUse         → a tool just ran (for live token/status tracking)
 *   - SessionEnd          → session is over (task completed / cleared / etc)
 *
 * The hook input includes `transcript_path` — a path to the JSONL file with
 * the full conversation. We read it to extract the resolved model name and
 * cumulative token usage.
 *
 * Output is written to ~/.claude/buddy/status.json for the VS Code extension
 * to pick up via a file watcher.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const CLAUDE_DIR = path.join(os.homedir(), '.claude');
const BUDDY_DIR = path.join(CLAUDE_DIR, 'buddy');
const STATUS_FILE = path.join(BUDDY_DIR, 'status.json');
const SETTINGS_FILE = path.join(CLAUDE_DIR, 'settings.json');

/**
 * Read the conversation transcript JSONL file and extract model + cumulative
 * token usage from the most recent assistant message.
 * @param {string | undefined} transcriptPath
 */
function readTranscript(transcriptPath) {
  const result = { model: null, usage: null };
  if (!transcriptPath || typeof transcriptPath !== 'string') return result;

  try {
    const content = fs.readFileSync(transcriptPath, 'utf8');
    const lines = content.split('\n');

    // Iterate from the end — most recent messages are most authoritative
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line) continue;
      try {
        const entry = JSON.parse(line);
        const msg = entry.message;
        if (!msg || typeof msg !== 'object') continue;

        if (!result.model && msg.model && typeof msg.model === 'string') {
          result.model = msg.model;
        }
        if (!result.usage && msg.usage && typeof msg.usage === 'object') {
          result.usage = msg.usage;
        }
        if (result.model && result.usage) break;
      } catch {
        // skip malformed lines
      }
    }
  } catch {
    // transcript unreadable
  }

  return result;
}

/** @param {Record<string, any>} hookData */
function resolveModel(hookData) {
  // 1. Transcript JSONL — most authoritative for the current session
  const fromTranscript = readTranscript(hookData.transcript_path);
  if (fromTranscript.model) return fromTranscript.model;

  // 2. Settings file — may contain shortform ("haiku") or full name
  try {
    const settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    if (settings.model && settings.model !== 'default') {
      return String(settings.model);
    }
  } catch {
    // ignore
  }

  // 3. Environment variable
  if (process.env.ANTHROPIC_MODEL) {
    return process.env.ANTHROPIC_MODEL;
  }

  // 4. Stats cache — most-used model today/recently (rough fallback)
  try {
    const stats = JSON.parse(fs.readFileSync(path.join(CLAUDE_DIR, 'stats-cache.json'), 'utf8'));
    const daily = stats.dailyModelTokens;
    if (Array.isArray(daily) && daily.length > 0) {
      const latest = daily[daily.length - 1];
      const models = Object.keys(latest.tokensByModel || {});
      if (models.length > 0) {
        return models.reduce((a, b) =>
          (latest.tokensByModel[a] || 0) >= (latest.tokensByModel[b] || 0) ? a : b
        );
      }
    }
  } catch {
    // ignore
  }

  return 'unknown';
}

/** @param {Record<string, any>} hookData */
function resolveSessionStatus(hookData) {
  switch (hookData.hook_event_name) {
    case 'Stop':
    case 'PermissionRequest':
    case 'Notification':
      return 'waiting';
    case 'SessionEnd':
      return 'completed';
    case 'PostToolUse':
    case 'PreToolUse':
    case 'SessionStart':
      return 'running';
    default:
      return 'running';
  }
}

/** @param {Record<string, any>} hookData */
function buildMessage(hookData) {
  const event = hookData.hook_event_name;

  if (event === 'PermissionRequest') {
    const tool = hookData.tool_name || 'a tool';
    const input = hookData.tool_input || {};
    let target = '';
    if (input.file_path) {
      target = ` — ${path.basename(String(input.file_path))}`;
    } else if (input.command) {
      const cmd = String(input.command).slice(0, 60);
      target = `: ${cmd}${String(input.command).length > 60 ? '…' : ''}`;
    } else if (input.url) {
      target = `: ${String(input.url).slice(0, 60)}`;
    }
    return `Permission requested for ${tool}${target}`;
  }

  if (event === 'Notification') {
    const msg = hookData.message || hookData.title || '';
    return String(msg) || 'Claude Code sent a notification';
  }

  if (event === 'Stop') {
    return 'Claude finished — waiting for your next message';
  }

  if (event === 'SessionEnd') {
    const reason = hookData.reason || 'done';
    return `Session ended (${reason})`;
  }

  return '';
}

function main() {
  let inputData = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    inputData += chunk;
  });

  process.stdin.on('end', () => {
    let hookData = {};
    try {
      hookData = JSON.parse(inputData);
    } catch {
      process.exit(0);
    }

    // Avoid loops: when Stop hook is re-running because something modified
    // the conversation, don't re-notify.
    if (hookData.hook_event_name === 'Stop' && hookData.stop_hook_active === true) {
      process.exit(0);
    }

    const model = resolveModel(hookData);
    const { usage: rawUsage } = readTranscript(hookData.transcript_path);

    const usage = {
      inputTokens: Number(rawUsage?.input_tokens) || 0,
      outputTokens: Number(rawUsage?.output_tokens) || 0,
      cacheCreationTokens: Number(rawUsage?.cache_creation_input_tokens) || 0,
      cacheReadTokens: Number(rawUsage?.cache_read_input_tokens) || 0,
    };

    // Context-window tokens = input (including cached) + output
    // Cached reads are counted in the API context, so include them
    if (rawUsage) {
      usage.inputTokens =
        (Number(rawUsage.input_tokens) || 0) +
        (Number(rawUsage.cache_creation_input_tokens) || 0) +
        (Number(rawUsage.cache_read_input_tokens) || 0);
    }

    const status = {
      model,
      event: hookData.hook_event_name || 'unknown',
      sessionStatus: resolveSessionStatus(hookData),
      message: buildMessage(hookData),
      usage,
      stopReason: String(hookData.reason || ''),
      timestamp: Date.now(),
      sessionId: String(hookData.session_id || ''),
    };

    try {
      fs.mkdirSync(BUDDY_DIR, { recursive: true });
      fs.writeFileSync(STATUS_FILE, JSON.stringify(status, null, 2), 'utf8');
    } catch {
      // fail silently — never block Claude Code
    }

    process.exit(0);
  });

  process.stdin.on('error', () => process.exit(0));
  setTimeout(() => process.exit(0), 5000);
}

main();
