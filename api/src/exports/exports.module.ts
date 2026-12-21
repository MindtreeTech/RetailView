import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module';
import { StockModule } from '../stock/stock.module';
import { StoresModule } from '../stores/stores.module';
import { SuppliersModule } from '../suppliers/suppliers.module';
import { ExportsController } from './exports.controller';
import { ExportsService } from './exports.service';

@Module({
  imports: [StoresModule, StockModule, SuppliersModule, CustomersModule],
  controllers: [ExportsController],
  providers: [ExportsService],
})
export class ExportsModule {}
