import { Inject, Injectable, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { createHash } from 'node:crypto';
import Redis from 'ioredis';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { logger } from '../common/json-logger';
import type { UserContext } from '../auth/auth.types';
import { scopeKey } from '../auth/access';

/**
 * Read-through cache for high-traffic summaries (Azure Managed Redis in production).
 * Keys always include the caller's scope so data never leaks across scopes.
 * Any Redis failure falls back to the database transparently.
 */
@Injectable()
export class CacheService implements OnModuleInit, OnApplicationShutdown {
  private client: Redis | null = null;
  private ready = false;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  onModuleInit(): void {
    if (!this.config.redisUrl) {
      logger.warn({ msg: 'REDIS_URL not set, caching disabled' }, 'Cache');
      return;
    }
    this.client = new Redis(this.config.redisUrl, {
      lazyConnect: false,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
      retryStrategy: (times) => Math.min(times * 500, 10000),
    });
    this.client.on('ready', () => {
      this.ready = true;
      logger.log({ msg: 'redis connected' }, 'Cache');
    });
    this.client.on('end', () => (this.ready = false));
    this.client.on('error', (err: Error) => {
      if (this.ready) logger.warn({ msg: 'redis error, serving from database', error: err.message }, 'Cache');
      this.ready = false;
    });
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.client) this.client.disconnect();
  }

  get isReady(): boolean {
    return this.ready;
  }

  /** Builds a cache key: rv:<area>:<scope>:<sha1(params)>. */
  key(area: string, user: UserContext, params: Record<string, unknown>): string {
    const normalised = Object.keys(params)
      .sort()
      .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
      .map((k) => `${k}=${String(params[k])}`)
      .join('&');
    const digest = createHash('sha1').update(normalised).digest('hex').slice(0, 16);
    return `rv:${area}:${scopeKey(user)}:${digest}`;
  }

  async wrap<T>(key: string, loader: () => Promise<T>, ttlSeconds = this.config.cacheTtlSeconds): Promise<T> {
    if (this.client && this.ready && ttlSeconds > 0) {
      try {
        const hit = await this.client.get(key);
        if (hit !== null) return JSON.parse(hit) as T;
      } catch (err) {
        logger.warn({ msg: 'cache read failed', error: (err as Error).message }, 'Cache');
      }
    }
    const value = await loader();
    if (this.client && this.ready && ttlSeconds > 0) {
      this.client.set(key, JSON.stringify(value), 'EX', ttlSeconds).catch((err: Error) =>
        logger.warn({ msg: 'cache write failed', error: err.message }, 'Cache'),
      );
    }
    return value;
  }

  /** Removes all keys for an area (e.g. after an alert decision changes KPIs). */
  async invalidateArea(area: string): Promise<void> {
    if (!this.client || !this.ready) return;
    try {
      let cursor = '0';
      do {
        const [next, keys] = await this.client.scan(cursor, 'MATCH', `rv:${area}:*`, 'COUNT', 200);
        cursor = next;
        if (keys.length) await this.client.del(...keys);
      } while (cursor !== '0');
    } catch (err) {
      logger.warn({ msg: 'cache invalidation failed', area, error: (err as Error).message }, 'Cache');
    }
  }
}
