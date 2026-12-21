// Contract-shaped mock of the RetailView API (docs/CONTRACT.md §9) for UI development without the full stack.
// Usage: npm run mock-api   (listens on http://localhost:3000; `npm start` proxies /api to it)
// Synthetic data only. Tokens are opaque strings: this mock does no real authentication.
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 3000);

const ALL_MODULES = ['sales', 'stores', 'stock', 'customers', 'suppliers', 'admin'];
const ROLE_MODULES = {
  EXECUTIVE: ['sales', 'stores', 'stock', 'customers', 'suppliers'],
  REGIONAL_MANAGER: ['sales', 'stores', 'stock'],
  STORE_MANAGER: ['sales', 'stores', 'stock'],
  MERCHANDISER: ['sales', 'stock', 'suppliers'],
  MARKETING_ANALYST: ['customers'],
  SUPPLY_CHAIN_PLANNER: ['sales', 'stock', 'suppliers'],
  ADMIN: ALL_MODULES,
};
const USERS = [
  ['exec@retailview.local', 'Erin Executive', 'EXECUTIVE', 'ALL', '*'],
  ['rm.nsw@retailview.local', 'Riley Regional (NSW)', 'REGIONAL_MANAGER', 'REGION', 'NSW'],
  ['rm.vic@retailview.local', 'Val Regional (VIC)', 'REGIONAL_MANAGER', 'REGION', 'VIC'],
  ['sm.101@retailview.local', 'Sam Store Manager 101', 'STORE_MANAGER', 'STORE', '101'],
  ['merch@retailview.local', 'Morgan Merchandiser', 'MERCHANDISER', 'ALL', '*'],
  ['marketing@retailview.local', 'Max Marketing', 'MARKETING_ANALYST', 'ALL', '*'],
  ['planner@retailview.local', 'Pat Planner', 'SUPPLY_CHAIN_PLANNER', 'ALL', '*'],
  ['admin@retailview.local', 'Alex Admin', 'ADMIN', 'ALL', '*'],
].map(([userId, displayName, role, type, value]) => ({ userId, displayName, role, scopes: [{ type, value }] }));

const STORES = [
  [101, 'Bondi Junction', 'NSW', 'SUPERSTORE', 'STORE'],
  [102, 'Chadstone', 'VIC', 'SUPERSTORE', 'STORE'],
  [103, 'Chermside', 'QLD', 'STANDARD', 'STORE'],
  [104, 'Carindale', 'QLD', 'STANDARD', 'STORE'],
  [105, 'Morley', 'WA', 'COMPACT', 'STORE'],
  [106, 'Marion', 'SA', 'STANDARD', 'STORE'],
  [107, 'Parramatta', 'NSW', 'STANDARD', 'STORE'],
  [900, 'Online', 'NATIONAL', 'ONLINE', 'ONLINE'],
].map(([storeId, storeName, region, format, locationType]) => ({ storeId, storeName, region, format, locationType }));

const sessions = new Map(); // token -> user
const exportRequests = [];
let alerts = [
  ['Air fryer 5L', 'Kitchen', 106, 4, 0.8, null, null, 'STOCK_OUT_RISK', 1, 'TRANSFER', 'Transfer 40 from Adelaide DC'],
  ['Linen sheet set', 'Home', 105, 11, 1.6, 30, '2026-12-14', 'STOCK_OUT_RISK', 1, 'EXPEDITE_PO', 'Expedite PO PO088213'],
  ['Camping stove', 'Outdoor', 900, 38, 2.1, 60, '2026-12-20', 'LOW', 2, 'REALLOCATE', 'Reallocate from Melbourne DC'],
  ['Running shoe 42', 'Sports', 102, 3, 2.5, 24, '2026-12-11', 'LOW', 2, 'NO_ACTION', 'No action; delivery due 11 Dec'],
  ['Winter jacket M', 'Apparel', 101, 146, 91, null, null, 'OVERSTOCK', 3, 'REVIEW_MARKDOWN', 'Review markdown'],
].map(([productName, category, locationId, onHand, daysLeft, incomingQty, incomingDate, issue, priority, actionType, suggestedAction], i) => ({
  alertId: i + 1,
  productId: `P${String(100 + i).padStart(6, '0')}`,
  productName,
  category,
  locationId,
  locationName: STORES.find((s) => s.storeId === locationId).storeName,
  onHand,
  daysLeft,
  incomingQty,
  incomingDate,
  issue,
  priority,
  actionType,
  suggestedAction,
  status: 'OPEN',
  statusReason: null,
  lowConfidence: i === 2,
  createdAt: new Date(Date.now() - i * 3600_000).toISOString(),
  decidedBy: null,
  decidedAt: null,
}));

