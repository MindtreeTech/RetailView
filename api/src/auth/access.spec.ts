import { SqlParams } from '../database/sql-params';
import { canAccessModule, isLocationInScope, locationScopeClause, modulesForRole, scopeKey, scopeLabel } from './access';
import type { UserContext } from './auth.types';

const user = (role: UserContext['role'], scopes: UserContext['scopes']): UserContext => ({
  userId: 'u@retailview.local',
  displayName: 'U',
  email: 'u@retailview.local',
  role,
  scopes,
});

describe('module access by role (CONTRACT §8)', () => {
  it.each([
    ['STORE_MANAGER', ['sales', 'stores', 'stock']],
    ['REGIONAL_MANAGER', ['sales', 'stores', 'stock']],
    ['MARKETING_ANALYST', ['customers']],
    ['MERCHANDISER', ['sales', 'stock', 'suppliers']],
    ['SUPPLY_CHAIN_PLANNER', ['sales', 'stock', 'suppliers']],
    ['EXECUTIVE', ['sales', 'stores', 'stock', 'customers', 'suppliers']],
    ['ADMIN', ['sales', 'stores', 'stock', 'customers', 'suppliers', 'admin']],
  ] as const)('%s sees %j', (role, modules) => {
    expect(modulesForRole(role)).toEqual(modules);
  });

  it('blocks customer data for store roles and admin pages for non-admins', () => {
    expect(canAccessModule('STORE_MANAGER', 'customers')).toBe(false);
    expect(canAccessModule('REGIONAL_MANAGER', 'customers')).toBe(false);
    expect(canAccessModule('EXECUTIVE', 'admin')).toBe(false);
    expect(canAccessModule('MARKETING_ANALYST', 'stock')).toBe(false);
  });
});

describe('locationScopeClause', () => {
  it('ALL scope adds no restriction', () => {
    const p = new SqlParams();
    expect(locationScopeClause(user('EXECUTIVE', [{ type: 'ALL', value: '*' }]), 'l.location_id', p)).toBe('1 = 1');
    expect(p.all()).toHaveLength(0);
  });

  it('REGION scope restricts to STORE locations in the region using parameters', () => {
    const p = new SqlParams();
    const clause = locationScopeClause(user('REGIONAL_MANAGER', [{ type: 'REGION', value: 'NSW' }]), 'l.location_id', p);
    expect(clause).toContain("sl.location_type = 'STORE'");
    expect(clause).toContain('sl.region IN (@p0)');
    expect(clause).not.toContain('NSW');
    expect(p.all()[0].value).toBe('NSW');
  });

  it('STORE scope restricts to the location ids', () => {
    const p = new SqlParams();
    const clause = locationScopeClause(user('STORE_MANAGER', [{ type: 'STORE', value: '101' }]), 'a.location_id', p);
    expect(clause).toMatch(/^a\.location_id IN \(SELECT sl\.location_id FROM ops\.location sl WHERE sl\.location_id IN \(@p0\)\)$/);
    expect(p.all()[0].value).toBe(101);
  });

  it('combines region and store scopes with OR', () => {
    const p = new SqlParams();
    const clause = locationScopeClause(
      user('REGIONAL_MANAGER', [{ type: 'REGION', value: 'VIC' }, { type: 'STORE', value: '900' }]),
      'l.location_id',
      p,
    );
    expect(clause).toContain(' OR ');
    expect(p.all().map((x) => x.value)).toEqual(['VIC', 900]);
  });

  it('no usable scope matches nothing', () => {
    expect(locationScopeClause(user('STORE_MANAGER', []), 'l.location_id', new SqlParams())).toBe('1 = 0');
  });
});

describe('isLocationInScope', () => {
  const rm = user('REGIONAL_MANAGER', [{ type: 'REGION', value: 'NSW' }]);
  it('region managers see stores in their region only', () => {
    expect(isLocationInScope(rm, { locationId: 101, region: 'NSW', locationType: 'STORE' })).toBe(true);
    expect(isLocationInScope(rm, { locationId: 120, region: 'VIC', locationType: 'STORE' })).toBe(false);
  });
  it('online and DCs are excluded from REGION scope', () => {
    expect(isLocationInScope(rm, { locationId: 950, region: 'NSW', locationType: 'DC' })).toBe(false);
    expect(isLocationInScope(rm, { locationId: 900, region: 'NATIONAL', locationType: 'ONLINE' })).toBe(false);
  });
  it('store scope matches the exact location', () => {
    const sm = user('STORE_MANAGER', [{ type: 'STORE', value: '101' }]);
    expect(isLocationInScope(sm, { locationId: 101, region: 'NSW', locationType: 'STORE' })).toBe(true);
    expect(isLocationInScope(sm, { locationId: 102, region: 'NSW', locationType: 'STORE' })).toBe(false);
  });
});

describe('scope keys and labels', () => {
  it('cache keys differ by scope and are stable', () => {
    expect(scopeKey(user('EXECUTIVE', [{ type: 'ALL', value: '*' }]))).toBe('all');
    expect(scopeKey(user('REGIONAL_MANAGER', [{ type: 'REGION', value: 'VIC' }, { type: 'REGION', value: 'NSW' }]))).toBe('RNSW.RVIC');
    expect(scopeKey(user('STORE_MANAGER', [{ type: 'STORE', value: '101' }]))).toBe('S101');
  });
  it('labels scopes for the dev login page', () => {
    expect(scopeLabel([{ type: 'ALL', value: '*' }])).toBe('All locations');
    expect(scopeLabel([{ type: 'REGION', value: 'NSW' }])).toBe('Region NSW');
  });
});
