import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { CurrentUser, RequireModule } from '../auth/decorators';
import type { UserContext } from '../auth/auth.types';
import { LocationFilterQuery } from '../common/query.dto';
import { StoresService } from './stores.service';

export const STORE_FORMATS = ['SUPERSTORE', 'STANDARD', 'COMPACT', 'ONLINE'] as const;

export class StoreComparisonQuery extends LocationFilterQuery {
  @ApiPropertyOptional({ default: 7 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  days: number = 7;

  @ApiPropertyOptional({ enum: STORE_FORMATS })
  @IsOptional()
  @IsIn(STORE_FORMATS)
  format?: string;
}

@ApiTags('stores')
@ApiBearerAuth()
@Controller('v1/stores')
export class StoresController {
  constructor(private readonly stores: StoresService) {}

  /** Store picker list: any role, always limited to the caller's scope. */
  @Get()
  list(@CurrentUser() user: UserContext, @Query() q: LocationFilterQuery) {
    return this.stores.list(user, q);
  }

  @RequireModule('stores')
  @Get('comparison')
  comparison(@CurrentUser() user: UserContext, @Query() q: StoreComparisonQuery) {
    return this.stores.comparison(user, q);
  }
}
