import type { LocationGroup, PendingAlert, PlannedMessage, Recipient, ScopeEntry } from './types';

/** Alerts at or above this priority are sent (1 = highest, 2 = low stock). */
export const MAX_NOTIFY_PRIORITY = 2;

/** Groups alerts by location, highest priority and fewest days left first. */
export function groupByLocation(alerts: PendingAlert[]): LocationGroup[] {
  const groups = new Map<number, LocationGroup>();
  for (const a of alerts) {
    if (a.priority > MAX_NOTIFY_PRIORITY) continue;
    let g = groups.get(a.locationId);
    if (!g) {
      g = { locationId: a.locationId, locationName: a.locationName, region: a.region, locationType: a.locationType, alerts: [] };
      groups.set(a.locationId, g);
    }
    g.alerts.push(a);
  }
  const byUrgency = (x: PendingAlert, y: PendingAlert) =>
    x.priority - y.priority || (x.daysLeft ?? -1) - (y.daysLeft ?? -1) || x.alertId - y.alertId;
  for (const g of groups.values()) g.alerts.sort(byUrgency);
  return [...groups.values()].sort((a, b) => a.locationName.localeCompare(b.locationName));
}

function toRecipient(e: ScopeEntry): Recipient {
  return { userId: e.userId.toLowerCase(), displayName: e.displayName, email: e.email, role: e.role };
}

/**
 * Recipients for one location:
 *  - STORE_MANAGER with STORE scope for that location
 *  - REGIONAL_MANAGER with REGION scope for the location's region (STORE locations only, as in the API scope rules)
 */
export function locationRecipients(group: LocationGroup, directory: ScopeEntry[]): Recipient[] {
  const out = new Map<string, Recipient>();
  for (const e of directory) {
    const isStoreManager = e.role === 'STORE_MANAGER' && e.scopeType === 'STORE' && Number(e.scopeValue) === group.locationId;
    const isRegionalManager =
      e.role === 'REGIONAL_MANAGER' && e.scopeType === 'REGION' && group.locationType === 'STORE' && e.scopeValue === group.region;
    if ((isStoreManager || isRegionalManager) && e.email) out.set(e.userId.toLowerCase(), toRecipient(e));
  }
  return [...out.values()];
}

export function planners(directory: ScopeEntry[]): Recipient[] {
  const out = new Map<string, Recipient>();
  for (const e of directory) if (e.role === 'SUPPLY_CHAIN_PLANNER' && e.email) out.set(e.userId.toLowerCase(), toRecipient(e));
  return [...out.values()];
}

/**
 * Builds the messages for one run:
 *  - one message per store/regional manager covering all of their locations with new alerts
 *  - one priority-1 digest per supply chain planner
 *  - locations nobody is responsible for (e.g. online) fall back to the planner digest, whatever the priority
 */
export function planMessages(alerts: PendingAlert[], directory: ScopeEntry[]): { messages: PlannedMessage[]; unrouted: number[] } {
  const groups = groupByLocation(alerts);
  const perRecipient = new Map<string, PlannedMessage>();
  const orphanGroups: LocationGroup[] = [];

  for (const g of groups) {
    const recipients = locationRecipients(g, directory);
    if (!recipients.length) orphanGroups.push(g);
    for (const r of recipients) {
      let m = perRecipient.get(r.userId);
      if (!m) {
        m = { kind: 'LOCATION', recipient: r, groups: [], alertIds: [] };
        perRecipient.set(r.userId, m);
      }
      m.groups.push(g);
      m.alertIds.push(...g.alerts.map((a) => a.alertId));
    }
  }

  const digestGroups: LocationGroup[] = groups
    .map((g) => {
      const orphan = orphanGroups.includes(g);
      return { ...g, alerts: orphan ? g.alerts : g.alerts.filter((a) => a.priority === 1) };
    })
    .filter((g) => g.alerts.length > 0);

  const messages = [...perRecipient.values()];
  const plannerList = planners(directory);
  if (digestGroups.length) {
    for (const p of plannerList) {
      messages.push({ kind: 'PLANNER_DIGEST', recipient: p, groups: digestGroups, alertIds: digestGroups.flatMap((g) => g.alerts.map((a) => a.alertId)) });
    }
  }

  const routed = new Set(messages.flatMap((m) => m.alertIds));
  const unrouted = groups.flatMap((g) => g.alerts.map((a) => a.alertId)).filter((id) => !routed.has(id));
  return { messages, unrouted };
}

