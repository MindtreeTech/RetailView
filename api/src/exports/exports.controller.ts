import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import type { Response } from 'express';
import { CurrentUser, RequireModule } from '../auth/decorators';
import type { UserContext } from '../auth/auth.types';
import { LocationFilterQuery } from '../common/query.dto';
import { ALERT_ISSUES, ALERT_STATUSES } from '../stock/stock.controller';
import { STORE_FORMATS } from '../stores/stores.controller';
import { EXPORT_DATASETS, ExportDataset, ExportsService } from './exports.service';

export class ExportQuery extends LocationFilterQuery {
  @ApiPropertyOptional({ enum: ['csv'], default: 'csv' })
  @IsOptional()
  @IsIn(['csv'])
  format: string = 'csv';

  @ApiPropertyOptional({ default: 7 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  days?: number;

  @ApiPropertyOptional({ enum: STORE_FORMATS, description: 'Store format filter (store-comparison)' })
  @IsOptional()
  @IsIn(STORE_FORMATS)
  storeFormat?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;

  @ApiPropertyOptional({ enum: ALERT_ISSUES })
  @IsOptional()
  @IsIn(ALERT_ISSUES)
  issue?: string;

  @ApiPropertyOptional({ enum: ALERT_STATUSES })
  @IsOptional()
  @IsIn(ALERT_STATUSES)
  status?: string;

  @ApiPropertyOptional({ description: 'Approved export request id (customer-segments)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  requestId?: number;
}

export class CreateExportRequestDto {
  @ApiProperty({ enum: EXPORT_DATASETS })
  @IsIn(EXPORT_DATASETS)
  dataset: ExportDataset;

  @ApiProperty({ minLength: 5, maxLength: 400 })
  @IsString()
  @MinLength(5)
  @MaxLength(400)
  reason: string;
}

@ApiTags('exports')
@ApiBearerAuth()
@Controller('v1/exports')
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  @Get('requests')
  listRequests(@CurrentUser() user: UserContext) {
    return this.exports.listRequests(user);
  }

  @Post('requests')
  createRequest(@CurrentUser() user: UserContext, @Body() body: CreateExportRequestDto) {
    return this.exports.createRequest(user, body.dataset, body.reason);
  }

  @RequireModule('admin')
  @Post('requests/:id/approve')
  @HttpCode(200)
  approve(@CurrentUser() user: UserContext, @Param('id', ParseIntPipe) id: number) {
    return this.exports.decideRequest(user, id, true);
  }

  @RequireModule('admin')
  @Post('requests/:id/reject')
  @HttpCode(200)
  reject(@CurrentUser() user: UserContext, @Param('id', ParseIntPipe) id: number) {
    return this.exports.decideRequest(user, id, false);
  }

  @Get(':dataset')
  async download(
    @CurrentUser() user: UserContext,
    @Param('dataset') dataset: string,
    @Query() q: ExportQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    if (!(EXPORT_DATASETS as readonly string[]).includes(dataset)) {
      throw new BadRequestException(`Unknown dataset. Use one of: ${EXPORT_DATASETS.join(', ')}`);
    }
    const { filename, csv, rowCount } = await this.exports.export(user, dataset as ExportDataset, q);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Row-Count', String(rowCount));
    res.setHeader('Cache-Control', 'no-store');
    return '﻿' + csv; // BOM so Excel opens UTF-8 correctly
  }
}
