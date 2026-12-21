import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { ScopeService } from './scope.service';
import { UserDirectoryService } from './user-directory.service';

@Global()
@Module({
  controllers: [AuthController],
  providers: [AuthService, UserDirectoryService, ScopeService, { provide: APP_GUARD, useClass: AuthGuard }],
  exports: [AuthService, UserDirectoryService, ScopeService],
})
export class AuthModule {}
