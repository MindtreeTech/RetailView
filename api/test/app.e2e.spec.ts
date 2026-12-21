import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { DatabaseService } from '../src/database/database.service';
import { FakeDatabase } from './fake-database';

describe('RetailView API (e2e, fake database)', () => {
  let app: INestApplication;
  let db: FakeDatabase;
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    process.env.AUTH_MODE = 'dev';
    process.env.JWT_DEV_SECRET = 'e2e-secret';
    delete process.env.REDIS_URL; // cache disabled: every call reaches the fake DB
    db = new FakeDatabase();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue(db)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app, { swagger: false });
    await app.init();

    for (const userId of ['exec@retailview.local', 'rm.nsw@retailview.local', 'sm.101@retailview.local', 'marketing@retailview.local']) {
      const res = await request(app.getHttpServer()).post('/api/v1/auth/dev-login').send({ userId }).expect(200);
      tokens[userId.split('@')[0]] = res.body.accessToken;
    }
  });

  afterAll(async () => {
    await app.close();
  });

  const get = (path: string, who: string) => request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${tokens[who]}`);

  it('serves health without auth', async () => {
    await request(app.getHttpServer()).get('/api/health').expect(200, { status: 'ok' });
  });

  it('lists dev personas with scope labels', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/auth/dev-users').expect(200);
    expect(res.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ userId: 'rm.nsw@retailview.local', scopeLabel: 'Region NSW' })]));
  });

  it('rejects unknown users at dev login', async () => {
    const res = await request(app.getHttpServer()).post('/api/v1/auth/dev-login').send({ userId: 'nobody@retailview.local' }).expect(401);
    expect(res.body).toEqual(expect.objectContaining({ statusCode: 401, error: 'Unauthorized', traceId: expect.any(String) }));
  });

  it('returns the caller with modules from their role', async () => {
    const res = await get('/api/v1/me', 'sm.101').expect(200);
    expect(res.body).toEqual(
      expect.objectContaining({ userId: 'sm.101@retailview.local', role: 'STORE_MANAGER', modules: ['sales', 'stores', 'stock'], scopes: [{ type: 'STORE', value: '101' }] }),
    );
  });

  it('requires a bearer token', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/sales/kpis').expect(401);
    expect(res.body.message).toBe('Missing bearer token');
  });

  it('computes sales KPIs per the measure definitions', async () => {
    const res = await get('/api/v1/sales/kpis?days=7', 'exec').expect(200);
    expect(res.body).toEqual(
      expect.objectContaining({
        netSales: 4820000,
        netSalesVsLyPct: 0.0431,
        onlineShare: 0.27,
        onlineShareChangePts: 0.02,
        avgBasket: 68.4,
        grossMargin: 0.3859,
        grossMarginTarget: 0.38,
        lastUpdated: '2026-12-09T03:00:00.000Z',
      }),
    );
  });

  it('applies the region scope as a bound parameter for regional managers', async () => {
    db.captured.length = 0;
    await get('/api/v1/sales/kpis', 'rm.nsw').expect(200);
    const q = db.queriesMatching('AS cur_online')[0];
    expect(q.text).toContain("sl.location_type = 'STORE' AND sl.region IN (");
    expect(Object.values(q.params)).toContain('NSW');
  });

  it('forbids a store manager from asking for another store', async () => {
    const res = await get('/api/v1/sales/kpis?storeId=102', 'sm.101').expect(403);
    expect(res.body.message).toContain('outside your access scope');
  });

  it('validates query parameters with the contract error shape', async () => {
    const res = await get('/api/v1/sales/kpis?days=0', 'exec').expect(400);
    expect(res.body).toEqual({ statusCode: 400, error: 'Bad Request', message: expect.stringContaining('days'), traceId: expect.any(String) });
  });

  it('builds store comparison with status rules', async () => {
    const res = await get('/api/v1/stores/comparison', 'rm.nsw').expect(200);
    expect(res.body.items).toEqual([
      expect.objectContaining({ storeId: 101, vsLyPct: 0.0822, availability: 0.97, conversion: 0.24, avgBasket: 74.01, status: 'LEADING' }),
      expect.objectContaining({ storeId: 102, vsLyPct: -0.0261, availability: 0.87, status: 'ATTENTION' }),
    ]);
  });

  it('blocks customer data for store managers', async () => {
    await get('/api/v1/customers/segments', 'sm.101').expect(403);
  });

  it('suppresses customer groups under 100 and audits the view', async () => {
    db.captured.length = 0;
    const res = await get('/api/v1/customers/segments', 'marketing').expect(200);
    expect(res.body.items.map((s: { segment: string }) => s.segment)).toEqual(['Value shoppers', 'Loyal families']);
    expect(res.body.suppressedGroups).toBe(1);
    expect(db.queriesMatching('INSERT INTO audit.event_log')).toHaveLength(1);
  });

  it('requires a reason to dismiss an alert, then records the decision', async () => {
    db.alertStatus = 'OPEN';
    const bad = await request(app.getHttpServer())
      .post('/api/v1/stock/alerts/7/decision')
      .set('Authorization', `Bearer ${tokens['sm.101']}`)
      .send({ decision: 'DISMISS' })
      .expect(400);
    expect(bad.body.message).toContain('reason');

    db.captured.length = 0;
    const ok = await request(app.getHttpServer())
      .post('/api/v1/stock/alerts/7/decision')
      .set('Authorization', `Bearer ${tokens['sm.101']}`)
      .send({ decision: 'DISMISS', reason: 'Stock found in back room' })
      .expect(200);
    expect(ok.body).toEqual(expect.objectContaining({ alertId: 7, status: 'DISMISSED' }));
    expect(db.queriesMatching('UPDATE ops.stock_alert')).toHaveLength(1);
    expect(db.queriesMatching('INSERT INTO audit.event_log')).toHaveLength(1);
    // never touches purchase orders
    expect(db.captured.some((q) => /purchase_order/i.test(q.text) && /INSERT|UPDATE/i.test(q.text))).toBe(false);
  });

  it('rejects decisions on closed alerts with 409', async () => {
    db.alertStatus = 'CLOSED';
    await request(app.getHttpServer())
      .post('/api/v1/stock/alerts/7/decision')
      .set('Authorization', `Bearer ${tokens['sm.101']}`)
      .send({ decision: 'ACCEPT' })
      .expect(409);
  });

  it('exports store comparison as CSV and logs the export', async () => {
    db.captured.length = 0;
    const res = await get('/api/v1/exports/store-comparison?format=csv', 'rm.nsw').expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="retailview-store-comparison-\d{4}-\d{2}-\d{2}\.csv"/);
    expect(res.text).toContain('Store ID,Store,Region');
    expect(res.text).toContain('Bondi Junction');
    expect(db.queriesMatching('INSERT INTO audit.export_log')).toHaveLength(1);
  });

  it('requires an approved request to export customer segments', async () => {
    const res = await get('/api/v1/exports/customer-segments', 'marketing').expect(403);
    expect(res.body.message).toContain('approved export request');
  });
});
