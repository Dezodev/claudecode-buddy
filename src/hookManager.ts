import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

interface ClaudeHookEntry {
  type: string;
  command: string;
}

interface ClaudeHookMatcher {
  matcher: string;
  hooks: ClaudeHookEntry[];
}

interface ClaudeSettings {
  hooks?: Record<string, ClaudeHookMatcher[]>;
  [key: string]: unknown;
}

const HOOK_EVENTS = [
  'Stop',
  'PermissionRequest',
  'Notification',
  'SessionEnd',
  'PostToolUse',
] as const;
const HOOK_MARKER = '# claudecodeBuddy';

export class HookManager {
  private readonly claudeDir: string;
  private readonly settingsFile: string;
  private readonly hookScriptSrc: string;
  private readonly hookScriptDst: string;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.claudeDir = path.join(os.homedir(), '.claude');
    this.settingsFile = path.join(this.claudeDir, 'settings.json');
    this.hookScriptSrc = path.join(context.extensionPath, 'hooks', 'buddy-hook.js');
    this.hookScriptDst = path.join(this.claudeDir, 'buddy', 'buddy-hook.js');
  }

  async install(): Promise<void> {
    await this.copyHookScript();
    await this.updateClaudeSettings(true);
    vscode.window.showInformationMessage(
      'Claude Code Buddy: Hooks installed successfully. Restart Claude Code to apply.'
    );
  }

  async remove(): Promise<void> {
    await this.updateClaudeSettings(false);
    vscode.window.showInformationMessage(
      'Claude Code Buddy: Hooks removed. Restart Claude Code to apply.'
    );
  }

  isInstalled(): boolean {
    const settings = this.readSettings();
    if (!settings.hooks) {
      return false;
    }
    for (const event of HOOK_EVENTS) {
      const matchers = settings.hooks[event];
      if (!matchers?.some((m) => m.hooks.some((h) => h.command.includes('buddy-hook')))) {
        return false;
      }
    }
    return true;
  }

  private async copyHookScript(): Promise<void> {
    const buddyDir = path.join(this.claudeDir, 'buddy');
    fs.mkdirSync(buddyDir, { recursive: true });
    fs.copyFileSync(this.hookScriptSrc, this.hookScriptDst);
    fs.chmodSync(this.hookScriptDst, 0o755);
  }

  private async updateClaudeSettings(install: boolean): Promise<void> {
    const settings = this.readSettings();

    if (!settings.hooks) {
      settings.hooks = {};
    }

    // First pass — strip buddy hooks from ALL events (handles renames / removals
    // between versions). Then add current events if installing.
    for (const event of Object.keys(settings.hooks)) {
      const entries = settings.hooks[event] || [];
      settings.hooks[event] = entries.filter(
        (m) => !m.hooks.some((h) => h.command.includes('buddy-hook'))
      );
      if (settings.hooks[event].length === 0) {
        delete settings.hooks[event];
      }
    }

    for (const event of HOOK_EVENTS) {
      if (!settings.hooks[event]) {
        settings.hooks[event] = [];
      }

      if (install) {
        settings.hooks[event].push({
          matcher: '',
          hooks: [
            {
              type: 'command',
              command: `node "${this.hookScriptDst}" ${HOOK_MARKER}`,
            },
          ],
        });
      }

      // Clean up empty event arrays
      if (settings.hooks[event].length === 0) {
        delete settings.hooks[event];
      }
    }

    // Clean up empty hooks object
    if (Object.keys(settings.hooks).length === 0) {
      delete settings.hooks;
    }

    this.writeSettings(settings);
  }

  private readSettings(): ClaudeSettings {
    try {
      const content = fs.readFileSync(this.settingsFile, 'utf8');
      return JSON.parse(content) as ClaudeSettings;
    } catch {
      return {};
    }
  }

  private writeSettings(settings: ClaudeSettings): void {
    fs.mkdirSync(this.claudeDir, { recursive: true });
    fs.writeFileSync(this.settingsFile, JSON.stringify(settings, null, 2) + '\n', 'utf8');
  }
}
