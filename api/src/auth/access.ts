import type { SqlParams } from '../database/sql-params';
import { AppModule, MODULES, Role, Scope, UserContext } from './auth.types';

/** Module access by role (CONTRACT §8). */
export const MODULE_ROLES: Record<AppModule, readonly Role[]> = {
  sales: ['EXECUTIVE', 'REGIONAL_MANAGER', 'STORE_MANAGER', 'MERCHANDISER', 'SUPPLY_CHAIN_PLANNER', 'ADMIN'],
  stores: ['EXECUTIVE', 'REGIONAL_MANAGER', 'STORE_MANAGER', 'ADMIN'],
  stock: ['EXECUTIVE', 'REGIONAL_MANAGER', 'STORE_MANAGER', 'MERCHANDISER', 'SUPPLY_CHAIN_PLANNER', 'ADMIN'],
  customers: ['EXECUTIVE', 'MARKETING_ANALYST', 'ADMIN'],
  suppliers: ['EXECUTIVE', 'MERCHANDISER', 'SUPPLY_CHAIN_PLANNER', 'ADMIN'],
  admin: ['ADMIN'],
};

export function canAccessModule(role: Role, module: AppModule): boolean {
  return MODULE_ROLES[module].includes(role);
}

export function modulesForRole(role: Role): AppModule[] {
  return MODULES.filter((m) => canAccessModule(role, m));
}

export function hasAllScope(user: UserContext): boolean {
  return user.scopes.some((s) => s.type === 'ALL');
}

export function scopeRegions(user: UserContext): string[] {
  return [...new Set(user.scopes.filter((s) => s.type === 'REGION').map((s) => s.value))].sort();
}

export function scopeStores(user: UserContext): number[] {
  return [
    ...new Set(
      user.scopes
        .filter((s) => s.type === 'STORE')
        .map((s) => Number.parseInt(s.value, 10))
        .filter((n) => Number.isInteger(n)),
    ),
  ].sort((a, b) => a - b);
}

/** Stable cache-key fragment for a user's data scope. */
export function scopeKey(user: UserContext): string {
  if (hasAllScope(user)) return 'all';
  const parts = [...scopeRegions(user).map((r) => `R${r}`), ...scopeStores(user).map((s) => `S${s}`)];
  return parts.length ? parts.join('.') : 'none';
}

export function scopeLabel(scopes: Scope[]): string {
  if (scopes.some((s) => s.type === 'ALL')) return 'All locations';
  return scopes.map((s) => (s.type === 'REGION' ? `Region ${s.value}` : `Store ${s.value}`)).join(', ') || 'No access';
}

/**
 * SQL predicate restricting `locationExpr` to the user's scope (CONTRACT §8):
 *  - ALL: every location
 *  - REGION: STORE locations in that region (ONLINE and DCs excluded)
 *  - STORE: that location_id
 * Values are always bound as parameters.
 */
export function locationScopeClause(user: UserContext, locationExpr: string, params: SqlParams): string {
  if (hasAllScope(user)) return '1 = 1';
  const regions = scopeRegions(user);
  const stores = scopeStores(user);
  const parts: string[] = [];
  if (regions.length) parts.push(`(sl.location_type = 'STORE' AND sl.region IN (${params.strList(regions, 10)}))`);
  if (stores.length) parts.push(`sl.location_id IN (${params.intList(stores)})`);
  if (!parts.length) return '1 = 0';
  return `${locationExpr} IN (SELECT sl.location_id FROM ops.location sl WHERE ${parts.join(' OR ')})`;
}

export interface LocationRef {
  locationId: number;
  region: string;
  locationType: string;
}

/** In-memory equivalent of locationScopeClause for a single location. */
export function isLocationInScope(user: UserContext, loc: LocationRef): boolean {
  if (hasAllScope(user)) return true;
  if (scopeStores(user).includes(loc.locationId)) return true;
  return loc.locationType === 'STORE' && scopeRegions(user).includes(loc.region);
}
