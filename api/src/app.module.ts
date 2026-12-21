import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.controller';
import { AuditModule } from './audit/audit.service';
import { AuthModule } from './auth/auth.module';
import { CacheModule } from './cache/cache.module';
import { ConfigModule } from './config/config.module';
import { CustomersModule } from './customers/customers.module';
import { DatabaseModule } from './database/database.module';
import { ExportsModule } from './exports/exports.module';
import { FreshnessModule } from './freshness/freshness.controller';
import { HealthModule } from './health/health.controller';
import { PowerBiModule } from './powerbi/powerbi.controller';
import { SalesModule } from './sales/sales.module';
import { StockModule } from './stock/stock.module';
import { StoresModule } from './stores/stores.module';
import { SuppliersModule } from './suppliers/suppliers.module';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    CacheModule,
    AuditModule,
    AuthModule,
    HealthModule,
    SalesModule,
    StoresModule,
    StockModule,
    CustomersModule,
    SuppliersModule,
    ExportsModule,
    FreshnessModule,
    AdminModule,
    PowerBiModule,
  ],
})
export class AppModule {}
