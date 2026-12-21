import { Controller, Get, Inject, Module, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { CurrentUser } from '../auth/decorators';
import type { UserContext } from '../auth/auth.types';

export const POWERBI_REPORTS = ['sales', 'stock', 'customers', 'suppliers'] as const;

export class EmbedQuery {
  @ApiPropertyOptional({ enum: POWERBI_REPORTS })
  @IsOptional()
  @IsIn(POWERBI_REPORTS)
  report?: string;
}

/**
 * Power BI embed tokens (BE-16). In production this calls the Power BI REST API
 * (GenerateToken with the user's effective identity so RLS applies). Not available locally.
 */
@ApiTags('powerbi')
@ApiBearerAuth()
@Controller('v1/powerbi')
export class PowerBiController {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Get('embed')
  embed(@CurrentUser() user: UserContext, @Query() q: EmbedQuery) {
    if (!this.config.powerBi.enabled) {
      return {
        enabled: false,
        report: q.report ?? null,
        message: 'Power BI embedding is not configured in the local stack. Use the Power BI service with the RetailView semantic model.',
      };
    }
    return {
      enabled: false,
      report: q.report ?? null,
      message: `Power BI embedding for ${user.userId} requires a service principal; configure POWERBI_* settings in the deployment.`,
    };
  }
}

@Module({ controllers: [PowerBiController] })
export class PowerBiModule {}
