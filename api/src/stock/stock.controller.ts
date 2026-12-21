import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { CurrentUser, RequireModule } from '../auth/decorators';
import type { UserContext } from '../auth/auth.types';
import { LocationFilterQuery } from '../common/query.dto';
import { StockService } from './stock.service';
import type { AlertDecision } from './alert-decision';

export const ALERT_ISSUES = ['OUT_OF_STOCK', 'STOCK_OUT_RISK', 'LOW', 'OVERSTOCK'] as const;
export const ALERT_STATUSES = ['OPEN', 'ACCEPTED', 'DISMISSED', 'DONE', 'CLOSED', 'ALL'] as const;

export class StockKpiQuery extends LocationFilterQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;
}

export class StockAlertQuery extends StockKpiQuery {
  @ApiPropertyOptional({ enum: ALERT_ISSUES })
  @IsOptional()
  @IsIn(ALERT_ISSUES)
  issue?: string;

  @ApiPropertyOptional({ enum: ALERT_STATUSES, default: 'OPEN' })
  @IsOptional()
  @IsIn(ALERT_STATUSES)
  status: string = 'OPEN';

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  pageSize: number = 50;
}

export class AlertDecisionDto {
  @ApiProperty({ enum: ['ACCEPT', 'DISMISS', 'DONE'] })
  @IsIn(['ACCEPT', 'DISMISS', 'DONE'])
  decision: AlertDecision;

  @ApiPropertyOptional({ description: 'Required for DISMISS' })
  @IsOptional()
  @IsString()
  @MaxLength(400)
  reason?: string;
}

@ApiTags('stock')
@ApiBearerAuth()
@RequireModule('stock')
@Controller('v1/stock')
export class StockController {
  constructor(private readonly stock: StockService) {}

  @Get('kpis')
  kpis(@CurrentUser() user: UserContext, @Query() q: StockKpiQuery) {
    return this.stock.kpis(user, q);
  }

  @Get('alerts')
  alerts(@CurrentUser() user: UserContext, @Query() q: StockAlertQuery) {
    return this.stock.alerts(user, q);
  }

  @Post('alerts/:id/decision')
  @HttpCode(200)
  decide(@CurrentUser() user: UserContext, @Param('id', ParseIntPipe) id: number, @Body() body: AlertDecisionDto) {
    return this.stock.decide(user, id, body.decision, body.reason);
  }
}
