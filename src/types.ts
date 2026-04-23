export type ClaudeEventType =
  | 'Notification'
  | 'Stop'
  | 'PermissionRequest'
  | 'SessionStart'
  | 'SessionEnd'
  | 'PreToolUse'
  | 'PostToolUse'
  | 'unknown';

export type SessionStatus = 'idle' | 'running' | 'waiting' | 'completed' | 'error';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
}

export interface BuddyStatus {
  model: string;
  event: ClaudeEventType;
  sessionStatus: SessionStatus;
  message: string;
  usage: TokenUsage;
  stopReason: string;
  timestamp: number;
  sessionId: string;
}

export const CONTEXT_LIMITS: Record<string, number> = {
  'claude-opus-4-7': 200000,
  'claude-opus-4-5': 200000,
  'claude-sonnet-4-6': 200000,
  'claude-sonnet-4-5': 200000,
  'claude-haiku-4-5': 200000,
};

export const DEFAULT_CONTEXT_LIMIT = 200000;

export function getContextLimit(model: string): number {
  for (const [key, limit] of Object.entries(CONTEXT_LIMITS)) {
    if (model.includes(key) || model === key) {
      return limit;
    }
  }
  return DEFAULT_CONTEXT_LIMIT;
}

export function getModelShortName(model: string): string {
  if (!model || model === 'unknown' || model === 'default') {
    return 'Claude';
  }
  const lower = model.toLowerCase();
  if (lower.includes('opus')) {
    const match = lower.match(/opus-(\d+[-.]?\d*)/);
    return match ? `Opus ${match[1]}` : 'Opus';
  }
  if (lower.includes('sonnet')) {
    const match = lower.match(/sonnet-(\d+[-.]?\d*)/);
    return match ? `Sonnet ${match[1]}` : 'Sonnet';
  }
  if (lower.includes('haiku')) {
    const match = lower.match(/haiku-(\d+[-.]?\d*)/);
    return match ? `Haiku ${match[1]}` : 'Haiku';
  }
  return model;
}

export const BUDDY_DIR_NAME = 'buddy';
export const STATUS_FILE_NAME = 'status.json';
