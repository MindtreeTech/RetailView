import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { CurrentUser, RequireModule } from '../auth/decorators';
import type { UserContext } from '../auth/auth.types';
import { PeriodQuery } from '../common/query.dto';
import { SalesService } from './sales.service';

export class CategoriesQuery extends PeriodQuery {
  @ApiPropertyOptional({ default: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit: number = 5;
}

export class HourlyQuery extends PeriodQuery {
  @ApiPropertyOptional({ description: 'YYYY-MM-DD, default today (UTC)' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date?: string;
}

@ApiTags('sales')
@ApiBearerAuth()
@RequireModule('sales')
@Controller('v1/sales')
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Get('kpis')
  kpis(@CurrentUser() user: UserContext, @Query() q: PeriodQuery) {
    return this.sales.kpis(user, q);
  }

  @Get('daily')
  daily(@CurrentUser() user: UserContext, @Query() q: PeriodQuery) {
    return this.sales.daily(user, q);
  }

  @Get('categories')
  categories(@CurrentUser() user: UserContext, @Query() q: CategoriesQuery) {
    return this.sales.categories(user, q, q.limit);
  }

  @Get('hourly')
  hourly(@CurrentUser() user: UserContext, @Query() q: HourlyQuery) {
    return this.sales.hourly(user, q, q.date);
  }
}
