import * as vscode from 'vscode';
import { execFile } from 'child_process';
import { BuddyStatus } from './types.js';

export class NotificationManager {
  private lastNotifiedSessionId = '';

  notify(status: BuddyStatus): void {
    const enabled = vscode.workspace
      .getConfiguration('claudecodeBuddy')
      .get<boolean>('enableNotifications', true);

    if (!enabled) {
      return;
    }

    const event = status.event;
    const isFocused = vscode.window.state.focused;

    // PermissionRequest — urgent: Claude is blocked waiting for user approval.
    // Always notify (system + VS Code) regardless of focus.
    if (event === 'PermissionRequest') {
      this.send('Claude Code — Permission needed', status.message, 'warning');
      return;
    }

    // Notification — explicit notification from Claude Code. Always show.
    if (event === 'Notification') {
      this.send('Claude Code', status.message, 'info');
      return;
    }

    // Stop — fires after every assistant response. Too noisy to always toast.
    // Only send system notification (notification center), and skip the in-app
    // toast when VS Code is focused (user is already looking at it).
    if (event === 'Stop') {
      if (isFocused) {
        return; // user is actively watching — don't interrupt
      }
      this.send('Claude Code', 'Claude is waiting for your next message.', 'info');
      return;
    }

    // SessionEnd — session over (cleared / exited / task truly done).
    if (event === 'SessionEnd') {
      if (status.sessionId && status.sessionId === this.lastNotifiedSessionId) {
        return;
      }
      this.lastNotifiedSessionId = status.sessionId;
      this.send('Claude Code', status.message || 'Session ended.', 'info');
      return;
    }
  }

  test(): void {
    this.send('Claude Code Buddy', 'Notifications are working correctly.', 'info');
  }

  private send(title: string, body: string, level: 'info' | 'warning' | 'error'): void {
    // Always fire system notification so it lands in the notification center
    // regardless of whether VS Code is in focus.
    this.sendSystemNotification(title, body);

    // Also show an in-app VS Code toast for immediate visibility.
    const fullMessage = `${title}: ${body}`;
    if (level === 'warning') {
      void vscode.window.showWarningMessage(fullMessage);
    } else if (level === 'error') {
      void vscode.window.showErrorMessage(fullMessage);
    } else {
      void vscode.window.showInformationMessage(fullMessage);
    }
  }

  private sendSystemNotification(title: string, body: string): void {
    switch (process.platform) {
      case 'darwin':
        this.sendMacOS(title, body);
        break;
      case 'linux':
        this.sendLinux(title, body);
        break;
      case 'win32':
        this.sendWindows(title, body);
        break;
    }
  }

  private sendMacOS(title: string, body: string): void {
    const sound = vscode.workspace
      .getConfiguration('claudecodeBuddy')
      .get<boolean>('notificationSound', false);

    // Build AppleScript. Embed strings directly — execFile passes the arg
    // without shell interpretation, so no quoting/escaping needed for the shell.
    // We still need to escape double-quotes and backslashes for AppleScript itself.
    const escape = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const soundClause = sound ? ` sound name "Ping"` : '';
    const script = `display notification "${escape(body)}" with title "${escape(title)}"${soundClause}`;

    // execFile avoids the shell entirely — no risk of injection or escaping issues
    execFile('osascript', ['-e', script], (err) => {
      if (err) {
        console.error('[claudecodeBuddy] macOS notification failed:', err.message);
      }
    });
  }

  private sendLinux(title: string, body: string): void {
    execFile('notify-send', ['--app-name=Claude Code Buddy', title, body], (err) => {
      if (err) {
        console.error('[claudecodeBuddy] Linux notification failed:', err.message);
      }
    });
  }

  private sendWindows(title: string, body: string): void {
    // PowerShell balloon tip via .NET Windows Forms
    const safeTitle = title.replace(/'/g, "''");
    const safeBody = body.replace(/'/g, "''");
    const ps = [
      `Add-Type -AssemblyName System.Windows.Forms`,
      `$n = New-Object System.Windows.Forms.NotifyIcon`,
      `$n.Icon = [System.Drawing.SystemIcons]::Information`,
      `$n.Visible = $true`,
      `$n.ShowBalloonTip(5000,'${safeTitle}','${safeBody}',[System.Windows.Forms.ToolTipIcon]::Info)`,
    ].join(';');

    execFile('powershell', ['-NoProfile', '-Command', ps], (err) => {
      if (err) {
        console.error('[claudecodeBuddy] Windows notification failed:', err.message);
      }
    });
  }
}
