import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

export const REGION_PATTERN = /^[A-Z]{2,8}$/;

/** Common filters (CONTRACT §9): days, region, storeId, channel, category. */
export class LocationFilterQuery {
  @ApiPropertyOptional({ description: 'Region (state) code, e.g. NSW' })
  @IsOptional()
  @IsString()
  @Matches(REGION_PATTERN, { message: 'region must be an upper-case region code such as NSW' })
  region?: string;

  @ApiPropertyOptional({ description: 'Location id of a store (or 900 for online)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  storeId?: number;
}

export class PeriodQuery extends LocationFilterQuery {
  @ApiPropertyOptional({ description: 'Days in the period ending today (1..365)', default: 7 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  days: number = 7;

  @ApiPropertyOptional({ enum: ['STORE', 'ONLINE'] })
  @IsOptional()
  @IsIn(['STORE', 'ONLINE'])
  channel?: 'STORE' | 'ONLINE';

  @ApiPropertyOptional({ description: 'Product category, e.g. Home' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;
}

export class PageQuery {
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

export interface Paged<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}
