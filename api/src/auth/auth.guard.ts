import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { RvRequest } from '../common/request-context.middleware';
import { canAccessModule } from './access';
import { AuthService } from './auth.service';
import type { AppModule } from './auth.types';
import { IS_PUBLIC, REQUIRED_MODULE } from './decorators';

/** Global guard: authenticates every non-public request and enforces module access by role. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = context.switchToHttp().getRequest<RvRequest>();
    const header = req.header('authorization') ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (!match) throw new UnauthorizedException('Missing bearer token');

    const user = await this.auth.authenticate(match[1].trim());
    req.user = user;

    const module = this.reflector.getAllAndOverride<AppModule | undefined>(REQUIRED_MODULE, targets);
    if (module && !canAccessModule(user.role, module)) {
      throw new ForbiddenException(`Role ${user.role} cannot access ${module}`);
    }
    return true;
  }
}
