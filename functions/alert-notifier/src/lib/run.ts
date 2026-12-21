import type { MailSender } from './mailer';
import { sendWithRetry } from './mailer';
import { planMessages, renderEmail } from './planner';
import type { PendingAlert, ScopeEntry } from './types';

export interface RunLogger {
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
}

export interface RunDeps {
  loadPendingAlerts(): Promise<PendingAlert[]>;
  loadDirectory(): Promise<ScopeEntry[]>;
  markNotified(alertIds: number[]): Promise<number>;
  sender: MailSender;
  portalUrl: string;
  sendRetries: number;
  retryDelayMs?: number;
  log: RunLogger;
}

export interface RunSummary {
  alerts: number;
  messages: number;
  sent: number;
  failed: number;
  marked: number;
  unrouted: number;
}

/**
 * One notifier run:
 *  1. load OPEN alerts with priority <= 2 that were never notified
 *  2. plan per-recipient messages (store managers, regional managers, planner digest)
 *  3. send each message with retries
 *  4. mark an alert notified once at least one message containing it was delivered;
 *     alerts with no deliverable recipient stay pending and are retried on the next run
 */
export async function runNotifier(deps: RunDeps): Promise<RunSummary> {
  const alerts = await deps.loadPendingAlerts();
  if (!alerts.length) {
    deps.log.info('no new alerts to notify');
    return { alerts: 0, messages: 0, sent: 0, failed: 0, marked: 0, unrouted: 0 };
  }
  const directory = await deps.loadDirectory();
  const { messages, unrouted } = planMessages(alerts, directory);
  if (unrouted.length) {
    deps.log.warn('alerts have no recipient (no store manager, regional manager or planner configured)', { count: unrouted.length, alertIds: unrouted.slice(0, 20) });
  }

  const delivered = new Set<number>();
  let sent = 0;
  let failed = 0;
  for (const m of messages) {
    const email = renderEmail(m, deps.portalUrl);
    try {
      await sendWithRetry(deps.sender, m.recipient, email, deps.sendRetries, deps.retryDelayMs);
      sent += 1;
      m.alertIds.forEach((id) => delivered.add(id));
      deps.log.info('notification sent', { to: m.recipient.userId, kind: m.kind, alerts: m.alertIds.length });
    } catch (err) {
      failed += 1;
      deps.log.error('notification failed after retries', { to: m.recipient.userId, kind: m.kind, error: (err as Error).message });
    }
  }

  const marked = delivered.size ? await deps.markNotified([...delivered]) : 0;
  const summary = { alerts: alerts.length, messages: messages.length, sent, failed, marked, unrouted: unrouted.length };
  deps.log.info('notifier run complete', { ...summary });
  return summary;
}
