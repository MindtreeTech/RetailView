import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { SqlParams } from '../database/sql-params';
import { ROLES, Role, Scope, ScopeType, UserContext } from './auth.types';

interface ScopeRow {
  user_id: string;
  display_name: string;
  email: string;
  role: string;
  scope_type: string;
  scope_value: string;
}

/**
 * Reads users, roles and scopes from ops.user_scope (synchronised from Entra ID groups in production).
 * Entries are cached in memory briefly so each request does not hit the database.
 */
@Injectable()
export class UserDirectoryService {
  private readonly cache = new Map<string, { user: UserContext | null; expires: number }>();
  private static readonly TTL_MS = 60_000;

  constructor(private readonly db: DatabaseService) {}

  static toUsers(rows: ScopeRow[]): UserContext[] {
    const byUser = new Map<string, UserContext>();
    for (const r of rows) {
      const id = r.user_id.toLowerCase();
      if (!ROLES.includes(r.role as Role)) continue;
      let u = byUser.get(id);
      if (!u) {
        u = { userId: id, displayName: r.display_name, email: r.email, role: r.role as Role, scopes: [] };
        byUser.set(id, u);
      }
      const scope: Scope = { type: r.scope_type as ScopeType, value: r.scope_value };
      if (['ALL', 'REGION', 'STORE'].includes(scope.type)) u.scopes.push(scope);
    }
    return [...byUser.values()];
  }

  async findUser(userId: string): Promise<UserContext | null> {
    const key = userId.toLowerCase();
    const hit = this.cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.user;
    const p = new SqlParams();
    const rows = await this.db.query<ScopeRow>(
      `SELECT user_id, display_name, email, role, scope_type, scope_value
         FROM ops.user_scope WHERE LOWER(user_id) = ${p.str(key, 100)}`,
      p,
    );
    const user = UserDirectoryService.toUsers(rows)[0] ?? null;
    this.cache.set(key, { user, expires: Date.now() + UserDirectoryService.TTL_MS });
    return user;
  }

  async listUsers(): Promise<UserContext[]> {
    const rows = await this.db.query<ScopeRow>(
      `SELECT user_id, display_name, email, role, scope_type, scope_value
         FROM ops.user_scope ORDER BY role, user_id`,
    );
    return UserDirectoryService.toUsers(rows);
  }
}
