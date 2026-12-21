import { Controller, Get, Module } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DatabaseService } from '../database/database.service';
import { RequireModule } from '../auth/decorators';
import { UserDirectoryService } from '../auth/user-directory.service';
import { isoTimestampOrNull, num } from '../common/period';

/** Read-only administration views (user scope and data quality). */
@ApiTags('admin')
@ApiBearerAuth()
@RequireModule('admin')
@Controller('v1/admin')
export class AdminController {
  constructor(
    private readonly users: UserDirectoryService,
    private readonly db: DatabaseService,
  ) {}

  @Get('users')
  async listUsers() {
    const users = await this.users.listUsers();
    return {
      items: users.map((u) => ({ userId: u.userId, displayName: u.displayName, role: u.role, scopes: u.scopes })),
    };
  }

  @Get('dq')
  async dataQuality() {
    const rows = await this.db.query<{
      run_id: string; check_name: string; entity: string; status: string; failed_count: number; details: string | null; checked_at: Date;
    }>(
      `SELECT run_id, check_name, entity, status, failed_count, details, checked_at
         FROM (SELECT d.*, ROW_NUMBER() OVER (PARTITION BY d.check_name, d.entity ORDER BY d.checked_at DESC, d.dq_result_id DESC) AS rn
                 FROM ops.dq_result d) x
        WHERE x.rn = 1
        ORDER BY CASE x.status WHEN 'FAIL' THEN 0 WHEN 'WARN' THEN 1 ELSE 2 END, x.check_name, x.entity`,
    );
    return {
      items: rows.map((r) => ({
        runId: r.run_id,
        checkName: r.check_name,
        entity: r.entity,
        status: r.status,
        failedCount: num(r.failed_count),
        details: r.details,
        checkedAt: isoTimestampOrNull(r.checked_at),
      })),
    };
  }
}

@Module({ controllers: [AdminController] })
export class AdminModule {}