const SUPPLIERS = [
  ['SUP001', 'Northwind Goods', 'Home', 0.982, 0.964, 12, 0.008, 'PREFERRED'],
  ['SUP002', 'Contoso Apparel', 'Apparel', 0.968, 0.941, 21, 0.014, 'GOOD'],
  ['SUP003', 'Fabrikam Electronics', 'Electronics', 0.934, 0.892, 18, 0.021, 'WATCH'],
  ['SUP004', 'Adventure Outdoor', 'Outdoor', 0.907, 0.845, 26, 0.019, 'REVIEW'],
  ['SUP005', 'Tailspin Beauty', 'Beauty', 0.971, 0.936, 9, 0.006, 'GOOD'],
].map(([supplierId, supplierName, category, fillRate, onTimeRate, avgLeadTimeDays, qualityReturnRate, status], i) => ({
  supplierId, supplierName, category, fillRate, onTimeRate, avgLeadTimeDays, qualityReturnRate, openPos: 20 + i * 7, latePos: i * 3, status,
}));

const iso = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000);

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
function error(res, status, message) {
  json(res, status, { statusCode: status, error: status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : 'Error', message, traceId: 'mock' });
}
async function body(req) {
  let data = '';
  for await (const chunk of req) data += chunk;
  return data ? JSON.parse(data) : {};
}
function me(user) {
  return { userId: user.userId, displayName: user.displayName, email: user.userId, role: user.role, scopes: user.scopes, modules: ROLE_MODULES[user.role] };
}
function storesFor(user) {
  const s = user.scopes[0];
  if (s.type === 'ALL') return STORES;
  if (s.type === 'REGION') return STORES.filter((x) => x.region === s.value);
  return STORES.filter((x) => String(x.storeId) === s.value);
}
function need(res, user, module) {
  if (!ROLE_MODULES[user.role].includes(module)) {
    error(res, 403, 'Your role does not include this module.');
    return false;
  }
  return true;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;
  const q = url.searchParams;

  if (p === '/api/health' || p === '/api/health/ready') return json(res, 200, { status: 'ok' });
  if (p === '/api/v1/auth/config') return json(res, 200, { mode: 'dev' });
  if (p === '/api/v1/auth/dev-users') {
    return json(res, 200, {
      items: USERS.map((u) => ({
        userId: u.userId,
        displayName: u.displayName,
        role: u.role,
        scopeLabel: u.scopes[0].type === 'ALL' ? 'All locations' : `${u.scopes[0].type === 'REGION' ? 'Region' : 'Store'} ${u.scopes[0].value}`,
      })),
    });
  }
  if (p === '/api/v1/auth/dev-login' && req.method === 'POST') {
    const { userId } = await body(req);
    const user = USERS.find((u) => u.userId === userId);
    if (!user) return error(res, 400, 'Unknown persona');
    const token = `mock-${Math.random().toString(36).slice(2)}`;
    sessions.set(token, user);
    return json(res, 200, { accessToken: token, expiresIn: 28800, user: me(user) });
  }

  const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
  const user = sessions.get(token);
  if (!user) return error(res, 401, 'Sign in required');

  const days = Number(q.get('days') ?? 7);
  const now = new Date().toISOString();

  switch (true) {
    case p === '/api/v1/me':
      return json(res, 200, me(user));
    case p === '/api/v1/freshness':
      return json(res, 200, {
        sources: [
          { source: 'POS_SALES', lastEventAt: now, delayMinutes: 1, isDelayed: false },
          { source: 'STOCK', lastEventAt: now, delayMinutes: 3, isDelayed: false },
          { source: 'ERP', lastEventAt: new Date(Date.now() - 50 * 60_000).toISOString(), delayMinutes: 50, isDelayed: false },
        ],
        delayedLocations: [{ locationId: 105, locationName: 'Morley', source: 'POS_SALES', delayMinutes: 22 }],
      });
    case p === '/api/v1/stores':
      return json(res, 200, { items: storesFor(user) });
    case p === '/api/v1/sales/kpis':
      if (!need(res, user, 'sales')) return;
      return json(res, 200, {
        from: iso(daysAgo(days - 1)), to: iso(new Date()), netSales: 4_820_000 * (days / 7), netSalesLy: 4_620_000 * (days / 7),
        netSalesVsLyPct: 0.043, onlineShare: 0.27, onlineShareChangePts: 0.02, avgBasket: 68.4, avgBasketVsLyPct: 0.012,
        grossMargin: 0.386, grossMarginTarget: 0.38, lastUpdated: now,
      });
    case p === '/api/v1/sales/daily':
      if (!need(res, user, 'sales')) return;
      return json(res, 200, {
        points: Array.from({ length: days }, (_, i) => {
          const base = 600_000 + 150_000 * Math.sin(i / 2);
          return { date: iso(daysAgo(days - 1 - i)), netSales: Math.round(base * 1.04), netSalesLy: Math.round(base) };
        }),
      });
    case p === '/api/v1/sales/categories':
      if (!need(res, user, 'sales')) return;
      return json(res, 200, {
        items: [
          ['Home', 1_280_000, 0.071, 0.41], ['Apparel', 1_110_000, 0.038, 0.46], ['Electronics', 960_000, 0.012, 0.22],
          ['Outdoor', 840_000, 0.064, 0.39], ['Beauty', 630_000, -0.015, 0.48],
        ].map(([category, netSales, growthPct, grossMargin]) => ({ category, netSales, growthPct, grossMargin })),
      });
    case p === '/api/v1/stores/comparison':
      if (!need(res, user, 'stores')) return;
      return json(res, 200, {
        items: storesFor(user)
          .filter((s) => !q.get('region') || s.region === q.get('region'))
          .map((s, i) => {
            const vsLyPct = [0.082, 0.051, 0.034, 0.01, -0.026, -0.043, 0.02, 0.115][i % 8];
            const availability = [0.97, 0.96, 0.94, 0.92, 0.87, 0.83, 0.95, 0.95][i % 8];
            const status = vsLyPct >= 0.05 && availability >= 0.95 ? 'LEADING' : vsLyPct < 0 || availability < 0.9 ? 'ATTENTION' : 'ON_TRACK';
            return { ...s, netSales: 400_000 - i * 30_000 + (s.locationType === 'ONLINE' ? 1_000_000 : 0), vsLyPct, conversion: s.locationType === 'ONLINE' ? 0.034 : 0.24 - i * 0.01, avgBasket: 74 - i * 2, availability, status };
          }),
      });
    case p === '/api/v1/stock/kpis':
      if (!need(res, user, 'stock')) return;
      return json(res, 200, { availability: 0.942, availabilityTarget: 0.96, outOfStock: 312, atRisk7d: 846, overstockValue: 1_900_000, lowConfidenceCount: 14, lastUpdated: now });
    case p === '/api/v1/stock/alerts': {
      if (!need(res, user, 'stock')) return;
      const status = q.get('status') ?? 'OPEN';
      const visible = new Set(storesFor(user).map((s) => s.storeId));
      const items = alerts.filter((a) => visible.has(a.locationId) && a.status === status && (!q.get('issue') || a.issue === q.get('issue')));
      return json(res, 200, { items, page: Number(q.get('page') ?? 1), pageSize: Number(q.get('pageSize') ?? 50), total: items.length });
    }
    case /^\/api\/v1\/stock\/alerts\/\d+\/decision$/.test(p) && req.method === 'POST': {
      const id = Number(p.split('/')[5]);
      const { decision, reason } = await body(req);
      const a = alerts.find((x) => x.alertId === id);
      if (!a) return error(res, 404, 'Alert not found');
      if (decision === 'DISMISS' && !reason) return error(res, 400, 'A reason is required to dismiss an alert.');
      a.status = { ACCEPT: 'ACCEPTED', DISMISS: 'DISMISSED', DONE: 'DONE' }[decision];
      a.statusReason = reason ?? null;
      a.decidedBy = user.userId;
      a.decidedAt = now;
      return json(res, 200, a);
    }
    case p === '/api/v1/customers/kpis':
      if (!need(res, user, 'customers')) return;
      return json(res, 200, { activeCustomers: 1_420_000, repeatRate: 0.46, repeatRateChangePts: 0.03, marketingConsentRate: 0.71, minGroupSize: 100, asOfDate: iso(new Date()) });
    case p === '/api/v1/customers/segments':
      if (!need(res, user, 'customers')) return;
      return json(res, 200, {
        items: [
          ['Loyal families', 212_000, 0.31, 890, 14, 'GROWING'], ['Style seekers', 186_000, 0.19, 620, 9, 'GROWING'],
          ['Value shoppers', 398_000, 0.22, 340, 6, 'STABLE'], ['Occasional gifters', 341_000, 0.14, 250, 2, 'STABLE'],
          ['At risk', 283_000, 0.14, 300, 2, 'FALLING'],
        ].map(([segment, customers, salesShare, avgAnnualSpend, visitsPerYear, trend]) => ({ segment, customers, salesShare, avgAnnualSpend, visitsPerYear, trend })),
        suppressedGroups: 0,
        note: 'Reports use groups of at least 100 customers.',
      });
    case p === '/api/v1/suppliers/kpis':
      if (!need(res, user, 'suppliers')) return;
      return json(res, 200, { fillRate: 0.951, fillRateTarget: 0.97, onTimeRate: 0.914, onTimeTarget: 0.95, openPos: 1284, latePos: 86, activeSuppliers: 218, suppliersOnReview: 12 });
    case p === '/api/v1/suppliers':
      if (!need(res, user, 'suppliers')) return;
      return json(res, 200, { items: SUPPLIERS.filter((s) => !q.get('category') || s.category === q.get('category')) });
    case /^\/api\/v1\/suppliers\/[^/]+$/.test(p): {
      if (!need(res, user, 'suppliers')) return;
      const s = SUPPLIERS.find((x) => x.supplierId === decodeURIComponent(p.split('/')[4]));
      if (!s) return error(res, 404, 'Supplier not found');
      return json(res, 200, {
        supplier: s,
        purchaseOrders: Array.from({ length: 8 }, (_, i) => ({
          poNumber: `PO0${88200 + i}`, poLine: 1, productId: `P00010${i}`, productName: `Item ${i + 1}`, locationId: 950, locationName: 'Sydney DC',
          orderedQty: 100, receivedQty: i < 3 ? 100 : 0, orderDate: iso(daysAgo(30 - i)), dueDate: iso(daysAgo(5 - i)),
          receivedDate: i < 3 ? iso(daysAgo(6 - i)) : null, status: i < 3 ? 'RECEIVED' : 'OPEN', isLate: i >= 3 && i < 5,
        })),
        trend: Array.from({ length: 6 }, (_, i) => ({ month: iso(daysAgo((5 - i) * 30)).slice(0, 7), fillRate: s.fillRate - 0.01 + i * 0.003, onTimeRate: s.onTimeRate - 0.02 + i * 0.004 })),
      });
    }
    case p === '/api/v1/exports/requests' && req.method === 'POST': {
      const { dataset, reason } = await body(req);
      const r = { requestId: exportRequests.length + 1, userId: user.userId, dataset, reason, status: 'PENDING', decidedBy: null, createdAt: now, decidedAt: null };
      exportRequests.push(r);
      return json(res, 201, r);
    }
    case p === '/api/v1/exports/requests':
      return json(res, 200, { items: user.role === 'ADMIN' ? exportRequests : exportRequests.filter((r) => r.userId === user.userId) });
    case /^\/api\/v1\/exports\/requests\/\d+\/(approve|reject)$/.test(p): {
      if (user.role !== 'ADMIN') return error(res, 403, 'Admins only');
      const r = exportRequests.find((x) => x.requestId === Number(p.split('/')[5]));
      if (!r) return error(res, 404, 'Request not found');
      if (r.userId === user.userId) return error(res, 403, 'You cannot decide your own export request.');
      r.status = p.endsWith('approve') ? 'APPROVED' : 'REJECTED';
      r.decidedBy = user.userId;
      r.decidedAt = now;
      return json(res, 200, r);
    }
    case p.startsWith('/api/v1/exports/'): {
      // Store format filter is `storeFormat` (`format` is the file format). Approved requests are single-use.
      if (p.endsWith('/customer-segments')) {
        const r = exportRequests.find((x) => x.requestId === Number(q.get('requestId')) && x.userId === user.userId);
        if (!r || r.status !== 'APPROVED') return error(res, 403, 'An approved export request is required.');
        r.status = 'USED';
      }
      res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="${p.split('/')[4]}.csv"` });
      return res.end('column\nmock\n');
    }
    case p === '/api/v1/admin/users':
      if (!need(res, user, 'admin')) return;
      return json(res, 200, { items: USERS });
    case p === '/api/v1/admin/dq':
      if (!need(res, user, 'admin')) return;
      return json(res, 200, {
        items: [
          { checkName: 'sales_vs_pos_eod', entity: 'location:105', status: 'FAIL', failedCount: 1, details: 'Variance 3.2% vs POS end of day', checkedAt: now },
          { checkName: 'valid_product', entity: 'sales_line', status: 'WARN', failedCount: 12, details: '12 lines mapped to Unknown product', checkedAt: now },
          { checkName: 'freshness', entity: 'POS_SALES', status: 'PASS', failedCount: 0, details: null, checkedAt: now },
        ],
      });
    case p === '/api/v1/powerbi/embed':
      return json(res, 200, { enabled: false, message: 'Power BI embedding is not configured locally.' });
    default:
      return error(res, 404, `No mock for ${req.method} ${p}`);
  }
});

server.listen(PORT, () => console.log(`RetailView mock API on http://localhost:${PORT}`));
