import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { SqlParams } from '../database/sql-params';
import { isLocationInScope, locationScopeClause } from './access';
import type { UserContext } from './auth.types';

export interface LocationFilterInput {
  region?: string;
  storeId?: number;
}

/** Applies the caller's scope plus request filters to location-based queries. */
@Injectable()
export class ScopeService {
  constructor(private readonly db: DatabaseService) {}

  /** Rejects an explicit storeId the caller cannot see (403) or that does not exist (404). */
  async assertLocationVisible(user: UserContext, locationId: number): Promise<void> {
    const p = new SqlParams();
    const rows = await this.db.query<{ location_id: number; region: string; location_type: string }>(
      `SELECT location_id, region, location_type FROM ops.location WHERE location_id = ${p.int(locationId)}`,
      p,
    );
    if (!rows.length) throw new NotFoundException(`Location ${locationId} not found`);
    const loc = rows[0];
    if (!isLocationInScope(user, { locationId: loc.location_id, region: loc.region, locationType: loc.location_type })) {
      throw new ForbiddenException(`Location ${locationId} is outside your access scope`);
    }
  }

  /**
   * Returns SQL predicates (AND-ed by the caller) for scope + optional region/storeId filters.
   * `locAlias` must be an alias of ops.location joined in the query.
   */
  async locationPredicates(user: UserContext, locAlias: string, params: SqlParams, filter: LocationFilterInput): Promise<string[]> {
    if (filter.storeId !== undefined) await this.assertLocationVisible(user, filter.storeId);
    const preds = [locationScopeClause(user, `${locAlias}.location_id`, params)];
    if (filter.region) preds.push(`${locAlias}.region = ${params.str(filter.region, 10)}`);
    if (filter.storeId !== undefined) preds.push(`${locAlias}.location_id = ${params.int(filter.storeId)}`);
    return preds;
  }
}
