import { Controller, Get, Module, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CacheService } from '../cache/cache.service';
import { DatabaseService } from '../database/database.service';
import { Public } from '../auth/decorators';

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly db: DatabaseService,
    private readonly cache: CacheService,
  ) {}

  /** Liveness: the process is up. */
  @Get()
  live() {
    return { status: 'ok' };
  }

  /** Readiness: database reachable (required); cache is optional and reported only. */
  @Get('ready')
  async ready(@Res({ passthrough: true }) res: Response) {
    const db = await this.db.ping();
    const status = db ? (this.cache.isReady ? 'ready' : 'degraded') : 'unavailable';
    if (!db) res.status(503);
    return { status, database: db ? 'up' : 'down', cache: this.cache.isReady ? 'up' : 'down' };
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
