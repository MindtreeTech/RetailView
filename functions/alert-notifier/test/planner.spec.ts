import { escapeHtml, groupByLocation, locationRecipients, planMessages, renderEmail } from '../src/lib/planner';
import { runNotifier } from '../src/lib/run';
import type { PendingAlert, ScopeEntry } from '../src/lib/types';

const alert = (alertId: number, locationId: number, priority: number, extra: Partial<PendingAlert> = {}): PendingAlert => ({
  alertId,
  productId: `P${String(alertId).padStart(6, '0')}`,
  productName: `Product ${alertId}`,
  locationId,
  locationName: locationId === 900 ? 'Online' : `Store ${locationId}`,
  region: locationId === 900 ? 'NATIONAL' : locationId === 120 ? 'VIC' : 'NSW',
  locationType: locationId === 900 ? 'ONLINE' : 'STORE',
  issue: priority === 1 ? 'STOCK_OUT_RISK' : 'LOW',
  priority,
  onHand: 4,
  daysLeft: priority === 1 ? 0.8 : 3.5,
  suggestedAction: 'Transfer 40 from Sydney DC',
  ...extra,
});

const entry = (userId: string, role: string, scopeType: string, scopeValue: string): ScopeEntry => ({
  userId,
  displayName: userId.split('@')[0],
  email: userId,
  role,
  scopeType,
  scopeValue,
});

const directory: ScopeEntry[] = [
  entry('sm.101@retailview.local', 'STORE_MANAGER', 'STORE', '101'),
  entry('rm.nsw@retailview.local', 'REGIONAL_MANAGER', 'REGION', 'NSW'),
  entry('rm.vic@retailview.local', 'REGIONAL_MANAGER', 'REGION', 'VIC'),
  entry('planner@retailview.local', 'SUPPLY_CHAIN_PLANNER', 'ALL', '*'),
];

describe('groupByLocation', () => {
  it('groups by location, drops priority 3 and orders by urgency', () => {
    const groups = groupByLocation([alert(3, 101, 2), alert(1, 101, 1, { daysLeft: 1.5 }), alert(2, 101, 1, { daysLeft: 0.2 }), alert(4, 102, 3)]);
    expect(groups).toHaveLength(1);
    expect(groups[0].alerts.map((a) => a.alertId)).toEqual([2, 1, 3]);
  });
});

describe('locationRecipients', () => {
  it('sends store alerts to the store manager and the regional manager', () => {
    const [g] = groupByLocation([alert(1, 101, 1)]);
    expect(locationRecipients(g, directory).map((r) => r.userId).sort()).toEqual(['rm.nsw@retailview.local', 'sm.101@retailview.local']);
  });

  it('sends other NSW stores to the NSW regional manager only', () => {
    const [g] = groupByLocation([alert(1, 102, 2)]);
    expect(locationRecipients(g, directory).map((r) => r.userId)).toEqual(['rm.nsw@retailview.local']);
  });

  it('does not route online alerts to regional managers', () => {
    const [g] = groupByLocation([alert(1, 900, 1)]);
    expect(locationRecipients(g, directory)).toEqual([]);
  });
});

describe('planMessages', () => {
  it('builds one message per manager and a priority-1 digest for planners', () => {
    const { messages, unrouted } = planMessages([alert(1, 101, 1), alert(2, 101, 2), alert(3, 120, 2), alert(4, 120, 1)], directory);
    const byUser = Object.fromEntries(messages.map((m) => [`${m.recipient.userId}:${m.kind}`, m.alertIds.sort()]));
    expect(byUser).toEqual({
      'sm.101@retailview.local:LOCATION': [1, 2],
      'rm.nsw@retailview.local:LOCATION': [1, 2],
      'rm.vic@retailview.local:LOCATION': [3, 4],
      'planner@retailview.local:PLANNER_DIGEST': [1, 4],
    });
    expect(unrouted).toEqual([]);
  });

  it('routes locations without managers to the planner digest at any priority', () => {
    const { messages } = planMessages([alert(9, 900, 2)], directory);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toEqual(expect.objectContaining({ kind: 'PLANNER_DIGEST', alertIds: [9] }));
  });

  it('reports alerts nobody can receive', () => {
    const { messages, unrouted } = planMessages([alert(9, 900, 2)], directory.filter((d) => d.role !== 'SUPPLY_CHAIN_PLANNER'));
    expect(messages).toEqual([]);
    expect(unrouted).toEqual([9]);
  });
});

describe('renderEmail', () => {
  it('escapes HTML and links to the store in the portal', () => {
    const { messages } = planMessages([alert(1, 101, 1, { productName: '<script>x</script>' })], [directory[0]]);
    const email = renderEmail(messages[0], 'http://localhost:4200/');
    expect(email.subject).toBe('RetailView: 1 new stock alert for Store 101');
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.html).toContain('http://localhost:4200/stock?storeId=101');
    expect(email.text).toContain('[Stock-out risk]');
  });

  it('escapes all special characters', () => {
    expect(escapeHtml(`a&b<c>"d'`)).toBe('a&amp;b&lt;c&gt;&quot;d&#39;');
  });
});

describe('runNotifier', () => {
  const silent = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

  it('marks alerts notified after delivery, and leaves failed-only alerts pending', async () => {
    const sent: string[] = [];
    const markNotified = jest.fn(async (ids: number[]) => ids.length);
    const summary = await runNotifier({
      loadPendingAlerts: async () => [alert(1, 101, 2), alert(2, 120, 2)],
      loadDirectory: async () => directory,
      markNotified,
      sender: {
        send: async (to) => {
          if (to.userId === 'rm.vic@retailview.local') throw new Error('SMTP down');
          sent.push(to.userId);
        },
      },
      portalUrl: 'http://localhost:4200',
      sendRetries: 2,
      retryDelayMs: 1,
      log: silent,
    });
    expect(sent.sort()).toEqual(['rm.nsw@retailview.local', 'sm.101@retailview.local']);
    expect(markNotified).toHaveBeenCalledWith([1]); // alert 2 only went to the failed recipient
    expect(summary).toEqual({ alerts: 2, messages: 3, sent: 2, failed: 1, marked: 1, unrouted: 0 });
  });

  it('retries a failing send before succeeding', async () => {
    let calls = 0;
    const summary = await runNotifier({
      loadPendingAlerts: async () => [alert(1, 101, 2)],
      loadDirectory: async () => [directory[0]],
      markNotified: async (ids) => ids.length,
      sender: {
        send: async () => {
          calls += 1;
          if (calls < 3) throw new Error('temporary');
        },
      },
      portalUrl: 'http://localhost:4200',
      sendRetries: 3,
      retryDelayMs: 1,
      log: silent,
    });
    expect(calls).toBe(3);
    expect(summary.sent).toBe(1);
  });

  it('does nothing when there are no alerts', async () => {
    const loadDirectory = jest.fn();
    const summary = await runNotifier({
      loadPendingAlerts: async () => [],
      loadDirectory,
      markNotified: jest.fn(),
      sender: { send: jest.fn() },
      portalUrl: 'x',
      sendRetries: 1,
      log: silent,
    });
    expect(summary.messages).toBe(0);
    expect(loadDirectory).not.toHaveBeenCalled();
  });
});
