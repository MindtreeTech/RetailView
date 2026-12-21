import { BadRequestException, Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser, RequireModule } from '../auth/decorators';
import type { UserContext } from '../auth/auth.types';
import { SuppliersService } from './suppliers.service';

export class SupplierQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;
}

const SUPPLIER_ID = /^[A-Za-z0-9_-]{1,10}$/;

@ApiTags('suppliers')
@ApiBearerAuth()
@RequireModule('suppliers')
@Controller('v1/suppliers')
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get('kpis')
  kpis(@CurrentUser() user: UserContext, @Query() q: SupplierQuery) {
    return this.suppliers.kpis(user, q.category);
  }

  @Get()
  list(@CurrentUser() user: UserContext, @Query() q: SupplierQuery) {
    return this.suppliers.list(user, q.category);
  }

  @Get(':id')
  detail(@CurrentUser() user: UserContext, @Param('id') id: string) {
    if (!SUPPLIER_ID.test(id)) throw new BadRequestException('Invalid supplier id');
    return this.suppliers.detail(user, id);
  }
}
