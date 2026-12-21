export const ROLES = [
  'EXECUTIVE',
  'REGIONAL_MANAGER',
  'STORE_MANAGER',
  'MERCHANDISER',
  'MARKETING_ANALYST',
  'SUPPLY_CHAIN_PLANNER',
  'ADMIN',
] as const;
export type Role = (typeof ROLES)[number];

export const MODULES = ['sales', 'stores', 'stock', 'customers', 'suppliers', 'admin'] as const;
export type AppModule = (typeof MODULES)[number];

export type ScopeType = 'ALL' | 'REGION' | 'STORE';

export interface Scope {
  type: ScopeType;
  value: string; // '*' for ALL, region code, or location_id
}

/** Authenticated caller. Role and scopes always come from ops.user_scope, never from the token. */
export interface UserContext {
  userId: string;
  displayName: string;
  email: string;
  role: Role;
  scopes: Scope[];
}

export interface MeResponse extends UserContext {
  modules: AppModule[];
}
