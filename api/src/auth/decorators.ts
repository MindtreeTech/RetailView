import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AppModule, UserContext } from './auth.types';
import type { RvRequest } from '../common/request-context.middleware';

export const IS_PUBLIC = 'rv:isPublic';
export const REQUIRED_MODULE = 'rv:module';

/** Endpoint needs no authentication (health, auth config, dev login). */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC, true);

/** Caller's role must have access to this module (CONTRACT §8). */
export const RequireModule = (module: AppModule): MethodDecorator & ClassDecorator => SetMetadata(REQUIRED_MODULE, module);

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): UserContext => {
  const req = ctx.switchToHttp().getRequest<RvRequest>();
  return req.user as UserContext;
});
