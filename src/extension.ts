import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { StatusBarManager } from './statusBar.js';
import { HookManager } from './hookManager.js';
import { NotificationManager } from './notifier.js';
import { BuddyStatus } from './types.js';

const STATUS_FILE = path.join(os.homedir(), '.claude', 'buddy', 'status.json');
const POLL_INTERVAL_MS = 1000;

export function activate(context: vscode.ExtensionContext): void {
  const statusBar = new StatusBarManager(context);
  const hookManager = new HookManager(context);
  const notifier = new NotificationManager();

  // Mark when the extension activated — we ignore any status.json events older
  // than this to avoid firing stale notifications from previous sessions on startup.
  const activatedAt = Date.now();

  // File watcher for status updates from Claude Code hooks
  const watcher = startStatusWatcher(statusBar, notifier, activatedAt);
  context.subscriptions.push({ dispose: () => watcher.stop() });

  // Commands
  context.subscriptions.push(
    vscode.commands.registerCommand('claudecodeBuddy.installHooks', async () => {
      const confirm = await vscode.window.showInformationMessage(
        'This will add hooks to your ~/.claude/settings.json to enable status tracking. Continue?',
        'Install',
        'Cancel'
      );
      if (confirm === 'Install') {
        await hookManager.install();
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('claudecodeBuddy.removeHooks', async () => {
      await hookManager.remove();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('claudecodeBuddy.showStatus', () => {
      const status = statusBar.getCurrentStatus();
      if (!status) {
        vscode.window.showInformationMessage('Claude Code Buddy: No active session detected.');
        return;
      }
      const total = status.usage.inputTokens + status.usage.outputTokens;
      const lines = [
        `Model: ${status.model}`,
        `Status: ${status.sessionStatus}`,
        total > 0 ? `Tokens used: ${(total / 1000).toFixed(1)}k` : null,
        status.message ? `Last message: ${status.message}` : null,
      ]
        .filter(Boolean)
        .join('\n');

      vscode.window.showInformationMessage(`Claude Code Buddy\n\n${lines}`);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('claudecodeBuddy.testNotification', () => {
      notifier.test();
    })
  );

  // Prompt to install hooks on first activation if not already installed
  if (!hookManager.isInstalled()) {
    void promptHookInstall(hookManager);
  }
}

function startStatusWatcher(
  statusBar: StatusBarManager,
  notifier: NotificationManager,
  activatedAt: number
): { stop: () => void } {
  let lastModified = 0;
  let intervalId: ReturnType<typeof setInterval> | null = null;
  let fsWatcher: fs.FSWatcher | null = null;

  function readAndApply(): void {
    try {
      const stat = fs.statSync(STATUS_FILE);
      if (stat.mtimeMs <= lastModified) {
        return;
      }
      lastModified = stat.mtimeMs;

      const raw = fs.readFileSync(STATUS_FILE, 'utf8');
      const status = JSON.parse(raw) as BuddyStatus;

      statusBar.update(status);

      // Skip notification for any event written before we activated — prevents
      // firing "Done" at startup when a previous session left a stale status.json.
      if (status.timestamp > activatedAt) {
        notifier.notify(status);
      }
    } catch {
      // File doesn't exist yet or is being written — ignore
    }
  }

  function startWatching(): void {
    const buddyDir = path.dirname(STATUS_FILE);

    try {
      // Try fs.watch first (event-driven, efficient)
      fsWatcher = fs.watch(buddyDir, { persistent: false }, (_event, filename) => {
        if (filename === path.basename(STATUS_FILE)) {
          readAndApply();
        }
      });
    } catch {
      // Fall back to polling if fs.watch isn't available (e.g., network drives)
      intervalId = setInterval(readAndApply, POLL_INTERVAL_MS);
    }

    // Also poll as a safety net even when using fs.watch
    intervalId = setInterval(readAndApply, POLL_INTERVAL_MS * 5);
  }

  // Watch for the buddy dir to be created (hooks not yet installed)
  const buddyDir = path.dirname(STATUS_FILE);
  if (fs.existsSync(buddyDir)) {
    startWatching();
    readAndApply(); // Read immediately on startup to restore last-known status in bar
  } else {
    // Poll until the directory exists (user installs hooks later)
    const waitInterval = setInterval(() => {
      if (fs.existsSync(buddyDir)) {
        clearInterval(waitInterval);
        startWatching();
      }
    }, 5000);
  }

  return {
    stop(): void {
      if (intervalId) {
        clearInterval(intervalId);
      }
      if (fsWatcher) {
        fsWatcher.close();
      }
    },
  };
}

async function promptHookInstall(hookManager: HookManager): Promise<void> {
  // Small delay so the extension doesn't immediately nag on startup
  await new Promise((r) => setTimeout(r, 3000));

  const action = await vscode.window.showInformationMessage(
    'Claude Code Buddy: Install hooks into Claude Code to enable status bar and notifications?',
    'Install Hooks',
    'Later',
    'Never'
  );

  if (action === 'Install Hooks') {
    await hookManager.install();
  } else if (action === 'Never') {
    await vscode.workspace
      .getConfiguration('claudecodeBuddy')
      .update('autoInstallHooks', false, vscode.ConfigurationTarget.Global);
  }
}

export function deactivate(): void {
  // Cleanup is handled via context.subscriptions
}
