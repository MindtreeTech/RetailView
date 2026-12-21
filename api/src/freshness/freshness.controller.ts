import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CacheService } from '../cache/cache.service';
import { DatabaseService } from '../database/database.service';
import { SqlParams } from '../database/sql-params';
import { locationScopeClause } from '../auth/access';
import { CurrentUser } from '../auth/decorators';
import type { UserContext } from '../auth/auth.types';
import { isoTimestampOrNull, numOrNull } from '../common/period';

/** Data freshness for the portal delay banner and the Admin screen (DQ freshness rule). */
@Injectable()
export class FreshnessService {
  constructor(
    private readonly db: DatabaseService,
    private readonly cache: CacheService,
  ) {}

  async get(user: UserContext) {
    return this.cache.wrap(this.cache.key('freshness', user, {}), async () => {
      const sources = await this.db.query<{ source: string; last_event_at: Date | null; delay_minutes: number | null; is_delayed: boolean }>(
        `SELECT source, last_event_at, delay_minutes, is_delayed FROM ops.data_freshness WHERE location_id = 0 ORDER BY source`,
      );
      const p = new SqlParams();
      const delayed = await this.db.query<{ location_id: number; location_name: string; source: string; delay_minutes: number | null }>(
        `SELECT TOP (200) f.location_id, l.location_name, f.source, f.delay_minutes
           FROM ops.data_freshness f
           JOIN ops.location l ON l.location_id = f.location_id
          WHERE f.location_id <> 0 AND f.is_delayed = 1 AND ${locationScopeClause(user, 'f.location_id', p)}
          ORDER BY f.delay_minutes DESC`,
        p,
      );
      return {
        sources: sources.map((s) => ({
          source: s.source,
          lastEventAt: isoTimestampOrNull(s.last_event_at),
          delayMinutes: numOrNull(s.delay_minutes),
          isDelayed: !!s.is_delayed,
        })),
        delayedLocations: delayed.map((d) => ({
          locationId: d.location_id,
          locationName: d.location_name,
          source: d.source,
          delayMinutes: numOrNull(d.delay_minutes),
        })),
      };
    });
  }
}

@ApiTags('freshness')
@ApiBearerAuth()
@Controller('v1/freshness')
export class FreshnessController {
  constructor(private readonly freshness: FreshnessService) {}

  @Get()
  get(@CurrentUser() user: UserContext) {
    return this.freshness.get(user);
  }
}

@Module({ controllers: [FreshnessController], providers: [FreshnessService] })
export class FreshnessModule {}
