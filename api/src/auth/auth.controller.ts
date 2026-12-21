import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';
import { AuthService } from './auth.service';
import { CurrentUser, Public } from './decorators';
import type { UserContext } from './auth.types';

export class DevLoginDto {
  @ApiProperty({ example: 'exec@retailview.local' })
  @IsString()
  @MaxLength(100)
  @Matches(/^[^\s@]+@[^\s@]+$/, { message: 'userId must be a user principal name' })
  userId: string;
}

@ApiTags('auth')
@Controller('v1')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Get('auth/config')
  config() {
    return this.auth.authConfig();
  }

  @Public()
  @Get('auth/dev-users')
  devUsers() {
    return this.auth.devUsers();
  }

  @Public()
  @Post('auth/dev-login')
  @HttpCode(200)
  devLogin(@Body() body: DevLoginDto) {
    return this.auth.devLogin(body.userId);
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: UserContext) {
    return this.auth.me(user);
  }
}
