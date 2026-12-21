import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, RequireModule } from '../auth/decorators';
import type { UserContext } from '../auth/auth.types';
import { CustomersService } from './customers.service';

@ApiTags('customers')
@ApiBearerAuth()
@RequireModule('customers')
@Controller('v1/customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get('kpis')
  kpis(@CurrentUser() user: UserContext) {
    return this.customers.kpis(user);
  }

  @Get('segments')
  segments(@CurrentUser() user: UserContext) {
    return this.customers.segments(user);
  }
}
