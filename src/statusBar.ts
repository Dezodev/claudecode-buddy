import * as vscode from 'vscode';
import { BuddyStatus, SessionStatus, getContextLimit, getModelShortName } from './types.js';

const STATUS_ICONS: Record<SessionStatus, string> = {
  idle: '$(hubot)',
  running: '$(sync~spin)',
  waiting: '$(comment-discussion)',
  completed: '$(check)',
  error: '$(warning)',
};

const STATUS_TOOLTIPS: Record<SessionStatus, string> = {
  idle: 'Claude Code — idle',
  running: 'Claude Code — processing…',
  waiting: 'Claude Code — waiting for your input',
  completed: 'Claude Code — task completed',
  error: 'Claude Code — error occurred',
};

export class StatusBarManager implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private currentStatus: BuddyStatus | null = null;

  constructor(private readonly context: vscode.ExtensionContext) {
    const priority = vscode.workspace
      .getConfiguration('claudecodeBuddy')
      .get<number>('statusBarPriority', 10);

    this.item = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Left,
      priority
    );
    this.item.command = 'claudecodeBuddy.showStatus';
    context.subscriptions.push(this.item);
    this.showIdle();
  }

  showIdle(): void {
    const enabled = vscode.workspace
      .getConfiguration('claudecodeBuddy')
      .get<boolean>('enableStatusBar', true);

    if (!enabled) {
      this.item.hide();
      return;
    }

    this.item.text = '$(hubot) Claude Code';
    this.item.tooltip = STATUS_TOOLTIPS.idle;
    this.item.backgroundColor = undefined;
    this.item.show();
  }

  update(status: BuddyStatus): void {
    const enabled = vscode.workspace
      .getConfiguration('claudecodeBuddy')
      .get<boolean>('enableStatusBar', true);

    if (!enabled) {
      this.item.hide();
      return;
    }

    this.currentStatus = status;
    const icon = STATUS_ICONS[status.sessionStatus];
    const modelName = getModelShortName(status.model);
    const usagePart = this.buildUsagePart(status);

    this.item.text = `${icon} ${modelName}${usagePart}`;
    this.item.tooltip = this.buildTooltip(status);
    this.item.backgroundColor =
      status.sessionStatus === 'waiting'
        ? new vscode.ThemeColor('statusBarItem.warningBackground')
        : undefined;

    this.item.show();
  }

  getCurrentStatus(): BuddyStatus | null {
    return this.currentStatus;
  }

  private buildUsagePart(status: BuddyStatus): string {
    const total = status.usage.inputTokens + status.usage.outputTokens;
    if (total === 0) {
      return '';
    }

    const limit = getContextLimit(status.model);
    const percent = Math.round((total / limit) * 100);
    const remaining = Math.max(0, limit - total);
    const remainingK = Math.round(remaining / 1000);

    return `  ${percent}% (${remainingK}k left)`;
  }

  private buildTooltip(status: BuddyStatus): string {
    const lines: string[] = [STATUS_TOOLTIPS[status.sessionStatus]];

    if (status.model && status.model !== 'unknown') {
      lines.push(`Model: ${status.model}`);
    }

    const total = status.usage.inputTokens + status.usage.outputTokens;
    if (total > 0) {
      const limit = getContextLimit(status.model);
      const percent = Math.round((total / limit) * 100);
      lines.push(
        `Context: ${(total / 1000).toFixed(1)}k / ${limit / 1000}k tokens (${percent}%)`
      );
      if (status.usage.cacheReadTokens > 0) {
        lines.push(`Cache hits: ${(status.usage.cacheReadTokens / 1000).toFixed(1)}k tokens`);
      }
    }

    if (status.message) {
      lines.push(`\n${status.message}`);
    }

    return lines.join('\n');
  }

  dispose(): void {
    this.item.dispose();
  }
}