export const ISSUE_LABELS: Record<string, string> = {
  OUT_OF_STOCK: 'Out of stock',
  STOCK_OUT_RISK: 'Stock-out risk',
  LOW: 'Low',
  OVERSTOCK: 'Overstock',
};

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

/** Renders a message as plain text and accessible HTML (text labels, not colour alone). */
export function renderEmail(m: PlannedMessage, portalUrl: string): RenderedEmail {
  const total = m.alertIds.length;
  const plural = total === 1 ? 'alert' : 'alerts';
  const where = m.groups.length === 1 ? m.groups[0].locationName : `${m.groups.length} locations`;
  const subject =
    m.kind === 'PLANNER_DIGEST'
      ? `RetailView: ${total} priority stock ${plural} across ${where}`
      : `RetailView: ${total} new stock ${plural} for ${where}`;
  const base = portalUrl.replace(/\/$/, '');

  const textLines = [`Hello ${m.recipient.displayName},`, '', `${total} new stock ${plural} need your review.`, ''];
  const htmlParts = [
    `<p>Hello ${escapeHtml(m.recipient.displayName)},</p>`,
    `<p>${total} new stock ${plural} need your review. RetailView suggests actions; people decide.</p>`,
  ];

  for (const g of m.groups) {
    const link = g.locationType === 'DC' ? `${base}/stock` : `${base}/stock?storeId=${g.locationId}`;
    textLines.push(`${g.locationName} (${g.region})`);
    htmlParts.push(`<h3 style="margin:16px 0 4px">${escapeHtml(g.locationName)} <small>(${escapeHtml(g.region)})</small></h3>`);
    htmlParts.push(
      '<table role="table" cellpadding="6" cellspacing="0" style="border-collapse:collapse;font-family:Segoe UI,Arial,sans-serif;font-size:13px">',
      '<thead><tr style="background:#f3f3f3;text-align:left"><th scope="col">Product</th><th scope="col">Issue</th><th scope="col">On hand</th><th scope="col">Days left</th><th scope="col">Suggested action</th></tr></thead><tbody>',
    );
    for (const a of g.alerts) {
      const issue = ISSUE_LABELS[a.issue] ?? a.issue;
      const days = a.daysLeft === null ? '-' : a.daysLeft.toFixed(1);
      const product = a.productName ? `${a.productName} (${a.productId})` : a.productId;
      textLines.push(`  - [${issue}] ${product}: on hand ${a.onHand}, days left ${days}. Suggested: ${a.suggestedAction}`);
      htmlParts.push(
        `<tr style="border-top:1px solid #ddd"><td>${escapeHtml(product)}</td><td><strong>${escapeHtml(issue)}</strong></td>` +
          `<td>${a.onHand}</td><td>${days}</td><td>${escapeHtml(a.suggestedAction)}</td></tr>`,
      );
    }
    htmlParts.push('</tbody></table>', `<p><a href="${escapeHtml(link)}">Review ${escapeHtml(g.locationName)} alerts in RetailView</a></p>`);
    textLines.push(`  Review: ${link}`, '');
  }

  textLines.push('This message was sent by RetailView. Suggested actions are not orders: review and decide in the portal.');
  htmlParts.push('<p style="color:#555;font-size:12px">Suggested actions are not orders: review and decide in the portal.</p>');
  return { subject, text: textLines.join('\n'), html: htmlParts.join('\n') };
}
